use std::{fs, process::Command};
#[test]
fn workers_agree_and_refuse_overwrite() {
    let dir = std::env::temp_dir().join(format!(
        "drawing-test-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir(&dir).unwrap();
    let bin = env!("CARGO_BIN_EXE_drawing");
    let sample = Command::new(bin).arg("sample").output().unwrap().stdout;
    fs::write(dir.join("input.json"), sample).unwrap();
    let run = |out: &str, slots: &str| {
        Command::new(bin)
            .current_dir(&dir)
            .args(["export", "input.json", out, slots])
            .output()
            .unwrap()
            .status
            .success()
    };
    assert!(run("one", "1") && run("two", "2"));
    assert!(!run("one", "2") && !run("bad", "0"));
    assert_eq!(fs::read_dir(dir.join("one")).unwrap().count(), 6);
    for f in fs::read_dir(dir.join("one")).unwrap() {
        let name = f.unwrap().file_name();
        assert_eq!(
            fs::read(dir.join("one").join(&name)).unwrap(),
            fs::read(dir.join("two").join(&name)).unwrap()
        );
    }
    fs::remove_dir_all(dir).unwrap();
}
