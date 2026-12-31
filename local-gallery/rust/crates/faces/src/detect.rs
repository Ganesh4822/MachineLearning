use std::sync::Arc;

use tract_onnx::prelude::*;

use crate::Result;
use crate::image::RgbaImage;

/// Scores below this are dropped before NMS.
const SCORE_MIN: f32 = 0.75;
/// Overlapping boxes above this IoU are treated as the same face.
const NMS_IOU: f32 = 0.3;
/// YuNet output strides.
const STRIDES: [usize; 3] = [8, 16, 32];
/// Detection canvases. YuNet finds faces of about 10–300 px, so the 640 pass
/// catches small and medium faces and the 320 pass catches close-ups.
const CANVASES: [usize; 2] = [640, 320];

/// Axis-aligned box in pixels of the analysed image.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct FaceBox {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl FaceBox {
    fn area(&self) -> f32 {
        self.w.max(0.0) * self.h.max(0.0)
    }

    pub fn iou(&self, o: &FaceBox) -> f32 {
        let x1 = self.x.max(o.x);
        let y1 = self.y.max(o.y);
        let x2 = (self.x + self.w).min(o.x + o.w);
        let y2 = (self.y + self.h).min(o.y + o.h);
        let inter = (x2 - x1).max(0.0) * (y2 - y1).max(0.0);
        let union = self.area() + o.area() - inter;
        if union <= 0.0 { 0.0 } else { inter / union }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct Detection {
    pub bbox: FaceBox,
    /// Right eye, left eye, nose tip, right mouth corner, left mouth corner
    /// ("right" = the person's right, which appears on the image's left).
    pub landmarks: [[f32; 2]; 5],
    /// 0..1 confidence.
    pub score: f32,
}

pub(crate) struct Detector {
    passes: Vec<(usize, Arc<TypedRunnableModel>)>,
}

impl Detector {
    pub fn new(model: InferenceModel) -> Result<Self> {
        let mut passes = Vec::new();
        for canvas in CANVASES {
            let plan = model
                .clone()
                .with_input_fact(0, f32::fact([1, 3, canvas, canvas]).into())?
                .into_optimized()?
                .into_runnable()?;
            passes.push((canvas, plan));
        }
        Ok(Detector { passes })
    }

    pub fn detect(&self, img: &RgbaImage) -> Result<Vec<Detection>> {
        let mut all = Vec::new();
        let long = img.width().max(img.height()) as f32;
        for (canvas, plan) in &self.passes {
            let scale = *canvas as f32 / long;
            // YuNet expects BGR planes with values 0..255 (OpenCV's layout).
            let planes = img.letterbox_planar(*canvas, scale, [2, 1, 0]);
            let input = Tensor::from_shape(&[1, 3, *canvas, *canvas], &planes)?;
            let outputs = plan.run(tvec!(input.into()))?;
            decode(&outputs, *canvas, scale, img, &mut all)?;
        }
        Ok(nms(all, NMS_IOU))
    }
}

/// Turn YuNet's 12 output tensors (cls, obj, bbox, kps for strides 8/16/32)
/// into detections in image coordinates. Mirrors OpenCV's FaceDetectorYN.
fn decode(
    outputs: &[TValue],
    canvas: usize,
    scale: f32,
    img: &RgbaImage,
    out: &mut Vec<Detection>,
) -> Result<()> {
    let (img_w, img_h) = (img.width() as f32, img.height() as f32);
    for (i, &stride) in STRIDES.iter().enumerate() {
        let cols = canvas / stride;
        let rows = canvas / stride;
        let cls = outputs[i].try_as_plain_ram()?.as_slice::<f32>()?;
        let obj = outputs[i + 3].try_as_plain_ram()?.as_slice::<f32>()?;
        let bbox = outputs[i + 6].try_as_plain_ram()?.as_slice::<f32>()?;
        let kps = outputs[i + 9].try_as_plain_ram()?.as_slice::<f32>()?;
        let s = stride as f32;
        for r in 0..rows {
            for c in 0..cols {
                let idx = r * cols + c;
                let score = (cls[idx].clamp(0.0, 1.0) * obj[idx].clamp(0.0, 1.0)).sqrt();
                if score < SCORE_MIN {
                    continue;
                }
                let cx = (c as f32 + bbox[idx * 4]) * s;
                let cy = (r as f32 + bbox[idx * 4 + 1]) * s;
                let w = bbox[idx * 4 + 2].exp() * s;
                let h = bbox[idx * 4 + 3].exp() * s;
                let mut landmarks = [[0f32; 2]; 5];
                for (n, lm) in landmarks.iter_mut().enumerate() {
                    lm[0] = (kps[idx * 10 + 2 * n] + c as f32) * s / scale;
                    lm[1] = (kps[idx * 10 + 2 * n + 1] + r as f32) * s / scale;
                }
                let det = Detection {
                    bbox: FaceBox { x: (cx - w / 2.0) / scale, y: (cy - h / 2.0) / scale, w: w / scale, h: h / scale },
                    landmarks,
                    score,
                };
                // Ignore hits whose centre falls in the black padding.
                let (mx, my) = (cx / scale, cy / scale);
                if mx >= 0.0 && my >= 0.0 && mx < img_w && my < img_h {
                    out.push(det);
                }
            }
        }
    }
    Ok(())
}

/// Non-maximum suppression: keep the best-scoring box of each overlapping
/// cluster. Result is sorted by score, best first.
pub fn nms(mut dets: Vec<Detection>, iou_threshold: f32) -> Vec<Detection> {
    dets.sort_by(|a, b| b.score.total_cmp(&a.score));
    let mut keep: Vec<Detection> = Vec::new();
    for d in dets {
        if keep.iter().all(|k| k.bbox.iou(&d.bbox) <= iou_threshold) {
            keep.push(d);
        }
    }
    keep
}

#[cfg(test)]
mod tests {
    use super::*;

    fn det(x: f32, y: f32, w: f32, score: f32) -> Detection {
        Detection { bbox: FaceBox { x, y, w, h: w }, landmarks: [[0.0; 2]; 5], score }
    }

    #[test]
    fn iou_basics() {
        let a = FaceBox { x: 0.0, y: 0.0, w: 10.0, h: 10.0 };
        assert_eq!(a.iou(&a), 1.0);
        assert_eq!(a.iou(&FaceBox { x: 20.0, y: 0.0, w: 10.0, h: 10.0 }), 0.0);
        let half = FaceBox { x: 5.0, y: 0.0, w: 10.0, h: 10.0 };
        assert!((a.iou(&half) - 50.0 / 150.0).abs() < 1e-6);
    }

    #[test]
    fn nms_keeps_best_of_overlapping_boxes() {
        let kept = nms(vec![det(0.0, 0.0, 10.0, 0.7), det(1.0, 1.0, 10.0, 0.9), det(50.0, 50.0, 10.0, 0.8)], 0.3);
        assert_eq!(kept.len(), 2);
        assert_eq!(kept[0].score, 0.9);
        assert_eq!(kept[1].score, 0.8);
    }
}
