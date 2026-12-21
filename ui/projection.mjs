// Replicad/OCCT performs hidden-line removal on the final B-rep, including cuts.
// The three principal views use a common scale of one SVG unit per millimetre.
import { drawProjection, ProjectionCamera, drawRoundedRectangle, drawFaceOutline } from 'replicad'

const number = (value) => +value.toFixed(5)
function paths(drawing) {
  const d = drawing.toSVGPaths().flat().join(' ')
  if (!/^[MmLlAaHhVvZzQqTtSsCc0-9eE.,+\s-]*$/.test(d)) throw Error('投影路径无效')
  return d
}

// Intersect with an XZ plane through the first counterbore axis. Replicad
// returns each section contour in the cutting face's own UV coordinates.
function sectionPaths(part, [min, max], axis) {
  const x = (min[0] + max[0]) / 2,
    z = (min[2] + max[2]) / 2
  const plane = drawRoundedRectangle(max[0] - min[0] + 2, max[2] - min[2] + 2)
    .sketchOnPlane('XZ', [x, axis, z])
    .face()
  const section = part.intersect(plane)
  const faces = section.faces
  if (!faces.length) throw Error('剖面为空')
  return faces
    .map((face) => {
      const surface = face.surface
      function sample(u, v) {
        const point = surface.wrapped.Value(u, v)
        try {
          return [point.X(), -point.Z()]
        } finally {
          point.delete()
        }
      }
      try {
        // Drawing SVGs invert V. Recover the actual X and negative Z basis.
        const [x0, y0] = sample(0, 0),
          [x1, y1] = sample(1, 0),
          [x2, y2] = sample(0, -1)
        const matrix = [x1 - x0, y1 - y0, x2 - x0, y2 - y0, x0, y0].map(number)
        const d = paths(drawFaceOutline(face))
        if (!d) throw Error('剖面轮廓为空')
        return `<path transform="matrix(${matrix.join(' ')})" d="${d}"/>`
      } finally {
        surface.delete()
      }
    })
    .join('')
}

export function projectSheet(part, [min, max], rectangular, features = {}, target, sheets) {
  const { counterbore: bore, chamfer } = features
  const [x, y, z] = max.map((v, i) => number(v - min[i]))
  const u = Math.max(x, y, z) / 100
  const gap = 19 * u,
    left = 15 * u,
    top = 17 * u,
    right = left + x + gap,
    bottom = top + y + gap
  const width = right + y + 15 * u,
    sectionY = bottom + z + 14 * u,
    height = (bore ? sectionY : bottom) + z + 16 * u
  const ink = '#263453',
    accent = '#544bd4'
  const line = 0.32 * u
  const font = 2.8 * u
  const text = (a, b, value, color = ink, align = 'middle') =>
    `<text x="${a}" y="${b}" text-anchor="${align}" fill="${color}" stroke="none">${value}</text>`
  const view = (plane, a, b) => {
    const { visible, hidden } = drawProjection(part, plane)
    const edges = paths(visible)
    if (!edges) throw Error('投影为空')
    const concealed = paths(hidden)
    sheets?.push([edges, concealed])
    const back = plane === 'XY' ? '' : concealed
    return `<g id="${plane}" transform="translate(${a} ${b})">
      ${back ? `<path stroke="#8591ad" stroke-width="${0.2 * u}" stroke-dasharray="${1.45 * u} ${0.85 * u}" d="${back}"/>` : ''}
      <path d="${edges}"/></g>`
  }
  // Labels sit outside the extension lines even for very thin plates.
  const dimension = (
    a,
    b,
    length,
    angle,
  ) => `<g transform="translate(${a} ${b}) rotate(${angle})" stroke="${accent}" stroke-width="${0.17 * u}">
    <path d="M0 ${-u} V${-8 * u} M${length} ${-u} V${-8 * u} M${-u} ${-6 * u} H${length + u}"/>
    <path stroke-width="${line}" d="M${-u} ${-5 * u} l${2 * u} ${-2 * u} M${length - u} ${-5 * u} l${2 * u} ${-2 * u}"/>
    ${text(length / 2, -7.7 * u, length, accent)}</g>`
  // Dimension only a complete four-hole pattern on the final top face.
  function holePattern() {
    if (!rectangular || x < 70 * u || bore?.index !== undefined) return ''
    const holes = []
    for (const edge of part.edges) {
      if (edge.geomType !== 'CIRCLE' || !edge.isClosed) continue
      const [cx, cy, cz] = edge.boundingBox.center
      if (Math.abs(cz - max[2]) < 1e-5) holes.push([number(cx), number(cy), number(edge.length / Math.PI)])
    }
    if (holes.length !== 4 || holes.some((h) => h[2] !== holes[0][2])) return ''
    const xs = [...new Set(holes.map((h) => h[0]))],
      ys = [...new Set(holes.map((h) => h[1]))]
    if (xs.length !== 2 || ys.length !== 2 || new Set(holes.map((h) => h.join())).size !== 4) return ''
    const d = holes[0][2],
      mark = d / 2 + u
    const cx = holes
      .map(([a, b]) => {
        const xx = left + a - min[0],
          yy = top + max[1] - b
        return `M${xx - mark} ${yy} h${mark * 2} M${xx} ${yy - mark} v${mark * 2}`
      })
      .join(' ')
    const pitch = [xs, ys].map(([a, b]) => number(Math.abs(a - b))).join(' × ')
    return (
      `<path id="centres" d="${cx}" stroke="${accent}" stroke-width="${0.14 * u}"/>` +
      text(
        left + x / 2,
        top + y + gap / 2 + u,
        '4 × Ø' + (bore?.through ?? d) + '    ·    孔距 ' + pitch,
        accent,
      )
    )
  }
  const titleY = height - 4.2 * u
  const views = [
    view('XY', left - min[0], top + max[1]),
    view('XZ', left - min[0], bottom + max[2]),
    view('YZ', right - min[1], bottom + max[2]),
  ]
  if (bore) {
    const axis = top + max[1] - target.y
    const start = left - 3 * u,
      end = left + x + 3 * u
    const label =
      'A–A  ·  通孔 Ø' +
      number(bore.through) +
      '  ·  沉孔 Ø' +
      number(bore.diameter) +
      ' 深 ' +
      number(bore.depth) +
      '  ·  余厚 ' +
      number(bore.floor)
    // Place the section below the main views, keeping their 1:1 scale.
    views.push(`<defs><pattern id="hatch" width="${1.25 * u}" height="${1.25 * u}" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path stroke="#97a0c3" stroke-width="${0.25 * u}" d="M0 0 V${1.25 * u}"/></pattern></defs>
      <g id="section-AA">
      <path d="M${start} ${axis} H${end}" stroke="${accent}" stroke-width="${0.16 * u}" stroke-dasharray="${3 * u} ${u} ${0.4 * u} ${u}"/>
      ${text(start, axis - u, 'A', accent)}${text(end, axis - u, 'A', accent)}
      ${text(left, sectionY - 3 * u, label, ink, 'start')}
      <g transform="translate(${left - min[0]} ${sectionY + max[2]})" fill="url(#hatch)">${sectionPaths(part, [min, max], target.y)}</g>
      <path stroke="${accent}" stroke-width="${0.2 * u}" d="M${left + target.x - min[0]} ${sectionY - u} v${z + 2 * u}"/>
      </g>`)
  }
  if (chamfer)
    views.push(text(width - 5 * u, bottom - 5 * u, '顶面外缘  ' + chamfer + ' × 45°', accent, 'end'))
  // The axonometric inset is illustrative, never used to derive dimensions.
  if (y > 18 * u) {
    const camera = new ProjectionCamera([0, 0, 0], [1, -1, 1])
    try {
      const { visible } = drawProjection(part, camera)
      const box = visible.toSVGViewBox(0).split(/\s+/).map(Number)
      const scale = Math.min(y / box[2], (y - 7 * u) / box[3])
      if (box.every(Number.isFinite) && scale > 0 && Number.isFinite(scale))
        views.push(
          `<g id="axonometric" transform="translate(${right + y / 2} ${top + (y - 7 * u) / 2}) scale(${scale}) translate(${-box[0] - box[2] / 2} ${-box[1] - box[3] / 2})" stroke="#596588" stroke-width="${(0.23 * u) / scale}"><path d="${paths(visible)}"/></g>` +
            text(right + y / 2, top + y, '轴测示意', '#737e99'),
        )
    } finally {
      camera.delete()
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}mm" height="${height}mm" viewBox="0 0 ${width} ${height}" font-family="Arial, sans-serif" font-size="${font}" stroke="${ink}" stroke-width="${line}" stroke-linejoin="round" fill="none">
    <title>三视图 · ${x} × ${y} × ${z} mm</title>
    <rect width="100%" height="100%" stroke="none" fill="#fff"/>
    ${views.join('')}${holePattern()}
    ${dimension(left, top, x, 0)}${dimension(left, top + y, y, -90)}${dimension(left, bottom + z, z, -90)}
    <path d="M${5 * u} ${height - 9 * u} H${width - 5 * u}" stroke="#c7cde0" stroke-width="${0.17 * u}"/>
    ${text(5 * u, titleY, 'Drawing   /   三视图', ink, 'start')}
    ${text(width - 5 * u, titleY, '第三角法   ·   1 ∶ 1   ·   mm', '#596588', 'end')}
    </svg>`
  return new Blob([svg], { type: 'image/svg+xml' })
}
