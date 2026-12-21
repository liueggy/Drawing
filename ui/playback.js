import { motionCSV } from './motion-plan.mjs'
const $ = (id) => document.getElementById(id)
export function playback({ read, view, edit, scan, save }) {
  let frame,
    t = 0,
    playing = false
  const bar = $('motionTimeline')
  function stop() {
    cancelAnimationFrame(frame)
    playing = false
    $('playMotion').firstElementChild.style.display = ''
    $('playMotion').lastElementChild.hidden = true
  }
  function seek(value) {
    t = value
    const { model, sweep } = read()
    const hit = sweep?.frames.find((f) => Math.abs(f.fraction - t) < 0.00001)
    view()?.move(
      model.motion.tracks,
      t,
      hit?.collisions.flatMap((c) => c.pair),
    )
    $('playHead').value = Math.round(t * 1000)
    $('playTime').textContent = Math.round(t * 100) + '%'
  }
  function close() {
    stop()
    if (!bar.hidden) view()?.move(null, 0)
    bar.hidden = true
    $('cadPlayback').classList.remove('active')
    t = 0
  }
  function report() {
    const { model, sweep } = read()
    $('saveMotion').disabled = !sweep
    const panel = $('motionStatus')
    panel.replaceChildren()
    if (!sweep) {
      panel.textContent =
        model.motion.tracks.length + ' 条轨迹 · ' + model.motion.samples + ' 个采样位置 · 尚未检查'
      return
    }
    panel.append(
      sweep.frames.length +
        ' 个位置 · ' +
        (sweep.first ? '发现干涉' : sweep.unchecked ? '检查不完整' : '采样未见体积干涉'),
    )
    if (sweep.unchecked) panel.append(' · ' + sweep.unchecked + ' 对未检查')
    for (const [title, hit] of [
      ['首次', sweep.first],
      ['最大', sweep.worst],
    ]) {
      if (!hit) continue
      const btn = document.createElement('button')
      btn.textContent = title + ' ' + Math.round(hit.fraction * 100) + '%'
      btn.title = hit.pair.map((i) => '#' + (i + 1)).join(' / ') + ' · ' + hit.volume.toFixed(3) + ' mm³'
      btn.onclick = () => {
        stop()
        seek(hit.fraction)
      }
      panel.append(btn)
    }
    if (sweep.worst) seek(sweep.worst.fraction)
  }
  function open() {
    if (!read()?.model.motion) return edit()
    bar.hidden = false
    $('cadPlayback').classList.add('active')
    seek(0)
    report()
  }
  $('playMotion').onclick = () => {
    if (playing) return stop()
    playing = true
    $('playMotion').firstElementChild.style.display = 'none'
    $('playMotion').lastElementChild.hidden = false
    const start = performance.now() - (t >= 1 ? 0 : t) * 5000
    const tick = (now) => {
      seek(Math.max(0, Math.min(1, (now - start) / 5000)))
      if (t < 1) frame = requestAnimationFrame(tick)
      else stop()
    }
    frame = requestAnimationFrame(tick)
  }
  $('playHead').oninput = (e) => {
    stop()
    seek(+e.target.value / 1000)
  }
  $('editMotion').onclick = () => {
    stop()
    edit()
  }
  $('hideMotion').onclick = close
  $('scanMotion').onclick = () => {
    stop()
    scan()
  }
  $('saveMotion').onclick = () => save(motionCSV(read().sweep), 'motion.csv')
  return { open, close, report, stop, visible: () => !bar.hidden }
}
