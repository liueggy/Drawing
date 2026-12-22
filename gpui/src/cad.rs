use crate::mesh_preview::{self, Angle};
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tempfile::TempDir;

pub(crate) const EXAMPLE: &str = "安装板 120×80×8，孔距 96×56，孔径 6.5，圆角 5";

#[derive(Clone, Copy)]
pub(crate) struct CadService;

#[derive(Clone)]
pub(crate) struct Model {
    work: Arc<TempDir>,
    pub(crate) mesh: Option<Arc<mesh_preview::Mesh>>,
    pub(crate) document: Arc<crate::engine::Doc>,
    title: Arc<str>,
    summary: Arc<str>,
    facts: [String; 3],
    reply: Arc<str>,
    parts: Arc<[(String, String)]>,
}

impl Model {
    pub(crate) fn image_path(&self) -> PathBuf {
        self.work.path().join("sheet.png")
    }

    pub(crate) fn project_path(&self) -> PathBuf {
        self.work.path().join("model.drawingcad")
    }

    pub(crate) fn mesh_path(&self, angle: Angle) -> Option<PathBuf> {
        let path = self.work.path().join(mesh_preview::name(angle));
        path.is_file().then_some(path)
    }

    pub(crate) fn parts(&self) -> &[(String, String)] {
        &self.parts
    }

    pub(crate) fn title(&self) -> &str {
        &self.title
    }

    pub(crate) fn summary(&self) -> &str {
        &self.summary
    }

    pub(crate) fn facts(&self) -> &[String; 3] {
        &self.facts
    }

    pub(crate) fn reply(&self) -> &str {
        &self.reply
    }
}

pub(crate) enum BuildOutput {
    Model(Model),
    Card(Value),
}
type Result<T> = std::result::Result<T, String>;

pub(crate) fn save_project_file(path: &Path, project: &Value) -> Result<PathBuf> {
    use std::io::Write;
    let mut dest = path.to_path_buf();
    if dest.extension().is_none() {
        dest.set_extension("drawingcad");
        if dest.exists() {
            return Err("该工程文件已存在，请明确选择 .drawingcad 文件名。".into());
        }
    }
    if !dest
        .extension()
        .and_then(|x| x.to_str())
        .is_some_and(|s| s.eq_ignore_ascii_case("drawingcad"))
    {
        return Err("工程文件必须使用 .drawingcad 扩展名。".into());
    }
    let parent = dest.parent().ok_or("未选择有效的保存位置")?;
    if !parent.is_dir() {
        return Err("保存目录不存在。".into());
    }
    // File-picker confirmations handle replacement of an existing named project.
    // Atomic replacement keeps an existing document intact if serialization/write fails.
    let mut file = tempfile::NamedTempFile::new_in(parent).map_err(|_| "无法创建工程文件")?;
    file.write_all(project.to_string().as_bytes())
        .map_err(|_| "无法写入工程文件")?;
    file.as_file().sync_all().map_err(|_| "工程文件写入失败")?;
    file.persist(&dest).map_err(|_| "无法保存工程文件")?;
    Ok(dest)
}
impl CadService {
    pub(crate) fn discover() -> Result<Self> {
        let runtime = crate::engine::root();
        if !runtime.is_dir() {
            return Err("找不到 CAD 运行环境。".into());
        }
        for file in [
            if cfg!(windows) { "node.exe" } else { "node" },
            "worker.cjs",
            "replicad_single.wasm",
        ] {
            if !runtime.join(file).is_file() {
                return Err(format!("缺少 {file}。请重新构建 CAD 运行环境。"));
            }
        }
        Ok(Self)
    }

    pub(crate) fn generate(&self, text: &str, base: Option<Model>) -> Result<Model> {
        let text = text.trim();
        if text.is_empty() || text.chars().count() > 2000 {
            return Err("请输入 1 至 2000 个字符的建模指令。".into());
        }
        let request = json!({
            "project": base.as_ref().map(|m| m.document.project.clone()).unwrap_or_else(|| json!({})),
            "text": text,
        });
        self.run_request(request)
    }

    pub(crate) fn open(&self, path: &Path) -> Result<Model> {
        if !path
            .extension()
            .and_then(|x| x.to_str())
            .is_some_and(|s| s.eq_ignore_ascii_case("drawingcad"))
            || !fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() <= 2 * 1024 * 1024)
        {
            return Err("请选择有效的 .drawingcad 项目。".into());
        }
        let project: Value = serde_json::from_slice(&fs::read(path).map_err(|_| "无法读取项目。")?)
            .map_err(|_| "项目文件格式无效。")?;
        if project["format"] != "drawing.project/1" || !project["model"].is_object() {
            return Err("不支持该项目格式。".into());
        }
        self.run_request(json!({"project": project}))
    }

    pub(crate) fn run_request(&self, request: Value) -> Result<Model> {
        match self.run_controlled(request, &AtomicBool::new(false), |_| {})? {
            BuildOutput::Model(m) => Ok(m),
            BuildOutput::Card(_) => Err("请求没有返回模型。".into()),
        }
    }

    pub(crate) fn run_controlled(
        &self,
        request: Value,
        stop: &AtomicBool,
        progress: impl Fn(&str),
    ) -> Result<BuildOutput> {
        let mut job = crate::engine::Job::launch(request, false)?;
        let work = loop {
            if stop.load(Ordering::Relaxed) {
                return Err("任务已取消".into());
            }
            if let Some(result) = job.poll_files() {
                break result?;
            }
            progress(job.stage().trim());
            std::thread::sleep(Duration::from_millis(45));
        };
        progress("preview");
        let root = work.path().to_owned();
        if root.join("card.json").is_file() {
            return crate::engine::json_file(&root.join("card.json"), 524288)
                .map(BuildOutput::Card);
        }
        let document = crate::engine::Doc::load(root.clone(), Some(work))?;
        let work = document.work.clone().ok_or("工作目录不可用")?;
        let project = &document.project;
        let report = &document.info;
        let view = &document.view;
        let dims: Vec<f64> = report["size"]
            .as_array()
            .ok_or("建模结果缺少外形尺寸。")?
            .iter()
            .filter_map(Value::as_f64)
            .collect();
        if dims.len() != 3 || dims.iter().any(|x| !x.is_finite() || *x <= 0.0) {
            return Err("建模结果的外形尺寸不正确。".into());
        }
        let title = project["model"]["title"]
            .as_str()
            .unwrap_or("未命名模型")
            .into();
        let summary = format!("{} × {} × {} mm", dim(dims[0]), dim(dims[1]), dim(dims[2])).into();
        let facts = [
            report["holes"].as_array().map_or(0, Vec::len).to_string(),
            report["bom"].as_array().map_or(0, Vec::len).to_string(),
            project["model"]["instances"]
                .as_array()
                .map_or(0, Vec::len)
                .to_string(),
        ];
        // A failed screen cache is not a failed CAD transaction. The sheet vector
        // data is already in the document and remains available for PDF/export.
        let _ = rasterize(&root);
        // A drawing still opens if the preview mesh is too large.
        let mesh = mesh_preview::Mesh::read(&root, &project["model"], report)
            .ok()
            .map(Arc::new);
        if let Some(m) = &mesh {
            let _ = m.save_initial(&root);
        }
        let parts: Vec<(String, String)> = report["bom"]
            .as_array()
            .into_iter()
            .flatten()
            .enumerate()
            .map(|(i, row)| {
                let name = row["name"]
                    .as_str()
                    .or_else(|| row["label"].as_str())
                    .or_else(|| row["id"].as_str())
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("零件 {}", i + 1));
                let count = row["count"]
                    .as_u64()
                    .or_else(|| row["qty"].as_u64())
                    .or_else(|| row["quantity"].as_u64())
                    .unwrap_or(1);
                (name, format!("× {count}"))
            })
            .collect();
        Ok(BuildOutput::Model(Model {
            work,
            mesh,
            reply: view["reply"].as_str().unwrap_or("").into(),
            document: Arc::new(document),
            title,
            summary,
            facts,
            parts: parts.into(),
        }))
    }
}

fn rasterize(root: &Path) -> Result<()> {
    let svg = root.join("model.svg");
    if !fs::metadata(&svg).is_ok_and(|m| m.is_file() && m.len() < 12 * 1024 * 1024) {
        return Err("工程图为空或超出预览大小。".into());
    }
    let buf = fs::read(svg).map_err(|_| "无法读取工程图。")?;
    let mut options = resvg::usvg::Options::default();
    let db = options.fontdb_mut();
    db.load_system_fonts();
    let candidates = [
        "Microsoft YaHei",
        "Noto Sans CJK SC",
        "PingFang SC",
        "Source Han Sans SC",
        "WenQuanYi Micro Hei",
        "Arial",
        "DejaVu Sans",
        "Liberation Sans",
    ];
    if let Some(family) = candidates.into_iter().find(|name| {
        db.faces().any(|face| {
            face.families
                .iter()
                .any(|(f, _)| f.eq_ignore_ascii_case(name))
        })
    }) {
        db.set_sans_serif_family(family);
        options.font_family = family.into();
    }
    // Only normalize the screen copy. The SVG and PDF exports retain their original typography.
    let source = std::str::from_utf8(&buf)
        .map_err(|_| "工程图不是 UTF-8。")?
        .replace(
            "font-family=\"Arial,sans-serif\"",
            "font-family=\"sans-serif\"",
        );
    let tree = resvg::usvg::Tree::from_str(&source, &options).map_err(|_| "无法渲染工程图。")?;
    let size = tree.size();
    // The preview may be magnified on HiDPI displays; the PDF stays vector.
    let zoom = (2100.0 / size.width()).min(1536.0 / size.height());
    let mut pixmap = resvg::tiny_skia::Pixmap::new(
        (size.width() * zoom).ceil() as u32,
        (size.height() * zoom).ceil() as u32,
    )
    .ok_or("无法分配工程图预览。")?;
    pixmap.fill(resvg::tiny_skia::Color::WHITE);
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(zoom, zoom),
        &mut pixmap.as_mut(),
    );
    use std::io::Write as _;
    let data = pixmap.encode_png().map_err(|_| "无法编码工程图预览。")?;
    let mut pending = tempfile::NamedTempFile::new_in(root).map_err(|_| "无法暂存工程图预览。")?;
    pending
        .write_all(&data)
        .map_err(|_| "无法保存工程图预览。")?;
    pending
        .persist(root.join("sheet.png"))
        .map_err(|_| "无法发布工程图预览。")?;
    Ok(())
}

fn contained(view: [f32; 2], content: [f32; 2]) -> [f32; 2] {
    let k = (view[0].max(0.) / content[0]).min(view[1].max(0.) / content[1]);
    [k * content[0], k * content[1]]
}
pub(crate) fn contained_scene(view: [f32; 2]) -> [f32; 2] {
    contained(
        view,
        [
            crate::mesh_preview::RASTER_W as f32,
            crate::mesh_preview::RASTER_H as f32,
        ],
    )
}
pub(crate) fn sheet_fit(view: [f32; 2], paper: [f32; 2]) -> f32 {
    let inside = view.map(|v| (v - 48.).max(1.));
    (inside[0] / paper[0]).min(inside[1] / paper[1])
}
pub(crate) fn zoom_sheet(
    zoom: f32,
    pan: [f32; 2],
    cursor: [f32; 2],
    delta: f32,
) -> (f32, [f32; 2]) {
    let next = (zoom * (delta * 0.003).exp()).clamp(0.25, 8.);
    let ratio = next / zoom;
    (
        next,
        std::array::from_fn(|i| cursor[i] - (cursor[i] - pan[i]) * ratio),
    )
}

fn dim(n: f64) -> String {
    format!("{n:.3}")
        .trim_end_matches('0')
        .trim_end_matches('.')
        .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fitted_sheet_preserves_margins_and_zoom_keeps_cursor_anchor() {
        let dims = [297., 210.];
        for view in [[900., 340.], [580., 780.], [1024., 768.]] {
            let scale = sheet_fit(view, dims);
            assert!(dims[0] * scale <= view[0] - 47.99);
            assert!(dims[1] * scale <= view[1] - 47.99);
        }
        let old_pan = [24., -31.];
        let cursor = [117., 67.];
        let (zoom, pan) = zoom_sheet(1., old_pan, cursor, 100.);
        assert!(zoom > 1.);
        for i in 0..2 {
            let relative = cursor[i] - old_pan[i];
            assert!((pan[i] + relative * zoom - cursor[i]).abs() < 0.001);
        }
        let result = contained_scene([1400., 500.]);
        assert!((result[1] - 500.).abs() < 0.001 && result[0] < 1400.);
    }
    #[test]
    fn format_dimensions_without_false_precision() {
        assert_eq!(dim(80.0), "80");
        assert_eq!(dim(6.531), "6.531");
    }

    #[test]
    fn drawing_preview_is_rendered_from_svg() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("model.svg"), r#"<svg xmlns="http://www.w3.org/2000/svg" width="297" height="210"><path d="M 10 10 L 100 100" stroke="black"/><text x="210" y="45" font-size="14" font-family="Arial,sans-serif" fill="black">6.5</text></svg>"#).unwrap();
        rasterize(dir.path()).unwrap();
        assert!(
            fs::read(dir.path().join("sheet.png"))
                .unwrap()
                .starts_with(b"\x89PNG")
        );
        let img = image::open(dir.path().join("sheet.png"))
            .unwrap()
            .into_rgba8();
        // Nothing except the dimension text can put ink on the right.
        assert!(
            img.enumerate_pixels()
                .any(|(x, _, px)| x > img.width() / 2 && px[0] < 100)
        );
    }
}
