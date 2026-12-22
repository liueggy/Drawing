use serde_json::Value;
use std::{fs, path::Path};
#[cfg(feature = "gpu-viewport")]
mod gpu;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Angle {
    Front,
    Top,
    Iso,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Camera {
    pub yaw: f32,
    pub pitch: f32,
    pub zoom: f32,
    pub pan: [f32; 2],
    pub time: f32,
    pub explode: f32,
    pub picked: Option<usize>,
}
impl Camera {
    pub fn new(angle: Angle) -> Self {
        let (yaw, pitch) = match angle {
            Angle::Front => (0., 0.),
            Angle::Top => (0., std::f32::consts::FRAC_PI_2),
            Angle::Iso => (0.62, 0.56),
        };
        Self {
            yaw,
            pitch,
            zoom: 1.,
            pan: [0.; 2],
            time: 0.,
            explode: 0.,
            picked: None,
        }
    }
    pub fn orbit(&mut self, x: f32, y: f32) {
        self.yaw = (self.yaw - 0.008 * x).rem_euclid(std::f32::consts::TAU);
        self.pitch = (self.pitch + 0.008 * y).clamp(-1.57, 1.57);
    }
    pub fn magnify(&mut self, y: f32) {
        self.zoom = (self.zoom * (y * 0.003).exp()).clamp(0.12, 20.);
    }
}

pub(crate) struct LiveFrame {
    pub(crate) pixels: Vec<u8>,
    pub(crate) width: u32,
    pub(crate) height: u32,
    pub(crate) label: String,
    pub(crate) details: String,
}

pub(crate) struct Mesh {
    faces: Vec<Face>,
    poses: Vec<Pose>,
    center: Point,
    span: f32,
    #[cfg(feature = "gpu-viewport")]
    gpu: std::sync::Mutex<gpu::Cache>,
}
struct Pose {
    pivot: Point,
    travel: Point,
    explode: Point,
    explode_path: Vec<Point>,
    axis: u8,
    angle: f32,
}
impl Pose {
    fn turn(&self, [x, y, z]: Point, time: f32) -> Point {
        let (s, c) = (self.angle * time).sin_cos();
        match self.axis {
            b'X' => [x, y * c - z * s, y * s + z * c],
            b'Y' => [x * c + z * s, y, z * c - x * s],
            _ => [x * c - y * s, x * s + y * c, z],
        }
    }
    fn explosion_offset(&self, progress: f32) -> Point {
        let t = progress.clamp(0., 1.);
        if self.explode_path.len() < 2 {
            return self.explode.map(|x| x * t);
        }
        let u = t * (self.explode_path.len() - 1) as f32;
        let i = (u as usize).min(self.explode_path.len() - 2);
        let f = u - i as f32;
        std::array::from_fn(|j| {
            self.explode_path[i][j] + f * (self.explode_path[i + 1][j] - self.explode_path[i][j])
        })
    }
    fn point(&self, p: Point, cam: Camera) -> Point {
        let p = self.turn(std::array::from_fn(|i| p[i] - self.pivot[i]), cam.time);
        let offset = self.explosion_offset(cam.explode);
        std::array::from_fn(|i| p[i] + self.pivot[i] + self.travel[i] * cam.time + offset[i])
    }
}
fn vector(v: &Value) -> Point {
    std::array::from_fn(|i| v[i].as_f64().unwrap_or(0.) as f32)
}

impl Mesh {
    pub(crate) fn read(root: &Path, model: &Value, report: &Value) -> Result<Self, String> {
        let posed = assembly(root, model, report);
        let (faces, poses) = posed
            .or_else(|| fallback(root).map(|f| (f, Vec::new())))
            .ok_or("无法读取实体网格。")?;
        let lo = vector(&report["bounds"][0]);
        let hi = vector(&report["bounds"][1]);
        let center = std::array::from_fn(|i| (lo[i] + hi[i]) * 0.5);
        let dims = vector(&report["size"]);
        let span = dot(dims, dims).sqrt().max(0.01);
        Ok(Self {
            faces,
            poses,
            center,
            span,
            #[cfg(feature = "gpu-viewport")]
            gpu: Default::default(),
        })
    }
    fn view_span(&self, cam: Camera) -> f32 {
        if cam.explode == 0. || !self.poses.iter().any(|p| p.explode_path.len() >= 2) {
            return self.span;
        }
        let max_offset = self
            .poses
            .iter()
            .map(|pose| {
                let v = pose.explosion_offset(cam.explode);
                dot(v, v).sqrt()
            })
            .fold(0., f32::max);
        self.span + 1.5 * max_offset
    }
    pub(crate) fn pixels(&self, camera: Camera, settled: bool) -> Result<Vec<u8>, String> {
        let mut bitmap = render_frame(self, camera, RASTER_W, RASTER_H, settled)?;
        // RenderImage takes BGRA straight alpha; tiny-skia stores premultiplied RGBA.
        for pixel in bitmap.data_mut().chunks_exact_mut(4) {
            if (1..255).contains(&pixel[3]) {
                let a = pixel[3] as u16;
                for c in 0..3 {
                    pixel[c] = ((pixel[c] as u16 * 255 + a / 2) / a).min(255) as u8;
                }
            }
            pixel.swap(0, 2);
        }
        Ok(bitmap.take())
    }
    pub(crate) fn live_pixels(&self, camera: Camera, settled: bool) -> Result<LiveFrame, String> {
        #[cfg(feature = "gpu-viewport")]
        let reason = match std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            gpu::render(self, camera)
        }))
        .unwrap_or_else(|_| Err("GPU viewport initialization or rendering panicked".into()))
        {
            Ok(frame) => {
                return Ok(LiveFrame {
                    pixels: frame.bgra,
                    width: gpu::W,
                    height: gpu::H,
                    label: format!("GPU · {}× MSAA", frame.samples),
                    details: format!("SolidCraft | {} | {:.1} ms", frame.adapter, frame.millis),
                });
            }
            Err(reason) => reason,
        };
        #[cfg(not(feature = "gpu-viewport"))]
        let reason = "GPU viewport disabled at build time".to_string();
        Ok(LiveFrame {
            pixels: self.pixels(camera, settled)?,
            width: RASTER_W as u32,
            height: RASTER_H as u32,
            label: "CPU 兼容模式".into(),
            details: reason,
        })
    }
    #[cfg(feature = "gpu-viewport")]
    pub(crate) fn validate_gpu_mapping(&self) -> Result<(), String> {
        gpu::validate_mapping(self)
    }
    #[cfg(feature = "gpu-viewport")]
    pub(crate) fn verify_gpu(&self, camera: Camera) -> Result<(Vec<u8>, String, u32, f64), String> {
        let f = gpu::render(self, camera)?;
        Ok((f.bgra, f.adapter, f.samples, f.millis))
    }
    pub(crate) fn preview(&self, camera: Camera) -> Result<Vec<u8>, String> {
        render_frame(self, camera, RASTER_W, RASTER_H, true)?
            .encode_png()
            .map_err(|_| "无法编码视口预览。".into())
    }
    pub(crate) fn pick(&self, cam: Camera, nx: f32, ny: f32) -> Option<usize> {
        if self.poses.is_empty() || !(0. ..=1.).contains(&nx) || !(0. ..=1.).contains(&ny) {
            return None;
        }
        let screen = projector(self, cam, RASTER_W, RASTER_H);
        let x = nx * RASTER_W as f32;
        let y = ny * RASTER_H as f32;
        let mut best = f32::NEG_INFINITY;
        let mut picked = None;
        for f in &self.faces {
            let pose = self.poses.get(f.instance);
            let [a, b, c] = f
                .points
                .map(|p| screen(pose.map_or(p, |v| v.point(p, cam))));
            let area = edge(a, b, c[0], c[1]);
            if area.abs() < 1e-4 {
                continue;
            }
            let u = edge(b, c, x, y) / area;
            let v = edge(c, a, x, y) / area;
            let t = 1. - u - v;
            if u >= 0. && v >= 0. && t >= 0. {
                let z = u * a[2] + v * b[2] + t * c[2];
                if z > best {
                    best = z;
                    picked = Some(f.instance);
                }
            }
        }
        picked
    }

    pub(crate) fn save_initial(&self, root: &Path) -> Result<(), String> {
        for angle in [Angle::Iso, Angle::Front, Angle::Top] {
            render_frame(self, Camera::new(angle), 1000, 720, true)?
                .save_png(root.join(name(angle)))
                .map_err(|_| "无法保存实体预览。")?;
        }
        Ok(())
    }
}

fn fallback(root: &Path) -> Option<Vec<Face>> {
    let file = root.join("model.stl");
    if !fs::metadata(&file).is_ok_and(|m| m.is_file() && m.len() <= 15_000_084) {
        return None;
    }
    parse(&fs::read(file).ok()?)
}

fn assembly(root: &Path, model: &Value, report: &Value) -> Option<(Vec<Face>, Vec<Pose>)> {
    let bom = report["bom"].as_array()?;
    let instances = model["instances"].as_array()?;
    if bom.len() > 128 || instances.len() > 200 {
        return None;
    }
    let mut parts = Vec::new();
    let mut cached_faces = 0;
    for (index, part) in bom.iter().enumerate() {
        let file = root.join(format!("part{index}.stl"));
        if !fs::metadata(&file).is_ok_and(|m| m.is_file() && m.len() <= 15_000_084) {
            return None;
        }
        let mut faces = parse(&fs::read(file).ok()?)?;
        cached_faces += faces.len();
        if cached_faces > 300000 {
            return None;
        }
        let color = part["color"]
            .as_str()
            .and_then(|v| u32::from_str_radix(v.trim_start_matches('#'), 16).ok())
            .map(|v| [(v >> 16) as u8, (v >> 8) as u8, v as u8])
            .unwrap_or([115, 144, 196]);
        for f in &mut faces {
            f.color = color;
        }
        parts.push(faces);
    }
    let mut posed = Vec::new();
    let mut poses = Vec::with_capacity(instances.len());
    for (instance_id, instance) in instances.iter().enumerate() {
        let track = model["motion"]["tracks"]
            .as_array()
            .and_then(|a| {
                a.iter()
                    .find(|t| t["index"].as_u64() == Some(instance_id as u64))
            })
            .unwrap_or(&Value::Null);
        poses.push(Pose {
            pivot: vector(&track["pivot"]),
            travel: vector(&track["travel"]),
            explode: vector(&instance["explode"]),
            explode_path: instance["explodePath"]
                .as_array()
                .map(|p| p.iter().map(vector).collect())
                .unwrap_or_default(),
            axis: track["axis"]
                .as_str()
                .and_then(|s| s.bytes().next())
                .unwrap_or(b'Z'),
            angle: (track["angle"].as_f64().unwrap_or(0.) as f32).to_radians(),
        });
        let index = bom.iter().position(|p| p["id"] == instance["part"])?;
        let mesh = &parts[index];
        if posed.len() + mesh.len() > 300000 {
            return None;
        }
        let (sin, cos) = (instance["angle"].as_f64().unwrap_or(0.0) as f32)
            .to_radians()
            .sin_cos();
        let axis = instance["axis"].as_str().unwrap_or("Z");
        let at: Point = std::array::from_fn(|j| instance["at"][j].as_f64().unwrap_or(0.0) as f32);
        let rotate = |[x, y, z]: Point| match axis {
            "X" => [x, y * cos - z * sin, y * sin + z * cos],
            "Y" => [x * cos + z * sin, y, z * cos - x * sin],
            _ => [x * cos - y * sin, x * sin + y * cos, z],
        };
        for f in mesh {
            posed.push(Face {
                normal: rotate(f.normal),
                instance: instance_id,
                color: f.color,
                points: f.points.map(|p| {
                    let v = rotate(p);
                    std::array::from_fn(|j| v[j] + at[j])
                }),
            });
        }
    }
    (!posed.is_empty()).then_some((posed, poses))
}

pub(crate) fn name(angle: Angle) -> &'static str {
    match angle {
        Angle::Iso => "mesh-iso.png",
        Angle::Front => "mesh-front.png",
        Angle::Top => "mesh-top.png",
    }
}
pub(crate) const RASTER_W: usize = 800;
pub(crate) const RASTER_H: usize = 576;
const MAX_AA_FACES: usize = 72_000;
type Point = [f32; 3];
struct Face {
    instance: usize,
    normal: Point,
    points: [Point; 3],
    color: [u8; 3],
}
fn parse(bytes: &[u8]) -> Option<Vec<Face>> {
    let count = u32::from_le_bytes(bytes.get(80..84)?.try_into().ok()?) as usize;
    if count == 0 || count > 300000 || bytes.len() != 84 + count * 50 {
        return None;
    }
    let vector = |record: &[u8], offset: usize| -> Point {
        std::array::from_fn(|k| {
            let i = offset + k * 4;
            f32::from_le_bytes(record[i..i + 4].try_into().expect("STL triangle record"))
        })
    };
    let mut faces = Vec::with_capacity(count);
    for r in bytes[84..].chunks_exact(50) {
        let p = [vector(r, 12), vector(r, 24), vector(r, 36)];
        if p.iter()
            .flatten()
            .any(|x| !x.is_finite() || x.abs() > 1.0e7)
        {
            return None;
        }
        let u: Point = std::array::from_fn(|i| p[1][i] - p[0][i]);
        let v: Point = std::array::from_fn(|i| p[2][i] - p[0][i]);
        let geometric = [
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
        ];
        if dot(geometric, geometric) <= 1e-20 {
            continue;
        }
        let stored = vector(r, 0);
        let normal = if dot(stored, stored).is_finite() && dot(stored, stored) > 1e-12 {
            stored
        } else {
            geometric
        };
        faces.push(Face {
            normal,
            instance: 0,
            points: p,
            color: [115, 144, 196],
        });
    }
    (!faces.is_empty()).then_some(faces)
}

fn dot(a: Point, b: Point) -> f32 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
fn edge(a: Point, b: Point, x: f32, y: f32) -> f32 {
    (x - a[0]) * (b[1] - a[1]) - (y - a[1]) * (b[0] - a[0])
}
fn projector(mesh: &Mesh, cam: Camera, w: usize, h: usize) -> impl Fn(Point) -> Point + '_ {
    let (s, c) = cam.yaw.sin_cos();
    let (u, v) = cam.pitch.sin_cos();
    let basis = [[c, s, 0.], [-s * u, c * u, v], [s * v, -c * v, u]];
    let zoom = (w as f32).min(h as f32 * 1.42) * cam.zoom / (1.24 * mesh.view_span(cam));
    move |p: Point| {
        let p = std::array::from_fn(|i| p[i] - mesh.center[i]);
        [
            w as f32 * (0.5 + cam.pan[0]) + dot(p, basis[0]) * zoom,
            h as f32 * (0.5 + cam.pan[1]) - dot(p, basis[1]) * zoom,
            dot(p, basis[2]),
        ]
    }
}
fn render_frame(
    mesh: &Mesh,
    cam: Camera,
    w: usize,
    h: usize,
    settled: bool,
) -> Result<resvg::tiny_skia::Pixmap, String> {
    if !settled || mesh.faces.len() > MAX_AA_FACES || cam.zoom > 2.5 {
        return render(mesh, cam, w, h);
    }
    let high = render(mesh, cam, w * 2, h * 2)?;
    let mut low = resvg::tiny_skia::Pixmap::new(w as u32, h as u32).ok_or("无法分配视口预览。")?;
    for (y, row) in low.data_mut().chunks_exact_mut(w * 4).enumerate() {
        let top = y * w * 16;
        let bottom = top + w * 8;
        for (x, p) in row.chunks_exact_mut(4).enumerate() {
            let k = x * 8;
            for c in 0..4 {
                let j = k + c;
                p[c] = ((high.data()[top + j] as u16
                    + high.data()[top + j + 4] as u16
                    + high.data()[bottom + j] as u16
                    + high.data()[bottom + j + 4] as u16
                    + 2)
                    / 4) as u8;
            }
        }
    }
    Ok(low)
}
fn render(
    mesh: &Mesh,
    cam: Camera,
    w: usize,
    h: usize,
) -> Result<resvg::tiny_skia::Pixmap, String> {
    let screen = projector(mesh, cam, w, h);
    let mut bitmap =
        resvg::tiny_skia::Pixmap::new(w as u32, h as u32).ok_or("无法分配视口预览。")?;
    let buf = bitmap.data_mut();
    let mut depth = vec![f32::NEG_INFINITY; w * h];
    for f in &mesh.faces {
        let pose = mesh.poses.get(f.instance);
        let [a, b, c] = f
            .points
            .map(|p| screen(pose.map_or(p, |v| v.point(p, cam))));
        let normal = pose.map_or(f.normal, |v| v.turn(f.normal, cam.time));
        let area = edge(a, b, c[0], c[1]);
        if area.abs() < 1e-4 {
            continue;
        }
        let x0 = a[0].min(b[0]).min(c[0]).floor().clamp(0., w as f32 - 1.) as usize;
        let x1 = a[0].max(b[0]).max(c[0]).ceil().clamp(0., w as f32 - 1.) as usize;
        let y0 = a[1].min(b[1]).min(c[1]).floor().clamp(0., h as f32 - 1.) as usize;
        let y1 = a[1].max(b[1]).max(c[1]).ceil().clamp(0., h as f32 - 1.) as usize;
        let n = dot(normal, normal).sqrt().max(1e-5);
        let key = (dot(normal, [-0.31, -0.42, 0.85]) / n).clamp(0., 1.);
        let fill = (dot(normal, [0.72, 0.43, 0.55]) / n).clamp(0., 1.);
        let shade = (0.66 + 0.39 * key + 0.19 * fill).min(1.12);
        let color = if cam.picked == Some(f.instance) {
            [65, 115, 231]
        } else {
            f.color
        };
        let rgba = [
            (color[0] as f32 * shade).round() as u8,
            (color[1] as f32 * shade).round() as u8,
            (color[2] as f32 * shade).round() as u8,
            255,
        ];
        for y in y0..=y1 {
            for x in x0..=x1 {
                let xf = x as f32 + 0.5;
                let yf = y as f32 + 0.5;
                let u = edge(b, c, xf, yf) / area;
                let v = edge(c, a, xf, yf) / area;
                let t = 1. - u - v;
                if u < -1e-4 || v < -1e-4 || t < -1e-4 {
                    continue;
                }
                let z = u * a[2] + v * b[2] + t * c[2];
                let ix = y * w + x;
                if z > depth[ix] {
                    depth[ix] = z;
                    buf[ix * 4..ix * 4 + 4].copy_from_slice(&rgba);
                }
            }
        }
    }
    Ok(bitmap)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn alpha_is_smoothed_only_when_the_view_stops() {
        let mesh = Mesh {
            faces: vec![Face {
                instance: 0,
                normal: [0., 0., 1.],
                color: [91, 121, 176],
                points: [[-1., -1., 0.], [1., -0.4, 0.], [0.6, 1., 0.]],
            }],
            poses: vec![],
            center: [0.; 3],
            span: 3.,
            #[cfg(feature = "gpu-viewport")]
            gpu: Default::default(),
        };
        let cam = Camera::new(Angle::Top);
        let moving = mesh.pixels(cam, false).unwrap();
        let settled = mesh.pixels(cam, true).unwrap();
        assert_eq!(moving.len(), RASTER_W * RASTER_H * 4);
        assert_eq!(moving.len(), settled.len());
        assert!(moving.chunks_exact(4).all(|x| matches!(x[3], 0 | 255)));
        assert!(settled.chunks_exact(4).any(|x| (1..255).contains(&x[3])));
        assert_eq!(&settled[..4], &[0, 0, 0, 0]);
    }
    #[test]
    fn camera_moves_without_invalid_angles_or_zoom() {
        let mut cam = Camera::new(Angle::Iso);
        cam.orbit(91., 3900.);
        assert!(cam.yaw.is_finite() && cam.pitch <= 1.57);
        cam.magnify(90000.);
        assert_eq!(cam.zoom, 20.);
        cam.magnify(-90000.);
        assert_eq!(cam.zoom, 0.12);
    }
    #[test]
    fn refuses_missing_triangles() {
        assert!(parse(&[0; 84]).is_none());
    }
}
