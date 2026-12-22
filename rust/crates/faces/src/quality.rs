use crate::detect::Detection;

/// Variance of the Laplacian over the aligned face: a standard focus
/// measure. Every face is compared at the same 112×112 scale, so the values
/// are comparable between photos.
pub(crate) fn sharpness(gray: &[f32], size: usize) -> f32 {
    let mut sum = 0f64;
    let mut sum_sq = 0f64;
    let mut n = 0f64;
    // Skip the outer ring, which can include black fill from the warp.
    for y in 8..size - 8 {
        for x in 8..size - 8 {
            let c = gray[y * size + x];
            let lap = gray[(y - 1) * size + x] + gray[(y + 1) * size + x] + gray[y * size + x - 1]
                + gray[y * size + x + 1]
                - 4.0 * c;
            sum += lap as f64;
            sum_sq += (lap as f64) * (lap as f64);
            n += 1.0;
        }
    }
    let mean = sum / n;
    (sum_sq / n - mean * mean) as f32
}

/// The pieces that make up a face's quality, each 0..1.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct QualityParts {
    /// Bigger faces carry more detail.
    pub size: f32,
    /// Frontal faces recognise best; profiles poorly.
    pub pose: f32,
    /// Blurry faces score low.
    pub sharpness: f32,
    /// The detector's confidence.
    pub confidence: f32,
}

impl QualityParts {
    /// A face is only as useful as its weakest aspect.
    pub fn overall(&self) -> f32 {
        self.size.min(self.pose).min(self.sharpness).min(self.confidence)
    }
}

/// Sharpness (variance of Laplacian) at which a face counts as fully sharp.
const SHARPNESS_FULL: f32 = 150.0;

pub fn quality_parts(det: &Detection, sharpness: f32) -> QualityParts {
    let ramp = |v: f32, lo: f32, hi: f32| ((v - lo) / (hi - lo)).clamp(0.0, 1.0);
    let side = det.bbox.w.min(det.bbox.h);

    // Pose: how far the nose sits from the middle of the eyes, measured
    // along the eye line, relative to the eye distance. ~0 frontal,
    // around 0.5 and up for a profile.
    let [re, le, nose, ..] = det.landmarks;
    let (ux, uy) = (le[0] - re[0], le[1] - re[1]);
    let eye_dist = (ux * ux + uy * uy).sqrt();
    let pose = if eye_dist < 1.0 {
        0.0
    } else {
        let mid = [(re[0] + le[0]) / 2.0, (re[1] + le[1]) / 2.0];
        let offset = ((nose[0] - mid[0]) * ux + (nose[1] - mid[1]) * uy) / (eye_dist * eye_dist);
        1.0 - ramp(offset.abs(), 0.15, 0.5)
    };

    QualityParts {
        size: ramp(side, 24.0, 80.0),
        pose,
        sharpness: ramp(sharpness, 0.0, SHARPNESS_FULL),
        confidence: ramp(det.score, 0.75, 0.9),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::detect::FaceBox;

    fn det(nose_x: f32, side: f32, score: f32) -> Detection {
        Detection {
            bbox: FaceBox { x: 0.0, y: 0.0, w: side, h: side },
            landmarks: [[40.0, 50.0], [80.0, 50.0], [nose_x, 70.0], [45.0, 90.0], [75.0, 90.0]],
            score,
        }
    }

    #[test]
    fn frontal_big_confident_face_is_good() {
        let q = quality_parts(&det(60.0, 120.0, 0.95), 400.0);
        assert_eq!(q.overall(), 1.0);
    }

    #[test]
    fn profile_face_scores_low_on_pose() {
        // Nose level with one eye: strongly turned head.
        let q = quality_parts(&det(80.0, 120.0, 0.95), 400.0);
        assert!(q.pose < 0.2, "{q:?}");
        assert!(q.overall() < 0.2);
    }

    #[test]
    fn small_or_blurry_faces_score_low() {
        assert!(quality_parts(&det(60.0, 30.0, 0.95), 400.0).overall() < 0.2);
        assert!(quality_parts(&det(60.0, 120.0, 0.95), 10.0).overall() < 0.1);
    }

    #[test]
    fn flat_image_has_zero_sharpness() {
        assert_eq!(sharpness(&vec![128.0; 112 * 112], 112), 0.0);
    }
}
