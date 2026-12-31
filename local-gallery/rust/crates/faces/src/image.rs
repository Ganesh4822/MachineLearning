use crate::{FaceError, Result};

/// A borrowed, tightly packed RGBA8 image (what Android's ARGB_8888
/// bitmaps contain in memory).
#[derive(Clone, Copy)]
pub struct RgbaImage<'a> {
    width: usize,
    height: usize,
    data: &'a [u8],
}

impl<'a> RgbaImage<'a> {
    pub fn new(width: u32, height: u32, data: &'a [u8]) -> Result<Self> {
        let (w, h) = (width as usize, height as usize);
        if w == 0 || h == 0 {
            return Err(FaceError::BadImage("empty image".into()));
        }
        if data.len() != w * h * 4 {
            return Err(FaceError::BadImage(format!(
                "expected {} bytes for {w}x{h} RGBA, got {}",
                w * h * 4,
                data.len()
            )));
        }
        Ok(RgbaImage { width: w, height: h, data })
    }

    pub fn width(&self) -> usize {
        self.width
    }

    pub fn height(&self) -> usize {
        self.height
    }

    /// Bilinear sample of R, G, B at a continuous position (pixel centres
    /// sit on integer coordinates). Outside the image counts as black.
    #[inline]
    pub(crate) fn sample(&self, x: f32, y: f32) -> [f32; 3] {
        let x0 = x.floor();
        let y0 = y.floor();
        let fx = x - x0;
        let fy = y - y0;
        let (x0, y0) = (x0 as isize, y0 as isize);
        let mut acc = [0f32; 3];
        for (dy, wy) in [(0isize, 1.0 - fy), (1, fy)] {
            for (dx, wx) in [(0isize, 1.0 - fx), (1, fx)] {
                let w = wx * wy;
                if w == 0.0 {
                    continue;
                }
                let (px, py) = (x0 + dx, y0 + dy);
                if px < 0 || py < 0 || px >= self.width as isize || py >= self.height as isize {
                    continue;
                }
                let i = (py as usize * self.width + px as usize) * 4;
                acc[0] += w * self.data[i] as f32;
                acc[1] += w * self.data[i + 1] as f32;
                acc[2] += w * self.data[i + 2] as f32;
            }
        }
        acc
    }

    /// Resize by `scale` into the top-left of a `canvas`×`canvas` square
    /// (rest black), as planar float channels in `order` (indices into
    /// R=0, G=1, B=2), values 0..255. When shrinking, each output pixel
    /// averages a grid of samples so small details do not alias.
    pub(crate) fn letterbox_planar(&self, canvas: usize, scale: f32, order: [usize; 3]) -> Vec<f32> {
        let plane = canvas * canvas;
        let mut out = vec![0f32; 3 * plane];
        let out_w = ((self.width as f32 * scale).round() as usize).min(canvas);
        let out_h = ((self.height as f32 * scale).round() as usize).min(canvas);
        let k = (1.0 / scale).ceil().clamp(1.0, 8.0) as usize; // samples per axis
        let inv = 1.0 / scale;
        let norm = 1.0 / (k * k) as f32;
        for oy in 0..out_h {
            for ox in 0..out_w {
                let mut acc = [0f32; 3];
                for sy in 0..k {
                    // centre of sub-sample, mapped to source pixel coordinates
                    let y = (oy as f32 + (sy as f32 + 0.5) / k as f32) * inv - 0.5;
                    for sx in 0..k {
                        let x = (ox as f32 + (sx as f32 + 0.5) / k as f32) * inv - 0.5;
                        let s = self.sample(x, y);
                        acc[0] += s[0];
                        acc[1] += s[1];
                        acc[2] += s[2];
                    }
                }
                let idx = oy * canvas + ox;
                for (c, &src) in order.iter().enumerate() {
                    out[c * plane + idx] = acc[src] * norm;
                }
            }
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_wrong_buffer_size() {
        assert!(RgbaImage::new(2, 2, &[0; 15]).is_err());
        assert!(RgbaImage::new(0, 2, &[]).is_err());
        assert!(RgbaImage::new(2, 2, &[0; 16]).is_ok());
    }

    #[test]
    fn bilinear_sampling() {
        // 2x1 image: black, white.
        let data = [0, 0, 0, 255, 255, 255, 255, 255];
        let img = RgbaImage::new(2, 1, &data).unwrap();
        assert_eq!(img.sample(0.0, 0.0), [0.0; 3]);
        assert_eq!(img.sample(1.0, 0.0), [255.0; 3]);
        assert_eq!(img.sample(0.5, 0.0), [127.5; 3]);
        assert_eq!(img.sample(-5.0, 0.0), [0.0; 3]); // outside = black
    }

    #[test]
    fn letterbox_keeps_colours_and_pads_black() {
        // 4x2 pure red image scaled by 0.5 into a 4x4 canvas.
        let data: Vec<u8> = (0..8).flat_map(|_| [200u8, 10, 20, 255]).collect();
        let img = RgbaImage::new(4, 2, &data).unwrap();
        let planes = img.letterbox_planar(4, 0.5, [2, 1, 0]); // BGR
        let plane = 16;
        // Top-left 2x1 region is filled (interior pixel checked), rest is padding.
        assert!((planes[0] - 20.0).abs() < 1e-3); // B
        assert!((planes[plane] - 10.0).abs() < 1e-3); // G
        assert!((planes[2 * plane] - 200.0).abs() < 1e-3); // R
        assert_eq!(planes[2 * 4 + 2], 0.0); // row 2 is padding
    }
}
