use std::sync::Arc;

use tract_onnx::prelude::*;

use crate::align::FACE_SIZE;
use crate::{EMBEDDING_DIM, FaceError, Result, l2_normalize};

pub(crate) struct Embedder {
    plan: Arc<TypedRunnableModel>,
}

impl Embedder {
    pub fn new(model: InferenceModel) -> Result<Self> {
        let plan = model
            .with_input_fact(0, f32::fact([1, 3, FACE_SIZE, FACE_SIZE]).into())?
            .into_optimized()?
            .into_runnable()?;
        Ok(Embedder { plan })
    }

    /// `rgb_planar`: aligned face as R, G, B planes with values 0..255
    /// (SFace normalises internally).
    pub fn embed(&self, rgb_planar: &[f32]) -> Result<Vec<f32>> {
        let input = Tensor::from_shape(&[1, 3, FACE_SIZE, FACE_SIZE], rgb_planar)?;
        let out = self.plan.run(tvec!(input.into()))?;
        let mut v = out[0].try_as_plain_ram()?.as_slice::<f32>()?.to_vec();
        if v.len() != EMBEDDING_DIM {
            return Err(FaceError::Model(format!("expected {EMBEDDING_DIM} values, got {}", v.len())));
        }
        l2_normalize(&mut v);
        Ok(v)
    }
}
