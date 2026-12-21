import { contours } from 'd3-contour'
import simplify from 'simplify-js'
const round = (n) => +n.toFixed(4)
function stats(ring) {
  let x0 = Infinity,
    y0 = Infinity,
    x1 = -Infinity,
    y1 = -Infinity,
    sum = 0
  ring.forEach(([x, y], i) => {
    x0 = Math.min(x, x0)
    y0 = Math.min(y, y0)
    x1 = Math.max(x, x1)
    y1 = Math.max(y, y1)
    if (i) sum += ring[i - 1][0] * y - x * ring[i - 1][1]
  })
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, area: Math.abs(sum) / 2 }
}
function reduce(points, limit = 60) {
  const src = points.map(([x, y]) => ({ x, y }))
  let out,
    tolerance = 1
  do {
    out = simplify(src, tolerance, true)
    tolerance *= 1.4
  } while (out.length > limit)
  return out.map(({ x, y }) => [x, y])
}
// Input is a capped raster. Compare to the median border color, including dark backgrounds.
export function fromRaster({ width: w, height: h, data }, { width, depth, mode, threshold }) {
  if (!(width >= 1 && width <= 2000 && depth >= 0.1 && depth <= 1000 && threshold >= 5 && threshold <= 240))
    throw Error('请检查参考宽度、厚度和对比阈值。')
  const border = [[], [], []]
  for (let i = 0; i < w * h; i++) {
    if (i >= w && i < w * (h - 1) && i % w && i % w !== w - 1) continue
    border.forEach((channel, j) => channel.push(data[i * 4 + j]))
  }
  const bg = border.map((c) => c.sort((a, b) => a - b)[Math.floor(c.length / 2)])
  const values = new Float32Array(w * h)
  for (let i = 0; i < values.length; i++) {
    const j = 4 * i
    values[i] = Math.max(...bg.map((v, c) => Math.abs(data[j + c] - v)))
  }
  const polys = contours().size([w, h]).contour(values, threshold).coordinates
  const candidate = polys.map((p) => ({ rings: p, ...stats(p[0]) })).sort((a, b) => b.area - a.area)[0]
  if (!candidate || candidate.area < w * h * 0.015 || candidate.w < 10 || candidate.h < 10)
    throw Error('未识别到主体，请裁去边框、增强对比度或调整阈值。')
  const { rings, x0, x1, y1 } = candidate
  const k = width / candidate.w,
    cx = (x0 + x1) / 2
  const features = []
  const make = (ring, cut) => {
    const s = stats(ring),
      height = depth + (cut ? 2 : 0),
      op = cut ? 'cut' : 'add'
    const center = [round(((s.x0 + s.x1) / 2 - cx) * k), round((y1 - (s.y0 + s.y1) / 2) * k), cut ? -1 : 0]
    const ratio = s.area / (s.w * s.h)
    // A one-pixel step on small circles distorts the bounding box more than the area.
    const radius = Math.sqrt(s.area / Math.PI)
    const circular =
      Math.abs(s.w / s.h - 1) < 0.05 &&
      Math.abs(ratio - Math.PI / 4) < 0.095 &&
      ring.every(
        ([x, y]) =>
          Math.abs(Math.hypot(x - (s.x0 + s.x1) / 2, y - (s.y0 + s.y1) / 2) - radius) <=
          Math.max(0.9, 0.035 * radius),
      )
    if (circular)
      return { op, shape: 'cylinder', radius: round(cut ? k * radius : width / 2), at: center, height }
    if (ratio > 0.986) return { op, shape: 'box', size: [round(s.w * k), round(s.h * k), height], at: center }
    const points = reduce(ring)
      .slice(0, -1)
      .map(([x, y]) => [round((x - cx) * k), round((y1 - y) * k)])
    if (points.length < 3) throw Error('轮廓过小，请提高图片清晰度。')
    return { op, shape: 'extrude', points, height, at: [0, 0, cut ? -1 : 0] }
  }
  if (mode === 'turn') {
    const rows = []
    for (let y = Math.floor(candidate.y1) - 1; y >= Math.ceil(candidate.y0); y--) {
      let x = Math.min(w - 1, Math.floor(x1))
      while (x > cx && values[y * w + x] < threshold) x--
      if (x > cx) rows.push([x + 1 - cx, Math.floor(y1) - 1 - y])
    }
    if (rows.length < 6) throw Error('无法提取回转母线。')
    const points = reduce(rows).map(([x, z]) => [round(x * k), round(z * k)])
    features.push({
      op: 'add',
      shape: 'revolve',
      points: [[0, points[0][1]], ...points, [0, points.at(-1)[1]]],
    })
  } else {
    features.push(make(rings[0], false))
    if (mode === 'holes') {
      const cuts = rings.slice(1).filter((r) => stats(r).area >= 20)
      if (cuts.length > 12) throw Error('内轮廓过多，请选「仅外轮廓」或简化图像。')
      for (const r of cuts) features.push(make(r, true))
    }
  }
  const title = mode === 'turn' ? '参考图回转件' : '参考图轮廓件'
  return {
    format: 'drawing.model/1',
    title,
    parts: [{ id: 'Trace', name: title, color: '#698aca', features }],
    instances: [{ part: 'Trace' }],
  }
}
export async function reference(file) {
  if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 10 * 1024 * 1024)
    throw Error('请选择不超过 10 MB 的 PNG、JPEG 或 WebP。')
  const img = await createImageBitmap(file)
  try {
    if (img.width * img.height > 24000000 || Math.min(img.width, img.height) < 12)
      throw Error('图片需至少 12 × 12 像素且不超过 2400 万像素。')
    const canvas = document.createElement('canvas'),
      ctx = canvas.getContext('2d', { willReadFrequently: true })
    const draw = (size) => {
      const k = Math.min(1, size / Math.max(img.width, img.height))
      canvas.width = Math.max(1, Math.round(img.width * k))
      canvas.height = Math.max(1, Math.round(img.height * k))
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    }
    draw(1536)
    const url = canvas.toDataURL('image/jpeg', 0.92)
    draw(300)
    return { url, raster: ctx.getImageData(0, 0, canvas.width, canvas.height) }
  } finally {
    img.close()
  }
}
