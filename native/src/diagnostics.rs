// Run the packaged kernel in its normal isolated task directory, without user data.
use crate::engine::{self, Job, Outcome, Result};
use serde_json::{Value, json};
use std::time::{Duration, Instant};

pub fn start() -> Result<Job> {
    let sketch: Value = serde_json::from_str(include_str!("../../examples/panel.drawing"))
        .map_err(|_| "样例草图损坏")?;
    let mut job = Job::launch(
        json!({"project":{},"extrusion":{"sketch":sketch,"params":{"thickness":6,"radius":4,"chamfer":0.5}}}),
        false,
    )?;
    job.test = true;
    Ok(job)
}
fn verify(result: Result<Outcome>) -> Result<()> {
    let Outcome::Built(doc) = result? else {
        return Err("未收到建模结果".into());
    };
    if doc.info["size"] != json!([120, 70, 6])
        || doc.info["holes"].as_array().map(Vec::len) != Some(5)
        || !doc.warnings().is_empty()
    {
        return Err("样件外形、孔数或实体检查失败".into());
    }
    let dir = tempfile::TempDir::new().map_err(|_| "无法创建自检目录")?;
    let folder = doc.export(dir.path())?;
    let project = engine::import(&folder.join("model.drawingcad"))?;
    if project != doc.project {
        return Err("项目读回不一致".into());
    }
    for (name, needle) in [
        ("step", "ISO-10303-21"),
        ("dxf", "DIMENSION"),
        ("pdf", "%PDF-"),
        ("svg", "<svg"),
    ] {
        let bytes = engine::read(&folder.join(format!("model.{name}")), 16 << 20)?;
        if !bytes.windows(needle.len()).any(|s| s == needle.as_bytes()) {
            return Err(format!("{name} 输出检查失败"));
        }
    }
    Ok(())
}
pub fn finish(outcome: Result<Outcome>, ms: u128) -> Result<String> {
    let result = verify(outcome);
    engine::log(
        if result.is_ok() {
            "test.ok"
        } else {
            "test.failed"
        },
        ms,
    );
    result.map(|_| {
        format!(
            "自检通过 · {:.1} 秒 · 草图、实体、项目、STEP、DXF、SVG、PDF",
            ms as f32 / 1000.
        )
    })
}
pub fn run() -> Result<String> {
    let start_time = Instant::now();
    let mut job = start()?;
    loop {
        if let Some(out) = job.poll() {
            return finish(out, start_time.elapsed().as_millis());
        }
        std::thread::sleep(Duration::from_millis(40));
    }
}
