# Face models

The app finds and recognises faces with two ONNX models from the
[OpenCV Model Zoo](https://github.com/opencv/opencv_zoo), run on the phone
by `tract` (pure Rust). The model files are not stored in git: the Android
build downloads them (task `downloadFaceModels`, run automatically) and
checks their SHA-256. Nothing is downloaded at runtime.

| File | What it does | Size | Licence | SHA-256 |
|---|---|---|---|---|
| `face_detection_yunet_2026may.onnx` | YuNet: finds faces and 5 landmarks | 230 KB | MIT ([LICENSE-yunet.txt](LICENSE-yunet.txt)) | `ebafce4e3c118d6554634be5c27ab333b4c047a9a8c3faf1d7cf93101c22f0f0` |
| `face_recognition_sface_2021dec.onnx` | SFace: 128-number description of a face | 38.7 MB | Apache-2.0 ([LICENSE-sface.txt](LICENSE-sface.txt)) | `0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79` |

Both come from opencv_zoo commit `48b10fa505aeb51fbd127fc60a5c660040e823b7`.

To get them for the PC tool without building the app, from `local-gallery/`:

```bash
cd android && ./gradlew downloadFaceModels
```

Notes:
- The smaller int8 version of SFace uses an operator (`QLinearMul`) that
  `tract` does not support, so the full-precision model is used.
- YuNet only finds faces of roughly 10–300 px, so the engine runs it at 640
  and 320 px and merges the results.
