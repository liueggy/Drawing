//! Drawing's bridge to the pinned, shared SolidCraft viewport; no model or document conversion.
use super::{Camera, Mesh, Point, RASTER_H, RASTER_W};
use cad_mesh::Mesh as DisplayMesh;
use cad_values::Vec3;
use solidcraft_viewport::{Camera as ViewCamera, Rgb, Scene, SceneMesh};
use solidcraft_viewport_gpu::{
    capture::{self, CaptureSequence},
    select::Policy,
    view::MotionRows,
};
use std::{sync::Arc, time::Instant};

pub(super) const W: u32 = 1200;
pub(super) const H: u32 = 864;

#[derive(Default)]
pub(super) struct Cache {
    sequence: Option<CaptureSequence>,
    selected: Option<usize>,
    failure: Option<String>,
}
fn vec(p: Point) -> Vec3 {
    Vec3::new(p[0] as f64, p[1] as f64, p[2] as f64)
}

// Match the existing orthographic camera *exactly*, including the image-fit and picking mapping.
// Both viewports use the 800:576 aspect, and the output is rendered at 1.5x that resolution.
fn camera(mesh: &Mesh, c: Camera) -> ViewCamera {
    let scale = (RASTER_W as f32).min(RASTER_H as f32 * 1.42) * c.zoom / (1.24 * mesh.view_span(c));
    let hh = RASTER_H as f64 / (2.0 * scale as f64);
    let mut cam = ViewCamera {
        target: vec(mesh.center),
        yaw: -c.yaw as f64,
        pitch: c.pitch as f64,
        distance: hh / 0.4,
        ..ViewCamera::default()
    };
    cam.pan(
        c.pan[0] as f64 * RASTER_W as f64,
        c.pan[1] as f64 * RASTER_H as f64,
        RASTER_H as f64,
    );
    cam
}

fn scene(mesh: &Mesh, selected: Option<usize>) -> Result<Scene, String> {
    let count = mesh.poses.len().max(1);
    if count >= solidcraft_viewport_gpu::view::MAX_MOTIONS as usize {
        return Err("Too many assembly instances for GPU motion slots".into());
    }
    let mut parts = (0..count)
        .map(|_| (DisplayMesh::default(), [115, 144, 196]))
        .collect::<Vec<_>>();
    let mut radius = mesh.span as f64;
    for face in &mesh.faces {
        let (part, color) = parts
            .get_mut(face.instance)
            .ok_or("Invalid display instance")?;
        *color = face.color;
        let k = u32::try_from(part.positions.len()).map_err(|_| "Too many GPU vertices")?;
        let normal = vec(face.normal);
        // Keep exact STL facets. CAD topology and dimensions remain in the original OCCT worker.
        for p in face.points {
            part.positions.push(vec(p));
            part.normals.push(normal);
            let length = |p: Point| super::dot(p, p).sqrt() as f64;
            let sub = |a: Point, b: Point| std::array::from_fn(|i| a[i] - b[i]);
            let extent = if let Some(pose) = mesh.poses.get(face.instance) {
                length(sub(p, pose.pivot))
                    + length(sub(pose.pivot, mesh.center))
                    + length(pose.travel)
                    + pose
                        .explode_path
                        .iter()
                        .map(|p| length(*p))
                        .fold(length(pose.explode), f64::max)
            } else {
                length(sub(p, mesh.center))
            };
            radius = radius.max(extent);
        }
        part.triangles.push([k, k + 1, k + 2]);
    }
    let meshes = parts
        .into_iter()
        .enumerate()
        .filter(|(_, (p, _))| !p.triangles.is_empty())
        .map(|(i, (part, color))| {
            let color = if selected == Some(i) {
                [65, 115, 231]
            } else {
                color
            };
            let mut m = SceneMesh::solid(Arc::new(part), Rgb(color[0], color[1], color[2]));
            m.motion_slot = if mesh.poses.is_empty() {
                0
            } else {
                i as u32 + 1
            };
            m
        })
        .collect();
    Ok(Scene {
        meshes,
        transparent: true,
        radius,
        ..Scene::default()
    })
}

fn motion_rows(mesh: &Mesh, cam: Camera) -> Vec<(u32, MotionRows)> {
    mesh.poses
        .iter()
        .enumerate()
        .map(|(i, pose)| {
            let x = pose.turn([1., 0., 0.], cam.time);
            let y = pose.turn([0., 1., 0.], cam.time);
            let z = pose.turn([0., 0., 1.], cam.time);
            let t = pose.point([0.; 3], cam);
            (
                i as u32 + 1,
                std::array::from_fn(|r| [x[r], y[r], z[r], t[r]]),
            )
        })
        .collect()
}

pub(super) fn validate_mapping(mesh: &Mesh) -> Result<(), String> {
    for angle in [super::Angle::Top, super::Angle::Front, super::Angle::Iso] {
        let mut c = Camera::new(angle);
        c.pan = [0.17, -0.13];
        c.zoom = 1.8;
        c.time = 0.7;
        c.explode = 0.4;
        let gpu = camera(mesh, c);
        let screen = super::projector(mesh, c, RASTER_W, RASTER_H);
        let motions = motion_rows(mesh, c);
        for f in mesh.faces.iter().step_by((mesh.faces.len() / 100).max(1)) {
            for p in f.points {
                let moved = if let Some(pose) = mesh.poses.get(f.instance) {
                    let expected = pose.point(p, c);
                    let r = motions[f.instance].1;
                    let got: Point = std::array::from_fn(|i| {
                        r[i][0] * p[0] + r[i][1] * p[1] + r[i][2] * p[2] + r[i][3]
                    });
                    if got
                        .into_iter()
                        .zip(expected)
                        .any(|(a, b)| (a - b).abs() > mesh.span * 1e-5)
                    {
                        return Err("GPU motion mapping changed the assembly pose".into());
                    }
                    expected
                } else {
                    p
                };
                let q = screen(moved);
                let (x, y, _) = gpu
                    .to_screen(vec(moved), W as f64, H as f64, mesh.span as f64)
                    .ok_or("GPU camera projection failed")?;
                if (x / W as f64 - q[0] as f64 / RASTER_W as f64).abs() > 1e-5
                    || (y / H as f64 - q[1] as f64 / RASTER_H as f64).abs() > 1e-5
                {
                    return Err("GPU and CPU picking projection disagree".into());
                }
            }
        }
    }
    Ok(())
}

pub(super) struct Frame {
    pub(super) bgra: Vec<u8>,
    pub(super) adapter: String,
    pub(super) samples: u32,
    pub(super) millis: f64,
}

pub(super) fn render(mesh: &Mesh, c: Camera) -> Result<Frame, String> {
    let mut cache = mesh
        .gpu
        .lock()
        .map_err(|_| "GPU viewport state unavailable")?;
    if let Some(reason) = &cache.failure {
        return Err(reason.clone());
    }
    let result = render_inner(mesh, c, &mut cache);
    if let Err(reason) = &result {
        cache.sequence = None;
        cache.failure = Some(reason.clone());
    }
    result
}

fn render_inner(mesh: &Mesh, c: Camera, cache: &mut Cache) -> Result<Frame, String> {
    // Hardware only for the interactive viewport: do not silently call a software GPU driver
    // while claiming native speed. SolidCraft ranks discrete GPUs first.
    let start = Instant::now();
    let driver = capture::shared(Policy::Hardware).map_err(|e| e.to_string())?;
    if driver.samples() < 4 {
        return Err(format!(
            "GPU adapter {} does not support 4x MSAA",
            driver.adapter_name()
        ));
    }
    if cache.sequence.is_none() || cache.selected != c.picked {
        let scene = scene(mesh, c.picked)?;
        cache.sequence = Some(
            driver
                .begin_sequence_static(&scene, W, H)
                .map_err(|e| e.to_string())?,
        );
        cache.selected = c.picked;
    }
    // Reuse the actual upstream GPU buffers, depth/MSAA targets and staging readback during
    // camera moves and motion playback; only the camera and rigid motion table change.
    let mut rgba = cache
        .sequence
        .as_mut()
        .ok_or("GPU sequence unavailable")?
        .render(&camera(mesh, c), &motion_rows(mesh, c))
        .map_err(|e| e.to_string())?;
    if rgba.len() != W as usize * H as usize * 4 {
        return Err("GPU viewport returned an incomplete frame".into());
    }
    // Transparent MSAA resolve produces premultiplied edge coverage over black.
    // GPUI RenderImage accepts straight-alpha BGRA pixels.
    for p in rgba.chunks_exact_mut(4) {
        let a = p[3] as u16;
        if (1..255).contains(&a) {
            for c in 0..3 {
                p[c] = ((u16::from(p[c]) * 255 + a / 2) / a).min(255) as u8;
            }
        }
        p.swap(0, 2);
    }
    Ok(Frame {
        bgra: rgba,
        adapter: driver.adapter_name().to_string(),
        samples: driver.samples(),
        millis: start.elapsed().as_secs_f64() * 1000.,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mesh_preview::{Angle, Face, Pose, projector};
    fn sample() -> Mesh {
        Mesh {
            faces: vec![Face {
                instance: 0,
                normal: [0., 0., 1.],
                points: [[0., 0., 0.], [1., 0., 0.], [0., 1., 0.]],
                color: [100, 140, 180],
            }],
            poses: vec![Pose {
                pivot: [1., 2., 3.],
                travel: [1., 2., 3.],
                explode: [-2., 0., 2.],
                explode_path: vec![[0., 0., 0.], [0., 0., 2.], [-2., 0., 2.]],
                axis: b'Z',
                angle: 1.2,
            }],
            center: [1., 2., 3.],
            span: 5.,
            gpu: Default::default(),
        }
    }
    #[test]
    fn projection_matches_cpu_picking_for_every_orientation() {
        let mesh = sample();
        for angle in [Angle::Top, Angle::Front, Angle::Iso] {
            let mut c = Camera::new(angle);
            c.pan = [0.17, -0.13];
            c.zoom = 1.8;
            let gpu = camera(&mesh, c);
            for p in [[0., 0., 0.], [1., 2., 3.], [4., 1., -1.]] {
                let q = projector(&mesh, c, RASTER_W, RASTER_H)(p);
                let (x, y, _) = gpu
                    .to_screen(vec(p), W as f64, H as f64, mesh.span as f64)
                    .unwrap();
                assert!((x / W as f64 - q[0] as f64 / RASTER_W as f64).abs() < 1e-5);
                assert!((y / H as f64 - q[1] as f64 / RASTER_H as f64).abs() < 1e-5);
            }
        }
    }
    #[test]
    fn staged_explosion_follows_waypoints() {
        let mesh = sample();
        let p = &mesh.poses[0];
        assert_eq!(p.explosion_offset(0.), [0., 0., 0.]);
        assert_eq!(p.explosion_offset(0.25), [0., 0., 1.]);
        assert_eq!(p.explosion_offset(0.5), [0., 0., 2.]);
        assert_eq!(p.explosion_offset(0.75), [-1., 0., 2.]);
        assert_eq!(p.explosion_offset(1.), [-2., 0., 2.]);
    }
    #[test]
    fn motion_table_matches_cpu_instance_transform() {
        let mesh = sample();
        let mut c = Camera::new(Angle::Iso);
        c.time = 0.7;
        c.explode = 0.4;
        let rows = motion_rows(&mesh, c)[0].1;
        let p = [3., 4., 5.];
        let expected = mesh.poses[0].point(p, c);
        for i in 0..3 {
            let got = rows[i][0] * p[0] + rows[i][1] * p[1] + rows[i][2] * p[2] + rows[i][3];
            assert!((got - expected[i]).abs() < 1e-5);
        }
    }
}
