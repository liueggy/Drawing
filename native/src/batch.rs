// Stream one reviewed assembly and its unique part definitions into a single ZIP.
// The job owns a snapshot, so accepting another design cannot change this export.
use crate::engine::{Doc, Job, Result, json_file, log};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicUsize, Ordering},
    },
    thread,
    time::{Duration, Instant},
};
use tempfile::TempDir;
use zip::{ZipWriter, write::SimpleFileOptions};

#[derive(Default)]
struct Progress {
    cancel: AtomicBool,
    foreground: AtomicBool,
    index: AtomicUsize,
}
impl Progress {
    fn check(&self) -> Result<()> {
        if self.cancel.load(Ordering::Relaxed) {
            Err("已取消整套出图".into())
        } else {
            Ok(())
        }
    }
}
pub struct Batch {
    progress: Arc<Progress>,
    handle: Option<thread::JoinHandle<Result<PathBuf>>>,
    names: Vec<String>,
    pub title: String,
}
impl Batch {
    pub fn start(doc: &Doc, parent: &Path) -> Result<Self> {
        let warnings = doc.warnings();
        if !warnings.is_empty() {
            return Err(warnings);
        }
        let snapshot = Snapshot {
            dir: doc.dir.clone(),
            _files: doc.work.clone(),
            project: doc.project.clone(),
            info: doc.info.clone(),
        };
        let title = snapshot.project["model"]["title"]
            .as_str()
            .unwrap()
            .to_owned();
        let names = snapshot.info["bom"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|p| p["count"] != 0)
            .map(|v| v["name"].as_str().unwrap().to_string())
            .collect();
        let progress = Arc::new(Progress::default());
        let state = progress.clone();
        let parent = parent.to_path_buf();
        let handle = thread::Builder::new()
            .name("cad-export".into())
            .spawn(move || {
                let start = Instant::now();
                log("batch.start", 0);
                let result = snapshot.write(&parent, &state);
                let event = if result.is_ok() {
                    "batch.done"
                } else if state.cancel.load(Ordering::Relaxed) {
                    "batch.stop"
                } else {
                    "batch.failed"
                };
                log(event, start.elapsed().as_millis());
                result
            })
            .map_err(|_| "无法启动出图任务")?;
        Ok(Self {
            handle: Some(handle),
            progress,
            names,
            title,
        })
    }
    pub fn label(&self) -> String {
        let i = self.progress.index.load(Ordering::Relaxed);
        let n = self.names.len();
        if i < n {
            format!("整套出图  {}/{}  ·  {}", i + 1, n, self.names[i])
        } else {
            "正在写入 ZIP".into()
        }
    }
    pub fn cancel(&self) {
        self.progress.cancel.store(true, Ordering::Relaxed)
    }
    pub fn poll(&mut self, foreground: bool) -> Option<Result<PathBuf>> {
        self.progress
            .foreground
            .store(foreground, Ordering::Relaxed);
        if !self.handle.as_ref()?.is_finished() {
            return None;
        }
        Some(
            self.handle
                .take()?
                .join()
                .unwrap_or_else(|_| Err("出图进程中断".into())),
        )
    }
}
impl Drop for Batch {
    fn drop(&mut self) {
        if let Some(handle) = self.handle.take() {
            self.cancel();
            let _ = handle.join();
        }
    }
}

struct Snapshot {
    dir: PathBuf,
    _files: Option<Arc<TempDir>>,
    project: Value,
    info: Value,
}

fn bom_csv(bom: &[Value]) -> String {
    let mut rows = String::from("\u{feff}id,name,quantity,unit_volume_mm3\r\n");
    for p in bom {
        if p["count"] == 0 {
            continue;
        }
        let mut name = p["name"].as_str().unwrap().replace('"', "\"\"");
        if name.trim_start().starts_with(['=', '+', '-', '@']) {
            name.insert(0, '\'')
        }
        rows.push_str(&format!(
            "{},\"{}\",{},{:.3}\r\n",
            p["id"].as_str().unwrap(),
            name,
            p["count"],
            p["volume"].as_f64().unwrap()
        ))
    }
    rows
}
const IO_ERROR: &str = "无法写入整套图纸，请检查目录权限和剩余空间";
struct Archive<'a> {
    writer: ZipWriter<&'a mut File>,
    progress: &'a Progress,
}
impl Archive<'_> {
    fn append(&mut self, name: &str, mut source: impl Read) -> Result<()> {
        self.writer
            .start_file(
                name,
                SimpleFileOptions::default()
                    .compression_method(zip::CompressionMethod::Deflated)
                    .compression_level(Some(2)),
            )
            .map_err(|_| IO_ERROR)?;
        let mut buf = [0u8; 32768];
        loop {
            self.progress.check()?;
            let n = source.read(&mut buf).map_err(|_| "无法读取 CAD 文件")?;
            if n == 0 {
                return Ok(());
            }
            self.writer.write_all(&buf[..n]).map_err(|_| IO_ERROR)?;
        }
    }
    fn file(&mut self, dir: &Path, ext: &str, name: &str) -> Result<()> {
        let path = dir.join(format!("model.{ext}"));
        if ext == "holes.csv" && !path.exists() {
            return Ok(());
        }
        self.append(name, File::open(path).map_err(|_| "缺少 CAD 输出文件")?)
    }
}
impl Snapshot {
    fn write(&self, parent: &Path, progress: &Progress) -> Result<PathBuf> {
        let mut tmp = tempfile::Builder::new()
            .prefix("Drawing-")
            .suffix(".partial")
            .tempfile_in(parent)
            .map_err(|_| IO_ERROR)?;
        let dest = tmp.path().with_extension("zip");
        {
            let mut zip = Archive {
                writer: ZipWriter::new(tmp.as_file_mut()),
                progress,
            };
            for (ext, name) in [
                ("drawingcad", "model.drawingcad"),
                ("json", "model.json"),
                ("step", "assembly.step"),
                ("stl", "assembly.stl"),
                ("dxf", "drawing.dxf"),
                ("svg", "drawing.svg"),
                ("report.json", "inspection.json"),
                ("holes.csv", "top-openings.csv"),
            ] {
                zip.file(&self.dir, ext, name)?;
            }
            let sheet = json_file(&self.dir.join("view.json"), 16 << 20)?;
            zip.append("drawing.pdf", crate::pdf::render(&sheet)?.as_slice())?;
            if let Some(frame) = self.project["template"].as_str() {
                zip.append("template.dxf", frame.as_bytes())?
            }
            let bom = self.info["bom"].as_array().unwrap();
            zip.append("BOM.csv", bom_csv(bom).as_bytes())?;
            let model = &self.project["model"];
            let mut spec = model["spec"].clone();
            if spec.is_null() {
                spec = json!({})
            }
            // An assembly envelope is never a per-part acceptance target.
            spec["target"] = json!([null, null, null]);
            let mut i = 0;
            for (part, p) in model["parts"].as_array().unwrap().iter().zip(bom) {
                if p["count"] == 0 {
                    continue;
                }
                while progress.foreground.load(Ordering::Relaxed) {
                    progress.check()?;
                    thread::sleep(Duration::from_millis(50))
                }
                progress.check()?;
                let id = p["id"].as_str().unwrap();
                let request = json!({"batchPart":true,"project":{"template":self.project["template"],"model":{
                    "format":"drawing.model/1","title":p["name"],"spec":spec,
                    "parts":[part],"instances":[{"part":id}]
                }}});
                let mut job = Job::launch(request, false)?;
                let piece = loop {
                    progress.check()?;
                    if let Some(result) = job.poll_files() {
                        break result.map_err(|e| format!("零件 {id} 未能出图。{e}"))?;
                    }
                    thread::sleep(Duration::from_millis(45));
                };
                let mut report = json_file(&piece.path().join("model.report.json"), 4 << 20)?;
                if report["bom"][0]["id"] != p["id"]
                    || report["bom"][0]["volume"] != p["volume"]
                    || report["checks"]["unchecked"] != 0
                    || report["checks"]["collisions"] != json!([])
                    || report["assessment"] != json!([])
                {
                    return Err(format!("零件 {id} 与已审核总装不一致，已停止导出"));
                }
                let prefix = format!("parts/{:02}-{id}/", i + 1);
                for (ext, name) in [
                    ("dxf", "part.dxf"),
                    ("svg", "part.svg"),
                    ("step", "part.step"),
                    ("stl", "part.stl"),
                    ("drawingcad", "part.drawingcad"),
                    ("holes.csv", "openings.csv"),
                ] {
                    zip.file(piece.path(), ext, &format!("{prefix}{name}"))?;
                }
                let sheet = json_file(&piece.path().join("view.json"), 16 << 20)?;
                zip.append(
                    &format!("{prefix}part.pdf"),
                    crate::pdf::render(&sheet)?.as_slice(),
                )?;
                report["quantity"] = p["count"].clone();
                zip.append(
                    &format!("{prefix}inspection.json"),
                    report.to_string().as_bytes(),
                )?;
                i += 1;
                progress.index.store(i, Ordering::Relaxed);
            }
            zip.writer.finish().map_err(|_| IO_ERROR)?;
        }
        tmp.as_file().sync_all().map_err(|_| IO_ERROR)?;
        progress.check()?;
        tmp.persist_noclobber(&dest).map_err(|_| IO_ERROR)?;
        Ok(dest)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::root;

    #[test]
    fn csv_handles_quotes_unicode_and_spreadsheet_formulas() {
        let row = json!({"id":"Jaw","name":" =1+2,钳\"口","count":2,"volume":3.21});
        let csv = bom_csv(&[row, json!({"count":0})]);
        assert!(csv.contains("Jaw,\"' =1+2,钳\"\"口\",2,3.210\r\n"));
        assert_eq!(csv.lines().count(), 2);
    }
    #[test]
    fn cancel_cleans_staging_files_and_protects_existing_data() {
        let temp = TempDir::new().unwrap();
        let sentinel = temp.path().join("existing.zip");
        std::fs::write(&sentinel, "previous").unwrap();
        let doc = Doc::load(root().join("sample"), None).unwrap();
        let batch = Batch::start(&doc, temp.path()).unwrap();
        batch.cancel();
        drop(batch);
        assert_eq!(std::fs::read_to_string(sentinel).unwrap(), "previous");
        assert_eq!(temp.path().read_dir().unwrap().count(), 1);
    }
    #[test]
    fn batch_does_not_publish_unchecked_assemblies() {
        let temp = TempDir::new().unwrap();
        let mut doc = Doc::load(root().join("sample"), None).unwrap();
        doc.info["checks"]["unchecked"] = json!(1);
        assert!(Batch::start(&doc, temp.path()).is_err());
        assert_eq!(temp.path().read_dir().unwrap().count(), 0);
    }
}
