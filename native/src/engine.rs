use crate::view::Scene;
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    time::{Instant, SystemTime, UNIX_EPOCH},
};
use tempfile::TempDir;
pub type Result<T> = std::result::Result<T, String>;
pub fn home() -> PathBuf {
    // An opt-in scratch profile lets UI and CAD checks leave the active sketch untouched.
    if env!("CARGO_PKG_NAME") == "drawing-gpui"
        && let Some(path) = std::env::var_os("DRAWING_GPUI_PROFILE").map(PathBuf::from)
        && path.is_absolute()
    {
        return path;
    }
    directories::ProjectDirs::from(
        "org",
        "Drawing",
        if env!("CARGO_PKG_NAME") == "drawing-gpui" {
            "DrawingGPUI"
        } else {
            "DrawingNative"
        },
    )
    .expect("profile")
    .data_local_dir()
    .to_owned()
}
pub fn log(event: &'static str, ms: u128) {
    static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = LOCK.lock().unwrap_or_else(|err| err.into_inner());
    let dir = home();
    let _ = fs::create_dir_all(&dir);
    let file = dir.join("drawing.log");
    if fs::metadata(&file).is_ok_and(|m| m.len() > 32768) {
        let _ = fs::rename(&file, dir.join("drawing.1.log"));
    }
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(
            f,
            "{} {} {}ms",
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
            event,
            ms
        );
    }
}
pub fn root() -> PathBuf {
    let dir = std::env::current_exe()
        .unwrap()
        .parent()
        .unwrap()
        .to_owned();
    if env!("CARGO_PKG_NAME") == "drawing-gpui" && dir.join("runtime/worker.cjs").is_file() {
        dir.join("runtime")
    } else if dir.join("worker.cjs").exists() {
        dir
    } else {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../dist/native")
    }
}
pub fn read(path: &Path, max: u64) -> Result<Vec<u8>> {
    if !fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() <= max) {
        return Err("找不到文件或超出大小限制".into());
    }
    fs::read(path).map_err(|_| "无法读取文件".into())
}
pub fn json_file(path: &Path, max: u64) -> Result<Value> {
    serde_json::from_slice(&read(path, max)?).map_err(|_| "文件格式不正确".into())
}
pub struct Doc {
    pub dir: PathBuf,
    pub(crate) work: Option<std::sync::Arc<TempDir>>,
    pub project: Value,
    pub info: Value,
    pub view: Value,
    pub scene: Scene,
}
impl Doc {
    pub fn load(dir: PathBuf, work: Option<TempDir>) -> Result<Self> {
        let project = json_file(&dir.join("model.drawingcad"), 4 << 20)?;
        let info = json_file(&dir.join("model.report.json"), 4 << 20)?;
        let view = json_file(&dir.join("view.json"), 16 << 20)?;
        let scene = Scene::new(&dir, &project["model"], &info)?;
        Ok(Self {
            dir,
            work: work.map(std::sync::Arc::new),
            project,
            info,
            view,
            scene,
        })
    }
    pub fn warnings(&self) -> String {
        let checks = &self.info["checks"];
        let mut items = vec![];
        if checks["collisions"]
            .as_array()
            .is_some_and(|v| !v.is_empty())
        {
            items.push("存在装配干涉")
        }
        if checks["unchecked"].as_u64().unwrap_or(0) > 0 {
            items.push("部分干涉未检查")
        }
        if self.info["assessment"]
            .as_array()
            .is_some_and(|v| v.iter().any(|a| a["ok"] == false))
        {
            items.push("外形尺寸超差")
        }
        items.join(" · ")
    }
    pub fn export(&self, parent: &Path) -> Result<PathBuf> {
        if !self.warnings().is_empty() {
            return Err(self.warnings());
        }
        let mut dest = tempfile::Builder::new()
            .prefix("Drawing-")
            .tempdir_in(parent)
            .map_err(|_| "无法创建导出目录")?;
        for ext in [
            "step",
            "stl",
            "dxf",
            "svg",
            "json",
            "report.json",
            "drawingcad",
            "holes.csv",
        ] {
            let file = format!("model.{ext}");
            let from = self.dir.join(&file);
            if ext == "holes.csv" && !from.exists() {
                continue;
            }
            fs::copy(from, dest.path().join(file))
                .map_err(|_| "写入失败，请检查磁盘空间和目录权限")?;
        }
        fs::write(
            dest.path().join("model.pdf"),
            crate::pdf::render(&self.view)?,
        )
        .map_err(|_| "无法保存 PDF")?;
        dest.disable_cleanup(true);
        Ok(dest.path().to_owned())
    }
}
pub struct Job {
    child: Child,
    work: Option<TempDir>,
    pub start: Instant,
    pub restore: bool,
    pub test: bool,
}
pub enum Outcome {
    Built(Doc),
    Card(Value),
}
impl Job {
    pub fn launch(request: Value, restore: bool) -> Result<Self> {
        let work = TempDir::new().map_err(|_| "无法创建临时目录")?;
        let node = root().join(if cfg!(windows) { "node.exe" } else { "node" });
        let mut cmd = Command::new(node);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000);
        }
        // Respect the user's configured HTTP(S) proxy for remote HTTPS APIs. Local model
        // endpoints stay local; never forward a loopback request or credential to a proxy.
        let bypass = ["NO_PROXY", "no_proxy"]
            .iter()
            .filter_map(|k| std::env::var(k).ok())
            .collect::<Vec<_>>()
            .join(",");
        let bypass = format!("{bypass},localhost,127.0.0.1,[::1],::1");
        let mut child = cmd
            .env("NODE_USE_ENV_PROXY", "1")
            .env("NO_PROXY", &bypass)
            .env("no_proxy", &bypass)
            .env_remove("NODE_OPTIONS")
            .env_remove("NODE_PATH")
            .current_dir(work.path())
            .args([
                "--max-old-space-size=160",
                "--liftoff-only",
                "--wasm-num-compilation-tasks=1",
            ])
            .arg(root().join("worker.cjs"))
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "无法启动 CAD 进程，请检查安装文件")?;
        if request["batchPart"] != true {
            log("job.start", 0);
        }
        let mut pipe = child.stdin.take().unwrap();
        std::thread::spawn(move || {
            let _ = pipe.write_all(request.to_string().as_bytes());
        });
        Ok(Self {
            child,
            work: Some(work),
            start: Instant::now(),
            restore,
            test: false,
        })
    }
    pub fn stage(&self) -> String {
        fs::read_to_string(self.work.as_ref().unwrap().path().join("stage")).unwrap_or_default()
    }
    pub fn poll(&mut self) -> Option<Result<Outcome>> {
        self.poll_files().map(|result| {
            let work = result?;
            let dir = work.path().to_owned();
            if dir.join("card.json").exists() {
                return json_file(&dir.join("card.json"), 524288).map(Outcome::Card);
            }
            Doc::load(dir, Some(work)).map(Outcome::Built)
        })
    }
    pub fn poll_files(&mut self) -> Option<Result<TempDir>> {
        if self.start.elapsed().as_secs() > 150 {
            return Some(Err("任务超时，已保留上一个版本".into()));
        }
        match self.child.try_wait() {
            Ok(None) => None,
            Err(_) => Some(Err("工作进程中断".into())),
            Ok(Some(status)) => {
                let work = self.work.take().unwrap();
                let dir = work.path().to_owned();
                if !status.success() {
                    return Some(Err(fs::read_to_string(dir.join("error"))
                        .unwrap_or_else(|_| "工作进程异常退出".into())));
                }
                Some(Ok(work))
            }
        }
    }
}
impl Drop for Job {
    fn drop(&mut self) {
        if self.work.is_some() {
            let _ = self.child.kill();
            let _ = self.child.wait();
            log("job.stop", self.start.elapsed().as_millis())
        }
    }
}
pub fn restore() -> PathBuf {
    home().join("approved.drawingcad")
}
pub fn approve(project: &Value) -> Result<()> {
    fs::create_dir_all(home()).map_err(|_| "无法创建恢复目录")?;
    let mut temp = tempfile::NamedTempFile::new_in(home()).map_err(|_| "无法创建恢复文件")?;
    temp.write_all(project.to_string().as_bytes())
        .map_err(|_| "无法保存项目")?;
    temp.persist(restore()).map_err(|_| "无法更新恢复文件")?;
    log("project.accept", 0);
    Ok(())
}
pub fn import(path: &Path) -> Result<Value> {
    let v = json_file(path, 4 << 20)?;
    match v["format"].as_str() {
        Some("drawing.project/1")
            if v["template"].is_null()
                || v["template"].as_str().is_some_and(|s| s.len() <= 524288) =>
        {
            let mut doc =
                json!({"format":"drawing.project/1","model":v["model"],"template":v["template"]});
            if let Some(source) = v.get("source") {
                doc["source"] = source.clone()
            }
            Ok(doc)
        }
        Some("drawing.model/1") => Ok(json!({"model":v})),
        _ => Err("请选择 .drawingcad 项目或 drawing.model/1 文件".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exported_project_is_complete_and_reopens() {
        let doc = Doc::load(root().join("sample"), None).unwrap();
        let temp = TempDir::new().unwrap();
        let first = doc.export(temp.path()).unwrap();
        let second = doc.export(temp.path()).unwrap();
        assert_ne!(first, second);
        assert_eq!(
            import(&first.join("model.drawingcad")).unwrap(),
            doc.project
        );
        assert_eq!(doc.scene.instances.len(), 5);
        for ext in ["step", "dxf", "svg", "stl", "report.json", "pdf"] {
            assert!(first.join(format!("model.{ext}")).is_file());
        }
    }
    #[test]
    fn blocked_checks_prevent_exports() {
        let mut doc = Doc::load(root().join("sample"), None).unwrap();
        let temp = TempDir::new().unwrap();
        doc.info["assessment"] = json!([{"ok":false}]);
        assert!(doc.export(temp.path()).is_err());
        doc.info["assessment"] = json!([]);
        doc.info["checks"]["unchecked"] = json!(1);
        assert!(doc.export(temp.path()).is_err());
        assert_eq!(temp.path().read_dir().unwrap().count(), 0);
    }
    #[test]
    fn invalid_project_and_template_are_rejected() {
        let dir = TempDir::new().unwrap();
        let path = dir.path().join("bad.drawingcad");
        for bad in [
            json!({"format":"future"}),
            json!({"format":"drawing.project/1","template":true}),
        ] {
            fs::write(&path, bad.to_string()).unwrap();
            assert!(import(&path).is_err());
        }
    }
}
