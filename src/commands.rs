//! One command protocol for the sketch editor, previews and native automation.
use crate::sketch::{Entity, FORMAT, LIMIT, Sketch};
use serde::{Deserialize, Serialize};

pub const MAX_BYTES: usize = 512 * 1024;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    format: String,
    title: String,
    steps: Vec<Step>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Step {
    label: String,
    command: Command,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase", tag = "op", deny_unknown_fields)]
enum Command {
    Add { entity: Entity },
    Replace { index: usize, entity: Entity },
    Remove { index: usize },
    Clear {},
}

/// A bounded splice. Store one per step instead of cloning the drawing each frame.
#[derive(Serialize)]
pub struct Delta {
    index: usize,
    remove: usize,
    insert: Option<Entity>,
}

fn text_ok(s: &str) -> bool {
    !s.trim().is_empty() && s.chars().count() <= 80 && !s.chars().any(char::is_control)
}

impl Command {
    fn apply(self, list: &mut Vec<Entity>, blocked: u8) -> Result<Delta, String> {
        let (index, remove, insert) = match self {
            Self::Add { entity } => (list.len(), 0, Some(entity)),
            Self::Replace { index, entity } => (index, 1, Some(entity)),
            Self::Remove { index } => (index, 1, None),
            Self::Clear {} => (0, list.len(), None),
        };
        if index > list.len() || remove > list.len() - index {
            return Err("找不到指定的图元".into());
        }
        if let Some(e) = &insert {
            e.validate()?;
            if list.len() - remove >= LIMIT {
                return Err("最多支持 1000 个图元".into());
            }
        }
        if list[index..index + remove]
            .iter()
            .chain(&insert)
            .any(|e| blocked & (1 << e.layer) != 0)
        {
            return Err("涉及已锁定或隐藏的图层，请先解锁并显示".into());
        }
        list.splice(index..index + remove, insert.clone());
        Ok(Delta {
            index,
            remove,
            insert,
        })
    }
}

impl Plan {
    pub fn parse(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() > MAX_BYTES {
            return Err("任务文件过大".into());
        }
        let plan: Self =
            serde_json::from_slice(bytes).map_err(|e| format!("命令格式错误 · {e}"))?;
        if plan.format != "drawing.plan/1"
            || !text_ok(&plan.title)
            || !(1..=256).contains(&plan.steps.len())
        {
            return Err("请提供 drawing.plan/1 任务、有效标题和 1–256 个步骤".into());
        }
        Ok(plan)
    }

    // Consume a private snapshot. A failed command never mutates the caller's sketch.
    pub fn run(self, mut sketch: Sketch, blocked: u8) -> Result<(Sketch, Vec<Delta>), String> {
        if sketch.format != FORMAT || sketch.entities.len() > LIMIT {
            return Err("草图格式或大小错误".into());
        }
        for e in &sketch.entities {
            e.validate()?;
        }
        let mut deltas = Vec::with_capacity(self.steps.len());
        for (i, step) in self.steps.into_iter().enumerate() {
            if !text_ok(&step.label) {
                return Err(format!("第 {} 步名称无效", i + 1));
            }
            deltas.push(
                step.command
                    .apply(&mut sketch.entities, blocked)
                    .map_err(|e| format!("第 {} 步 · {e}", i + 1))?,
            );
        }
        Ok((sketch, deltas))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn panel() -> Sketch {
        serde_json::from_str(include_str!("../examples/panel.drawing")).unwrap()
    }
    fn plan() -> Plan {
        Plan::parse(include_bytes!("../examples/mount.json")).unwrap()
    }
    #[test]
    fn check_deltas_and_locks() {
        for mask in [1, 2, 4] {
            assert!(plan().run(panel(), mask).is_err());
        }
        let (result, changes) = plan().run(panel(), 0).unwrap();
        assert_eq!(changes[0].remove, 14);
        assert_eq!(result.entities.len(), 6);
        assert_eq!(result.entities[0].a, 100.);
        assert_eq!(result.entities[1].a, 1.6);
        assert_eq!(result.entities[5].a, 44.);
    }
    #[test]
    fn invalid_plan() {
        let mut p = plan();
        p.steps[2].command = Command::Remove { index: usize::MAX };
        assert!(p.run(panel(), 0).is_err());
        assert!(Plan::parse(br#"{"format":"drawing.plan/1","title":"x","steps":[{"label":"1","command":{"op":"clear","extra":42}}]}"#).is_err());
        let mut s = panel();
        let mut e = s.entities[0].clone();
        s.entities.resize(LIMIT, e.clone());
        assert!(
            Command::Add { entity: e.clone() }
                .apply(&mut s.entities, 0)
                .is_err()
        );
        e.layer = 1;
        assert!(
            Command::Replace {
                index: 0,
                entity: e
            }
            .apply(&mut s.entities, 2)
            .is_err()
        );
        assert!(
            Command::Remove { index: 0 }
                .apply(&mut s.entities, 1)
                .is_err()
        );
    }
}
