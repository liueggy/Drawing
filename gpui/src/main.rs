#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod agent_data;
#[path = "../../native/src/batch.rs"]
mod batch;
mod cad;
#[path = "../../native/src/engine.rs"]
mod engine;
#[path = "../../native/src/pdf.rs"]
mod pdf;
mod provider_profile;
mod view {
    pub struct Scene {
        pub instances: Vec<()>,
    }
    impl Scene {
        pub fn new(
            _: &std::path::Path,
            model: &serde_json::Value,
            _: &serde_json::Value,
        ) -> crate::engine::Result<Self> {
            Ok(Self {
                instances: vec![
                    ();
                    model["instances"].as_array().ok_or("缺少装配数据")?.len()
                ],
            })
        }
    }
}
mod mesh_preview;
mod sketch_model;
mod sketch_view;
mod workspace;

use gpui_kit::{AppContext as _, Bounds, TaskExt as _, WindowBounds, WindowOptions, px, size};
use workspace::Workspace;

#[path = "self_test.rs"]
mod self_test;

fn main() {
    if std::env::args().nth(1).as_deref() == Some("--production-self-test") {
        if let Err(e) = self_test::run_production() {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }

    if std::env::args().nth(1).as_deref() == Some("--agent-self-test") {
        let mut args = std::env::args_os().skip(2);
        let result = match (args.next(), args.next()) {
            (Some(url), Some(image)) => {
                self_test::run_agent(&url.to_string_lossy(), &std::path::PathBuf::from(image))
            }
            _ => Err("agent self-test requires a loopback mock URL and image".into()),
        };
        if let Err(e) = result {
            eprintln!("{e}");
            std::process::exit(1);
        }
        return;
    }

    #[cfg(feature = "gpu-viewport")]
    if std::env::args().nth(1).as_deref() == Some("--gpu-self-test") {
        let export = std::env::args_os().nth(2).map(std::path::PathBuf::from);
        if let Err(message) = self_test::run_gpu(export.as_deref()) {
            eprintln!("{message}");
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().nth(1).as_deref() == Some("--self-test") {
        match self_test::run() {
            Ok(()) => {
                println!(
                    "OK: 120 × 80 × 8, 4 holes; resized to 126 mm; project reopened; vector PDF; camera, sketch extrusion, single-part drawing and assembly ZIP verified; plate hole D6 to D8, undo/redo, rebuild, reopen, hole CSV, DXF, STEP and vector PDF verified; settled edge smoothing, paper fit and pointer-anchored zoom verified"
                )
            }
            Err(message) => {
                eprintln!("{message}");
                std::process::exit(1);
            }
        }
        return;
    }
    gpui_kit::application()
        .with_assets(gpui_kit::assets::AllAssets)
        .run(|cx| {
            gpui_kit::init(cx);
            workspace::original_theme(cx);
            workspace::bind_commands(cx);
            let window_bounds = Some(WindowBounds::Windowed(Bounds::centered(
                None,
                size(px(1330.), px(812.)),
                cx,
            )));
            let icon = image::load_from_memory_with_format(
                include_bytes!("../../assets/app.png"),
                image::ImageFormat::Png,
            )
            .ok()
            .map(|png| std::sync::Arc::new(png.into_rgba8()));
            // Keep the OS window semantics while drawing its controls in the workbench header.
            let titlebar = if cfg!(windows) {
                gpui_kit::component::TitleBar::title_bar_options()
            } else {
                gpui_kit::TitlebarOptions::default()
            };
            let options = WindowOptions {
                icon,
                window_bounds,
                window_min_size: Some(size(px(1080.), px(650.))),
                app_owns_titlebar_drag: cfg!(windows),
                titlebar: Some(gpui_kit::TitlebarOptions {
                    title: Some("Drawing · 图灵".into()),
                    ..titlebar
                }),
                ..Default::default()
            };
            gpui_kit::open_window(options, cx, |window, cx| {
                cx.new(|cx| Workspace::new(window, cx))
            })
            .detach_and_log_err(cx);
            cx.activate(true);
        });
}
