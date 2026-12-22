use crate::{
    batch,
    cad::{self, CadService},
    mesh_preview::{Angle, Camera},
    pdf,
};
use serde_json::json;
use std::{fs, thread, time::Duration};

pub fn run() -> Result<(), String> {
    let service = CadService::discover()?;
    let sample = service.generate(cad::EXAMPLE, None)?;
    if sample.summary() != "120 × 80 × 8 mm"
        || sample.facts()[0] != "4"
        || !sample.image_path().is_file()
        || sample.mesh_path(Angle::Iso).is_none()
    {
        return Err("示例尺寸、孔数或工程图验证失败。".into());
    }
    let reopened = service.open(&sample.project_path())?;
    if reopened.summary() != sample.summary() || reopened.parts() != sample.parts() {
        return Err("项目打开读回验证失败。".into());
    }
    let changed = service.generate("长度改为 126 mm", Some(reopened))?;
    if changed.summary() != "126 × 80 × 8 mm" {
        return Err("尺寸修改验证失败。".into());
    }
    let bytes = pdf::render(&changed.document.view)?;
    if !bytes.starts_with(b"%PDF-") || bytes.windows(6).any(|b| b == b"/Image") {
        return Err("矢量 PDF 验证失败。".into());
    }
    let vise = service.generate("平口钳", None)?;
    let mesh = vise.mesh.as_ref().ok_or("装配视口缺少网格。")?;
    let moving = mesh.pixels(Camera::new(Angle::Iso), false)?;
    let settled = mesh.pixels(Camera::new(Angle::Iso), true)?;
    if moving.len() != settled.len()
        || !moving.chunks_exact(4).all(|p| matches!(p[3], 0 | 255))
        || !settled.chunks_exact(4).any(|p| (1..255).contains(&p[3]))
    {
        return Err("装配静止画面的边缘平滑验证失败。".into());
    }
    let paper = crate::cad::sheet_fit([800., 600.], [297., 210.]);
    let (zoom, pan) = crate::cad::zoom_sheet(1., [15., -8.], [100., 40.], 100.);
    if 297. * paper >= 753. || 210. * paper >= 553. || (pan[0] + 85. * zoom - 100.).abs() > 0.001 {
        return Err("工程图整页适配或指针缩放验证失败。".into());
    }
    let mut view = Camera::new(Angle::Iso);
    let initial = mesh.preview(view)?;
    view.orbit(57., 25.);
    view.magnify(135.);
    let orbit = mesh.preview(view)?;
    view.explode = 1.;
    let exploded = mesh.preview(view)?;
    if initial == orbit || orbit == exploded {
        return Err("旋转、缩放或分解没有改变视口。".into());
    }
    // Staged paths survive the worker and produce distinct intermediate/final previews.
    let mut staged = vise.document.project.clone();
    staged["model"]["instances"][1]["explodePath"] = json!([[0, 0, 0], [0, 0, 30], [35, 0, 30]]);
    let stage_dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let stage_path = stage_dir.path().join("stage.drawingcad");
    fs::write(
        &stage_path,
        serde_json::to_vec(&staged).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let staged_doc = service.open(&stage_path)?;
    let staged_mesh = staged_doc.mesh.as_ref().ok_or("Missing staged mesh")?;
    if staged_doc.document.project["model"]["instances"][1]["explodePath"]
        != staged["model"]["instances"][1]["explodePath"]
    {
        return Err("Staged explosion path lost during worker round trip".into());
    }
    let mut stage_view = Camera::new(Angle::Iso);
    let zero = staged_mesh.preview(stage_view)?;
    stage_view.explode = 0.5;
    let midway = staged_mesh.preview(stage_view)?;
    stage_view.explode = 1.;
    let final_stage = staged_mesh.preview(stage_view)?;
    if zero == midway || midway == final_stage {
        return Err("Staged explosion poses were not rendered".into());
    }
    #[cfg(feature = "gpu-viewport")]
    staged_mesh.validate_gpu_mapping()?;
    let part = service
        .run_request(json!({"project":vise.document.project,"selection":2,"text":"单件出图"}))?;
    if part.document.scene.instances.len() != 1 {
        return Err("单件出图没有隔离所选零件。".into());
    }
    let folder = tempfile::tempdir().map_err(|e| e.to_string())?;
    let mut drawings = batch::Batch::start(&vise.document, folder.path())?;
    let path = loop {
        if let Some(result) = drawings.poll(false) {
            break result?;
        }
        thread::sleep(Duration::from_millis(45));
    };
    let mut zip = zip::ZipArchive::new(fs::File::open(path).map_err(|e| e.to_string())?)
        .map_err(|e| e.to_string())?;
    for key in [
        "model.drawingcad",
        "assembly.step",
        "drawing.pdf",
        "BOM.csv",
    ] {
        zip.by_name(key).map_err(|e| format!("{key}: {e}"))?;
    }
    if zip
        .file_names()
        .filter(|x| x.starts_with("parts/") && x.ends_with("/part.pdf"))
        .count()
        != 4
    {
        return Err("整套出图未包含全部四张独立零件图。".into());
    }

    let mut sketch = crate::sketch_model::Pad::default();
    sketch.push(crate::sketch_model::sample());
    let source = sketch.state.source();
    if source["sketch"]["entities"]
        .as_array()
        .is_none_or(|v| v.len() != 14)
    {
        return Err("草图样例不完整。".into());
    }
    let model = service.run_request(json!({"project":{},"extrusion":source}))?;
    if model.document.project["source"]["sketch"]["format"] != "drawing.sketch/1" {
        return Err("拉伸后的项目未保存可编辑草图。".into());
    }
    let sketch_path = sketch.export(folder.path())?;
    if !sketch_path.join("sketch.dxf").is_file() {
        return Err("草图 DXF 未保存。".into());
    }

    // Industrial mounting plate: exercise the same numerical edit as the inspector.
    let plate = crate::sketch_model::State::parse(&json!({
        "format":"drawing.sketch/1", "entities":[
            {"kind":"rect","layer":0,"x":0,"y":0,"a":120,"b":80},
            {"kind":"circle","layer":1,"x":12,"y":12,"a":3,"b":0},
            {"kind":"circle","layer":1,"x":108,"y":12,"a":3,"b":0},
            {"kind":"circle","layer":1,"x":12,"y":68,"a":3,"b":0},
            {"kind":"circle","layer":1,"x":108,"y":68,"a":3,"b":0}
        ]
    }))?;
    sketch.push(plate);
    let before = service.run_request(json!({"project":{},"extrusion":sketch.state.source()}))?;
    check_plate(&before, 6.)?;
    sketch.selected = Some(1);
    let original = sketch.state.sketch.entities[1].clone();
    let history = sketch.undo.len();
    if sketch
        .edit_dimensions(1, &original, &["12", "12", "0"])
        .is_ok()
        || sketch
            .edit_dimensions(1, &original, &["12", "12", "NaN"])
            .is_ok()
        || sketch.edit_dimensions(1, &original, &["12", "12", "6"])?
        || sketch.undo.len() != history
    {
        return Err("无效输入或不变尺寸修改了撤销历史。".into());
    }
    sketch.locked = 2;
    if sketch
        .edit_dimensions(1, &original, &["12", "12", "8"])
        .is_ok()
    {
        return Err("锁定图层的尺寸被修改。".into());
    }
    sketch.locked = 0;
    if !sketch.edit_dimensions(1, &original, &["12", "12", "8"])? {
        return Err("未应用直径修改。".into());
    }
    sketch.back(false);
    if sketch.state.sketch.entities[1].a != 3. {
        return Err("撤销没有恢复 Ø6。".into());
    }
    sketch.back(true);
    if sketch.state.sketch.entities[1].a != 4. {
        return Err("重做没有恢复 Ø8。".into());
    }
    let edited = service.run_request(json!({"project":{},"extrusion":sketch.state.source()}))?;
    check_plate(&edited, 8.)?;
    // Delete only this temporary PNG cache, not the document or vector sheet.
    fs::remove_file(edited.image_path()).map_err(|e| e.to_string())?;
    let exported = edited.document.export(folder.path())?;
    let reopened = service.open(&exported.join("model.drawingcad"))?;
    check_plate(&reopened, 8.)?;
    let source = &reopened.document.project["source"];
    if source["sketch"]["entities"][1]["a"].as_f64() != Some(4.) {
        return Err("重新打开后未保留可编辑的 Ø8 圆孔。".into());
    }
    let holes = fs::read_to_string(exported.join("model.holes.csv")).map_err(|e| e.to_string())?;
    if !holes.lines().any(|row| row == "H1,12,12,6,8") || holes.lines().count() != 5 {
        return Err("导出孔表未记录 Ø8 或四孔数量不符。".into());
    }
    let bytes = fs::read(exported.join("model.pdf")).map_err(|e| e.to_string())?;
    if !bytes.starts_with(b"%PDF-")
        || bytes.windows(6).any(|b| b == b"/Image")
        || bytes != pdf::render(&reopened.document.view)?
        || bytes == pdf::render(&before.document.view)?
    {
        return Err("更新后的矢量 PDF 没有通过导出读回验证。".into());
    }
    let edited_sketch = sketch.export(folder.path())?;
    let dxf = fs::read_to_string(edited_sketch.join("sketch.dxf")).map_err(|e| e.to_string())?;
    if !dxf.contains("0\r\nCIRCLE\r\n8\r\nCUT\r\n10\r\n12\r\n20\r\n12\r\n40\r\n4\r\n") {
        return Err("草图 DXF 未保留半径 4 mm。".into());
    }
    if fs::metadata(exported.join("model.step"))
        .map_err(|e| e.to_string())?
        .len()
        < 1024
    {
        return Err("STEP 导出为空。".into());
    }

    Ok(())
}

fn check_plate(model: &cad::Model, diameter: f64) -> Result<(), String> {
    let holes = model.document.info["holes"]
        .as_array()
        .ok_or("安装板没有实测孔表。")?;
    if model.summary() != "120 × 80 × 6 mm"
        || holes.len() != 4
        || !holes.iter().enumerate().all(|(i, h)| {
            h["x"].as_f64() == Some(if i % 2 == 0 { 12. } else { 108. })
                && h["y"].as_f64() == Some(if i < 2 { 12. } else { 68. })
                && h["diameter"].as_f64() == Some(if i == 0 { diameter } else { 6. })
        })
    {
        return Err(format!(
            "安装板外形或实测孔表不符（目标首孔 Ø{diameter}）：{holes:?}"
        ));
    }
    Ok(())
}

#[cfg(feature = "gpu-viewport")]
pub fn run_gpu(export: Option<&std::path::Path>) -> Result<(), String> {
    let service = CadService::discover()?;
    let vise = service.generate("平口钳", None)?;
    let mesh = vise.mesh.as_ref().ok_or("GPU test model has no mesh")?;
    mesh.validate_gpu_mapping()?;
    let mut camera = Camera::new(Angle::Iso);
    let mut previous = Vec::new();
    let mut render_ms = Vec::new();
    let mut adapter = String::new();
    for i in 0..12 {
        if i > 0 {
            camera.orbit(12., 3.);
            camera.time = i as f32 / 16.;
        }
        let (frame, name, samples, ms) = mesh.verify_gpu(camera)?;
        if samples != 4
            || frame.len() != 1200 * 864 * 4
            || !frame.chunks_exact(4).any(|p| (1..255).contains(&p[3]))
            || !frame.chunks_exact(4).any(|p| p[3] == 255)
            || frame == previous
        {
            return Err(format!(
                "GPU frame {i}: missing model, MSAA coverage, or camera/motion change"
            ));
        }
        if i == 0 {
            if let Some(path) = export {
                let mut rgba = frame.clone();
                for p in rgba.chunks_exact_mut(4) {
                    p.swap(0, 2);
                }
                image::save_buffer(path, &rgba, 1200, 864, image::ColorType::Rgba8)
                    .map_err(|e| e.to_string())?;
            }
        } else {
            render_ms.push(ms);
        }
        adapter = name;
        previous = frame;
    }
    let cam = Camera::new(Angle::Iso);
    let (initial, _, _, _) = mesh.verify_gpu(cam)?;
    let (motion, _, _, _) = mesh.verify_gpu(Camera { time: 0.6, ..cam })?;
    let (exploded, _, _, _) = mesh.verify_gpu(Camera {
        explode: 0.75,
        ..cam
    })?;
    let (selected, _, _, _) = mesh.verify_gpu(Camera {
        picked: Some(0),
        ..cam
    })?;
    if initial == motion || initial == exploded || initial == selected {
        return Err("GPU motion, exploded placement or selected-instance highlight did not change the frame".into());
    }
    if mesh.verify_gpu(cam)?.0 != initial {
        return Err("GPU reset did not restore the original model frame".into());
    }
    let average = render_ms.iter().sum::<f64>() / render_ms.len() as f64;
    let peak = render_ms.iter().copied().fold(0., f64::max);
    println!(
        "OK: SolidCraft GPU viewport; adapter={adapter}; 4x MSAA; 1200x864; 12 distinct orbit + motion frames with antialiased transparent edges; projection/picking, pose, explosion, selection, reset verified; warm frame average={average:.1} ms, max={peak:.1} ms"
    );
    Ok(())
}

/// End-to-end UI backend acceptance. Cannot contact a remote service or use a real API key.
pub fn run_agent(base: &str, photo: &std::path::Path) -> Result<(), String> {
    use crate::{
        agent_data::{Config, ReferenceData},
        cad::BuildOutput,
    };
    let config = Config {
        url: base.into(),
        key: "sentinel".into(),
        model: "vision-mock".into(),
    }
    .validate(true)?;
    let url = url::Url::parse(&config.url).map_err(|_| "invalid test endpoint")?;
    if !matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]")) {
        return Err("agent self-test requires loopback".into());
    }
    let service = CadService::discover()?;
    let stop = std::sync::atomic::AtomicBool::new(false);
    let BuildOutput::Card(models) =
        service.run_controlled(json!({"discover":config.json()}), &stop, |_| {})?
    else {
        return Err("model discovery returned a model".into());
    };
    if models["count"] != 2 || models["models"] != json!(["text-mock", "vision-mock"]) {
        return Err("model list mismatch".into());
    }
    let reference = ReferenceData::read(photo)?;
    if reference.width != 120
        || reference.height != 80
        || !reference.url.starts_with("data:image/png;base64,")
    {
        return Err("reference decode/encode failed".into());
    }
    let mut request = json!({"project":{},"config":config.json(),"text":"根据参考图新建安装板","referenceInstruction":"根据参考图新建安装板","image":reference.url});
    let BuildOutput::Card(ask) = service.run_controlled(request.clone(), &stop, |_| {})? else {
        return Err("expected size question before building".into());
    };
    if ask["ask"] != true {
        return Err("expected dimension question".into());
    }
    request["answerTo"] = ask;
    request["text"] = json!("8 mm");
    let BuildOutput::Model(model) = service.run_controlled(request, &stop, |_| {})? else {
        return Err("image follow-up failed to build".into());
    };
    if model.summary() != "100 × 60 × 8 mm"
        || model.facts()[0] != "2"
        || !model.image_path().is_file()
    {
        return Err("reference-generated actual CAD dimensions or holes mismatch".into());
    }
    let saved = std::fs::read_to_string(model.project_path()).map_err(|e| e.to_string())?;
    if saved.contains("sentinel") || saved.contains("data:image") {
        return Err("credential or reference image stored in CAD document".into());
    }
    let pdf = pdf::render(&model.document.view)?;
    if !pdf.starts_with(b"%PDF-") || pdf.windows(6).any(|v| v == b"/Image") {
        return Err("reference model did not produce a vector PDF".into());
    }
    println!(
        "OK: discovered 2 models; real PNG decoded and normalized; image + dimension follow-up built 100 x 60 x 8 mm / 2 holes; vector PDF; no key or photo in saved CAD."
    );
    Ok(())
}

/// Release checks must use a dedicated scratch profile; never touch a real user's stored key.
pub fn run_production() -> Result<(), String> {
    use crate::{agent_data::Config, provider_profile, sketch_model::Pad};
    let profile = std::env::var_os("DRAWING_GPUI_PROFILE")
        .map(std::path::PathBuf::from)
        .filter(|p| p.is_absolute())
        .ok_or("production test needs a dedicated absolute DRAWING_GPUI_PROFILE")?;
    if profile.join("agent-provider.json").exists() || profile.join("last-sketch.json").exists() {
        return Err("production test profile is not empty".into());
    }
    if !Pad::default().state.sketch.entities.is_empty() {
        return Err("blank workspace unexpectedly contains demonstration sketch".into());
    }
    let config = Config {
        url: "https://example.invalid/v1".into(),
        model: "vision-test".into(),
        key: "synthetic-test-key-not-a-real-credential".into(),
    }
    .validate(true)?;
    provider_profile::save(&config, false, true)?;
    let raw =
        std::fs::read_to_string(profile.join("agent-provider.json")).map_err(|e| e.to_string())?;
    let read = provider_profile::load();
    if raw.contains(&config.key)
        || !read.config.key.is_empty()
        || read.enabled
        || read.config.model != config.model
    {
        return Err("session-only key persistence policy failed".into());
    }
    if provider_profile::CAN_REMEMBER {
        provider_profile::save(&config, true, true)?;
        let raw = std::fs::read_to_string(profile.join("agent-provider.json"))
            .map_err(|e| e.to_string())?;
        let loaded = provider_profile::load();
        if raw.contains(&config.key)
            || loaded.config.key != config.key
            || !loaded.enabled
            || !loaded.remember
        {
            return Err("protected key roundtrip failed".into());
        }
        provider_profile::save(&config, true, false)?;
        if provider_profile::load().enabled {
            return Err("disconnect state was not saved".into());
        }
        provider_profile::save(&config, false, true)?;
        if !provider_profile::load().config.key.is_empty() {
            return Err("unchecking remember did not remove stored key".into());
        }
    }
    let service = CadService::discover()?;
    let model = service.generate(cad::EXAMPLE, None)?;
    let folder = tempfile::tempdir().map_err(|e| e.to_string())?;
    let saved = crate::cad::save_project_file(
        &folder.path().join("release-check.drawingcad"),
        &model.document.project,
    )?;
    let reopened = service.open(&saved)?;
    if reopened.summary() != model.summary() || reopened.facts() != model.facts() {
        return Err("saved CAD did not reopen correctly".into());
    }
    if crate::cad::save_project_file(
        &folder.path().join("release-check"),
        &model.document.project,
    )
    .is_ok()
    {
        return Err("implicit extension could overwrite an existing document".into());
    }
    println!(
        "OK: empty sketch; provider preferences with session-only key, optional current-user DPAPI protection and disconnect; explicit project save/reopen, no silent extension overwrite."
    );
    Ok(())
}
