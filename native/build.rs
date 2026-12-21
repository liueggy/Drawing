fn main() {
    println!("cargo:rerun-if-changed=../assets/Drawing.ico");
    if std::env::var("TARGET").unwrap() == "x86_64-pc-windows-gnu" {
        let dir = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap());
        let rc = dir.join("app.rc");
        std::fs::write(&rc, "1 ICON \"../assets/Drawing.ico\"\n").unwrap();
        let obj = dir.join("app.o");
        assert!(
            std::process::Command::new("x86_64-w64-mingw32-windres")
                .arg("--preprocessor")
                .arg(
                    std::env::var("CC_x86_64_pc_windows_gnu")
                        .unwrap_or_else(|_| "x86_64-w64-mingw32-gcc".into())
                )
                .args(["--preprocessor-arg=-E", "--preprocessor-arg=-xc"])
                .arg(&rc)
                .args(["-O", "coff", "-o"])
                .arg(&obj)
                .status()
                .unwrap()
                .success()
        );
        println!("cargo:rustc-link-arg={}", obj.display());
    }
}
