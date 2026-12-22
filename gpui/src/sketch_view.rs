use crate::sketch_model::{self, Pad, Tool};
use drawing::sketch::{Entity, Kind};
use glam::{Vec2, vec2};
use gpui_kit::{
    App, Bounds, PathBuilder, Pixels, Point, Styled as _, Window, canvas, point, px, rgb,
};

#[derive(Clone, Copy)]
pub struct Paper {
    center: Point<Pixels>,
    origin: Vec2,
    pub(crate) scale: f32,
}
impl Paper {
    pub fn new(bounds: Bounds<Pixels>, entities: &[Entity], zoom: f32, center: Vec2) -> Self {
        let (mut lo, mut hi) = (Vec2::ZERO, Vec2::ONE);
        for e in entities {
            for p in sketch_model::bounds(e) {
                lo = lo.min(p);
                hi = hi.max(p);
            }
        }
        let (w, h) = (f32::from(bounds.size.width), f32::from(bounds.size.height));
        let (scale, origin) = if zoom > 0. {
            (zoom, center)
        } else {
            (
                ((w - 60.).max(20.) / (hi.x - lo.x).max(25.))
                    .min((h - 60.).max(20.) / (hi.y - lo.y).max(25.))
                    .clamp(0.1, 24.),
                (lo + hi) * 0.5,
            )
        };
        Self {
            center: bounds.center(),
            origin,
            scale,
        }
    }
    fn pixel(self, p: Vec2) -> Point<Pixels> {
        self.center
            + point(
                px((p.x - self.origin.x) * self.scale),
                px((self.origin.y - p.y) * self.scale),
            )
    }
    pub fn world(self, p: Point<Pixels>, grid: f32) -> Vec2 {
        let v = self.origin
            + vec2(
                f32::from(p.x - self.center.x),
                f32::from(self.center.y - p.y),
            ) / self.scale;
        if grid > 0. {
            (v / grid).round() * grid
        } else {
            v
        }
    }
    pub fn zoom(self, p: Point<Pixels>, delta: f32, pad: &mut Pad) {
        let anchor = self.world(p, 0.);
        pad.scale = (self.scale * (delta * 0.003).exp()).clamp(0.06, 90.);
        pad.center = anchor + (self.origin - anchor) * self.scale / pad.scale;
    }
    pub fn pan(self, old: Point<Pixels>, new: Point<Pixels>, pad: &mut Pad) {
        pad.scale = self.scale;
        pad.center = self.origin + (self.world(old, 0.) - self.world(new, 0.));
    }
}
fn draw(
    window: &mut Window,
    paper: Paper,
    verts: impl IntoIterator<Item = Vec2>,
    color: u32,
    width: f32,
) {
    let mut p = PathBuilder::stroke(px(width));
    for (i, v) in verts.into_iter().enumerate() {
        if i == 0 {
            p.move_to(paper.pixel(v));
        } else {
            p.line_to(paper.pixel(v));
        }
    }
    if let Ok(p) = p.build() {
        window.paint_path(p, rgb(color));
    }
}
pub fn surface(
    paper_cell: std::rc::Rc<std::cell::Cell<Option<Paper>>>,
    pad: &Pad,
    current: Option<Vec2>,
) -> impl gpui_kit::IntoElement {
    let entities = pad.shown().sketch.entities.clone();
    let selected = pad.selected;
    let layers = pad.hidden;
    let preview = pad
        .begin
        .zip(current)
        .filter(|_| pad.tool != Tool::Select)
        .map(|(a, b)| sketch_model::entity(pad.tool, pad.layer, a, b));
    let settings = (pad.scale, pad.center);
    canvas(
        move |bounds, _, _| {
            let paper = Paper::new(bounds, &entities, settings.0, settings.1);
            paper_cell.set(Some(paper));
            (paper, entities)
        },
        move |bounds, (paper, entities), window: &mut Window, _: &mut App| {
            let min = paper.world(bounds.origin, 0.);
            let max = paper.world(bounds.bottom_right(), 0.);
            let step = 10_f32.powf((26_f32 / paper.scale).log10().ceil());
            for i in (min.x / step).floor() as i32..=(max.x / step).ceil() as i32 {
                let x = i as f32 * step;
                draw(
                    window,
                    paper,
                    [vec2(x, min.y), vec2(x, max.y)],
                    if i == 0 { 0x9eafcd } else { 0xe2e9f5 },
                    1.,
                );
            }
            for i in (max.y / step).floor() as i32..=(min.y / step).ceil() as i32 {
                let y = i as f32 * step;
                draw(
                    window,
                    paper,
                    [vec2(min.x, y), vec2(max.x, y)],
                    if i == 0 { 0x9eafcd } else { 0xe2e9f5 },
                    1.,
                );
            }
            for (i, e) in entities.iter().enumerate() {
                if e.layer < 3 && layers & (1 << e.layer) != 0 {
                    continue;
                }
                let color = if selected == Some(i) {
                    0x3f75eb
                } else {
                    [0x1e2b42, 0x385bd5, 0xa46928][e.layer.min(2)]
                };
                paint_entity(
                    window,
                    paper,
                    e,
                    color,
                    if selected == Some(i) { 2.7 } else { 1.4 },
                );
            }
            if let Some(e) = preview {
                paint_entity(window, paper, &e, 0x7593ef, 1.5);
            }
        },
    )
    .absolute()
    .inset_0()
}
fn paint_entity(window: &mut Window, p: Paper, e: &Entity, color: u32, width: f32) {
    let a = sketch_model::start(e);
    let b = sketch_model::end(e);
    match e.kind {
        Kind::Line => draw(window, p, [a, b], color, width),
        Kind::Rect => draw(
            window,
            p,
            [a, vec2(a.x, b.y), b, vec2(b.x, a.y), a],
            color,
            width,
        ),
        Kind::Circle => draw(
            window,
            p,
            (0..=60).map(|i| {
                let (s, c) = (std::f32::consts::TAU * i as f32 / 60.).sin_cos();
                a + vec2(c, s) * e.a as f32
            }),
            color,
            width,
        ),
    }
}
