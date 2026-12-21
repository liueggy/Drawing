// Convert explicit dimensions to ordinary editable drawing.model/1 features.
export const presets = {
  plate: {
    name: '安装板',
    width: 120,
    depth: 80,
    height: 8,
    corner: 5,
    pitchX: 96,
    pitchY: 56,
    hole: 6.5,
    seat: 0,
    sink: 0,
  },
  flange: {
    name: '圆法兰',
    outside: 100,
    bore: 38,
    height: 12,
    pcd: 76,
    count: 6,
    hole: 8,
    seat: 0,
    sink: 0,
  },
}
export function generatePart(kind, p) {
  const def = Object.hasOwn(presets, kind) && presets[kind]
  if (
    !def ||
    !p ||
    Object.keys(p).some((k) => !Object.hasOwn(def, k)) ||
    Object.keys(def).some((k) => k !== 'name' && (!Number.isFinite(p[k]) || p[k] < 0 || p[k] > 5000))
  )
    throw Error('请填入正确的毫米尺寸。')
  const { height, hole, seat, sink } = p
  const tool = Math.max(hole, seat)
  if (height < 0.1 || hole < 0.1) throw Error('厚度和孔径不能小于 0.1 mm。')
  if ((seat || sink) && (seat <= hole || sink < 0.01 || sink >= height))
    throw Error('沉孔直径应大于通孔直径，深度须在零和板厚之间。')
  const features = []
  let placement
  if (kind === 'plate') {
    const { width, depth, corner, pitchX, pitchY } = p
    const dx = (width - pitchX) / 2,
      dy = (depth - pitchY) / 2
    if (corner * 2 >= Math.min(width, depth)) throw Error('圆角半径过大。')
    if (
      Math.min(pitchX, pitchY) <= tool ||
      Math.min(dx, dy) <= tool / 2 ||
      (dx < corner && dy < corner && Math.hypot(corner - dx, corner - dy) + tool / 2 >= corner)
    )
      throw Error('孔口重叠或越过板边，请检查孔距、孔径和圆角。')
    features.push({ op: 'add', shape: 'box', size: [width, depth, height], radius: corner })
    placement = { xy: [-pitchX / 2, -pitchY / 2], pattern: { grid: [2, 2], pitch: [pitchX, pitchY] } }
  } else {
    const { outside, bore, pcd, count } = p
    if (!Number.isInteger(count) || count < 2 || count > 24) throw Error('孔数应为 2 至 24 的整数。')
    if (bore < 0.1 || bore + tool >= pcd || pcd + tool >= outside || pcd * Math.sin(Math.PI / count) <= tool)
      throw Error('安装孔与中心孔、外缘或相邻孔过近。')
    features.push(
      { op: 'add', shape: 'cylinder', radius: outside / 2, height },
      { op: 'cut', shape: 'cylinder', radius: bore / 2, height: height + 2, at: [0, 0, -1] },
    )
    placement = { xy: [0, 0], pattern: { count, radius: pcd / 2 } }
  }
  const cut = (diameter, z) => ({
    op: 'cut',
    shape: 'cylinder',
    radius: diameter / 2,
    height: height - z + 1,
    at: [...placement.xy, z],
    pattern: structuredClone(placement.pattern),
  })
  features.push(cut(hole, -1))
  if (seat) features.push(cut(seat, height - sink))
  return {
    format: 'drawing.model/1',
    title: def.name,
    parts: [{ id: kind, name: def.name, color: '#778fc1', features }],
    instances: [{ part: kind }],
  }
}
export function parsePart(text) {
  const t = text
    .replace(/\s+|mm|毫米/gi, '')
    .replaceAll(/[xX*]/g, '×')
    .replaceAll(/[,，、]/g, '')
  const plate = t.match(
    /^(?:生成|创建|绘制)?安装板([\d.]+)×([\d.]+)×([\d.]+)孔距([\d.]+)×([\d.]+)孔径([\d.]+)(?:圆角([\d.]+))?(?:沉孔([\d.]+)深([\d.]+))?$/,
  )
  if (plate) {
    const [, width, depth, height, pitchX, pitchY, hole, corner = 0, seat = 0, sink = 0] = plate.map((v) =>
      v === undefined ? undefined : Number(v),
    )
    return generatePart('plate', { width, depth, height, pitchX, pitchY, hole, corner, seat, sink })
  }
  const flange = t.match(
    /^(?:生成|创建|绘制)?圆法兰外径([\d.]+)内径([\d.]+)厚([\d.]+)(?:分度圆|PCD)([\d.]+)均布(\d+)孔孔径([\d.]+)(?:沉孔([\d.]+)深([\d.]+))?$/i,
  )
  if (flange) {
    const [, outside, bore, height, pcd, count, hole, seat = 0, sink = 0] = flange.map((v) =>
      v === undefined ? undefined : Number(v),
    )
    return generatePart('flange', { outside, bore, height, pcd, count, hole, seat, sink })
  }
  if (/安装板|圆法兰/.test(text))
    throw Error('请点「新建零件」核对尺寸，或输入「安装板 120×80×8，孔距 96×56，孔径 6.5，圆角 5」。')
}
// Emit machining notes only when the entire feature sequence still matches
// the checked recipe. Arbitrary imported or manually altered cuts stay unlabelled.
export function machiningNote(model) {
  if (model?.instances?.length !== 1 || model.instances[0].angle) return ''
  try {
    const [base, ...cuts] = model.parts[0].features
    const kind = model.parts[0].id
    if (kind !== 'plate' && kind !== 'flange') return ''
    const disk = kind === 'flange'
    const height = disk ? base.height : base.size[2]
    const [holes, seat] = cuts.slice(disk ? 1 : 0)
    const p = {
      height,
      hole: holes.radius * 2,
      seat: seat ? seat.radius * 2 : 0,
      sink: seat ? height - seat.at[2] : 0,
    }
    if (disk)
      Object.assign(p, {
        outside: base.radius * 2,
        bore: cuts[0].radius * 2,
        pcd: holes.pattern.radius * 2,
        count: holes.pattern.count,
      })
    else
      Object.assign(p, {
        width: base.size[0],
        depth: base.size[1],
        corner: base.radius,
        pitchX: holes.pattern.pitch[0],
        pitchY: holes.pattern.pitch[1],
      })
    const generated = generatePart(kind, p)
    if (JSON.stringify(generated.parts[0].features) !== JSON.stringify(model.parts[0].features)) return ''
    const n = (v) => +v.toFixed(4)
    return [
      (p.count || 4) + 'x DIA ' + n(p.hole) + ' THRU',
      ...(seat ? ['C-BORE DIA ' + n(p.seat) + ' x ' + n(p.sink) + ' DEEP'] : []),
      ...(disk
        ? ['EQ SP ON PCD ' + n(p.pcd), 'CENTER DIA ' + n(p.bore) + ' THRU']
        : p.corner
          ? ['4x R' + n(p.corner)]
          : []),
    ].join('   /   ')
  } catch {
    return ''
  }
}
