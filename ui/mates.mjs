// Translation constraints use final, rotated solid extents, never display meshes.
// An instance with no incoming mate on an axis fixes that coordinate.
import { Solver, Variable, Constraint, Operator } from 'kiwi.js'
const anchors = ['min', 'center', 'max', 'origin']
const axes = 'XYZ'
export function validateMates(mates, count) {
  if (!Array.isArray(mates) || mates.length > 144) throw Error('最多支持 144 条装配约束。')
  for (const [i, m] of mates.entries()) {
    if (
      !m ||
      typeof m !== 'object' ||
      Object.keys(m).some((k) => !['base', 'target', 'axis', 'from', 'to', 'gap'].includes(k)) ||
      ![m.base, m.target].every((n) => Number.isInteger(n) && n >= 0 && n < count) ||
      m.base === m.target ||
      !['X', 'Y', 'Z'].includes(m.axis) ||
      !anchors.includes(m.from) ||
      !anchors.includes(m.to) ||
      !Number.isFinite(m.gap) ||
      Math.abs(m.gap) > 10000
    )
      throw Error('装配约束 ' + (i + 1) + ' 的实例、基准或偏移无效。')
  }
  return mates
}
const round = (v) => +v.toFixed(7)
export function solveMates(instances, mates, bounds) {
  validateMates(mates, instances.length)
  const points = instances.map((p) => [...(p.at ?? [0, 0, 0])])
  const offsets = (i, k, side) => {
    const [min, max] = bounds[i]
    return { origin: 0, min: min[k], max: max[k], center: (min[k] + max[k]) / 2 }[side]
  }
  const rows = mates.map((m, index) => {
    const k = axes.indexOf(m.axis)
    return { ...m, index, k, delta: round(offsets(m.base, k, m.from) - offsets(m.target, k, m.to) + m.gap) }
  })
  for (const [k, axis] of [...axes].entries()) {
    const active = rows.filter((r) => r.k === k)
    if (!active.length) continue
    const solver = new Solver()
    const vars = instances.map((_, i) => new Variable(String(i)))
    const targets = new Set(active.map((r) => r.target))
    const grounded = new Set()
    vars.forEach((v, i) => {
      if (!targets.has(i)) {
        grounded.add(i)
        solver.addConstraint(new Constraint(v, Operator.Eq, points[i][k]))
      }
    })
    for (const r of active) {
      try {
        solver.addConstraint(new Constraint(vars[r.target].minus(vars[r.base]), Operator.Eq, r.delta))
      } catch {
        throw Error(
          '约束 ' +
            (r.index + 1) +
            ' 与其他定位条件冲突，请检查 #' +
            (r.target + 1) +
            ' 的 ' +
            axis +
            ' 向偏移。',
        )
      }
    }
    // Reject a floating loop rather than letting the solver choose an arbitrary origin.
    for (let prev = -1; prev !== grounded.size; ) {
      prev = grounded.size
      for (const { base, target } of active) {
        if (grounded.has(base)) grounded.add(target)
        if (grounded.has(target)) grounded.add(base)
      }
    }
    if (grounded.size !== instances.length) throw Error(axis + ' 向约束形成悬空闭环，请留一个固定基准。')
    solver.updateVariables()
    for (const i of targets) {
      const value = round(vars[i].value())
      if (!Number.isFinite(value) || Math.abs(value) > 10000) throw Error('求解位置超出 ±10000 mm。')
      points[i][k] = value
    }
  }
  const relations = rows.map(({ index, k, delta, ...m }) => {
    const actual = round(points[m.target][k] - points[m.base][k] - delta + m.gap)
    if (Math.abs(actual - m.gap) > 1e-6) throw Error('约束 ' + (index + 1) + ' 残差超限。')
    return { ...m, actual }
  })
  return { placed: instances.map((inst, i) => ({ ...inst, at: points[i] })), relations }
}
