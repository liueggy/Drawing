// Common contract for the desktop adapter, reviewed tasks and OCCT workers.
export function finishing(options = {}) {
  const { chamfer = 0, counterbore: bore } = options
  if (!Number.isFinite(chamfer) || chamfer < 0 || chamfer > 50000 || (chamfer && chamfer < 0.01))
    throw Error('倒角须为 0 或至少 0.01 mm。')
  const result = chamfer ? { chamfer } : {}
  if (bore !== undefined) {
    if (
      !bore ||
      typeof bore !== 'object' ||
      Array.isArray(bore) ||
      Object.keys(bore).some((k) => !['diameter', 'depth', 'index'].includes(k)) ||
      !Number.isFinite(bore.diameter) ||
      bore.diameter < 0.02 ||
      bore.diameter > 100000 ||
      !Number.isFinite(bore.depth) ||
      bore.depth < 0.01 ||
      bore.depth > 1000 ||
      (bore.index !== undefined && (!Number.isInteger(bore.index) || bore.index < 0 || bore.index >= 1000))
    )
      throw Error('请检查沉孔直径、深度和目标图元。')
    result.counterbore = {
      diameter: bore.diameter,
      depth: bore.depth,
      ...(bore.index !== undefined ? { index: bore.index } : {}),
    }
  }
  return result
}

export function finishText({ chamfer, counterbore: bore }) {
  return [
    bore &&
      (bore.index === undefined ? '全部圆孔' : '图元 ' + (bore.index + 1)) +
        ' · 沉孔 Ø' +
        bore.diameter +
        ' 深 ' +
        bore.depth,
    chamfer ? '顶面 C' + chamfer : '',
  ]
    .filter(Boolean)
    .join(' · ')
}
