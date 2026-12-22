#[path = "workspace_agent.rs"]
mod agent_ui;
#[path = "workspace_editor.rs"]
mod editor_ui;
#[path = "workspace_sketch.rs"]
mod sketch_ui;
use crate::{
    cad::{BuildOutput, CadService, Model},
    mesh_preview::{Angle, Camera},
};
use gpui_kit::{
    Animation, AnimationExt as _, AppContext as _, AsyncApp, Context, Entity, Image, ImageFormat,
    InteractiveElement as _, IntoElement, MouseButton, ObjectFit, ParentElement as _,
    PathPromptOptions, Pixels, Point, Render, SharedString, StatefulInteractiveElement as _,
    Styled as _, StyledImage as _, Subscription, Window,
    assets::IconName,
    base::StyledExt as _,
    component::{
        ActiveTheme, Disableable as _, Icon, Selectable as _, Theme, ThemeMode, WindowExt as _,
        button::{Button, ButtonCustomVariant, ButtonRounded, ButtonVariants as _},
        input::{Input, InputEvent, InputState, Textarea, TextareaState},
        slider::{Slider, SliderEvent, SliderState, SliderValue},
        spinner::Spinner,
    },
    div, img,
    prelude::FluentBuilder as _,
    px,
};
use serde_json::json;
use std::{cell::Cell, rc::Rc};
gpui_kit::actions!(
    drawing_workbench,
    [NewProject, OpenProject, SaveProject, ToggleAssistant]
);
pub(crate) fn bind_commands(cx: &mut gpui_kit::App) {
    cx.bind_keys([
        gpui_kit::KeyBinding::new("ctrl-n", NewProject, Some("DrawingWorkbench")),
        gpui_kit::KeyBinding::new("ctrl-o", OpenProject, Some("DrawingWorkbench")),
        gpui_kit::KeyBinding::new("ctrl-s", SaveProject, Some("DrawingWorkbench")),
        gpui_kit::KeyBinding::new("ctrl-shift-b", ToggleAssistant, Some("DrawingWorkbench")),
    ]);
}

use std::{
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

#[derive(Clone, Copy)]
enum Output {
    Project,
    Pdf,
    Batch,
}
#[derive(Clone)]
struct JobUi {
    cancel: Arc<AtomicBool>,
    stage: Arc<Mutex<String>>,
    started: Instant,
}
impl JobUi {
    fn new() -> Self {
        Self {
            cancel: Arc::new(AtomicBool::new(false)),
            stage: Arc::new(Mutex::new(String::new())),
            started: Instant::now(),
        }
    }
    fn label(&self) -> String {
        let stage = self.stage.lock().map(|s| s.clone()).unwrap_or_default();
        let label = match stage.as_str() {
            "agent" => "Agent 思考中",
            "project" => "生成消隐投影",
            "step" => "写入 STEP",
            "solve" => "求解装配约束",
            "dxf" => "绘制工程图",
            "interference" => "检查静态干涉",
            "kernel" => "加载 Open CASCADE",
            "validate" => "校验实体",
            "preview" => "准备预览",
            "" => "生成几何特征",
            s => s,
        };
        if self.cancel.load(Ordering::Relaxed) {
            "正在取消…".into()
        } else {
            format!("{}  {:.1} s", label, self.started.elapsed().as_secs_f32())
        }
    }
    fn stage(&self, val: &str) {
        if let Ok(mut s) = self.stage.lock() {
            if *s != val {
                *s = val.to_owned();
            }
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Surface {
    Solid,
    Sheet,
    Sketch,
}

const RAIL_WIDTH: f32 = 64.;
const ASSISTANT_MIN: f32 = 280.;
const ASSISTANT_MAX: f32 = 418.;

pub(crate) fn original_theme(cx: &mut gpui_kit::App) {
    // Graphite workbench: solid surfaces and one restrained accent; geometry keeps its material colors.
    let color = |c| gpui_kit::rgb(c).into();
    Theme::change(ThemeMode::Light, None, cx);
    Theme::update(cx, |t| {
        t.colors.background = color(0xffffff);
        t.colors.foreground = color(0x25282d);
        t.colors.muted = color(0xf2f3f5);
        t.colors.muted_foreground = color(0x696f78);
        t.colors.border = color(0xdfe2e6);
        t.colors.primary = color(0x30343b);
        t.colors.primary_foreground = color(0xffffff);
        t.colors.accent = color(0xe3e6ea);
        t.colors.accent_foreground = color(0x25282d);
        t.colors.button_primary = color(0x30343b);
        t.colors.button_primary_foreground = color(0xffffff);
        t.colors.button_primary_hover = color(0x42474f);
        t.colors.button_primary_active = color(0x23262b);
        t.colors.sidebar = color(0x202226);
        t.colors.sidebar_foreground = color(0xf3f4f6);
        t.colors.sidebar_accent = color(0x363a40);
        t.colors.sidebar_accent_foreground = color(0xffffff);
        t.colors.sidebar_primary = color(0x4b5058);
        t.colors.sidebar_primary_foreground = color(0xffffff);
        t.colors.sidebar_border = color(0x393c41);
    });
}

struct Agent {
    enabled: bool,
    config: crate::agent_data::Config,
    remember: bool,
    startup_notice: Option<String>,
    models: Vec<SharedString>,
    image: Option<agent_ui::Reference>,
    reference_loading: bool,
    card: serde_json::Value,
}
impl Agent {
    fn new(_window: &mut Window, _cx: &mut Context<Workspace>) -> Self {
        let profile = crate::provider_profile::load();
        Self {
            enabled: profile.enabled,
            config: profile.config,
            remember: profile.remember,
            startup_notice: profile.notice,
            models: Vec::new(),
            image: None,
            reference_loading: false,
            card: serde_json::Value::Null,
        }
    }
    fn config(&self, _cx: &Context<Workspace>) -> serde_json::Value {
        self.config.json()
    }
}

pub(crate) struct Workspace {
    service: std::result::Result<CadService, String>,
    input: Entity<InputState>,
    composer: Entity<TextareaState>,
    agent: Agent,
    _composer_events: Subscription,
    motion_slider: Entity<SliderState>,
    explode_slider: Entity<SliderState>,
    _slider_events: Vec<Subscription>,
    logo: Arc<Image>,
    draft: Option<Model>,
    accepted: Option<Model>,
    surface: Surface,
    angle: Angle,
    camera: Camera,
    paper: Camera,
    reference_grid: bool,
    sheet_texture: Option<(std::path::PathBuf, Arc<gpui_kit::RenderImage>, u32, u32)>,
    assistant_width: f32,
    resizing: Option<(f32, f32)>,
    assistant_visible: bool,
    pad: crate::sketch_model::Pad,
    editor: Option<editor_ui::Editor>,
    sketch_focus: gpui_kit::FocusHandle,
    sketch_paper: Rc<Cell<Option<crate::sketch_view::Paper>>>,
    sketch_hover: Option<glam::Vec2>,
    gesture: Option<(MouseButton, Point<Pixels>, Point<Pixels>)>,
    viewport_bounds: Rc<Cell<gpui_kit::Bounds<Pixels>>>,
    scene_revision: u64,
    live_mesh: Option<Arc<gpui_kit::RenderImage>>,
    renderer: Option<(String, String)>,
    old_frames: Vec<Arc<gpui_kit::RenderImage>>,
    drawing_frame: bool,
    frame_id: u64,
    playback: bool,
    playback_id: u64,
    busy: bool,
    job: Option<JobUi>,
    history: Vec<(bool, SharedString)>,
    chat_scroll: gpui_kit::ScrollHandle,
    transition: u64,
    notice: SharedString,
    error: bool,
    _input_events: Subscription,
}

impl Workspace {
    pub(crate) fn new(window: &mut Window, cx: &mut Context<Self>) -> Self {
        let input =
            cx.new(|cx| InputState::new(window, cx).placeholder("描述设计，或输入要修改的尺寸…"));
        let subscription = cx.subscribe_in(&input, window, |this, _, event, _, cx| {
            if matches!(event, InputEvent::PressEnter { .. }) {
                if this.surface == Surface::Sketch {
                    this.sketch_submit(cx);
                } else {
                    this.submit(cx);
                }
            }
        });
        let composer = cx.new(|cx| {
            TextareaState::new(window, cx).placeholder("描述设计，或点选零件后提出修改…")
        });
        let composer_events = cx.subscribe_in(&composer, window, |this, _, event, window, cx| {
            if matches!(
                event,
                InputEvent::PressEnter {
                    secondary: true,
                    ..
                }
            ) {
                this.send_composer(window, cx);
            }
        });
        let motion_slider = cx.new(|_| SliderState::new().max(1.).step(0.01));
        let explode_slider = cx.new(|_| SliderState::new().max(1.).step(0.01));
        let motion_sub = cx.subscribe_in(&motion_slider, window, |this, _, event, _, cx| {
            if let SliderEvent::Change(SliderValue::Single(v))
            | SliderEvent::Release(SliderValue::Single(v)) = event
            {
                this.playback = false;
                this.camera.time = *v;
                this.camera.explode = 0.;
                this.request_frame(cx);
                cx.notify();
            }
        });
        let explode_sub = cx.subscribe_in(&explode_slider, window, |this, _, event, _, cx| {
            if let SliderEvent::Change(SliderValue::Single(v))
            | SliderEvent::Release(SliderValue::Single(v)) = event
            {
                this.playback = false;
                this.camera.time = 0.;
                this.camera.explode = *v;
                this.request_frame(cx);
                cx.notify();
            }
        });
        let agent = Agent::new(window, cx);
        let service = CadService::discover();
        let error = service.is_err();
        let notice = service
            .as_ref()
            .err()
            .cloned()
            .or_else(|| agent.startup_notice.clone())
            .unwrap_or_else(|| "就绪".into())
            .into();
        let mut view = Self {
            service,
            input,
            composer,
            agent,
            _composer_events: composer_events,
            motion_slider,
            explode_slider,
            _slider_events: vec![motion_sub, explode_sub],
            logo: Arc::new(Image::from_bytes(
                ImageFormat::Png,
                include_bytes!("../../assets/app.png").to_vec(),
            )),
            draft: None,
            accepted: None,
            surface: Surface::Solid,
            angle: Angle::Iso,
            camera: Camera::new(Angle::Iso),
            paper: Camera::new(Angle::Front),
            reference_grid: false,
            sheet_texture: None,
            assistant_width: 328.,
            resizing: None,
            assistant_visible: true,
            pad: crate::sketch_model::Pad::default(),
            editor: None,
            sketch_focus: cx.focus_handle(),
            sketch_paper: Rc::new(Cell::new(None)),
            sketch_hover: None,
            gesture: None,
            viewport_bounds: Rc::new(Cell::new(gpui_kit::Bounds::default())),
            scene_revision: 0,
            live_mesh: None,
            renderer: None,
            old_frames: Vec::new(),
            drawing_frame: false,
            frame_id: 0,
            playback: false,
            playback_id: 0,
            busy: false,
            job: None,
            history: Vec::new(),
            chat_scroll: gpui_kit::ScrollHandle::new(),
            transition: 0,
            notice,
            error,
            _input_events: subscription,
        };
        if let Ok(service) = view.service.clone() {
            if let Ok(project) = crate::engine::import(&crate::engine::restore()) {
                view.run_project(service, json!({"project":project}), true, cx);
            }
        }
        view
    }

    fn reset_camera(&mut self, cx: &mut Context<Self>) {
        self.playback = false;
        self.playback_id += 1;
        self.camera = Camera::new(self.angle);
        self.paper = Camera::new(Angle::Front);
        self.old_frames.extend(self.live_mesh.take());
        self.frame_id += 1;
        self.scene_revision += 1;
        self.renderer = None;
        self.request_frame(cx);
        cx.notify();
    }

    fn request_frame(&mut self, cx: &mut Context<Self>) {
        self.frame_id += 1;
        self.render_frame(cx);
    }

    fn render_frame(&mut self, cx: &mut Context<Self>) {
        if self.drawing_frame || self.surface != Surface::Solid {
            return;
        }
        let Some(mesh) = self.current().and_then(|m| m.mesh.clone()) else {
            return;
        };
        let id = self.frame_id;
        let camera = self.camera;
        let settled = self.gesture.is_none() && !self.playback;
        let revision = self.scene_revision;
        self.drawing_frame = true;
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let frame = cx
                .background_spawn(async move {
                    let frame = mesh.live_pixels(camera, settled).ok()?;
                    let bitmap =
                        image::RgbaImage::from_raw(frame.width, frame.height, frame.pixels)?;
                    Some((
                        Arc::new(gpui_kit::RenderImage::new([image::Frame::new(bitmap)])),
                        frame.label,
                        frame.details,
                    ))
                })
                .await;
            let _ = this.update(cx, |view, cx| {
                view.drawing_frame = false;
                if view.scene_revision == revision && view.surface == Surface::Solid {
                    if let Some((image, label, details)) = frame {
                        if view.renderer.as_ref().map(|r| &r.0) != Some(&label) {
                            eprintln!("Drawing viewport: {label} ({details})");
                        }
                        view.renderer = Some((label, details));
                        view.old_frames.extend(view.live_mesh.replace(image));
                    }
                }
                if view.frame_id != id {
                    view.render_frame(cx);
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn play_motion(&mut self, cx: &mut Context<Self>) {
        self.playback = !self.playback;
        self.playback_id += 1;
        if !self.playback {
            self.request_frame(cx);
            cx.notify();
            return;
        }
        self.camera.explode = 0.;
        if self.camera.time >= 1. {
            self.camera.time = 0.;
        }
        let from = self.camera.time;
        let id = self.playback_id;
        let started = Instant::now();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            loop {
                let active = this
                    .update(cx, |view, cx| {
                        if !view.playback
                            || view.playback_id != id
                            || view.surface != Surface::Solid
                        {
                            return false;
                        }
                        view.camera.time = (from + started.elapsed().as_secs_f32() * 0.18).min(1.);
                        view.playback = view.camera.time < 1.;
                        view.request_frame(cx);
                        cx.notify();
                        view.playback
                    })
                    .unwrap_or(false);
                if !active {
                    break;
                }
                cx.background_executor()
                    .timer(Duration::from_millis(34))
                    .await;
            }
        })
        .detach();
        cx.notify();
    }

    fn current(&self) -> Option<&Model> {
        self.draft.as_ref().or(self.accepted.as_ref())
    }

    fn submit(&mut self, cx: &mut Context<Self>) {
        let mut text = self.composer.read(cx).value().to_string();
        if text.trim().is_empty() && self.agent.image.is_some() {
            text = "根据参考图建立参数化模型。优先使用明确尺寸，缺少关键尺寸时先询问。".into();
        }
        self.generate(text, false, false, cx);
    }
    fn send_composer(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy
            || self.agent.reference_loading
            || (self.agent.enabled
                && self.composer.read(cx).value().trim().is_empty()
                && self.agent.image.is_none())
        {
            return;
        }
        if !self.agent.enabled {
            self.open_agent_settings(window, cx);
            return;
        }
        self.submit(cx);
        if self.busy {
            self.composer
                .update(cx, |s, cx| s.set_value("", window, cx));
        }
    }
    fn open_settings(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.open_agent_settings(window, cx);
    }
    fn attach_reference(&mut self, cx: &mut Context<Self>) {
        self.pick_reference(cx);
    }

    fn generate(&mut self, text: String, fresh: bool, initial: bool, cx: &mut Context<Self>) {
        let Ok(service) = self.service.clone() else {
            return;
        };
        if self.busy || self.agent.reference_loading {
            return;
        }
        if !fresh && !self.agent.enabled {
            self.notice = "请先连接 Agent，再发送建模指令。".into();
            self.error = true;
            cx.notify();
            return;
        }
        if text.trim().is_empty() || text.chars().count() > 4096 {
            self.notice = "请输入 1 至 4096 个字符的建模指令。".into();
            self.error = true;
            cx.notify();
            return;
        }
        let reference_new =
            self.agent.enabled && !fresh && self.agent.image.as_ref().is_some_and(|r| r.new_model);
        let base = if fresh || reference_new {
            json!({})
        } else {
            self.current()
                .map(|m| m.document.project.clone())
                .unwrap_or_else(|| json!({}))
        };
        if !initial {
            self.history.push((true, text.trim().to_owned().into()));
            self.chat_scroll.scroll_to_bottom();
            if self.history.len() > 60 {
                self.history.drain(..self.history.len() - 60);
            }
        }
        let mut request = json!({"project":base,"text":text.trim(),"selection":(!fresh && !reference_new).then_some(self.camera.picked).flatten()});
        if self.agent.enabled && !fresh {
            request["config"] = self.agent.config(cx);
            if let Some(reference) = self.agent.image.as_mut() {
                if reference.instruction.is_none() {
                    reference.instruction = Some(text.trim().to_owned());
                }
                request["image"] = json!(reference.url);
                request["referenceInstruction"] = json!(reference.instruction);
            }
            request["answerTo"] = self.agent.card.clone();
            if !reference_new && let Some(m) = self.current() {
                let info = &m.document.info;
                request["measured"] = json!({"size":info["size"],"checks":info["checks"],"assessment":info["assessment"],"dimensions":info["dimensions"]});
            }
        }
        self.run_project(service, request, initial, cx);
    }

    fn run_project(
        &mut self,
        service: CadService,
        query: serde_json::Value,
        initial: bool,
        cx: &mut Context<Self>,
    ) {
        let sent_reference = query["image"].is_string();
        let sent_agent = query["config"].is_object();
        let job = JobUi::new();
        let result_job = job.cancel.clone();
        self.job = Some(job.clone());
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            while this
                .update(cx, |view, cx| {
                    if view
                        .job
                        .as_ref()
                        .is_none_or(|x| !Arc::ptr_eq(&x.cancel, &job.cancel))
                    {
                        false
                    } else {
                        cx.notify();
                        true
                    }
                })
                .unwrap_or(false)
            {
                cx.background_executor()
                    .timer(Duration::from_millis(130))
                    .await;
            }
        })
        .detach();
        let job = self.job.clone().unwrap();
        self.busy = true;
        self.error = false;
        self.notice = "正在生成模型与工程图…".into();
        cx.notify();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let result = cx
                .background_spawn(async move {
                    service.run_controlled(query, &job.cancel, |s| job.stage(s))
                })
                .await;
            let _ = this.update(cx, |view, cx| {
                if !view
                    .job
                    .as_ref()
                    .is_some_and(|job| Arc::ptr_eq(&job.cancel, &result_job))
                {
                    return;
                }
                let cancelled = view
                    .job
                    .as_ref()
                    .is_some_and(|j| j.cancel.load(Ordering::Relaxed));
                if cancelled {
                    view.busy = false;
                    view.job = None;
                    view.notice = "任务已取消，保留原版。".into();
                    cx.notify();
                } else {
                    match result {
                        Ok(BuildOutput::Model(model)) => {
                            if sent_reference && let Some(reference) = view.agent.image.take() {
                                view.old_frames.push(reference.thumb);
                            }
                            if sent_agent {
                                view.agent.card = serde_json::Value::Null;
                            }
                            view.finish(Ok(model), initial, cx);
                        }
                        Ok(BuildOutput::Card(card)) => {
                            view.busy = false;
                            view.job = None;
                            view.notice = "等待下一步指令".into();
                            if let Some(proposal) = card.get("sketchProposal") {
                                view.pad.note = match view.pad.propose(proposal) {
                                    Ok(()) => view.pad.note.clone(),
                                    Err(e) => e,
                                };
                            } else {
                                view.agent.card = card;
                            }
                            view.chat_scroll.scroll_to_bottom();
                            cx.notify();
                        }
                        Err(e) => view.finish(Err(e), false, cx),
                    }
                }
            });
        })
        .detach();
    }

    fn finish(&mut self, result: Result<Model, String>, accept: bool, cx: &mut Context<Self>) {
        self.busy = false;
        self.job = None;
        match result {
            Ok(model) => {
                self.error = false;
                self.transition += 1;
                self.angle = Angle::Iso;
                if accept {
                    self.history.clear();
                    self.agent.card = serde_json::Value::Null;
                    if let Some(reference) = self.agent.image.take() {
                        self.old_frames.push(reference.thumb);
                    }
                    // Opening/restoring an existing project does not create an unaccepted proposal.
                    // On successful validation retain it for crash recovery; never replace recovery
                    // with an invalid or partially generated document.
                    let warning = model.document.warnings();
                    self.notice = if warning.is_empty() {
                        match crate::engine::approve(&model.document.project) {
                            Ok(()) => "工程已打开".into(),
                            Err(e) => {
                                self.error = true;
                                e.into()
                            }
                        }
                    } else {
                        self.error = true;
                        warning.into()
                    };
                    self.accepted = Some(model);
                    self.draft = None;
                } else {
                    self.notice = if model.reply().is_empty() {
                        "草案待核对。".into()
                    } else {
                        model.reply().to_string().into()
                    };
                    self.history.push((false, self.notice.clone()));
                    self.chat_scroll.scroll_to_bottom();
                    self.draft = Some(model);
                }
                self.reset_camera(cx);
            }
            Err(err) => {
                self.notice = err.into();
                self.error = true;
            }
        }
        cx.notify();
    }

    fn start_new(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy || self.draft.is_some() || self.agent.reference_loading {
            return;
        }
        if self.accepted.is_none() {
            self.clear_project(window, cx);
            return;
        }
        let owner = cx.entity();
        window.open_dialog(cx,move|dialog,_,_|{
            let owner=owner.clone();
            dialog.title("新建工程")
                .child(div().flex().flex_col().gap_3()
                    .child(div().text_sm().child("开始一个空白工程。当前模型仍保存在最近恢复记录中，重要工程请先保存到文件。"))
                    .child(div().flex().justify_end().gap_2()
                        .child(Button::new("cancel-new-project").ghost().label("取消").on_click(|_,win,cx|win.close_dialog(cx)))
                        .child(Button::new("confirm-new-project").primary().label("新建").on_click(move|_,win,cx|{owner.update(cx,|this,cx|this.clear_project(win,cx));win.close_dialog(cx);}))))
        });
    }
    fn clear_project(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        self.composer
            .update(cx, |s, cx| s.set_value("", window, cx));
        self.gesture = None;
        self.draft = None;
        self.accepted = None;
        self.surface = Surface::Solid;
        self.history.clear();
        self.agent.card = serde_json::Value::Null;
        if let Some(reference) = self.agent.image.take() {
            self.old_frames.push(reference.thumb);
        }
        if let Some((_, tex, _, _)) = self.sheet_texture.take() {
            self.old_frames.push(tex);
        }
        self.angle = Angle::Iso;
        self.reset_camera(cx);
        self.notice = "新建工程".into();
        self.error = false;
        cx.notify();
    }
    fn command_new(&mut self, _: &NewProject, window: &mut Window, cx: &mut Context<Self>) {
        if window.has_active_dialog(cx) || self.busy || self.editor.is_some() {
            return;
        }
        if self.surface == Surface::Sketch {
            self.new_sketch(cx);
        } else {
            self.start_new(window, cx);
        }
    }
    fn command_open(&mut self, _: &OpenProject, window: &mut Window, cx: &mut Context<Self>) {
        if !window.has_active_dialog(cx)
            && !self.busy
            && self.editor.is_none()
            && self.pad.pending.is_none()
        {
            self.open(cx);
        }
    }
    fn command_save(&mut self, _: &SaveProject, window: &mut Window, cx: &mut Context<Self>) {
        if window.has_active_dialog(cx) || self.busy || self.editor.is_some() {
            return;
        }
        if self.surface == Surface::Sketch {
            self.save_sketch(cx);
        } else {
            self.save_project(cx);
        }
    }
    fn save_project(&mut self, cx: &mut Context<Self>) {
        if self.busy || self.draft.is_some() {
            return;
        }
        let Some(model) = self.accepted.clone() else {
            return;
        };
        let dir = directories::UserDirs::new()
            .and_then(|d| d.document_dir().map(std::path::Path::to_path_buf))
            .unwrap_or_else(crate::engine::home);
        let picked = cx.prompt_for_new_path(&dir, Some("Drawing.drawingcad"));
        self.busy = true;
        cx.notify();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let result = match picked.await {
                Ok(Ok(Some(path))) => {
                    cx.background_spawn(async move {
                        crate::cad::save_project_file(&path, &model.document.project).map(Some)
                    })
                    .await
                }
                Ok(Ok(None)) => Ok(None),
                Ok(Err(e)) => Err(e.to_string()),
                Err(_) => Ok(None),
            };
            let _ = this.update(cx, |view, cx| {
                view.busy = false;
                match result {
                    Ok(Some(path)) => {
                        view.notice = format!("工程已保存：{}", path.display()).into();
                        view.error = false;
                    }
                    Ok(None) => {}
                    Err(e) => {
                        view.notice = e.into();
                        view.error = true;
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn open(&mut self, cx: &mut Context<Self>) {
        self.pick_document(false, cx);
    }
    fn pick_document(&mut self, frame: bool, cx: &mut Context<Self>) {
        let Ok(service) = self.service.clone() else {
            return;
        };
        if self.busy || self.draft.is_some() {
            return;
        }
        self.busy = true;
        cx.notify();
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some(
                if frame {
                    "导入 DXF 图框"
                } else {
                    "打开 Drawing 文件"
                }
                .into(),
            ),
        });
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let data = match picked.await {
                Ok(Ok(Some(paths))) => {
                    if let Some(path) = paths.into_iter().next() {
                        cx.background_spawn(async move {
                            if frame {
                                let read = crate::engine::read(&path, 524288)?;
                                let text =
                                    String::from_utf8(read).map_err(|_| "请使用 UTF-8 文本 DXF")?;
                                if !path
                                    .extension()
                                    .is_some_and(|e| e.eq_ignore_ascii_case("dxf"))
                                {
                                    return Err("请选择 DXF 图框。".into());
                                }
                                return Ok(Some((false, json!(text))));
                            }
                            let v = crate::engine::json_file(&path, 4 << 20)?;
                            if v["format"] == "drawing.sketch/1"
                                || v["format"] == "drawing.plan/1"
                                || v.get("sketch").is_some()
                            {
                                Ok(Some((true, v)))
                            } else {
                                Ok(Some((false, crate::engine::import(&path)?)))
                            }
                        })
                        .await
                    } else {
                        Ok(None)
                    }
                }
                Ok(Err(e)) => Err(e.to_string()),
                _ => Ok(None),
            };
            let _ = this.update(cx, |view, cx| {
                view.busy = false;
                match data {
                    Ok(Some((true, v))) => match view.pad.load(&v) {
                        Ok(()) => {
                            view.enter_sketch(cx);
                            view.pad.persist();
                        }
                        Err(e) => {
                            view.error = true;
                            view.notice = e.into();
                        }
                    },
                    Ok(Some((false, v))) if frame => {
                        if let Some(model) = view.current() {
                            let mut project = model.document.project.clone();
                            project["template"] = v;
                            view.run_project(service, json!({"project":project}), false, cx);
                        }
                    }
                    Ok(Some((false, project))) => {
                        view.surface = Surface::Solid;
                        view.run_project(service, json!({"project":project}), true, cx);
                    }
                    Ok(None) => {}
                    Err(e) => {
                        view.error = true;
                        view.notice = e.into();
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }

    fn accept(&mut self, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        if let Some(model) = self.draft.as_ref() {
            let warning = model.document.warnings();
            if !warning.is_empty() {
                self.notice = warning.into();
                self.error = true;
                cx.notify();
                return;
            }
            if let Err(e) = crate::engine::approve(&model.document.project) {
                self.notice = e.into();
                self.error = true;
                cx.notify();
                return;
            }
        }
        if let Some(model) = self.draft.take() {
            self.accepted = Some(model);
            self.notice = "已采纳模型。".into();
            self.error = false;
            cx.notify();
        }
    }
    fn discard(&mut self, cx: &mut Context<Self>) {
        if self.busy || self.draft.take().is_none() {
            return;
        }
        self.reset_camera(cx);
        self.notice = "已放弃草案。".into();
        self.error = false;
        cx.notify();
    }
    fn export(&mut self, kind: Output, cx: &mut Context<Self>) {
        let Some(model) = self.accepted.clone() else {
            return;
        };
        if self.busy || self.draft.is_some() {
            return;
        }
        let warning = model.document.warnings();
        if !warning.is_empty() {
            self.notice = warning.into();
            self.error = true;
            cx.notify();
            return;
        }
        let job = JobUi::new();
        job.stage(match kind {
            Output::Batch => "正在准备整套出图",
            Output::Pdf => "正在准备矢量 PDF",
            Output::Project => "正在准备导出",
        });
        self.job = Some(job.clone());
        self.busy = true;
        self.error = false;
        self.notice = "选择导出位置…".into();
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some("选择输出文件夹".into()),
        });
        cx.notify();
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let picked = match picked.await {
                Ok(Ok(Some(paths))) => Ok(paths.into_iter().next()),
                Ok(Err(e)) => Err(e.to_string()),
                _ => Ok(None),
            };
            let result = match picked {
                Ok(Some(path)) => {
                    cx.background_spawn(async move {
                        if job.cancel.load(Ordering::Relaxed) {
                            return Ok(None);
                        }
                        let dest = match kind {
                            Output::Pdf => crate::pdf::save(&path, &model.document.view)?,
                            Output::Project => model.document.export(&path)?,
                            Output::Batch => {
                                let mut batch = crate::batch::Batch::start(&model.document, &path)?;
                                loop {
                                    if job.cancel.load(Ordering::Relaxed) {
                                        batch.cancel();
                                    }
                                    job.stage(&batch.label());
                                    if let Some(result) = batch.poll(false) {
                                        break result?;
                                    }
                                    std::thread::sleep(Duration::from_millis(65));
                                }
                            }
                        };
                        Ok::<_, String>(Some(dest))
                    })
                    .await
                }
                other => other,
            };
            let _ = this.update(cx, |view, cx| {
                view.busy = false;
                view.job = None;
                view.error = false;
                match result {
                    Ok(Some(path)) => {
                        if matches!(kind, Output::Pdf) {
                            let _ = crate::pdf::open(&path);
                            view.notice =
                                format!("PDF 已保存：{}。打印时请选择实际大小。", path.display())
                                    .into();
                        } else {
                            view.notice = format!("已导出：{}", path.display()).into();
                        }
                    }
                    Ok(None) => view.notice = "未导出文件。".into(),
                    Err(e) => {
                        view.error = true;
                        view.notice = e.into();
                    }
                }
                cx.notify();
            });
        })
        .detach();
        if let Some(job) = self.job.clone() {
            cx.spawn(async move |this, cx: &mut AsyncApp| {
                while this
                    .update(cx, |view, cx| {
                        if view
                            .job
                            .as_ref()
                            .is_none_or(|x| !Arc::ptr_eq(&x.cancel, &job.cancel))
                        {
                            false
                        } else {
                            cx.notify();
                            true
                        }
                    })
                    .unwrap_or(false)
                {
                    cx.background_executor()
                        .timer(Duration::from_millis(130))
                        .await;
                }
            })
            .detach();
        }
    }

    fn workbench_chrome(content: impl IntoElement, cx: &gpui_kit::App) -> gpui_kit::AnyElement {
        #[cfg(windows)]
        {
            gpui_kit::component::TitleBar::new()
                .w_full()
                .h(px(52.))
                .pl_0()
                .bg(cx.theme().muted)
                .border_color(cx.theme().border)
                .child(content)
                .into_any_element()
        }
        #[cfg(not(windows))]
        {
            div()
                .h_16()
                .flex_shrink_0()
                .border_b_1()
                .border_color(cx.theme().border)
                .child(content)
                .into_any_element()
        }
    }

    fn rail_button(
        id: &'static str,
        icon: IconName,
        label: &'static str,
        selected: bool,
        cx: &gpui_kit::App,
    ) -> Button {
        let theme = cx.theme();
        Button::new(id)
            .custom(
                ButtonCustomVariant::new(cx)
                    .foreground(theme.sidebar_foreground)
                    .hover(theme.sidebar_accent)
                    .active(theme.sidebar_primary),
            )
            .rounded(ButtonRounded::Large)
            .size_10()
            .icon(icon)
            .tooltip(label)
            .accessibility_label(label)
            .selected(selected)
    }

    fn navigate(&mut self, surface: Surface, cx: &mut Context<Self>) {
        if self.editor.is_some() || self.surface == surface {
            return;
        }
        if surface == Surface::Sketch {
            if !self.busy && self.draft.is_none() {
                self.enter_sketch(cx);
            }
            return;
        }
        if surface == Surface::Sheet && self.current().is_none() {
            return;
        }
        self.playback = false;
        self.playback_id += 1;
        self.surface = surface;
        self.transition += 1;
        if surface == Surface::Solid {
            self.request_frame(cx);
        }
        cx.notify();
    }

    fn panel_required(&self) -> bool {
        self.busy
            || self.draft.is_some()
            || (self.surface == Surface::Sketch && self.pad.pending.is_some())
    }

    fn toggle_assistant(&mut self, cx: &mut Context<Self>) {
        if self.panel_required() {
            return;
        }
        self.assistant_visible = !self.assistant_visible;
        self.resizing = None;
        cx.notify();
    }

    fn command_toggle_assistant(
        &mut self,
        _: &ToggleAssistant,
        _: &mut Window,
        cx: &mut Context<Self>,
    ) {
        self.toggle_assistant(cx);
    }

    fn navigation_rail(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let editing = self.editor.is_some();
        let mut routes = div().flex().flex_col().items_center().gap_2();
        for (id, icon, label, surface) in [
            ("nav-model", IconName::Box, "三维模型", Surface::Solid),
            ("nav-sketch", IconName::Pencil, "二维草图", Surface::Sketch),
            ("nav-sheet", IconName::FileText, "工程图", Surface::Sheet),
        ] {
            let selected = self.surface == surface && !editing;
            let disabled = editing
                || (surface == Surface::Sketch && (self.busy || self.draft.is_some()))
                || (surface == Surface::Sheet && self.current().is_none());
            routes = routes.child(
                Self::rail_button(id, icon, label, selected, cx)
                    .aria_selected(selected)
                    .disabled(disabled)
                    .on_click(cx.listener(move |this, _, _, cx| this.navigate(surface, cx))),
            );
        }
        div()
            .w(px(RAIL_WIDTH))
            .h_full()
            .flex_shrink_0()
            .flex()
            .flex_col()
            .items_center()
            .rounded(cx.theme().radius_2xl())
            .bg(cx.theme().sidebar)
            .py_3()
            .gap_3()
            .child(
                img(self.logo.clone())
                    .size_9()
                    .object_fit(ObjectFit::Contain),
            )
            .child(div().w_8().h(px(1.)).bg(cx.theme().sidebar_border))
            .child(routes)
            .child(
                Self::rail_button(
                    "nav-assistant",
                    IconName::Sparkles,
                    "显示或隐藏工具与助手 (Ctrl+Shift+B)",
                    (self.assistant_visible || self.panel_required()) && !editing,
                    cx,
                )
                .disabled(editing || self.panel_required())
                .on_click(cx.listener(|this, _, _, cx| this.toggle_assistant(cx))),
            )
            .child(
                Self::rail_button(
                    "nav-parameters",
                    IconName::SlidersHorizontal,
                    "模型参数",
                    editing,
                    cx,
                )
                .disabled(editing || self.busy || self.current().is_none())
                .on_click(cx.listener(|this, _, win, cx| this.show_editor(win, cx))),
            )
            .child(div().flex_1())
            .child(div().w_8().h(px(1.)).bg(cx.theme().sidebar_border))
            .child(
                Self::rail_button("nav-settings", IconName::Settings, "Agent 设置", false, cx)
                    .disabled(self.busy || editing)
                    .on_click(cx.listener(|this, _, win, cx| this.open_settings(win, cx))),
            )
    }

    fn workbench_body(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let rail = self.navigation_rail(cx).into_any_element();
        let content = if self.surface == Surface::Sketch {
            self.sketch_workspace(cx).into_any_element()
        } else {
            self.viewport(cx).into_any_element()
        };
        let panel = (self.assistant_visible || self.panel_required()).then(|| {
            if self.surface == Surface::Sketch {
                self.sketch_assistant(cx).into_any_element()
            } else {
                self.assistant(cx).into_any_element()
            }
        });
        div()
            .flex()
            .flex_1()
            .min_h_0()
            .p_2()
            .gap_2()
            .child(rail)
            .when_some(panel, |v, panel| v.child(panel).child(self.sash(cx)))
            .child(
                div()
                    .flex()
                    .flex_1()
                    .min_w_0()
                    .min_h_0()
                    .overflow_hidden()
                    .rounded(cx.theme().radius_2xl())
                    .border_1()
                    .border_color(cx.theme().border)
                    .bg(cx.theme().background)
                    .child(content),
            )
    }

    fn header(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let title = self
            .current()
            .map_or("未命名项目", Model::title)
            .to_string();
        let content = div()
            .w_full()
            .h_full()
            .min_w_0()
            .flex()
            .items_center()
            .justify_between()
            .gap_4()
            .pl_4()
            .pr_3()
            .child(
                div()
                    .flex()
                    .items_center()
                    .min_w_0()
                    .gap_3()
                    .child(
                        div()
                            .flex_shrink_0()
                            .font_semibold()
                            .text_base()
                            .child("Drawing"),
                    )
                    .child(div().text_color(cx.theme().muted_foreground).child("/"))
                    .child(div().text_sm().truncate().child(title))
                    .child(if self.draft.is_some() {
                        div().text_sm().text_color(cx.theme().primary).child("草案")
                    } else {
                        div()
                    }),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .flex_shrink_0()
                    // The command strip stays client-interactive inside the native caption row.
                    .occlude()
                    .gap_2()
                    .child(
                        Button::new("new-project")
                            .ghost()
                            .icon(IconName::Plus)
                            .label("新建")
                            .tooltip("新建工程 (Ctrl+N)")
                            .disabled(
                                self.busy || self.draft.is_some() || self.agent.reference_loading,
                            )
                            .on_click(cx.listener(|this, _, win, cx| this.start_new(win, cx))),
                    )
                    .child(
                        Button::new("open-project")
                            .ghost()
                            .icon(IconName::FolderOpen)
                            .label("打开")
                            .tooltip("打开工程 (Ctrl+O)")
                            .disabled(self.busy || self.draft.is_some() || self.service.is_err())
                            .on_click(cx.listener(|this, _, _, cx| this.open(cx))),
                    )
                    .child(
                        Button::new("save-project")
                            .ghost()
                            .icon(IconName::Save)
                            .label("保存")
                            .tooltip("保存可编辑工程 (Ctrl+S)")
                            .disabled(self.busy || self.draft.is_some() || self.accepted.is_none())
                            .on_click(cx.listener(|this, _, _, cx| this.save_project(cx))),
                    )
                    .child(
                        Button::new("batch")
                            .ghost()
                            .icon(IconName::Files)
                            .label("整套出图")
                            .disabled(
                                self.busy
                                    || self.draft.is_some()
                                    || self
                                        .accepted
                                        .as_ref()
                                        .is_none_or(|m| m.document.scene.instances.len() < 2),
                            )
                            .on_click(cx.listener(|this, _, _, cx| this.export(Output::Batch, cx))),
                    )
                    .child(
                        Button::new("export")
                            .primary()
                            .icon(IconName::Upload)
                            .label("导出")
                            .disabled(self.busy || self.draft.is_some() || self.accepted.is_none())
                            .on_click(
                                cx.listener(|this, _, _, cx| this.export(Output::Project, cx)),
                            ),
                    ),
            );
        Self::workbench_chrome(content, cx)
    }

    fn assistant(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let disabled = self.busy || self.service.is_err();
        let mut content = div().flex().flex_col().gap_3();
        if self.current().is_none() {
            content = content.child(
                div()
                    .flex()
                    .flex_col()
                    .gap_2()
                    .px_1()
                    .py_2()
                    .child(div().font_semibold().child("新建项目"))
                    .child(
                        div()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .child(if self.agent.enabled {
                                "描述零件，或添加参考图。"
                            } else {
                                "连接 Agent 开始设计，或直接绘制草图。"
                            }),
                    ),
            );
        }
        if let Some(model) = self.current() {
            let mut list = div()
                .flex()
                .flex_col()
                .gap_1()
                .pb_3()
                .border_b_1()
                .border_color(cx.theme().border)
                .child(
                    div()
                        .flex()
                        .items_center()
                        .justify_between()
                        .gap_2()
                        .text_sm()
                        .text_color(cx.theme().muted_foreground)
                        .child("零件清单")
                        .child(format!("{} 种", model.parts().len())),
                )
                .child(
                    div()
                        .text_sm()
                        .text_color(cx.theme().muted_foreground)
                        .child(model.summary().to_string()),
                );
            for (i, (name, qty)) in model.parts().iter().enumerate() {
                let color = model.document.info["bom"][i]["color"]
                    .as_str()
                    .and_then(|s| u32::from_str_radix(s.trim_start_matches('#'), 16).ok())
                    .map(|rgb| gpui_kit::rgb(rgb).into())
                    .unwrap_or(cx.theme().primary);
                let part_id = model.document.info["bom"][i]["id"].clone();
                let instances = model.document.project["model"]["instances"].as_array();
                let first = instances.and_then(|v| v.iter().position(|it| it["part"] == part_id));
                let selected = self
                    .camera
                    .picked
                    .and_then(|ix| instances.and_then(|v| v.get(ix)))
                    .is_some_and(|it| it["part"] == part_id);
                list = list.child(
                    Button::new(format!(
                        "bom-part-{}",
                        part_id.as_str().unwrap_or("unknown")
                    ))
                    .ghost()
                    .w_full()
                    .h_8()
                    .selected(selected)
                    .aria_selected(selected)
                    .accessibility_label(format!("{}，数量 {}", name, qty))
                    .tooltip("定位此种零件的首个实例")
                    .disabled(first.is_none() || self.surface != Surface::Solid)
                    .child(
                        div()
                            .w_full()
                            .flex()
                            .items_center()
                            .gap_2()
                            .child(Icon::new(IconName::Box).text_color(color))
                            .child(
                                div()
                                    .flex_1()
                                    .min_w_0()
                                    .truncate()
                                    .text_sm()
                                    .child(name.clone()),
                            )
                            .child(
                                div()
                                    .text_sm()
                                    .text_color(cx.theme().muted_foreground)
                                    .child(qty.clone()),
                            ),
                    )
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.camera.picked = if selected { None } else { first };
                        this.request_frame(cx);
                        cx.notify();
                    })),
                );
            }
            content = content.child(list);
        }
        if let Some(index) = self.camera.picked
            && let Some(model) = self.current()
        {
            let id = &model.document.project["model"]["instances"][index]["part"];
            let name = model.document.info["bom"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|row| &row["id"] == id)
                .and_then(|row| row["name"].as_str())
                .unwrap_or("零件");
            content = content.child(
                div()
                    .flex()
                    .items_center()
                    .gap_2()
                    .child(
                        Button::new("single-sheet")
                            .ghost()
                            .icon(IconName::FileText)
                            .label("单件出图")
                            .disabled(disabled)
                            .on_click(cx.listener(|this, _, _, cx| {
                                if let (Ok(service),Some(model),Some(index))=(this.service.clone(),this.current(),this.camera.picked){
                                    this.run_project(service,json!({"project":model.document.project.clone(),"text":"单件出图","selection":index}),false,cx);
                                }
                            })),
                    )
                    .child(div().text_sm().child(format!("#{}  {}", index + 1, name)))
                    .child(
                        Button::new("clear-picked")
                            .ghost()
                            .icon(IconName::X)
                            .tooltip("清除选择")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.camera.picked = None;
                                this.request_frame(cx);
                                cx.notify();
                            })),
                    ),
            );
        }
        if let Some(model) = &self.draft {
            let warning = model.document.warnings();
            if !warning.is_empty() {
                let mut list = div()
                    .flex()
                    .flex_col()
                    .gap_1()
                    .p_3()
                    .rounded_md()
                    .border_1()
                    .border_color(cx.theme().danger)
                    .text_sm()
                    .text_color(cx.theme().danger)
                    .child(warning);
                for row in model.document.info["assessment"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter(|v| v["ok"] == false)
                {
                    list = list.child(format!(
                        "{}   目标 {} mm   实测 {} mm",
                        row["axis"].as_str().unwrap_or(""),
                        row["target"],
                        row["actual"]
                    ));
                }
                content = content.child(list);
            }
        }
        for (user, text) in &self.history {
            content = content.child(
                div()
                    .p_3()
                    .rounded_md()
                    .text_sm()
                    .bg(if *user {
                        cx.theme().accent
                    } else {
                        cx.theme().muted
                    })
                    .child(text.clone()),
            );
        }
        if let Some(title) = self.agent.card["title"].as_str() {
            let mut card = div()
                .flex()
                .flex_col()
                .gap_2()
                .p_3()
                .rounded_md()
                .bg(cx.theme().muted)
                .child(div().font_semibold().child(title.to_owned()));
            for (i, item) in self.agent.card["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|v| v.as_str())
                .enumerate()
            {
                if self.agent.card["ask"] == true {
                    let item = item.to_owned();
                    card = card.child(
                        Button::new(("agent-option", i))
                            .ghost()
                            .label(item.clone())
                            .on_click(cx.listener(move |this, _, win, cx| {
                                this.composer.update(cx, |s, cx| {
                                    s.set_value(item.clone(), win, cx);
                                    s.focus(win, cx);
                                });
                            })),
                    );
                } else {
                    card = card.child(div().text_sm().child(item.to_owned()));
                }
            }
            content = content.child(card);
        }
        let progress = if let Some(job) = self.job.as_ref() {
            div()
                .flex()
                .items_center()
                .gap_2()
                .px_3()
                .pt_2()
                .text_sm()
                .text_color(cx.theme().primary)
                .child(Spinner::new().color(cx.theme().primary))
                .child(job.label())
        } else {
            div()
        };
        div()
            .w(px(self.assistant_width))
            .flex_shrink_0()
            .flex()
            .flex_col()
            .min_h_0()
            .bg(cx.theme().muted)
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap_2()
                    .p_3()
                    .border_b_1()
                    .border_color(cx.theme().border)
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_2()
                            .font_semibold()
                            .child("设计工作区"),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_1()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .child(
                                div()
                                    .max_w(px(128.))
                                    .truncate()
                                    .child(if self.agent.enabled {
                                        self.agent.config.model.clone()
                                    } else {
                                        "未连接".into()
                                    }),
                            ),
                    ),
            )
            .child(
                div()
                    .id("assistant-list")
                    .track_scroll(&self.chat_scroll)
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .p_3()
                    .child(content),
            )
            .child(progress)
            .child(
                div().p_3().child(
                    div()
                        .flex()
                        .flex_col()
                        .gap_2()
                        .p_3()
                        .rounded_lg()
                        .bg(cx.theme().background)
                        .border_1()
                        .border_color(cx.theme().border)
                        .when_some(self.agent.image.as_ref(), |v, r| {
                            v.child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_2()
                                    .p_2()
                                    .rounded_md()
                                    .bg(cx.theme().background)
                                    .border_1()
                                    .border_color(cx.theme().border)
                                    .child(
                                        img(r.thumb.clone())
                                            .size(px(44.))
                                            .object_fit(ObjectFit::Contain),
                                    )
                                    .child(
                                        div()
                                            .flex_1()
                                            .min_w_0()
                                            .flex()
                                            .flex_col()
                                            .gap_1()
                                            .child(div().text_sm().truncate().child(r.name.clone()))
                                            .child(
                                                div()
                                                    .text_xs()
                                                    .text_color(cx.theme().muted_foreground)
                                                    .child(format!(
                                                        "{}×{} · {}",
                                                        r.width,
                                                        r.height,
                                                        if self.agent.enabled {
                                                            "随指令发送"
                                                        } else {
                                                            "待连接 Agent"
                                                        }
                                                    )),
                                            ),
                                    )
                                    .child(
                                        Button::new("detach-reference")
                                            .ghost()
                                            .icon(IconName::X)
                                            .tooltip("移除参考图")
                                            .disabled(self.busy)
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                if let Some(old) = this.agent.image.take() {
                                                    this.old_frames.push(old.thumb);
                                                }
                                                this.agent.card = serde_json::Value::Null;
                                                cx.notify();
                                            })),
                                    ),
                            )
                            .child(
                                div()
                                    .flex()
                                    .items_center()
                                    .gap_1()
                                    .text_xs()
                                    .child(
                                        Button::new("reference-create")
                                            .ghost()
                                            .label("新建模型")
                                            .selected(r.new_model)
                                            .disabled(self.busy)
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                if let Some(r) = this.agent.image.as_mut() {
                                                    r.new_model = true;
                                                    r.instruction = None;
                                                }
                                                this.agent.card = serde_json::Value::Null;
                                                cx.notify();
                                            })),
                                    )
                                    .child(
                                        Button::new("reference-modify")
                                            .ghost()
                                            .label("修改当前")
                                            .selected(!r.new_model)
                                            .disabled(self.busy || self.current().is_none())
                                            .on_click(cx.listener(|this, _, _, cx| {
                                                if let Some(r) = this.agent.image.as_mut() {
                                                    r.new_model = false;
                                                    r.instruction = None;
                                                }
                                                this.agent.card = serde_json::Value::Null;
                                                cx.notify();
                                            })),
                                    ),
                            )
                        })
                        .child(
                            Textarea::new(&self.composer)
                                .h(px(68.))
                                .appearance(false)
                                .aria_label("设计指令"),
                        )
                        .child(
                            div()
                                .flex()
                                .items_center()
                                .gap_1()
                                .child(
                                    Button::new("attach-reference")
                                        .ghost()
                                        .icon(IconName::Image)
                                        .tooltip("添加 JPG / PNG / WebP 参考图")
                                        .disabled(self.busy || self.agent.reference_loading)
                                        .on_click(
                                            cx.listener(|this, _, _, cx| this.attach_reference(cx)),
                                        ),
                                )
                                .child(if self.agent.reference_loading {
                                    Spinner::new().color(cx.theme().primary).into_any_element()
                                } else {
                                    div().into_any_element()
                                })
                                .child(div().flex_1())
                                .child(if let Some(j) = &self.job {
                                    Button::new("stop")
                                        .primary()
                                        .icon(IconName::Square)
                                        .label("停止")
                                        .disabled(j.cancel.load(Ordering::Relaxed))
                                        .on_click(cx.listener(|this, _, _, cx| {
                                            if let Some(j) = &this.job {
                                                j.cancel.store(true, Ordering::Relaxed);
                                            }
                                            cx.notify();
                                        }))
                                } else {
                                    Button::new("send")
                                        .primary()
                                        .icon(IconName::Send)
                                        .label(
                                            if self.agent.image.is_some() && !self.agent.enabled {
                                                "连接 Agent"
                                            } else {
                                                "发送"
                                            },
                                        )
                                        .disabled(disabled || self.agent.reference_loading)
                                        .on_click(cx.listener(|this, _, win, cx| {
                                            this.send_composer(win, cx)
                                        }))
                                }),
                        ),
                ),
            )
    }

    fn sash(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let border = cx.theme().border;
        div()
            .id("assistant-divider")
            .relative()
            .w(px(4.))
            .h_full()
            .flex_shrink_0()
            .cursor_col_resize()
            .hover(move |v| v.bg(border))
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(|this, e: &gpui_kit::MouseDownEvent, _, _| {
                    this.resizing = Some((f32::from(e.position.x), this.assistant_width))
                }),
            )
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, _, _, _| this.resizing = None),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|this, _, _, _| this.resizing = None),
            )
    }

    fn track_sash(&mut self, e: &gpui_kit::MouseMoveEvent, cx: &mut Context<Self>) {
        if let Some((origin, width)) = self.resizing
            && e.pressed_button == Some(MouseButton::Left)
        {
            self.assistant_width =
                (width + f32::from(e.position.x) - origin).clamp(ASSISTANT_MIN, ASSISTANT_MAX);
            cx.notify();
        }
    }

    fn viewport(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let model = self.current();
        let preview = model.and_then(|m| match self.surface {
            Surface::Solid => m.mesh_path(self.angle),
            Surface::Sheet => {
                let path = m.image_path();
                path.is_file().then_some(path)
            }
            Surface::Sketch => None,
        });
        let info = model
            .map(|m| {
                let mut info = format!("{}  /  {} 个实例", m.summary(), m.facts()[2]);
                if self.surface == Surface::Solid && m.mesh.is_some() {
                    if let Some((label, _)) = &self.renderer {
                        info.push_str("  ·  ");
                        info.push_str(label);
                    } else {
                        info.push_str("  ·  视口准备中");
                    }
                }
                info
            })
            .unwrap_or_default();
        let mut views = div().flex().items_center().gap_1();
        if self.surface == Surface::Solid {
            for (id, label, angle) in [
                ("front", "正视", Angle::Front),
                ("top", "俯视", Angle::Top),
                ("iso", "轴测", Angle::Iso),
            ] {
                views = views.child(
                    Button::new(id)
                        .ghost()
                        .label(label)
                        .selected(angle == self.angle)
                        .disabled(model.is_none())
                        .on_click(cx.listener(move |this, _, _, cx| {
                            this.angle = angle;
                            this.reset_camera(cx);
                        })),
                );
            }
        }
        let sheet = self.surface == Surface::Sheet;
        if !sheet {
            views = views.child(
                Button::new("reference-grid")
                    .ghost()
                    .label("参考网格")
                    .selected(self.reference_grid)
                    .tooltip("切换屏幕参考网格")
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.reference_grid = !this.reference_grid;
                        cx.notify();
                    })),
            );
        }
        if sheet {
            views = views
                .child(
                    div()
                        .text_sm()
                        .text_color(cx.theme().muted_foreground)
                        .child(format!(
                            "比例  {}",
                            model
                                .and_then(|m| m.document.info["scale"].as_str())
                                .unwrap_or("—")
                        )),
                )
                .child(
                    Button::new("import-title-block")
                        .ghost()
                        .icon(IconName::Frame)
                        .label("导入图框")
                        .disabled(self.busy || self.draft.is_some() || model.is_none())
                        .on_click(cx.listener(|this, _, _, cx| this.pick_document(true, cx))),
                )
                .child(
                    Button::new("pdf")
                        .ghost()
                        .icon(IconName::Printer)
                        .label("PDF / 打印")
                        .disabled(self.busy || self.draft.is_some() || self.accepted.is_none())
                        .on_click(cx.listener(|this, _, _, cx| this.export(Output::Pdf, cx))),
                );
        }
        views = views.child(
            Button::new("fit")
                .ghost()
                .icon(IconName::Maximize)
                .label(if sheet { "整页" } else { "适配" })
                .disabled(model.is_none())
                .on_click(cx.listener(move |this, _, _, cx| {
                    if sheet {
                        this.paper = Camera::new(Angle::Front);
                        cx.notify();
                    } else {
                        this.reset_camera(cx);
                    }
                })),
        );
        let view = if let (Surface::Solid, Some(image)) = (self.surface, &self.live_mesh) {
            img(image.clone())
                .size_full()
                .object_fit(ObjectFit::Contain)
                .into_any_element()
        } else if let Some(p) = preview {
            img(p)
                .size_full()
                .object_fit(ObjectFit::Contain)
                .into_any_element()
        } else if model.is_none() && !self.busy {
            div()
                .flex()
                .flex_col()
                .items_center()
                .gap_3()
                .p_6()
                .child(
                    div()
                        .size_12()
                        .rounded_lg()
                        .bg(cx.theme().background)
                        .flex()
                        .items_center()
                        .justify_center()
                        .child(Icon::new(IconName::Box).text_color(cx.theme().primary)),
                )
                .child(div().text_lg().font_semibold().child("创建 CAD 工程"))
                .child(
                    div()
                        .max_w(px(430.))
                        .text_sm()
                        .text_color(cx.theme().muted_foreground)
                        .child("使用设计助手、手动草图，或打开已有的工程文件。"),
                )
                .child(
                    div()
                        .flex()
                        .items_center()
                        .gap_2()
                        .child(
                            Button::new("empty-agent")
                                .primary()
                                .icon(IconName::Sparkles)
                                .label(if self.agent.enabled {
                                    "开始设计"
                                } else {
                                    "连接 Agent"
                                })
                                .disabled(self.service.is_err())
                                .on_click(cx.listener(|this, _, win, cx| {
                                    if this.agent.enabled {
                                        this.assistant_visible = true;
                                        cx.notify();
                                        this.composer.update(cx, |s, cx| s.focus(win, cx));
                                    } else {
                                        this.open_settings(win, cx);
                                    }
                                })),
                        )
                        .child(
                            Button::new("empty-sketch")
                                .outline()
                                .icon(IconName::Pencil)
                                .label("绘制草图")
                                .on_click(cx.listener(|this, _, _, cx| this.enter_sketch(cx))),
                        )
                        .child(
                            Button::new("empty-open")
                                .ghost()
                                .icon(IconName::FolderOpen)
                                .label("打开工程")
                                .disabled(self.service.is_err())
                                .on_click(cx.listener(|this, _, _, cx| this.open(cx))),
                        ),
                )
                .into_any_element()
        } else {
            div()
                .text_sm()
                .text_color(cx.theme().muted_foreground)
                .child(if self.busy {
                    "正在准备预览…"
                } else if model.is_some() {
                    if sheet {
                        "工程图预览未能加载，仍可尝试导出矢量 PDF。"
                    } else {
                        "此实体暂时无法预览，可切换到工程图。"
                    }
                } else {
                    "尚无模型"
                })
                .into_any_element()
        };
        let pad = if sheet && let Some((_, texture, sw, sh)) = &self.sheet_texture {
            let (texture, sw, sh) = (texture.clone(), *sw as f32, *sh as f32);
            let camera = self.paper;
            gpui_kit::canvas(
                |_, _, _| {},
                move |bounds, _, win, _| {
                    let bw = f32::from(bounds.size.width);
                    let bh = f32::from(bounds.size.height);
                    let k = crate::cad::sheet_fit([bw, bh], [sw, sh]) * camera.zoom;
                    let sz = gpui_kit::size(px(sw * k), px(sh * k));
                    let paper = gpui_kit::Bounds {
                        origin: bounds.center()
                            + gpui_kit::point(
                                px(camera.pan[0]) - sz.width / 2.,
                                px(camera.pan[1]) - sz.height / 2.,
                            ),
                        size: sz,
                    };
                    // Shadow and hairline are desktop chrome, never part of the paper or PDF.
                    for (spread, offset, tint) in [
                        (8., 6., 0x283B5509),
                        (4., 3., 0x283B5511),
                        (1., 0., 0x7589A347),
                    ] {
                        let frame = gpui_kit::Bounds {
                            origin: paper.origin
                                + gpui_kit::point(px(-spread), px(offset - spread)),
                            size: gpui_kit::size(
                                sz.width + px(spread * 2.),
                                sz.height + px(spread * 2.),
                            ),
                        };
                        win.paint_quad(gpui_kit::fill(frame, gpui_kit::rgba(tint)));
                    }
                    let _ = win.paint_image(
                        bounds,
                        paper,
                        gpui_kit::Corners::default(),
                        texture,
                        0,
                        false,
                    );
                },
            )
            .absolute()
            .inset_0()
            .into_any_element()
        } else {
            div()
                .size_full()
                .flex()
                .items_center()
                .justify_center()
                .child(view)
                .into_any_element()
        };
        let viewport_bounds = self.viewport_bounds.clone();
        let show_grid = self.reference_grid && !sheet;
        let stage_background = if sheet {
            cx.theme().muted.into()
        } else {
            gpui_kit::linear_gradient(
                180.,
                gpui_kit::linear_color_stop(cx.theme().background, 0.),
                gpui_kit::linear_color_stop(cx.theme().muted, 1.),
            )
        };
        let grid = gpui_kit::canvas(
            move |bounds, _, _| {
                viewport_bounds.set(bounds);
            },
            move |bounds, _, window, _| {
                if !show_grid {
                    return;
                }
                let dot = gpui_kit::rgba(0x81899138);
                let w = f32::from(bounds.size.width);
                let h = f32::from(bounds.size.height);
                for i in 0..(w / 32.) as u32 {
                    for j in 0..(h / 32.) as u32 {
                        let p = bounds.origin
                            + gpui_kit::point(px(16. + 32. * i as f32), px(16. + 32. * j as f32));
                        window.paint_quad(gpui_kit::fill(
                            gpui_kit::Bounds {
                                origin: p,
                                size: gpui_kit::size(px(1.5), px(1.5)),
                            },
                            dot,
                        ));
                    }
                }
            },
        )
        .absolute()
        .inset_0();
        let mut interactive = div()
            .id("drawing-viewport")
            .relative()
            .flex_1()
            .min_h_0()
            .overflow_hidden()
            .bg(stage_background)
            .child(grid)
            .child(div().size_full().child(pad).with_animation(
                ("view-transition", self.transition),
                Animation::new(Duration::from_millis(125)),
                |v, t| v.opacity(0.78 + 0.22 * t),
            ))
            .on_mouse_move(
                cx.listener(|this, e: &gpui_kit::MouseMoveEvent, _window, cx| {
                    let Some((button, start, old)) = this.gesture else {
                        return;
                    };
                    if e.pressed_button != Some(button) {
                        this.gesture = None;
                        return;
                    }
                    this.gesture = Some((button, start, e.position));
                    let dx = f32::from(e.position.x - old.x);
                    let dy = f32::from(e.position.y - old.y);
                    if this.surface == Surface::Sheet {
                        this.paper.pan[0] += dx;
                        this.paper.pan[1] += dy;
                    } else if button == MouseButton::Left {
                        this.camera.orbit(dx, dy);
                        this.request_frame(cx);
                    } else {
                        let size = this.viewport_bounds.get().size;
                        let [w, h] = crate::cad::contained_scene([
                            f32::from(size.width),
                            f32::from(size.height),
                        ]);
                        this.camera.pan[0] += dx / w.max(1.);
                        this.camera.pan[1] += dy / h.max(1.);
                        this.request_frame(cx);
                    }
                    cx.notify();
                }),
            )
            .on_scroll(cx.listener(|this, e: &gpui_kit::ScrollEvent, _, cx| {
                let dy = f32::from(e.delta.pixel_delta(px(42.)).y);
                if this.surface == Surface::Sheet {
                    let center = this.viewport_bounds.get().center();
                    (this.paper.zoom, this.paper.pan) = crate::cad::zoom_sheet(
                        this.paper.zoom,
                        this.paper.pan,
                        [
                            f32::from(e.position.x - center.x),
                            f32::from(e.position.y - center.y),
                        ],
                        dy,
                    );
                } else {
                    this.camera.magnify(dy);
                    this.request_frame(cx);
                }
                cx.stop_propagation();
                cx.notify();
            }));
        for button in [MouseButton::Left, MouseButton::Right, MouseButton::Middle] {
            interactive = interactive
                .on_mouse_down(
                    button,
                    cx.listener(move |this, e: &gpui_kit::MouseDownEvent, _, cx| {
                        if e.click_count == 2 && button == MouseButton::Left {
                            if this.surface == Surface::Sheet {
                                this.paper = Camera::new(Angle::Front);
                                cx.notify();
                            } else {
                                this.reset_camera(cx);
                            }
                        }
                        this.gesture = Some((button, e.position, e.position));
                    }),
                )
                .on_mouse_up(
                    button,
                    cx.listener(move |this, e: &gpui_kit::MouseUpEvent, _, cx| {
                        if let Some((_, begin, _)) = this.gesture.take()
                            && button == MouseButton::Left
                            && this.surface == Surface::Solid
                            && f32::from(e.position.x - begin.x).abs()
                                + f32::from(e.position.y - begin.y).abs()
                                < 4.
                            && e.click_count == 1
                        {
                            let b = this.viewport_bounds.get();
                            let (bw, bh) = (f32::from(b.size.width), f32::from(b.size.height));
                            let [w, h] = crate::cad::contained_scene([bw, bh]);
                            if w <= 1. || h <= 1. {
                                return;
                            }
                            let x = (f32::from(e.position.x - b.origin.x) - (bw - w) * 0.5) / w;
                            let y = (f32::from(e.position.y - b.origin.y) - (bh - h) * 0.5) / h;
                            this.camera.picked = this
                                .current()
                                .and_then(|m| m.mesh.as_ref())
                                .and_then(|m| m.pick(this.camera, x, y));
                            this.request_frame(cx);
                            cx.notify();
                        } else if this.surface == Surface::Solid {
                            this.request_frame(cx);
                        }
                    }),
                )
                .on_mouse_up_out(
                    button,
                    cx.listener(|this, _, _, cx| {
                        if this.gesture.take().is_some() && this.surface == Surface::Solid {
                            this.request_frame(cx);
                        }
                    }),
                );
        }
        let motion = !sheet
            && model.is_some_and(|m| {
                m.document.project["model"]["motion"].is_object() && m.mesh.is_some()
            });
        let explosion = !sheet
            && model.is_some_and(|m| {
                m.mesh.is_some()
                    && m.document.project["model"]["instances"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .any(|v| {
                            v["explodePath"].as_array().is_some_and(|p| {
                                p.iter().any(|v| {
                                    v.as_array().is_some_and(|c| {
                                        c.iter().any(|x| x.as_f64().unwrap_or(0.) != 0.)
                                    })
                                })
                            }) || v["explode"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .any(|x| x.as_f64().unwrap_or(0.) != 0.)
                        })
            });
        let mut controls = div()
            .flex()
            .flex_wrap()
            .items_center()
            .gap_2()
            .text_sm()
            .text_color(cx.theme().muted_foreground);
        if motion {
            controls = controls
                .child(
                    Button::new("motion")
                        .ghost()
                        .icon(if self.playback {
                            IconName::Pause
                        } else {
                            IconName::Play
                        })
                        .label(if self.playback { "暂停" } else { "运动" })
                        .on_click(cx.listener(|this, _, _, cx| this.play_motion(cx))),
                )
                .child(
                    div()
                        .w_24()
                        .child(Slider::new(&self.motion_slider).accessibility_label("运动进度")),
                )
                .child(format!("{:.0}%", self.camera.time * 100.));
        }
        if explosion {
            controls = controls.child(div().ml_2().child("分解")).child(
                div()
                    .w_24()
                    .child(Slider::new(&self.explode_slider).accessibility_label("分解距离")),
            );
        }
        if self.camera.time != 0. || self.camera.explode != 0. {
            controls = controls
                .child(
                    Button::new("reset-pose")
                        .ghost()
                        .label("复位")
                        .on_click(cx.listener(|this, _, _, cx| {
                            this.playback = false;
                            this.camera.time = 0.;
                            this.camera.explode = 0.;
                            this.request_frame(cx);
                            cx.notify();
                        })),
                )
                .child("仅预览");
        }
        div()
            .flex_1()
            .min_w_0()
            .min_h_0()
            .flex()
            .flex_col()
            .child(
                div()
                    .flex()
                    .justify_between()
                    .items_center()
                    .gap_2()
                    .p_2()
                    .border_b_1()
                    .border_color(cx.theme().border)
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_2()
                            .px_2()
                            .font_semibold()
                            .child(Icon::new(if sheet {
                                IconName::FileText
                            } else {
                                IconName::Box
                            }))
                            .child(if sheet { "工程图" } else { "三维模型" }),
                    )
                    .child(views),
            )
            .child(
                div()
                    .flex_1()
                    .min_h_0()
                    .bg(cx.theme().muted)
                    .flex()
                    .flex_col()
                    .child(
                        div()
                            .px_4()
                            .pt_3()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .child(info),
                    )
                    .child(interactive)
                    .child(if motion || explosion {
                        controls.px_4().pb_2()
                    } else {
                        div()
                    })
                    .child(if self.draft.is_some() {
                        div()
                            .flex()
                            .justify_end()
                            .gap_2()
                            .p_3()
                            .child(
                                Button::new("discard")
                                    .ghost()
                                    .label("放弃草案")
                                    .disabled(self.busy)
                                    .on_click(cx.listener(|this, _, _, cx| this.discard(cx))),
                            )
                            .child(
                                Button::new("accept")
                                    .primary()
                                    .label("采纳草案")
                                    .disabled(
                                        self.busy
                                            || model
                                                .is_some_and(|m| !m.document.warnings().is_empty()),
                                    )
                                    .on_click(cx.listener(|this, _, _, cx| this.accept(cx))),
                            )
                    } else {
                        div()
                    }),
            )
            .child(
                div()
                    .px_4()
                    .py_2()
                    .border_t_1()
                    .border_color(cx.theme().border)
                    .text_sm()
                    .text_color(if self.error {
                        cx.theme().danger
                    } else {
                        cx.theme().muted_foreground
                    })
                    .flex()
                    .justify_between()
                    .items_center()
                    .gap_4()
                    .child(div().min_w_0().truncate().child(self.notice.clone()))
                    .child(div().flex_shrink_0().child(format!(
                        "{}  ·  {:.0}%",
                        if sheet {
                            "拖动平移 / 滚轮缩放"
                        } else {
                            "左键旋转 / 右键平移 / 滚轮缩放"
                        },
                        (if sheet {
                            self.paper.zoom
                        } else {
                            self.camera.zoom
                        }) * 100.
                    ))),
            )
    }
}

impl Render for Workspace {
    fn render(&mut self, window: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        if self.surface == Surface::Sheet {
            let path = self.current().map(Model::image_path);
            if self.sheet_texture.as_ref().map(|(file, _, _, _)| file) != path.as_ref() {
                if let Some((_, tex, _, _)) = self.sheet_texture.take() {
                    cx.drop_image(tex, Some(window));
                }
                if let Some(path) = path
                    && let Ok(png) = image::open(&path)
                {
                    let mut rgba = png.into_rgba8();
                    let (w, h) = rgba.dimensions();
                    for pixel in rgba.chunks_exact_mut(4) {
                        pixel.swap(0, 2);
                    }
                    self.sheet_texture = Some((
                        path,
                        Arc::new(gpui_kit::RenderImage::new([image::Frame::new(rgba)])),
                        w,
                        h,
                    ));
                }
            }
        }
        for frame in self.old_frames.drain(..) {
            cx.drop_image(frame, Some(window));
        }
        for (slider, value) in [
            (&self.motion_slider, self.camera.time),
            (&self.explode_slider, self.camera.explode),
        ] {
            if slider.read(cx).value() != SliderValue::Single(value) {
                slider.update(cx, |s, cx| s.set_value(value, window, cx));
            }
        }
        if self.editor.is_some() {
            return div()
                .size_full()
                .flex()
                .flex_col()
                .bg(cx.theme().muted)
                .text_color(cx.theme().foreground)
                .id("drawing-editor")
                .child(Self::workbench_chrome(
                    div()
                        .h_full()
                        .flex()
                        .items_center()
                        .pl_4()
                        .font_semibold()
                        .child("Drawing / 模型参数"),
                    cx,
                ))
                .child(
                    div()
                        .flex()
                        .flex_1()
                        .min_h_0()
                        .p_2()
                        .gap_2()
                        .child(self.navigation_rail(cx))
                        .child(
                            div()
                                .flex()
                                .flex_1()
                                .min_h_0()
                                .min_w_0()
                                .overflow_hidden()
                                .rounded(cx.theme().radius_2xl())
                                .border_1()
                                .border_color(cx.theme().border)
                                .child(self.editor_panel(cx)),
                        ),
                );
        }
        let header = if self.surface == Surface::Sketch {
            self.sketch_header(cx).into_any_element()
        } else {
            self.header(cx).into_any_element()
        };
        div()
            .size_full()
            .flex()
            .flex_col()
            .bg(cx.theme().muted)
            .text_color(cx.theme().foreground)
            .id("drawing-workbench")
            .key_context("DrawingWorkbench")
            .on_action(cx.listener(Self::command_new))
            .on_action(cx.listener(Self::command_open))
            .on_action(cx.listener(Self::command_save))
            .on_action(cx.listener(Self::command_toggle_assistant))
            .child(header)
            .child(self.workbench_body(cx))
            .on_mouse_move(cx.listener(|this, e, _, cx| this.track_sash(e, cx)))
    }
}
