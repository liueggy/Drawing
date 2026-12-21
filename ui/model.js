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
    'op add|cut|intersect with shape, optional axis angle then at. box size [w,d,h] radius optional, cylinder radius height (both centered XY from z=0), extrude points [[x,y],...] height, revolve points [[radius,z],...] around Z. Do not duplicate closing point. Optional pattern {grid:[nx,ny],pitch:[dx,dy]} or {count,radius} centers around at. Edge finish {op:fillet|chamfer,z,size} all edges on XY plane z. One connected solid per part.',
  limits: '16 parts, 48 instances, 48 features per part, 160 operations total, mm',
}
const labels = {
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
    const p = plan.parts.find((p) => p.id === plan.instances[selection].part)
    return { model: { ...plan, title: p.name, parts: [p], instances: [{ part: p.id }] } }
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
  const busy = () => working || chat.busy()
  const fail = (e) => {
    $('cadError').textContent = e.message || '建模失败'
  }
  function sync() {
    const locked = busy()
    $('cadWorking').hidden = !working
    $('stopModel').hidden = !chat.busy()
    $('cancelModel').hidden = !working
    $('sendModel').hidden = locked
    $('modelReview').hidden = locked || !previous
    $('modelSave').disabled = locked || !result
    $('modelHint').textContent = chat.external() ? '外部 Agent' : '本地指令'
    $('cadLoading').hidden = !working || !!viewer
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
    selection = index
    viewer?.highlight(index)
    $('cadSelection').hidden = index === null
    const selected = result?.model.instances[index]?.part
    if (selected)
      $('cadSelection').textContent = result.bom.find((b) => b.id === selected).name + ' · #' + (index + 1)
    for (const el of $('modelBOM').children) el.classList.toggle('active', el.dataset.part === selected)
    chat.clear()
  }
  function dispose() {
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
      $('cadReply').textContent += ' 未检出体积干涉。'
    if (checks.unchecked) notes.push(checks.unchecked + ' 对未完成干涉检查。')
    if (notes.length) $('cadError').textContent = notes.join(' ')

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
      pending: !!previous,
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
    if (part && !desk.hidden) {
      scene(plan.instances)
      viewer?.add(part).catch(fail)
      $('cadLoading').hidden = !!viewer
    }
    window.dispatchEvent(new CustomEvent('drawing:tool', { detail: { tool, detail } }))
  }
  async function run(plan, question = 'Agent 提交了建模方案', reply = '', frame = null) {
    if (busy() || solid.running()) throw Error('当前内核正忙，请稍后重试。')
    if (!plan || new TextEncoder().encode(JSON.stringify(plan)).length > 131072)
      throw Error('请提供 128 KB 以内的模型 JSON。')
    const model = JSON.parse(JSON.stringify(plan))
    const template = frame ? frame.text : result?.template,
      frameName = frame ? frame.name : result?.frameName
    open()
    const reflow = frame ? result?.reflow : null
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
          { model, template, reflow, progress: (data) => progress(data, model) },
          (r) => (r.error ? reject(Error(r.error)) : resolve(r)),
        )
      })
      previous = previous || result
      result = { ...(reflow ? result : null), ...output, model, template, frameName, reply }
    } catch (e) {
      dispose()
      fail(e)
      throw e
    } finally {
      cancel = null
      working = false
      describe()
      show(!!frame)
    }
    return inspect()
  }
  async function request(text) {
    text = text.trim()
    if (!text || busy()) return
    open()
    $('cadError').textContent = ''
    $('modelQuestion').hidden = false
    $('modelQuestion').textContent = text
    try {
      const response = await chat.run({ text, ...inspect(), tools }, local)
      if (response.ui !== undefined) {
        chat.show(response.ui, text)
        $('cadReply').textContent = response.reply || ''
      } else await run(response.model, text, String(response.reply || '').slice(0, 200))
      chat.remember(text, response)
      $('modelPrompt').value = ''
    } catch (e) {
      fail(e)
    }
  }
  $('modelTab').hidden = false
  $('modelTab').onclick = () => {
    open()
    if (!result && !busy()) run(example, '生成一套法兰轴承座装配').catch(fail)
  }
  $('modelBack').onclick = () => {
    dispose()
    desk.hidden = true
    document.body.classList.remove('modeling')
    $('modelTab').hidden = false
    $('modelBack').hidden = true
    window.dispatchEvent(new Event('resize'))
    appear(document.querySelector('main'))
  }
  $('acceptModel').onclick = () => {
    previous = null
    sync()
  }
  $('rejectModel').onclick = () => {
    dispose()
    result = previous
    previous = null
    pick(null)
    $('cadError').textContent = ''
    $('modelQuestion').textContent = '已恢复上次采纳的模型'
    describe()
    show()
  }
  $('cad3d').onclick = () => show()
  $('cad2d').onclick = () => show(true)
  $('modelFit').onclick = () => (isSheet ? paper?.reset() : viewer?.reset())
  $('modelExplode').onclick = () => {
    exploded = !exploded
    viewer?.explode(Number(exploded))
    sync()
  }
  $('cancelModel').onclick = () => cancel?.()
  for (const [id, text] of [
    ['sampleAssembly', '完整装配'],
    ['samplePart', '法兰座零件'],
    ['sampleHoles', '改为 8 孔'],
  ])
    $(id).onclick = () => request(text)
  $('modelComposer').onsubmit = (e) => {
    e.preventDefault()
    request($('modelPrompt').value)
  }
  $('modelPrompt').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      $('modelComposer').requestSubmit()
    }
  }
  $('modelSave').onclick = () => save(JSON.stringify(result.model, null, 2), 'model.json')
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
        if (!file.size || file.size > (id === 'cadFile' ? 131072 : 524288)) throw Error('文件为空或过大。')
        const text = await file.text()
        if (id === 'cadFile') await run(JSON.parse(text), '打开 ' + file.name)
        else await run(result.model, '应用 ' + file.name, '', { text, name: file.name })
      } catch (e) {
        fail(e)
      }
    }
  window.DrawingCAD = Object.freeze({
    tools: () => structuredClone(tools),
    inspect,
    run: (model) => run(model),
    request,
    file: (ext) => (['step', 'stl', 'dxf'].includes(ext) && !busy() ? (result?.[ext] ?? null) : null),
    cancel: () => {
      if (chat.busy()) $('stopModel').click()
      else cancel?.()
    },
  })
  sync()
}
