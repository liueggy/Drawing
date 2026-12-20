import { viewSolid } from './solid-view.js'
import { format } from './geometry.js'

const $ = (id) => document.getElementById(id)
const renderMesh = LITE ? null : viewSolid
const number = (value) => String(+value.toFixed(3))
const sizeText = (values) => values.map(number).join(' × ') + ' mm'
const validSize = (value) => Number.isFinite(value) && value > 0

// The sketch plan is still validated and interpreted by Rust.
export function taskOptions(task) {
  if (
    task.format !== 'drawing.task/1' ||
    !task.plan ||
    !task.extrude ||
    Object.keys(task).some((key) => !['format', 'plan', 'extrude', 'expectedSize'].includes(key)) ||
    Object.keys(task.extrude).some((key) => !['thickness', 'radius'].includes(key))
  )
    throw Error('需要草图计划与拉伸参数。')
  const { thickness, radius = 0 } = task.extrude
  if (
    !Number.isFinite(thickness) ||
    thickness < 0.1 ||
    thickness > 1000 ||
    !Number.isFinite(radius) ||
    radius < 0 ||
    radius > 50000
  )
    throw Error('请检查厚度和外圆角半径。')
  const target = task.expectedSize
  if (target !== undefined && (!Array.isArray(target) || target.length !== 3 || !target.every(validSize)))
    throw Error('目标尺寸应为三个正数，依次为 X、Y、Z，单位为 mm。')
  return { thickness, radius }
}

// A checked result belongs to one immutable plan, never to the live sketch.
// Seeking only changes the visible prefix. The final geometry stays deterministic.
export function createBuildReview(solid, changed) {
  const card = $('buildCard'),
    panel = $('partPreview')
  let task = null,
    state = null,
    finalDoc,
    output,
    cancel,
    viewer,
    generation = 0,
    token = 0,
    show3D = false,
    warning = ''
  function release() {
    generation++
    viewer?.dispose()
    viewer = null
    if (!panel.hidden && document.body.classList.contains('previewing'))
      $('hint').textContent = '预览副本 · 拖动画布平移 · 滚轮缩放'
    panel.hidden = true
    document.body.classList.remove('review3d')
  }
  function settings() {
    return { thickness: $('buildDepth').valueAsNumber, radius: $('buildRadius').valueAsNumber }
  }
  function detail(label, value) {
    const row = document.createElement('div'),
      name = document.createElement('span'),
      result = document.createElement('b')
    name.textContent = label
    result.textContent = value
    row.append(name, result)
    $('buildDetails').append(row)
  }
  function showView(mesh) {
    show3D = mesh
    $('reviewSketch').setAttribute('aria-pressed', !mesh)
    $('reviewMesh').setAttribute('aria-pressed', mesh)
    if (!mesh) {
      release()
      return
    }
    $('hint').textContent = '拖动旋转 · 滚轮缩放 · 右键平移'
    if (!panel.hidden) return
    panel.hidden = false
    document.body.classList.add('review3d')
    const token = ++generation
    output.stl
      .arrayBuffer()
      .then((bytes) => {
        if (token === generation) viewer = renderMesh($('proposalMesh'), bytes)
      })
      .catch(() => {
        if (token !== generation) return
        showView(false)
        $('buildNote').hidden = false
        $('buildNote').textContent = '当前设备无法显示三维预览，可核对草图和实测尺寸。'
      })
  }
  function draw(visible, atEnd) {
    if (!task) return
    const calculating = state === 'checking'
    const displayable = !!(visible && atEnd && output && renderMesh)
    card.dataset.state = state
    $('buildStatus').textContent = {
      waiting: '等待草图',
      checking: '正在建模',
      ready: '校验通过',
      failed: '计算已停止',
      dirty: '参数已修改',
      mismatch: '尺寸不符',
    }[state]
    $('buildNote').textContent =
      atEnd || state === 'waiting' ? warning : '最终实体对应最后一步，请前往末尾查看。'
    $('buildNote').hidden = atEnd && !warning
    $('buildViews').hidden = !displayable
    $('buildDepth').disabled = $('buildRadius').disabled = calculating || !atEnd
    $('abortBuild').hidden = !calculating
    $('rebuild').hidden = calculating
    $('rebuild').disabled = !atEnd || state === 'ready'
    $('buildDetails').replaceChildren()
    if (!atEnd) {
      if (!panel.hidden) release()
      return
    }
    if (task.expectedSize) detail('目标尺寸', sizeText(task.expectedSize))
    if (output) {
      const { size, volume, operations } = output.metrics
      const sizeLabel = sizeText(size)
      detail('实测外形', sizeLabel)
      detail('实体体积', number(volume) + ' mm³')
      detail('开孔操作', operations + ' 次')
      $('meshSize').textContent = sizeLabel
    }
    if (displayable) showView(show3D)
    else if (!panel.hidden) release()
  }
  function calculate() {
    if (!task || !finalDoc || cancel) return
    const options = settings()
    const current = task
    release()
    output = null
    token++
    state = 'checking'
    warning = '正在校验最终草图，包含隐藏的轮廓与开孔。'
    try {
      task.extrude = taskOptions({ ...task, extrude: options })
      cancel = solid.stage({ format, entities: finalDoc }, task.extrude, (result) => {
        if (task !== current) return
        cancel = null
        if (result.error) {
          state = 'failed'
          warning = result.error
        } else {
          output = result
          const { size, redundant } = result.metrics
          const mismatch = task.expectedSize?.some((v, i) => Math.abs(size[i] - v) > 0.01 + 1e-7)
          state = mismatch ? 'mismatch' : 'ready'
          show3D = !!renderMesh
          warning = [
            mismatch ? '外形与目标相差超过 0.01 mm，请调整参数或放弃重做。' : '',
            redundant ? redundant + ' 个开孔未额外切除材料，请复核重叠或相切。' : '',
            solid.hasResult() ? '采纳将替换上次实体文件。' : '',
          ]
            .filter(Boolean)
            .join(' ')
        }
        changed()
      })
    } catch (e) {
      state = 'failed'
      warning = e.message
    }
  }
  function end(apply) {
    const previous = task
    task = null
    state = null
    cancel?.()
    cancel = null
    release()
    if (apply && previous) solid.adopt(output, previous.extrude)
    finalDoc = output = null
    card.hidden = $('buildRequest').hidden = true
  }
  $('buildSettings').onsubmit = (e) => {
    e.preventDefault()
    if ($('rebuild').disabled) return
    calculate()
    changed()
  }
  for (const id of ['buildDepth', 'buildRadius'])
    $(id).oninput = () => {
      if (!task || cancel) return
      token++
      state = 'dirty'
      output = null
      warning = '请重新计算，核对新尺寸后再采纳。'
      release()
      changed()
    }
  $('abortBuild').onclick = () => cancel?.()
  $('reviewSketch').onclick = () => showView(false)
  $('reviewMesh').onclick = () => showView(true)
  $('meshFit').onclick = () => viewer?.reset()
  return {
    begin(input, request) {
      task = input
      task.extrude = taskOptions(input)
      state = 'waiting'
      warning = '完成草图后自动拉伸并校验。'
      $('buildRequest').textContent = request || task.plan.title
      $('meshName').textContent = task.plan.title
      $('buildDepth').value = task.extrude.thickness
      $('buildRadius').value = task.extrude.radius
      card.hidden = $('buildRequest').hidden = false
    },
    sync(visible, atEnd, doc) {
      if (!task) return
      if (atEnd && state === 'waiting') {
        finalDoc = doc.slice()
        calculate()
      }
      draw(visible, atEnd)
    },
    context() {
      if (!task || !['ready', 'failed', 'mismatch'].includes(state)) return null
      return {
        review: {
          token,
          state,
          request: $('buildRequest').textContent,
          extrude: task.extrude,
          expectedSize: task.expectedSize,
          warning,
        },
        measured: output?.metrics ?? null,
      }
    },
    revise(options) {
      const next = taskOptions({ ...task, extrude: options })
      if (next.thickness === task.extrude.thickness && next.radius === task.extrude.radius && output)
        throw Error('当前预览已采用这组参数。')
      $('buildDepth').value = next.thickness
      $('buildRadius').value = next.radius
      calculate()
      changed()
    },
    state: () => state,
    end,
  }
}
