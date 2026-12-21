import { finishText, finishing } from './finishing.mjs'

// A single disclosure shared by the review and the standalone extrusion dialog.
export function finishControls(host, onEdit) {
  host.append(document.getElementById('finishTemplate').content.cloneNode(true))
  const label = host.querySelector('summary')
  const [edge, diameter, depth] = host.querySelectorAll('input')
  let index
  function read() {
    const options = {}
    if (edge.value || edge.validity.badInput) options.chamfer = edge.valueAsNumber
    if (diameter.value || depth.value || diameter.validity.badInput || depth.validity.badInput) {
      options.counterbore = { diameter: diameter.valueAsNumber, depth: depth.valueAsNumber }
      if (index !== undefined) options.counterbore.index = index
    }
    return finishing(options)
  }
  function summary() {
    try {
      label.textContent = finishText(read()) || '倒角与沉孔'
    } catch (e) {
      label.textContent = '请补全加工尺寸'
    }
  }
  function set(options) {
    const bore = options.counterbore
    index = bore?.index
    edge.value = options.chamfer || ''
    diameter.value = bore?.diameter ?? ''
    depth.value = bore?.depth ?? ''
    host.querySelector('small').textContent =
      index === undefined ? '全部圆孔 · mm' : '图元 ' + (index + 1) + ' · mm'
    host.open = false
    summary()
  }
  host.oninput = () => {
    summary()
    onEdit()
  }
  host.querySelector('button').onclick = () => {
    set({})
    onEdit()
  }
  return {
    read,
    set,
    disable: (flag) => {
      host.querySelector('fieldset').disabled = flag
    },
  }
}
