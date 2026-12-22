use super::*;
use crate::{
    sketch_model::{self, State, Tool},
    sketch_view,
};
use gpui_kit::prelude::FluentBuilder as _;

impl Workspace {
    pub(super) fn enter_sketch(&mut self, cx: &mut Context<Self>) {
        self.playback = false;
        self.surface = Surface::Sketch;
        self.transition += 1;
        cx.notify();
    }
    pub(super) fn new_sketch(&mut self, cx: &mut Context<Self>) {
        if self.busy || self.pad.pending.is_some() {
            return;
        }
        self.pad.push(State::blank());
        self.pad.scale = 0.;
        self.pad.layer = 0;
        self.pad.tool = Tool::Rect;
        self.pad.hidden = 0;
        self.pad.locked = 0;
        self.pad.persist();
        cx.notify();
    }
    pub(super) fn sketch_submit(&mut self, cx: &mut Context<Self>) {
        if self.busy || self.pad.pending.is_some() {
            return;
        }
        let text = self.input.read(cx).value().to_string();
        if text.trim().is_empty() {
            return;
        }
        if self.agent.enabled {
            if let Ok(service) = self.service.clone() {
                let source = self.pad.state.source();
                let mut request = json!({"project":{},"text":text.trim(),"config":self.agent.config(cx),
                    "selection":self.pad.selected,
                    "answerTo":std::mem::take(&mut self.agent.card),
                    "sketchChat":{"entities":source["sketch"]["entities"],"params":source["params"],"blocked":self.pad.blocked()}});
                if let Some(m) = self.current() {
                    request["project"] = m.document.project.clone();
                }
                self.run_project(service, request, false, cx);
            }
            return;
        }
        if let Err(e) = self.pad.local(text.trim()) {
            self.pad.note = e;
        }
        cx.notify();
    }

    fn edit_entity_dimensions(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy || self.pad.pending.is_some() {
            return;
        }
        let Some(index) = self.pad.selected else {
            return;
        };
        let Some(original) = self.pad.state.sketch.entities.get(index).cloned() else {
            return;
        };
        if self.pad.blocked() & (1 << original.layer) != 0 {
            return;
        }
        let title = match original.kind {
            drawing::sketch::Kind::Circle => "圆的尺寸",
            drawing::sketch::Kind::Rect => "矩形的尺寸",
            drawing::sketch::Kind::Line => "直线的尺寸",
        };
        let fields = sketch_model::dimension_fields(&original)
            .into_iter()
            .map(|(label, v)| {
                let field = cx.new(|cx| InputState::new(window, cx).default_value(v.to_string()));
                (label, field)
            })
            .collect::<Vec<_>>();
        let owner = cx.entity();
        let error = std::rc::Rc::new(std::cell::RefCell::new(String::new()));
        window.open_dialog(cx, move |dialog, _, cx| {
            let mut form = div().flex().flex_col().gap_2();
            for (i, (label, field)) in fields.iter().enumerate() {
                form = form.child(
                    div()
                        .flex()
                        .items_center()
                        .justify_between()
                        .gap_4()
                        .text_sm()
                        .child(*label)
                        .child(
                            div().w_32().child(
                                Input::new(field)
                                    .aria_label(*label)
                                    .accessibility_id(format!("dimension-field-{i}")),
                            ),
                        ),
                );
            }
            let owner = owner.clone();
            let fields = fields.clone();
            let original = original.clone();
            let feedback = error.clone();
            let error_text = error.borrow().clone();
            dialog
                .title(title)
                .centered()
                .overlay_closable(false)
                .child(
                    form.child(
                        div()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .child("单位 mm。保存草图尺寸后，拉伸可重建三维模型。"),
                    )
                    .when(!error_text.is_empty(), |v| {
                        v.child(
                            div()
                                .text_sm()
                                .text_color(cx.theme().danger)
                                .child(error_text),
                        )
                    })
                    .child(
                        div()
                            .flex()
                            .justify_end()
                            .gap_2()
                            .child(
                                Button::new("cancel-entity-dimensions")
                                    .ghost()
                                    .label("取消")
                                    .on_click(|_, win, cx| win.close_dialog(cx)),
                            )
                            .child(
                                Button::new("save-entity-dimensions")
                                    .primary()
                                    .label("应用尺寸")
                                    .on_click(move |_, win, cx| {
                                        let values = fields
                                            .iter()
                                            .map(|(_, field)| field.read(cx).value().to_string())
                                            .collect::<Vec<_>>();
                                        let inputs =
                                            values.iter().map(String::as_str).collect::<Vec<_>>();
                                        let result = owner.update(cx, |this, cx| {
                                            if this.busy {
                                                return Err("等待当前操作完成再编辑。".into());
                                            }
                                            let changed = this
                                                .pad
                                                .edit_dimensions(index, &original, &inputs)?;
                                            if changed {
                                                this.pad.persist();
                                            }
                                            cx.notify();
                                            Ok(changed)
                                        });
                                        match result {
                                            Ok(_) => win.close_dialog(cx),
                                            Err(message) => {
                                                *feedback.borrow_mut() = message;
                                                win.refresh();
                                            }
                                        }
                                    }),
                            ),
                    ),
                )
        });
    }

    fn remove_selected_sketch_entity(&mut self) {
        if self.busy || self.pad.pending.is_some() {
            return;
        }
        if let Some(i) = self.pad.selected {
            if let Err(e) = self.pad.mutate(json!({"op":"remove","index":i})) {
                self.pad.note = e;
            } else {
                self.pad.persist();
            }
        }
    }
    fn edit_sketch_parameters(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy || self.pad.pending.is_some() {
            return;
        }
        let source = self.pad.state.source();
        let params = &source["params"];
        let fields = [
            (
                "厚度",
                params["thickness"].as_f64().unwrap_or(6.).to_string(),
            ),
            ("圆角", params["radius"].as_f64().unwrap_or(0.).to_string()),
            ("倒角", params["chamfer"].as_f64().unwrap_or(0.).to_string()),
            (
                "沉孔直径",
                params["counterbore"]["diameter"]
                    .as_f64()
                    .map(|v| v.to_string())
                    .unwrap_or_default(),
            ),
            (
                "沉孔深度",
                params["counterbore"]["depth"]
                    .as_f64()
                    .map(|v| v.to_string())
                    .unwrap_or_default(),
            ),
            (
                "指定圆孔编号",
                params["counterbore"]["index"]
                    .as_u64()
                    .map(|v| (v + 1).to_string())
                    .unwrap_or_default(),
            ),
        ]
        .map(|(label, value)| {
            let field = cx.new(|cx| InputState::new(window, cx).default_value(value));
            (label, field)
        });
        let entity = cx.entity();
        window.open_dialog(cx,move|dialog,_,_| {
            let mut inputs=div().flex().flex_col().gap_2();
            for (label,field) in &fields {
                inputs=inputs.child(div().flex().items_center().justify_between().gap_3().text_sm()
                    .child(*label).child(div().w_32().child(Input::new(field))));
            }
            let entity=entity.clone();
            let data=fields.clone();
            dialog.title("拉伸参数 · mm").child(inputs.child(div().text_sm().child("留空即不设沉孔；编号留空则应用到全部同径圆孔。"))
                .child(div().flex().justify_end().child(Button::new("apply-sketch-params").primary().label("应用")
                    .on_click(move|_,win,cx|{
                        let success=entity.update(cx,|this,cx| {
                            let numbers=data.each_ref().map(|(_,s)|s.read(cx).value().trim().to_string());
                            let required=|i:usize|numbers[i].parse::<f64>().ok().filter(|v|v.is_finite());
                            let parsed=(||{
                                let mut p=json!({"thickness":required(0)?,"radius":required(1)?,"chamfer":required(2)?});
                                if !numbers[3].is_empty()||!numbers[4].is_empty(){
                                    p["counterbore"]=json!({"diameter":required(3)?,"depth":required(4)?});
                                    if !numbers[5].is_empty(){p["counterbore"]["index"]=json!(numbers[5].parse::<u64>().ok()?.checked_sub(1)?);}
                                }
                                Some(p)
                            })();
                            let result=parsed.ok_or_else(||"请检查拉伸或沉孔数值。".to_string())
                                .and_then(|p|this.pad.propose(&json!({"extrude":p})));
                            if let Err(e)=result {this.pad.note=e;cx.notify();return false;}
                            if let Some(p)=this.pad.pending.take(){this.pad.push(p);}
                            this.pad.persist();cx.notify();true
                        });
                        if success{win.close_dialog(cx);}
                    }))))
        });
    }
    fn extrude(&mut self, cx: &mut Context<Self>) {
        if self.busy || self.pad.pending.is_some() {
            return;
        }
        if let Ok(service) = self.service.clone() {
            let project = self.current().map(|m| &m.document.project);
            let spec = project
                .map(|p| p["model"]["spec"].clone())
                .unwrap_or_default();
            let template = project.map(|p| p["template"].clone()).unwrap_or_default();
            self.surface = Surface::Solid;
            self.transition += 1;
            self.run_project(service,json!({"project":{"model":{"spec":spec},"template":template},"extrusion":self.pad.state.source()}),false,cx);
        }
    }
    pub(super) fn save_sketch(&mut self, cx: &mut Context<Self>) {
        if self.busy || self.pad.pending.is_some() {
            return;
        }
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: false,
            directories: true,
            multiple: false,
            prompt: Some("保存草图".into()),
        });
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            if let Ok(Ok(Some(paths))) = picked.await
                && let Some(path) = paths.into_iter().next()
            {
                let _ = this.update(cx, |view, cx| {
                    view.pad.note = match view.pad.export(&path) {
                        Ok(saved) => format!("已保存 {}", saved.display()),
                        Err(e) => e,
                    };
                    cx.notify();
                });
            }
        })
        .detach();
    }
    pub(super) fn sketch_header(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let disabled = self.busy || self.pad.pending.is_some();
        let content = div()
            .w_full()
            .h_full()
            .min_w_0()
            .flex()
            .items_center()
            .justify_between()
            .gap_3()
            .pl_4()
            .pr_3()
            .child(
                div()
                    .flex()
                    .items_center()
                    .min_w_0()
                    .gap_3()
                    .child(img(self.logo.clone()).size_8().flex_shrink_0())
                    .child(
                        div()
                            .flex_shrink_0()
                            .font_semibold()
                            .text_lg()
                            .child("Drawing"),
                    )
                    .child(
                        div()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .truncate()
                            .child("/  二维草图"),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_shrink_0()
                    // The command strip stays client-interactive inside the native caption row.
                    .occlude()
                    .gap_2()
                    .child(
                        Button::new("new-sketch")
                            .ghost()
                            .icon(IconName::Plus)
                            .label("新建")
                            .disabled(disabled)
                            .on_click(cx.listener(|this, _, _, cx| this.new_sketch(cx))),
                    )
                    .child(
                        Button::new("open-sketch")
                            .ghost()
                            .icon(IconName::FolderOpen)
                            .label("打开")
                            .disabled(disabled || self.draft.is_some())
                            .on_click(cx.listener(|this, _, _, cx| this.open(cx))),
                    )
                    .child(
                        Button::new("save-sketch")
                            .ghost()
                            .icon(IconName::Save)
                            .label("保存草图")
                            .disabled(disabled)
                            .on_click(cx.listener(|this, _, _, cx| this.save_sketch(cx))),
                    )
                    .child(
                        Button::new("extrude-sketch")
                            .primary()
                            .icon(IconName::Box)
                            .label("拉伸建模")
                            .disabled(disabled || self.pad.state.sketch.entities.is_empty())
                            .on_click(cx.listener(|this, _, _, cx| this.extrude(cx))),
                    ),
            );
        Self::workbench_chrome(content, cx)
    }
    pub(super) fn sketch_assistant(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let disabled = self.busy || self.pad.pending.is_some();
        let mut tools = div().flex().gap_1().flex_wrap();
        for (id, name, tool, icon) in [
            ("select", "选择", Tool::Select, IconName::MousePointer),
            ("line", "直线", Tool::Line, IconName::Minus),
            ("rectangle", "矩形", Tool::Rect, IconName::Square),
            ("circle", "圆", Tool::Circle, IconName::Circle),
        ] {
            tools = tools.child(
                Button::new(id)
                    .ghost()
                    .icon(icon)
                    .label(name)
                    .selected(self.pad.tool == tool)
                    .disabled(disabled)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        this.pad.tool = tool;
                        this.pad.begin = None;
                        cx.notify();
                    })),
            );
        }
        let mut layers = div().flex().flex_col().gap_1();
        for (i, name) in ["外框", "开孔", "辅助"].into_iter().enumerate() {
            let hidden = self.pad.hidden & (1 << i) != 0;
            let locked = self.pad.locked & (1 << i) != 0;
            layers = layers.child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        Button::new(("layer", i))
                            .ghost()
                            .label(name)
                            .selected(self.pad.layer == i)
                            .on_click(cx.listener(move |this, _, _, cx| {
                                this.pad.layer = i;
                                cx.notify();
                            })),
                    )
                    .child(
                        div()
                            .flex()
                            .gap_1()
                            .child(
                                Button::new(("visibility", i))
                                    .ghost()
                                    .icon(if hidden {
                                        IconName::EyeOff
                                    } else {
                                        IconName::Eye
                                    })
                                    .tooltip("显示 / 隐藏")
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.pad.hidden ^= 1 << i;
                                        this.pad.selected = None;
                                        cx.notify();
                                    })),
                            )
                            .child(
                                Button::new(("lock", i))
                                    .ghost()
                                    .icon(if locked {
                                        IconName::Lock
                                    } else {
                                        IconName::LockOpen
                                    })
                                    .tooltip("锁定 / 解锁")
                                    .on_click(cx.listener(move |this, _, _, cx| {
                                        this.pad.locked ^= 1 << i;
                                        this.pad.selected = None;
                                        cx.notify();
                                    })),
                            ),
                    ),
            );
        }
        let actions = div()
            .flex()
            .gap_1()
            .flex_wrap()
            .child(
                Button::new("undo")
                    .ghost()
                    .label("撤销")
                    .disabled(disabled || self.pad.undo.is_empty())
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.pad.back(false);
                        this.pad.persist();
                        cx.notify();
                    })),
            )
            .child(
                Button::new("redo")
                    .ghost()
                    .label("重做")
                    .disabled(disabled || self.pad.redo.is_empty())
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.pad.back(true);
                        this.pad.persist();
                        cx.notify();
                    })),
            )
            .child(
                Button::new("remove-entity")
                    .ghost()
                    .label("删除")
                    .disabled(disabled || self.pad.selected.is_none())
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.remove_selected_sketch_entity();
                        cx.notify();
                    })),
            )
            .child(
                Button::new("snap")
                    .ghost()
                    .label("网格捕捉")
                    .selected(self.pad.snap)
                    .on_click(cx.listener(|this, _, _, cx| {
                        this.pad.snap = !this.pad.snap;
                        cx.notify();
                    })),
            );
        let mut agent_result = div().flex().flex_col().gap_2();
        if let Some(job) = &self.job {
            agent_result =
                agent_result.child(
                    div()
                        .flex()
                        .items_center()
                        .gap_2()
                        .child(Spinner::new().color(cx.theme().primary))
                        .child(job.label())
                        .child(Button::new("sketch-stop").ghost().label("停止").on_click(
                            cx.listener(|this, _, _, cx| {
                                if let Some(job) = &this.job {
                                    job.cancel.store(true, Ordering::Relaxed);
                                }
                                cx.notify();
                            }),
                        )),
                );
        }
        if let Some(title) = self.agent.card["title"].as_str() {
            agent_result = agent_result.child(div().font_semibold().child(title.to_owned()));
            for (i, text) in self.agent.card["items"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|x| x.as_str())
                .enumerate()
            {
                let t = text.to_owned();
                if self.agent.card["ask"] == true {
                    agent_result = agent_result.child(
                        Button::new(("sketch-choice", i))
                            .ghost()
                            .label(t.clone())
                            .on_click(cx.listener(move |this, _, win, cx| {
                                this.input
                                    .update(cx, |s, cx| s.set_value(t.clone(), win, cx));
                            })),
                    );
                } else {
                    agent_result = agent_result.child(t);
                }
            }
        }
        div()
            .w(px(self.assistant_width))
            .flex_shrink_0()
            .flex()
            .flex_col()
            .min_h_0()
            .border_r_1()
            .border_color(cx.theme().border)
            .child(
                div()
                    .p_3()
                    .border_b_1()
                    .border_color(cx.theme().border)
                    .font_semibold()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_2()
                            .child(Icon::new(IconName::Sparkles).text_color(cx.theme().primary))
                            .child("草图助手"),
                    )
                    .child(
                        Button::new("sketch-settings")
                            .ghost()
                            .icon(IconName::Settings)
                            .tooltip("设计助手设置")
                            .on_click(cx.listener(|this, _, win, cx| this.open_settings(win, cx))),
                    ),
            )
            .child(
                div()
                    .id("sketch-tools")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .p_3()
                    .flex()
                    .flex_col()
                    .gap_3()
                    .child(
                        div()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .child("绘制与编辑"),
                    )
                    .child(tools)
                    .child(actions)
                    .child(self.entity_dimensions_panel(cx))
                    .child(agent_result)
                    .child(
                        div()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .child("图层"),
                    )
                    .child(layers)
                    .child(
                        div()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .child("拉伸参数"),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .gap_2()
                            .child(format!("厚度  {} mm", self.pad.shown().h))
                            .child(
                                Button::new("sketch-parameters")
                                    .ghost()
                                    .icon(IconName::SlidersHorizontal)
                                    .label("设置")
                                    .disabled(disabled)
                                    .on_click(cx.listener(|this, _, win, cx| {
                                        this.edit_sketch_parameters(win, cx)
                                    })),
                            ),
                    )
                    .child(
                        div()
                            .text_sm()
                            .text_color(cx.theme().muted_foreground)
                            .child("可输入「厚度 8」或「圆孔 20 10 6」。"),
                    )
                    .child(
                        div()
                            .text_sm()
                            .text_color(cx.theme().primary)
                            .child(self.pad.note.clone()),
                    ),
            )
            .child(
                div()
                    .p_3()
                    .border_t_1()
                    .border_color(cx.theme().border)
                    .child(if self.pad.pending.is_some() {
                        div()
                            .flex()
                            .gap_2()
                            .child(Button::new("sketch-reject").ghost().label("放弃").on_click(
                                cx.listener(|this, _, _, cx| {
                                    this.pad.pending = None;
                                    this.pad.note.clear();
                                    cx.notify();
                                }),
                            ))
                            .child(
                                Button::new("sketch-accept")
                                    .primary()
                                    .label("采纳草图")
                                    .disabled(self.busy)
                                    .on_click(cx.listener(|this, _, _, cx| {
                                        if let Some(p) = this.pad.pending.take() {
                                            this.pad.push(p);
                                            this.pad.persist();
                                            this.pad.note = "草图已采纳。".into();
                                        }
                                        cx.notify();
                                    })),
                            )
                    } else {
                        div()
                            .flex()
                            .gap_2()
                            .items_center()
                            .child(div().flex_1().min_w_0().child(Input::new(&self.input)))
                            .child(
                                Button::new("sketch-send")
                                    .primary()
                                    .icon(IconName::Send)
                                    .label("发送")
                                    .disabled(disabled)
                                    .on_click(cx.listener(|this, _, _, cx| this.sketch_submit(cx))),
                            )
                    }),
            )
    }
    fn entity_dimensions_panel(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let mut panel = div()
            .flex()
            .flex_col()
            .gap_2()
            .border_t_1()
            .border_color(cx.theme().border)
            .pt_3()
            .text_sm();
        let Some(e) = self
            .pad
            .selected
            .and_then(|i| self.pad.state.sketch.entities.get(i))
        else {
            return panel
                .text_color(cx.theme().muted_foreground)
                .child("选中图元后可输入精确尺寸。");
        };
        let name = match e.kind {
            drawing::sketch::Kind::Circle if e.layer == 1 => "圆孔",
            drawing::sketch::Kind::Circle => "圆",
            drawing::sketch::Kind::Rect => "矩形",
            drawing::sketch::Kind::Line => "直线",
        };
        panel = panel.child(
            div()
                .flex()
                .items_center()
                .justify_between()
                .gap_2()
                .child(div().font_semibold().child(name))
                .child(
                    Button::new("edit-entity-dimensions")
                        .ghost()
                        .icon(IconName::Pencil)
                        .label("编辑尺寸")
                        .tooltip("双击图元或按 F2")
                        .disabled(
                            self.busy
                                || self.pad.pending.is_some()
                                || self.pad.blocked() & (1 << e.layer) != 0,
                        )
                        .on_click(
                            cx.listener(|this, _, win, cx| this.edit_entity_dimensions(win, cx)),
                        ),
                ),
        );
        for (label, value) in sketch_model::dimension_fields(e) {
            let shown = format!("{value:.4}");
            panel = panel.child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap_2()
                    .child(div().text_color(cx.theme().muted_foreground).child(label))
                    .child(format!(
                        "{} mm",
                        shown.trim_end_matches('0').trim_end_matches('.')
                    )),
            );
        }
        panel
    }
    pub(super) fn sketch_workspace(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let disabled = self.busy || self.pad.pending.is_some();
        let surface = sketch_view::surface(self.sketch_paper.clone(), &self.pad, self.sketch_hover);
        let mut board = div()
            .id("sketch-canvas")
            .track_focus(&self.sketch_focus)
            .on_key_down(cx.listener(|this, e: &gpui_kit::KeyDownEvent, win, cx| {
                if this.busy
                    || this.pad.pending.is_some()
                    || !this.sketch_focus.is_focused(win)
                    || win.has_active_dialog(cx)
                    || e.is_held
                {
                    return;
                }
                let k = &e.keystroke;
                let m = &k.modifiers;
                if m.alt || m.platform || m.function {
                    return;
                }
                match (k.key.as_str(), m.control, m.shift) {
                    ("f2", false, false) => this.edit_entity_dimensions(win, cx),
                    ("escape", false, false) => {
                        this.pad.begin = None;
                        this.pad.selected = None;
                        this.sketch_hover = None;
                    }
                    ("delete", false, false) => this.remove_selected_sketch_entity(),
                    ("z", true, false) => {
                        this.pad.back(false);
                        this.pad.persist();
                    }
                    ("y", true, false) | ("z", true, true) => {
                        this.pad.back(true);
                        this.pad.persist();
                    }
                    _ => return,
                }
                cx.stop_propagation();
                cx.notify();
            }))
            .relative()
            .flex_1()
            .min_h_0()
            .overflow_hidden()
            .bg(cx.theme().muted)
            .child(surface)
            .on_mouse_down(
                MouseButton::Left,
                cx.listener(move |this, e: &gpui_kit::MouseDownEvent, win, cx| {
                    if disabled {
                        return;
                    }
                    if let Some(p) = this.sketch_paper.get() {
                        this.sketch_focus.focus(win, cx);
                        let world =
                            p.world(e.position, if this.pad.snap { this.pad.grid } else { 0. });
                        this.pad.begin = Some(world);
                        if this.pad.tool == Tool::Select {
                            this.pad.select(p.world(e.position, 0.), p.scale);
                            if e.click_count == 2 && this.pad.selected.is_some() {
                                this.pad.begin = None;
                                this.edit_entity_dimensions(win, cx);
                            }
                        }
                        cx.notify();
                    }
                }),
            )
            .on_mouse_move(cx.listener(|this, e: &gpui_kit::MouseMoveEvent, _, cx| {
                if let Some(p) = this.sketch_paper.get() {
                    if let Some((_, _, old)) = this.gesture
                        && matches!(
                            e.pressed_button,
                            Some(MouseButton::Right | MouseButton::Middle)
                        )
                    {
                        p.pan(old, e.position, &mut this.pad);
                        this.gesture = Some((e.pressed_button.unwrap(), old, e.position));
                    }
                    if this.pad.begin.is_some() {
                        this.sketch_hover = Some(
                            p.world(e.position, if this.pad.snap { this.pad.grid } else { 0. }),
                        );
                        cx.notify();
                    } else if this.gesture.is_some() {
                        cx.notify();
                    }
                }
            }))
            .on_mouse_up(
                MouseButton::Left,
                cx.listener(|this, e: &gpui_kit::MouseUpEvent, _, cx| {
                    if let Some(a) = this.pad.begin.take()
                        && let Some(p) = this.sketch_paper.get()
                    {
                        let b = p.world(e.position, if this.pad.snap { this.pad.grid } else { 0. });
                        if a.distance(b) > 0.05 {
                            if this.pad.tool == Tool::Select {
                                if let Some(i) = this.pad.selected
                                    && let Some(e) = this.pad.state.sketch.entities.get(i).cloned()
                                {
                                    this.pad
                                        .update_entity(Some(i), sketch_model::translated(e, b - a));
                                }
                            } else {
                                let e = sketch_model::entity(this.pad.tool, this.pad.layer, a, b);
                                this.pad.update_entity(None, e);
                            }
                            this.pad.persist();
                        }
                    }
                    this.sketch_hover = None;
                    cx.notify();
                }),
            )
            .on_mouse_up_out(
                MouseButton::Left,
                cx.listener(|this, _, _, cx| {
                    this.pad.begin = None;
                    this.sketch_hover = None;
                    cx.notify();
                }),
            )
            .on_scroll(cx.listener(|this, e: &gpui_kit::ScrollEvent, _, cx| {
                if let Some(p) = this.sketch_paper.get() {
                    p.zoom(
                        e.position,
                        f32::from(e.delta.pixel_delta(px(42.)).y),
                        &mut this.pad,
                    );
                    cx.notify();
                }
                cx.stop_propagation();
            }));
        for m in [MouseButton::Right, MouseButton::Middle] {
            board = board
                .on_mouse_down(
                    m,
                    cx.listener(move |this, e: &gpui_kit::MouseDownEvent, _, _| {
                        this.gesture = Some((m, e.position, e.position));
                    }),
                )
                .on_mouse_up(m, cx.listener(|this, _, _, _| this.gesture = None))
                .on_mouse_up_out(m, cx.listener(|this, _, _, _| this.gesture = None));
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
                    .items_center()
                    .p_2()
                    .gap_1()
                    .border_b_1()
                    .border_color(cx.theme().border)
                    .child(
                        Button::new("sketch-tab")
                            .ghost()
                            .icon(IconName::Pencil)
                            .label("草图")
                            .selected(true),
                    )
                    .child(
                        Button::new("sketch-to-model")
                            .ghost()
                            .icon(IconName::Box)
                            .label("三维模型")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.surface = Surface::Solid;
                                this.transition += 1;
                                this.request_frame(cx);
                                cx.notify();
                            })),
                    )
                    .child(
                        Button::new("sketch-to-sheet")
                            .ghost()
                            .icon(IconName::FileText)
                            .label("工程图")
                            .disabled(self.current().is_none())
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.surface = Surface::Sheet;
                                this.transition += 1;
                                cx.notify();
                            })),
                    )
                    .child(div().flex_1())
                    .child(
                        Button::new("sketch-recover")
                            .ghost()
                            .label("读取模型草图")
                            .disabled(
                                disabled
                                    || self
                                        .current()
                                        .is_none_or(|m| !m.document.project["source"].is_object()),
                            )
                            .on_click(cx.listener(|this, _, _, cx| {
                                if let Some(v) =
                                    this.current().map(|m| m.document.project["source"].clone())
                                {
                                    if let Err(e) = this.pad.load(&v) {
                                        this.pad.note = e;
                                    } else {
                                        this.pad.persist();
                                    }
                                    cx.notify();
                                }
                            })),
                    )
                    .child(
                        Button::new("sketch-fit")
                            .ghost()
                            .icon(IconName::Maximize)
                            .label("适配")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.pad.scale = 0.;
                                cx.notify();
                            })),
                    ),
            )
            .child(board)
            .child(
                div()
                    .px_4()
                    .py_2()
                    .border_t_1()
                    .border_color(cx.theme().border)
                    .text_sm()
                    .text_color(cx.theme().muted_foreground)
                    .child(format!(
                        "{} 个图元   ·   mm   ·   右键拖动平移 / 滚轮缩放",
                        self.pad.shown().sketch.entities.len()
                    )),
            )
    }
}
