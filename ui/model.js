import { generatePart, parsePart, presets } from './catalog.mjs'
import { printSheet } from './desktop.js'
import { pack } from './delivery.mjs'
import stand from '../examples/stand.json'
import vise from '../examples/vise.json'
import nozzle from '../examples/nozzle.json'
import { applyAction, protectRules } from './cad-actions.mjs'
import { configure, differences } from './model-controls.js'
import { playback } from './playback.js'
import { images } from './reference.js'
import { holeCSV } from './holes.mjs'
import { motionCSV } from './motion-plan.mjs'
import { validateMotion } from './motion-plan.mjs'
import example from '../examples/bearing.json'
import { modelView } from './model-view.js'
import { viewSheet } from './sheet-view.js'
import { channel, program } from './dialogue.js'
import { appear } from './movement.js'

const $ = (id) => document.getElementById(id)
const tools = {
  format: 'drawing.model/1',
  title: 'string',
  parts: [
    { id: 'ASCII identifier', name: 'string', color: '#rrggbb', features: 'ordered operations, first add' },
  ],
  instances: [
    {
      part: 'id',
      at: [0, 0, 0],
      axis: 'X|Y|Z',
      angle: 'degrees',
      explode: 'optional [dx,dy,dz] for display',
    },
  ],
  features:
    'op add|cut|intersect with shape, optional axis angle then at. box size [w,d,h] radius optional, cylinder radius height (both centered XY from z=0), sphere radius centered at origin, slot length width height along X, loft sections [{center:[x,y,z],radius:r} or {center:[x,y,z],size:[w,d]}] in increasing Z with optional ruled boolean, extrude points [[x,y],...] height, revolve points [[radius,z],...] around Z. Do not duplicate closing point. Optional pattern {grid:[nx,ny],pitch:[dx,dy]} or {count,radius} centers around at. Edge finish {op:fillet|chamfer,z,size} all edges on XY plane z. One connected solid per part.',
  actions: ['part(index)', 'edit(part,feature,values)', 'motion(motion)', 'mates(mates)'],
  mates:
    'Optional list of up to 144 {base:0,target:1,axis:"Z",from:"max",to:"min",gap:0}. Zero-based instance ids. Target anchor = base anchor + signed gap in mm along world X/Y/Z. Anchors min|center|max of rotated bounds or origin. Assembly rest position only. Keep one fixed base per axis. mates action replaces entire list.',
  motion:
    'Optional {samples:2..61,tracks:[{index:zero-based instance,axis:X|Y|Z,angle:degrees,pivot:[x,y,z],travel:[dx,dy,dz]}]}. One track per moving instance, rotation about world pivot before translation.',
  limits: '16 parts, 48 instances, 48 features per part, 160 operations total, mm',
}
const labels = {
  solve: '求解装配约束',
  reuse: '复用实体',
  loft: '截面放样',
  slot: '腰形槽',
  sphere: '球体',
  motion: '运动干涉',
  interference: '检查干涉',
  kernel: '加载内核',
  box: '拉伸基体',
  cylinder: '圆柱特征',
  extrude: '轮廓拉伸',
  revolve: '回转成形',
  validate: '校验实体',
  step: '写入装配',
  project: '消隐投影',
  dxf: '生成图纸',
  fillet: '圆角加工',
  chamfer: '倒角加工',
  mesh: '更新画布',
  assemble: '定位装配',
}
function local({ text, model, selection }) {
  const part = parsePart(text)
  if (part) return { model: part }
  const height = text.match(/支柱(?:高度|高)?(?:改为|设为|改成)?\s*(\d+(?:\.\d+)?)/)
  if (height && (model?.title === stand.title || /双层支架|仪器支架/.test(text))) {
    const base = model?.title === stand.title ? model : stand
    if (+height[1] > 100) throw Error('示例支柱的通孔长度限高 100 mm。')
    return {
      model: applyAction(base, { type: 'edit', part: 'Post', feature: 0, values: { height: +height[1] } }),
    }
  }
  if (/双层支架|仪器支架/.test(text)) return { model: stand }
  if (/平口钳|台钳/.test(text)) return { model: vise }
  if (/变径接头|放样接头/.test(text)) return { model: nozzle }
  const plan = structuredClone(model || example)
  const ring = text.match(/(\d+)\s*(?:个)?孔/)
  const diameter = text.match(/安装孔(?:直径|孔径)?(?:改为|设为|改成)?\s*(\d+(?:\.\d+)?)/)
  const housing = plan.parts.find((p) => p.id === 'Housing')
  if (/尺寸|体积/.test(text) && model) {
    const { size, bom } = window.DrawingCAD.inspect()
    return {
      ui: program('Facts', '实体尺寸', [
        size.join(' × ') + ' mm',
        ...bom.slice(0, 5).map((p) => p.name + ' · ' + p.volume + ' mm³ / 件'),
      ]),
    }
  }
  if (/单独|单件/.test(text) && selection !== null) {
    return { action: { type: 'part', index: selection } }
  }
  if (ring || diameter) {
    const feature = housing?.features.find(
      (f) => f.op === 'cut' && f.shape === 'cylinder' && (ring ? f.pattern?.count : f.pattern?.grid),
    )
    if (!feature) throw Error('当前模型没有对应的孔阵列。')
    if (ring) feature.pattern.count = Number(ring[1])
    else feature.radius = Number(diameter[1]) / 2
    return { model: plan }
  }
  if (/法兰座|轴承座零件/.test(text) && !text.includes('装配'))
    return {
      model: {
        ...example,
        title: '法兰座',
        parts: example.parts.slice(0, 1),
        instances: example.instances.slice(0, 1),
      },
    }
  if (/轴承座|完整装配|^生成机械装配$/.test(text)) return { model: example }
  return {
    ui: program(
      'Ask',
      '本地可执行的操作',
      selection === null ? ['法兰座零件', '轴承座装配', '改为 8 孔'] : ['单独生成选中件', '查看体积'],
    ),
  }
}
export function createDesk({ solid, save }) {
  let result = null,
    previous = null,
    pending = false,
    checking = false,
    lastError = '',
    viewer,
    paper,
    cancel,
    selection = null,
    exploded = false,
    isSheet = false,
    working = false
  const desk = $('modelDesk')
  const chat = channel({
    kind: 'model',
    panel: $('modelUI'),
    source: $('modelSource'),
    stop: $('stopModel'),
    send: request,
    refresh: sync,
  })
  let packing = false
  const busy = () => working || packing || chat.busy()
  const fail = (e) => {
    lastError = String(e.message || '建模失败').slice(0, 400)
    $('cadError').textContent = lastError
  }
  const photos = images({ external: chat.external, busy, fail })
  const player = playback({
    read: () => result,
    view: () => viewer,
    edit: () => settings('motion'),
    scan: () => scan().catch(fail),
    save,
  })

  function sync() {
    const locked = busy()
    $('cadPack').hidden = desk.hidden
    $('cadPack').disabled =
      packing || locked || pending || !result?.dxf || !!result?.assessment?.some((a) => !a.ok)
    $('cadPack').title = pending ? '请先审核并采纳模型' : '打包模型、图纸和检查结果'
    $('cadWorking').hidden = !working && !packing
    $('cadPdf').hidden = !window.desktop || !isSheet || !result?.sheet
    $('cadPdf').disabled = locked
    $('stopModel').hidden = !chat.busy()
    $('cancelModel').hidden = !working && !packing
    $('sendModel').hidden = locked
    $('modelReview').hidden = locked || !pending
    $('acceptModel').disabled = !!result?.assessment?.some((item) => !item.ok)
    $('cadSingle').hidden = selection === null || isSheet || working || !result
    $('cadPlayback').hidden = isSheet || working || !result
    $('cadMates').hidden = isSheet || working || !(result?.model.instances.length > 1)
    $('cadTune').hidden = isSheet || working || !result
    $('cadHoles').hidden = !isSheet || !result?.holes?.length
    $('cadRules').disabled = locked || !result
    for (const id of [
      'modelNew',
      'newPart',
      'sampleStand',
      'cadMates',
      'sampleLoft',
      'sampleVise',
      'cadSingle',
      'cadTune',
      'cadPlayback',
      'cadHoles',
      'playMotion',
      'playHead',
      'editMotion',
      'scanMotion',
      'hideMotion',
    ])
      $(id).disabled = locked
    photos.sync()
    if (!photos.has())
      $('modelPrompt').placeholder =
        result?.model.title === '安装板'
          ? '例如 安装板 120×80×8，孔距 96×56，孔径 6.5'
          : result?.model.title === stand.title
            ? '例如 支柱高度改为 46 mm'
            : '描述零件或修改，例如「安装孔改为 10 mm」'
    $('sampleHoles').hidden = !result?.model.parts.some((p) => p.id === 'Housing')
    $('modelSave').disabled = locked || !result
    $('modelHint').textContent = chat.external() ? '外部 Agent' : '本地指令'
    $('cadLoading').hidden = !working || !!viewer || checking
    $('cad3d').classList.toggle('active', !isSheet)
    $('cad2d').classList.toggle('active', isSheet)
    $('cad2d').disabled = locked || !result?.sheet
    $('cad3d').disabled = locked || !result
    $('modelExplode').hidden = isSheet || !result?.model.instances.some((i) => i.explode)
    $('modelExplode').classList.toggle('active', exploded)
    $('cadDefault').hidden = !result?.template
    $('cadStage').classList.toggle('computing', working)
    $('modelBOM').hidden = working
    for (const id of ['sampleAssembly', 'samplePart', 'sampleHoles', 'modelOpen']) $(id).disabled = locked
    for (const id of ['cadTemplate', 'cadDefault', 'modelFit', 'modelExplode'])
      $(id).disabled = locked || !result
    for (const ext of ['Step', 'Stl', 'Dxf']) $('cad' + ext).disabled = locked || !result?.[ext.toLowerCase()]
    $('cadName').textContent = working ? '建模中' : result?.model.title || '零件与装配'
    $('cadSize').textContent = result && !working ? result.size.join(' × ') + ' mm' : ''
    $('cadNote').textContent = working
      ? 'Open CASCADE'
      : isSheet
        ? (result?.frameName || '默认图框') + ' · ' + result?.scale
        : '拖动旋转 · 点击选件'
  }
  function pick(index) {
    if (busy()) return
    player.close()
    selection = index
    viewer?.highlight(index)
    $('cadSelection').hidden = index === null
    const selected = result?.model.instances[index]?.part
    if (selected)
      $('cadSelection').textContent = result.bom.find((b) => b.id === selected).name + ' · #' + (index + 1)
    for (const el of $('modelBOM').children) el.classList.toggle('active', el.dataset.part === selected)
    chat.clear()
    sync()
  }
  function dispose() {
    player.close()
    viewer?.dispose()
    viewer = null
    paper?.dispose()
    paper = null
    exploded = false
  }
  function scene(instances) {
    if (!viewer && !desk.hidden) {
      try {
        viewer = modelView($('cadScene'), instances, pick)
      } catch {
        $('cadError').textContent = 'WebGL 不可用，可查看工程图或下载模型。'
      }
    }
  }
  function show(sheet = false) {
    if (sheet) player.close()
    isSheet = !!(sheet && result?.sheet)
    $('cadPaper').hidden = !isSheet
    $('cadScene').hidden = isSheet
    if (!desk.hidden && result && !working) {
      if (isSheet && !paper) paper = viewSheet($('cadPaper'), result.sheet)
      if (!isSheet) {
        scene(result.model.instances)
        for (const part of result.bom) viewer?.add(part).catch(fail)
        viewer?.highlight(selection)
      }
      appear($(isSheet ? 'cadPaper' : 'cadScene'))
    }
    sync()
  }
  function describe() {
    $('modelBOM').replaceChildren()
    $('cadDiff').hidden = $('cadAudit').hidden = true
    $('cadReply').textContent = ''
    if (result) {
      const diff = pending ? differences(previous?.model, result.model) : ''
      $('cadDiff').textContent = diff
      $('cadDiff').hidden = !diff
      const audit = $('cadAudit')
      audit.replaceChildren()
      for (const { axis, target, actual, ok } of result.assessment || []) {
        const line = document.createElement('div')
        line.className = ok ? '' : 'outside'
        line.textContent =
          axis +
          '  ' +
          actual +
          ' mm  /  ' +
          target +
          ' ± ' +
          result.model.spec.tolerance +
          '   ' +
          (ok ? '符合' : '超差')
        audit.append(line)
      }
      if (result.relations?.length) {
        const line = document.createElement('div')
        const moved = result.model.instances.flatMap((inst, i) => {
          const before = previous?.model.instances[i]
          if (!pending || !before || before.part !== inst.part) return []
          return inst.at.flatMap((n, k) =>
            Math.abs(n - (before.at?.[k] ?? 0)) > 1e-6
              ? ['#' + (i + 1) + ' ' + 'XYZ'[k] + ' ' + (before.at?.[k] ?? 0) + ' → ' + n]
              : [],
          )
        })
        line.textContent =
          result.relations.length +
          ' 条装配约束已满足' +
          (moved.length ? ' · ' + moved.slice(0, 3).join('，') + ' mm' + (moved.length > 3 ? ' 等' : '') : '')
        audit.append(line)
      }
      audit.hidden = !audit.children.length
    }
    if (!result) return
    const { bom, model, warning, checks } = result
    $('cadReply').textContent =
      (result.reply || '') +
      ' ' +
      bom.length +
      ' 种零件，' +
      model.instances.length +
      ' 件。各零件已通过实体校验。'
    const notes = []
    if (warning) notes.push('出图失败 · ' + warning)
    if (checks.collisions.length) {
      const [a, b] = checks.collisions[0].pair
      notes.push(
        '有 ' + checks.collisions.length + ' 对零件干涉，请检查 #' + (a + 1) + ' 和 #' + (b + 1) + '。',
      )
    } else if (model.instances.length > 1 && !checks.unchecked)
      $('cadReply').textContent += ' 初始位置未见体积干涉。'
    if (checks.unchecked) notes.push(checks.unchecked + ' 对未完成干涉检查。')
    if (result.sweep?.worst) {
      const { pair, volume } = result.sweep.worst
      notes.push(
        '运动干涉 · ' +
          pair.map((i) => '#' + (i + 1)).join(' 与 ') +
          ' 最大重叠 ' +
          Number(volume.toPrecision(5)) +
          ' mm³。',
      )
    }
    if (result.sweep?.unchecked) notes.push('运动检查未覆盖全部采样对。')
    if (notes.length) $('cadError').textContent = [lastError, ...notes].filter(Boolean).join(' ')

    for (const item of bom) {
      const row = document.createElement('button')
      row.dataset.part = item.id
      const dot = document.createElement('i'),
        count = document.createElement('span')
      dot.style.background = item.color
      count.textContent = '× ' + item.count
      row.title = item.volume + ' mm³ / 件'
      row.append(dot, item.name, count)
      row.onclick = () => {
        const indices = model.instances.flatMap((p, i) => (p.part === item.id ? [i] : []))
        pick(indices[indices.indexOf(selection) + 1] ?? null)
        if (isSheet) show()
      }
      $('modelBOM').append(row)
    }
    appear($('modelBOM'))
  }
  function open() {
    if (!desk.hidden) return
    desk.hidden = false
    document.body.classList.add('modeling')
    $('modelTab').hidden = true
    $('modelBack').hidden = false
    if (!busy()) show(isSheet)
    appear(desk)
  }
  function inspect() {
    return {
      busy: busy(),
      pending,
      error: lastError || result?.warning || null,
      assessment: structuredClone(result?.assessment || []),
      relations: structuredClone(result?.relations || []),
      dimensions: structuredClone(result?.dimensions || []),
      openings: structuredClone(result?.holes || []),
      motionReport: result?.sweep
        ? structuredClone({
            first: result.sweep.first,
            worst: result.sweep.worst,
            unchecked: result.sweep.unchecked,
          })
        : null,
      selection,
      model: structuredClone(result?.model || null),
      size: result?.size.slice(),
      checks: structuredClone(result?.checks),
      bom: result?.bom.map(({ mesh, ...item }) => item),
    }
  }
  function progress({ tool, detail, part }, plan) {
    const changed = $('cadWorking').dataset.phase !== tool
    $('cadTool').textContent = labels[tool] || tool
    if (changed) appear($('cadTool'))
    $('cadDetail').textContent = detail
    $('cadLoading').querySelector('strong').textContent = $('cadTool').textContent
    $('cadWorking').dataset.phase = tool
    if (part && !desk.hidden && !checking) {
      scene(part.placed || plan.instances)
      viewer?.add(part).catch(fail)
      $('cadLoading').hidden = !!viewer
    }
    window.dispatchEvent(new CustomEvent('drawing:tool', { detail: { tool, detail } }))
  }
  async function run(plan, question = 'Agent 提交了建模方案', reply = '', frame = null, initial = false) {
    if (busy() || solid.running()) throw Error('当前内核正忙，请稍后重试。')
    if (!plan || new TextEncoder().encode(JSON.stringify(plan)).length > 131072)
      throw Error('请提供 128 KB 以内的模型 JSON。')
    const model = JSON.parse(JSON.stringify(plan))
    const template = frame ? frame.text : result?.template,
      frameName = frame ? frame.name : result?.frameName
    open()
    if (model.motion !== undefined) validateMotion(model.motion, model.instances?.length || 0)
    const sameGeometry =
      result &&
      ['title', 'parts', 'instances', 'mates', 'format'].every(
        (k) => JSON.stringify(result.model[k]) === JSON.stringify(model[k]),
      )
    const reflow =
      sameGeometry &&
      Object.keys(model).every((k) =>
        ['title', 'parts', 'instances', 'mates', 'motion', 'spec', 'format'].includes(k),
      )
        ? result.reflow
        : null
    const motionChanged = JSON.stringify(result?.model.motion) !== JSON.stringify(model.motion)
    const specChanged = JSON.stringify(result?.model.spec) !== JSON.stringify(model.spec)
    lastError = ''
    $('cadDiff').hidden = $('cadAudit').hidden = true
    pick(null)
    dispose()
    working = true
    $('cadError').textContent = ''
    $('cadReply').textContent = ''
    $('modelQuestion').hidden = false
    $('modelQuestion').textContent = question
    show(false)
    progress(reflow ? { tool: 'dxf', detail: 'DXF · mm' } : { tool: 'kernel', detail: 'Open CASCADE' }, model)
    try {
      const output = await new Promise((resolve, reject) => {
        cancel = solid.stage(
          null,
          {
            model,
            template,
            reflow,
            cache: reflow ? null : result?.cache,
            progress: (data) => progress(data, model),
          },
          (r) => (r.error ? reject(Error(r.error)) : resolve(r)),
        )
      })
      if (output.placed) model.instances = output.placed
      if (!pending) previous = result
      pending = !initial
      result = { ...(reflow ? result : null), ...output, model, template, frameName, reply }
      if (motionChanged || !reflow) delete result.sweep
      if (result.sheet) delete result.warning
    } catch (e) {
      dispose()
      fail(e)
      throw e
    } finally {
      cancel = null
      working = false
      describe()
      show(!!frame || specChanged)
    }
    return inspect()
  }
  async function scan() {
    if (!result?.model.motion || busy() || solid.running()) throw Error('请先设置轨迹或等待当前任务完成。')
    player.stop()
    const model = result.model
    checking = working = true
    lastError = $('cadError').textContent = ''
    sync()
    progress({ tool: 'kernel', detail: 'Open CASCADE' }, model)
    try {
      const { sweep } = await new Promise((resolve, reject) => {
        cancel = solid.stage(
          null,
          { model, cache: result.cache, motionOnly: true, progress: (d) => progress(d, model) },
          (r) => (r.error ? reject(Error(r.error)) : resolve(r)),
        )
      })
      result.sweep = sweep
      if (player.visible()) player.report()
      return structuredClone(sweep)
    } finally {
      cancel = null
      checking = working = false
      sync()
      describe()
      if (!desk.hidden && !viewer) show()
    }
  }
  function openMotion() {
    if (!result?.model.motion) return settings('motion')
    if (exploded) {
      viewer?.explode(0)
      exploded = false
    }
    pick(null)
    show(false)
    player.open()
  }
  function settings(kind) {
    if (busy() || !result) return
    player.stop()
    configure(kind, result.model, selection, async (model) => {
      try {
        await run(
          model,
          { spec: '调整验收与制图规范', tune: '微调模型参数', mates: '调整装配约束', motion: '设置装配运动' }[
            kind
          ],
        )
        if (kind === 'motion' && model.motion && !desk.hidden) openMotion()
      } catch (e) {
        fail(e)
      }
    })
  }
  async function request(text, withPhoto = false) {
    text = text.trim()
    if (withPhoto && photos.has() && !text) text = '按参考图建立可编辑的近似模型'
    if (!text || busy()) return
    open()
    player.stop()
    $('cadError').textContent = ''
    $('modelQuestion').hidden = false
    $('modelQuestion').textContent = text
    try {
      const { plan, context } = withPhoto ? photos.prepare() : {}
      const response = plan
        ? { model: plan, reply: '按图片轮廓估算，请核对尺寸。' }
        : await chat.run({ text, ...inspect(), tools, ...context }, local)
      if (!response || ['model', 'action', 'ui'].filter((k) => response[k] !== undefined).length !== 1)
        throw Error('每次只允许返回一个建模动作或一张审核卡片。')
      if (response.ui !== undefined) {
        chat.show(response.ui, text)
        $('cadReply').textContent = response.reply || ''
      } else {
        const next = response.action ? applyAction(result?.model, response.action) : response.model
        await run(
          protectRules(next, result?.model),
          text,
          (context?.image ? '图片推断，需复核。' : '') + String(response.reply || '').slice(0, 200),
        )
        if (withPhoto) photos.clear()
        if (response.action?.type === 'motion' && !desk.hidden) openMotion()
      }
      chat.remember(text, response)
      $('modelPrompt').value = ''
    } catch (e) {
      window.desktop?.log('request', 'failed')
      fail(e)
    }
  }
  function project() {
    return JSON.stringify(
      { format: 'drawing.project/1', model: result.model, template: result.template || null },
      null,
      2,
    )
  }
  function readProject(text) {
    const parsed = JSON.parse(text)
    if (parsed?.format !== 'drawing.project/1') return { model: parsed }
    if (parsed.template !== null && (typeof parsed.template !== 'string' || parsed.template.length > 524288))
      throw Error('项目图框无效')
    return {
      model: parsed.model,
      frame: { text: parsed.template, name: parsed.template ? '项目图框' : null },
    }
  }
  function create() {
    if (busy()) return
    configure('new', null, null, (model) => run(model, '新建' + model.title).catch(fail))
  }
  $('modelNew').onclick = $('newPart').onclick = create
  $('cadPdf').onclick = async () => {
    if (!result?.sheet || busy()) return
    try {
      await printSheet(result.sheet)
    } catch {
      fail(Error('无法保存 PDF，请检查目标位置。'))
    }
  }
  $('modelTab').hidden = false
  $('modelTab').onclick = () => {
    open()
    if (result || busy()) return
    if (window.desktop) {
      try {
        const text = localStorage.getItem('drawing-cad-approved')
        if (text) {
          const { model, frame } = readProject(text)
          run(model, '恢复上次采纳的设计', '', frame, true)
            .then(() => show(false))
            .catch(fail)
          return
        }
      } catch {
        window.desktop.log('project', 'failed', 0, 'storage')
      }
      run(
        generatePart('plate', presets.plate),
        '安装板示例 · 可新建零件或打开已有项目',
        '',
        null,
        true,
      ).catch(fail)
    } else run(example, '生成一套法兰轴承座装配', '', null, true).catch(fail)
  }
  $('modelBack').onclick = () => {
    dispose()
    desk.hidden = true
    document.body.classList.remove('modeling')
    $('modelTab').hidden = false
    $('modelBack').hidden = true
    $('cadPack').hidden = true
    window.dispatchEvent(new Event('resize'))
    appear(document.querySelector('main'))
  }
  $('acceptModel').onclick = () => {
    window.desktop?.log('accept')
    if (window.desktop) {
      try {
        localStorage.setItem('drawing-cad-approved', project())
      } catch {
        window.desktop.log('project', 'failed', 0, 'storage')
        fail(Error('无法自动保存，请手动保存项目。'))
      }
    }
    previous = null
    pending = false
    describe()
    sync()
  }
  $('rejectModel').onclick = () => {
    window.desktop?.log('reject')
    dispose()
    result = previous
    previous = null
    pending = false
    lastError = ''
    pick(null)
    $('cadError').textContent = ''
    $('modelQuestion').textContent = result ? '已恢复上次采纳的模型' : '已放弃模型'
    describe()
    show()
  }
  $('cad3d').onclick = () => show()
  $('cad2d').onclick = () => show(true)
  $('modelFit').onclick = () => (isSheet ? paper?.reset() : viewer?.reset())
  $('modelExplode').onclick = () => {
    player.close()
    exploded = !exploded
    viewer?.explode(Number(exploded))
    sync()
  }
  $('cadPlayback').onclick = () => (player.visible() ? player.close() : openMotion())
  $('cadRules').onclick = () => settings('spec')
  $('cadMates').onclick = () => settings('mates')
  $('sampleStand').onclick = () =>
    run(protectRules(stand, result?.model), '双层仪器支架 · 约束装配').catch(fail)
  $('cadTune').onclick = () => settings('tune')
  $('cadSingle').onclick = () =>
    run(applyAction(result.model, { type: 'part', index: selection }), '单独出图', '', {
      text: result.template,
      name: result.frameName,
    }).catch(fail)
  $('cadHoles').onclick = () => save(holeCSV(result.holes), 'openings.csv')
  $('sampleVise').onclick = () =>
    run(vise, '双导杆平口钳 · 同步运动')
      .then(() => {
        if (!desk.hidden) openMotion()
      })
      .catch(fail)
  $('sampleLoft').onclick = () => run(nozzle, '放样偏心变径接头').catch(fail)
  $('cancelModel').onclick = () => cancel?.()
  for (const [id, text] of [
    ['sampleAssembly', '完整装配'],
    ['samplePart', '法兰座零件'],
    ['sampleHoles', '改为 8 孔'],
  ])
    $(id).onclick = () => request(text)
  $('modelComposer').onsubmit = (e) => {
    e.preventDefault()
    request($('modelPrompt').value, true)
  }
  $('modelPrompt').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      $('modelComposer').requestSubmit()
    }
  }
  $('cadPack').onclick = async () => {
    if (packing || pending || !result || busy()) return
    packing = true
    player.stop()
    let stopped = false,
      abort = null
    cancel = () => {
      stopped = true
      abort?.()
    }
    $('cadTool').textContent = '整理图纸'
    $('cadDetail').textContent = '总图与明细表'
    sync()
    const snapshot = result
    const started = performance.now()
    async function buildPart(part, i) {
      if (stopped) throw Error('已取消整套出图。')
      $('cadDetail').textContent = i + 1 + ' / ' + snapshot.model.parts.length + ' · ' + part.name
      const model = {
        format: 'drawing.model/1',
        title: part.name,
        instances: [{ part: part.id }],
        parts: [part],
        spec: { ...snapshot.model.spec, target: [null, null, null], scale: 0 },
      }
      return new Promise((resolve, reject) => {
        abort = solid.stage(
          null,
          {
            model,
            template: snapshot.template,
            cache: snapshot.cache?.filter((entry) => entry.id === part.id),
          },
          (r) => {
            abort = null
            if (r.error || r.warning) reject(Error(part.name + ' · ' + (r.error || r.warning)))
            else resolve(r)
          },
        )
      })
    }
    try {
      const archive = await pack(snapshot, buildPart)
      if (stopped) throw Error('已取消整套出图。')
      save(archive, 'Drawing-CAD.zip')
      window.desktop?.log('export', 'ok', performance.now() - started)
    } catch (e) {
      window.desktop?.log('export', stopped ? 'stopped' : 'failed', performance.now() - started)
      fail(e)
    } finally {
      cancel = null
      packing = false
      sync()
    }
  }
  $('modelSave').onclick = () =>
    window.desktop
      ? save(project(), 'Drawing.drawingcad')
      : save(JSON.stringify(result.model, null, 2), 'model.json')
  for (const ext of ['Step', 'Stl', 'Dxf'])
    $('cad' + ext).onclick = () => save(result[ext.toLowerCase()], 'model.' + ext.toLowerCase())
  $('cadTemplate').onclick = () => $('templateFile').click()
  $('modelOpen').onclick = () => $('cadFile').click()
  $('cadDefault').onclick = () =>
    run(result.model, '恢复默认图框', '', { text: null, name: null }).catch(fail)
  for (const id of ['cadFile', 'templateFile'])
    $(id).onchange = async (e) => {
      const file = e.target.files[0]
      e.target.value = ''
      if (!file) return
      try {
        if (!file.size || file.size > (id === 'cadFile' ? 4194304 : 524288)) throw Error('文件为空或过大。')
        const text = await file.text()
        if (id === 'cadFile') {
          const { model, frame } = readProject(text)
          await run(model, '打开 ' + file.name, '', frame)
        } else await run(result.model, '应用 ' + file.name, '', { text, name: file.name })
      } catch (e) {
        fail(e)
      }
    }
  window.DrawingCAD = Object.freeze({
    tools: () => structuredClone(tools),
    inspect,
    run: (model) => run(protectRules(model, result?.model)),
    action: (action) => run(protectRules(applyAction(result?.model, action), result.model)),
    scan,
    csv: (kind) =>
      kind === 'motion' && result?.sweep
        ? motionCSV(result.sweep)
        : kind === 'holes' && result?.holes.length
          ? holeCSV(result.holes)
          : null,
    request: (text) => request(text),
    file: (ext) => (['step', 'stl', 'dxf'].includes(ext) && !busy() ? (result?.[ext] ?? null) : null),
    cancel: () => {
      if (chat.busy()) $('stopModel').click()
      else cancel?.()
    },
  })
  sync()
}
