//! Native CLI, also usable without a browser from a local agent.
use drawing::Model;
use std::{
    env, fs,
    io::{self, Write},
    path::Path,
    process::{Command, ExitCode},
    thread,
};
type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const PARTS: [&str; 3] = ["cover", "pcb", "base"];

fn read_model(text: &str) -> Result<Model> {
    let model: Model = serde_json::from_str(text)?;
    model.validate()?;
    Ok(model)
}
fn export(m: Model, directory: &Path, slots: usize) -> Result<()> {
    if !(1..=2).contains(&slots) {
        return Err("use 1 or 2 workers".into());
    }
    let executable = env::current_exe()?;
    let snapshot = serde_json::to_string(&m)?;
    // Each job gets the same immutable snapshot. Never overwrite a user's directory.
    fs::create_dir(directory)?;
    let results = thread::scope(|scope| {
        let mut handles = vec![];
        for start in 0..slots {
            let (bin, json) = (&executable, &snapshot);
            handles.push(scope.spawn(move || {
                (start..6)
                    .step_by(slots)
                    .map(|i| -> Result<String> {
                        let name = format!(
                            "{}.{}",
                            PARTS[i / 2],
                            if i.is_multiple_of(2) { "dxf" } else { "stl" }
                        );
                        let result = Command::new(bin)
                            .args(["worker", json, &i.to_string()])
                            .output()?;
                        if !result.status.success() || result.stdout.is_empty() {
                            return Err(format!("worker {name}: {}", result.status).into());
                        }
                        let tmp = directory.join(format!("{name}.partial"));
                        fs::write(&tmp, result.stdout)?;
                        fs::rename(tmp, directory.join(&name))?;
                        Ok(name)
                    })
                    .collect::<Vec<_>>()
            }));
        }
        handles
            .into_iter()
            .flat_map(|h| {
                h.join()
                    .unwrap_or_else(|_| vec![Err("supervisor thread failed".into())])
            })
            .collect::<Vec<_>>()
    });
    let mut done = vec![];
    let mut errors = vec![];
    for result in results {
        match result {
            Ok(name) => done.push(name),
            Err(e) => errors.push(e.to_string()),
        }
    }
    println!("{}", serde_json::json!({"completed":done,"errors":errors}));
    if !errors.is_empty() {
        return Err("some jobs failed".into());
    }
    Ok(())
}
fn run() -> Result<()> {
    let args: Vec<_> = env::args().skip(1).collect();
    let s: Vec<_> = args.iter().map(String::as_str).collect();
    match s.as_slice() {
        ["sample"] => println!("{}", serde_json::to_string_pretty(&Model::default())?),
        ["apply", source, plan, dest] => {
            use drawing::{
                commands::{MAX_BYTES, Plan},
                sketch::{FORMAT, Sketch},
            };
            let read = |name: &str| -> Result<Vec<u8>> {
                if fs::metadata(name)?.len() > MAX_BYTES as u64 {
                    return Err("file too large".into());
                }
                Ok(fs::read(name)?)
            };
            let input = if *source == "-" {
                Sketch {
                    format: FORMAT.into(),
                    entities: vec![],
                }
            } else {
                serde_json::from_slice(&read(source)?)?
            };
            let (result, edits) = Plan::parse(&read(plan)?)?.run(input, 0)?;
            let output = serde_json::to_vec_pretty(&result)?;
            fs::File::create_new(dest)?.write_all(&output)?;
            println!(
                "{}",
                serde_json::json!({"steps":edits.len(),"entities":result.entities.len()})
            );
        }
        ["sketch", file, dest] => {
            if fs::metadata(file)?.len() > 512 * 1024 {
                return Err("sketch too large".into());
            }
            let s: drawing::sketch::Sketch = serde_json::from_slice(&fs::read(file)?)?;
            let data = s.dxf()?;
            fs::File::create_new(dest)?.write_all(&data)?;
        }
        ["worker", json, index] => {
            let m = read_model(json)?;
            let i: usize = index.parse()?;
            io::stdout().lock().write_all(&if i.is_multiple_of(2) {
                m.dxf(i / 2)?
            } else {
                m.stl(i / 2)?
            })?;
        }
        ["export", file, dir, rest @ ..] if rest.len() <= 1 => {
            if fs::metadata(file)?.len() > 65536 {
                return Err("model too large".into());
            }
            let model = read_model(&fs::read_to_string(file)?)?;
            export(model, Path::new(dir), rest.first().unwrap_or(&"1").parse()?)?;
        }
        [] | ["--help"] => println!(
            "Drawing · 图灵\ndrawing sample > design.json\ndrawing export design.json NEW_DIRECTORY [1|2]\ndrawing sketch panel.drawing panel.dxf\ndrawing apply INPUT.drawing|- PLAN.json NEW.drawing"
        ),
        _ => return Err("invalid arguments, use drawing --help".into()),
    }
    Ok(())
}
fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("{e}");
            ExitCode::FAILURE
        }
    }
}
