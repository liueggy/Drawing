// Both the OCCT sampler and Three.js use world-space rotation, then translation.
export function validateMotion(motion, count) {
  const finite = (n) => Number.isFinite(n) && Math.abs(n) <= 10000
  const vec = (v) => Array.isArray(v) && v.length === 3 && v.every(finite)
  const fields = (o, keys) => o && typeof o === 'object' && Object.keys(o).every((k) => keys.includes(k))
  if (
    !fields(motion, ['samples', 'tracks']) ||
    !Number.isInteger(motion.samples) ||
    motion.samples < 2 ||
    motion.samples > 61 ||
    !Array.isArray(motion.tracks) ||
    !motion.tracks.length ||
    motion.tracks.length > count
  )
    throw Error('运动方案需要 2–61 个采样位置和至少一条有效轨迹。')
  const used = new Set()
  for (const t of motion.tracks) {
    if (
      !fields(t, ['index', 'axis', 'angle', 'pivot', 'travel']) ||
      !Number.isInteger(t.index) ||
      t.index < 0 ||
      t.index >= count ||
      used.has(t.index) ||
      !['X', 'Y', 'Z'].includes(t.axis) ||
      !finite(t.angle) ||
      !vec(t.travel) ||
      !vec(t.pivot) ||
      !(t.angle || t.travel.some((v) => v !== 0))
    )
      throw Error('请检查运动实例、旋转轴、角度与行程，每个实例只能有一条轨迹。')
    used.add(t.index)
  }
  return motion
}
export function motionCSV(report) {
  const rows = ['sample,fraction,instance_a,instance_b,status,volume_mm3']
  for (const { sample, fraction, collisions, unchecked } of report.frames) {
    for (const { pair, volume } of collisions)
      rows.push([sample, fraction, pair[0] + 1, pair[1] + 1, 'overlap', volume].join(','))
    if (unchecked) rows.push([sample, fraction, '', '', 'unchecked', ''].join(','))
    else if (!collisions.length) rows.push([sample, fraction, '', '', 'no_overlap', 0].join(','))
  }
  return rows.join('\r\n') + '\r\n'
}
