// Millimetres, Cartesian Y up. The editor only accepts a bounded, flat document.
export const format = 'drawing.sketch/1'
export const kinds = ['line', 'rect', 'circle']
export const layers = ['轮廓', '开孔', '辅助线']
export const colors = ['#254665', '#007f79', '#8c79b5']
export const names = { line: '直线', rect: '矩形', circle: '圆' }
export const symbols = { line: 'slash', rect: 'rectangle-horizontal', circle: 'circle' }
export const round = (n) => Math.round(n * 1000) / 1000

export function readDoc(raw, engine) {
  if (raw?.format !== format || !Array.isArray(raw.entities) || raw.entities.length > 1000)
    throw Error('草图格式无效或超过 1000 个图元')
  engine.sketch_start()
  const doc = raw.entities.map((e) => {
    if (!e || Object.keys(e).length !== 6) throw Error('图元数据不完整')
    const { kind, layer, x, y, a, b } = e
    if (
      !Number.isInteger(layer) ||
      layer < 0 ||
      layer >= layers.length ||
      ![x, y, a, b].every(Number.isFinite) ||
      !engine.sketch_add(kinds.indexOf(kind), layer, x, y, a, b)
    )
      throw Error('请检查坐标范围、半径或边长')
    return { kind, layer, x, y, a, b }
  })
  return doc
}
export function anchors(e) {
  const { kind, x, y, a, b } = e
  if (kind === 'rect')
    return [
      [x, y],
      [x + a, y],
      [x + a, y + b],
      [x, y + b],
      [x + a / 2, y + b / 2],
    ]
  if (kind === 'circle')
    return [
      [x, y],
      [x + a, y],
      [x - a, y],
      [x, y + a],
      [x, y - a],
    ]
  return [
    [x, y],
    [a, b],
    [(x + a) / 2, (y + b) / 2],
  ]
}
export function bounds(list) {
  let l = Infinity,
    r = -Infinity,
    t = -Infinity,
    b = Infinity
  for (const e of list)
    for (const [x, y] of anchors(e)) {
      l = Math.min(l, x)
      r = Math.max(r, x)
      t = Math.max(t, y)
      b = Math.min(b, y)
    }
  return { l, r, t, b }
}
export function shift(e, u, v) {
  const moved = { ...e, x: round(e.x + u), y: round(e.y + v) }
  if (e.kind === 'line') {
    moved.a = round(e.a + u)
    moved.b = round(e.b + v)
  }
  return moved
}
export function make(kind, layer, [x, y], [u, v]) {
  if (kind === 'circle') return { kind, layer, x, y, a: round(Math.hypot(u - x, v - y)), b: 0 }
  if (kind === 'rect')
    return {
      kind,
      layer,
      x: Math.min(x, u),
      y: Math.min(y, v),
      a: round(Math.abs(u - x)),
      b: round(Math.abs(v - y)),
    }
  return { kind, layer, x, y, a: u, b: v }
}
export function measure(e) {
  if (e.kind === 'rect') return e.a + ' × ' + e.b
  if (e.kind === 'circle') return 'Ø ' + round(2 * e.a)
  return round(Math.hypot(e.x - e.a, e.y - e.b))
}
// A rectangle's opposite corner stays fixed even when dragging across it.
export function resize(e, grip, p) {
  if (e.kind === 'circle') return make(e.kind, e.layer, [e.x, e.y], p)
  if (e.kind === 'rect') return make(e.kind, e.layer, anchors(e)[(grip + 2) % 4], p)
  return grip === 0 ? make(e.kind, e.layer, p, [e.a, e.b]) : make(e.kind, e.layer, [e.x, e.y], p)
}
