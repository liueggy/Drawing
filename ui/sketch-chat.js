import { channel, program } from './dialogue.js'
import { names, shift, round } from './geometry.js'
const $ = (id) => document.getElementById(id)

function localSketch({ selection: index, entities, text }) {
  const entity = entities[index]
  const phrase = text
    .replace(/\s/g, '')
    .replace(/^(请)?(把|将)?(它|这个|这里)?/, '')
    .replace(/[。！!]$/, '')
  if (phrase === '拉伸')
    return { ui: program('Ask', '按整张草图拉伸，厚度是多少？', ['拉伸 3 mm', '拉伸 5 mm', '拉伸 8 mm']) }
  const solid = phrase.match(
    /^拉伸(?:到|为)?(\d+(?:\.\d+)?)(?:mm|毫米)?(?:[,，](?:外)?圆角(\d+(?:\.\d+)?)(?:mm|毫米)?)?$/i,
  )
  if (solid) return { extrude: { thickness: Number(solid[1]), radius: Number(solid[2] || 0) } }
  if (!entity) throw Error('请在画布中点选一个图元，也可输入「拉伸」生成实体。')
  let command
  const move = phrase.match(/^(?:向|往)?([上下左右])(?:移动|移)?(\d+(?:\.\d+)?)(?:mm|毫米)?$/i)
  const resize = phrase.match(/^(宽度|高度|半径|直径)(?:改为|改成|设为|为|=)?(\d+(?:\.\d+)?)(?:mm|毫米)?$/i)
  if (/^(移动|挪动|移动一点)$/.test(phrase))
    return {
      ui: program('Ask', '希望往哪个方向移动？也可以输入距离。', [
        '左移 2 mm',
        '右移 2 mm',
        '上移 2 mm',
        '下移 2 mm',
      ]),
    }
  if (move) {
    const d = Number(move[2])
    const [dx, dy] = { 上: [0, d], 下: [0, -d], 左: [-d, 0], 右: [d, 0] }[move[1]]
    command = { op: 'replace', index, entity: shift(entity, dx, dy) }
  } else if (resize) {
    const key = { rect: { 宽度: 'a', 高度: 'b' }, circle: { 半径: 'a', 直径: 'a' } }[entity.kind]?.[resize[1]]
    if (!key) throw Error('此图元不支持该尺寸，请核对已选对象。')
    const value = Number(resize[2]) / (resize[1] === '直径' ? 2 : 1)
    command = { op: 'replace', index, entity: { ...entity, [key]: round(value) } }
  } else if (/^(删除|删除选中图元)$/.test(phrase)) command = { op: 'remove', index }
  else throw Error('可尝试「向右移动 2 mm」、矩形宽高、圆的半径或直径、删除。')
  return {
    plan: {
      format: 'drawing.plan/1',
      title: '修改' + names[entity.kind] + ' ' + (index + 1),
      steps: [{ label: text, command }],
    },
  }
}

export function createSketchChat({ context, active, extrude }) {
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
  function refresh() {
    const { entities, selection, revision, blocked } = context()
    const id = [selection, revision, blocked].join('/')
    if (previous !== id) {
      chat.clear()
      $('sketchAnswer').textContent = ''
      previous = id
    }
    const item = entities[selection]
    $('selectedEntity').textContent = item
      ? names[item.kind] + ' ' + String(selection + 1).padStart(2, '0')
      : '未选图元'
    $('askSketch').hidden = input.disabled = $('sketchUI').inert = chat.busy()
    $('stopSketch').hidden = !chat.busy()
    input.placeholder = chat.busy()
      ? '等待 Agent 返回…'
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
        base.blocked !== next.blocked
      )
        throw Error('草图或选中对象已更新，请重试。')
      if (['ui', 'plan', 'extrude'].filter((k) => result?.[k] !== undefined).length !== 1)
        throw Error('请分别提交提问、草图计划或拉伸参数。')
      let note
      if (result.ui !== undefined) {
        chat.show(result.ui, text)
      } else if (result.extrude !== undefined) {
        note = extrude(result.extrude)
        chat.clear()
      } else {
        window.DrawingAgent.run(result.plan, base.revision)
        chat.clear()
      }
      chat.remember(text, result)
      $('sketchAnswer').textContent = String(note || result.reply || '').slice(0, 500)
      input.value = ''
    } catch (e) {
      $('sketchAnswer').textContent = e.message
    }
    refresh()
  }
  $('sketchChat').onsubmit = (e) => {
    e.preventDefault()
    send(input.value.trim())
  }
  return refresh
}
