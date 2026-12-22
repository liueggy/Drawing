use super::*;
use serde_json::Value;

#[derive(Clone)]
struct Field {
    path: String,
    name: String,
    input: Entity<InputState>,
    nullable: bool,
}
pub(super) struct Editor {
    document: Value,
    fields: Vec<Field>,
    error: Option<SharedString>,
}

fn label(key: &str) -> &str {
    match key {
        "size" => "尺寸",
        "radius" => "半径",
        "at" => "位置",
        "angle" => "角度",
        "length" => "长度",
        "height" => "高度",
        "width" => "宽度",
        "pattern" => "阵列",
        "pitch" => "间距",
        "count" => "数量",
        "grid" => "行列",
        "center" => "中心",
        "sections" => "截面",
        "points" => "轮廓",
        "diameter" => "直径",
        "depth" => "深度",
        "distance" => "距离",
        "edge" => "边",
        "fillet" => "圆角",
        "chamfer" => "倒角",
        "box" => "长方体",
        "sphere" => "球体",
        "cylinder" => "圆柱",
        "slot" => "腰形槽",
        "loft" => "放样",
        "extrude" => "拉伸",
        "revolve" => "回转",
        "add" => "添加",
        "cut" => "切除",
        "intersect" => "相交",
        other => other,
    }
}
fn escape(key: &str) -> String {
    key.replace('~', "~0").replace('/', "~1")
}
impl Editor {
    fn add(
        &mut self,
        path: String,
        name: String,
        value: &Value,
        nullable: bool,
        win: &mut Window,
        cx: &mut Context<Workspace>,
    ) {
        let content = if value.is_null() {
            String::new()
        } else {
            value.to_string()
        };
        let input = cx.new(|cx| {
            InputState::new(win, cx).placeholder(if nullable { "未启用" } else { "" })
        });
        input.update(cx, |s, cx| s.set_value(content, win, cx));
        self.fields.push(Field {
            path,
            name,
            input,
            nullable,
        });
    }
    fn collect(
        &mut self,
        path: &str,
        name: &str,
        v: &Value,
        win: &mut Window,
        cx: &mut Context<Workspace>,
    ) {
        match v {
            Value::Number(_) => self.add(path.into(), name.into(), v, false, win, cx),
            Value::Array(a) => {
                for (i, v) in a.iter().enumerate() {
                    self.collect(
                        &format!("{path}/{i}"),
                        &format!("{name} [{}]", i + 1),
                        v,
                        win,
                        cx,
                    );
                }
            }
            Value::Object(o) => {
                for (key, v) in o {
                    self.collect(
                        &format!("{path}/{}", escape(key)),
                        &format!("{name} · {}", label(key)),
                        v,
                        win,
                        cx,
                    );
                }
            }
            _ => {}
        }
    }
}
impl Workspace {
    pub(super) fn show_editor(&mut self, win: &mut Window, cx: &mut Context<Self>) {
        let Some(model) = self.current() else {
            return;
        };
        let mut doc = model.document.project.clone();
        let spec = &mut doc["model"]["spec"];
        if spec.is_null() {
            *spec = json!({});
        }
        for (k, v) in [
            ("hidden", json!(true)),
            ("iso", json!(true)),
            ("pitch", json!(true)),
            ("digits", json!(3)),
            ("scale", json!(0)),
            ("target", json!([null, null, null])),
            ("tolerance", json!(0.1)),
        ] {
            if spec[k].is_null() {
                spec[k] = v;
            }
        }
        let mut editor = Editor {
            document: doc.clone(),
            fields: Vec::new(),
            error: None,
        };
        for (k, n) in [
            ("digits", "小数位（0–3）"),
            ("scale", "比例（0 为自动）"),
            ("tolerance", "允许偏差 ± mm"),
        ] {
            editor.add(
                format!("/model/spec/{k}"),
                n.into(),
                &doc["model"]["spec"][k],
                false,
                win,
                cx,
            );
        }
        for (i, axis) in ["X", "Y", "Z"].into_iter().enumerate() {
            editor.add(
                format!("/model/spec/target/{i}"),
                format!("{axis} 目标尺寸（mm）"),
                &doc["model"]["spec"]["target"][i],
                true,
                win,
                cx,
            );
        }
        for (part, def) in doc["model"]["parts"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
        {
            let name = def["name"].as_str().unwrap_or("零件");
            for (i, feature) in def["features"].as_array().into_iter().flatten().enumerate() {
                let op = label(feature["op"].as_str().unwrap_or(""));
                let shape = label(feature["shape"].as_str().unwrap_or(""));
                editor.collect(
                    &format!("/model/parts/{part}/features/{i}"),
                    &format!("{name} · {:02} {op}{shape}", i + 1),
                    feature,
                    win,
                    cx,
                );
            }
        }
        self.editor = Some(editor);
        cx.notify();
    }
    fn apply_editor(&mut self, cx: &mut Context<Self>) {
        let Some(ed) = self.editor.as_mut() else {
            return;
        };
        let mut doc = ed.document.clone();
        for f in &ed.fields {
            let text = f.input.read(cx).value().to_string();
            let text = text.trim();
            let val = if f.nullable && text.is_empty() {
                Value::Null
            } else {
                match text.parse::<f64>() {
                    Ok(x) if x.is_finite() && x.abs() <= 1000000. && (!f.nullable || x > 0.) => {
                        if f.path.ends_with("/digits") {
                            if !(0.0..=3.0).contains(&x) || x.fract() != 0. {
                                ed.error = Some("小数位请输入 0 到 3 的整数。".into());
                                cx.notify();
                                return;
                            }
                            json!(x as i64)
                        } else if x.fract() == 0. {
                            json!(x as i64)
                        } else {
                            json!(x)
                        }
                    }
                    _ => {
                        ed.error = Some(format!("请检查「{}」的数值。", f.name).into());
                        cx.notify();
                        return;
                    }
                }
            };
            if let Some(v) = doc.pointer_mut(&f.path) {
                if v.as_f64().zip(val.as_f64()).is_none_or(|(a, b)| a != b) {
                    *v = val;
                }
            }
        }
        if self
            .current()
            .is_some_and(|m| m.document.project["model"]["parts"] != doc["model"]["parts"])
        {
            if let Some(o) = doc.as_object_mut() {
                o.remove("source");
            }
        }
        if let Ok(service) = self.service.clone() {
            self.editor = None;
            self.run_project(service, json!({"project":doc}), false, cx);
        }
    }
    pub(super) fn editor_panel(&self, cx: &mut Context<Self>) -> impl IntoElement {
        let ed = self.editor.as_ref().unwrap();
        let mut fields = div().flex().flex_col().gap_2();
        for f in &ed.fields {
            fields = fields.child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .gap_4()
                    .py_1()
                    .child(div().text_sm().min_w_0().child(f.name.clone()))
                    .child(div().w_32().flex_shrink_0().child(Input::new(&f.input))),
            );
        }
        let mut options = div().flex().gap_2().items_center().flex_wrap();
        for (k, n) in [("hidden", "隐藏线"), ("iso", "轴测图"), ("pitch", "孔距")] {
            options = options.child(
                Button::new(k)
                    .ghost()
                    .label(n)
                    .selected(ed.document["model"]["spec"][k] == true)
                    .on_click(cx.listener(move |this, _, _, cx| {
                        if let Some(ed) = this.editor.as_mut() {
                            let v = &mut ed.document["model"]["spec"][k];
                            *v = json!(!v.as_bool().unwrap_or(true));
                            cx.notify();
                        }
                    })),
            );
        }
        div()
            .flex_1()
            .min_h_0()
            .flex()
            .flex_col()
            .bg(cx.theme().muted)
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .px_4()
                    .h(px(56.))
                    .border_b_1()
                    .border_color(cx.theme().border)
                    .bg(cx.theme().background)
                    .child(div().font_semibold().child("微调模型和图纸"))
                    .child(
                        Button::new("dismiss-editor")
                            .ghost()
                            .icon(IconName::X)
                            .label("关闭")
                            .on_click(cx.listener(|this, _, _, cx| {
                                this.editor = None;
                                cx.notify();
                            })),
                    ),
            )
            .child(
                div()
                    .id("editor-scroll")
                    .flex_1()
                    .min_h_0()
                    .overflow_y_scroll()
                    .p_4()
                    .child(
                        div()
                            .m_auto()
                            .max_w(px(720.))
                            .p_4()
                            .rounded_md()
                            .bg(cx.theme().background)
                            .flex()
                            .flex_col()
                            .gap_2()
                            .child(div().font_semibold().child("制图规范与尺寸"))
                            .child(options)
                            .child(fields),
                    ),
            )
            .child(
                div()
                    .flex()
                    .items_center()
                    .justify_between()
                    .px_4()
                    .py_2()
                    .gap_4()
                    .border_t_1()
                    .border_color(cx.theme().border)
                    .bg(cx.theme().background)
                    .child(
                        div()
                            .text_sm()
                            .text_color(cx.theme().danger)
                            .child(ed.error.clone().unwrap_or_default()),
                    )
                    .child(
                        Button::new("apply-editor")
                            .primary()
                            .label("生成草案")
                            .on_click(cx.listener(|this, _, _, cx| this.apply_editor(cx))),
                    ),
            )
    }
}
