import { solveMates, validateMates } from './mates.mjs'
import { openings } from './holes.mjs'
import {
  setOC,
  draw,
  makeCylinder,
  makeSphere,
  drawCircle,
  deserializeShape,
  drawRoundedRectangle,
  makeCompound,
  measureVolume,
  drawProjection,
  ProjectionCamera,
} from 'replicad'
import { assemblySTEP } from './assembly-step.mjs'
import { validateMotion } from './motion-plan.mjs'
import { rules, assess } from './rules.mjs'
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
  if (f.shape === 'sphere') {
    fields(f, keys + 'radius')
    ok(pos(f.radius))
    return makeSphere(f.radius)
  }
  if (f.shape === 'slot') {
    fields(f, keys + 'length width height')
    ok(pos(f.length) && pos(f.width) && pos(f.height) && f.length > f.width, '槽长必须大于槽宽')
    return drawRoundedRectangle(f.length, f.width, f.width / 2)
      .sketchOnPlane('XY')
      .extrude(f.height)
  }
  if (f.shape === 'loft') {
    fields(f, keys + 'sections ruled')
    ok(
      Array.isArray(f.sections) &&
        f.sections.length >= 2 &&
        f.sections.length <= 8 &&
        typeof (f.ruled ?? true) === 'boolean',
      '放样需要 2–8 个截面',
    )
    const sketches = f.sections.map((s, i) => {
      fields(s, 'center radius size')
      ok(list(s.center, 3) && (!i || s.center[2] > f.sections[i - 1].center[2]), '放样截面须按 Z 递增')
      ok(
        (pos(s.radius) && s.size === undefined) || (list(s.size, 2, pos) && s.radius === undefined),
        '放样截面需要半径或矩形尺寸',
      )
      return (s.size ? drawRoundedRectangle(...s.size) : drawCircle(s.radius)).sketchOnPlane('XY', s.center)
    })
    return sketches[0].loftWith(sketches.slice(1), { ruled: f.ruled ?? true })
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
function interference(shapes, report, moving = null, budget = { left: 64 }) {
  const boxes = shapes.map((shape) => shape.boundingBox.bounds)
  const collisions = []
  let unchecked = 0
  for (let i = 0; i < shapes.length; i++) {
    for (let j = 0; j < i; j++) {
      if (moving && !moving.has(i) && !moving.has(j)) continue
      const [a, b] = boxes[i],
        [c, d] = boxes[j]
      if (a.some((v, k) => Math.min(b[k], d[k]) - Math.max(v, c[k]) <= 1e-6)) continue
      if (budget.left <= 0) {
        unchecked++
        continue
      }
      budget.left--
      report('interference', '#' + (j + 1) + ' / #' + (i + 1))
      try {
        const common = shapes[i].intersect(shapes[j])
        const volume = measureVolume(common)
        common.delete()
        if (!Number.isFinite(volume)) throw Error()
        if (volume > 1e-6) collisions.push({ pair: [j, i], volume })
      } catch {
        unchecked++
      }
    }
  }
  return { collisions, unchecked }
}
export function sampleMotion(shapes, motion, report = () => {}) {
  validateMotion(motion, shapes.length)
  const tracks = new Map(motion.tracks.map((t) => [t.index, t]))
  const budget = { left: 240 },
    frames = []
  let first = null,
    worst = null,
    unchecked = 0
  for (let sample = 0; sample < motion.samples; sample++) {
    const fraction = sample / (motion.samples - 1)
    report('motion', sample + 1 + ' / ' + motion.samples)
    const placed = shapes.map((shape, i) => {
      const tr = tracks.get(i)
      if (!tr) return shape
      let next = shape.clone()
      if (tr.angle) next = next.rotate(tr.angle * fraction, tr.pivot, tr.axis)
      return next.translate(tr.travel.map((v) => v * fraction))
    })
    const check = interference(placed, () => {}, tracks, budget)
    for (const i of tracks.keys()) placed[i].delete()
    frames.push({ sample, fraction, ...check })
    unchecked += check.unchecked
    for (const hit of check.collisions) {
      const event = { sample, fraction, ...hit }
      first ??= event
      if (!worst || hit.volume > worst.volume) worst = event
    }
  }
  return { first, worst, unchecked, frames }
}
export function buildModel(oc, model, report = () => {}, options = {}) {
  setOC(oc)
  fields(model, 'format title parts instances motion spec mates')
  const { parts, title } = model
  let { instances } = model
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
  rules(model.spec)
  if (model.mates !== undefined) validateMates(model.mates, instances.length)
  if (model.motion !== undefined) validateMotion(model.motion, instances.length)
  for (const item of instances) {
    fields(item, 'part at angle axis explode explodePath')
    if (item.explodePath !== undefined) {
      const path = item.explodePath
      ok(Array.isArray(path) && path.length >= 2 && path.length <= 64 && path.every((p) => list(p, 3)) && path[0].every((x) => x === 0), 'Invalid explosion waypoints')
    }
    pose(item)
    ok(typeof item.part === 'string' && list(item.explode ?? [0, 0, 0], 3), '实例引用或分解偏移无效')
  }
  const library = new Map()
  let budget = 160,
    space = 2000000
  const cache = []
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
    const key = JSON.stringify(p.features)
    const hit = options.cache?.find((c) => c.key === key && c.id === p.id)
    let shape,
      volume = 0
    const before = budget
    if (hit) {
      budget -= hit.cost
      ok(budget >= 0, '总操作超过 160 次')
      shape = deserializeShape(hit.brep)
      volume = measureVolume(shape)
      report('reuse', p.name)
    } else {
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
    }
    report('validate', p.name)
    const check = new oc.BRepCheck_Analyzer(shape.wrapped)
    try {
      ok(shape.solids.length === 1 && check.IsValid(), p.name + ' 不是单个有效实体')
    } finally {
      check.delete()
    }
    if (options.cache && space > 0) {
      const brep = hit?.brep ?? shape.serialize()
      if (brep.length <= space) {
        cache.push({ id: p.id, key, brep, cost: before - budget, mesh: hit?.mesh })
        space -= brep.length
      }
    }
    const mesh = hit?.mesh ?? shape.blobSTL({ binary: true, tolerance: 0.03, angularTolerance: 0.16 })
    if (cache.at(-1)?.id === p.id) cache.at(-1).mesh = mesh
    library.set(p.id, { shape, volume, mesh, color: p.color })
    if (!model.mates?.length) report('mesh', p.name, { id: p.id, mesh, color: p.color })
  }
  const oriented = instances.map((item) => {
    ok(library.has(item.part), '实例没有对应的零件定义')
    return place(library.get(item.part).shape.clone(), { angle: item.angle, axis: item.axis })
  })
  let solution
  if (model.mates?.length) {
    report('solve', model.mates.length + ' 条约束')
    solution = solveMates(
      instances,
      model.mates,
      oriented.map((s) => s.boundingBox.bounds),
    )
    instances = solution.placed
    // Wait for solved coordinates before emitting preview meshes.
    for (const { name, id, color } of parts)
      report('mesh', name, { id, color, mesh: library.get(id).mesh, placed: instances })
  }
  report('assemble', instances.length + ' 件')
  const shapes = oriented.map((shape, i) => place(shape, { at: instances[i].at }))
  ok(new Set(instances.map((i) => i.part)).size === library.size, '存在未放置的零件')
  if (options.motionOnly) return { sweep: sampleMotion(shapes, model.motion, report) }
  const checks = interference(shapes, report)
  const sweep = options.sweep && model.motion ? sampleMotion(shapes, model.motion, report) : undefined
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
  const holes = instances.length === 1 ? openings(solid, bounds) : []
  return {
    solid,
    ...solution,
    bounds,
    size,
    bom,
    step,
    stl,
    checks,
    cache,
    sweep,
    holes,
    assessment: assess(size, model.spec),
  }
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
