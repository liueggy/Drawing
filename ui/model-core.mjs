import {
  setOC,
  draw,
  makeCylinder,
  drawRoundedRectangle,
  makeCompound,
  measureVolume,
  drawProjection,
  ProjectionCamera,
} from 'replicad'
import { assemblySTEP } from './assembly-step.mjs'
const ok = (v, msg = '特征参数无效') => {
  if (!v) throw Error(msg)
}
const coord = (n) => Number.isFinite(n) && Math.abs(n) <= 10000
const pos = (n) => coord(n) && n >= 0.01
const list = (a, n, p = coord) => Array.isArray(a) && a.length === n && a.every(p)
const fields = (o, keys) =>
  ok(
    o &&
      typeof o === 'object' &&
      !Array.isArray(o) &&
      Object.keys(o).every((k) => keys.split(' ').includes(k)),
    '存在未知字段',
  )
const label = (s) => typeof s === 'string' && /^[^\x00-\x1f]{1,48}$/.test(s) && s.trim()
function pose(p) {
  ok(
    list(p.at ?? [0, 0, 0], 3) && coord(p.angle ?? 0) && ['X', 'Y', 'Z'].includes(p.axis ?? 'Z'),
    '位置或旋转参数无效',
  )
}
function place(s, p) {
  if (p.angle) s = s.rotate(p.angle, [0, 0, 0], p.axis || 'Z')
  if (p.at) s = s.translate(p.at)
  return s
}
function pattern(p) {
  if (p === undefined) return [[0, 0, 0]]
  if (p.grid) {
    fields(p, 'grid pitch')
    ok(list(p.grid, 2, (x) => Number.isInteger(x) && x > 0 && x <= 24) && list(p.pitch, 2))
    const [nx, ny] = p.grid
    ok(nx * ny <= 48)
    return Array.from({ length: nx * ny }, (_, i) => [
      (i % nx) * p.pitch[0],
      Math.floor(i / nx) * p.pitch[1],
      0,
    ])
  }
  fields(p, 'count radius')
  ok(Number.isInteger(p.count) && p.count >= 2 && p.count <= 48 && pos(p.radius))
  return Array.from({ length: p.count }, (_, i) => {
    const a = (2 * Math.PI * i) / p.count
    return [p.radius * Math.cos(a), p.radius * Math.sin(a), 0]
  })
}
function primitive(f) {
  pose(f)
  const keys = 'op at axis angle shape pattern '
  if (f.shape === 'box') {
    fields(f, keys + 'size radius')
    ok(
      list(f.size, 3, pos) &&
        coord(f.radius ?? 0) &&
        (f.radius ?? 0) >= 0 &&
        (f.radius ?? 0) * 2 < Math.min(...f.size.slice(0, 2)),
    )
    return drawRoundedRectangle(f.size[0], f.size[1], f.radius || 0)
      .sketchOnPlane('XY')
      .extrude(f.size[2])
  }
  if (f.shape === 'cylinder') {
    fields(f, keys + 'radius height')
    ok(pos(f.radius) && pos(f.height))
    return makeCylinder(f.radius, f.height)
  }
  const rev = f.shape === 'revolve'
  fields(f, keys + (rev ? 'points' : 'points height'))
  ok(rev || (f.shape === 'extrude' && pos(f.height)), '未知轮廓或拉伸高度无效')
  ok(
    Array.isArray(f.points) &&
      f.points.length >= 3 &&
      f.points.length <= 64 &&
      f.points.every((p) => list(p, 2) && (!rev || p[0] >= 0)),
  )
  let line = draw(f.points[0])
  for (const p of f.points.slice(1)) line = line.lineTo(p)
  const sketch = line.close().sketchOnPlane(rev ? 'XZ' : 'XY')
  return rev ? sketch.revolve('Z') : sketch.extrude(f.height)
}
// Cull disjoint AABBs before exact B-rep intersections. Bound expensive checks
// independently of the instance limit and never report an incomplete pass as clean.
function interference(shapes, report) {
  const boxes = shapes.map((shape) => shape.boundingBox.bounds)
  const collisions = []
  let checks = 0,
    unchecked = 0
  for (let i = 0; i < shapes.length; i++) {
    for (let j = 0; j < i; j++) {
      const [a, b] = boxes[i],
        [c, d] = boxes[j]
      if (a.some((v, k) => Math.min(b[k], d[k]) - Math.max(v, c[k]) <= 1e-6)) continue
      if (checks >= 64) {
        unchecked++
        continue
      }
      checks++
      report('interference', '#' + (j + 1) + ' / #' + (i + 1))
      try {
        const common = shapes[i].intersect(shapes[j])
        const volume = measureVolume(common)
        if (!Number.isFinite(volume)) throw Error()
        if (volume > 1e-6) collisions.push({ pair: [j, i], volume })
      } catch {
        unchecked++
      }
    }
  }
  return { collisions, unchecked }
}
export function buildModel(oc, model, report = () => {}) {
  setOC(oc)
  fields(model, 'format title parts instances')
  const { parts, instances, title } = model
  ok(
    model.format === 'drawing.model/1' &&
      label(title) &&
      Array.isArray(parts) &&
      parts.length >= 1 &&
      parts.length <= 16 &&
      Array.isArray(instances) &&
      instances.length >= 1 &&
      instances.length <= 48,
    '需要 drawing.model/1、标题、1–16 个零件及 1–48 个实例',
  )
  for (const item of instances) {
    fields(item, 'part at angle axis explode')
    pose(item)
    ok(typeof item.part === 'string' && list(item.explode ?? [0, 0, 0], 3), '实例引用或分解偏移无效')
  }
  const library = new Map()
  let budget = 160
  for (const p of parts) {
    fields(p, 'id name color features')
    ok(
      /^[a-zA-Z][a-zA-Z0-9_-]{0,31}$/.test(p.id) &&
        typeof p.id === 'string' &&
        !library.has(p.id) &&
        label(p.name) &&
        /^#[0-9a-f]{6}$/i.test(p.color) &&
        Array.isArray(p.features) &&
        p.features.length > 0 &&
        p.features.length <= 48,
      '请检查零件编号、名称、颜色和特征列表',
    )
    let shape,
      volume = 0
    for (const [i, f] of p.features.entries()) {
      try {
        report(f.shape || f.op, p.name + ' · ' + (i + 1) + ' / ' + p.features.length)
        if (['fillet', 'chamfer'].includes(f.op)) {
          fields(f, 'op z size')
          ok(shape && coord(f.z) && pos(f.size))
          shape = shape[f.op](f.size, (e) => e.inPlane('XY', f.z))
          const v = measureVolume(shape)
          ok(v > 0 && v < volume - 1e-8, '未找到可加工的边')
          volume = v
          budget--
        } else {
          ok(['add', 'cut', 'intersect'].includes(f.op) && (shape || f.op === 'add'), '首特征需为 add')
          const copies = pattern(f.pattern)
          budget -= copies.length
          ok(budget >= 0, '总操作超过 160 次')
          const tool = place(primitive(f), f)
          for (const offset of copies) {
            const next = tool.clone().translate(offset)
            shape = shape ? shape[f.op === 'add' ? 'fuse' : f.op](next) : next
            const v = measureVolume(shape)
            ok(v > 0 && Math.abs(v - volume) > 1e-8, '布尔运算未改变体积或移除了全部材料')
            volume = v
          }
        }
        ok(budget >= 0, '总操作超过 160 次')
      } catch (e) {
        throw Error(p.name + ' · 特征 ' + (i + 1) + ' ' + (e.message || '建模失败'))
      }
    }
    report('validate', p.name)
    const check = new oc.BRepCheck_Analyzer(shape.wrapped)
    try {
      ok(shape.solids.length === 1 && check.IsValid(), p.name + ' 不是单个有效实体')
    } finally {
      check.delete()
    }
    const mesh = shape.blobSTL({ binary: true, tolerance: 0.03, angularTolerance: 0.16 })
    library.set(p.id, { shape, volume, mesh, color: p.color })
    report('mesh', p.name, { id: p.id, mesh, color: p.color })
  }
  report('assemble', instances.length + ' 件')
  const shapes = instances.map((item) => {
    ok(library.has(item.part), '实例没有对应的零件定义')
    return place(library.get(item.part).shape.clone(), item)
  })
  ok(new Set(instances.map((i) => i.part)).size === library.size, '存在未放置的零件')
  const checks = interference(shapes, report)
  const solid = shapes.length === 1 ? shapes[0] : makeCompound(shapes)
  const bounds = solid.boundingBox.bounds
  const size = bounds[1].map((n, i) => +(n - bounds[0][i]).toFixed(4))
  const bom = parts.map(({ name, id, color }) => {
    const { mesh, volume } = library.get(id)
    return {
      id,
      color,
      name,
      mesh,
      volume: +volume.toFixed(3),
      count: instances.filter((i) => i.part === id).length,
    }
  })
  report('step', 'STEP · ' + instances.length)
  const step = instances.length > 1 ? assemblySTEP(oc, library, instances) : solid.blobSTEP()
  const stl = solid.blobSTL({ binary: true, tolerance: 0.03, angularTolerance: 0.16 })
  ok(step.size > 100 && stl.size > 84, '导出失败')
  return { solid, bounds, size, bom, step, stl, checks }
}
export function projections(solid, report = () => {}) {
  const views = ['XY', 'XZ', 'YZ'].map((plane) => {
    report('project', plane)
    const { visible, hidden } = drawProjection(solid, plane)
    const paths = (d) => d.toSVGPaths().flat().join(' ')
    return [paths(visible), paths(hidden)]
  })
  const camera = new ProjectionCamera([0, 0, 0], [1, -1, 1])
  try {
    report('project', '轴测')
    const { visible } = drawProjection(solid, camera)
    const box = visible.toSVGViewBox(0).split(/\s+/).map(Number)
    const data = visible.toSVGPaths().flat().join(' ')
    if (data && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0) views.push([data, box])
  } catch {
    /* The three dimensioned views remain usable without the inset. */
  } finally {
    camera.delete()
  }
  return views
}
