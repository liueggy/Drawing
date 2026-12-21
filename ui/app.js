import { desktopControls } from './desktop.js'
import { createDesk } from './model.js'
import { appear } from './movement.js'
import { createReview } from './review.js'
import { createSolid } from './solid.js'
import {
  createIcons,
  FolderOpen,
  Save,
  FolderInput,
  Download,
  ListChecks,
  Undo2,
  Redo2,
  Rotate3d,
  Hand,
  Scan,
  Layers,
  Ruler,
  Grid3x3,
  RotateCcw,
  Eye,
  EyeOff,
  ChevronDown,
  Box,
  PanelLeft,
  DraftingCompass,
  SlidersHorizontal,
  Minus,
  Plus,
  PanelRightClose,
  X,
  Cpu,
  Layers2,
  CheckCheck,
  Boxes,
  Axis3d,
  Magnet,
  Slash,
  RectangleHorizontal,
  Circle,
  MousePointer2,
  PenLine,
  FilePlus2,
  Copy,
  Trash2,
  LockKeyhole,
  LockKeyholeOpen,
  Keyboard,
  Bot,
  Play,
  Pause,
  StepForward,
  Check,
  Sparkles,
  SquarePen,
  Workflow,
  CircleCheck,
  GitPullRequest,
  CircleQuestionMark,
  ArrowUp,
  ImagePlus,
  Settings,
} from 'lucide'
import { createSketch } from './sketch.js'
import { scene } from './scene.js'
const $ = (s) => document.getElementById(s)
function icons() {
  document.querySelectorAll('button[title]').forEach((b) => {
    if (!b.textContent.trim() || b.querySelector('span')) b.setAttribute('aria-label', b.title)
  })
  createIcons({
    icons: {
      FolderOpen,
      Save,
      FolderInput,
      Download,
      ListChecks,
      Undo2,
      Redo2,
      Rotate3d,
      Hand,
      Scan,
      Layers,
      Ruler,
      Grid3x3,
      RotateCcw,
      Eye,
      EyeOff,
      ChevronDown,
      Box,
      PanelLeft,
      DraftingCompass,
      SlidersHorizontal,
      Minus,
      Plus,
      PanelRightClose,
      X,
      Cpu,
      Layers2,
      CheckCheck,
      Boxes,
      Axis3d,
      Magnet,
      Slash,
      RectangleHorizontal,
      Circle,
      MousePointer2,
      PenLine,
      FilePlus2,
      Copy,
      Trash2,
      LockKeyhole,
      LockKeyholeOpen,
      Keyboard,
      Bot,
      Play,
      Pause,
      StepForward,
      Check,
      Sparkles,
      SquarePen,
      Workflow,
      CircleCheck,
      GitPullRequest,
      CircleQuestionMark,
      ArrowUp,
      ImagePlus,
      Settings,
    },
  })
  document.querySelectorAll('svg[data-lucide]').forEach((i) => i.removeAttribute('data-lucide'))
}
icons()
const names = ['上盖', '主控板', '底板'],
  keys = ['cover', 'pcb', 'base']
const initial = { width: 100, depth: 64, radius: 5, inset: 7, hole: 3.2, cover: 2, base: 3, gap: 12 }
let model = initial,
  data = [],
  part = 0,
  cad,
  drawing = false,
  pan = false,
  dims = true,
  grid = true,
  explode = 18,
  lastDistance = 18
let off = [false, false, false],
  undo = [],
  redo = [],
  sheetZoom = 1,
  offset = [0, 0],
  timer
const active = (id, v) => {
  $(id).classList.toggle('active', v)
  $(id).setAttribute('aria-pressed', v)
}
function notify(text) {
  $('toast').textContent = text
  $('toast').hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => ($('toast').hidden = true), 3300)
}
const wasmBytes = Uint8Array.from(atob('WASM_BASE64'), (v) => v.charCodeAt(0))
function parameters(m) {
  return Object.keys(initial).map((k) => m[k])
}
function compute(api, mode, id, args) {
  const ptr = api.compute(mode, id, ...args)
  const bytes = new Uint8Array(api.memory.buffer, Math.abs(ptr), api.length())
  if (ptr < 0) throw Error(new TextDecoder().decode(bytes))
  return mode === 0 ? JSON.parse(new TextDecoder().decode(bytes)) : bytes.slice()
}
let engine, sketch, solid, review
function checked(m) {
  if (!m || Object.keys(m).length !== 8 || !parameters(m).every(Number.isFinite))
    throw Error('参数文件内容不完整')
  return keys.map((_, i) => compute(engine, 0, i, parameters(m)))
}
function save(bytes, name) {
  const href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }))
  const a = document.createElement('a')
  a.href = href
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(href), 3000)
}
function saveLocal() {
  try {
    localStorage.setItem('drawing-sensor-v1', JSON.stringify(model))
    $('saved').textContent = '已自动保存'
  } catch {
    $('saved').textContent = '请手动保存'
  }
}
function apply(m, log = true) {
  if (review?.pending() && log) return review.tune(m)
  const geometry = checked(m)
  if (log) {
    undo.push(model)
    if (undo.length > 80) undo.shift()
    redo = []
  }
  model = m
  data = geometry
  saveLocal()
  review?.committed($('saved').textContent)
  render(true)
}
function select(i) {
  part = i
  review?.selectionChanged()
  off[i] = false
  render()
  $('left').classList.remove('open')
}
function tree() {
  $('parts').innerHTML = names
    .map(
      (name, i) =>
        '<div class="treeRow ' +
        (part === i ? 'active' : '') +
        '"><button><i data-lucide="' +
        (i === 1 ? 'cpu' : 'layers-2') +
        '"></i>' +
        name +
        '</button><button title="' +
        (off[i] ? '显示' : '隐藏') +
        name +
        '"><i data-lucide="' +
        (off[i] ? 'eye-off' : 'eye') +
        '"></i></button></div>',
    )
    .join('')
  ;[...$('parts').children].forEach((row, i) => {
    row.firstChild.onclick = () => select(i)
    row.lastChild.disabled = drawing
    row.lastChild.onclick = () => {
      off[i] = !off[i]
      render()
    }
  })
}
function properties() {
  const label = {
    width: '宽度 X',
    depth: '深度 Y',
    radius: '圆角 R',
    hole: '孔径 Ø',
    inset: '孔边距',
    base: '厚度',
    cover: '厚度',
    gap: '层间距',
  }
  const field = (k) =>
    '<label class="field">' +
    (label[k] || '厚度') +
    '<span class="value"><input type="number" step="0.1" id="p-' +
    k +
    '" aria-label="' +
    (label[k] || '厚度') +
    '" value="' +
    (k === 'pcb' ? 1.6 : model[k]) +
    '" ' +
    (k === 'pcb' ? 'disabled title="固定板厚"' : '') +
    '><small>mm</small></span></label>'
  // Keep focus and keyboard navigation intact when editing adjacent fields.
  if ($('params').dataset.part === String(part)) {
    for (const input of $('params').querySelectorAll('input:not([disabled])'))
      input.value = model[input.id.slice(2)]
  } else {
    $('params').dataset.part = part
    $('params').innerHTML =
      '<section><h3><i data-lucide="box"></i>' +
      names[part] +
      '</h3>' +
      field(keys[part]) +
      '</section><section><h3>共用尺寸</h3>' +
      ['width', 'depth', 'radius', 'gap'].map(field).join('') +
      '</section><section><h3>安装孔 × 4</h3>' +
      field('hole') +
      field('inset') +
      '</section>'
    for (const input of $('params').querySelectorAll('input:not([disabled])')) {
      input.onkeydown = (e) => {
        if (e.key === 'Enter') input.blur()
        if (e.key === 'Tab') {
          const fields = Array.from($('params').querySelectorAll('input:not([disabled])'))
          const next = fields[fields.indexOf(input) + (e.shiftKey ? -1 : 1)]
          if (next) {
            e.preventDefault()
            input.blur()
            $(next.id)?.focus()
          }
        }
      }
      input.onchange = () => {
        const k = input.id.slice(2),
          v = input.valueAsNumber
        try {
          if (v !== model[k]) apply({ ...model, [k]: v })
        } catch (error) {
          input.value = model[k]
          notify(error.message)
        }
      }
    }
  }
  $('pitch').textContent =
    +(model.width - 2 * model.inset).toFixed(2) + ' × ' + +(model.depth - 2 * model.inset).toFixed(2)
  $('height').textContent = +(model.cover + model.base + 2 * model.gap + 1.6).toFixed(2) + ' mm'
  $('details').innerHTML =
    '<h3 class="valid"><i data-lucide="check-check"></i>孔位对齐</h3><div>净面积<b>' +
    data[part].area.toFixed(1) +
    ' mm²</b></div><div>板件体积<b>' +
    ((data[part].area * data[part].thickness) / 1000).toFixed(2) +
    ' cm³</b></div><p>共用尺寸同步至三个板件。元器件、铜柱和指示灯仅供装配预览。</p>'
}
function render(rebuild = false) {
  const focused = document.activeElement?.id
  tree()
  properties()
  icons()
  if (focused?.startsWith('p-')) $(focused)?.focus({ preventScroll: true })
  $('undo').disabled = !undo.length
  $('redo').disabled = !redo.length
  if (cad) {
    if (rebuild) cad.build(model, data, part, off)
    else cad.update(part, off)
  }
  view()
}
function plot() {
  const w = model.width / 2,
    h = model.depth / 2,
    v = data[part]
  const path = v.rings.map((r) => 'M' + r.map(([x, y]) => x + ',' + -y).join('L') + 'Z').join(' ')
  let lines = ''
  function dim(x1, y1, x2, y2, d, label, vertical = false) {
    const a = vertical ? d : 0,
      b = vertical ? 0 : d,
      midX = (x1 + x2) / 2 + a,
      midY = (y1 + y2) / 2 + b
    lines +=
      '<path d="M' +
      x1 +
      ' ' +
      y1 +
      'l' +
      a +
      ' ' +
      b +
      ' M' +
      x2 +
      ' ' +
      y2 +
      'l' +
      a +
      ' ' +
      b +
      '" stroke-width=".14"/><line x1="' +
      (x1 + a) +
      '" y1="' +
      (y1 + b) +
      '" x2="' +
      (x2 + a) +
      '" y2="' +
      (y2 + b) +
      '" marker-start="url(#ar)" marker-end="url(#ar)"/><text transform="translate(' +
      midX +
      ' ' +
      midY +
      ') rotate(' +
      (vertical ? -90 : 0) +
      ')" y="-1.4">' +
      label +
      '</text>'
  }
  const x = w - model.inset,
    y = h - model.inset
  dim(-w, -h, w, -h, -10, model.width)
  dim(-w, -h, -w, h, -10, model.depth, true)
  dim(-x, y, x, y, model.inset + 10, +(2 * x).toFixed(3))
  dim(x, -y, x, y, model.inset + 10, +(2 * y).toFixed(3), true)
  for (const a of [-x, x])
    for (const b of [-y, y]) {
      lines += '<path stroke-width=".18" d="M' + a + ' ' + (b - 3) + 'v6M' + (a - 3) + ' ' + b + 'h6"/>'
    }
  lines +=
    '<text x="0" y="' +
    (h + 18) +
    '">4 × Ø' +
    model.hole +
    '  ·  R' +
    model.radius +
    '  ·  t ' +
    v.thickness +
    ' mm</text>'
  $('sheet').innerHTML =
    '<svg viewBox="' +
    [-w - 24, -h - 24, w * 2 + 48, h * 2 + 55].join(' ') +
    '"><defs><marker id="ar" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto-start-reverse"><path fill="#5654d7" d="M0 0 L6 3 L0 6Z"/></marker></defs><path fill="#eff7fb" stroke="#234765" stroke-width=".38" fill-rule="evenodd" d="' +
    path +
    '"/><g stroke="#5654d7" font-family="sans-serif" text-anchor="middle" font-size="3.5" stroke-width=".24" fill="#5654d7">' +
    (dims ? lines : '') +
    '</g></svg>'
  transformSheet()
}
function transformSheet() {
  $('sheet').firstChild.style.transform =
    'translate(' + offset[0] + 'px,' + offset[1] + 'px) scale(' + sheetZoom + ')'
  zoomText(sheetZoom)
}
function zoomText(z) {
  $('percent').textContent = Math.round(z * 100) + '%'
}
function view() {
  if (sketch?.visible()) return
  review?.sync()
  $('partLabels').hidden = drawing || !explode
  $('scene').hidden = drawing
  $('sheet').hidden = !drawing
  $('iso').hidden = drawing
  $('info').textContent = drawing
    ? names[part] + '  /  俯视图 · mm'
    : (explode ? '分解视图' : '装配视图') + '  /  ' + names[part]
  active('draft', drawing)
  active('assembly', !drawing)
  active('explode', !drawing && explode > 0)
  active('dims', drawing && dims)
  active('pan', pan || drawing)
  active('rotate', !pan && !drawing)
  active('grid', grid)
  $('rotate').disabled = drawing
  $('explode').disabled = drawing
  $('assembly').disabled = !cad
  $('sheet').classList.toggle('grid', grid)
  $('explodeRange').hidden = drawing
  document.querySelector('.floatbar label').hidden = drawing
  $('rangeSep').hidden = drawing
  $('hint').textContent = drawing ? '拖动平移 · 滚轮缩放' : '拖动旋转 · 滚轮缩放 · 右键平移'
  if (drawing) plot()
  else cad.resize()
}
function zoom(factor) {
  if (sketch?.visible()) return sketch.zoom(factor)
  if (!drawing) return cad.zoom(factor)
  sheetZoom = factor ? Math.max(0.35, Math.min(6, sheetZoom * factor)) : 1
  transformSheet()
}
function fit() {
  if (sketch?.visible()) return sketch.fit()
  if (!drawing) return cad.fit()
  offset = [0, 0]
  zoom(0)
}
function distance(d) {
  if (d) lastDistance = d
  explode = d
  $('explodeRange').value = d
  cad.spread(d)
  view()
}
$('sheet').onwheel = (e) => {
  e.preventDefault()
  zoom(e.deltaY < 0 ? 1.12 : 1 / 1.12)
}
$('sheet').onpointerdown = (e) => $('sheet').setPointerCapture(e.pointerId)
$('sheet').onpointermove = (e) => {
  if ($('sheet').hasPointerCapture(e.pointerId)) {
    offset[0] += e.movementX
    offset[1] += e.movementY
    transformSheet()
  }
}
$('explodeRange').oninput = (e) => distance(+e.target.value)
$('expand').onclick = () => {
  $('parts').hidden = !$('parts').hidden
  $('expand').firstChild.style.transform = $('parts').hidden ? 'rotate(-90deg)' : ''
}
$('treeBtn').onclick = () => {
  $('left').classList.toggle('open')
  $('right').classList.remove('open')
}
$('hideTree').onclick = () => $('left').classList.remove('open')
$('attrBtn').onclick = () => {
  $('right').classList.toggle('open')
  $('left').classList.remove('open')
}
$('closeAttr').onclick = () => $('right').classList.remove('open')
$('showAll').onclick = () => {
  off.fill(false)
  render()
}
function returnToModel() {
  if (!sketch?.visible()) return
  sketch.leave()
  $('projectName').textContent = '环境传感器模组'
  $('saved').textContent = '本地项目'
  $('undo').disabled = !undo.length
  $('redo').disabled = !redo.length
  review?.sync()
}
$('assembly').onclick = () => {
  returnToModel()
  drawing = false
  view()
  tree()
  icons()
}
$('draft').onclick = () => {
  returnToModel()
  drawing = true
  view()
  tree()
  icons()
}
$('rotate').onclick = () => {
  pan = false
  cad.pan(false)
  view()
}
$('pan').onclick = () => {
  if (sketch?.visible()) return sketch.pan()
  pan = true
  cad?.pan(true)
  view()
}
$('fit').onclick = $('iso').onclick = fit
$('explode').onclick = () => distance(explode ? 0 : lastDistance)
$('dims').onclick = () => {
  dims = drawing ? !dims : true
  $('draft').click()
}
$('grid').onclick = () => {
  if (sketch?.visible()) return sketch.toggleGrid()
  grid = !grid
  cad?.grid(grid)
  view()
}
$('minus').onclick = () => zoom(0.8)
$('plus').onclick = () => zoom(1.25)
$('percent').onclick = () => zoom(0)
$('undo').onclick = () => {
  if (sketch?.visible()) return sketch.undo()
  if (review?.pending()) return
  if (undo.length) {
    redo.push(model)
    apply(undo.pop(), false)
  }
}
$('redo').onclick = () => {
  if (sketch?.visible()) return sketch.redo()
  if (review?.pending()) return
  if (redo.length) {
    undo.push(model)
    apply(redo.pop(), false)
  }
}
$('reset').onclick = () => {
  if (sketch?.visible()) return sketch.reset()
  off.fill(false)
  apply(initial)
  if (cad) distance(18)
  fit()
}
$('save').onclick = () =>
  sketch?.visible() ? sketch.saveFile() : save(JSON.stringify(model, null, 2), '传感器模组.drawing')
$('load').onclick = () => $('file').click()
$('file').onchange = async (e) => {
  const f = e.target.files[0]
  e.target.value = ''
  if (!f) return
  try {
    if (f.size > 524288) throw Error('文件过大')
    const doc = JSON.parse(await f.text())
    if (sketch.busy()) return notify('请先应用或取消草图预览')
    if (doc?.format === 'drawing.sketch/1') {
      sketch.open(doc)
      notify('已打开草图')
      return
    }
    checked(doc)
    if (review?.pending()) return notify('请先在装配窗口采纳或放弃方案')
    returnToModel()
    apply(doc)
    fit()
    notify('已打开参数文件')
  } catch (error) {
    notify('无法打开，请选择有效的 Drawing 参数文件')
  }
}
document.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.target.matches('input, select, textarea')) return
  if (document.body.classList.contains('modeling')) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault()
      $('modelSave').click()
    }
    if (e.key.toLowerCase() === 'f') $('modelFit').click()
    return
  }
  if (sketch?.visible() && sketch.key(e)) return
  const k = e.key.toLowerCase()
  if (e.ctrlKey || e.metaKey) {
    if (k === 'z' || k === 's' || k === 'y') {
      e.preventDefault()
      $(k === 's' ? 'save' : k === 'y' || e.shiftKey ? 'redo' : 'undo').click()
    }
  } else if (k === 'f') fit()
})

// Only immutable snapshots cross the worker boundary. Keep at most 12 results.
const jobs = []
let parallel = 1,
  listing = false,
  serial = 0
const workerCode =
  'const compute=' +
  compute.toString() +
  ';onmessage=async({data:d})=>{try{const {instance}=await WebAssembly.instantiate(d.wasm);const b=compute(instance.exports,d.mode,d.part,d.args);postMessage(b,[b.buffer])}catch(e){postMessage(String(e))}}'
const workerUrl = URL.createObjectURL(new Blob([workerCode], { type: 'text/javascript' }))
function refresh() {
  const pending =
    (solid?.running() ? 1 : 0) + jobs.filter((j) => j.state === '等待' || j.state === '执行中').length
  $('count').textContent = pending ? String(pending) : ''
  $('status').textContent = pending ? '后台任务 ' + pending : '就绪'
  if (listing && $('dialog').open) listJobs()
}
function pump() {
  while (jobs.filter((j) => j.worker).length < parallel) {
    const j = jobs.find((j) => j.state === '等待')
    if (!j) break
    j.state = '执行中'
    try {
      j.worker = new Worker(workerUrl)
      const finish = (state, bytes) => {
        if (!j.worker) return
        j.worker.terminate()
        j.worker = null
        clearTimeout(j.timer)
        j.state = state
        j.bytes = bytes
        pump()
      }
      j.worker.onmessage = (e) => (e.data instanceof Uint8Array ? finish('完成', e.data) : finish('失败'))
      j.worker.onerror = () => finish('失败')
      j.timer = setTimeout(() => finish('超时'), 15000)
      j.worker.postMessage({ wasm: wasmBytes, mode: j.mode, part: j.part, args: j.args })
    } catch {
      j.worker?.terminate()
      j.state = '失败'
      j.worker = null
    }
  }
  refresh()
}
function modal(title) {
  $('dialogTitle').textContent = title
  if (!$('dialog').open) $('dialog').showModal()
}
$('close').onclick = () => $('dialog').close()
$('tasks').onclick = () => {
  listing = true
  modal('任务中心')
  listJobs()
}
function listJobs() {
  const c = $('content')
  c.innerHTML = '<p>并发上限 ' + parallel + ' · 保留最近 12 项，关闭页面前请下载结果。</p>'
  if (!solid?.listing(c) && !jobs.length) c.innerHTML += '<p>暂无任务。点击「导出」生成板件文件。</p>'
  for (const j of [...jobs].reverse()) {
    const row = document.createElement('div')
    row.className = 'job'
    row.innerHTML =
      '<span>#' +
      j.id +
      ' ' +
      names[j.part] +
      ' · ' +
      j.ext +
      '<br><small>' +
      j.args[0] +
      ' × ' +
      j.args[1] +
      ' mm</small></span><small>' +
      j.state +
      '</small><button></button>'
    const b = row.lastChild
    if (j.bytes) {
      b.textContent = '下载'
      b.onclick = () => save(j.bytes, keys[j.part] + '-' + j.id + '.' + j.ext.toLowerCase())
    } else if (j.state === '执行中' || j.state === '等待') {
      b.textContent = '取消'
      b.onclick = () => {
        clearTimeout(j.timer)
        j.worker?.terminate()
        j.worker = null
        j.state = '已取消'
        pump()
      }
    } else {
      b.textContent = '重试'
      b.onclick = () => {
        j.state = '等待'
        pump()
      }
    }
    c.append(row)
  }
}
$('export').onclick = () => {
  if (sketch?.visible()) return sketch.exportFile()
  listing = false
  modal('导出板件')
  $('content').innerHTML =
    '<label>选择板件<select id="target">' +
    names
      .concat('全部板件（分别生成）')
      .map((n) => '<option>' + n + '</option>')
      .join('') +
    '</select></label><label>格式<select id="format"><option>DXF · 二维轮廓</option><option>STL · 三维实体</option><option>DXF + STL</option></select></label><label>后台任务<select id="limit"><option>节省内存 · 单任务</option><option>并行 · 最多 2 个任务</option></select></label><p>按当前参数快照生成独立板件，单位为毫米。不包含预览用的电子元件和铜柱。</p><button class="primary" id="submit">生成文件</button>'
  $('target').selectedIndex = part
  $('limit').selectedIndex = parallel - 1
  $('submit').onclick = () => {
    parallel = $('limit').selectedIndex + 1
    const ids = $('target').selectedIndex === 3 ? [0, 1, 2] : [$('target').selectedIndex]
    const modes = [[1], [2], [1, 2]][$('format').selectedIndex]
    const excess = jobs.length + ids.length * modes.length - 12
    const done = jobs.filter((j) => !j.worker && j.state !== '等待')
    if (excess > done.length) {
      $('submit').textContent = '队列已满，请稍后再试'
      return
    }
    if (excess > 0 && !confirm('将移除最早的 ' + excess + ' 个已结束任务。请先下载需要的文件。继续吗？'))
      return
    for (let i = 0; i < excess; i++) jobs.splice(jobs.indexOf(done[i]), 1)
    for (const id of ids)
      for (const mode of modes)
        jobs.push({
          id: ++serial,
          part: id,
          mode,
          args: parameters(model),
          state: '等待',
          ext: mode === 1 ? 'DXF' : 'STL',
        })
    $('tasks').click()
    pump()
  }
}
async function init() {
  engine = (await WebAssembly.instantiate(wasmBytes)).instance.exports
  try {
    const previous = JSON.parse(localStorage.getItem('drawing-sensor-v1'))
    if (previous) {
      checked(previous)
      model = previous
      $('saved').textContent = '已恢复'
    }
  } catch {}
  data = checked(model)
  if (LITE) {
    drawing = true
    for (const id of ['assembly', 'rotate', 'explode']) $(id).hidden = true
    document.title = 'Drawing 图灵 · 二维轻量版'
  } else
    try {
      cad = scene($('scene'), select, zoomText)
    } catch {
      drawing = true
      notify('当前设备未启用 WebGL 2，使用二维工程图')
    }
  solid = createSolid({ snapshot: () => sketch.snapshotForSolid(), save, refresh, notify })
  sketch = createSketch({ active, icons, notify, save, engine, solid })
  review = createReview({
    read: () => model,
    checked,
    notify,
    selection: () => ({ id: keys[part], name: names[part] }),
    history: () => [undo.length, redo.length],
    saved: $('saved').textContent,
    editing: () => sketch.visible(),
    preview(next, geometry = checked(next)) {
      model = next
      data = geometry
      render(true)
    },
    commit(previous, next) {
      model = previous
      apply(next)
    },
  })
  desktopControls(save)
  if (!LITE) createDesk({ solid, save })
  for (const id of ['assembly', 'draft', 'sketchTab'])
    $(id).addEventListener('click', () => appear($('canvas')))
  appear(document.querySelector('main'))
  review.begin()
  if (!review.pending()) render(true)
  refresh()
  if (window.desktop && !LITE) $('modelTab').click()
  window.dispatchEvent(new Event('drawing:ready'))
}
init().catch((err) => {
  window.desktop?.log('ui', 'failed', 0, 'load')
  $('status').textContent = '初始化失败'
  console.error(err)
})
