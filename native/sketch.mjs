import { inputs } from '../ui/solid-core.mjs'
import { finishing } from '../ui/finishing.mjs'

// Convert an unordered set of perimeter segments into one connected loop.
// OCCT validates the resulting solid and every subsequent cut.
function loop(lines) {
  if (lines.length < 3 || lines.length > 64) throw Error('直线外框需要 3–64 条首尾闭合的线段。')
  const same = (u, v) => Math.hypot(u[0] - v[0], u[1] - v[1]) < 1e-6
  const edges = lines.map((e) => [
    [e.x, e.y],
    [e.a, e.b],
  ])
  const points = edges.shift()
  while (edges.length) {
    const end = points.at(-1)
    const hits = edges.filter(([a, b]) => same(a, end) || same(b, end))
    if (hits.length !== 1) throw Error('外框存在断点或分支，请启用吸附并连接端点。')
    const [a, b] = edges.splice(edges.indexOf(hits[0]), 1)[0]
    const next = same(a, end) ? b : a
    if (edges.length && points.some((p) => same(p, next))) throw Error('外框不能有多个闭环或重复顶点。')
    points.push(next)
  }
  if (!same(points.pop(), points[0])) throw Error('外框未闭合。')
  return points
}
export function sketchModel({ sketch, params }, settings) {
  const { thickness: h, radius = 0 } = params
  const { chamfer, counterbore } = finishing(params)
  const outer = sketch.entities.filter((e) => e.layer === 0)
  let profile, cuts, targets, base
  if (outer.some((e) => e.kind === 'line')) {
    if (outer.some((e) => e.kind !== 'line') || radius || counterbore)
      throw Error('直线外框须独立闭合，暂不支持外圆角或沉孔。')
    if (!(h >= 0.1 && h <= 1000)) throw Error('厚度须在 0.1 到 1000 mm 之间。')
    base = { op: 'add', shape: 'extrude', points: loop(outer), height: h }
    cuts = sketch.entities.filter((e) => e.layer === 1)
    targets = []
  } else {
    ;({ profile, cuts, targets } = inputs(sketch, h, radius, params))
  }
  function feature(e, op, z, height) {
    if (e.kind === 'circle') return { op, shape: 'cylinder', radius: e.a, height, at: [e.x, e.y, z] }
    if (e.kind !== 'rect') throw Error('开孔层仅支持圆和矩形。')
    return {
      op,
      shape: 'box',
      size: [e.a, e.b, height],
      radius: op === 'add' ? radius : 0,
      at: [e.x + e.a / 2, e.y + e.b / 2, z],
    }
  }
  const features = [base || feature(profile, 'add', 0, h)]
  if (chamfer) features.push({ op: 'chamfer', z: h, size: chamfer })
  // Concentric through holes are a union, including the rings in panel.drawing.
  const unique = cuts.filter(
    (e, i) =>
      e.kind !== 'circle' ||
      !cuts.some(
        (b, j) => b.kind === 'circle' && e.x === b.x && e.y === b.y && (e.a < b.a || (e.a === b.a && j < i)),
      ),
  )
  for (const cut of unique) features.push(feature(cut, 'cut', -1, h + 2))
  for (const hole of targets)
    features.push(
      feature({ ...hole, a: counterbore.diameter / 2 }, 'cut', h - counterbore.depth, counterbore.depth + 1),
    )
  if (features.length > 48) throw Error('本版单件最多 48 个特征，请减少开孔或使用阵列。')
  return {
    format: 'drawing.model/1',
    title: '草图拉伸件',
    parts: [{ id: 'Sketch', name: '拉伸件', color: '#7795c4', features }],
    instances: [{ part: 'Sketch' }],
    spec: settings || {},
  }
}
