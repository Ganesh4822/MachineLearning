use tract_onnx::prelude::*;

fn main() -> TractResult<()> {
    for path in std::env::args().skip(1) {
        println!("== {path}");
        let model = tract_onnx::onnx().model_for_path(&path)?;
        for (i, o) in model.input_outlets()?.iter().enumerate() {
            println!("  input {i}: {} {:?}", model.node(o.node).name, model.outlet_fact(*o)?);
        }
        for (i, o) in model.output_outlets()?.iter().enumerate() {
            println!("  output {i}: {} {:?}", model.node(o.node).name, model.outlet_fact(*o)?);
        }
        let t = std::time::Instant::now();
        let shape: &[usize] = if path.contains("sface") { &[1, 3, 112, 112] } else { &[1, 3, 640, 640] };
        let plan = model
            .with_input_fact(0, f32::fact(shape).into())?
            .into_optimized()?
            .into_runnable()?;
        println!("  optimized in {:?}", t.elapsed());
        let input: Tensor = tract_ndarray::Array4::<f32>::zeros((shape[0], shape[1], shape[2], shape[3])).into();
        let t = std::time::Instant::now();
        let out = plan.run(tvec!(input.into()))?;
        println!("  ran in {:?}; outputs: {:?}", t.elapsed(), out.iter().map(|o| o.shape().to_vec()).collect::<Vec<_>>());
    }
    Ok(())
}
