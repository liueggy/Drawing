import { channel, program } from './dialogue.js'
// A proposal belongs to the assembly document. Only approval calls commit().
const $ = (id) => document.getElementById(id)
const labels = {
  width: '宽度',
  depth: '深度',
  radius: '圆角半径',
  gap: '层间距',
  hole: '孔径',
  inset: '孔边距',
  cover: '上盖厚度',
  base: '底板厚度',
}
const aliases = {
  宽度: 'width',
  板宽: 'width',
  宽: 'width',
  深度: 'depth',
  板深: 'depth',
  深: 'depth',
  圆角半径: 'radius',
  圆角: 'radius',
  孔径: 'hole',
  安装孔直径: 'hole',
  孔边距: 'inset',
  层间距: 'gap',
  层距: 'gap',
  上盖厚度: 'cover',
  底板厚度: 'base',
}
const keys = Object.keys(labels)
const diff = (base, next) => keys.filter((k) => base[k] !== next[k])
const clean = (n) => +n.toFixed(6)
const expression = new RegExp(
  '^(' +
    Object.keys(aliases).join('|') +
    ')(修改为|调整为|改为|设为|设置为|调到|改成|变为|增加|加大|减小|减少|加|减|为|到|=|\\+|-)?(\\d+(?:\\.\\d+)?)(?:mm|毫米)?$',
  'i',
)

// Deliberately limited offline shortcuts. Reject the entire request if any clause is unknown.
export function localChanges(text, model) {
  const patch = {}
  function set(k, v) {
    if (k in patch) throw Error(labels[k] + '出现了两次，请保留一个值。')
    patch[k] = v
  }
  for (const raw of text
    .trim()
    .replace(/[。！.!]$/, '')
    .split(/[,，、;；\n]|并且|以及|和/)) {
    const phrase = raw.replace(/\s/g, '').replace(/^(请)?(把|将)?/, '')
    const size = phrase.match(
      /^(?:外形|尺寸|外形尺寸)?(?:设为|改为|调整为|改成|为)?(\d+(?:\.\d+)?)[xX×*](\d+(?:\.\d+)?)(?:mm|毫米)?$/i,
    )
    if (size) {
      set('width', Number(size[1]))
      set('depth', Number(size[2]))
      continue
    }
    const match = phrase.match(expression)
    if (!match) throw Error('未识别「' + raw.slice(0, 32) + '」。可参考下方指令示例，或接入外部 Agent。')
    const [, field, op, value] = match
    const k = aliases[field],
      v = Number(value)
    const sign = ['加', '增加', '加大', '+'].includes(op)
      ? 1
      : ['减少', '减小', '减', '-'].includes(op)
        ? -1
        : 0
    set(k, sign ? clean(model[k] + sign * v) : v)
  }
  return patch
}

function localReply({ text, model, selection }) {
  const cleanText = text
    .replace(/\s/g, '')
    .replace(/[。！!]$/, '')
    .replace(/^(请)?(把|将)?(这里|这个|这块|它)?/, '')
  if (/^(查看尺寸|当前尺寸|查看参数)$/.test(cleanText))
    return {
      ui: program('Facts', '装配尺寸 · mm', [
        '外形 ' + model.width + ' × ' + model.depth + '，圆角 R' + model.radius,
        '上盖 ' + model.cover + '，主控板 1.6，底板 ' + model.base,
        '层间距 ' + model.gap + '，孔径 ' + model.hole + '，孔边距 ' + model.inset,
      ]),
    }
  const thick = cleanText.match(/^(上盖|底板|主控板)?(加厚|减薄|变薄|薄|厚)(?:一点|一些|点)?$/)
  const name = thick?.[1] || selection.name
  if (thick) {
    if (name === '主控板') throw Error('主控板厚度固定为 1.6 mm，请选择上盖或底板。')
    const current = model[aliases[name + '厚度']]
    const sign = ['减薄', '变薄', '薄'].includes(thick[2]) ? -1 : 1
    const values = [0.2, 0.5, 1]
      .map((n) => clean(current + sign * n))
      .filter((n) => n >= 1 && n <= (name === '底板' ? 8 : 6))
    if (!values.length) throw Error('厚度接近允许范围的边界，请直接指定目标厚度。')
    return {
      ui: program(
        'Ask',
        name + '目前为 ' + current + ' mm，想调到多厚？',
        values.map((v) =>
          name === selection.name
            ? (sign === 1 ? '加厚 ' : '减薄 ') + clean(Math.abs(v - current)) + ' mm'
            : name + '厚度改为 ' + v + ' mm',
        ),
      ),
      reply: '请选择具体厚度，或输入其他数值。',
    }
  }
  const targeted = cleanText
    .replace(/^(加厚|减薄)(?=\d)/, (_, v) => '厚度' + (v === '加厚' ? '增加' : '减少'))
    .replace(/^厚度/, selection.name + '厚度')
  if (targeted.startsWith('主控板厚度')) throw Error('主控板厚度固定为 1.6 mm。')
  return { patch: localChanges(targeted, model) }
}

export function createReview({ read, checked, preview, commit, notify, history, editing, saved, selection }) {
  let draft = null,
    revision = 0,
    serial = 0
  const chat = channel({
    kind: 'assembly',
    panel: $('assemblyUI'),
    source: $('sourceTag'),
    stop: $('stopPrompt'),
    refresh: sync,
    send,
  })
  const pane = $('thread')
  let follow = true
  pane.onscroll = () => {
    follow = pane.scrollHeight - pane.scrollTop - pane.clientHeight < 3
  }
  new ResizeObserver(() => {
    if (follow && pane.clientHeight) pane.scrollTop = pane.scrollHeight
  }).observe(pane)
  const status = () => ({
    revision,
    selection: selection(),
    model: { ...(draft?.next ?? read()) },
    original: { ...(draft?.base ?? read()) },
    pending: !!draft,
  })
  function feedback(text = '') {
    $('replyError').hidden = !text
    $('replyError').textContent = text
    if (text) pane.scrollTop = pane.scrollHeight
  }
  function message(brief, answer) {
    $('brief').classList.remove('example')
    $('brief').hidden = !brief
    $('brief').textContent = brief
    $('answer').textContent = answer
  }
  function recall() {
    if (!$('brief').textContent) return
    const item = document.createElement('details')
    const title = document.createElement('summary')
    title.textContent = $('brief').textContent
    const body = document.createElement('p')
    body.textContent = $('answer').textContent
    item.append(title, body)
    $('earlier').append(item)
    if ($('earlier').childElementCount > 15) $('earlier').firstChild.remove()
  }
  function summary() {
    const m = draft?.next ?? read()
    $('checkParts').textContent = '三层板件 · ' + m.width + ' × ' + m.depth + ' mm'
    $('checkHoles').textContent = '4 个安装孔对齐 · Ø' + m.hole + ' mm'
    $('checkHeight').textContent = '装配总高 ' + clean(m.cover + m.base + 2 * m.gap + 1.6) + ' mm'
    $('proposal').hidden = !draft
    if (!draft) return
    $('reviewLabel').textContent = '方案 ' + String(draft.id).padStart(2, '0')
    $('differences').replaceChildren(
      ...diff(draft.base, m).map((key) => {
        const row = document.createElement('div')
        for (const text of [labels[key], draft.base[key], '→', m[key] + ' mm']) {
          const cell = document.createElement('span')
          cell.textContent = text
          row.append(cell)
        }
        return row
      }),
    )
  }
  function sync() {
    if (editing()) return
    const pending = !!draft,
      original = !!draft?.original
    const [undo, redo] = history()
    const request = chat.busy(),
      handler = chat.external()
    $('stopPrompt').hidden = !request
    $('sendPrompt').hidden = request
    $('assemblyUI').inert = original || request
    $('selectedPart').textContent = selection().name
    $('checks').hidden = original
    $('export').title = pending ? '采纳或放弃方案后即可导出' : '导出板件'
    $('suggestions').firstElementChild.hidden = selection().id === 'pcb'

    $('save').disabled = $('export').disabled = $('reset').disabled = pending
    $('undo').disabled = pending || !undo
    $('redo').disabled = pending || !redo
    $('compare').hidden = !pending
    $('saved').textContent = pending ? (original ? '查看原版' : '等待审核') : saved
    $('params').inert = original
    $('attrBtn').disabled = original
    $('approve').disabled = original
    $('original').setAttribute('aria-pressed', original)
    $('candidate').setAttribute('aria-pressed', !original)
    $('reviewFlag').textContent = original ? '对比原版' : '待审核'
    $('reviewFlag').classList.toggle('muted', original)
    $('sendPrompt').disabled = original || !!request || !$('prompt').value.trim()
    $('newConversation').disabled = !!request || pending
    $('suggestions').inert = original || !!request
    $('prompt').disabled = original || !!request
    $('prompt').placeholder = original
      ? '切回提案后继续修改'
      : request
        ? '等待外部 Agent 返回方案…'
        : handler
          ? '向外部 Agent 描述设计要求…'
          : '描述修改要求，如「宽度改为 120 mm」'
  }
  function propose(patch, version, brief, reply) {
    if (editing()) throw Error('请返回装配或工程图再提交方案。')
    if (version !== revision) throw Error('设计已更新，请重新读取当前参数。')
    if (draft?.original) throw Error('请先切回提案。')
    if (
      !patch ||
      typeof patch !== 'object' ||
      Array.isArray(patch) ||
      Object.entries(patch).some(([k, v]) => !keys.includes(k) || !Number.isFinite(v))
    )
      throw Error('只支持装配参数及有效的毫米数值。')
    const next = { ...read(), ...patch }
    const geometry = checked(next)
    if (!diff(read(), next).length) throw Error('这些尺寸与当前设计相同。')
    const base = draft?.base ?? read()
    if (!diff(base, next).length) {
      discard()
      return status()
    }
    if (brief) {
      recall()
      message(
        String(brief).slice(0, 1200),
        String(reply || '已更新装配方案。请对比原版，确认后采纳。').slice(0, 1200),
      )
    }
    draft = { base, next, id: ++serial, original: false }
    chat.clear()
    revision++
    feedback()
    summary()
    preview(next, geometry)
    if (brief || follow) pane.scrollTop = pane.scrollHeight
    return status()
  }
  function compare(original) {
    if (!draft) return
    chat.clear()
    draft.original = original
    if (original) $('right').classList.remove('open')
    preview(original ? draft.base : draft.next)
  }
  function discard() {
    if (!draft) return
    const { base } = draft
    draft = null
    chat.clear()
    revision++
    preview(base)
    $('answer').textContent = '已放弃这次修改，保留原版。可以继续提出新的要求。'
    feedback()
    summary()
  }
  function committed(state) {
    saved = state
    chat.clear()
    revision++
    message('', '当前尺寸已更新。可以继续调整参数，或切换到工程图复核孔位。')
    feedback()
    summary()
  }
  $('original').onclick = () => compare(true)
  $('candidate').onclick = () => compare(false)
  $('decline').onclick = discard
  $('approve').onclick = () => {
    if (!draft || draft.original) return
    const { base, next, id } = draft
    const brief = $('brief').textContent
    draft = null
    commit(base, next)
    message(
      brief,
      '已采纳方案 ' + String(id).padStart(2, '0') + '，可以导出或继续修改。需要恢复原版时，点击撤销。',
    )
    notify('已采纳方案 · 可整批撤销')
  }
  $('newConversation').onclick = () => {
    chat.reset()
    $('earlier').replaceChildren()
    message('', '当前设计已保留。告诉我接下来要修改哪些尺寸。')
    feedback()
    $('prompt').value = ''
    sync()
    $('prompt').focus()
  }
  function fill(text) {
    $('examplesDialog').close()
    $('prompt').value = text
    sync()
    $('prompt').focus()
  }
  $('suggestions')
    .querySelectorAll('button')
    .forEach((b) => (b.onclick = () => fill(b.dataset.suggest)))
  $('promptHelp').onclick = () => $('examplesDialog').showModal()
  $('hideExamples').onclick = () => $('examplesDialog').close()
  $('examplesDialog')
    .querySelectorAll('section button')
    .forEach((b) => (b.onclick = () => fill(b.textContent)))
  $('prompt').oninput = sync
  $('prompt').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      $('composer').requestSubmit()
    }
  }
  $('composer').onsubmit = (e) => {
    e.preventDefault()
    send($('prompt').value.trim())
  }
  async function send(text) {
    if (!text || chat.busy() || draft?.original || editing()) return
    const base = status()
    try {
      const response = await chat.run({ text, ...base }, localReply)
      if (base.revision !== revision || base.selection.id !== selection().id || editing() || draft?.original)
        throw Error('设计或选择已更新，请重新提交要求。')
      if (response.ui !== undefined) {
        if (response.patch !== undefined) throw Error('请分开提交提问与修改方案。')
        chat.show(response.ui, text)
        recall()
        message(text, String(response.reply || '当前设计未修改。').slice(0, 1200))
        feedback()
        pane.scrollTop = pane.scrollHeight
      } else propose(response.patch, base.revision, text, response.reply)
      chat.remember(text, response)
      $('prompt').value = ''
    } catch (err) {
      feedback(err.message || '未收到有效方案。')
    } finally {
      sync()
    }
  }
  window.DrawingAssembly = Object.freeze({
    inspect: status,
    propose: (patch, version, brief = '外部 Agent 提交了修改') => propose(patch, version, brief),
  })
  return {
    selectionChanged() {
      chat.clear()
      feedback()
    },
    begin() {
      if (saved === '已恢复') {
        message('', '已恢复上次的装配设计。输入修改要求即可生成一份可对比的提案。')
        summary()
        return
      }
      propose(
        { width: 110, depth: 70, radius: 6, gap: 14 },
        revision,
        '尺寸改为 110 × 70 mm，圆角 6 mm，层间距改为 14 mm。',
        '已同步调整三层板件，请复核以下尺寸。',
      )
      $('brief').classList.add('example')
    },
    tune: (next) => propose(next, revision),
    pending: () => !!draft,
    committed,
    sync,
  }
}
