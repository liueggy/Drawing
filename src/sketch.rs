//! A compact, millimetre-based drafting format shared with the offline editor.
use serde::{Deserialize, Serialize};
use std::fmt::Write;

pub const FORMAT: &str = "drawing.sketch/1";
pub const LIMIT: usize = 1000;
const LAYERS: [&str; 3] = ["OUTLINE", "CUT", "GUIDE"];

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Sketch {
    pub format: String,
    pub entities: Vec<Entity>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Line,
    Rect,
    Circle,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Entity {
    pub kind: Kind,
    pub layer: usize,
    pub x: f64,
    pub y: f64,
    // End point for lines, width/height for rectangles, radius/zero for circles.
    pub a: f64,
    pub b: f64,
}
impl Entity {
    pub fn validate(&self) -> Result<(), String> {
        let Self { x, y, a, b, .. } = *self;
        if self.layer >= LAYERS.len() || ![x, y, a, b].iter().all(|v| v.abs() <= 100000.) {
            return Err("图层或坐标超出范围".into());
        }
        if match self.kind {
            Kind::Line => x == a && y == b,
            Kind::Rect => a <= 0. || b <= 0.,
            Kind::Circle => a <= 0. || b != 0.,
        } {
            return Err("长度、宽高或半径无效".into());
        }
        Ok(())
    }
    fn write(&self, s: &mut String) -> Result<(), String> {
        self.validate()?;
        let Self {
            x, y, a, b, layer, ..
        } = *self;
        let layer = LAYERS[layer];
        match self.kind {
            Kind::Line => write!(
                s,
                "0\nLINE\n8\n{layer}\n10\n{x}\n20\n{y}\n11\n{a}\n21\n{b}\n"
            ),
            Kind::Circle => write!(s, "0\nCIRCLE\n8\n{layer}\n10\n{x}\n20\n{y}\n40\n{a}\n"),
            Kind::Rect => {
                writeln!(
                    s,
                    "0\nLWPOLYLINE\n100\nAcDbEntity\n8\n{layer}\n100\nAcDbPolyline\n90\n4\n70\n1"
                )
                .unwrap();
                for (u, v) in [(x, y), (x + a, y), (x + a, y + b), (x, y + b)] {
                    writeln!(s, "10\n{u}\n20\n{v}").unwrap();
                }
                Ok(())
            }
        }
        .unwrap();
        Ok(())
    }
}
impl Sketch {
    pub fn dxf(&self) -> Result<Vec<u8>, String> {
        if self.format != FORMAT || self.entities.is_empty() || self.entities.len() > LIMIT {
            return Err("需要 1–1000 个有效图元".into());
        }
        let mut s = String::from(
            "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1015\n9\n$INSUNITS\n70\n4\n0\nENDSEC\n0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n5\n2\n100\nAcDbSymbolTable\n70\n3\n",
        );
        for (name, color) in LAYERS.iter().zip([7, 4, 8]) {
            writeln!(s, "0\nLAYER\n2\n{name}\n70\n0\n62\n{color}\n6\nCONTINUOUS").unwrap();
        }
        s.push_str("0\nENDTAB\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n");
        for e in &self.entities {
            e.write(&mut s)?;
        }
        s.push_str("0\nENDSEC\n0\nEOF\n");
        Ok(s.replace('\n', "\r\n").into_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn invalid_input() {
        for (kind, a, b) in [
            (Kind::Rect, -1., 1.),
            (Kind::Circle, 0., 0.),
            (Kind::Line, 0., 0.),
            (Kind::Circle, f64::NAN, 0.),
        ] {
            assert!(
                Entity {
                    kind,
                    layer: 0,
                    x: 0.,
                    y: 0.,
                    a,
                    b
                }
                .validate()
                .is_err()
            );
        }
    }
    #[test]
    fn sample_dxf() {
        let mut sketch: Sketch =
            serde_json::from_str(include_str!("../examples/panel.drawing")).unwrap();
        let result = String::from_utf8(sketch.dxf().unwrap()).unwrap();
        assert_eq!(result.matches("\r\nCIRCLE\r\n").count(), 6);
        assert!(result.contains("LWPOLYLINE") && result.contains("GUIDE"));
        sketch.entities[0].layer = 3;
        assert!(sketch.dxf().is_err());
    }
}
