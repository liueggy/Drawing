import { reference, fromRaster } from './image-model.mjs'
const $ = (id) => document.getElementById(id)
export function images({ external, busy, fail }) {
  let photo,
    ticket = 0
  const mode = $('photoMode')
  function sync() {
    $('visionMode').disabled = !external()
    if (!external() && mode.value === 'vision') mode.value = 'holes'
    const vision = mode.value === 'vision'
    $('depthField').hidden = vision || mode.value === 'turn'
    $('thresholdField').hidden = vision
    $('photoWidth').required = !!photo && !vision
    $('photoNote').textContent = vision
      ? '发送时将附图传给已连接的外部服务。宽度可留空。'
      : '本地近似建模 · 按上方数值取最大轮廓'
    $('photoBox').hidden = !photo
    $('modelPrompt').placeholder = photo
      ? vision
        ? '说明已知尺寸和允许估算的部分'
        : '直接发送生成模型，参数以上方为准'
      : '描述零件或修改，例如「安装孔直径改为 10 mm」'
    for (const id of ['photoMode', 'photoDepth', 'photoWidth', 'photoThreshold', 'photoRemove', 'photoAdd'])
      $(id).disabled = busy()
  }
  function clear() {
    ticket++
    photo = null
    $('refThumb').removeAttribute('src')
    sync()
  }
  async function attach(file) {
    if (!file || busy()) return
    const id = ++ticket
    try {
      const ref = await reference(file)
      if (ticket !== id || busy()) return
      photo = ref
      $('refThumb').src = ref.url
      $('cadError').textContent = ''
      mode.value = external() ? 'vision' : 'holes'
      $('photoWidth').value = external() ? '' : 100
      sync()
    } catch (e) {
      if (ticket === id) {
        clear()
        fail(e)
      }
    }
  }
  mode.onchange = () => {
    if (mode.value !== 'vision' && !$('photoWidth').value) $('photoWidth').value = 100
    sync()
  }
  $('photoAdd').onclick = () => $('photoFile').click()
  $('photoFile').onchange = (e) => {
    attach(e.target.files[0])
    e.target.value = ''
  }
  $('photoRemove').onclick = clear
  document.addEventListener('paste', (e) => {
    if (!$('modelDesk').hidden && !document.querySelector('dialog[open]') && e.clipboardData.files.length) {
      e.preventDefault()
      attach(e.clipboardData.files[0])
    }
  })
  $('modelDesk').ondragover = (e) => e.preventDefault()
  $('modelDesk').ondrop = (e) => {
    e.preventDefault()
    attach(e.dataTransfer.files[0])
  }
  return {
    sync,
    clear,
    has: () => !!photo,
    prepare() {
      if (!photo) return {}
      const width = $('photoWidth').valueAsNumber
      if (mode.value === 'vision') {
        if (!external()) throw Error('请先连接支持图片的外部模型。')
        return { context: { image: photo.url, referenceWidth: Number.isFinite(width) ? width : null } }
      }
      const plan = fromRaster(photo.raster, {
        mode: mode.value,
        width,
        depth: $('photoDepth').valueAsNumber,
        threshold: $('photoThreshold').valueAsNumber,
      })
      return { plan }
    },
  }
}
