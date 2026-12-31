//! On-device face detection and recognition.
//!
//! Pipeline for one photo:
//! 1. **Detect** faces with YuNet: a box, a confidence score and 5 landmarks
//!    (eyes, nose tip, mouth corners). Runs twice, at 640 px and 320 px,
//!    because YuNet only finds faces roughly 10–300 px in size.
//! 2. **Align** each face: rotate and scale it so the landmarks land on a
//!    fixed 112×112 template (the standard ArcFace layout SFace was trained on).
//! 3. **Embed** with SFace: 128 numbers describing the face. Embeddings are
//!    L2-normalised, so their dot product is the cosine similarity: close to
//!    1 for the same person, near 0 for strangers.
//!
//! Everything runs on the CPU with `tract` (pure Rust, no network).

mod align;
mod detect;
mod embed;
mod image;
mod quality;

use std::io::Read;
use std::path::Path;

use tract_onnx::prelude::Framework;

pub use align::{ARCFACE_TEMPLATE, Affine, similarity_transform};
pub use detect::{Detection, FaceBox, nms};
pub use image::RgbaImage;
pub use quality::{QualityParts, quality_parts};

/// Stored with every face, so faces from different models are never mixed.
pub const MODEL_ID: &str = "yunet-2026may+sface-2021dec";
/// Length of an SFace embedding.
pub const EMBEDDING_DIM: usize = 128;
/// Faces smaller than this (shorter side, in pixels of the analysed image)
/// are skipped: too few pixels for a meaningful embedding.
pub const MIN_FACE_PX: f32 = 24.0;

#[derive(Debug, thiserror::Error)]
pub enum FaceError {
    #[error("face model error: {0}")]
    Model(String),
    #[error("bad image: {0}")]
    BadImage(String),
}

impl From<tract_onnx::prelude::TractError> for FaceError {
    fn from(e: tract_onnx::prelude::TractError) -> Self {
        FaceError::Model(format!("{e:#}"))
    }
}

pub type Result<T> = std::result::Result<T, FaceError>;

/// One analysed face.
#[derive(Debug, Clone)]
pub struct Face {
    pub detection: Detection,
    /// L2-normalised SFace embedding (`EMBEDDING_DIM` values).
    pub embedding: Vec<f32>,
    /// Detail in the aligned face (variance of the Laplacian); blurry faces score low.
    pub sharpness: f32,
    /// 0..1, how useful this face is for recognising the person.
    pub quality: f32,
}

/// Loaded models. Cheap to share between threads; `analyze` takes `&self`.
pub struct FaceEngine {
    detector: detect::Detector,
    embedder: embed::Embedder,
}

impl FaceEngine {
    pub fn load(detector_model: &Path, embedder_model: &Path) -> Result<Self> {
        let onnx = tract_onnx::onnx();
        Ok(FaceEngine {
            detector: detect::Detector::new(onnx.model_for_path(detector_model)?)?,
            embedder: embed::Embedder::new(onnx.model_for_path(embedder_model)?)?,
        })
    }

    /// Load from readers, e.g. a slice of the APK holding an uncompressed
    /// asset, so the models are not copied to disk a second time.
    pub fn load_from_readers(detector_model: &mut dyn Read, embedder_model: &mut dyn Read) -> Result<Self> {
        let onnx = tract_onnx::onnx();
        Ok(FaceEngine {
            detector: detect::Detector::new(onnx.model_for_read(detector_model)?)?,
            embedder: embed::Embedder::new(onnx.model_for_read(embedder_model)?)?,
        })
    }

    /// Find faces without computing embeddings.
    pub fn detect(&self, img: &RgbaImage) -> Result<Vec<Detection>> {
        self.detector.detect(img)
    }

    /// Detect, align and embed every usable face in the image.
    pub fn analyze(&self, img: &RgbaImage) -> Result<Vec<Face>> {
        let mut faces = Vec::new();
        for det in self.detector.detect(img)? {
            if det.bbox.w.min(det.bbox.h) < MIN_FACE_PX {
                continue;
            }
            let Some(aligned) = align::align_face(img, &det.landmarks) else { continue };
            let embedding = self.embedder.embed(&aligned.rgb_planar)?;
            let sharpness = quality::sharpness(&aligned.gray, align::FACE_SIZE);
            let quality = quality::quality_parts(&det, sharpness).overall();
            faces.push(Face { detection: det, embedding, sharpness, quality });
        }
        Ok(faces)
    }

    /// The aligned 112×112 RGB face (row-major, 3 bytes per pixel), for
    /// debugging and visual checks.
    pub fn aligned_rgb(img: &RgbaImage, det: &Detection) -> Option<Vec<u8>> {
        align::align_face(img, &det.landmarks).map(|a| a.to_rgb_bytes())
    }
}

/// Cosine similarity of two L2-normalised embeddings.
pub fn similarity(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

pub(crate) fn l2_normalize(v: &mut [f32]) {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm > 0.0 {
        v.iter_mut().for_each(|x| *x /= norm);
    }
}
