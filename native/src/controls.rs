use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
fn term(s: &str) -> &str {
    match s {
        "add" => "添加",
        "cut" => "切除",
        "intersect" => "相交",
        "box" => "长方体",
        "sphere" => "球体",
        "cylinder" => "圆柱",
        "slot" => "腰形槽",
        "loft" => "放样",
        "extrude" => "拉伸",
        "revolve" => "回转",
        "fillet" => "圆角",
        "chamfer" => "倒角",
        "at" => "位置",
        "size" => "尺寸",
        "angle" => "角度",
        "radius" => "半径",
        "length" => "长度",
        "height" => "高度",
        "width" => "宽度",
        "pattern" => "阵列",
        "pitch" => "间距",
        "count" => "数量",
        "grid" => "行列",
        "sections" => "截面",
        "points" => "轮廓",
        "center" => "中心",
        _ => s,
    }
}
fn values(ui: &mut Ui, v: &mut Value, name: &str) {
    match v {
        Value::Number(num) => {
            let mut n = num.as_f64().unwrap();
            if ui
                .add(
                    DragValue::new(&mut n)
                        .speed(0.1)
                        .max_decimals(5)
                        .prefix(name),
                )
                .changed()
            {
                *v = json!(n)
            }
        }
        Value::Array(a) => {
            for n in a {
                values(ui, n, "")
            }
        }
        Value::Object(o) => {
            for (k, n) in o {
                values(ui, n, &format!("{} ", term(k)))
            }
        }
        _ => {}
    }
}
fn edit(ui: &mut Ui, p: &mut Value) {
    if !p["template"].is_null() && ui.button("恢复默认图框").clicked() {
        p["template"] = Value::Null
    }
    let m = &mut p["model"];
    if m["spec"].is_null() {
        m["spec"] = json!({})
    }
    let spec = &mut m["spec"];
    ui.strong("制图规范");
    ui.horizontal(|ui| {
        for (key, label) in [("hidden", "隐藏线"), ("iso", "轴测图"), ("pitch", "孔距")] {
            let mut on = spec[key].as_bool().unwrap_or(true);
            if ui.checkbox(&mut on, label).changed() {
                spec[key] = json!(on)
            }
        }
    });
    ui.horizontal(|ui| {
        ui.label("小数位");
        let mut digits = spec["digits"].as_u64().unwrap_or(3);
        if ui.add(DragValue::new(&mut digits).range(0..=3)).changed() {
            spec["digits"] = json!(digits)
        }
        ui.label("比例");
        let mut scale = spec["scale"].as_f64().unwrap_or(0.);
        let title = |v: f64| {
            if v == 0. {
                "自动".to_string()
            } else if v >= 1. {
                format!("{v} : 1")
            } else {
                format!("1 : {:.0}", 1. / v)
            }
        };
        ComboBox::from_id_salt("scale")
            .selected_text(title(scale))
            .show_ui(ui, |ui| {
                for v in [
                    0., 10., 5., 2., 1., 0.5, 0.25, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001,
                ] {
                    if ui.selectable_value(&mut scale, v, title(v)).clicked() {
                        spec["scale"] = json!(scale)
                    }
                }
            });
    });
    ui.collapsing("外形验收  ·  mm", |ui| {
        if spec["target"].is_null() {
            spec["target"] = json!([null, null, null])
        }
        for (i, label) in ["X", "Y", "Z"].iter().enumerate() {
            ui.horizontal(|ui| {
                let n = &mut spec["target"][i];
                let mut on = !n.is_null();
                if ui.checkbox(&mut on, *label).changed() {
                    *n = if on { json!(100) } else { Value::Null }
                }
                values(ui, n, "");
            });
        }
        if spec["tolerance"].is_null() {
            spec["tolerance"] = json!(0.1)
        }
        values(ui, &mut spec["tolerance"], "允许偏差 ± ");
    });
    ui.separator();
    ui.strong("零件特征  ·  mm");
    for part in m["parts"].as_array_mut().unwrap() {
        let title = format!(
            "{}    /    {}",
            part["name"].as_str().unwrap(),
            part["id"].as_str().unwrap()
        );
        ui.collapsing(title, |ui| {
            for (i, f) in part["features"]
                .as_array_mut()
                .unwrap()
                .iter_mut()
                .enumerate()
            {
                ui.label(format!(
                    "{:02}    {}   {}",
                    i + 1,
                    term(f["op"].as_str().unwrap_or("")),
                    term(f["shape"].as_str().unwrap_or(""))
                ));
                for (k, n) in f.as_object_mut().unwrap() {
                    if n.is_number() || n.is_array() || n.is_object() {
                        ui.horizontal_wrapped(|ui| {
                            small(ui, term(k));
                            values(ui, n, "")
                        });
                    }
                }
            }
        });
    }
}
impl Studio {
    pub(super) fn open(&mut self, kind: Pick) {
        if self.job.is_some() {
            return;
        }
        self.pick = kind;
        if matches!(kind, Pick::Export | Pick::Batch | Pick::Pdf | Pick::Sketch) {
            self.file.pick_directory()
        } else {
            self.file.pick_file()
        }
    }
    fn picked(&mut self, path: PathBuf) -> engine::Result<()> {
        if self.job.is_some() {
            return Err("请等待当前任务完成".into());
        }
        match self.pick {
            Pick::Sketch => {
                let dir = self.pad.export(&path)?;
                self.pad.note = format!("已保存到 {}", dir.display());
                engine::log("sketch.export", 0);
            }
            Pick::Open => {
                let v = engine::json_file(&path, 4 << 20)?;
                if v["format"] == "drawing.sketch/1"
                    || v["format"] == "drawing.plan/1"
                    || v.get("sketch").is_some()
                {
                    self.pad.load(&v)?;
                    self.cam.play = false;
                    self.editor = None;
                    return Ok(());
                }
                let project = engine::import(&path)?;
                self.launch(json!({"project":project}), false)
            }
            Pick::Frame => {
                let mut project = self.doc().project.clone();
                project["template"] = json!(
                    String::from_utf8(engine::read(&path, 524288)?)
                        .map_err(|_| "请使用 UTF-8 文本 DXF")?
                );
                self.launch(json!({"project":project}), false)
            }
            Pick::Image => {
                let bytes = engine::read(&path, 5_900_000)?;
                if !bytes.starts_with(&[255, 216, 255]) {
                    return Err("请使用 5.9 MB 以内的 JPEG 参考图".into());
                }
                self.agent.image =
                    Some(format!("data:image/jpeg;base64,{}", STANDARD.encode(bytes)));
            }
            Pick::Pdf => {
                if self.draft.is_some() {
                    return Err("请先采纳草案".into());
                }
                let file = pdf::save(&path, &self.accepted.view)?;
                engine::log("pdf.save", 0);
                self.say(
                    false,
                    format!(
                        "已保存 {}。请在阅读器中按 Ctrl + P，选择实际大小打印。",
                        file.display()
                    ),
                );
                self.saved_pdf = Some(file);
            }
            Pick::Batch => {
                if self.draft.is_some() || self.batch.is_some() {
                    return Err("请先完成审核或等待上一套图纸导出".into());
                }
                self.batch = Some(batch::Batch::start(&self.accepted, &path)?);
            }
            Pick::Export => {
                if self.draft.is_some() {
                    return Err("请先审核草案".into());
                }
                let dest = self.accepted.export(&path)?;
                engine::log("project.export", 0);
                self.say(
                    false,
                    format!(
                        "已导出项目、STEP、STL、DXF、PDF、SVG 和报告至 {}",
                        dest.display()
                    ),
                );
            }
        }
        Ok(())
    }
    pub(super) fn dialogs(&mut self, ctx: &Context) {
        if let Some(file) = self.saved_pdf.clone() {
            let mut visible = true;
            Window::new("PDF 已保存")
                .open(&mut visible)
                .collapsible(false)
                .resizable(false)
                .anchor(Align2::CENTER_CENTER, Vec2::ZERO)
                .show(ctx, |ui| {
                    ui.set_max_width(420.);
                    ui.label(file.display().to_string());
                    small(ui, "打印时请选择实际大小或 100%，避免纸张缩放改变比例。");
                    ui.horizontal(|ui| {
                        if primary(ui, "用系统阅读器打开") {
                            if let Err(e) = pdf::open(&file) {
                                self.say(false, e)
                            }
                            self.saved_pdf = None;
                        }
                        if btn(ui, "完成", false) {
                            self.saved_pdf = None
                        }
                    });
                });
            if !visible {
                self.saved_pdf = None
            }
        }
        self.file.update(ctx);
        if let Some(path) = self.file.take_picked() {
            if let Err(e) = self.picked(path) {
                self.pad.note = e.clone();
                self.say(false, e)
            }
        }
        Window::new("设计助手设置").open(&mut self.settings).collapsible(false).default_width(420.).show(ctx,|ui|{
 ui.checkbox(&mut self.agent.enabled,"使用 Chat Completions 接口");
 small(ui,"开启后，发送会提交指令、当前模型、测量值和所附原始图片。请仅使用可信服务。密钥只保留在本次会话。");
 ui.label("完整接口地址");ui.add(TextEdit::singleline(&mut self.agent.url).desired_width(400.).hint_text("https://…/v1/chat/completions"));
 ui.label("模型");ui.text_edit_singleline(&mut self.agent.model);
 ui.label("API 密钥");ui.add(TextEdit::singleline(&mut self.agent.key).password(true));
 if !self.agent.enabled{self.agent.image=None}
 ui.separator();small(ui,"Ctrl + Enter 发送  ·  图片支持 JPEG");
 small(ui,format!("日志目录    {}",engine::home().display()));
 ui.separator();
 ui.horizontal(|ui|{
     ui.strong(concat!("Drawing Native  ",env!("CARGO_PKG_VERSION")));
     if ui.add_enabled(self.job.is_none()&&self.batch.is_none(),Button::new("运行离线自检")).clicked(){
         self.diagnostic.clear();
         match diagnostics::start(){
             Ok(job)=>self.job=Some(job),
             Err(err)=>self.diagnostic=err
         }
     }
 });
 if self.job.as_ref().is_some_and(|j|j.test){ui.horizontal(|ui|{ui.spinner();small(ui,"正在生成标准样件并检查输出…")});}
 else if !self.diagnostic.is_empty(){ui.colored_label(BLUE,&self.diagnostic);}

 });
        let mut open = true;
        let mut run = false;
        if let Some(p) = self.editor.as_mut() {
            Window::new("微调模型和图纸")
                .open(&mut open)
                .collapsible(false)
                .default_width(440.)
                .show(ctx, |ui| {
                    ScrollArea::vertical()
                        .max_height(ctx.screen_rect().height() * 0.65)
                        .show(ui, |ui| edit(ui, p));
                    ui.separator();
                    if self.job.is_none() && primary(ui, "生成草案") {
                        run = true
                    }
                });
        }
        if run {
            let mut project = self.editor.take().unwrap();
            if project["model"]["parts"] != self.doc().project["model"]["parts"] {
                project.as_object_mut().unwrap().remove("source");
            }
            self.launch(json!({"project":project}), false)
        }
        if !open {
            self.editor = None
        }
    }
}
