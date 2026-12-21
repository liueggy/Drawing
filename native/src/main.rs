#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]
mod batch;
mod controls;
mod diagnostics;
mod engine;
mod pad;
mod pdf;
mod view;
use eframe::egui::*;
use egui_file_dialog::{FileDialog, FileDialogLabels};
use egui_phosphor::regular as icon;
use engine::{Doc, Job, Outcome};
use serde_json::{Value, json};
use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};
use view::{Camera, Gpu};

const INK: Color32 = Color32::from_rgb(30, 43, 66);
const MUTE: Color32 = Color32::from_rgb(98, 115, 143);
const BLUE: Color32 = Color32::from_rgb(56, 91, 213);
const SOFT: Color32 = Color32::from_rgb(233, 239, 255);
const BG: Color32 = Color32::from_rgb(244, 247, 252);
const LINE: Color32 = Color32::from_rgb(221, 227, 238);
const WHITE: Color32 = Color32::WHITE;
const LOGO: &[u8] = include_bytes!("../../assets/app.png");
fn main() -> eframe::Result {
    if std::env::args_os()
        .nth(1)
        .is_some_and(|v| v == "--self-test")
    {
        match diagnostics::run() {
            Ok(message) => {
                println!("{message}");
                return Ok(());
            }
            Err(message) => {
                eprintln!("{message}");
                std::process::exit(1)
            }
        }
    }
    let opts = eframe::NativeOptions {
        viewport: ViewportBuilder::default()
            .with_inner_size([1330., 812.])
            .with_min_inner_size([1050., 680.])
            .with_icon(eframe::icon_data::from_png_bytes(LOGO).unwrap()),
        depth_buffer: 24,
        multisampling: 0,
        ..Default::default()
    };
    eframe::run_native(
        "Drawing  ·  图灵",
        opts,
        Box::new(|cc| Ok(Box::new(Studio::new(cc)?))),
    )
}
fn style(ctx: &Context) {
    let mut fonts = FontDefinitions::default();
    egui_phosphor::add_to_fonts(&mut fonts, egui_phosphor::Variant::Regular);
    if let Some((data, index)) = pdf::font() {
        let mut f = FontData::from_static(data);
        f.index = index;
        fonts.font_data.insert("cjk".into(), f.into());
        for family in [FontFamily::Proportional, FontFamily::Monospace] {
            fonts.families.get_mut(&family).unwrap().push("cjk".into())
        }
    }
    ctx.set_fonts(fonts);
    ctx.set_visuals(Visuals::light());
    ctx.style_mut(|s| {
        s.spacing.item_spacing = vec2(8., 9.);
        s.spacing.button_padding = vec2(11., 7.);
        s.spacing.interact_size = vec2(28., 30.);
        for style in [TextStyle::Body, TextStyle::Button] {
            s.text_styles.insert(style, FontId::proportional(14.));
        }
        let v = &mut s.visuals;
        v.panel_fill = WHITE;
        v.window_fill = WHITE;
        v.extreme_bg_color = BG;
        v.window_stroke = Stroke::new(1_f32, LINE);
        v.widgets.noninteractive.bg_stroke = v.window_stroke;
        v.widgets.noninteractive.fg_stroke.color = INK;
        v.widgets.inactive.weak_bg_fill = BG;
        v.widgets.inactive.fg_stroke.color = INK;
        v.widgets.hovered.weak_bg_fill = SOFT;
        v.widgets.hovered.bg_stroke = Stroke::new(1_f32, SOFT);
        v.selection.bg_fill = Color32::from_rgb(194, 210, 255);
        v.selection.stroke.color = BLUE;
        v.hyperlink_color = BLUE;
        for w in [
            &mut v.widgets.inactive,
            &mut v.widgets.hovered,
            &mut v.widgets.active,
        ] {
            w.corner_radius = 7.into()
        }
    });
}
fn btn(ui: &mut Ui, text: impl Into<String>, active: bool) -> bool {
    let b = Button::new(RichText::new(text.into()).color(if active { BLUE } else { INK }))
        .fill(if active { SOFT } else { Color32::TRANSPARENT });
    ui.add(b).clicked()
}
fn primary(ui: &mut Ui, text: impl Into<String>) -> bool {
    ui.add(
        Button::new(RichText::new(text.into()).color(WHITE))
            .fill(BLUE)
            .min_size(vec2(42., 32.)),
    )
    .clicked()
}
fn small(ui: &mut Ui, text: impl Into<String>) {
    ui.label(RichText::new(text.into()).color(MUTE).size(13.));
}
fn sizes(d: &Doc) -> String {
    d.info["size"]
        .as_array()
        .unwrap()
        .iter()
        .map(|v| v.as_f64().unwrap().to_string())
        .collect::<Vec<_>>()
        .join(" × ")
}
#[derive(Default)]
struct Agent {
    enabled: bool,
    url: String,
    model: String,
    key: String,
    image: Option<String>,
    card: Value,
}
#[derive(Clone, Copy)]
enum Pick {
    Open,
    Export,
    Batch,
    Pdf,
    Sketch,
    Frame,
    Image,
}
struct Studio {
    pad: pad::Pad,
    saved_pdf: Option<PathBuf>,
    diagnostic: String,
    gpu: Arc<Mutex<Gpu>>,
    logo: TextureHandle,
    accepted: Doc,
    draft: Option<Doc>,
    job: Option<Job>,
    batch: Option<batch::Batch>,
    selected: Option<usize>,
    cam: Camera,
    paper: Camera,
    sheet: bool,
    input: String,
    history: Vec<(bool, String)>,
    status: String,
    agent: Agent,
    settings: bool,
    editor: Option<Value>,
    file: FileDialog,
    pick: Pick,
}
impl Studio {
    fn new(cc: &eframe::CreationContext) -> engine::Result<Self> {
        style(&cc.egui_ctx);
        engine::log("app.start", 0);
        let gpu = Gpu::init(cc.gl.as_ref().ok_or("OpenGL 不可用")?)?;
        let img = eframe::icon_data::from_png_bytes(LOGO).unwrap();
        let logo = cc.egui_ctx.load_texture(
            "logo",
            ColorImage::from_rgba_unmultiplied(
                [img.width as usize, img.height as usize],
                &img.rgba,
            ),
            TextureOptions::LINEAR,
        );
        let accepted = Doc::load(engine::root().join("sample"), None)?;
        let mut app = Self {
            pad: pad::Pad::default(),
            saved_pdf: None,
            diagnostic: String::new(),
            gpu: Arc::new(Mutex::new(gpu)),
            logo,
            accepted,
            draft: None,
            job: None,
            batch: None,
            selected: None,
            cam: Camera::default(),
            paper: Camera::default(),
            sheet: false,
            input: String::new(),
            history: vec![],
            status: "就绪".into(),
            agent: Agent::default(),
            settings: false,
            editor: None,
            pick: Pick::Open,
            file: FileDialog::new()
                .initial_directory(
                    directories::UserDirs::new()
                        .map(|d| d.document_dir().unwrap_or(d.home_dir()).to_owned())
                        .unwrap_or_default(),
                )
                .labels(FileDialogLabels {
                    title_select_directory: "选择导出位置".into(),
                    title_select_file: "选择文件".into(),
                    open_button: "选择".into(),
                    cancel_button: "取消".into(),
                    selected_directory: "目录".into(),
                    selected_file: "文件".into(),
                    home_dir: "主目录".into(),
                    documents_dir: "文档".into(),
                    desktop_dir: "桌面".into(),
                    downloads_dir: "下载".into(),
                    heading_places: "位置".into(),
                    heading_devices: "设备".into(),
                    file_filter_all_files: "全部文件".into(),
                    ..Default::default()
                }),
        };
        if engine::restore().exists() {
            match engine::import(&engine::restore()) {
                Ok(project) => app.launch(json!({"project":project}), true),
                Err(e) => app.say(false, format!("上次项目无法恢复。{e}")),
            }
        }
        Ok(app)
    }
    fn doc(&self) -> &Doc {
        self.draft.as_ref().unwrap_or(&self.accepted)
    }
    fn say(&mut self, user: bool, msg: impl Into<String>) {
        if self.history.len() >= 24 {
            self.history.remove(0);
        }
        self.history.push((user, msg.into()));
    }
    fn launch(&mut self, request: Value, restore: bool) {
        if self.job.is_some() {
            return;
        }
        self.cam.play = false;
        match Job::launch(request, restore) {
            Ok(job) => {
                self.job = Some(job);
                self.editor = None;
                self.status = if restore {
                    "正在恢复上次项目"
                } else {
                    "正在生成草案"
                }
                .into();
                self.agent.card = Value::Null
            }
            Err(e) => {
                self.pad.note = e.clone();
                self.say(false, e)
            }
        }
    }
    fn submit(&mut self, text: String, remote: bool) {
        if text.trim().is_empty() || self.job.is_some() {
            return;
        }
        self.say(true, text.trim());
        let d = self.doc();
        let mut request = json!({"project":d.project,"selection":self.selected,"text":text.trim()});
        if remote {
            request["config"] =
                json!({"url":self.agent.url,"key":self.agent.key,"model":self.agent.model});
            request["measured"] = json!({"size":d.info["size"],"checks":d.info["checks"],"assessment":d.info["assessment"],"dimensions":d.info["dimensions"]});
            request["answerTo"] = self.agent.card.clone();
            request["image"] = json!(self.agent.image.take());
        }
        self.launch(request, false)
    }
    fn reset_view(&mut self) {
        self.selected = None;
        self.cam = Camera::default();
        self.paper = Camera::default();
    }
    fn tick(&mut self, ctx: &Context) {
        if let Some(batch) = self.batch.as_mut() {
            ctx.request_repaint_after(Duration::from_millis(80));
            if let Some(result) = batch.poll(self.job.is_some()) {
                let title = batch.title.clone();
                self.batch = None;
                self.say(
                    false,
                    match result {
                        Ok(dest) => format!("《{title}》已导出整套图纸\n{}", dest.display()),
                        Err(e) => format!("《{title}》{e}"),
                    },
                );
            }
        }
        if let Some(j) = self.job.as_mut() {
            ctx.request_repaint_after(Duration::from_millis(60));
            let Some(out) = j.poll() else { return };
            let restore = j.restore;
            let test = j.test;
            let ms = j.start.elapsed().as_millis();
            self.job = None;
            self.status = "就绪".into();
            if test {
                self.diagnostic =
                    diagnostics::finish(out, ms).unwrap_or_else(|e| format!("自检失败 · {e}"));
                self.say(false, self.diagnostic.clone());
                return;
            }
            engine::log(
                if out.is_ok() {
                    "job.done"
                } else {
                    "job.failed"
                },
                ms,
            );
            match out {
                Err(e) => {
                    self.status = "未更改项目".into();
                    self.pad.note = e.clone();
                    self.say(false, e)
                }
                Ok(Outcome::Card(c)) => {
                    if let Some(proposal) = c.get("sketchProposal") {
                        if let Err(e) = self.pad.propose(proposal) {
                            self.pad.note = e
                        }
                    } else {
                        self.agent.card = c
                    }
                }
                Ok(Outcome::Built(d)) => {
                    if !restore && self.pad.active {
                        self.pad.active = false;
                        self.sheet = false;
                    }
                    if restore {
                        self.accepted = d;
                        self.status = "已恢复上次项目".into()
                    } else {
                        let reply = d.view["reply"].as_str().unwrap_or_default();
                        self.say(
                            false,
                            if reply.is_empty() {
                                format!(
                                    "{}  ·  {} mm",
                                    d.project["model"]["title"].as_str().unwrap(),
                                    sizes(&d)
                                )
                            } else {
                                reply.to_owned()
                            },
                        );
                        let old = sizes(&self.accepted);
                        if old != sizes(&d) {
                            self.say(false, format!("外形对比（mm）\n{}  →  {}", old, sizes(&d)));
                        }
                        self.draft = Some(d);
                        self.status = "等待审核".into()
                    }
                    self.reset_view()
                }
            }
        }
    }
    fn header(&mut self, ctx: &Context) {
        TopBottomPanel::top("header")
            .exact_height(60.)
            .frame(
                Frame::new()
                    .fill(WHITE)
                    .inner_margin(Margin::symmetric(18, 0)),
            )
            .show(ctx, |ui| {
                ui.horizontal_centered(|ui| {
                    ui.image((self.logo.id(), vec2(37., 37.)));
                    ui.label(RichText::new("Drawing").size(21.).strong());
                    ui.add_space(16.);
                    small(ui, "/");
                    ui.add_space(8.);
                    ui.add(
                        Label::new(
                            RichText::new(self.doc().project["model"]["title"].as_str().unwrap())
                                .size(15.),
                        )
                        .truncate(),
                    );
                    if self.draft.is_some() {
                        ui.colored_label(BLUE, "·  草案");
                    }
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        ui.add_enabled_ui(self.job.is_none() && self.draft.is_none(), |ui| {
                            if primary(ui, format!("{}  导出", icon::EXPORT)) {
                                self.open(Pick::Export)
                            }
                            if self.batch.is_none()
                                && self.accepted.scene.instances.len() > 1
                                && btn(ui, format!("{}  整套出图", icon::FILES), false)
                            {
                                self.open(Pick::Batch)
                            }
                        });
                        ui.add_enabled_ui(self.job.is_none(), |ui| {
                            if btn(ui, format!("{}  打开", icon::FOLDER_OPEN), false) {
                                self.open(Pick::Open)
                            }
                            if btn(ui, format!("{}  微调", icon::FADERS_HORIZONTAL), false) {
                                self.editor = Some(self.doc().project.clone())
                            }
                        });
                    });
                });
            });
    }
    fn chat(&mut self, ctx: &Context) {
        SidePanel::left("agent")
            .default_width(346.)
            .width_range(315.0..=480.0)
            .frame(Frame::new().fill(WHITE).inner_margin(18))
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.label(RichText::new(icon::SPARKLE).size(22.).color(BLUE));
                    ui.label(RichText::new("设计助手").size(17.).strong());
                    ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                        if btn(ui, icon::GEAR_SIX, false) {
                            self.settings = true
                        }
                        small(
                            ui,
                            if self.agent.enabled {
                                "已配置 API"
                            } else {
                                "本地模式"
                            },
                        );
                    });
                });
                ui.separator();
                ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
                    Frame::new()
                        .fill(BG)
                        .stroke(Stroke::new(1_f32, LINE))
                        .corner_radius(12)
                        .inner_margin(10)
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.horizontal(|ui| {
                                if ui
                                    .add_enabled(
                                        self.agent.enabled,
                                        Button::new(RichText::new(icon::IMAGE).size(19.)),
                                    )
                                    .on_hover_text("连接模型后可附加 JPEG 参考图")
                                    .clicked()
                                {
                                    self.open(Pick::Image)
                                }
                                if self.agent.image.is_some() {
                                    if btn(ui, "JPEG  ×", true) {
                                        self.agent.image = None
                                    }
                                } else if let Some(i) = self.selected {
                                    if btn(
                                        ui,
                                        format!(
                                            "#{}  {}  ×",
                                            i + 1,
                                            self.doc().scene.instances[i].name
                                        ),
                                        true,
                                    ) {
                                        self.selected = None
                                    }
                                }
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    if self.job.is_some() {
                                        if primary(ui, icon::STOP) {
                                            self.job = None;
                                            self.status = "任务已取消".into()
                                        }
                                    } else if primary(
                                        ui,
                                        format!("{}  发送", icon::PAPER_PLANE_RIGHT),
                                    ) {
                                        let text = std::mem::take(&mut self.input);
                                        self.submit(text, self.agent.enabled)
                                    }
                                });
                            });
                            let response = ui.add(
                                TextEdit::multiline(&mut self.input)
                                    .desired_rows(3)
                                    .desired_width(f32::INFINITY)
                                    .frame(false)
                                    .hint_text("描述设计，或点选零件后提出修改…")
                                    .char_limit(4096),
                            );
                            if self.job.is_none()
                                && response.has_focus()
                                && ui.input(|i| i.key_pressed(Key::Enter) && i.modifiers.command)
                            {
                                let text = std::mem::take(&mut self.input);
                                self.submit(text, self.agent.enabled)
                            }
                        });
                    if let Some(batch) = &self.batch {
                        ui.horizontal(|ui| {
                            ui.spinner();
                            ui.colored_label(BLUE, batch.label())
                                .on_hover_text(&batch.title);
                            if ui.button(icon::X).on_hover_text("取消整套出图").clicked() {
                                batch.cancel();
                            }
                        });
                    }
                    if let Some(job) = &self.job {
                        let stage = job.stage();
                        let label = match stage.as_str() {
                            "agent" => "Agent 思考中",
                            "project" => "生成消隐投影",
                            "step" => "写入 STEP",
                            "solve" => "求解装配约束",
                            "dxf" => "绘制工程图",
                            "interference" => "检查静态干涉",
                            "kernel" => "加载 Open CASCADE",
                            "validate" => "校验实体",
                            _ => "生成几何特征",
                        };
                        ui.horizontal(|ui| {
                            ui.spinner();
                            ui.colored_label(
                                BLUE,
                                format!("{}   {:.1} s", label, job.start.elapsed().as_secs_f32()),
                            );
                        });
                    } else if let Some(d) = &self.draft {
                        let warn = d.warnings();
                        if !warn.is_empty() {
                            for v in d.info["assessment"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .filter(|v| v["ok"] == false)
                            {
                                small(
                                    ui,
                                    format!(
                                        "{}  目标 {} mm   实测 {} mm",
                                        v["axis"].as_str().unwrap_or(""),
                                        v["target"],
                                        v["actual"]
                                    ),
                                );
                            }
                        }
                        ui.horizontal(|ui| {
                            if warn.is_empty() && primary(ui, format!("{}  采纳", icon::CHECK)) {
                                match engine::approve(&self.doc().project) {
                                    Ok(()) => {
                                        self.accepted = self.draft.take().unwrap();
                                        self.status = "已采纳并保存".into()
                                    }
                                    Err(e) => {
                                        self.pad.note = e.clone();
                                        self.say(false, e)
                                    }
                                }
                            }
                            if btn(ui, "放弃草案", false) {
                                self.draft = None;
                                self.reset_view();
                                self.status = "已恢复原版".into()
                            }
                        });
                        if !warn.is_empty() {
                            ui.colored_label(Color32::DARK_RED, warn);
                        }
                    }
                    if let Some(i) = self.selected {
                        ui.horizontal(|ui| {
                            if btn(ui, format!("{}  单件出图", icon::FILE_ARROW_UP), true) {
                                self.submit("单件出图".into(), false)
                            }
                            small(ui, format!("实例 #{}", i + 1));
                        });
                    }
                    ScrollArea::vertical()
                        .auto_shrink([false, false])
                        .stick_to_bottom(true)
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.with_layout(Layout::top_down(Align::Min), |ui| {
                                ui.add_space(9.);
                                small(ui, "本地样例");
                                ui.horizontal_wrapped(|ui| {
                                    for (label, query) in [
                                        ("平口钳", "平口钳"),
                                        ("双层支架", "双层支架"),
                                        ("轴承座", "轴承座"),
                                        ("变径接头", "变径接头"),
                                    ] {
                                        if ui
                                            .add_enabled(self.job.is_none(), Button::new(label))
                                            .clicked()
                                        {
                                            self.submit(query.into(), false)
                                        }
                                    }
                                });
                                ui.add_space(5.);
                                let d = self.doc();
                                Frame::new()
                                    .stroke(Stroke::new(1_f32, LINE))
                                    .corner_radius(10)
                                    .inner_margin(13)
                                    .show(ui, |ui| {
                                        ui.set_width(ui.available_width());
                                        ui.horizontal(|ui| {
                                            ui.label(
                                                RichText::new(icon::STACK).size(18.).color(BLUE),
                                            );
                                            ui.strong(
                                                d.project["model"]["title"].as_str().unwrap(),
                                            );
                                        });
                                        small(
                                            ui,
                                            format!(
                                                "{} mm    ·    {} 件",
                                                sizes(d),
                                                d.scene.instances.len()
                                            ),
                                        );
                                        ui.separator();
                                        for p in d.info["bom"].as_array().unwrap() {
                                            ui.horizontal(|ui| {
                                                let c = Color32::from_hex(
                                                    p["color"].as_str().unwrap_or_default(),
                                                )
                                                .unwrap_or(BLUE);
                                                ui.label(
                                                    RichText::new(icon::CUBE).color(c).size(19.),
                                                );
                                                ui.label(p["name"].as_str().unwrap());
                                                ui.with_layout(
                                                    Layout::right_to_left(Align::Center),
                                                    |ui| small(ui, format!("× {}", p["count"])),
                                                );
                                            });
                                        }
                                    });
                                if self.history.is_empty()
                                    || (!self.agent.enabled && self.draft.is_none())
                                {
                                    ui.add_space(8.);
                                    small(ui, "填入尺寸指令");
                                    for (label, query) in [
                                        (
                                            "安装板  ·  四孔阵列",
                                            "安装板 120×80×8，孔距 96×56，孔径 6.5，圆角 5",
                                        ),
                                        (
                                            "圆法兰  ·  六孔均布",
                                            "圆法兰 外径100 内径38 厚12 分度圆76 均布6孔 孔径8",
                                        ),
                                    ] {
                                        if btn(
                                            ui,
                                            format!("{}   {}", icon::ARROW_UP_RIGHT, label),
                                            false,
                                        ) {
                                            self.input = query.into()
                                        }
                                    }
                                }
                                for (user, msg) in &self.history {
                                    Frame::new()
                                        .fill(if *user { SOFT } else { BG })
                                        .corner_radius(9)
                                        .inner_margin(10)
                                        .show(ui, |ui| {
                                            ui.label(msg);
                                        });
                                }
                                if !self.agent.card.is_null() {
                                    ui.strong(
                                        self.agent.card["title"].as_str().unwrap_or_default(),
                                    );
                                    for item in
                                        self.agent.card["items"].as_array().into_iter().flatten()
                                    {
                                        let s = item.as_str().unwrap_or_default();
                                        if self.agent.card["ask"] == true {
                                            if btn(ui, s, true) {
                                                self.input = s.into()
                                            }
                                        } else {
                                            ui.label(s);
                                        }
                                    }
                                }
                            });
                        });
                });
            });
    }
    fn workspace(&mut self, ctx: &Context) {
        CentralPanel::default()
            .frame(Frame::new().fill(BG))
            .show(ctx, |ui| {
                Frame::new()
                    .fill(WHITE)
                    .inner_margin(Margin::symmetric(14, 9))
                    .show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.horizontal(|ui| {
                            if btn(ui, format!("{}  草图", icon::PENCIL_SIMPLE), false) {
                                self.pad.active = true;
                                self.cam.play = false;
                                self.editor = None;
                            }
                            if btn(ui, format!("{}  三维模型", icon::CUBE), !self.sheet) {
                                self.sheet = false
                            }
                            if btn(ui, format!("{}  工程图", icon::PENCIL_RULER), self.sheet) {
                                self.sheet = true;
                                self.cam.play = false
                            }
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                if btn(ui, format!("{}  适配", icon::ARROWS_OUT), false) {
                                    self.reset_view()
                                }
                                if self.sheet {
                                    if self.job.is_none()
                                        && self.draft.is_none()
                                        && btn(ui, format!("{}  PDF / 打印", icon::PRINTER), false)
                                    {
                                        self.open(Pick::Pdf);
                                    }
                                    if btn(ui, "导入图框", false) {
                                        self.open(Pick::Frame)
                                    }
                                    small(
                                        ui,
                                        format!(
                                            "比例  {}",
                                            self.doc().info["scale"].as_str().unwrap_or_default()
                                        ),
                                    );
                                } else {
                                    for (s, y, p) in [
                                        ("轴测", 0.62, 0.56),
                                        ("俯视", 0., 1.5707),
                                        ("正视", 0., 0.),
                                    ] {
                                        if btn(ui, s, false) {
                                            self.cam.yaw = y;
                                            self.cam.pitch = p;
                                            self.cam.pan = Vec2::ZERO;
                                            self.cam.zoom = 1.;
                                        }
                                    }
                                }
                            });
                        });
                    });
                let d = self.draft.as_ref().unwrap_or(&self.accepted);
                ui.with_layout(Layout::bottom_up(Align::Min), |ui| {
                    Frame::new()
                        .fill(WHITE)
                        .inner_margin(Margin::symmetric(16, 5))
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.horizontal(|ui| {
                                small(ui, format!("{}    {} mm", icon::RULER, sizes(d)));
                                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                    small(
                                        ui,
                                        format!(
                                            "{:.0} %",
                                            if self.sheet {
                                                self.paper.zoom
                                            } else {
                                                self.cam.zoom
                                            } * 100.
                                        ),
                                    );
                                    ui.separator();
                                    if self.sheet {
                                        small(ui, "拖动平移   ·   滚轮缩放")
                                    } else {
                                        small(ui, "左键旋转   ·   右键平移   ·   滚轮缩放")
                                    }
                                });
                            });
                        });
                    if !self.sheet
                        && (d.scene.can_explode() || d.project["model"]["motion"].is_object())
                    {
                        ui.horizontal(|ui| {
                            ui.add_space(18.);
                            if d.project["model"]["motion"].is_object() {
                                if btn(
                                    ui,
                                    if self.cam.play {
                                        icon::PAUSE
                                    } else {
                                        icon::PLAY
                                    },
                                    true,
                                ) {
                                    if self.cam.time >= 1. {
                                        self.cam.time = 0.
                                    }
                                    self.cam.play = !self.cam.play;
                                    self.cam.explode = 0.;
                                }
                                small(ui, "运动");
                                if ui
                                    .add(
                                        Slider::new(&mut self.cam.time, 0.0..=1.0)
                                            .show_value(false),
                                    )
                                    .dragged()
                                {
                                    self.cam.play = false;
                                    self.cam.explode = 0.
                                }
                            }
                            if d.scene.can_explode() {
                                ui.add_space(12.);
                                small(ui, "分解");
                                if ui
                                    .add(
                                        Slider::new(&mut self.cam.explode, 0.0..=1.0)
                                            .show_value(false),
                                    )
                                    .changed()
                                {
                                    self.cam.time = 0.;
                                    self.cam.play = false
                                }
                            }
                            if self.cam.time != 0. || self.cam.explode != 0. {
                                if btn(ui, "复位", true) {
                                    self.cam.time = 0.;
                                    self.cam.play = false;
                                    self.cam.explode = 0.
                                }
                                small(ui, "仅预览");
                            }
                        });
                    }
                    let area = ui.available_rect_before_wrap();
                    if self.sheet {
                        view::sheet(ui, &mut self.paper, &d.view)
                    } else {
                        let painter = ui.painter_at(area);
                        for i in 0..(area.width() / 24.) as i32 {
                            for j in 0..(area.height() / 24.) as i32 {
                                painter.circle_filled(
                                    area.left_top()
                                        + vec2(i as f32 * 24. + 14., j as f32 * 24. + 10.),
                                    0.85,
                                    Color32::from_rgb(214, 223, 236),
                                );
                            }
                        }
                        self.cam
                            .draw(ui, &d.scene, self.gpu.clone(), &mut self.selected);
                        let msg = if let Some(i) = self.selected {
                            format!("#{}   {}", i + 1, d.scene.instances[i].name)
                        } else {
                            format!("{}   /   {} 个实例", self.status, d.scene.instances.len())
                        };
                        painter.text(
                            area.left_top() + vec2(24., 17.),
                            Align2::LEFT_TOP,
                            msg,
                            FontId::proportional(13.),
                            MUTE,
                        );
                    }
                });
            });
    }
}
impl eframe::App for Studio {
    fn update(&mut self, ctx: &Context, _: &mut eframe::Frame) {
        self.tick(ctx);
        if self.pad.active {
            self.pad_view(ctx)
        } else {
            self.header(ctx);
            self.chat(ctx);
            self.workspace(ctx);
        }
        self.dialogs(ctx);
    }
    fn on_exit(&mut self, gl: Option<&eframe::glow::Context>) {
        self.pad.persist();
        self.job = None;
        self.batch = None;
        if let Some(gl) = gl {
            self.gpu.lock().unwrap().destroy(gl)
        }
    }
}
