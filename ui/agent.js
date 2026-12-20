import { createBuildReview, taskOptions } from './build-review.js'
import demo from '../examples/mount.json'
import { format, readDoc } from './geometry.js'
const $ = (id) => document.getElementById(id)
const protocol = 'drawing.plan/1'
const encoder = new TextEncoder()
const decoder = new TextDecoder()

// The Rust command layer is the only producer of geometry changes.
export function commands(engine, entities, mask, plan) {
  const bytes = encoder.encode(JSON.stringify(plan))
  const input = engine.plan_input(bytes.length)
  if (!input) throw Error('任务超过 512 KiB')
  new Uint8Array(engine.memory.buffer, input, bytes.length).set(bytes)
  readDoc({ format, entities }, engine)
  const ptr = engine.plan_run(mask)
  const text = decoder.decode(new Uint8Array(engine.memory.buffer, Math.abs(ptr), engine.length()))
  if (ptr < 0) throw Error(text)
  return JSON.parse(text)
}

export function createAgent({
  solid,
  refreshChat,
  modeChanged,
  enter,
  visible,
  active,
  notify,
  save,
  inspect,
  validate,
  update,
  end,
}) {
  const build = createBuildReview(solid, display)
  let plan = demo,
    task = null,
    session = null,
    timer,
    invalidFile = false,
    error = ''
  const pane = $('agentPane'),
    timeline = $('timeline'),
    badge = $('liveBadge')
  const mode = () =>
    !session
      ? 'idle'
      : session.done === plan.steps.length && !session.stream
        ? 'review'
        : session.paused
          ? 'paused'
          : session.done === plan.steps.length
            ? 'waiting'
            : 'playing'
  function status() {
    const stage = build.state()
    const state =
      mode() === 'review' && stage && stage !== 'ready'
        ? stage === 'checking'
          ? 'checking'
          : 'blocked'
        : mode()
    return {
      state,
      ...(stage ? { build: stage } : {}),
      step: session?.done ?? 0,
      total: plan.steps.length,
      revision: inspect().revision,
    }
  }
  function show() {
    if (!visible()) enter()
    $('left').classList.remove('open')
    $('right').classList.remove('open')
    document.body.classList.add('assistant')
    pane.hidden = false
    active('agentBtn', true)
    modeChanged()
    display()
  }
  function close() {
    if (session && visible()) return
    document.body.classList.remove('assistant')
    pane.hidden = true
    active('agentBtn', false)
    badge.hidden = true
    modeChanged()
  }
  function leave() {
    pause()
    document.body.classList.remove('assistant')
    pane.hidden = true
    active('agentBtn', false)
    badge.hidden = true
    build.sync(false, mode() === 'review', session?.doc)
  }
  function rows() {
    const items = plan.steps.map((step, i) => {
      const item = document.createElement('li')
      const n = document.createElement('span')
      n.textContent = String(i + 1).padStart(2, '0')
      const button = document.createElement('button')
      button.type = 'button'
      button.append(n, document.createTextNode(step.label))
      button.onclick = () => seek(i + 1)
      item.append(button)
      return item
    })
    timeline.replaceChildren(...items)
  }
  function followStep() {
    const row = timeline.children[(session?.done ?? 0) - 1]
    timeline.scrollTop = row ? Math.max(0, row.offsetTop - (timeline.clientHeight - row.offsetHeight) / 2) : 0
  }
  new ResizeObserver(followStep).observe(timeline)
  let foldMode = ''
  function fold(closed) {
    timeline.hidden = closed
    $('foldSteps').setAttribute('aria-expanded', !closed)
    $('foldSteps').title = closed ? '展开绘图步骤' : '收起绘图步骤'
    $('foldSteps').setAttribute('aria-label', $('foldSteps').title)
  }
  $('foldSteps').onclick = () => fold(!timeline.hidden)
  function display() {
    const review = mode() === 'review'
    build.sync(!pane.hidden, review, session?.doc)
    const { state, step, total } = status()
    const running = state === 'playing' || state === 'waiting'
    const stateText = {
      idle: '准备就绪',
      review: '等待审核',
      checking: '校验实体',
      blocked: '待处理',
      paused: '已暂停',
      playing: '执行中',
      waiting: '等待新命令',
    }[state]
    const group = !session ? 'idle' : review && task ? 'checked' : 'playing'
    if (group !== foldMode) {
      foldMode = group
      fold(group !== 'playing')
    }
    $('planTitle').textContent = !session && plan === demo ? '示例 · ' + plan.title : plan.title
    $('planStatus').textContent = error ? '任务无效' : stateText
    $('planProgress').textContent = step + ' / ' + total
    $('progress').max = total || 1
    $('progress').hidden = !!session && total > 0
    $('seekPlan').hidden = !$('progress').hidden
    $('seekPlan').max = total || 1
    $('seekPlan').value = step
    $('seekPlan').setAttribute(
      'aria-valuetext',
      step ? '第 ' + step + ' 步 · ' + plan.steps[step - 1].label : '原始草图',
    )
    $('agentPane').dataset.state = state
    $('playPlan').hidden = running || review
    $('playPlan').querySelector('span').textContent = session ? '继续' : '预览'
    $('pausePlan').hidden = !running
    $('nextStep').hidden = review || running
    $('playPlan').disabled = invalidFile
    $('nextStep').disabled = step === total || invalidFile
    $('demoPlan').hidden = !!session || (!invalidFile && plan === demo)
    $('cancelPlan').hidden = !session
    $('acceptPlan').hidden = !review
    $('acceptPlan').disabled = state !== 'review'
    $('buildExamples').hidden = !!session
    $('savePlan').title = task ? '下载草图与拉伸任务' : '下载任务 JSON'
    $('speed').hidden = review || state === 'paused'
    $('exitAgent').hidden = $('importPlan').hidden = !!session
    $('savePlan').disabled = invalidFile || !total || !!session?.stream || build.state() === 'dirty'
    const resetting = plan.steps.some((x) => x.command.op === 'clear')
    $('planHint').textContent = error || (review && resetting ? '采纳将替换原图，可撤销。' : '')
    $('planHint').classList.toggle('error', !!error)
    for (let i = 0; i < total; i++) {
      const row = timeline.children[i]
      row.className = i === step - 1 ? 'current' : i < step ? 'done' : ''
      row.firstChild.disabled = !session
      row.firstChild.setAttribute('aria-current', i === step - 1 ? 'step' : 'false')
    }
    followStep()
    refreshChat()
    badge.hidden = !session || pane.hidden
    badge.querySelector('span').textContent =
      stateText + ' · ' + (step ? plan.steps[step - 1].label : total ? '原始草图' : plan.title)
    const info = status()
    queueMicrotask(() => window.dispatchEvent(new CustomEvent('drawing:agent', { detail: info })))
  }
  function render(initial = false, refit = false, rebuild = false) {
    const s = session
    const next = s.changes[s.done]
    const ready = mode() === 'review'
    update(
      {
        doc: s.doc,
        focus: ready ? -1 : s.focus,
        action: s.action,
        old: ready ? null : s.old,
        next: next?.insert,
        dropping: next?.remove === 1 && !next.insert ? s.doc[next.index] : null,
        delta: s.delta,
        rebuild,
        frame: s.done === 0 && s.doc.length ? s.doc : s.frame,
        refit,
      },
      initial,
    )
    s.delta = null
    display()
  }
  function schedule() {
    clearTimeout(timer)
    if (mode() === 'playing' && visible()) timer = setTimeout(advance, +$('speed').value)
  }
  function advance() {
    const s = session
    if (!s || s.done >= s.changes.length || !visible()) return
    applyNext(s)
    render(false, s.stream && !!s.delta.insert)
    schedule()
    return status()
  }
  function applyNext(s) {
    const change = s.changes[s.done]
    s.delta = change
    s.last = performance.now()
    s.action = plan.steps[s.done++].command.op
    s.focus = change.insert ? change.index : -1
    s.old = change.remove === 1 && s.action !== 'clear' ? s.doc[change.index] : null
    s.doc.splice(change.index, change.remove, ...(change.insert ? [change.insert] : []))
  }
  function seek(index) {
    const s = session
    if (!s || !visible() || !Number.isInteger(index) || index < 0 || index > s.changes.length) return
    clearTimeout(timer)
    s.paused = true
    // Rebuild only the selected prefix. Keep no per-step snapshots or history entries.
    s.doc = inspect().entities.slice()
    s.done = 0
    s.focus = -1
    s.action = s.old = s.delta = null
    while (s.done < index) applyNext(s)
    render(false, false, true)
    return status()
  }
  $('seekPlan').oninput = (e) => seek(e.target.valueAsNumber)
  function pause() {
    if (!session) return
    clearTimeout(timer)
    session.paused = true
    display()
    return status()
  }
  function resume() {
    if (!session) return
    show()
    session.paused = false
    display()
    schedule()
    return status()
  }
  function check(revision) {
    if (session) throw Error('已有任务正在预览')
    if (revision !== inspect().revision) throw Error('草图已更新，请重新读取')
    if (document.querySelector('dialog[open]')) throw Error('请先关闭对话框')
  }
  function unpack(input) {
    if (input?.format === 'drawing.task/1') {
      taskOptions(input)
      return { task: input, plan: input.plan }
    }
    return { task: null, plan: input }
  }
  function start(input, revision, paused = false, stream = false, request = '') {
    check(revision)
    const { task: nextTask, plan: copy } = unpack(structuredClone(input))
    const changes = stream ? [] : validate(copy)
    if (
      stream &&
      (typeof copy.title !== 'string' ||
        !copy.title.trim() ||
        Array.from(copy.title).length > 80 ||
        /[\x00-\x1f\x7f-\x9f]/.test(copy.title))
    )
      throw Error('任务名称无效')
    const doc = inspect().entities.slice()
    invalidFile = false
    task = nextTask
    plan = input === demo ? demo : copy
    error = ''
    rows()
    show()
    const frame = changes.filter((c) => c.insert).map((c) => c.insert)
    if (!frame.length || plan.steps[0]?.command.op !== 'clear') frame.push(...doc)
    session = { doc, frame, changes, done: 0, paused, stream, focus: -1, revision }
    if (task) build.begin(task, request)
    render(true)
    if (!stream) advance()
    return status()
  }
  function finish(apply) {
    if (!session || (apply && status().state !== 'review')) return
    if (apply && session.revision !== inspect().revision) throw Error('草图已更改，请取消预览')
    clearTimeout(timer)
    const wasStreaming = session.stream
    session = null
    end(apply)
    build.end(apply)
    if (wasStreaming && !plan.steps.length) {
      plan = demo
      rows()
    }
    error = ''
    display()
    if (apply) show()
    notify(apply ? '已应用任务 · Ctrl+Z 整批撤销' : '已取消，原图未修改')
    return status()
  }
  function connect(title, revision) {
    start({ format: protocol, title, steps: [] }, revision, false, true)
    const current = session
    function guard() {
      if (session !== current || !current.stream) throw Error('命令流已关闭')
    }
    return Object.freeze({
      send(step) {
        guard()
        // Validate the queued prefix too, even while playback is paused.
        const candidate = { ...plan, steps: [...plan.steps, structuredClone(step)] }
        const changes = validate(candidate)
        plan = candidate
        current.changes = changes
        if (changes.at(-1).insert) current.frame.push(changes.at(-1).insert)
        rows()
        if (current.done === changes.length - 1 && !current.paused && visible()) {
          const wait = current.done ? +$('speed').value - (performance.now() - current.last) : 0
          if (wait <= 0) advance()
          else {
            timer = setTimeout(advance, wait)
            render()
          }
        } else if (visible()) render()
        else display()
        return status()
      },
      finish() {
        guard()
        if (!plan.steps.length) throw Error('尚未收到命令')
        current.stream = false
        if (visible()) render()
        else display()
        return status()
      },
    })
  }
  // Page-local only. No network listener, script commands or automatic commit.
  window.DrawingAgent = Object.freeze({
    inspect: () => structuredClone(inspect()),
    status,
    run: (input, revision, request) => start(input, revision, false, false, request),
    connect,
    seek,
    pause,
    resume,
    cancel: () => {
      if (session) {
        show()
        return finish(false)
      }
    },
  })
  function handle(fn) {
    return () => {
      try {
        fn()
      } catch (e) {
        error = e.message
        display()
      }
    }
  }
  $('agentBtn').onclick = () => (!pane.hidden && !session ? close() : show())
  $('exitAgent').onclick = close
  $('playPlan').onclick = handle(() => (session ? resume() : start(task ?? plan, inspect().revision)))
  $('nextStep').onclick = handle(() => (session ? advance() : start(task ?? plan, inspect().revision, true)))
  $('pausePlan').onclick = pause
  $('speed').onchange = schedule
  $('cancelPlan').onclick = () => finish(false)
  $('acceptPlan').onclick = handle(() => finish(true))
  $('demoPlan').onclick = () => {
    plan = demo
    task = null
    invalidFile = false
    error = ''
    rows()
    display()
  }
  $('importPlan').onclick = () => $('planFile').click()
  $('planFile').onchange = async (e) => {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f || session) return
    try {
      if (f.size > 524288) throw Error('任务超过 512 KiB')
      const text = await f.text()
      if (session) return
      const { task: loaded, plan: input } = unpack(JSON.parse(text))
      validate(input)
      task = loaded
      invalidFile = false
      plan = input
      error = ''
      rows()
    } catch (e) {
      invalidFile = true
      error = e.message
    }
    display()
  }
  $('savePlan').onclick = () =>
    save(JSON.stringify(task ?? plan, null, 2), task ? 'drawing-task.json' : 'drawing-plan.json')
  rows()
  return {
    show,
    close,
    leave,
    pause,
    reviewing: () => (mode() === 'review' ? build.context() : null),
    revise: build.revise,
  }
}
