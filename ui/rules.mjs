export const scales = [10, 5, 2, 1, 0.5, 0.25, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001]
export const defaults = {
  target: [null, null, null],
  tolerance: 0.1,
  scale: 0,
  digits: 3,
  hidden: true,
  iso: true,
  pitch: true,
}
export function rules(data = {}) {
  const s = { ...defaults, ...data }
  if (
    !data ||
    typeof data !== 'object' ||
    Array.isArray(data) ||
    Object.keys(data).some((k) => !Object.hasOwn(defaults, k)) ||
    !Array.isArray(s.target) ||
    s.target.length !== 3 ||
    !s.target.every((n) => n === null || (Number.isFinite(n) && n > 0 && n <= 100000)) ||
    !Number.isFinite(s.tolerance) ||
    s.tolerance < 0 ||
    s.tolerance > 1000 ||
    ![0, ...scales].includes(s.scale) ||
    ![0, 1, 2, 3].includes(s.digits) ||
    typeof s.hidden !== 'boolean' ||
    typeof s.pitch !== 'boolean' ||
    typeof s.iso !== 'boolean'
  )
    throw Error('请检查外形目标、验收偏差、精度与图纸比例。')
  return s
}
export function assess(size, settings) {
  const { target, tolerance } = rules(settings)
  return target.flatMap((value, i) =>
    value === null
      ? []
      : [
          {
            axis: 'XYZ'[i],
            target: value,
            actual: size[i],
            ok: Math.abs(size[i] - value) <= tolerance + 1e-7,
          },
        ],
  )
}
