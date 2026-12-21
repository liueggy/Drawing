import { appear } from './movement.js'
import { createParser } from '@openuidev/lang-core'

// Only literal, single-card OpenUI programs. No URLs, embedded HTML, bindings or tool calls.
const properties = { title: { type: 'string' }, items: { type: 'array', items: { type: 'string' } } }
const card = { type: 'object', properties, required: ['title', 'items'] }
const library = { type: 'object', $defs: { Ask: card, Facts: card } }
let parser
export const program = (component, title, items) =>
  'root = ' + component + '(' + JSON.stringify(title) + ', ' + JSON.stringify(items) + ')'

function parseCard(source) {
  const bad = () => {
    throw Error('无法显示该 OpenUI 卡片，请返回有效的 Ask 或 Facts。')
  }
  if (typeof source !== 'string' || source.length > 2048) bad()
  const match = source.trim().match(/^root\s*=\s*(Ask|Facts)\s*\((.*)\)$/s)
  if (!match) bad()
  let args
  try {
    args = JSON.parse('[' + match[2] + ']')
  } catch {
    bad()
  }
  const [title, items] = args
  const valid = (s) => typeof s === 'string' && s.trim() && s.length <= 140
  if (
    args.length !== 2 ||
    !valid(title) ||
    !Array.isArray(items) ||
    !items.length ||
    items.length > 6 ||
    !items.every(valid)
  )
    bad()
  parser ??= createParser(library)
  const { root, meta } = parser.parse(program(match[1], title, items))
  if (
    meta.incomplete ||
    meta.errors.length ||
    meta.statementCount !== 1 ||
    root?.typeName !== match[1] ||
    root.hasDynamicProps ||
    JSON.stringify([root.props.title, root.props.items]) !== JSON.stringify(args)
  )
    bad()
  return root
}

// The same trusted host adapter serves both documents. The page itself makes no network requests.
let provider = null
const channels = []
window.DrawingWorkspace = Object.freeze({
  connect(fn) {
    if (typeof fn !== 'function' || provider) throw Error('需要一个可用的 Agent 适配器。')
    provider = fn
    for (const c of channels) c.reset()
    return () => {
      if (provider === fn) {
        provider = null
        for (const c of channels) c.reset()
      }
    }
  },
  schema: () => structuredClone(library),
})

export function channel({ kind, panel, source, stop, refresh, send }) {
  let controller = null,
    question = null
  const activity = document.createElement('div')
  activity.className = 'thinking'
  activity.setAttribute('role', 'status')
  activity.hidden = true
  activity.innerHTML = '<i></i><i></i><i></i> 正在思考'
  panel.before(activity)
  const history = []
  function remember(text, result) {
    if (!provider) return
    const response = result.ui ??
      result.patch ?? {
        action: result.action?.type,
        model: result.model?.title,
        extrude: result.extrude,
        title: result.plan?.title,
        expectedSize: result.expectedSize,
      }
    history.push({
      text,
      response: structuredClone(response),
      reply: String(result.reply || '').slice(0, 500),
    })
    if (history.length > 6) history.shift()
  }
  function clear() {
    panel.hidden = true
    panel.replaceChildren()
    question = null
  }
  function reset() {
    history.length = 0
    controller?.abort()
    clear()
    source.textContent = provider ? '外部' : '本地'
    refresh()
  }
  function show(code, request) {
    const { typeName, props } = parseCard(code)
    clear()
    const title = document.createElement('strong')
    title.textContent = props.title
    panel.append(title)
    const ask = typeName === 'Ask'
    const group = document.createElement('div')
    if (ask) {
      question = { request, question: props.title, options: props.items }
      panel.append(group)
    }
    for (const item of props.items) {
      const row = document.createElement(ask ? 'button' : 'p')
      row.textContent = item
      if (ask) {
        row.type = 'button'
        row.onclick = () => send(item)
        group.append(row)
      } else panel.append(row)
    }
    panel.hidden = false
    appear(panel)
  }
  stop.onclick = () => controller?.abort()
  channels.push({ reset })
  async function run(context, local) {
    if (!provider) return local(context)
    const ctl = new AbortController()
    controller = ctl
    activity.hidden = false
    appear(activity)
    refresh()
    const timer = setTimeout(() => ctl.abort(), 60000)
    try {
      const stopped = new Promise((_, reject) =>
        ctl.signal.addEventListener('abort', () => reject(Error('外部请求已取消或超时。')), { once: true }),
      )
      const result = await Promise.race([
        stopped,
        provider(structuredClone({ document: kind, ...context, history, answerTo: question }), ctl.signal),
      ])
      if (ctl.signal.aborted) throw Error('请求已取消。')
      return result
    } finally {
      controller = null
      activity.hidden = true
      clearTimeout(timer)
      refresh()
    }
  }
  return { clear, show, run, remember, reset, external: () => !!provider, busy: () => !!controller }
}
