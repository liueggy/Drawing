import { machiningNote } from './catalog.mjs'
import { rules, scales } from './rules.mjs'
import simplify from 'simplify-js'
import { DxfWriter, Units, point3d } from '@tarikjabiri/dxf'
import DxfParser from 'dxf-parser'
import svgpath from 'svgpath'

const rad = Math.PI / 180
const fmt = (x) => +x.toFixed(5)
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const check = (ok, msg = '请检查 DXF 模板的图框和绘图区') => {
  if (!ok) throw Error(msg)
}
const valid = (x) => Number.isFinite(x) && Math.abs(x) < 1e6
function frame() {
  const lines = []
  const line = (...a) => lines.push(['L', ...a])
  for (const [x, y, w, h] of [
    [5, 5, 287, 200],
    [10, 10, 277, 190],
    [145, 10, 142, 18],
  ]) {
    line(x, y, x + w, y)
    line(x + w, y, x + w, y + h)
    line(x + w, y + h, x, y + h)
    line(x, y + h, x, y)
  }
  line(219, 10, 219, 28)
  line(251, 10, 251, 28)
  lines.push(
    ['T', 150, 17, 4, '{{TITLE}}'],
    ['T', 224, 17, 3.3, '{{SCALE}}'],
    ['T', 256, 17, 3.3, '{{COUNT}} PCS'],
    ['T', 16, 17, 3.4, 'DRAWING    /    THIRD ANGLE    /    mm'],
  )
  return { lines, area: [14, 32, 283, 196] }
}
function template(src) {
  if (!src) return frame()
  check(
    typeof src === 'string' && src.length <= 524288 && /\bENTITIES\b/.test(src) && /\bEOF\s*$/.test(src),
    '需要 512 KB 以内的文本 DXF 文件',
  )
  const doc = new DxfParser().parseSync(src)
  check(!doc.header?.$INSUNITS || doc.header.$INSUNITS === 4, '模板单位需为 mm')
  const lines = [],
    corners = []
  const tags = src.replaceAll('\r', '').trimEnd().split('\n')
  // dxf-parser skips unknown entities. Fail explicitly instead of dropping title blocks.
  const start = tags.findIndex((x, i) => i % 2 === 1 && x.trim() === 'ENTITIES')
  check(start >= 0)
  for (let i = start + 1; i < tags.length; i += 2) {
    if (tags[i].trim() !== '0') continue
    const t = tags[i + 1].trim()
    if (t === 'ENDSEC') break
    check(
      ['LINE', 'CIRCLE', 'ARC', 'LWPOLYLINE', 'TEXT'].includes(t),
      '暂不支持模板实体 ' + t + '，请先分解为线、圆弧或单行文字',
    )
  }
  for (const e of doc.entities) {
    const p = e.vertices
    if (e.layer === 'DRAWING_VIEW') {
      check(p && p.length <= 5)
      corners.push(...p)
    } else if (e.type === 'LINE' || e.type === 'LWPOLYLINE') {
      check(p.length >= 2 && !p.some((v) => v.bulge), '请将带凸度的多段线转为圆弧')
      for (let i = 1; i < p.length + Number(!!e.shape); i++) {
        const a = p[i - 1],
          b = p[i % p.length]
        lines.push(['L', a.x, a.y, b.x, b.y])
      }
    } else if (e.type === 'TEXT') {
      check(
        !e.rotation &&
          !e.halign &&
          !e.valign &&
          typeof e.text === 'string' &&
          e.text.length < 160 &&
          e.textHeight > 0,
        '模板文字需水平左对齐',
      )
      lines.push(['T', e.startPoint.x, e.startPoint.y, e.textHeight, e.text])
    } else {
      check(e.radius > 0)
      lines.push(
        e.type === 'ARC'
          ? ['A', e.center.x, e.center.y, e.radius, e.startAngle / rad, e.endAngle / rad]
          : ['C', e.center.x, e.center.y, e.radius],
      )
    }
    check(lines.length <= 3000)
  }
  check(lines.length && corners.length >= 2, '请在 DRAWING_VIEW 层用一条对角线标记绘图区')
  const xs = corners.map((p) => p.x),
    ys = corners.map((p) => p.y)
  return { lines, area: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] }
}
function writer() {
  const d = new DxfWriter()
  d.setUnits(Units.Millimeters)
  d.addLType('DASH', 'Hidden', [2, -1])
  for (const [name, c] of Object.entries({
    FRAME: 7,
    ISO: 8,
    DRAWING_VIEW: 2,
    VISIBLE: 7,
    HIDDEN: 8,
    DIM: 5,
    CENTER: 4,
    TABLE: 7,
  }))
    d.addLayer(name, c, name === 'HIDDEN' ? 'DASH' : 'Continuous')
  return d
}
function entity(d, layer, [t, x, y, a, b, c]) {
  const p = point3d(x, y),
    opt = { layerName: layer }
  if (t === 'L') d.addLine(p, point3d(a, b), opt)
  if (t === 'C') d.addCircle(p, a, opt)
  if (t === 'A') d.addArc(p, a, b, c, opt)
  if (t === 'T') d.addText(p, a, b, opt)
}
export function sampleFrame() {
  const d = writer(),
    { area, lines } = frame()
  for (const item of lines) entity(d, 'FRAME', item)
  entity(d, 'DRAWING_VIEW', ['L', ...area])
  return d.stringify()
}

// Replicad SVG coordinates use a downward Y. Keep circular edges as native DXF arcs.
// Other curves are sampled in sheet space, never used for measuring the part.
function trace(data, dx, dy, k, emit) {
  let x, y, sx, sy
  let chain = []
  const flush = () => {
    if (!chain.length) return
    // Remove collinear HLR samples before emitting CAD entities.
    const pts = simplify(chain, 0.005, true)
    for (let i = 1; i < pts.length; i++) emit(['L', pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y])
    chain = []
  }
  const line = (a, b) => {
    if (!chain.length) chain.push({ x, y })
    if (Math.hypot(a - x, b - y) > 1e-6) chain.push({ x: a, y: b })
    if (chain.length >= 512) flush()
    x = a
    y = b
  }
  const path = svgpath(data).abs().unshort()
  check(!path.err, '无法读取投影曲线')
  path.iterate((s, i, px, py) => {
    if (s[0] === 'A' && Math.abs(s[1] - s[2]) > 1e-7)
      return svgpath('M' + px + ' ' + py + ' ' + s[0] + s.slice(1).join(' '))
        .unarc()
        .segments.slice(1)
  })
  for (const [t, ...v] of path.segments) {
    const X = (n) => dx + k * n,
      Y = (n) => dy - k * n
    const a = X(v.at(-2)),
      b = Y(v.at(-1))
    if (t === 'M') {
      flush()
      sx = x = a
      sy = y = b
    } else if (t === 'L') line(a, b)
    else if (t === 'H') line(X(v[0]), y)
    else if (t === 'V') line(x, Y(v[0]))
    else if (t === 'Z') line(sx, sy)
    else if (t === 'A') {
      flush()
      const chord = Math.hypot(a - x, b - y)
      if (chord < 1e-7) continue
      const r = Math.max(chord / 2, k * v[0])
      const h = (Math.sqrt(Math.max(0, r * r - (chord * chord) / 4)) / chord) * (v[3] === v[4] ? 1 : -1)
      const cx = (x + a) / 2 - h * (b - y),
        cy = (y + b) / 2 + h * (a - x)
      const angle = (i, j) => (Math.atan2(j - cy, i - cx) / rad + 360) % 360
      const angles = [angle(x, y), angle(a, b)]
      emit(['A', cx, cy, r, ...(v[4] ? angles.reverse() : angles)])
      x = a
      y = b
    } else if (t === 'C' || t === 'Q') {
      const ox = x,
        oy = y
      for (let i = 1; i <= 48; i++) {
        const u = i / 48,
          w = 1 - u
        const at = (o, c, d, end) =>
          t === 'C'
            ? w ** 3 * o + 3 * w * w * u * c + 3 * w * u * u * d + u ** 3 * end
            : w * w * o + 2 * w * u * c + u * u * end
        line(at(ox, X(v[0]), X(v[2]), a), at(oy, Y(v[1]), Y(v[3]), b))
      }
    } else throw Error('未知投影曲线')
  }
  flush()
}
export function cadSheet(paths, bounds, title, count, src, settings, holes = [], model = null, preview = null) {
  const note = machiningNote(model)
  const spec = rules(settings)
  const d = writer(),
    svg = [],
    seen = new Set()
  const {
    lines,
    area: [l, b, r, t],
  } = template(src)
  check([l, b, r, t].every(valid) && r - l >= 80 && t - b >= 75)
  const [min, max] = bounds,
    [w, h, z] = max.map((n, i) => n - min[i])
  const k0 = Math.min((r - l - 40) / (w + h), (t - b - 38) / (h + z))
  const k = spec.scale || scales.find((n) => n <= k0)
  check(k <= k0, '所选比例超出绘图区，请减小比例或更换图框。')
  check(k > 0, '图框过小')
  const scale = k >= 1 ? k + ' : 1' : '1 : ' + Math.round(1 / k)
  let left = l,
    right = r,
    top = t,
    bottom = b
  const mark = (x, y) => {
    left = Math.min(left, x)
    right = Math.max(right, x)
    top = Math.max(top, y)
    bottom = Math.min(bottom, y)
  }
  function emit(layer, row, owner = d) {
    const [kind, x, y, a, v, c] = row
    check(
      row.slice(1, kind === 'T' ? 4 : undefined).every(valid) && svg.length < 40000,
      '图纸坐标或实体数量超限',
    )
    preview?.push([layer, ...row])
    let item
    mark(x, y)
    if (kind === 'L') {
      mark(a, v)
      item = '<line x1="' + x + '" y1="' + -y + '" x2="' + a + '" y2="' + -v + '"/>'
    } else if (kind === 'T') {
      mark(x, y + a)
      item =
        '<text x="' +
        x +
        '" y="' +
        -y +
        '" font-size="' +
        a +
        '" stroke="none" fill="#25365a">' +
        esc(v) +
        '</text>'
    } else {
      if (kind === 'C') {
        mark(x - a, y - a)
        mark(x + a, y + a)
        item = '<circle cx="' + x + '" cy="' + -y + '" r="' + a + '"/>'
      } else {
        const p = (deg) => [x + a * Math.cos(deg * rad), -y - a * Math.sin(deg * rad)].join(' ')
        if (layer === 'FRAME') {
          mark(x - a, y - a)
          mark(x + a, y + a)
        }
        item =
          '<path d="M' +
          p(v) +
          ' A' +
          a +
          ' ' +
          a +
          ' 0 ' +
          Number((c - v + 360) % 360 > 180) +
          ' 0 ' +
          p(c) +
          '"/>'
      }
    }
    entity(owner, layer, row)
    svg.push('<g class="' + layer + '">' + item + '</g>')
  }
  for (const row of lines) {
    if (row[0] === 'T')
      row[4] = row[4]
        .replaceAll('{{TITLE}}', () => title)
        .replaceAll('{{COUNT}}', String(count))
        .replaceAll('{{SCALE}}', scale)
    emit('FRAME', row)
  }
  const schedule =
    holes.length > 0 && holes.length <= 12 && r - l >= k * (w + h) + 124 && t - b > 6 * (holes.length + 2) + 5
  const x = (l + r - (schedule ? 84 : 0) - k * (w + h) - 18) / 2 + 6,
    y = (b + t - k * (h + z) - 18) / 2 - 4
  const origins = [
    [x - k * min[0], y + k * (z - min[1]) + 18],
    [x - k * min[0], y - k * min[2]],
    [x + k * (w - min[1]) + 18, y - k * min[2]],
  ]
  for (const j of spec.hidden ? [0, 1] : [0])
    paths.slice(0, 3).forEach((view, i) => {
      check(view[0], '投影为空')
      if (view[j])
        trace(view[j], ...origins[i], k, (row) => {
          let id = row.map((v) => (typeof v === 'number' ? fmt(v) : v)).join()
          if (row[0] === 'L' && (row[1] > row[3] || (row[1] === row[3] && row[2] > row[4])))
            id = ['L', ...row.slice(3).map(fmt), ...row.slice(1, 3).map(fmt)].join()
          if (!seen.has(id)) {
            seen.add(id)
            emit(j ? 'HIDDEN' : 'VISIBLE', row)
          }
        })
    })
  if (spec.iso && paths[3] && k * h > 20) {
    const [data, [u, v, dx, dy]] = paths[3]
    const scale = Math.min((k * h) / dx, (k * h - 6) / dy)
    const cx = x + k * (w + h / 2) + 18,
      cy = y + k * (z + h / 2) + 21
    trace(data, cx - (u + dx / 2) * scale, cy + (v + dy / 2) * scale, scale, (row) => emit('ISO', row))
    emit('ISO', ['T', cx - 7, cy - (h * k) / 2 - 2, 2.5, 'ISO / NTS'])
  }
  const labels = []
  for (const [i, hole] of holes.entries()) {
    const cx = x + k * hole.x,
      cy = y + k * (z + hole.y) + 18
    const arm = Math.min(4, (k * hole.diameter) / 2 + 1.2)
    emit('CENTER', ['L', cx - arm, cy, cx + arm, cy])
    emit('CENTER', ['L', cx, cy - arm, cx, cy + arm])
    if (holes.length <= 12 && k * hole.diameter >= 3) {
      const label = 'H' + (i + 1),
        span = label.length * 1.7
      const radius = (k * hole.diameter) / 2
      // Keep IDs off the centre lines, extension lines and adjacent holes.
      const inset = !note && radius > Math.hypot(span + 1, 4)
      const side = inset ? 0.9 : Math.max(arm, radius) + 0.7
      const dx = hole.x > w / 2 ? -1 : 1,
        dy = hole.y > h / 2 ? -1 : 1
      for (const [sx, sy] of [
        [dx, dy],
        [-dx, dy],
        [dx, -dy],
        [-dx, -dy],
      ]) {
        const lx = cx + (sx > 0 ? side : -side - span),
          ly = cy + (sy > 0 ? 1.1 : -3.2)
        const by = y + k * z + 18
        if (lx < x || lx + span > x + k * w || ly < by || ly + 2.1 > by + k * h) continue
        if (labels.some(([a, b, c]) => lx < c + 0.4 && lx + span > a - 0.4 && Math.abs(ly - b) < 2.7))
          continue
        if (
          holes.some((other) => {
            if (other === hole) return false
            const a = x + k * other.x,
              b = by + k * other.y
            return (
              Math.hypot(Math.max(lx - a, a - lx - span, 0), Math.max(ly - b, b - ly - 2.1, 0)) <
              (k * other.diameter) / 2 + 0.6
            )
          })
        )
          continue
        labels.push([lx, ly, lx + span])
        emit('CENTER', ['T', lx, ly, 2.1, label])
        break
      }
    }
  }
  // Place the schedule only in unused paper space to the right of all views.
  const tx = r - 74,
    ty = t - 5
  if (schedule) {
    const rows = [
      ['ID', 'X', 'Y', 'Z', 'DIA'],
      ...holes.map(({ x, y, z, diameter }, i) => ['H' + (i + 1), x, y, z, diameter]),
    ]
    const column = [0, 10, 26, 42, 58, 74]
    const lowest = ty - 6 * rows.length
    for (const offset of column) emit('TABLE', ['L', tx + offset, ty, tx + offset, lowest])
    for (const [i, row] of rows.entries()) {
      const y = ty - 6 * i
      emit('TABLE', ['L', tx, y, r, y])
      row.forEach((v, j) => {
        const str = typeof v === 'string' ? v : String(+v.toFixed(spec.digits))
        emit('TABLE', ['T', tx + column[j] + 1.2, y - 4, Math.min(2.4, 19 / str.length), str])
      })
    }
    emit('TABLE', ['L', tx, lowest, r, lowest])
    emit('TABLE', ['T', tx, lowest - 5, 2.3, 'OPENINGS    /    XYZ FROM MIN    /    mm'])
  }
  // Paper geometry lives in mm at scale k. DIMLFAC restores the measured
  // distance in model mm even after a CAD editor regenerates the anonymous block.
  const dimensions = []
  const style = d.addDimStyle('DRAWING_MM')
  Object.assign(style, {
    DIMLFAC: 1 / k,
    DIMDEC: spec.digits,
    DIMZIN: 8,
    DIMTXT: 2.9,
    DIMTSZ: 1,
    DIMEXO: 1,
    DIMEXE: 2,
    DIMTIH: 1,
    DIMTOH: 1,
    DIMTAD: 1,
    DIMLUNIT: 2,
  })
  function dim(px, py, n, axis, offset = 7, pair = null) {
    const vertical = axis !== 'X'
    const point = (a, b) => (vertical ? [px - b, py + a] : [px + a, py + b])
    const length = n * k
    const text = String(+n.toFixed(spec.digits))
    check(Number(text) > 0, '尺寸显示为零，请提高标注精度。')
    const sign = Math.sign(offset)
    const label = point(
      length / 2 - (vertical ? 1 : text.length * 0.8),
      offset + (vertical ? (sign < 0 ? -1.6 : 1.5 + text.length * 1.65) : 1.5),
    )
    const blockName = '*D' + (dimensions.length + 1)
    const block = d.blocks.addBlock(blockName, d.document.objects, false)
    block.flags = 1
    const line = (...points) => emit('DIM', ['L', ...points], block)
    for (const u of [0, length]) {
      line(...point(u, sign), ...point(u, offset + 2 * sign))
      line(...point(u - 1, offset - 1), ...point(u + 1, offset + 1))
    }
    line(...point(-1, offset), ...point(length + 1, offset))
    emit('DIM', ['T', ...label, 2.9, text], block)
    const item = d.addLinearDim(point3d(px, py), point3d(...point(length, 0)), {
      blockName,
      angle: vertical ? 90 : 0,
      layerName: 'DIM',
      styleName: style.name,
      definitionPoint: point3d(...point(length, offset)),
      middlePoint: point3d(label[0] + text.length * 0.8, label[1] + 1.25),
    })
    // DXF group 70 bit 32 marks an anonymous block owned by this dimension.
    item.dimensionType |= 32
    dimensions.push({
      kind: pair ? 'hole-span' : 'overall',
      axis,
      mm: +n.toFixed(5),
      text,
      ...(pair ? { pair } : {}),
    })
  }
  const y0 = y + k * z + 18
  dim(x, y0 + k * h, w, 'X')
  dim(x, y0, h, 'Y')
  dim(x, y, z, 'Z')
  // Only dimension clear end-to-end centre spans at the outer row/column.
  // Keep all marks inside the 18 mm gutters between views.
  if (spec.pitch && holes.length >= 2 && holes.length <= 12) {
    const entries = holes.map((hole, i) => ({ ...hole, id: 'H' + (i + 1) }))
    for (const axis of ['X', 'Y']) {
      const horizontal = axis === 'X',
        key = horizontal ? 'x' : 'y',
        cross = horizontal ? 'y' : 'x'
      const outer = horizontal ? Math.min(...entries.map((a) => a.y)) : Math.max(...entries.map((a) => a.x))
      const row = entries.filter((a) => a[cross] === outer).sort((a, b) => a[key] - b[key])
      if (row.length < 2) continue
      const a = row[0],
        end = row.at(-1),
        n = end[key] - a[key]
      if (
        n * k < 16 ||
        +n.toFixed(spec.digits) <= 0 ||
        (!horizontal && String(+n.toFixed(spec.digits)).length > 5)
      )
        continue
      const offset = -(7 + k * (horizontal ? outer : w - outer))
      dim(x + k * a.x, y0 + k * a.y, n, axis, offset, [a.id, end.id])
    }
  }
  if (note && y - b >= 6 && r - l >= note.length * 1.52) {
    emit('TABLE', ['T', l + 2, b + 1.5, 2.45, note])
  }
  const vb = [left - 5, -top - 5, right - left + 10, top - bottom + 10].join(' ')
  const xml =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
    vb +
    '" font-family="Arial,sans-serif" fill="none" stroke="#1b2848" stroke-width=".35"><style>.HIDDEN{stroke:#8593ac;stroke-width:.17;stroke-dasharray:2 1}.TABLE{stroke-width:.17}.CENTER{stroke:#567ba7;stroke-width:.13}.DIM{stroke:#5265b0;stroke-width:.2}.FRAME{stroke-width:.28}.ISO{stroke:#627398;stroke-width:.21}</style>' +
    svg.join('') +
    '</svg>'
  return {
    viewBox: [left - 5, bottom - 5, right - left + 10, top - bottom + 10],
    scale,
    dimensions,
    note,
    dxf: new Blob([d.stringify()], { type: 'application/dxf' }),
    sheet: new Blob([xml], { type: 'image/svg+xml' }),
  }
}
