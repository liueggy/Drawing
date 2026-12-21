use super::*;
use drawing::{
    commands::Plan,
    sketch::{Entity, FORMAT, Kind, LIMIT, Sketch},
};
use engine::Result;
use std::path::Path;
const LAYERS: [&str; 3] = ["外框", "开孔", "辅助"];
const COLORS: [Color32; 3] = [INK, BLUE, Color32::from_rgb(164, 105, 40)];
#[derive(Clone, Copy, PartialEq)]
enum Tool {
    Select,
    Line,
    Rect,
    Circle,
}

#[derive(Clone)]
struct State {
    sketch: Sketch,
    h: f64,
    r: f64,
    chamfer: f64,
    bore: bool,
    diam: f64,
    depth: f64,
    index: Option<usize>,
    expected: Value,
}
impl State {
    fn parse(v: &Value) -> Result<Self> {
        let sketch: Sketch = serde_json::from_value(v.clone()).map_err(|_| "草图格式错误")?;
        if sketch.format != FORMAT || sketch.entities.len() > LIMIT {
            return Err("仅支持 drawing.sketch/1，最多 1000 个图元".into());
        }
        for e in &sketch.entities {
            e.validate()?;
        }
        Ok(Self {
            sketch,
            h: 6.,
            r: 0.,
            chamfer: 0.,
            bore: false,
            diam: 8.,
            depth: 2.,
            index: None,
            expected: Value::Null,
        })
    }
    fn params(&self) -> Value {
        let mut v = json!({"thickness":self.h,"radius":self.r,"chamfer":self.chamfer});
        if self.bore {
            v["counterbore"] = json!({"diameter":self.diam,"depth":self.depth});
            if let Some(index) = self.index {
                v["counterbore"]["index"] = json!(index)
            }
        }
        v
    }
    fn apply_params(&mut self, v: &Value) -> Result<()> {
        let number = |v: &Value| {
            v.as_f64()
                .filter(|n| (0.0..=10000.).contains(n))
                .ok_or("请检查拉伸参数")
        };
        self.h = number(&v["thickness"])?;
        if !(0.1..=1000.).contains(&self.h) {
            return Err("请检查拉伸厚度".into());
        }
        self.r = if v.get("radius").is_some() {
            number(&v["radius"])?
        } else {
            0.
        };
        self.chamfer = if v.get("chamfer").is_some() {
            number(&v["chamfer"])?
        } else {
            0.
        };
        let bore = &v["counterbore"];
        self.bore = !bore.is_null();
        self.index = None;
        if self.bore {
            self.diam = number(&bore["diameter"])?;
            self.depth = number(&bore["depth"])?;
            if let Some(id) = bore.get("index") {
                let i = id.as_u64().ok_or("沉孔编号错误")? as usize;
                if !self
                    .sketch
                    .entities
                    .get(i)
                    .is_some_and(|e| e.layer == 1 && matches!(e.kind, Kind::Circle))
                {
                    return Err("指定的沉孔不是圆孔".into());
                }
                self.index = Some(i)
            }
        }
        Ok(())
    }
    fn source(&self) -> Value {
        json!({"sketch":self.sketch,"params":self.params(),"expectedSize":self.expected})
    }
    fn from_source(source: &Value) -> Result<Self> {
        let mut s = Self::parse(&source["sketch"])?;
        s.apply_params(&source["params"])?;
        if !source["expectedSize"].is_null() {
            if !source["expectedSize"].as_array().is_some_and(|a| {
                a.len() == 3
                    && a.iter()
                        .all(|v| v.as_f64().is_some_and(|n| n > 0. && n <= 100000.))
            }) {
                return Err("草图目标尺寸错误".into());
            }
            s.expected = source["expectedSize"].clone();
        }
        Ok(s)
    }
}
fn point(x: f64, y: f64) -> Vec2 {
    vec2(x as f32, y as f32)
}
fn start(e: &Entity) -> Vec2 {
    point(e.x, e.y)
}
fn end(e: &Entity) -> Vec2 {
    match e.kind {
        Kind::Line => point(e.a, e.b),
        Kind::Rect => start(e) + point(e.a, e.b),
        Kind::Circle => start(e) + vec2(e.a as f32, 0.),
    }
}
fn bounds(e: &Entity) -> [Vec2; 2] {
    if matches!(e.kind, Kind::Circle) {
        let r = Vec2::splat(e.a as f32);
        [start(e) - r, start(e) + r]
    } else {
        [start(e), end(e)]
    }
}
fn near(e: &Entity, pos: Vec2) -> f32 {
    let a = start(e);
    let b = end(e);
    match e.kind {
        Kind::Circle => ((pos - a).length() - e.a as f32).abs(),
        Kind::Rect => {
            let d = (pos - (a + b) * 0.5).abs() - (b - a) * 0.5;
            d.max(Vec2::ZERO).length() + d.max_elem().min(0.).abs()
        }
        Kind::Line => {
            let t = ((pos - a).dot(b - a) / (b - a).length_sq().max(1e-12)).clamp(0., 1.);
            (pos - a - (b - a) * t).length()
        }
    }
}
fn entity(tool: Tool, layer: usize, from: Vec2, to: Vec2) -> Entity {
    let (kind, p, v) = match tool {
        Tool::Line => (Kind::Line, from, to),
        Tool::Circle => (Kind::Circle, from, vec2((to - from).length(), 0.)),
        _ => (Kind::Rect, from.min(to), (to - from).abs()),
    };
    let round = |x: f32| (x as f64 * 10000.).round() / 10000.;
    Entity {
        kind,
        layer,
        x: round(p.x),
        y: round(p.y),
        a: round(v.x),
        b: round(v.y),
    }
}
fn translated(mut e: Entity, d: Vec2) -> Entity {
    let dx = d.x as f64;
    let dy = d.y as f64;
    e.x += dx;
    e.y += dy;
    if matches!(e.kind, Kind::Line) {
        e.a += dx;
        e.b += dy
    }
    e
}
pub struct Pad {
    state: State,
    undo: Vec<State>,
    redo: Vec<State>,
    pending: Option<State>,
    tool: Tool,
    layer: usize,
    hidden: u8,
    locked: u8,
    selected: Option<usize>,
    begin: Option<Vec2>,
    grid: f32,
    snap: bool,
    scale: f32,
    center: Vec2,
    pub active: bool,
    pub note: String,
    pub input: String,
    dirty: bool,
}
fn sample() -> State {
    State::parse(&serde_json::from_str(include_str!("../../examples/panel.drawing")).unwrap())
        .unwrap()
}
impl Default for Pad {
    fn default() -> Self {
        let state = engine::json_file(&engine::home().join("last-sketch.json"), 2 << 20)
            .and_then(|v| State::from_source(&v))
            .unwrap_or_else(|_| sample());
        Self {
            state,
            undo: vec![],
            redo: vec![],
            pending: None,
            tool: Tool::Select,
            layer: 0,
            hidden: 0,
            locked: 0,
            selected: None,
            begin: None,
            grid: 1.,
            snap: true,
            scale: 0.,
            center: Vec2::ZERO,
            active: false,
            note: String::new(),
            input: String::new(),
            dirty: false,
        }
    }
}
impl Pad {
    fn shown(&self) -> &State {
        self.pending.as_ref().unwrap_or(&self.state)
    }
    fn blocked(&self) -> u8 {
        self.hidden | self.locked
    }
    fn push(&mut self, state: State) {
        if self.undo.len() >= 48 {
            self.undo.remove(0);
        }
        self.undo.push(std::mem::replace(&mut self.state, state));
        self.redo.clear();
        self.selected = None;
        self.begin = None;
        self.note.clear();
        self.dirty = true;
    }
    fn back(&mut self, redo: bool) {
        let (from, to) = if redo {
            (&mut self.redo, &mut self.undo)
        } else {
            (&mut self.undo, &mut self.redo)
        };
        if let Some(s) = from.pop() {
            to.push(std::mem::replace(&mut self.state, s));
            self.selected = None;
            self.begin = None;
            self.note.clear();
            self.dirty = true;
        }
    }
    fn mutate(&mut self, cmd: Value) -> Result<()> {
        let task = json!({"format":"drawing.plan/1","title":"编辑","steps":[{"label":"调整图元","command":cmd}]});
        let (sketch, _) = Plan::parse(task.to_string().as_bytes())?
            .run(self.state.sketch.clone(), self.blocked())?;
        let mut state = self.state.clone();
        state.sketch = sketch;
        if cmd["op"] == "remove" {
            if let Some(index) = state.index {
                let at = cmd["index"].as_u64().unwrap() as usize;
                if index == at {
                    state.bore = false;
                    state.index = None
                } else if index > at {
                    state.index = Some(index - 1)
                }
            }
        }
        self.push(state);
        Ok(())
    }
    fn update_entity(&mut self, id: Option<usize>, e: Entity) {
        let cmd = if let Some(i) = id {
            json!({"op":"replace","index":i,"entity":e})
        } else {
            json!({"op":"add","entity":e})
        };
        match self.mutate(cmd) {
            Ok(()) => self.selected = id.or(Some(self.state.sketch.entities.len() - 1)),
            Err(e) => self.note = e,
        }
    }
    pub fn propose(&mut self, proposal: &Value) -> Result<()> {
        let mut copy = self.state.clone();
        if let Some(plan) = proposal.get("plan") {
            if plan["steps"]
                .as_array()
                .is_some_and(|steps| steps.iter().any(|step| step["command"]["op"] == "clear"))
            {
                return Err("助手不能清空草图".into());
            }
            copy.sketch = Plan::parse(plan.to_string().as_bytes())?
                .run(copy.sketch, self.blocked())?
                .0;
            if copy.index.is_some() && proposal.get("extrude").is_none() {
                copy.bore = false;
                copy.index = None;
            }
        }
        if let Some(params) = proposal.get("extrude") {
            copy.apply_params(params)?
        }
        if let Some(target) = proposal.get("expectedSize") {
            if !target.as_array().is_some_and(|a| {
                a.len() == 3
                    && a.iter()
                        .all(|v| v.as_f64().is_some_and(|n| n > 0. && n <= 100000.))
            }) {
                return Err("目标尺寸无效".into());
            }
            copy.expected = target.clone()
        }
        self.note = proposal["reply"]
            .as_str()
            .unwrap_or("请检查草图和拉伸参数")
            .chars()
            .take(180)
            .collect();
        self.pending = Some(copy);
        self.scale = 0.;
        self.selected = None;
        self.active = true;
        Ok(())
    }
    pub fn load(&mut self, v: &Value) -> Result<()> {
        if self.pending.is_some() {
            return Err("请先处理当前草图提案".into());
        }
        if v["format"] == "drawing.plan/1" {
            let mut copy = self.state.clone();
            copy.sketch = Plan::parse(v.to_string().as_bytes())?
                .run(copy.sketch, self.blocked())?
                .0;
            copy.index = None;
            copy.bore = false;
            self.pending = Some(copy);
            self.note = "任务已预览，等待采纳".into();
        } else {
            let s = if v.get("sketch").is_some() {
                State::from_source(v)?
            } else {
                State::parse(v)?
            };
            self.push(s);
            self.hidden = 0;
            self.locked = 0;
        }
        self.selected = None;
        self.scale = 0.;
        self.active = true;
        Ok(())
    }
    pub fn persist(&mut self) {
        if !self.dirty {
            return;
        }
        let save = || -> std::io::Result<()> {
            use std::io::Write;
            let mut file = tempfile::NamedTempFile::new_in(engine::home())?;
            file.write_all(self.state.source().to_string().as_bytes())?;
            file.persist(engine::home().join("last-sketch.json"))?;
            Ok(())
        };
        if save().is_err() {
            self.note = "自动保存失败，请手动导出草图".into()
        }
        self.dirty = false;
    }
    pub fn export(&self, path: &Path) -> Result<PathBuf> {
        if self.pending.is_some() {
            return Err("请先审核草图".into());
        }
        let dir = tempfile::Builder::new()
            .prefix("Sketch-")
            .tempdir_in(path)
            .map_err(|_| "无法创建草图目录")?;
        let write = |key: &str, bytes: Vec<u8>| {
            std::fs::write(dir.path().join(key), bytes).map_err(|_| "保存草图失败")
        };
        write(
            "sketch.drawing",
            serde_json::to_vec_pretty(&self.state.sketch).unwrap(),
        )?;
        write("sketch.dxf", self.state.sketch.dxf()?)?;
        write("source.json", self.state.source().to_string().into_bytes())?;
        Ok(dir.keep())
    }
    fn local(&mut self, text: &str) -> Result<()> {
        let args = text
            .split([' ', ',', '，', '×'])
            .filter(|v| !v.is_empty())
            .collect::<Vec<_>>();
        let Some((op, rest)) = args.split_first() else {
            return Ok(());
        };
        let nums = rest
            .iter()
            .map(|v| v.trim_end_matches("mm").parse::<f64>())
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(|_| "示例：圆孔 20 10 6，依次为 X、Y、直径")?;
        let e = match (*op, nums.as_slice()) {
            ("圆孔" | "圆", [x, y, d]) => Entity {
                kind: Kind::Circle,
                x: *x,
                y: *y,
                a: *d / 2.,
                b: 0.,
                layer: usize::from(*op == "圆孔"),
            },
            ("矩形" | "开窗" | "直线", [x, y, a, b]) => Entity {
                kind: if *op == "直线" {
                    Kind::Line
                } else {
                    Kind::Rect
                },
                x: *x,
                y: *y,
                a: *a,
                b: *b,
                layer: usize::from(*op == "开窗"),
            },
            ("厚度", [h]) => {
                let mut params = self.state.params();
                params["thickness"] = json!(h);
                return self.propose(&json!({"extrude":params}));
            }
            _ => {
                return Err(
                    "可输入 圆孔 X Y 直径、矩形或开窗 X Y 宽 高、直线 X Y X2 Y2、厚度 mm".into(),
                );
            }
        };
        self.propose(&json!({"plan":{"format":"drawing.plan/1","title":"本地绘图","steps":[{"label":text,"command":{"op":"add","entity":e}}]}}))
    }
    fn select(&mut self, pos: Vec2) {
        self.selected = self
            .state
            .sketch
            .entities
            .iter()
            .enumerate()
            .filter(|(_, e)| self.hidden & (1 << e.layer) == 0)
            .map(|(i, e)| (i, near(e, pos) * self.scale))
            .filter(|(_, d)| *d < 9.)
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(i, _)| i);
    }
    fn canvas(&mut self, ui: &mut Ui, busy: bool) {
        let (r, response) = ui.allocate_exact_size(ui.available_size(), Sense::click_and_drag());
        let p = ui.painter_at(r);
        if self.scale == 0. {
            let mut lo = Vec2::splat(f32::INFINITY);
            let mut hi = -lo;
            for e in &self.shown().sketch.entities {
                for v in bounds(e) {
                    lo = lo.min(v);
                    hi = hi.max(v)
                }
            }
            if !lo.is_finite() {
                lo = vec2(-80., -50.);
                hi = -lo
            }
            self.center = (lo + hi) * 0.5;
            let span = (hi - lo).max(vec2(20., 20.));
            self.scale = (r.width() / span.x).min(r.height() / span.y) * 0.78;
        }
        let flip = vec2(1., -1.);
        if response.dragged_by(PointerButton::Secondary)
            || response.dragged_by(PointerButton::Middle)
        {
            self.center -= response.drag_delta() * flip / self.scale
        }
        if let Some(q) = response.hover_pos() {
            let d = ui.input(|i| i.smooth_scroll_delta.y);
            if d != 0. {
                let k = (self.scale * (d * 0.003).exp()).clamp(0.001, 300.);
                self.center += (q - r.center()) * flip * (1. / self.scale - 1. / k);
                self.scale = k;
            }
        }
        let center = self.center;
        let k = self.scale;
        let screen = |w: Vec2| r.center() + (w - center) * flip * k;
        let world = |q: Pos2| center + (q - r.center()) * flip / k;
        let grid = self.grid;
        let snap = self.snap;
        let rounded = |v: Vec2| {
            if snap {
                vec2((v.x / grid).round(), (v.y / grid).round()) * grid
            } else {
                v
            }
        };
        let mut step = grid;
        while step * k < 15. {
            step *= 5.
        }
        let min = world(r.left_bottom());
        let max = world(r.right_top());
        for axis in 0..2 {
            let mut at = (min[axis] / step).ceil() * step;
            for _ in 0..500 {
                if at > max[axis] {
                    break;
                }
                let mut a = min;
                let mut b = max;
                a[axis] = at;
                b[axis] = at;
                p.line_segment(
                    [screen(a), screen(b)],
                    Stroke::new(
                        1_f32,
                        if at.abs() < 0.0001 {
                            Color32::from_rgb(177, 192, 215)
                        } else {
                            Color32::from_rgb(231, 236, 244)
                        },
                    ),
                );
                at += step;
            }
        }
        let mut ghost = None;
        let mut remove = false;
        let editable = !busy && self.pending.is_none();
        if editable && response.clicked() {
            if let Some(q) = response.interact_pointer_pos() {
                self.select(world(q));
            }
        }
        if editable && response.drag_started_by(PointerButton::Primary) {
            if let Some(q) = ui.input(|i| i.pointer.press_origin()) {
                if self.tool == Tool::Select {
                    self.select(world(q))
                }
                self.begin = Some(rounded(world(q)));
            }
        }
        if editable
            && let Some(from) = self.begin
            && let Some(q) = response.interact_pointer_pos()
        {
            let to = rounded(world(q));
            if self.tool == Tool::Select {
                if let Some(i) = self.selected {
                    ghost = Some((
                        Some(i),
                        translated(self.state.sketch.entities[i].clone(), to - from),
                    ))
                }
            } else {
                ghost = Some((None, entity(self.tool, self.layer, from, to)))
            }
            if response.drag_stopped_by(PointerButton::Primary) {
                if from != to
                    && let Some((i, e)) = ghost.take()
                {
                    self.update_entity(i, e)
                }
                self.begin = None;
            }
        }
        if !ui.input(|i| i.pointer.primary_down()) {
            self.begin = None;
        }
        if editable && !ui.ctx().wants_keyboard_input() {
            if ui.input(|i| i.key_pressed(Key::Escape)) {
                self.begin = None;
                self.tool = Tool::Select;
                self.selected = None
            }
            if ui.input(|i| i.key_pressed(Key::Delete)) {
                remove = true
            }
            if ui.input(|i| i.modifiers.command && i.key_pressed(Key::Z)) {
                self.back(ui.input(|i| i.modifiers.shift))
            }
        }
        if remove
            && let Some(i) = self.selected
            && let Err(e) = self.mutate(json!({"op":"remove","index":i}))
        {
            self.note = e
        }
        let paint = |e: &Entity, active: bool| {
            let color = if active {
                Color32::from_rgb(228, 90, 42)
            } else {
                COLORS[e.layer]
            };
            let stroke = Stroke::new(if active { 2.8_f32 } else { 1.7_f32 }, color);
            let a = screen(start(e));
            let b = screen(end(e));
            match e.kind {
                Kind::Rect => {
                    p.rect_stroke(Rect::from_two_pos(a, b), 0., stroke, StrokeKind::Middle);
                }
                Kind::Circle => {
                    p.circle_stroke(a, (e.a as f32) * k, stroke);
                }
                Kind::Line => {
                    p.line_segment([a, b], stroke);
                }
            }
            if active {
                for v in [a, b] {
                    p.circle_filled(v, 3.7, color);
                }
            }
        };
        for (i, e) in self.shown().sketch.entities.iter().enumerate() {
            if self.hidden & (1 << e.layer) == 0 {
                paint(e, self.selected == Some(i))
            }
        }
        if let Some((_, e)) = ghost {
            paint(&e, true)
        }
        if let Some(q) = response.hover_pos() {
            let v = rounded(world(q));
            p.text(
                r.left_bottom() + vec2(15., -14.),
                Align2::LEFT_BOTTOM,
                format!("X  {:.2}    Y  {:.2}   mm", v.x, v.y),
                FontId::monospace(12.),
                MUTE,
            );
        }
    }
}
impl Pad {
    fn parameters(&mut self, ui: &mut Ui) {
        let pending = self.pending.is_some();
        let mut copy = self.shown().clone();
        ui.horizontal(|ui| {
            ui.strong("拉伸参数");
            small(ui, "mm");
        });
        let mut changed = false;
        ui.add_enabled_ui(!pending, |ui| {
            ui.horizontal_wrapped(|ui| {
                for (s, n) in [
                    ("厚度", &mut copy.h),
                    ("圆角", &mut copy.r),
                    ("倒角", &mut copy.chamfer),
                ] {
                    changed |= ui
                        .add(
                            DragValue::new(n)
                                .prefix(format!("{s} "))
                                .speed(0.1)
                                .range(0.0..=1000.),
                        )
                        .changed();
                }
            });
            ui.horizontal_wrapped(|ui| {
                changed |= ui.checkbox(&mut copy.bore, "沉孔").changed();
                if copy.bore {
                    changed |= ui
                        .add(DragValue::new(&mut copy.diam).prefix("直径 ").speed(0.1))
                        .changed();
                    changed |= ui
                        .add(DragValue::new(&mut copy.depth).prefix("深 ").speed(0.1))
                        .changed();
                }
            });
            if copy.bore {
                ComboBox::from_id_salt("counter")
                    .selected_text(
                        copy.index
                            .map_or("全部同径圆孔".into(), |i| format!("圆孔 #{}", i + 1)),
                    )
                    .show_ui(ui, |ui| {
                        changed |= ui
                            .selectable_value(&mut copy.index, None, "全部同径圆孔")
                            .changed();
                        for (i, e) in copy.sketch.entities.iter().enumerate() {
                            if e.layer == 1 && matches!(e.kind, Kind::Circle) {
                                changed |= ui
                                    .selectable_value(
                                        &mut copy.index,
                                        Some(i),
                                        format!("圆孔 #{}    Ø {}", i + 1, e.a * 2.),
                                    )
                                    .changed();
                            }
                        }
                    });
            }
        });
        if changed {
            self.state = copy;
            self.dirty = true;
            self.redo.clear()
        }
        if !self.shown().expected.is_null() {
            small(ui, format!("校验目标  {} mm", self.shown().expected))
        }
        if self.hidden & 3 != 0 {
            small(ui, "拉伸包含隐藏的外框与开孔。")
        }
    }
    fn tools(&mut self, ui: &mut Ui) {
        ui.horizontal(|ui| {
            for (tool, icon, name) in [
                (Tool::Select, icon::CURSOR, "选择 / 移动"),
                (Tool::Line, icon::LINE_SEGMENT, "直线"),
                (Tool::Rect, icon::RECTANGLE, "矩形"),
                (Tool::Circle, icon::CIRCLE, "圆"),
            ] {
                if ui
                    .add(
                        Button::new(RichText::new(icon).size(19.).color(if self.tool == tool {
                            BLUE
                        } else {
                            INK
                        }))
                        .fill(if self.tool == tool { SOFT } else { BG }),
                    )
                    .on_hover_text(name)
                    .clicked()
                {
                    self.tool = tool;
                    self.selected = None;
                    self.begin = None;
                }
            }
            if ui
                .add_enabled(!self.undo.is_empty(), Button::new(icon::ARROW_U_UP_LEFT))
                .on_hover_text("撤销")
                .clicked()
            {
                self.back(false)
            }
            if ui
                .add_enabled(!self.redo.is_empty(), Button::new(icon::ARROW_U_UP_RIGHT))
                .on_hover_text("重做")
                .clicked()
            {
                self.back(true)
            }
        });
        ui.horizontal(|ui| {
            ui.checkbox(&mut self.snap, "吸附");
            ui.add(
                DragValue::new(&mut self.grid)
                    .speed(0.1)
                    .range(0.01..=100.)
                    .suffix(" mm"),
            );
            small(ui, format!("{} 个图元", self.shown().sketch.entities.len()));
        });
        ui.separator();
        for (i, name) in LAYERS.iter().enumerate() {
            let bit = 1u8 << i;
            ui.horizontal(|ui| {
                ui.label(RichText::new(icon::STACK).color(COLORS[i]).size(17.));
                if btn(ui, *name, self.layer == i) {
                    self.layer = i
                }
                let count = self
                    .shown()
                    .sketch
                    .entities
                    .iter()
                    .filter(|e| e.layer == i)
                    .count();
                small(ui, count.to_string());
                ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                    if btn(
                        ui,
                        if self.locked & bit == 0 {
                            icon::LOCK_OPEN
                        } else {
                            icon::LOCK
                        },
                        self.locked & bit != 0,
                    ) {
                        self.locked ^= bit;
                    }
                    if btn(
                        ui,
                        if self.hidden & bit == 0 {
                            icon::EYE
                        } else {
                            icon::EYE_SLASH
                        },
                        self.hidden & bit != 0,
                    ) {
                        self.hidden ^= bit;
                        self.selected = None
                    }
                });
            });
        }
        ui.separator();
        if let Some(i) = self.selected {
            let mut e = self.state.sketch.entities[i].clone();
            let mut changed = false;
            ui.horizontal(|ui| {
                ui.strong(format!("图元 #{}", i + 1));
                ComboBox::from_id_salt("layer")
                    .selected_text(LAYERS[e.layer])
                    .show_ui(ui, |ui| {
                        for (n, label) in LAYERS.iter().enumerate() {
                            changed |= ui.selectable_value(&mut e.layer, n, *label).changed();
                        }
                    });
                if ui.button(icon::TRASH).clicked()
                    && let Err(err) = self.mutate(json!({"op":"remove","index":i}))
                {
                    self.note = err
                }
            });
            if self.selected.is_some() {
                ui.horizontal_wrapped(|ui| {
                    for (k, v) in [
                        ("X", &mut e.x),
                        ("Y", &mut e.y),
                        (
                            match e.kind {
                                Kind::Circle => "半径",
                                Kind::Rect => "宽",
                                Kind::Line => "X2",
                            },
                            &mut e.a,
                        ),
                        (
                            match e.kind {
                                Kind::Circle => "",
                                Kind::Rect => "高",
                                Kind::Line => "Y2",
                            },
                            &mut e.b,
                        ),
                    ] {
                        if !k.is_empty() {
                            changed |= ui
                                .add(DragValue::new(v).prefix(format!("{k} ")).speed(0.1))
                                .changed()
                        }
                    }
                });
                if changed {
                    self.update_entity(Some(i), e)
                }
            }
        } else {
            small(
                ui,
                match self.tool {
                    Tool::Select => "点击边线选择，拖动移动图元",
                    Tool::Line => "从起点拖到终点",
                    Tool::Circle => "从圆心拖到圆周",
                    Tool::Rect => "拖动对角点绘制矩形",
                },
            );
        }
    }
}
impl Studio {
    fn pad_send(&mut self) {
        let text = self.pad.input.trim().to_string();
        if text.is_empty() || self.job.is_some() || self.pad.pending.is_some() {
            return;
        }
        if self.agent.enabled {
            let req = json!({"project":{},"text":text,"selection":self.pad.selected.map_or(-1,|i|i as i32),
          "config":{"url":self.agent.url,"key":self.agent.key,"model":self.agent.model},
          "answerTo":self.agent.card,"sketchChat":{"entities":self.pad.state.sketch.entities,"params":self.pad.state.params(),"blocked":self.pad.blocked()}});
            self.launch(req, false);
        } else if let Err(e) = self.pad.local(&text) {
            self.pad.note = e;
            return;
        }
        self.pad.input.clear();
    }
    pub fn pad_view(&mut self, ctx: &Context) {
        let idle = self.job.is_none();
        let editable = idle && self.pad.pending.is_none();
        TopBottomPanel::top("padheader").exact_height(60.).frame(Frame::new().fill(WHITE).inner_margin(Margin::symmetric(18,0))).show(ctx,|ui|{
       ui.horizontal_centered(|ui|{
          ui.image((self.logo.id(),vec2(37.,37.)));
          ui.label(RichText::new("Drawing").size(21.).strong());
          ui.add_space(16.);small(ui,"/  二维草图");
          ui.with_layout(Layout::right_to_left(Align::Center),|ui|{
            ui.add_enabled_ui(editable,|ui|{
                if primary(ui,format!("{}  拉伸建模",icon::CUBE)){
                    let mut spec=self.doc().project["model"]["spec"].clone();
                    if spec.is_null(){spec=json!({})}
                    if !self.pad.state.expected.is_null()&&spec["target"].as_array().is_none_or(|a|a.iter().all(Value::is_null)){spec["target"]=self.pad.state.expected.clone()}
                    self.launch(json!({"project":{"model":{"spec":spec},"template":self.doc().project["template"]},"extrusion":self.pad.state.source()}),false);
                }
                if btn(ui,format!("{}  保存草图",icon::FLOPPY_DISK),false){self.open(Pick::Sketch)}
                if btn(ui,format!("{}  打开",icon::FOLDER_OPEN),false){self.open(Pick::Open)}
                if btn(ui,format!("{}  新建",icon::PLUS),false){
                    self.pad.push(State::parse(&json!({"format":FORMAT,"entities":[]})).unwrap());
                    self.pad.layer=0;self.pad.hidden=0;self.pad.locked=0;self.pad.scale=0.;self.pad.tool=Tool::Rect;
                }
            });
          });
       });
    });
        SidePanel::left("agent")
            .default_width(346.)
            .width_range(315.0..=480.0)
            .frame(Frame::new().fill(WHITE).inner_margin(18))
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    ui.label(RichText::new(icon::SPARKLE).size(21.).color(BLUE));
                    ui.strong("草图助手");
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
                    if !idle {
                        ui.horizontal(|ui| {
                            ui.spinner();
                            ui.label(if self.job.as_ref().is_some_and(|j| j.stage() == "agent") {
                                "Agent 思考中"
                            } else {
                                "正在生成草案"
                            });
                            if ui.button("停止").clicked() {
                                self.job = None;
                                self.status = "已取消".into()
                            }
                        });
                    } else if self.pad.pending.is_some() {
                        ui.horizontal(|ui| {
                            if primary(ui, "采纳草图") {
                                let copy = self.pad.pending.take().unwrap();
                                self.pad.push(copy);
                                self.pad.note = "草图已采纳，可继续拉伸建模。".into()
                            }
                            if btn(ui, "放弃", false) {
                                self.pad.pending = None;
                                self.pad.note.clear();
                                self.pad.scale = 0.;
                            }
                        });
                    } else {
                        ui.horizontal(|ui| {
                            let entry = ui.add(
                                TextEdit::singleline(&mut self.pad.input)
                                    .desired_width(ui.available_width() - 66.)
                                    .hint_text("圆孔 20 10 6")
                                    .char_limit(2048),
                            );
                            if primary(ui, icon::PAPER_PLANE_RIGHT)
                                || (entry.lost_focus() && ui.input(|i| i.key_pressed(Key::Enter)))
                            {
                                self.pad_send()
                            }
                        });
                    }
                    ScrollArea::vertical()
                        .auto_shrink([false, false])
                        .show(ui, |ui| {
                            ui.set_width(ui.available_width());
                            ui.with_layout(Layout::top_down(Align::Min), |ui| {
                                ui.add_enabled_ui(editable, |ui| self.pad.tools(ui));
                                ui.separator();
                                ui.add_enabled_ui(idle, |ui| self.pad.parameters(ui));
                                if !self.pad.note.is_empty() {
                                    ui.colored_label(BLUE, &self.pad.note);
                                }
                                if !self.agent.card.is_null() {
                                    ui.label(self.agent.card["title"].as_str().unwrap_or_default());
                                    for s in self.agent.card["items"]
                                        .as_array()
                                        .into_iter()
                                        .flatten()
                                        .filter_map(Value::as_str)
                                    {
                                        if self.agent.card["ask"] == true {
                                            if btn(ui, s, true) {
                                                self.pad.input = s.into()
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
        CentralPanel::default()
            .frame(Frame::new().fill(BG))
            .show(ctx, |ui| {
                Frame::new()
                    .fill(WHITE)
                    .inner_margin(Margin::symmetric(14, 9))
                    .show(ui, |ui| {
                        ui.set_width(ui.available_width());
                        ui.horizontal(|ui| {
                            btn(ui, format!("{}  草图", icon::PENCIL_SIMPLE), true);
                            if btn(ui, format!("{}  三维模型", icon::CUBE), false) {
                                self.pad.active = false;
                                self.sheet = false
                            }
                            if btn(ui, format!("{}  工程图", icon::PENCIL_RULER), false) {
                                self.pad.active = false;
                                self.sheet = true
                            }
                            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                                if btn(ui, format!("{}  适配", icon::ARROWS_OUT), false) {
                                    self.pad.scale = 0.
                                }
                                if editable && btn(ui, "示例", false) {
                                    self.pad.push(sample());
                                    self.pad.scale = 0.;
                                    self.pad.locked = 0;
                                    self.pad.hidden = 0
                                }
                                if editable
                                    && self.doc().project["source"].is_object()
                                    && btn(ui, "读取模型草图", false)
                                {
                                    let v = self.doc().project["source"].clone();
                                    if let Err(e) = self.pad.load(&v) {
                                        self.pad.note = e
                                    }
                                }
                            });
                        });
                    });
                self.pad.canvas(ui, !editable);
            });
        if !ctx.input(|i| i.pointer.primary_down()) {
            self.pad.persist()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn pad() -> Pad {
        Pad {
            state: sample(),
            ..Default::default()
        }
    }
    #[test]
    fn locked_and_hidden_layers_reject_edits() {
        let mut p = pad();
        p.locked = 2;
        assert!(p.local("圆孔 20 10 6").is_err());
        p.hidden = 2;
        p.locked = 0;
        assert!(p.mutate(json!({"op":"remove","index":1})).is_err());
        assert!(p.pending.is_none());
        assert_eq!(p.state.sketch.entities.len(), 14);
    }
    #[test]
    fn proposal_and_undo_roundtrip() {
        let mut p = pad();
        p.local("开窗 10 18 12 6").unwrap();
        assert_eq!(p.shown().sketch.entities.len(), 15);
        assert_eq!(p.state.sketch.entities.len(), 14);
        let state = p.pending.take().unwrap();
        p.push(state);
        p.back(false);
        assert_eq!(p.state.sketch.entities.len(), 14);
        p.back(true);
        assert_eq!(p.state.sketch.entities.len(), 15);
        let dir = tempfile::TempDir::new().unwrap();
        let saved = p.export(dir.path()).unwrap();
        let file = engine::json_file(&saved.join("source.json"), 1 << 20).unwrap();
        assert_eq!(
            State::from_source(&file).unwrap().source(),
            p.state.source()
        );
    }
    #[test]
    fn target_and_bore_survive_reopen() {
        let mut p = pad();
        p.propose(&json!({"extrude":{"thickness":6,"radius":2,"chamfer":0.5,"counterbore":{"diameter":8,"depth":2,"index":1}},"expectedSize":[120,70,6]})).unwrap();
        let source = p.shown().source();
        assert_eq!(State::from_source(&source).unwrap().source(), source);
        assert!(p.propose(&json!({"extrude":{"thickness":-6}})).is_err());
        assert_eq!(p.shown().source(), source);
    }
    #[test]
    fn reverse_drag_normalizes_rectangle_and_translation_moves_line_ends() {
        let r = entity(Tool::Rect, 0, vec2(8., 8.), vec2(4., 2.));
        assert_eq!([r.x, r.y, r.a, r.b], [4., 2., 4., 6.]);
        let l = translated(
            entity(Tool::Line, 2, Vec2::ZERO, vec2(10., 10.)),
            vec2(-1., 2.),
        );
        assert_eq!([l.x, l.y, l.a, l.b], [-1., 2., 9., 12.]);
    }
}
