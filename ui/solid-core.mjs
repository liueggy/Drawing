import { projectSheet } from './projection.mjs'
// Adapter shared by the browser Worker and Node. All solid operations go to OCCT.
import {
  drawRoundedRectangle,
  makeBox,
  makeCylinder,
  measureVolume,
  measureDistanceBetween,
  setOC,
} from 'replicad'

const limit = 128
export function inputs(sketch, thickness, radius) {
  if (
    sketch?.format !== 'drawing.sketch/1' ||
    !Array.isArray(sketch.entities) ||
    sketch.entities.length > 1000
  )
    throw Error('需要有效的二维草图')
  const outer = [],
    cuts = []
  for (const [i, e] of sketch.entities.entries()) {
    const id = '图元 ' + (i + 1)
    if (!e || ![0, 1, 2].includes(e.layer)) throw Error(id + ' 图层无效')
    if (e.layer === 2) continue
    if (!['rect', 'circle'].includes(e.kind))
      throw Error(id + ' 是开放轮廓，请移到辅助线层。仅支持矩形和圆。')
    if (
      ![e.x, e.y, e.a, e.b].every((v) => Number.isFinite(v) && Math.abs(v) <= 100000) ||
      e.a < 0.01 ||
      (e.kind === 'rect' ? e.b < 0.01 : e.b !== 0)
    )
      throw Error(id + ' 尺寸或坐标无效')
    ;(e.layer === 0 ? outer : cuts).push(e)
  }
  if (outer.length !== 1) throw Error('请在轮廓层保留一个矩形或圆，其余开孔放在开孔层。')
  if (cuts.length > limit) throw Error('单次拉伸最多支持 ' + limit + ' 个开孔')
  if (!Number.isFinite(thickness) || thickness < 0.1 || thickness > 1000)
    throw Error('厚度须在 0.1 到 1000 mm 之间')
  const profile = outer[0]
  if (
    !Number.isFinite(radius) ||
    radius < 0 ||
    (radius > 0 && (profile.kind !== 'rect' || 2 * radius >= Math.min(profile.a, profile.b) || radius < 0.01))
  )
    throw Error('外角圆角仅用于矩形，半径设为 0 或小于短边的一半，最小非零值 0.01 mm。')
  return { profile, cuts, thickness, radius }
}

function prism({ kind, x, y, a, b }, h, r = 0, extra = 0) {
  if (kind === 'circle') return makeCylinder(a, h + 2 * extra, [x, y, -extra])
  if (r)
    return drawRoundedRectangle(a, b, r)
      .sketchOnPlane('XY')
      .extrude(h)
      .translate(x + a / 2, y + b / 2, 0)
  return makeBox([x, y, -extra], [x + a, y + b, h + extra])
}

export function generate(oc, { profile, cuts, thickness, radius }) {
  setOC(oc)
  const base = prism(profile, thickness, radius)
  let part = base,
    volume = measureVolume(base),
    redundant = 0
  for (const [i, e] of cuts.entries()) {
    // Extend through both end faces to avoid coincident caps.
    const tool = prism(e, thickness, 0, 1)
    const next = part.cut(tool)
    const remaining = measureVolume(next)
    if (!(remaining > 0)) throw Error('第 ' + (i + 1) + ' 个开孔移除了整个实体')
    if (volume - remaining <= Math.max(1e-10, volume * 1e-12)) {
      if (measureDistanceBetween(base, tool) > 1e-7) throw Error('第 ' + (i + 1) + ' 个开孔在外轮廓之外')
      redundant++
      continue
    }
    part = next
    volume = remaining
  }
  if (part.solids.length !== 1) throw Error('结果包含多个分离实体，请检查开孔位置')
  const check = new oc.BRepCheck_Analyzer(part.wrapped)
  try {
    if (!check.IsValid()) throw Error('Open CASCADE 实体校验未通过，请检查相切或重叠的轮廓')
  } finally {
    check.delete()
  }
  const [min, max] = part.boundingBox.bounds
  const size = max.map((v, i) => v - min[i])
  const step = part.blobSTEP()
  const stl = part.blobSTL({ binary: true, tolerance: 0.02, angularTolerance: 0.15 })
  if (step.size < 100 || stl.size <= 84) throw Error('内核未能完成文件导出')
  // Keep the checked STEP and mesh usable even if HLR cannot project a face.
  let svg = null
  try {
    svg = projectSheet(part, [min, max], profile.kind === 'rect')
  } catch (error) {
    console.warn('三视图生成失败', error)
  }
  return { step, stl, svg, metrics: { volume, size, redundant, operations: cuts.length } }
}
