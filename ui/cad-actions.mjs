import { validateMates } from './mates.mjs'
import { validateMotion } from './motion-plan.mjs'
import { rules } from './rules.mjs'
export function applyAction(model, action) {
  if (!model || !action) throw Error('请先建立模型。')
  const next = structuredClone(model)
  if (action.type === 'part') {
    const inst = next.instances[action.index]
    if (!Number.isInteger(action.index) || !inst) throw Error('实例不存在')
    const part = next.parts.find((p) => p.id === inst.part)
    return { format: next.format, title: part.name, parts: [part], instances: [{ part: part.id }] }
  }
  if (action.type === 'mates') {
    next.mates = structuredClone(validateMates(action.mates, next.instances.length))
    return next
  }
  if (action.type === 'motion') {
    next.motion = structuredClone(validateMotion(action.motion, next.instances.length))
    return next
  }
  if (action.type !== 'edit' || !Number.isInteger(action.feature)) throw Error('未知操作或特征编号无效')
  const feature = next.parts.find((p) => p.id === action.part)?.features[action.feature]
  if (!feature || !action.values || !Object.keys(action.values).length) throw Error('请提供有效的特征变更。')
  function valid(a, b) {
    if (typeof a === 'number') return Number.isFinite(b)
    if (Array.isArray(a))
      return Array.isArray(b) && a.length === b.length && a.every((v, i) => valid(v, b[i]))
    return false
  }
  for (const [key, value] of Object.entries(action.values)) {
    if (!Object.hasOwn(feature, key) || !valid(feature[key], value)) throw Error('仅允许修改已有数值参数。')
    feature[key] = structuredClone(value)
  }
  return next
}
export function protectRules(model, current) {
  if (!model?.parts) throw Error('未收到模型')
  const next = { ...model }
  delete next.spec
  if (current?.spec) next.spec = rules(current.spec)
  return next
}
