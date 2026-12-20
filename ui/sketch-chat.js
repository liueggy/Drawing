import { panelPlan } from './panel-plan.mjs'
import mount from '../examples/mount.json'
import { channel, program } from './dialogue.js'
import { names, shift, round, bounds, layers } from './geometry.js'
const $ = (id) => document.getElementById(id)

function refineBuild(phrase, { extrude, expectedSize }) {
  if (/^(调整|修改)?(外)?圆角$/.test(phrase))
    return {
      ui: program('Ask', '外圆角半径要改为多少？', ['圆角 0 mm', '圆角 2 mm', '圆角 4 mm', '圆角 6 mm']),
    }
  if (phrase === '按目标厚度调整' && expectedSize)
    return { extrude: { ...extrude, thickness: expectedSize[2] } }
  const patch = {}
  for (const clause of phrase.split(/[,，;；]/)) {
    const m = clause.match(
      /^(厚度|外圆角|圆角|拉伸)(改为|改成|设为|增加|减小|减少|为|=)?(\d+(?:\.\d+)?)(?:mm|毫米)?$/i,
    )
    if (!m) throw Error('审核时可问「实体体积」，或输入「圆角改为 3 mm」。调整草图请先放弃本次方案。')
    const key = m[1].includes('圆角') ? 'radius' : 'thickness'
    if (key in patch) throw Error('同一参数只需指定一次。')
    const value = Number(m[3])
    patch[key] =
      m[2] === '增加'
        ? round(extrude[key] + value)
        : ['减小', '减少'].includes(m[2])
          ? round(extrude[key] - value)
          : value
  }
  return { extrude: { ...extrude, ...patch } }
}

function localSketch({ selection: index, entities, text, measured, review }) {
  let entity = entities[index]
  const phrase = text
    .replace(/\s/g, '')
    .replace(/^(请)?(把|将)?(它|这个|这里)?/, '')
    .replace(/[。！!]$/, '')
  if (/^(查看)?(实体尺寸|校验结果|体积|实体体积|实体信息)(?:是多少|多大)?[?？]?$/.test(phrase)) {
    if (!measured)
      throw Error(review ? '尚无有效实体，请先修正参数。' : '当前版本还没有计算结果，请先拉伸草图。')
    const n = (v) => +v.toFixed(3)
    return {
      ui: program('Facts', 'Open CASCADE 实测', [
        '外形 ' + measured.size.map(n).join(' × ') + ' mm',
        '体积 ' + n(measured.volume) + ' mm³',
        '开孔操作 ' + measured.operations + ' 次，其中 ' + measured.redundant + ' 次未额外切除材料。',
      ]),
    }
  }
  if (review) return refineBuild(phrase, review)
  if (phrase === '拉伸')
    return { ui: program('Ask', '按整张草图拉伸，厚度是多少？', ['拉伸 3 mm', '拉伸 5 mm', '拉伸 8 mm']) }
  const solid = phrase.match(
    /(?:^|[,，;；]|再|然后)拉伸(?:到|为)?(\d+(?:\.\d+)?)(?:mm|毫米)?(?:[,，](?:外)?圆角(?:为|改为)?(\d+(?:\.\d+)?)(?:mm|毫米)?)?$/i,
  )
  const extrude = solid ? { thickness: Number(solid[1]), radius: Number(solid[2] || 0) } : undefined
  if (solid?.index === 0 && phrase.startsWith('拉伸')) return { extrude }
  const edits = solid ? phrase.slice(0, solid.index).replace(/[,，;；]$/, '') : phrase
  if (/^(绘制|生成|创建)?显示屏安装板$/.test(edits))
    return extrude ? { plan: mount, extrude, expectedSize: [100, 60, extrude.thickness] } : { plan: mount }
  const panel = panelPlan(edits, extrude)
  if (panel) return panel
  if (!entity) throw Error('请在画布中点选一个图元，也可输入「拉伸」生成实体。')
  const steps = []
  const phrases = edits.split(/[,，;；]?(?:然后|再)|[,，;；]/)
  for (const phrase of phrases) {
    if (!entity) throw Error('图元已删除，不能继续调整。')
    let command
    const move = phrase.match(/^(?:向|往)?([上下左右])(?:移动|移)?(\d+(?:\.\d+)?)(?:mm|毫米)?$/i)
    const resize = phrase.match(/^(宽度|高度|半径|直径)(?:改为|改成|设为|为|=)?(\d+(?:\.\d+)?)(?:mm|毫米)?$/i)
    if (!extrude && phrases.length === 1 && /^(移动|挪动|移动一点)$/.test(phrase))
      return {
        ui: program('Ask', '希望往哪个方向移动？也可以输入距离。', [
          '左移 2 mm',
          '右移 2 mm',
          '上移 2 mm',
          '下移 2 mm',
        ]),
      }
    if (/^(?:水平|垂直)?居中$/.test(phrase)) {
      const profiles = entities.filter((e) => e.layer === 0 && e.kind !== 'line')
      if (profiles.length !== 1 || entity.layer === 0) throw Error('请选择开孔或辅助线，并保留一个外轮廓。')
      const ref = bounds(profiles),
        item = bounds([entity])
      const dx = phrase === '垂直居中' ? 0 : (ref.l + ref.r - item.l - item.r) / 2
      const dy = phrase === '水平居中' ? 0 : (ref.t + ref.b - item.t - item.b) / 2
      if (!round(dx) && !round(dy)) throw Error('已在中心线上。')
      command = { op: 'replace', index, entity: shift(entity, dx, dy) }
    } else if (move) {
      const d = Number(move[2])
      const [dx, dy] = { 上: [0, d], 下: [0, -d], 左: [-d, 0], 右: [d, 0] }[move[1]]
      command = { op: 'replace', index, entity: shift(entity, dx, dy) }
    } else if (resize) {
      const key = { rect: { 宽度: 'a', 高度: 'b' }, circle: { 半径: 'a', 直径: 'a' } }[entity.kind]?.[
        resize[1]
      ]
      if (!key) throw Error('此图元不支持该尺寸，请核对已选对象。')
      const value = Number(resize[2]) / (resize[1] === '直径' ? 2 : 1)
      command = { op: 'replace', index, entity: { ...entity, [key]: round(value) } }
    } else if (/^(删除|删除选中图元)$/.test(phrase)) command = { op: 'remove', index }
    else throw Error('可尝试「向右移动 2 mm」、矩形宽高、圆的半径或直径、删除。')
    steps.push({ label: phrase, command })
    entity = command.entity
  }
  return {
    extrude,
    plan: {
      format: 'drawing.plan/1',
      title: '修改' + names[entities[index].kind] + ' ' + (index + 1),
      steps,
    },
  }
}

export function createSketchChat({ context, active, extrude, revise }) {
  const input = $('sketchPrompt')
  const chat = channel({
    kind: 'sketch',
    panel: $('sketchUI'),
    source: $('sketchSource'),
    stop: $('stopSketch'),
    refresh,
    send,
  })
  let previous
  function suggest(text) {
    input.value = text
    input.focus()
    input.select()
  }
  $('customPanel').onclick = () =>
    suggest('绘制 120 × 80 mm 安装板，孔径 4 mm，边距 8 mm，开窗 54 × 28 mm，拉伸 5 mm，圆角 6 mm')
  $('centerSelection').onclick = () => suggest('居中')
  $('moveSelection').onclick = () => suggest('移动')
  $('exampleMount').onclick = () => suggest('绘制显示屏安装板，拉伸 4 mm，圆角 5 mm')
  $('exampleSelection').onclick = () => {
    const { entities, selection } = context()
    const e = entities[selection]
    suggest(
      e?.kind === 'rect'
        ? '宽度改为 48 mm，右移 2 mm，拉伸 4 mm，圆角 3 mm'
        : e?.kind === 'circle'
          ? '直径改为 5 mm，拉伸 4 mm'
          : '右移 2 mm，拉伸 4 mm',
    )
  }
  function refresh() {
    const { entities, selection, revision, blocked, review } = context()
    $('agentPane').classList.toggle('reviewChat', !!review)
    const id = [selection, revision, blocked, review?.token].join('/')
    if (previous !== id) {
      chat.clear()
      $('sketchAnswer').textContent = ''
      previous = id
    }
    const item = entities[selection]
    $('exampleSelection').hidden = $('moveSelection').hidden = !item
    $('centerSelection').hidden = !item || item.layer === 0
    $('selectionLabel').textContent = item ? layers[item.layer] + ' ·' : '二维草图'
    $('selectionSize').textContent = item
      ? (item.kind === 'rect'
          ? item.a + ' × ' + item.b
          : item.kind === 'circle'
            ? 'Ø ' + round(item.a * 2)
            : round(Math.hypot(item.a - item.x, item.b - item.y))) + ' mm'
      : entities.length + ' 个图元'
    $('selectionInfo').inert = chat.busy()
    $('buildExamples').inert = chat.busy()
    $('selectedEntity').textContent = item
      ? names[item.kind] + ' ' + String(selection + 1).padStart(2, '0')
      : '未选图元'
    $('askSketch').hidden = input.disabled = $('sketchUI').inert = chat.busy()
    $('stopSketch').hidden = !chat.busy()
    input.placeholder = chat.busy()
      ? '等待 Agent 返回…'
      : review
        ? '问体积，或说「圆角 3 mm」'
        : chat.external()
          ? '描述草图修改要求…'
          : item
            ? '试试「右移 2 mm」或「拉伸」'
            : '点选图元或输入「拉伸」'
  }
  async function send(text) {
    if (!text || chat.busy() || !active()) return
    const base = context()
    try {
      const result = await chat.run({ text, ...base }, localSketch)
      const next = context()
      if (
        !active() ||
        base.revision !== next.revision ||
        base.selection !== next.selection ||
        base.review?.token !== next.review?.token ||
        base.blocked !== next.blocked
      )
        throw Error('草图或选中对象已更新，请重试。')
      const combined = result?.plan !== undefined && result?.extrude !== undefined
      if (
        !result ||
        typeof result !== 'object' ||
        Object.keys(result).some((k) => !['plan', 'extrude', 'expectedSize', 'ui', 'reply'].includes(k)) ||
        (result.expectedSize !== undefined && !combined) ||
        (result.ui !== undefined && (result.plan !== undefined || result.extrude !== undefined)) ||
        !['ui', 'plan', 'extrude'].some((k) => result[k] !== undefined)
      )
        throw Error('请返回提问、绘图计划、拉伸或绘图后拉伸任务。')
      if (base.review && result.plan !== undefined) throw Error('审核阶段只能调整拉伸参数或查看说明。')
      let note
      if (result.ui !== undefined) {
        chat.show(result.ui, text)
      } else if (combined) {
        const { plan, extrude, expectedSize } = result
        window.DrawingAgent.run(
          { format: 'drawing.task/1', plan, extrude, expectedSize },
          base.revision,
          text,
        )
        chat.clear()
      } else if (result.extrude !== undefined) {
        if (base.review) revise(result.extrude)
        else note = extrude(result.extrude)
        chat.clear()
      } else {
        window.DrawingAgent.run(result.plan, base.revision)
        chat.clear()
      }
      chat.remember(text, result)
      $('sketchAnswer').textContent = String(note || result.reply || '').slice(0, 500)
      input.value = ''
    } catch (e) {
      if (context().review?.token === base.review?.token) $('sketchAnswer').textContent = e.message
    }
    refresh()
  }
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      $('sketchChat').requestSubmit()
    }
  }
  $('sketchChat').onsubmit = (e) => {
    e.preventDefault()
    send(input.value.trim())
  }
  return refresh
}
