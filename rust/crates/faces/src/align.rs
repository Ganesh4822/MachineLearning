use crate::image::RgbaImage;

/// Side of the aligned face SFace expects.
pub(crate) const FACE_SIZE: usize = 112;

/// Where the 5 landmarks (right eye, left eye, nose tip, right and left
/// mouth corner, as YuNet orders them) should land in a 112×112 face.
pub const ARCFACE_TEMPLATE: [[f32; 2]; 5] = [
    [38.2946, 51.6963],
    [73.5318, 51.5014],
    [56.0252, 71.7366],
    [41.5493, 92.3655],
    [70.7299, 92.2041],
];

/// A similarity transform (rotation + uniform scale + shift):
/// `x' = a·x − b·y + tx`, `y' = b·x + a·y + ty`.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Affine {
    pub a: f32,
    pub b: f32,
    pub tx: f32,
    pub ty: f32,
}

impl Affine {
    pub fn apply(&self, p: [f32; 2]) -> [f32; 2] {
        [self.a * p[0] - self.b * p[1] + self.tx, self.b * p[0] + self.a * p[1] + self.ty]
    }

    pub fn inverse(&self) -> Option<Affine> {
        let d = self.a * self.a + self.b * self.b;
        if d <= f32::EPSILON {
            return None;
        }
        let (a, b) = (self.a / d, -self.b / d);
        Some(Affine {
            a,
            b,
            tx: -(a * self.tx - b * self.ty),
            ty: -(b * self.tx + a * self.ty),
        })
    }
}

/// Least-squares similarity transform mapping `src` points onto `dst`
/// (the closed form of Umeyama's method without reflection, which is what
/// OpenCV's face alignment computes). `None` if the points are degenerate.
pub fn similarity_transform(src: &[[f32; 2]; 5], dst: &[[f32; 2]; 5]) -> Option<Affine> {
    let mean = |p: &[[f32; 2]; 5]| {
        let (mut x, mut y) = (0f32, 0f32);
        for q in p {
            x += q[0];
            y += q[1];
        }
        [x / 5.0, y / 5.0]
    };
    let (ms, md) = (mean(src), mean(dst));
    let (mut num_a, mut num_b, mut den) = (0f32, 0f32, 0f32);
    for i in 0..5 {
        let (sx, sy) = (src[i][0] - ms[0], src[i][1] - ms[1]);
        let (dx, dy) = (dst[i][0] - md[0], dst[i][1] - md[1]);
        num_a += sx * dx + sy * dy;
        num_b += sx * dy - sy * dx;
        den += sx * sx + sy * sy;
    }
    if den <= 1e-6 {
        return None;
    }
    let (a, b) = (num_a / den, num_b / den);
    Some(Affine { a, b, tx: md[0] - (a * ms[0] - b * ms[1]), ty: md[1] - (b * ms[0] + a * ms[1]) })
}

pub(crate) struct AlignedFace {
    /// R, G, B planes of 112×112, values 0..255 (SFace's input layout).
    pub rgb_planar: Vec<f32>,
    /// Luma, 112×112 row-major (for the sharpness measure).
    pub gray: Vec<f32>,
}

impl AlignedFace {
    pub fn to_rgb_bytes(&self) -> Vec<u8> {
        let n = FACE_SIZE * FACE_SIZE;
        (0..n)
            .flat_map(|i| (0..3).map(move |c| (c, i)))
            .map(|(c, i)| self.rgb_planar[c * n + i].round().clamp(0.0, 255.0) as u8)
            .collect()
    }
}

/// Warp the face so its landmarks sit on the template.
pub(crate) fn align_face(img: &RgbaImage, landmarks: &[[f32; 2]; 5]) -> Option<AlignedFace> {
    let to_template = similarity_transform(landmarks, &ARCFACE_TEMPLATE)?;
    let back = to_template.inverse()?;
    let n = FACE_SIZE * FACE_SIZE;
    let mut rgb_planar = vec![0f32; 3 * n];
    let mut gray = vec![0f32; n];
    for v in 0..FACE_SIZE {
        for u in 0..FACE_SIZE {
            let [x, y] = back.apply([u as f32, v as f32]);
            let [r, g, b] = img.sample(x, y);
            let i = v * FACE_SIZE + u;
            rgb_planar[i] = r;
            rgb_planar[n + i] = g;
            rgb_planar[2 * n + i] = b;
            gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
        }
    }
    Some(AlignedFace { rgb_planar, gray })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: [f32; 2], b: [f32; 2]) -> bool {
        (a[0] - b[0]).abs() < 1e-3 && (a[1] - b[1]).abs() < 1e-3
    }

    #[test]
    fn recovers_a_known_transform_exactly() {
        // Rotate 30°, scale 2.5, shift: the fit must find it again.
        let (s, t) = (2.5f32, 30f32.to_radians());
        let truth = Affine { a: s * t.cos(), b: s * t.sin(), tx: 12.0, ty: -7.0 };
        let src = ARCFACE_TEMPLATE;
        let dst = src.map(|p| truth.apply(p));
        let fit = similarity_transform(&src, &dst).unwrap();
        assert!((fit.a - truth.a).abs() < 1e-4 && (fit.b - truth.b).abs() < 1e-4);
        assert!((fit.tx - truth.tx).abs() < 1e-3 && (fit.ty - truth.ty).abs() < 1e-3);
    }

    #[test]
    fn inverse_undoes_transform() {
        let m = Affine { a: 0.8, b: -0.3, tx: 5.0, ty: 9.0 };
        let inv = m.inverse().unwrap();
        for p in ARCFACE_TEMPLATE {
            assert!(close(inv.apply(m.apply(p)), p));
        }
    }

    #[test]
    fn degenerate_points_are_rejected() {
        assert!(similarity_transform(&[[3.0, 3.0]; 5], &ARCFACE_TEMPLATE).is_none());
    }

    #[test]
    fn identity_alignment_copies_pixels() {
        // An image that is already a 112x112 aligned face maps to itself.
        let mut data = vec![0u8; FACE_SIZE * FACE_SIZE * 4];
        for (i, px) in data.chunks_mut(4).enumerate() {
            px.copy_from_slice(&[(i % 256) as u8, 7, 9, 255]);
        }
        let img = RgbaImage::new(FACE_SIZE as u32, FACE_SIZE as u32, &data).unwrap();
        let aligned = align_face(&img, &ARCFACE_TEMPLATE).unwrap();
        let n = FACE_SIZE * FACE_SIZE;
        for i in [0, 500, 6000, n - 1] {
            assert!((aligned.rgb_planar[i] - (i % 256) as f32).abs() < 1e-2);
            assert!((aligned.rgb_planar[n + i] - 7.0).abs() < 1e-3);
        }
    }
}
