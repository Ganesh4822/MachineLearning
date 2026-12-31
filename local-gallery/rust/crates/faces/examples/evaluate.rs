//! Run the face pipeline on labelled photos and report how well it separates
//! people.
//!
//! cargo run --release -p gallery-faces --example evaluate -- \
//!     <models dir> <output dir> label=path/to/photo.jpg ...
//!
//! Use the label "multi" for photos with several people (excluded from the
//! same/different statistics). Writes `sheet.png` (all aligned faces in a
//! row, in printed order) to the output dir.

use std::path::{Path, PathBuf};
use std::time::Instant;

use gallery_faces::{FaceEngine, RgbaImage, quality_parts, similarity};
use image::{DynamicImage, ImageDecoder, ImageReader, RgbImage, imageops};

fn load(path: &Path) -> image::RgbaImage {
    let mut decoder = ImageReader::open(path).unwrap().with_guessed_format().unwrap().into_decoder().unwrap();
    let orientation = decoder.orientation().unwrap();
    let mut img = DynamicImage::from_decoder(decoder).unwrap();
    img.apply_orientation(orientation);
    // Mimic the phone: power-of-two downsampling to roughly 1000-2000 px.
    let mut img = img.to_rgba8();
    while img.width().max(img.height()) / 2 >= 960 {
        img = imageops::resize(&img, img.width() / 2, img.height() / 2, imageops::FilterType::Triangle);
    }
    img
}

fn main() {
    let mut args = std::env::args().skip(1);
    let models = PathBuf::from(args.next().expect("models dir"));
    let out_dir = PathBuf::from(args.next().expect("output dir"));
    std::fs::create_dir_all(&out_dir).unwrap();

    let t = Instant::now();
    let engine = FaceEngine::load(
        &models.join("face_detection_yunet_2026may.onnx"),
        &models.join("face_recognition_sface_2021dec.onnx"),
    )
    .expect("load models");
    println!("models loaded in {:.0?}", t.elapsed());

    let mut faces: Vec<(String, Vec<f32>)> = Vec::new();
    let mut crops: Vec<Vec<u8>> = Vec::new();
    let mut detect_ms = Vec::new();
    for arg in args {
        let (label, path) = arg.split_once('=').expect("label=path");
        let img = load(Path::new(path));
        let rgba = RgbaImage::new(img.width(), img.height(), img.as_raw()).unwrap();
        let t = Instant::now();
        let dets = engine.detect(&rgba).unwrap();
        let t_det = t.elapsed();
        let t = Instant::now();
        let found = engine.analyze(&rgba).unwrap();
        let t_all = t.elapsed();
        detect_ms.push(t_det.as_secs_f64() * 1000.0);
        println!(
            "\n{label:<10} {:<45} {}x{}  detections {}  usable faces {}  (detect {:.0?}, full {:.0?})",
            path.rsplit('/').next().unwrap(),
            img.width(),
            img.height(),
            dets.len(),
            found.len(),
            t_det,
            t_all
        );
        for f in &found {
            let q = quality_parts(&f.detection, f.sharpness);
            let b = f.detection.bbox;
            println!(
                "   face #{:<2} box {:>4.0},{:>4.0} {:>4.0}x{:<4.0} score {:.2}  sharp {:>6.0}  quality {:.2} (size {:.2} pose {:.2} sharp {:.2} conf {:.2})",
                faces.len(), b.x, b.y, b.w, b.h, f.detection.score, f.sharpness, f.quality,
                q.size, q.pose, q.sharpness, q.confidence
            );
            crops.push(FaceEngine::aligned_rgb(&rgba, &f.detection).unwrap());
            faces.push((label.to_string(), f.embedding.clone()));
        }
    }

    // Contact sheet of aligned faces, 8 per row.
    if !crops.is_empty() {
        let cols = 8.min(crops.len()) as u32;
        let rows = crops.len().div_ceil(8) as u32;
        let mut sheet = RgbImage::new(cols * 114, rows * 114);
        for (i, c) in crops.iter().enumerate() {
            let tile = RgbImage::from_raw(112, 112, c.clone()).unwrap();
            imageops::overlay(&mut sheet, &tile, (i as u32 % 8 * 114) as i64, (i as u32 / 8 * 114) as i64);
        }
        sheet.save(out_dir.join("sheet.png")).unwrap();
    }

    // Same-person vs different-person similarity.
    let mut same = Vec::new();
    let mut diff = Vec::new();
    for i in 0..faces.len() {
        for j in i + 1..faces.len() {
            let (li, ei) = &faces[i];
            let (lj, ej) = &faces[j];
            if li == "multi" || lj == "multi" {
                continue;
            }
            let s = similarity(ei, ej);
            if li == lj { same.push((s, i, j)) } else { diff.push((s, i, j)) }
        }
    }
    let stats = |v: &Vec<(f32, usize, usize)>| {
        let n = v.len() as f32;
        let min = v.iter().map(|x| x.0).fold(f32::MAX, f32::min);
        let max = v.iter().map(|x| x.0).fold(f32::MIN, f32::max);
        let mean = v.iter().map(|x| x.0).sum::<f32>() / n;
        format!("n={} min {:.3} mean {:.3} max {:.3}", v.len(), min, mean, max)
    };
    println!("\nsame person:      {}", stats(&same));
    println!("different people: {}", stats(&diff));
    same.sort_by(|a, b| a.0.total_cmp(&b.0));
    diff.sort_by(|a, b| b.0.total_cmp(&a.0));
    println!("lowest same-person pairs:");
    for (s, i, j) in same.iter().take(5) {
        println!("   {s:.3}  #{i} {}  vs  #{j} {}", faces[*i].0, faces[*j].0);
    }
    println!("highest different-people pairs:");
    for (s, i, j) in diff.iter().take(5) {
        println!("   {s:.3}  #{i} {}  vs  #{j} {}", faces[*i].0, faces[*j].0);
    }
    // Multi-person photos: best match label for each face.
    for (i, (l, e)) in faces.iter().enumerate() {
        if l != "multi" {
            continue;
        }
        let best = faces
            .iter()
            .enumerate()
            .filter(|(_, (l2, _))| l2 != "multi")
            .map(|(j, (l2, e2))| (similarity(e, e2), j, l2))
            .max_by(|a, b| a.0.total_cmp(&b.0));
        if let Some((s, j, l2)) = best {
            println!("multi face #{i}: closest is #{j} {l2} ({s:.3})");
        }
    }
    let mean_det = detect_ms.iter().sum::<f64>() / detect_ms.len() as f64;
    println!("\nmean detection time {mean_det:.0} ms per photo (both passes)");
}
