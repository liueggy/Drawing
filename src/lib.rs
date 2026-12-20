//! Mounting stack geometry. Millimetres, origin at the centre of the lower face.
pub mod commands;
pub mod sketch;
use serde::{Deserialize, Serialize};
use std::{f64::consts::FRAC_PI_2, fmt::Write};

#[derive(Debug, Deserialize, Serialize, Clone, Copy)]
#[serde(deny_unknown_fields)]
pub struct Model {
    pub width: f64,
    pub depth: f64,
    pub radius: f64,
    pub inset: f64,
    pub hole: f64,
    pub cover: f64,
    pub base: f64,
    pub gap: f64,
}
impl Default for Model {
    fn default() -> Self {
        Self {
            width: 100.,
            depth: 64.,
            radius: 5.,
            inset: 7.,
            hole: 3.2,
            cover: 2.,
            base: 3.,
            gap: 12.,
        }
    }
}
type Point = [f64; 2];
#[derive(Clone, Copy)]
struct Profile {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    r: f64,
}
impl Profile {
    fn circle(x: f64, y: f64, d: f64) -> Self {
        Self {
            x,
            y,
            w: d,
            h: d,
            r: d / 2.,
        }
    }
    // Quarter arcs start at the rightmost point, moving counterclockwise.
    fn center(self, i: usize) -> Point {
        [
            self.x
                + if i == 0 || i == 3 {
                    self.w / 2. - self.r
                } else {
                    self.r - self.w / 2.
                },
            self.y
                + if i < 2 {
                    self.h / 2. - self.r
                } else {
                    self.r - self.h / 2.
                },
        ]
    }
    fn ring(self) -> Vec<Point> {
        let mut ring = vec![];
        for i in 0..4 {
            let [x, y] = self.center(i);
            let straight = if i % 2 == 0 { self.w } else { self.h } > 2. * self.r;
            for j in 0..(12 + usize::from(straight)) {
                let a = (i as f64 + j as f64 / 12.) * FRAC_PI_2;
                ring.push([x + self.r * a.cos(), y + self.r * a.sin()]);
            }
        }
        ring
    }
    fn dxf(self, s: &mut String, layer: &str) {
        let r = self.r;
        if self.w == 2. * r && self.h == 2. * r {
            writeln!(
                s,
                "0\nCIRCLE\n8\n{layer}\n10\n{}\n20\n{}\n40\n{r}",
                self.x, self.y
            )
            .unwrap();
            return;
        }
        let offsets = [[r, 0.], [0., r], [-r, 0.], [0., -r]];
        for i in 0..4 {
            let [x, y] = self.center(i);
            let next = (i + 1) % 4;
            let [a, b] = self.center(next);
            let [u, v] = offsets[next];
            writeln!(
                s,
                "0\nARC\n8\n{layer}\n10\n{x}\n20\n{y}\n40\n{r}\n50\n{}\n51\n{}",
                i * 90,
                (i + 1) * 90
            )
            .unwrap();
            if (x, y) != (a, b) {
                writeln!(
                    s,
                    "0\nLINE\n8\n{layer}\n10\n{}\n20\n{}\n11\n{}\n21\n{}",
                    x + u,
                    y + v,
                    a + u,
                    b + v
                )
                .unwrap();
            }
        }
    }
}

#[derive(Serialize)]
pub struct Part {
    pub rings: Vec<Vec<Point>>,
    pub thickness: f64,
    pub area: f64,
}
impl Model {
    pub fn validate(&self) -> Result<(), String> {
        for (name, x, lo, hi) in [
            ("宽度", self.width, 80., 160.),
            ("深度", self.depth, 54., 100.),
            ("圆角", self.radius, 1., 10.),
            ("孔边距", self.inset, 6., 10.),
            ("孔径", self.hole, 2., 5.),
            ("上盖厚度", self.cover, 1., 6.),
            ("底板厚度", self.base, 1., 8.),
            ("层间距", self.gap, 8., 24.),
        ] {
            if !(lo..=hi).contains(&x) {
                return Err(format!("{name}应为 {lo}–{hi} mm"));
            }
        }
        Ok(())
    }
    fn profiles(&self, id: usize) -> Result<(f64, Vec<Profile>), String> {
        self.validate()?;
        let t = match id {
            0 => self.cover,
            1 => 1.6,
            2 => self.base,
            _ => return Err("板件不存在".into()),
        };
        let mut p = vec![Profile {
            x: 0.,
            y: 0.,
            w: self.width,
            h: self.depth,
            r: self.radius,
        }];
        for a in [-1., 1.] {
            for b in [-1., 1.] {
                p.push(Profile::circle(
                    a * (self.width / 2. - self.inset),
                    b * (self.depth / 2. - self.inset),
                    self.hole,
                ));
            }
        }
        if id == 0 {
            for i in -4..=4 {
                p.push(Profile {
                    x: self.width * 0.2 + i as f64 * 3.4,
                    y: 0.,
                    w: 1.65,
                    h: self.depth * 0.38,
                    r: 0.825,
                });
            }
            p.push(Profile::circle(-self.width * 0.30, -self.depth * 0.19, 3.));
        }
        Ok((t, p))
    }
    pub fn part(&self, id: usize) -> Result<Part, String> {
        let (thickness, profiles) = self.profiles(id)?;
        let mut area = 0.;
        for (i, p) in profiles.iter().enumerate() {
            area += if i == 0 { 1. } else { -1. }
                * (p.w * p.h - (4. - std::f64::consts::PI) * p.r * p.r);
        }
        Ok(Part {
            rings: profiles.into_iter().map(Profile::ring).collect(),
            thickness,
            area,
        })
    }
    pub fn dxf(&self, id: usize) -> Result<Vec<u8>, String> {
        let mut s = String::from(
            "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n",
        );
        for (i, p) in self.profiles(id)?.1.into_iter().enumerate() {
            p.dxf(&mut s, if i == 0 { "OUTLINE" } else { "CUT" });
        }
        s.push_str("0\nENDSEC\n0\nEOF\n");
        Ok(s.replace('\n', "\r\n").into_bytes())
    }
    pub fn stl(&self, id: usize) -> Result<Vec<u8>, String> {
        let part = self.part(id)?;
        let mut holes = Vec::new();
        let mut flat = Vec::new();
        let mut out = vec![0u8; 84];
        for (i, ring) in part.rings.iter().enumerate() {
            if i > 0 {
                holes.push(flat.len() / 2)
            }
            for [x, y] in ring {
                flat.extend([*x, *y]);
            }
        }
        let h = part.thickness;
        let point = |i: usize, z: f64| [flat[i * 2], flat[i * 2 + 1], z];
        let mut tri = |a: [f64; 3], b: [f64; 3], c: [f64; 3]| {
            let [x, y, z] = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
            let [u, v, w] = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
            let n = [y * w - z * v, z * u - x * w, x * v - y * u];
            let len = n.iter().map(|v| v * v).sum::<f64>().sqrt();
            for f in n.map(|v| v / len).into_iter().chain(a).chain(b).chain(c) {
                out.extend((f as f32).to_le_bytes());
            }
            out.extend([0, 0]);
        };
        for f in earcutr::earcut(&flat, &holes, 2)
            .map_err(|_| "三角化失败")?
            .as_chunks::<3>()
            .0
        {
            tri(point(f[0], h), point(f[1], h), point(f[2], h));
            tri(point(f[0], 0.), point(f[2], 0.), point(f[1], 0.));
        }
        let mut start = 0;
        for (i, ring) in part.rings.iter().enumerate() {
            for j in 0..ring.len() {
                let (mut a, mut b) = (start + j, start + (j + 1) % ring.len());
                if i != 0 {
                    std::mem::swap(&mut a, &mut b)
                }
                tri(point(a, 0.), point(b, 0.), point(b, h));
                tri(point(a, 0.), point(b, h), point(a, h));
            }
            start += ring.len();
        }
        let count = ((out.len() - 84) / 50) as u32;
        out[80..84].copy_from_slice(&count.to_le_bytes());
        Ok(out)
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use super::*;
    use std::cell::RefCell;
    thread_local! {static BUFFER:RefCell<Vec<u8>>=const{ RefCell::new(Vec::new()) };}
    use crate::sketch::{Entity, FORMAT, Kind, LIMIT, Sketch};
    thread_local! {static ENTITIES: RefCell<Vec<Entity>>=const{RefCell::new(Vec::new())};}
    thread_local! {static INPUT: RefCell<Vec<u8>>=const{RefCell::new(Vec::new())};}
    #[unsafe(no_mangle)]
    pub extern "C" fn plan_input(len: usize) -> usize {
        INPUT.with_borrow_mut(|buf| {
            buf.clear();
            if len > commands::MAX_BYTES || len == 0 {
                return 0;
            }
            buf.resize(len, 0);
            buf.as_mut_ptr() as usize
        })
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn plan_run(blocked: u8) -> i32 {
        let sketch = Sketch {
            format: FORMAT.into(),
            entities: ENTITIES.take(),
        };
        store(
            INPUT
                .with_borrow(|buf| commands::Plan::parse(buf))
                .and_then(|p| p.run(sketch, blocked))
                .and_then(|(_, changes)| serde_json::to_vec(&changes).map_err(|e| e.to_string())),
        )
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn sketch_start() {
        ENTITIES.with_borrow_mut(Vec::clear);
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn sketch_add(
        code: usize,
        layer: usize,
        x: f64,
        y: f64,
        a: f64,
        b: f64,
    ) -> bool {
        let kind = match code {
            0 => Kind::Line,
            1 => Kind::Rect,
            2 => Kind::Circle,
            _ => return false,
        };
        let e = Entity {
            kind,
            layer,
            x,
            y,
            a,
            b,
        };
        ENTITIES.with_borrow_mut(|list| {
            if list.len() >= LIMIT || e.validate().is_err() {
                return false;
            }
            list.push(e);
            true
        })
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn sketch_finish() -> i32 {
        let entities = ENTITIES.take();
        store(
            Sketch {
                format: FORMAT.into(),
                entities,
            }
            .dxf(),
        )
    }
    // Single-threaded instance. JS copies the returned slice before the next call.
    #[unsafe(no_mangle)]
    pub extern "C" fn length() -> usize {
        BUFFER.with_borrow(|v| v.len())
    }
    #[unsafe(no_mangle)]
    pub extern "C" fn compute(
        mode: usize,
        id: usize,
        width: f64,
        depth: f64,
        radius: f64,
        inset: f64,
        hole: f64,
        cover: f64,
        base: f64,
        gap: f64,
    ) -> i32 {
        let m = Model {
            width,
            depth,
            radius,
            inset,
            hole,
            cover,
            base,
            gap,
        };
        let result = match mode {
            1 => m.dxf(id),
            2 => m.stl(id),
            _ => m.part(id).map(|p| serde_json::to_vec(&p).unwrap()),
        };
        store(result)
    }
    fn store(result: Result<Vec<u8>, String>) -> i32 {
        BUFFER.with_borrow_mut(|b| {
            let ok = result.is_ok();
            *b = result.unwrap_or_else(String::into_bytes);
            let ptr = b.as_ptr() as i32;
            if ok { ptr } else { -ptr }
        })
    }
}
