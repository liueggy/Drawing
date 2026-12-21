// The preview, DXF and PDF use the same millimetre primitives.
use crate::engine::{self, Result};
use pdf_writer::{Content, Filter, Finish, Name, Pdf, Rect, Ref, Str};
use serde_json::Value;
use std::{
    io::Write,
    path::{Path, PathBuf},
    sync::OnceLock,
};
use ttf_parser::{Face, OutlineBuilder};

pub fn font() -> Option<(&'static [u8], u32)> {
    static FONT: OnceLock<Option<(Vec<u8>, u32)>> = OnceLock::new();
    FONT.get_or_init(|| {
        let win =
            std::env::var("WINDIR").unwrap_or_else(|_| "C:/Windows".into()) + "/Fonts/msyh.ttc";
        [
            (engine::root().join("DrawingSansSC.otf"), 0),
            (PathBuf::from(win), 0),
            (
                "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc".into(),
                2,
            ),
            ("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc".into(), 0),
        ]
        .into_iter()
        .find_map(|(file, index)| std::fs::read(file).ok().map(|data| (data, index)))
    })
    .as_ref()
    .map(|(data, index)| (data.as_slice(), *index))
}
struct Outline<'a>(&'a mut Content, f32, f32);
impl OutlineBuilder for Outline<'_> {
    fn move_to(&mut self, x: f32, y: f32) {
        self.0.move_to(x, y);
        self.1 = x;
        self.2 = y
    }
    fn line_to(&mut self, x: f32, y: f32) {
        self.0.line_to(x, y);
        self.1 = x;
        self.2 = y
    }
    fn quad_to(&mut self, u: f32, v: f32, x: f32, y: f32) {
        self.curve_to(
            (self.1 + 2. * u) / 3.,
            (self.2 + 2. * v) / 3.,
            (x + 2. * u) / 3.,
            (y + 2. * v) / 3.,
            x,
            y,
        )
    }
    fn curve_to(&mut self, a: f32, b: f32, c: f32, d: f32, x: f32, y: f32) {
        self.0.cubic_to(a, b, c, d, x, y);
        self.1 = x;
        self.2 = y
    }
    fn close(&mut self) {
        self.0.close_path();
    }
}
fn label(c: &mut Content, font: Option<&Face<'_>>, s: &str, mut x: f32, y: f32, h: f32) {
    if s.is_ascii() {
        c.begin_text()
            .set_font(Name(b"F"), h)
            .set_text_matrix([1., 0., 0., 1., x, y])
            .show(Str(s.as_bytes()))
            .end_text();
        return;
    }
    for ch in s.chars() {
        if ch.is_ascii() {
            label(c, font, &ch.to_string(), x, y, h);
            x += 0.6 * h;
            continue;
        }
        let Some((face, id)) = font.and_then(|f| f.glyph_index(ch).map(|id| (f, id))) else {
            label(c, None, "?", x, y, h);
            x += h;
            continue;
        };
        let k = h / face.units_per_em() as f32;
        c.save_state().transform([k, 0., 0., k, x, y]);
        face.outline_glyph(id, &mut Outline(c, 0., 0.));
        c.fill_nonzero().restore_state();
        x += k * face.glyph_hor_advance(id).unwrap_or(face.units_per_em()) as f32;
    }
}
fn n(v: &Value) -> f32 {
    v.as_f64().unwrap_or(0.) as f32
}
pub fn render(data: &Value) -> Result<Vec<u8>> {
    let rows = data["preview"].as_array().ok_or("缺少工程图")?;
    let vb = &data["viewBox"];
    let (w, h) = (n(&vb[2]), n(&vb[3]));
    if !(1.0..=5000.).contains(&w) || !(1.0..=5000.).contains(&h) {
        return Err("图纸超出 PDF 页面范围".into());
    }
    let mut pdf = Pdf::new();
    let unit = 72. / 25.4;
    pdf.catalog(Ref::new(1)).pages(Ref::new(2));
    pdf.pages(Ref::new(2)).kids([Ref::new(3)]).count(1);
    let mut page = pdf.page(Ref::new(3));
    page.parent(Ref::new(2))
        .media_box(Rect::new(0., 0., w * unit, h * unit))
        .contents(Ref::new(4));
    page.resources().fonts().pair(Name(b"F"), Ref::new(5));
    page.finish();
    pdf.type1_font(Ref::new(5)).base_font(Name(b"Helvetica"));
    let font = font().and_then(|(bytes, i)| Face::parse(bytes, i).ok());
    let mut c = Content::new();
    c.transform([unit, 0., 0., unit, -unit * n(&vb[0]), -unit * n(&vb[1])]);
    let mut prev = "";
    for row in rows {
        let layer = row[0].as_str().unwrap_or("");
        if layer != prev {
            let (r, g, b, line) = match layer {
                "VISIBLE" => (0.08, 0.11, 0.18, 0.35),
                "HIDDEN" => (0.49, 0.54, 0.64, 0.17),
                "DIM" | "CENTER" => (0.19, 0.30, 0.56, 0.18),
                "FRAME" => (0.09, 0.13, 0.2, 0.27),
                _ => (0.2, 0.25, 0.34, 0.2),
            };
            c.set_stroke_rgb(r, g, b)
                .set_fill_rgb(r, g, b)
                .set_line_width(line);
            if layer == "HIDDEN" {
                c.set_dash_pattern([2., 1.], 0.);
            } else {
                c.set_dash_pattern([], 0.);
            }
            prev = layer;
        }
        let (x, y, a, b) = (n(&row[2]), n(&row[3]), n(&row[4]), n(&row[5]));
        match row[1].as_str() {
            Some("L") => {
                c.move_to(x, y).line_to(a, b).stroke();
            }
            Some("T") => label(
                &mut c,
                font.as_ref(),
                row[5].as_str().unwrap_or(""),
                x,
                y,
                a,
            ),
            Some("A" | "C") => {
                let circle = row[1] == "C";
                let mut t = if circle { 0. } else { b.to_radians() };
                let sweep = if circle {
                    std::f32::consts::TAU
                } else {
                    (n(&row[6]) - b).rem_euclid(360.).to_radians()
                };
                let count = (sweep / std::f32::consts::FRAC_PI_4).ceil().max(1.) as i32;
                let step = sweep / count as f32;
                let k = 4. / 3. * (step / 4.).tan();
                c.move_to(x + a * t.cos(), y + a * t.sin());
                for _ in 0..count {
                    let (u, v) = t.sin_cos();
                    t += step;
                    let (s, d) = t.sin_cos();
                    c.cubic_to(
                        x + a * (v - k * u),
                        y + a * (u + k * v),
                        x + a * (d + k * s),
                        y + a * (s - k * d),
                        x + a * d,
                        y + a * s,
                    );
                }
                c.stroke();
            }
            _ => return Err("未知图纸元素".into()),
        }
    }
    let mut stream = flate2::write::ZlibEncoder::new(Vec::new(), flate2::Compression::fast());
    stream.write_all(&c.finish()).map_err(|_| "PDF 压缩失败")?;
    pdf.stream(Ref::new(4), &stream.finish().map_err(|_| "PDF 压缩失败")?)
        .filter(Filter::FlateDecode);
    Ok(pdf.finish())
}
pub fn save(parent: &Path, data: &Value) -> Result<PathBuf> {
    let mut tmp = tempfile::Builder::new()
        .prefix("Drawing-")
        .suffix(".partial")
        .tempfile_in(parent)
        .map_err(|_| "无法写入所选目录")?;
    tmp.write_all(&render(data)?).map_err(|_| "无法写入 PDF")?;
    let path = tmp.path().with_extension("pdf");
    tmp.persist_noclobber(&path).map_err(|_| "无法保存 PDF")?;
    Ok(path)
}
pub fn open(path: &Path) -> Result<()> {
    let app = if cfg!(windows) {
        "explorer.exe"
    } else {
        "xdg-open"
    };
    let mut child = std::process::Command::new(app)
        .arg(path)
        .spawn()
        .map_err(|_| "请用 PDF 阅读器打开文件并打印")?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sheet_is_a4_vector_and_pdf_save_is_unique() {
        let view = engine::json_file(&engine::root().join("sample/view.json"), 16 << 20).unwrap();
        assert_eq!(n(&view["viewBox"][2]), 297.);
        assert_eq!(n(&view["viewBox"][3]), 210.);
        let dir = tempfile::TempDir::new().unwrap();
        let a = save(dir.path(), &view).unwrap();
        let b = save(dir.path(), &view).unwrap();
        assert_ne!(a, b);
        let bytes = std::fs::read(a).unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(!bytes.windows(6).any(|s| s == b"/Image"));
        assert!(render(&Value::Null).is_err());
    }
}
