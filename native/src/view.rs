use crate::engine::{Result, read};
use eframe::{
    egui::*,
    egui_glow,
    glow::{self, HasContext},
};
use glam::{Mat4, Vec3};
use serde_json::Value;
use std::{
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
};
fn num(v: &Value) -> f32 {
    v.as_f64().unwrap_or_default() as f32
}
fn vec3(v: &Value) -> Vec3 {
    Vec3::new(num(&v[0]), num(&v[1]), num(&v[2]))
}
fn rotation(v: &Value, f: f32) -> Mat4 {
    let axis = match v["axis"].as_str() {
        Some("X") => Vec3::X,
        Some("Y") => Vec3::Y,
        _ => Vec3::Z,
    };
    Mat4::from_axis_angle(axis, num(&v["angle"]).to_radians() * f)
}
fn stl(file: &Path) -> Result<Vec<f32>> {
    let b = read(file, 32 << 20)?;
    if b.len() < 84
        || b.len() != 84 + 50 * u32::from_le_bytes(b[80..84].try_into().unwrap()) as usize
    {
        return Err("网格长度错误".into());
    }
    let mut out = Vec::with_capacity((b.len() - 84) / 50 * 18);
    for t in b[84..].chunks_exact(50) {
        let point = |i| {
            Vec3::from_array(std::array::from_fn(|j| {
                let k = i + j * 4;
                f32::from_le_bytes(t[k..k + 4].try_into().unwrap())
            }))
        };
        let (a, b, c) = (point(12), point(24), point(36));
        let normal = (b - a).cross(c - a).normalize_or_zero();
        for p in [a, b, c] {
            out.extend(p.to_array());
            out.extend(normal.to_array())
        }
    }
    Ok(out)
}
struct Mesh {
    data: Vec<f32>,
    color: Vec3,
}
pub struct Instance {
    pub name: String,
    part: usize,
    base: Mat4,
    explode: Vec3,
    explode_path: Vec<Vec3>,
    track: Value,
}
impl Instance {
    fn explosion_offset(&self, progress: f32) -> Vec3 {
        let t = progress.clamp(0., 1.);
        if self.explode_path.len() < 2 {
            return self.explode * t;
        }
        let u = t * (self.explode_path.len() - 1) as f32;
        let i = (u as usize).min(self.explode_path.len() - 2);
        self.explode_path[i].lerp(self.explode_path[i + 1], u - i as f32)
    }
    fn pose(&self, cam: &Camera) -> Mat4 {
        let pivot = vec3(&self.track["pivot"]);
        Mat4::from_translation(
            pivot + self.explosion_offset(cam.explode) + vec3(&self.track["travel"]) * cam.time,
        ) * rotation(&self.track, cam.time)
            * Mat4::from_translation(-pivot)
            * self.base
    }
}
pub struct Scene {
    meshes: Arc<Vec<Mesh>>,
    pub instances: Vec<Instance>,
    center: Vec3,
    span: f32,
    id: u64,
}
impl Scene {
    pub fn new(dir: &Path, model: &Value, info: &Value) -> Result<Self> {
        let mut meshes = vec![];
        let bom = info["bom"].as_array().ok_or("缺少明细表")?;
        for (i, p) in bom.iter().enumerate() {
            let c = Color32::from_hex(p["color"].as_str().unwrap_or_default())
                .unwrap_or(Color32::from_rgb(115, 144, 196));
            meshes.push(Mesh {
                data: stl(&dir.join(format!("part{i}.stl")))?,
                color: Vec3::new(c.r() as f32, c.g() as f32, c.b() as f32) / 255.,
            });
        }
        let mut instances = vec![];
        for (i, v) in model["instances"]
            .as_array()
            .ok_or("缺少装配数据")?
            .iter()
            .enumerate()
        {
            let part = bom
                .iter()
                .position(|p| p["id"] == v["part"])
                .ok_or("缺少零件")?;
            let track = model["motion"]["tracks"]
                .as_array()
                .and_then(|a| a.iter().find(|t| t["index"] == i))
                .cloned()
                .unwrap_or_default();
            instances.push(Instance {
                part,
                name: bom[part]["name"].as_str().unwrap_or_default().to_string(),
                base: Mat4::from_translation(vec3(&v["at"])) * rotation(v, 1.),
                explode: vec3(&v["explode"]),
                explode_path: v["explodePath"]
                    .as_array()
                    .map(|p| p.iter().map(vec3).collect())
                    .unwrap_or_default(),
                track,
            });
        }
        static NEXT: AtomicU64 = AtomicU64::new(1);
        Ok(Self {
            meshes: Arc::new(meshes),
            instances,
            center: (vec3(&info["bounds"][0]) + vec3(&info["bounds"][1])) * 0.5,
            span: vec3(&info["size"]).length().max(0.01),
            id: NEXT.fetch_add(1, Ordering::Relaxed),
        })
    }
    pub fn can_explode(&self) -> bool {
        self.instances
            .iter()
            .any(|x| x.explode != Vec3::ZERO || x.explode_path.iter().any(|p| *p != Vec3::ZERO))
    }
}
pub struct Camera {
    pub yaw: f32,
    pub pitch: f32,
    pub zoom: f32,
    pub pan: Vec2,
    pub explode: f32,
    pub time: f32,
    pub play: bool,
}
impl Default for Camera {
    fn default() -> Self {
        Self {
            yaw: 0.62,
            pitch: 0.56,
            zoom: 1.,
            pan: Vec2::ZERO,
            explode: 0.,
            time: 0.,
            play: false,
        }
    }
}
impl Camera {
    pub fn drag(&mut self, response: &Response, sheet: bool) {
        if response.dragged_by(PointerButton::Secondary)
            || response.dragged_by(PointerButton::Middle)
            || (sheet && response.dragged())
        {
            self.pan += response.drag_delta()
        } else if response.dragged() {
            self.yaw -= response.drag_delta().x * 0.008;
            self.pitch = (self.pitch + response.drag_delta().y * 0.008).clamp(-1.57, 1.57)
        }
        if response.hovered() {
            let delta = response.ctx.input(|i| i.smooth_scroll_delta.y);
            if delta != 0. {
                let zoom = (self.zoom * (delta * 0.003).exp()).clamp(0.12, 20.);
                let pos =
                    response.hover_pos().unwrap_or(response.rect.center()) - response.rect.center();
                self.pan = pos + (self.pan - pos) * (zoom / self.zoom);
                self.zoom = zoom;
            }
            if response.double_clicked() {
                *self = Self::default()
            }
        }
    }
    pub fn draw(
        &mut self,
        ui: &mut Ui,
        scene: &Scene,
        gpu: Arc<Mutex<Gpu>>,
        selection: &mut Option<usize>,
    ) {
        let (rect, response) = ui.allocate_exact_size(ui.available_size(), Sense::click_and_drag());
        self.drag(&response, false);
        if self.play {
            self.time = (self.time + ui.input(|i| i.stable_dt).min(0.05) * 0.18).min(1.);
            self.play = self.time < 1.;
            ui.ctx().request_repaint()
        }
        let (s, c) = self.yaw.sin_cos();
        let (u, v) = self.pitch.sin_cos();
        let view = Mat4::look_at_rh(
            Vec3::new(s * v, -c * v, u) * scene.span * 4.,
            Vec3::ZERO,
            Vec3::Z,
        ) * Mat4::from_translation(-scene.center);
        let w = rect.width();
        let h = rect.height();
        let k = (scene.span
            + 1.5
                * scene
                    .instances
                    .iter()
                    .map(|i| i.explosion_offset(self.explode).length())
                    .fold(0., f32::max))
            * 0.62
            / self.zoom
            / w.min(h * 1.42);
        let proj = Mat4::from_translation(Vec3::new(2. * self.pan.x / w, -2. * self.pan.y / h, 0.))
            * Mat4::orthographic_rh_gl(
                -k * w,
                k * w,
                -k * h,
                k * h,
                -scene.span * 50.,
                scene.span * 50.,
            );
        let matrices = scene
            .instances
            .iter()
            .map(|i| (i.part, view * i.pose(self)))
            .collect::<Vec<_>>();
        if response.clicked()
            && let Some(p) = response.interact_pointer_pos()
        {
            let pt = p - rect.center();
            let mut best = 1.;
            *selection = None;
            for (i, (part, mv)) in matrices.iter().enumerate() {
                let inv = (proj * *mv).inverse();
                let o = inv.project_point3(Vec3::new(2. * pt.x / w, -2. * pt.y / h, 0.));
                let d = inv.transform_vector3(Vec3::Z);
                for t in scene.meshes[*part].data.chunks_exact(18) {
                    let a = Vec3::from_slice(t);
                    let e = Vec3::from_slice(&t[6..]) - a;
                    let f = Vec3::from_slice(&t[12..]) - a;
                    let h = d.cross(f);
                    let det = e.dot(h);
                    if det.abs() < 1e-9 {
                        continue;
                    }
                    let r = o - a;
                    let u = r.dot(h) / det;
                    let q = r.cross(e);
                    let v = d.dot(q) / det;
                    let z = f.dot(q) / det;
                    if u >= 0. && v >= 0. && u + v <= 1. && z < best {
                        best = z;
                        *selection = Some(i)
                    }
                }
            }
        }
        let chosen = *selection;
        let id = scene.id;
        let meshes = scene.meshes.clone();
        ui.painter().add(PaintCallback {
            rect,
            callback: Arc::new(egui_glow::CallbackFn::new(move |_, p| {
                let gl = p.gl();
                let mut gpu = gpu.lock().unwrap();
                // The eframe callback runs with the window's GL context current.
                unsafe { gpu.draw(gl, id, &meshes, &matrices, proj, chosen) }
            })),
        });
    }
}
pub struct Gpu {
    program: glow::Program,
    vao: glow::VertexArray,
    buffer: glow::Buffer,
    id: u64,
    offsets: Vec<i32>,
}
impl Gpu {
    pub fn init(gl: &glow::Context) -> Result<Self> {
        unsafe {
            let program = gl.create_program()?;
            for (stage, source) in [
                (glow::VERTEX_SHADER, include_str!("model.vert")),
                (glow::FRAGMENT_SHADER, include_str!("model.frag")),
            ] {
                let shader = gl.create_shader(stage)?;
                gl.shader_source(shader, source);
                gl.compile_shader(shader);
                if !gl.get_shader_compile_status(shader) {
                    return Err(gl.get_shader_info_log(shader));
                }
                gl.attach_shader(program, shader);
                gl.delete_shader(shader);
            }
            gl.bind_attrib_location(program, 0, "position");
            gl.bind_attrib_location(program, 1, "normal");
            gl.link_program(program);
            if !gl.get_program_link_status(program) {
                return Err(gl.get_program_info_log(program));
            }
            Ok(Self {
                program,
                vao: gl.create_vertex_array()?,
                buffer: gl.create_buffer()?,
                id: 0,
                offsets: vec![],
            })
        }
    }
    pub fn destroy(&self, gl: &glow::Context) {
        unsafe {
            gl.delete_buffer(self.buffer);
            gl.delete_vertex_array(self.vao);
            gl.delete_program(self.program)
        }
    }
    unsafe fn draw(
        &mut self,
        gl: &glow::Context,
        id: u64,
        meshes: &[Mesh],
        matrices: &[(usize, Mat4)],
        proj: Mat4,
        chosen: Option<usize>,
    ) {
        unsafe {
            gl.enable(glow::DEPTH_TEST);
            gl.depth_mask(true);
            gl.clear_depth_f32(1.);
            gl.clear(glow::DEPTH_BUFFER_BIT);
            gl.disable(glow::BLEND);
            gl.use_program(Some(self.program));
            gl.bind_vertex_array(Some(self.vao));
            gl.bind_buffer(glow::ARRAY_BUFFER, Some(self.buffer));
            if id != self.id {
                self.id = id;
                self.offsets.clear();
                let size: usize = meshes.iter().map(|m| m.data.len() * 4).sum();
                gl.buffer_data_size(glow::ARRAY_BUFFER, size as i32, glow::STATIC_DRAW);
                let mut offset = 0;
                for m in meshes {
                    self.offsets.push(offset / 24);
                    gl.buffer_sub_data_u8_slice(
                        glow::ARRAY_BUFFER,
                        offset,
                        bytemuck::cast_slice(&m.data),
                    );
                    offset += m.data.len() as i32 * 4
                }
                for i in 0..2 {
                    gl.enable_vertex_attrib_array(i);
                    gl.vertex_attrib_pointer_f32(i, 3, glow::FLOAT, false, 24, i as i32 * 12)
                }
            }
            let loc = |name: &str| gl.get_uniform_location(self.program, name);
            gl.uniform_matrix_4_f32_slice(loc("projection").as_ref(), false, &proj.to_cols_array());
            let model = loc("model");
            let color = loc("color");
            for (i, (part, matrix)) in matrices.iter().enumerate() {
                let mesh = &meshes[*part];
                let c = if Some(i) == chosen {
                    Vec3::new(0.21, 0.52, 1.)
                } else {
                    mesh.color
                };
                gl.uniform_3_f32_slice(color.as_ref(), &c.to_array());
                gl.uniform_matrix_4_f32_slice(model.as_ref(), false, &matrix.to_cols_array());
                gl.draw_arrays(
                    glow::TRIANGLES,
                    self.offsets[*part],
                    mesh.data.len() as i32 / 6,
                );
            }
            gl.disable(glow::DEPTH_TEST);
            gl.enable(glow::BLEND);
            gl.bind_vertex_array(None);
            gl.use_program(None);
        }
    }
}
pub fn sheet(ui: &mut Ui, cam: &mut Camera, data: &Value) {
    let (r, response) = ui.allocate_exact_size(ui.available_size(), Sense::click_and_drag());
    cam.drag(&response, true);
    let p = ui.painter_at(r);
    let vb = &data["viewBox"];
    let scale = ((r.width() - 60.) / num(&vb[2])).min((r.height() - 46.) / num(&vb[3])) * cam.zoom;
    let paper =
        Rect::from_center_size(r.center() + cam.pan, vec2(num(&vb[2]), num(&vb[3])) * scale);
    p.rect_filled(
        paper.translate(vec2(1., 3.)),
        1.,
        Color32::from_black_alpha(18),
    );
    p.rect_filled(paper, 1., Color32::WHITE);
    let xy = |x: f32, y: f32| paper.left_bottom() + vec2(x - num(&vb[0]), num(&vb[1]) - y) * scale;
    for v in data["preview"].as_array().into_iter().flatten() {
        let layer = v[0].as_str().unwrap_or_default();
        let c = match layer {
            "HIDDEN" => Color32::from_rgb(151, 166, 187),
            "DIM" | "CENTER" => Color32::from_rgb(69, 100, 183),
            "ISO" => Color32::from_rgb(88, 111, 151),
            _ => Color32::from_rgb(33, 49, 77),
        };
        let width = match layer {
            "VISIBLE" => 0.38,
            "FRAME" => 0.27,
            _ => 0.19,
        };
        let stroke = Stroke::new((width * scale).clamp(0.8, 3.), c);
        let origin = xy(num(&v[2]), num(&v[3]));
        let a = num(&v[4]) * scale;
        match v[1].as_str() {
            Some("L") => {
                let line = [origin, xy(num(&v[4]), num(&v[5]))];
                if layer == "HIDDEN" {
                    p.extend(Shape::dashed_line(
                        &line,
                        stroke,
                        (scale * 2.).max(2.),
                        scale.max(1.),
                    ));
                } else {
                    p.line_segment(line, stroke);
                }
            }
            Some("C") => {
                p.circle_stroke(origin, a, stroke);
            }
            Some("A") => {
                let start = num(&v[5]);
                let delta = (num(&v[6]) - start).rem_euclid(360.);
                let n = (delta.to_radians() * a / 3.).clamp(6., 180.) as i32;
                let pts = (0..=n)
                    .map(|i| {
                        let t = (start + delta * i as f32 / n as f32).to_radians();
                        origin + vec2(t.cos(), -t.sin()) * a
                    })
                    .collect();
                p.line(pts, stroke);
            }
            Some("T") => {
                p.text(
                    origin,
                    Align2::LEFT_BOTTOM,
                    v[5].as_str().unwrap_or_default(),
                    FontId::proportional((a * 1.17).clamp(4., 100.)),
                    c,
                );
            }
            _ => {}
        }
    }
}
