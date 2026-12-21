import { finishing, finishText } from './finishing.mjs'
import { finishControls } from './finish-controls.js'
import { viewSolid } from './solid-view.js'

const $ = (id) => document.getElementById(id)
const renderModel = LITE ? null : viewSolid
const num = (n) => String(+n.toFixed(3))
export function createSolid({ snapshot, refresh, save, notify }) {
  const dialog = $('solidDialog'),
    host = $('solidView')
  let job = null,
    result = null,
    message = '',
    viewer,
    generation = 0
  const controls = finishControls($('solidFinish'), update)
  let finishRevision
  function release() {
    generation++
    viewer?.dispose()
    viewer = null
    host.hidden = true
  }
  async function showMesh() {
    if (LITE || !result || !dialog.open || viewer) return
    const token = ++generation
    try {
      const bytes = await result.stl.arrayBuffer()
      if (token !== generation || !dialog.open) return
      host.hidden = false
      viewer = renderModel(host, bytes)
    } catch {
      host.hidden = true
      $('solidWarning').textContent = '三维预览不可用，仍可下载实体文件。'
    }
  }
  function syncDownloads(revision) {
    const current = result?.revision === revision
    $('checkedSolid').hidden = !current
    $('checked-dxf').hidden = !result?.dxf
    $('checked-svg').hidden = !result?.svg
    if (current) $('partDimensions').textContent = result.metrics.size.map(num).join(' × ') + ' mm'
  }
  function update() {
    const current = snapshot()
    syncDownloads(current.revision)
    if (!job && finishRevision !== current.revision) {
      controls.set({})
      finishRevision = current.revision
    }
    let extra
    try {
      extra = controls.read()
    } catch {}
    const valid = !current.busy && !!extra
    controls.disable(!!job)
    const changed =
      result &&
      (result.revision !== current.revision ||
        result.thickness !== $('solidDepth').valueAsNumber ||
        result.radius !== $('solidRadius').valueAsNumber ||
        !extra ||
        finishText(result) !== finishText(extra))
    for (const id of ['solidDepth', 'solidRadius']) $(id).disabled = !!job
    $('solidRun').hidden = !!job
    $('solidRun').disabled = !valid
    $('solidStop').hidden = !job
    $('solidRun').querySelector('span').textContent = result ? '重新生成' : '生成实体'
    $('solidFiles').hidden = !result
    $('solidStatus').textContent = job ? 'Open CASCADE 正在建模，可关闭窗口继续绘图。' : message
    $('solidStatus').hidden = !job && !message
    $('solidStatus').setAttribute('aria-busy', !!job)
    const warnings = []
    if (!extra) warnings.push('请填写沉孔直径和深度，或清除加工参数。')
    if (current.busy) warnings.push('请先应用或取消 Agent 预览。')
    if (changed) warnings.push('草图或参数已变更，下方文件仍对应上次结果。')
    if (result) {
      $('solid-dxf').hidden = !result.dxf
      $('solid-svg').hidden = !result.svg
      const { metrics } = result
      $('solidMetrics').textContent = metrics.size.map(num).join(' × ') + ' mm'
      $('solidVolume').textContent = num(metrics.volume) + ' mm³'
      $('solidInfo').textContent =
        '厚度 ' +
        result.thickness +
        ' mm · 圆角 ' +
        result.radius +
        ' mm' +
        (finishText(result) ? ' · ' + finishText(result) : '')
      if (metrics.redundant) warnings.push(metrics.redundant + ' 个开孔未额外切除材料，请检查重叠或相切。')
    }
    $('solidWarning').textContent = warnings.join(' ')
    if (result) showMesh()
  }
  function finish(task, output) {
    if (task !== job) return
    clearTimeout(task.timer)
    const status = output.error
      ? /停止|取消/.test(output.error)
        ? 'stopped'
        : /超时/.test(output.error)
          ? 'timeout'
          : 'failed'
      : output.warning
        ? 'warning'
        : 'ok'
    window.desktop?.log(
      task.features.reflow ? 'sheet' : task.features.model ? 'model' : 'sketch',
      status,
      performance.now() - task.started,
      task.phase,
    )
    task.loader.remove()
    task.worker?.terminate()
    if (task.url?.startsWith('blob:')) URL.revokeObjectURL(task.url)
    job = null
    if (task.staged) {
      task.staged(output)
      refresh()
      return
    }
    if (output.error) message = output.error
    else {
      release()
      result = {
        ...output,
        revision: task.revision,
        thickness: task.thickness,
        radius: task.radius,
        ...task.features,
      }
      message = ''
    }
    update()
    refresh()
    if (!dialog.open) notify(output.error || '草图拉伸完成 · 在任务中心查看')
  }
  function start() {
    if (job || snapshot().busy) return
    if (!$('solidSettings').reportValidity()) return
    const { sketch, revision } = snapshot()
    const thickness = $('solidDepth').valueAsNumber,
      radius = $('solidRadius').valueAsNumber
    launch({ sketch, revision, thickness, radius, ...controls.read() })
  }
  // Interactive extrusion and proposal checking share a single OCCT worker slot.
  function launch({ sketch, revision, thickness, radius, staged, progress, ...features }) {
    const loader = document.createElement('script')
    const task = {
      started: performance.now(),
      phase: 'load',
      loader,
      revision,
      thickness,
      radius,
      staged,
      features,
    }
    job = task
    if (!staged) message = ''
    loader.src = './Drawing-OCCT.js'
    loader.onerror = () =>
      finish(task, { error: '未找到内核。请解压完整体验包，保留 HTML 同目录的 Drawing-OCCT.js。' })
    loader.onload = () => {
      if (task !== job) return
      try {
        task.url = window.desktop ? './worker.js' : URL.createObjectURL(loader.kernel)
        delete loader.kernel
        const packed =
          window.desktop || features.reflow
            ? new Uint8Array()
            : Uint8Array.fromBase64
              ? Uint8Array.fromBase64(loader.packed)
              : Uint8Array.from(atob(loader.packed), (c) => c.charCodeAt(0))
        delete loader.packed
        loader.remove()
        task.worker = new Worker(task.url, { type: 'module' })
        task.worker.onmessage = ({ data }) => {
          if (task !== job) return
          if (data.progress) {
            task.phase = data.progress.tool
            progress?.(data.progress)
          } else finish(task, data)
        }
        task.worker.onerror = () => finish(task, { error: '内核启动或计算失败，请检查安装文件与运行环境。' })
        task.worker.postMessage(
          { sketch, thickness, radius, packed: window.desktop ? null : packed, ...features },
          window.desktop ? [] : [packed.buffer],
        )
      } catch {
        finish(task, { error: '请检查内核文件与应用版本。' })
      }
    }
    task.timer = setTimeout(() => finish(task, { error: '计算超时，已终止本次任务。' }), 45000)
    if (window.desktop) queueMicrotask(() => loader.onload())
    else document.head.append(loader)
    if (!staged) update()
    refresh()
    return task
  }
  function open() {
    dialog.showModal()
    update()
  }
  $('solidOpen').onclick = open
  $('solidClose').onclick = () => dialog.close()
  dialog.onclose = release
  $('solidFit').onclick = () => viewer?.reset()
  $('solidDepth').oninput = $('solidRadius').oninput = update
  $('solidSettings').onsubmit = (e) => {
    e.preventDefault()
    start()
  }
  $('solidStop').onclick = () => {
    if (job) finish(job, { error: '已取消本次拉伸。' })
  }
  for (const ext of ['step', 'stl', 'svg', 'dxf']) {
    const download = () =>
      result?.[ext] && save(result[ext], ext === 'svg' ? '三视图.svg' : '草图实体.' + ext)
    $('solid-' + ext).onclick = download
    $('checked-' + ext).onclick = () => {
      const current = snapshot()
      if (!current.busy && result?.revision === current.revision) download()
    }
  }
  return {
    running: () => !!job,
    hasResult: () => !!result,
    syncDownloads,
    measured(revision) {
      if (!result || result.revision !== revision) return null
      return { revision, ...result.metrics, thickness: result.thickness, radius: result.radius }
    },
    stage(sketch, options, done) {
      if (job) throw Error('正在生成另一个实体。完成后可点重新计算。')
      const task = launch({ sketch, ...options, staged: done })
      return () => finish(task, { error: '已停止本次计算。' })
    },
    adopt(output, options) {
      release()
      result = { ...output, ...options, revision: snapshot().revision }
      $('solidDepth').value = options.thickness
      $('solidRadius').value = options.radius
      finishRevision = result.revision
      controls.set(options)
      message = ''
      update()
      refresh()
    },
    preview({ thickness, radius = 0, ...features }) {
      if (job || snapshot().busy || document.querySelector('dialog[open]'))
        throw Error('请先结束预览、关闭对话框或等待当前拉伸任务。')
      if (
        !Number.isFinite(thickness) ||
        thickness < 0.1 ||
        thickness > 1000 ||
        !Number.isFinite(radius) ||
        radius < 0 ||
        radius > 50000
      )
        throw Error('请检查厚度和外圆角半径。')
      if (Object.keys(features).some((key) => !['counterbore', 'chamfer'].includes(key)))
        throw Error('无法识别的拉伸参数。')
      controls.set(finishing(features))
      finishRevision = snapshot().revision
      $('solidDepth').value = thickness
      $('solidRadius').value = radius
      // Keep the previous downloadable part until the user agrees to replace it.
      message = result ? '请先保存需要保留的文件，再点「重新生成」替换上次结果。' : ''
      open()
      if (!result) start()
      return result
        ? '已填入拉伸参数，请确认是否重新生成。'
        : '已提交整张草图的拉伸任务，请在「任务」中查看结果。'
    },
    listing(parent) {
      if (job?.staged) {
        const row = document.createElement('div')
        row.className = 'job'
        const back = document.createElement('button')
        back.textContent = '查看'
        back.onclick = () => {
          $('dialog').close()
          $(job?.features.model ? 'modelTab' : 'sketchTab').click()
        }
        row.append(job.features.model ? '零件与装配 · 计算中' : '方案实体校验 · 计算中', back)
        parent.append(row)
        return true
      }
      if (!job && !result && !message) return false
      const row = document.createElement('div')
      row.className = 'job'
      const openBtn = document.createElement('button')
      openBtn.textContent = '查看'
      openBtn.onclick = () => {
        $('dialog').close()
        open()
      }
      const state = document.createElement('small')
      state.textContent = job ? '执行中' : message ? '已停止' : '完成'
      row.append('草图拉伸 · STEP / STL', state, openBtn)
      parent.append(row)
      return true
    },
  }
}
