use crate::engine::{self, Result};
use drawing::{
    commands::Plan,
    sketch::{Entity, FORMAT, Kind, LIMIT, Sketch},
};
use glam::{Vec2, vec2};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
const LAYERS: [&str; 3] = ["外框", "开孔", "辅助"];

#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Tool {
    Select,
    Line,
    Rect,
    Circle,
}

#[derive(Clone)]
pub(crate) struct State {
    pub(crate) sketch: Sketch,
    pub(crate) h: f64,
    r: f64,
    chamfer: f64,
    bore: bool,
    diam: f64,
    depth: f64,
    index: Option<usize>,
    expected: Value,
}
impl State {
    pub(crate) fn blank() -> Self {
        Self::parse(&json!({"format":FORMAT,"entities":[]})).expect("valid empty sketch")
    }

    pub(crate) fn parse(v: &Value) -> Result<Self> {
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
    pub(crate) fn params(&self) -> Value {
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
    pub(crate) fn source(&self) -> Value {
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
pub(crate) fn start(e: &Entity) -> Vec2 {
    point(e.x, e.y)
}
pub(crate) fn end(e: &Entity) -> Vec2 {
    match e.kind {
        Kind::Line => point(e.a, e.b),
        Kind::Rect => start(e) + point(e.a, e.b),
        Kind::Circle => start(e) + vec2(e.a as f32, 0.),
    }
}
pub(crate) fn bounds(e: &Entity) -> [Vec2; 2] {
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
            d.max(Vec2::ZERO).length() + d.max_element().min(0.).abs()
        }
        Kind::Line => {
            let t = ((pos - a).dot(b - a) / (b - a).length_squared().max(1e-12)).clamp(0., 1.);
            (pos - a - (b - a) * t).length()
        }
    }
}
pub(crate) fn entity(tool: Tool, layer: usize, from: Vec2, to: Vec2) -> Entity {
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
pub(crate) fn translated(mut e: Entity, d: Vec2) -> Entity {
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

pub(crate) fn dimension_fields(e: &Entity) -> Vec<(&'static str, f64)> {
    match e.kind {
        Kind::Circle => vec![("圆心 X", e.x), ("圆心 Y", e.y), ("直径", e.a * 2.)],
        Kind::Rect => vec![
            ("左下角 X", e.x),
            ("左下角 Y", e.y),
            ("宽度", e.a),
            ("高度", e.b),
        ],
        Kind::Line => vec![
            ("起点 X", e.x),
            ("起点 Y", e.y),
            ("终点 X", e.a),
            ("终点 Y", e.b),
        ],
    }
}

fn with_dimensions(e: &Entity, input: &[&str]) -> Result<Entity> {
    let fields = dimension_fields(e);
    if input.len() != fields.len() {
        return Err("尺寸字段不完整。".into());
    }
    let mut v = [0.; 4];
    for (i, (text, (label, _))) in input.iter().zip(fields).enumerate() {
        v[i] = text
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|n| n.is_finite())
            .ok_or_else(|| format!("{}请输入有效数字（单位 mm）。", label))?;
    }
    let mut next = e.clone();
    next.x = v[0];
    next.y = v[1];
    if matches!(next.kind, Kind::Circle) {
        next.a = v[2] / 2.;
        next.b = 0.;
    } else {
        next.a = v[2];
        next.b = v[3];
    }
    next.validate()?;
    Ok(next)
}

pub struct Pad {
    pub(crate) state: State,
    pub(crate) undo: Vec<State>,
    pub(crate) redo: Vec<State>,
    pub(crate) pending: Option<State>,
    pub(crate) tool: Tool,
    pub(crate) layer: usize,
    pub(crate) hidden: u8,
    pub(crate) locked: u8,
    pub(crate) selected: Option<usize>,
    pub(crate) begin: Option<Vec2>,
    pub(crate) grid: f32,
    pub(crate) snap: bool,
    pub(crate) scale: f32,
    pub(crate) center: Vec2,
    pub active: bool,
    pub note: String,
    pub input: String,
    dirty: bool,
}
pub(crate) fn sample() -> State {
    State::parse(&serde_json::from_str(include_str!("../../examples/panel.drawing")).unwrap())
        .unwrap()
}
impl Default for Pad {
    fn default() -> Self {
        let state = engine::json_file(&engine::home().join("last-sketch.json"), 2 << 20)
            .and_then(|v| State::from_source(&v))
            .unwrap_or_else(|_| State::blank());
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
    pub(crate) fn shown(&self) -> &State {
        self.pending.as_ref().unwrap_or(&self.state)
    }
    pub(crate) fn blocked(&self) -> u8 {
        self.hidden | self.locked
    }
    pub(crate) fn push(&mut self, state: State) {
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
    pub(crate) fn back(&mut self, redo: bool) {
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
    pub(crate) fn mutate(&mut self, cmd: Value) -> Result<()> {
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

    pub(crate) fn edit_dimensions(
        &mut self,
        index: usize,
        original: &Entity,
        input: &[&str],
    ) -> Result<bool> {
        if self.pending.is_some() || self.selected != Some(index) {
            return Err("图元选择已变化，请关闭后重新选择。".into());
        }
        let item = self
            .state
            .sketch
            .entities
            .get(index)
            .ok_or("图元已不存在。")?;
        if serde_json::to_value(item).ok() != serde_json::to_value(original).ok() {
            return Err("图元已变化，请重新打开尺寸编辑。".into());
        }
        if self.blocked() & (1 << item.layer) != 0 {
            return Err("先显示并解锁图元所在的图层。".into());
        }
        let next = with_dimensions(item, input)?;
        if next.x == item.x && next.y == item.y && next.a == item.a && next.b == item.b {
            return Ok(false);
        }
        self.mutate(json!({"op":"replace","index":index,"entity":next}))?;
        self.selected = Some(index);
        self.note = "草图已更新。点击「拉伸建模」重建三维模型。".into();
        Ok(true)
    }
    pub(crate) fn update_entity(&mut self, id: Option<usize>, e: Entity) {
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
            std::fs::create_dir_all(engine::home())?;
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
    pub(crate) fn local(&mut self, text: &str) -> Result<()> {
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
    pub(crate) fn select(&mut self, pos: Vec2, scale: f32) {
        self.selected = self
            .state
            .sketch
            .entities
            .iter()
            .enumerate()
            .filter(|(_, e)| self.hidden & (1 << e.layer) == 0)
            .map(|(i, e)| (i, near(e, pos) * scale))
            .filter(|(_, d)| *d < 9.)
            .min_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(i, _)| i);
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
    fn exact_rectangle_and_line_values_keep_layer_and_kind() {
        let line = entity(Tool::Line, 2, vec2(0., 0.), vec2(5., 8.));
        let changed = with_dimensions(&line, &["-2.5", "4.125", "7.21", "-3"]).unwrap();
        assert!(matches!(changed.kind, Kind::Line));
        assert_eq!(
            (changed.x, changed.y, changed.a, changed.b, changed.layer),
            (-2.5, 4.125, 7.21, -3., 2)
        );
        assert!(with_dimensions(&line, &["1", "1", "1", "1"]).is_err());
        let rect = entity(Tool::Rect, 0, vec2(0., 0.), vec2(8., 9.));
        let changed = with_dimensions(&rect, &["-12.1", "2", "5.75", "21.125"]).unwrap();
        assert!(matches!(changed.kind, Kind::Rect));
        assert_eq!(
            (changed.x, changed.y, changed.a, changed.b, changed.layer),
            (-12.1, 2., 5.75, 21.125, 0)
        );
        assert!(with_dimensions(&rect, &["1", "1", "-3", "1"]).is_err());
    }
    #[test]
    fn rejects_a_stale_editor_without_touching_the_edited_entity() {
        let mut p = pad();
        let before = p.state.sketch.entities[0].clone();
        let mut changed = before.clone();
        changed.x += 2.;
        p.update_entity(Some(0), changed);
        let undo = p.undo.len();
        assert!(
            p.edit_dimensions(0, &before, &["1", "1", "25", "25"])
                .is_err()
        );
        assert_eq!(p.undo.len(), undo);
        assert_eq!(p.state.sketch.entities[0].x, before.x + 2.);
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
