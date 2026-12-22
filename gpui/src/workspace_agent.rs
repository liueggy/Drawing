use super::*;
use crate::agent_data::{Config, ReferenceData};
use gpui_kit::{
    WeakEntity,
    component::{
        checkbox::Checkbox,
        select::{SearchableVec, Select, SelectEvent, SelectState},
    },
    prelude::FluentBuilder as _,
};

pub(super) struct Reference {
    pub(super) name: SharedString,
    pub(super) url: String,
    pub(super) width: u32,
    pub(super) height: u32,
    pub(super) thumb: Arc<gpui_kit::RenderImage>,
    pub(super) new_model: bool,
    pub(super) instruction: Option<String>,
}
impl Reference {
    fn from_data(data: ReferenceData) -> Self {
        Self {
            name: data.name.into(),
            url: data.url,
            width: data.width,
            height: data.height,
            thumb: Arc::new(gpui_kit::RenderImage::new([image::Frame::new(data.thumb)])),
            new_model: true,
            instruction: None,
        }
    }
}

pub(super) struct AgentSettings {
    owner: WeakEntity<Workspace>,
    url: Entity<InputState>,
    key: Entity<InputState>,
    model: Entity<InputState>,
    select: Entity<SelectState<SearchableVec<SharedString>>>,
    models: Vec<SharedString>,
    models_count: usize,
    status: SharedString,
    error: bool,
    loading: Option<Arc<AtomicBool>>,
    enabled: bool,
    remember: bool,
    _subscriptions: Vec<Subscription>,
}
impl Drop for AgentSettings {
    fn drop(&mut self) {
        if let Some(stop) = &self.loading {
            stop.store(true, Ordering::Relaxed);
        }
    }
}
impl AgentSettings {
    pub(super) fn new(
        owner: WeakEntity<Workspace>,
        config: Config,
        cached: Vec<SharedString>,
        enabled: bool,
        remember: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) -> Self {
        let url = cx.new(|cx| {
            InputState::new(window, cx)
                .default_value(config.url)
                .placeholder("https://api.example.com/v1")
        });
        let key = cx.new(|cx| {
            InputState::new(window, cx)
                .masked(true)
                .default_value(config.key)
                .placeholder("输入 API Key")
        });
        let model = cx.new(|cx| {
            InputState::new(window, cx)
                .default_value(config.model)
                .placeholder("选择模型，或输入模型 ID")
        });
        let select = cx.new(|cx| {
            SelectState::new(SearchableVec::new(cached.clone()), None, window, cx).searchable(true)
        });
        if !cached.is_empty() {
            let current: SharedString = model.read(cx).value().trim().to_owned().into();
            select.update(cx, |s, cx| s.set_selected_value(&current, window, cx));
        }
        let mut subscriptions = Vec::new();
        for field in [&url, &key] {
            subscriptions.push(
                cx.subscribe_in(field, window, |this, _, event, window, cx| {
                    if matches!(event, InputEvent::Change) {
                        this.invalidate(window, cx);
                    }
                }),
            );
        }
        subscriptions.push(
            cx.subscribe_in(&model, window, |this, _, event, window, cx| {
                if matches!(event, InputEvent::Change) {
                    let current: SharedString =
                        this.model.read(cx).value().trim().to_owned().into();
                    this.select
                        .update(cx, |s, cx| s.set_selected_value(&current, window, cx));
                    cx.notify();
                }
            }),
        );
        subscriptions.push(
            cx.subscribe_in(&select, window, |this, _, event, window, cx| {
                if let SelectEvent::Confirm(Some(value)) = event {
                    this.model
                        .update(cx, |input, cx| input.set_value(value.clone(), window, cx));
                    cx.notify();
                }
            }),
        );
        Self {
            owner,
            url,
            key,
            model,
            select,
            models_count: cached.len(),
            models: cached,
            status: if enabled {
                "已启用 Agent · 修改后应用".into()
            } else {
                "尚未连接".into()
            },
            error: false,
            loading: None,
            enabled,
            remember,
            _subscriptions: subscriptions,
        }
    }
    fn config(&self, cx: &Context<Self>) -> Config {
        Config {
            url: self.url.read(cx).value().to_string(),
            key: self.key.read(cx).value().to_string(),
            model: self.model.read(cx).value().to_string(),
        }
    }
    fn invalidate(&mut self, win: &mut Window, cx: &mut Context<Self>) {
        if let Some(stop) = self.loading.take() {
            stop.store(true, Ordering::Relaxed);
        }
        self.models_count = 0;
        self.models.clear();
        self.select
            .update(cx, |s, cx| s.set_items(SearchableVec::new(vec![]), win, cx));
        self.status = "连接信息已更改，点击拉取模型。".into();
        self.error = false;
        cx.notify();
    }
    fn discover(&mut self, win: &mut Window, cx: &mut Context<Self>) {
        if self.loading.is_some() {
            return;
        }
        let config = match self.config(cx).validate(false) {
            Ok(c) => c,
            Err(e) => {
                self.status = e.into();
                self.error = true;
                cx.notify();
                return;
            }
        };
        let service = match CadService::discover() {
            Ok(s) => s,
            Err(e) => {
                self.status = e.into();
                self.error = true;
                cx.notify();
                return;
            }
        };
        let stop = Arc::new(AtomicBool::new(false));
        self.loading = Some(stop.clone());
        self.status = "正在连接并读取模型列表…".into();
        self.error = false;
        cx.notify();
        let running = stop.clone();
        cx.spawn_in(win, async move |this, cx| {
            let result = cx
                .background_executor()
                .spawn(async move {
                    match service.run_controlled(
                        json!({"discover":config.json()}),
                        &running,
                        |_| {},
                    )? {
                        BuildOutput::Card(v) => {
                            let ids = v["models"]
                                .as_array()
                                .ok_or("无效的模型列表")?
                                .iter()
                                .filter_map(|v| v.as_str())
                                .map(str::to_owned)
                                .collect::<Vec<_>>();
                            Ok::<_, String>((
                                ids,
                                v["count"].as_u64().unwrap_or(0),
                                v["truncated"] == true,
                            ))
                        }
                        _ => Err("接口返回了无效的模型列表。".into()),
                    }
                })
                .await;
            let _ = this.update_in(cx, |view, window, cx| {
                if !view.loading.as_ref().is_some_and(|x| Arc::ptr_eq(x, &stop)) {
                    return;
                }
                view.loading = None;
                match result {
                    Ok((ids, count, truncated)) => {
                        let values = ids
                            .iter()
                            .map(|id| SharedString::from(id.clone()))
                            .collect::<Vec<_>>();
                        view.models_count = values.len();
                        view.models = values.clone();
                        let current: SharedString =
                            view.model.read(cx).value().trim().to_owned().into();
                        view.select.update(cx, |s, cx| {
                            s.set_items(SearchableVec::new(values), window, cx);
                            if ids.iter().any(|v| v == current.as_ref()) {
                                s.set_selected_value(&current, window, cx);
                            }
                        });
                        view.error = false;
                        view.status = if count == 0 {
                            "接口可访问，但没有返回模型 ID；可手动填写。".into()
                        } else if truncated {
                            format!("已连接 · 返回 {count} 个模型，显示前 1000 个").into()
                        } else {
                            format!("已连接 · {count} 个可选模型").into()
                        };
                    }
                    Err(e) => {
                        view.error = true;
                        view.status = e.into();
                    }
                }
                cx.notify();
            });
        })
        .detach();
    }
    fn apply(&mut self, win: &mut Window, cx: &mut Context<Self>) {
        match self.config(cx).validate(true) {
            Ok(config) => {
                if let Err(e) = crate::provider_profile::save(&config, self.remember, true) {
                    self.status = e.into();
                    self.error = true;
                    cx.notify();
                    return;
                }
                let _ = self.owner.update(cx, |view, cx| {
                    view.agent.config = config;
                    view.agent.remember = self.remember;
                    view.agent.models = self.models.clone();
                    view.agent.enabled = true;
                    view.agent.card = serde_json::Value::Null;
                    view.notice = "Agent 已启用。".into();
                    view.error = false;
                    cx.notify();
                });
                win.close_dialog(cx);
            }
            Err(e) => {
                self.status = e.into();
                self.error = true;
                cx.notify();
            }
        }
    }
    fn local(&mut self, win: &mut Window, cx: &mut Context<Self>) {
        let result = self.owner.update(cx, |view, cx| {
            if !view.agent.config.url.is_empty() {
                crate::provider_profile::save(&view.agent.config, view.agent.remember, false)?;
            }
            view.agent.enabled = false;
            view.agent.card = serde_json::Value::Null;
            view.notice = "Agent 已断开，仍可手动绘图和打开工程。".into();
            view.error = false;
            cx.notify();
            Ok::<_, String>(())
        });
        match result {
            Ok(Ok(())) => win.close_dialog(cx),
            Ok(Err(e)) => {
                self.status = e.into();
                self.error = true;
                cx.notify();
            }
            Err(_) => win.close_dialog(cx),
        }
    }
}
impl Render for AgentSettings {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let waiting = self.loading.is_some();
        let color = if self.error {
            cx.theme().danger
        } else {
            cx.theme().muted_foreground
        };
        div()
            .flex()
            .flex_col()
            .gap_3()
            .child(
                div()
                    .flex()
                    .items_center()
                    .gap_3()
                    .pb_3()
                    .border_b_1()
                    .border_color(cx.theme().border)
                    .child(
                        div()
                            .size_9()
                            .rounded_md()
                            .bg(cx.theme().muted)
                            .flex()
                            .items_center()
                            .justify_center()
                            .child(Icon::new(IconName::Sparkles).text_color(cx.theme().primary)),
                    )
                    .child(
                        div()
                            .flex()
                            .flex_col()
                            .gap_1()
                            .flex_1()
                            .child(div().font_semibold().child("OpenAI 兼容接口"))
                            .child(
                                div()
                                    .text_sm()
                                    .text_color(cx.theme().muted_foreground)
                                    .child("连接你的模型，让文字和参考图生成可编辑的 CAD 草案。"),
                            ),
                    ),
            )
            .child(
                div()
                    .flex()
                    .flex_col()
                    .gap_2()
                    .child(div().font_semibold().child("连接设置"))
                    .child(div().text_sm().child("API 地址"))
                    .child(
                        Input::new(&self.url)
                            .aria_label("API 地址")
                            .accessibility_id("provider-url"),
                    )
                    .child(
                        div()
                            .text_xs()
                            .text_color(cx.theme().muted_foreground)
                            .child(
                                "填写 Base URL 或完整 Chat Completions 地址，自动识别 /models。",
                            ),
                    )
                    .child(div().text_sm().child("API Key"))
                    .child(
                        Input::new(&self.key)
                            .mask_toggle()
                            .aria_label("API Key")
                            .accessibility_id("provider-key"),
                    )
                    .child(
                        div()
                            .text_xs()
                            .text_color(cx.theme().muted_foreground)
                            .child(
                                "密钥不写入 CAD 项目；无需密钥的本地服务可留空。",
                            ),
                    )
                    .when(crate::provider_profile::CAN_REMEMBER,|v|v.child(
                        Checkbox::new("remember-api-key").label("记住 API Key（Windows 用户加密）").checked(self.remember).on_click(cx.listener(|this,checked:&bool,_,cx|{this.remember=*checked;cx.notify();}))
                    ))
                    .when(!crate::provider_profile::CAN_REMEMBER,|v|v.child(div().text_xs().text_color(cx.theme().muted_foreground).child("密钥仅保留在本次会话。"))),
            )
            .child(
                div()
                    .border_t_1()
                    .border_color(cx.theme().border)
                    .pt_3()
                    .flex()
                    .flex_col()
                    .gap_2()
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .justify_between()
                            .child(div().font_semibold().child("模型选择"))
                            .child(
                                Button::new("discover-models")
                                    .outline()
                                    .icon(IconName::RefreshCw)
                                    .label(if waiting {
                                        "拉取中…"
                                    } else {
                                        "拉取模型"
                                    })
                                    .disabled(waiting)
                                    .on_click(
                                        cx.listener(|this, _, win, cx| this.discover(win, cx)),
                                    ),
                            ),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_2()
                            .text_sm()
                            .text_color(color)
                            .when(waiting, |v| {
                                v.child(Spinner::new().color(cx.theme().primary))
                            })
                            .child(self.status.clone()),
                    )
                    .when(self.models_count > 0, |v| {
                        v.child(
                            Select::new(&self.select)
                                .w_full()
                                .placeholder("从列表搜索模型…")
                                .accessibility_label("模型列表")
                                .highlight_matches(true),
                        )
                    })
                    .child(
                        Input::new(&self.model)
                            .aria_label("模型 ID")
                            .accessibility_id("provider-model"),
                    )
                    .child(
                        div()
                            .text_xs()
                            .text_color(cx.theme().muted_foreground)
                            .child("支持手动填写模型 ID；参考图仅在你发送指令时传给该 API，所选模型需支持视觉输入。"),
                    ),
            )
            .child(
                div()
                    .border_t_1()
                    .border_color(cx.theme().border)
                    .pt_3()
                    .flex()
                    .items_center()
                    .justify_between()
                    .child(
                        Button::new("local-mode")
                            .ghost()
                            .label("断开 Agent")
                            .on_click(cx.listener(|this, _, win, cx| this.local(win, cx))),
                    )
                    .child(
                        div()
                            .flex()
                            .items_center()
                            .gap_2()
                            .child(
                                Button::new("cancel-settings")
                                    .ghost()
                                    .label("取消")
                                    .on_click(|_, win, cx| win.close_dialog(cx)),
                            )
                            .child(
                                Button::new("apply-provider")
                                    .primary()
                                    .label(if self.enabled {
                                        "应用设置"
                                    } else {
                                        "启用 Agent"
                                    })
                                    .disabled(waiting)
                                    .on_click(cx.listener(|this, _, win, cx| this.apply(win, cx))),
                            ),
                    ),
            )
    }
}

impl Workspace {
    pub(super) fn open_agent_settings(&mut self, window: &mut Window, cx: &mut Context<Self>) {
        if self.busy {
            return;
        }
        let owner = cx.entity().downgrade();
        let config = self.agent.config.clone();
        let enabled = self.agent.enabled;
        let cached = self.agent.models.clone();
        let remember = self.agent.remember;
        let view =
            cx.new(|cx| AgentSettings::new(owner, config, cached, enabled, remember, window, cx));
        window.open_dialog(cx, move |dialog, _, _| {
            dialog
                .title("Agent 设置")
                .width(px(560.))
                .centered()
                .child(view.clone())
        });
    }
    pub(super) fn pick_reference(&mut self, cx: &mut Context<Self>) {
        if self.busy || self.agent.reference_loading {
            return;
        }
        self.agent.reference_loading = true;
        cx.notify();
        let picked = cx.prompt_for_paths(PathPromptOptions {
            files: true,
            directories: false,
            multiple: false,
            prompt: Some("选择 JPG / PNG / WebP 参考图".into()),
        });
        cx.spawn(async move |this, cx: &mut AsyncApp| {
            let result = if let Ok(Ok(Some(paths))) = picked.await {
                if let Some(path) = paths.into_iter().next() {
                    cx.background_spawn(async move { ReferenceData::read(&path).map(Some) })
                        .await
                } else {
                    Ok(None)
                }
            } else {
                Ok(None)
            };
            let _ = this.update(cx, |view, cx| {
                view.agent.reference_loading = false;
                match result {
                    Ok(Some(data)) if !view.busy => {
                        if let Some(old) = view.agent.image.replace(Reference::from_data(data)) {
                            view.old_frames.push(old.thumb);
                        }
                        view.agent.card = serde_json::Value::Null;
                        view.notice = if view.agent.enabled {
                            "参考图已就绪，输入尺寸或直接发送。".into()
                        } else {
                            "参考图已就绪，连接 Agent 后发送。".into()
                        };
                        view.error = false;
                    }
                    Ok(_) => {}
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
}
