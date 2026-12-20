import { createSketchChat } from './sketch-chat.js'
import { createAgent, commands } from './agent.js'
import sample from '../examples/panel.drawing'
import {
  format,
  readDoc,
  layers,
  colors,
  names,
  symbols,
  round,
  make,
  anchors,
  shift,
  measure,
  bounds,
  resize,
} from './geometry.js'
const $ = (id) => document.getElementById(id)
const icon = (name) => '<i data-lucide="' + name + '"></i>'
const cache = 'drawing.sketch.v1'
const tools = {
  select: '拖动轮廓移动 · 拖动控制点调整 · Delete 删除',
  pan: '拖动平移 · F 适应窗口',
  rect: '指定两个对角点',
  circle: '指定圆心与圆周点',
  line: '指定起点和终点 · Shift 正交',
}

export function createSketch({ active, icons, notify, save, engine, solid }) {
  const surface = $('sketch')
  let preview = null,
    revision = 0,
    beforeView
  let doc = sample.entities,
    selected = 5,
    layer = 0,
    tool = 'select',
    step = 2,
    snap = true,
    grid = true,
    points = true
  const hidden = new Set(),
    locked = new Set(),
    undo = [],
    redo = []
  let center = [0, 0],
    scale = 5,
    baseScale = 5,
    start = null,
    drag = null,
    hover = null,
    renderId = 0,
    first = true
  const visible = () => document.body.classList.contains('editing')
  const assisting = () => document.body.classList.contains('assistant')
  const blocked = (i) => hidden.has(i) || locked.has(i)
  const content = () => JSON.stringify({ format, entities: doc })
  let saved = '示例草图'
  try {
    const value = localStorage.getItem(cache)
    if (value) {
      doc = readDoc(JSON.parse(value), engine)
      selected = -1
      saved = '已恢复'
    }
  } catch {}
  function snapshot() {
    return { doc, selected }
  }
  function sync(numericOnly = false) {
    revision++
    try {
      localStorage.setItem(cache, content())
      saved = '已自动保存'
    } catch {
      saved = '请手动保存'
    }
    $('saved').textContent = saved
    refresh(numericOnly)
  }
  function change(list, next = -1, numericOnly = false) {
    if (preview) return false
    try {
      readDoc({ format, entities: list }, engine)
      undo.push(snapshot())
      if (undo.length > 60) undo.shift()
      redo.length = 0
      doc = list
      selected = next
      sync(numericOnly)
      return true
    } catch (e) {
      notify(e.message)
      refresh()
      return false
    }
  }
  function history(from, to) {
    if (preview) return
    cancel()
    if (!from.length) return
    to.push(snapshot())
    const old = from.pop()
    doc = old.doc
    selected = old.selected
    if (selected >= 0 && hidden.has(doc[selected].layer)) selected = -1
    sync()
  }
  function protect() {
    return layers.reduce((mask, _, i) => (blocked(i) ? mask | (1 << i) : mask), 0)
  }
  function edit(command, next = -1, numeric = false) {
    if (preview) return
    try {
      const [delta] = commands(engine, doc, protect(), {
        format: 'drawing.plan/1',
        title: '编辑',
        steps: [{ label: '编辑', command }],
      })
      const list = doc.slice()
      list.splice(delta.index, delta.remove, ...(delta.insert ? [delta.insert] : []))
      return change(list, next, numeric)
    } catch (e) {
      notify(e.message)
      refresh()
    }
  }
  function replace(e) {
    return edit({ op: 'replace', index: selected, entity: e }, selected, doc[selected].layer === e.layer)
  }
  function canEdit() {
    return !preview && selected >= 0 && !blocked(doc[selected].layer)
  }
  function remove() {
    if (canEdit()) edit({ op: 'remove', index: selected })
  }
  function duplicate() {
    if (canEdit()) edit({ op: 'add', entity: shift(doc[selected], step * 2, -step * 2) }, doc.length)
  }
  function choose(i) {
    cancel()
    selected = i
    setTool('select')
    $('left').classList.remove('open')
    refresh()
  }
  function rowHtml(e, i, focus) {
    return (
      '<button data-id="' +
      i +
      '" class="objectRow ' +
      (focus === i ? 'active' : '') +
      '" ' +
      (hidden.has(e.layer) ? 'disabled' : '') +
      '><span style="color:' +
      colors[e.layer] +
      '">' +
      icon(symbols[e.kind]) +
      '</span>' +
      names[e.kind] +
      ' ' +
      String(i + 1).padStart(2, '0') +
      '<small>' +
      layers[e.layer] +
      '</small></button>'
    )
  }
  function patchTree(view) {
    const items = $('objects')
    const d = view.delta
    items.querySelector('.active')?.classList.remove('active')
    if (d) {
      if (view.action === 'clear') items.replaceChildren()
      else if (d.insert) {
        const html = rowHtml(d.insert, d.index, view.focus)
        if (d.remove) items.children[d.index].outerHTML = html
        else items.insertAdjacentHTML('beforeend', html)
        icons()
      } else {
        items.children[d.index].remove()
        for (let i = d.index; i < items.children.length; i++) {
          const row = items.children[i]
          row.dataset.id = i
          row.childNodes[1].textContent = names[view.doc[i].kind] + ' ' + String(i + 1).padStart(2, '0')
        }
      }
      items.previousElementSibling.querySelector('small').textContent = view.doc.length
    }
    if (view.focus >= 0) {
      const row = items.children[view.focus]
      row.classList.add('active')
      items.scrollTop = Math.max(0, row.offsetTop - items.offsetTop - items.clientHeight * 0.5)
    }
  }
  function panel() {
    if (preview) return
    const shown = doc
    const focus = selected
    const list = $('objects'),
      scroll = list?.scrollTop || 0
    $('sketchTree').innerHTML =
      '<div class="panelTitle">图层 <small>绘制到选中层</small></div><section id="layers">' +
      layers
        .map(
          (name, i) =>
            '<div class="layerRow ' +
            (i === layer ? 'current' : '') +
            '"><button aria-pressed="' +
            (i === layer) +
            '"><span style="color:' +
            colors[i] +
            '">' +
            icon('layers-2') +
            '</span>' +
            name +
            '</button><button title="' +
            (locked.has(i) ? '解锁' : '锁定') +
            name +
            '">' +
            icon(locked.has(i) ? 'lock-keyhole' : 'lock-keyhole-open') +
            '</button><button title="' +
            (hidden.has(i) ? '显示' : '隐藏') +
            name +
            '">' +
            icon(hidden.has(i) ? 'eye-off' : 'eye') +
            '</button></div>',
        )
        .join('') +
      '</section><div class="panelTitle">图元 <small>' +
      shown.length +
      '</small></div><section id="objects"></section>'
    ;[...$('layers').children].forEach((row, i) => {
      row.children[0].onclick = () => {
        cancel()
        layer = i
        selected = -1
        hidden.delete(i)
        refresh()
      }
      for (const [index, set] of [
        [1, locked],
        [2, hidden],
      ]) {
        row.children[index].onclick = () => {
          cancel()
          if (set.has(i)) set.delete(i)
          else set.add(i)
          if (hidden.has(doc[selected]?.layer)) selected = -1
          refresh()
        }
      }
    })
    const objects = $('objects')
    objects.innerHTML =
      shown.map((e, i) => rowHtml(e, i, focus)).join('') ||
      (preview ? '' : '<p class="sk-note">选择绘图工具，在画布上指定两点。</p>')
    objects.onclick = (e) => {
      const b = e.target.closest('button')
      if (b) choose(+b.dataset.id)
    }
    objects.scrollTop = scroll
    const item = doc[selected]
    $('duplicate').disabled = $('remove').disabled = !canEdit()
    let fields = ''
    if (item) {
      const labels = {
        line: ['起点 X', '起点 Y', '终点 X', '终点 Y'],
        rect: ['左下 X', '左下 Y', '宽度', '高度'],
        circle: ['圆心 X', '圆心 Y', '半径'],
      }[item.kind]
      fields =
        '<section><h3>' +
        icon(symbols[item.kind]) +
        names[item.kind] +
        ' ' +
        String(selected + 1).padStart(2, '0') +
        '</h3><label class="field">所属图层<select id="entityLayer" ' +
        (!canEdit() ? 'disabled' : '') +
        '>' +
        layers.map((l, i) => '<option ' + (blocked(i) ? 'disabled' : '') + '>' + l + '</option>').join('') +
        '</select></label>' +
        labels
          .map((label, i) => {
            const k = 'xyab'[i]
            return (
              '<label class="field">' +
              label +
              '<span class="value"><input id="e-' +
              k +
              '" type="number" step="0.1" value="' +
              item[k] +
              '" aria-label="' +
              label +
              '" ' +
              (!canEdit() ? 'disabled' : '') +
              '><small>mm</small></span></label>'
            )
          })
          .join('') +
        '<p id="measure" class="sk-note">' +
        (canEdit() ? measure(item) + ' mm' : '当前图层已锁定') +
        '</p></section>'
    } else
      fields =
        '<section><h3>' +
        icon('mouse-pointer-2') +
        '未选择图元</h3><p class="sk-note">选中轮廓后，在这里输入精确的位置和尺寸。</p></section>'
    $('sketchProps').innerHTML =
      fields +
      '<section><h3>' +
      icon('magnet') +
      '捕捉设置</h3><label class="field">网格间距<select id="step">' +
      [0.5, 1, 2, 5, 10].map((n) => '<option value="' + n + '">' + n + ' mm</option>').join('') +
      '</select></label>' +
      '<label class="switch">网格捕捉<input id="snapGrid" type="checkbox" role="switch"></label><label class="switch">端点与中心<input id="snapPoints" type="checkbox" role="switch"></label></section>' +
      '<section><h3>' +
      icon('keyboard') +
      '快捷键</h3><p class="sk-note"><kbd>V</kbd> 选择　<kbd>L</kbd> 直线　<kbd>R</kbd> 矩形<br><kbd>C</kbd> 圆　<kbd>F</kbd> 适应　<kbd>Esc</kbd> 取消<br>按住 Alt 临时关闭捕捉</p></section>'
    if (item) {
      $('entityLayer').selectedIndex = item.layer
      $('entityLayer').onchange = (e) => replace({ ...doc[selected], layer: e.target.selectedIndex })
      const inputs = [...$('sketchProps').querySelectorAll('[type=number]')]
      inputs.forEach((input, index) => {
        const key = input.id.slice(2)
        input.onkeydown = (e) => {
          if (e.key === 'Enter') input.blur()
          if (e.key === 'Tab') {
            const next = inputs[index + (e.shiftKey ? -1 : 1)]
            if (next) {
              e.preventDefault()
              input.blur()
              $(next.id)?.focus()
            }
          }
        }
        input.onchange = () => {
          if (input.valueAsNumber !== doc[selected][key])
            replace({ ...doc[selected], [key]: input.valueAsNumber })
        }
      })
    }
    $('step').value = step
    $('step').onchange = (e) => {
      step = +e.target.value
      paint()
    }
    $('snapGrid').checked = snap
    $('snapPoints').checked = points
    $('snapGrid').onchange = (e) => {
      snap = e.target.checked
      active('snap', snap || points)
    }
    $('snapPoints').onchange = (e) => {
      points = e.target.checked
      active('snap', snap || points)
    }
    icons()
  }
  function refresh(numericOnly = false) {
    if (!visible()) return
    $('undo').disabled = !undo.length
    $('redo').disabled = !redo.length
    active('snap', snap || points)
    active('grid', grid)
    solid.syncDownloads(revision)
    refreshChat()
    if (numericOnly && $('measure')) {
      const current = doc[selected]
      for (const input of $('sketchProps').querySelectorAll('[type=number]'))
        input.value = current[input.id.slice(2)]
      $('measure').textContent = measure(current) + ' mm'
    } else panel()
    paint()
  }
  function setTool(value) {
    cancel()
    tool = value
    surface.dataset.tool = tool
    for (const button of $('tools').querySelectorAll('button')) {
      button.classList.toggle('active', button.dataset.tool === value)
      button.setAttribute('aria-pressed', button.dataset.tool === value)
    }
    active('pan', tool === 'pan')
    $('hint').textContent =
      assisting() && tool === 'select' ? '点选图元后在左侧描述修改 · 右键平移' : tools[tool]
    paint()
  }
  function paint() {
    if (!renderId && visible())
      renderId = requestAnimationFrame(() => {
        renderId = 0
        if (visible()) render()
      })
  }
  function fit() {
    const b = bounds((preview?.frame ?? doc).filter((e) => !hidden.has(e.layer)))
    center = Number.isFinite(b.l) ? [(b.r + b.l) / 2, (b.t + b.b) / 2] : [0, 0]
    baseScale = Math.max(
      0.0001,
      Math.min(
        (surface.clientWidth * 0.78) / Math.max(30, b.r - b.l),
        (surface.clientHeight * 0.66) / Math.max(24, b.t - b.b),
        25,
      ),
    )
    scale = baseScale
    paint()
  }
  function zoom(f, x = 0, y = 0) {
    const next = f ? Math.min(200, Math.max(0.0001, scale * f)) : baseScale
    center = [center[0] + x * (1 / scale - 1 / next), center[1] - y * (1 / scale - 1 / next)]
    scale = next
    paint()
  }
  function geometry(e) {
    const { kind, x, y, a, b } = e
    if (kind === 'circle') return 'circle cx="' + x + '" cy="' + y + '" r="' + a + '"'
    if (kind === 'rect') return 'rect x="' + x + '" y="' + y + '" width="' + a + '" height="' + b + '"'
    return 'line x1="' + x + '" y1="' + y + '" x2="' + a + '" y2="' + b + '"'
  }
  function render() {
    const w = surface.clientWidth,
      h = surface.clientHeight,
      ox = w / 2 - center[0] * scale,
      oy = h / 2 + center[1] * scale
    let spacing = step * scale
    while (spacing < 7) spacing *= 5
    let svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + w + '" height="' + h + '">'
    if (grid) {
      svg +=
        '<defs><pattern id="minor" width="' +
        spacing +
        '" height="' +
        spacing +
        '" patternUnits="userSpaceOnUse"><circle cx="0" cy="0" r="1.3" fill="#8196ac"/></pattern><pattern id="major" width="' +
        spacing * 5 +
        '" height="' +
        spacing * 5 +
        '" patternUnits="userSpaceOnUse" x="' +
        ox +
        '" y="' +
        oy +
        '"><rect width="100%" height="100%" fill="url(#minor)"/><path d="M0 10000V0H10000" stroke="#d9e2eb" stroke-width="1.3" fill="none"/></pattern></defs><rect width="100%" height="100%" fill="url(#major)"/>'
    }
    svg +=
      '<path stroke="#91adbf" stroke-width=".9" stroke-dasharray="6 5" d="M0 ' +
      oy +
      'H' +
      w +
      'M' +
      ox +
      ' 0V' +
      h +
      '"/><g transform="translate(' +
      ox +
      ',' +
      oy +
      ') scale(' +
      scale +
      ',-' +
      scale +
      ')">'
    let overlay = '',
      numbers = ''
    const mark = (x, y, color, r = 3.3) =>
      '<circle cx="' +
      x +
      '" cy="' +
      y +
      '" r="' +
      r / scale +
      '" stroke="' +
      color +
      '" stroke-width="' +
      1.7 / scale +
      '" fill="white"/>'
    function shape(e, i, ghost = false) {
      if (hidden.has(e.layer)) return
      const sel = preview ? i === preview.focus : (i === selected && tool === 'select') || ghost
      const color = sel
        ? preview
          ? preview.action === 'replace'
            ? '#bd620d'
            : '#5251d6'
          : '#0677e8'
        : colors[e.layer]
      const g = geometry(e)
      svg +=
        '<' +
        g +
        ' vector-effect="non-scaling-stroke" stroke="' +
        color +
        '" stroke-width="' +
        (sel ? 2.3 : 1.8) +
        '" fill="' +
        (sel ? '#1987fa12' : e.layer === 0 ? '#4d71920b' : 'none') +
        '" ' +
        (e.layer === 2 || ghost ? 'stroke-dasharray="7 4"' : '') +
        '/>'
      if (!preview && i >= 0)
        svg +=
          '<' +
          g +
          ' data-idx="' +
          i +
          '" vector-effect="non-scaling-stroke" pointer-events="stroke" stroke="transparent" stroke-width="13" fill="none"/>'
      if (sel) {
        const handles = anchors(e)
        if (!preview)
          handles.forEach(([x, y], k) => {
            const center = e.kind === 'circle' ? k === 0 : k === handles.length - 1
            const cursor = center ? 'move' : 'crosshair'
            overlay += mark(x, y, color)
            if (!ghost && canEdit() && !assisting())
              overlay +=
                '<circle data-idx="' +
                i +
                '" data-grip="' +
                (center ? 'move' : k) +
                '" cx="' +
                x +
                '" cy="' +
                y +
                '" r="' +
                6 / scale +
                '" fill="transparent" pointer-events="all" cursor="' +
                cursor +
                '"/>'
          })
        const b = bounds([e])
        const px = ox + ((b.r + b.l) / 2) * scale,
          py = oy - b.t * scale - 16
        numbers =
          '<text x="' +
          px +
          '" y="' +
          py +
          '" font-size="13" font-weight="600" fill="' +
          color +
          '" text-anchor="middle" stroke="#f9fbfd" stroke-width="5" paint-order="stroke">' +
          measure(e) +
          ' mm</text>'
      }
    }
    if (preview) {
      preview.doc.forEach((e, i) => shape(e, i))
      if (preview.old || preview.dropping)
        overlay +=
          '<' +
          geometry(preview.old || preview.dropping) +
          ' data-old="true" vector-effect="non-scaling-stroke" stroke="#da5353" stroke-width="1.8" stroke-dasharray="6 5" fill="none"/>'
      if (preview.next)
        overlay +=
          '<' +
          geometry(preview.next) +
          ' data-next="true" vector-effect="non-scaling-stroke" stroke="#3478d6" stroke-width="1.6" stroke-dasharray="5 5" fill="none"/>'
    } else doc.forEach((e, i) => shape(drag?.index === i && drag.preview ? drag.preview : e, i))
    if (start) {
      overlay += mark(...start, '#5551de')
      if (hover) shape(make(tool, layer, start, hover), -1, true)
    }
    if (hover && tool !== 'select' && tool !== 'pan') overlay += mark(...hover, '#ef8729', 4)
    svg += '<g pointer-events="none">' + overlay + '</g></g>' + numbers + '</svg>'
    surface.innerHTML = svg
    $('percent').textContent = +((scale / baseScale) * 100).toFixed(1) + '%'
  }
  function point(e, raw = false) {
    const r = surface.getBoundingClientRect()
    let x = center[0] + (e.clientX - r.left - r.width / 2) / scale,
      y = center[1] - (e.clientY - r.top - r.height / 2) / scale
    if (!raw && !e.altKey) {
      let nearest = 9,
        match
      if (points) {
        for (const item of doc) {
          if (hidden.has(item.layer) || doc[drag?.index] === item) continue
          for (const p of anchors(item)) {
            const dist = Math.hypot(p[0] - x, p[1] - y) * scale
            if (dist < nearest) {
              nearest = dist
              match = p
            }
          }
        }
      }
      if (match) [x, y] = match
      else if (snap) {
        x = Math.round(x / step) * step
        y = Math.round(y / step) * step
      }
    }
    if (start && tool === 'line' && e.shiftKey) {
      if (Math.abs(start[0] - x) > Math.abs(start[1] - y)) y = start[1]
      else x = start[0]
    }
    return [round(x), round(y)]
  }
  function cancel() {
    drag = start = hover = null
    paint()
  }
  function finish(p) {
    const e = make(tool, layer, start, p)
    if (
      (tool === 'rect' && (!e.a || !e.b)) ||
      (tool === 'line' && e.x === e.a && e.y === e.b) ||
      (tool === 'circle' && !e.a)
    )
      return
    start = null
    edit({ op: 'add', entity: e }, doc.length)
  }
  surface.oncontextmenu = (e) => e.preventDefault()
  surface.onpointerdown = (e) => {
    if (!e.isPrimary || drag) return
    $('left').classList.remove('open')
    $('right').classList.remove('open')
    surface.focus()
    surface.setPointerCapture(e.pointerId)
    const x = e.clientX,
      y = e.clientY
    if (preview || tool === 'pan' || e.button !== 0) {
      drag = { x, y, pan: true, origin: center }
      return
    }
    if (tool === 'select') {
      selected = e.target.dataset.idx === undefined ? -1 : +e.target.dataset.idx
      if (canEdit() && !assisting()) drag = { x, y, index: selected, grip: e.target.dataset.grip }
      refresh()
      return
    }
    if (blocked(layer)) {
      notify('请先显示并解锁当前图层')
      return
    }
    if (!start) {
      start = point(e)
      hover = start
      drag = { x, y, draw: true }
      paint()
    } else finish(point(e))
  }
  function move(e) {
    if (!e.isPrimary) return
    const p = point(e, tool === 'select' || tool === 'pan')
    $('coords').textContent = 'X ' + p[0] + '   Y ' + p[1]
    if (drag) {
      const dx = e.clientX - drag.x,
        dy = e.clientY - drag.y
      if (drag.pan) {
        center = [drag.origin[0] - dx / scale, drag.origin[1] + dy / scale]
        paint()
        return
      }
      if (Math.hypot(dx, dy) > 3) drag.moved = true
      if (!drag.draw && drag.moved) {
        if (drag.grip !== undefined && drag.grip !== 'move') {
          drag.preview = resize(doc[drag.index], +drag.grip, point(e))
          paint()
          return
        }
        const delta = (x) => (snap && !e.altKey ? Math.round(x / scale / step) * step : x / scale)
        drag.preview = shift(doc[drag.index], delta(dx), delta(-dy))
        paint()
        return
      }
    }
    if (!['select', 'pan'].includes(tool)) {
      hover = p
      paint()
    }
  }
  surface.onpointermove = move
  surface.onpointerup = (e) => {
    if (!drag || !e.isPrimary) return
    move(e)
    const previous = drag
    drag = null
    if (previous.draw && previous.moved) finish(point(e))
    if (previous.preview && JSON.stringify(previous.preview) !== JSON.stringify(doc[selected]))
      replace(previous.preview)
    paint()
  }
  surface.onpointercancel = cancel
  surface.onwheel = (e) => {
    e.preventDefault()
    if (drag) return
    const r = surface.getBoundingClientRect()
    zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2)
  }
  surface.onpointerleave = () => {
    if (!drag) {
      hover = null
      paint()
    }
  }
  function enter() {
    if (visible() && preview) return
    if (!visible()) document.body.classList.add('editing')
    $('scene').hidden = true
    $('sheet').hidden = true
    $('projectName').textContent = '独立草图'
    if (!preview) for (const id of ['load', 'save', 'export', 'reset', 'attrBtn']) $(id).disabled = false
    $('saved').textContent = saved
    active('sketchTab', true)
    active('assembly', false)
    active('draft', false)
    $('export').title = '导出当前可见图层为 DXF'
    $('hint').textContent = tools[tool]
    $('left').classList.remove('open')
    $('right').classList.remove('open')
    setTool(preview ? 'pan' : 'select')
    if (preview) {
      agent.show()
      active('grid', grid)
      lockUI(true)
    } else refresh()
    if (first) fit()
    first = false
  }
  function leave() {
    agent.leave()
    $('left').classList.remove('open')
    $('right').classList.remove('open')
    lockUI(false)
    cancel()
    document.body.classList.remove('editing')
    $('export').removeAttribute('title')
    active('sketchTab', false)
  }
  function load(list) {
    if (preview) return
    cancel()
    hidden.clear()
    locked.clear()
    layer = 0
    setTool('select')
    change(list)
    fit()
  }
  function key(e) {
    const k = e.key.toLowerCase()
    if (preview) {
      if (k === 'f') return false
      if (k === 'escape') agent.pause()
      if ((e.ctrlKey || e.metaKey) && ['z', 's', 'y', 'd'].includes(k)) e.preventDefault()
      return true
    }
    if (assisting() && ['l', 'r', 'c', 's', 'delete', 'backspace', 'd'].includes(k)) {
      if (k === 's' && (e.ctrlKey || e.metaKey)) return false
      e.preventDefault()
      return true
    }
    if (e.ctrlKey || e.metaKey) {
      if (k !== 'd') return false
      if (drag) {
        e.preventDefault()
        return true
      }
      e.preventDefault()
      duplicate()
      return true
    }
    if (drag && k !== 'escape') return true
    if (!assisting() && k.startsWith('arrow') && canEdit() && tool === 'select') {
      const d = (e.shiftKey ? 10 : 1) * (snap ? step : 0.1)
      replace(
        shift(
          doc[selected],
          k === 'arrowleft' ? -d : k === 'arrowright' ? d : 0,
          k === 'arrowup' ? d : k === 'arrowdown' ? -d : 0,
        ),
      )
    } else if (k === 'delete' || k === 'backspace') remove()
    else if (k === 'escape') setTool('select')
    else if (k === 's') $('snap').click()
    else if (['v', 'l', 'r', 'c', 'h'].includes(k))
      setTool({ v: 'select', l: 'line', r: 'rect', c: 'circle', h: 'pan' }[k])
    else return false
    e.preventDefault()
    return true
  }
  $('tools')
    .querySelectorAll('button')
    .forEach((b) => (b.onclick = () => setTool(b.dataset.tool)))
  $('sketchTab').onclick = () => {
    enter()
    agent.show()
  }
  $('blank').onclick = () => load([])
  $('remove').onclick = remove
  $('duplicate').onclick = duplicate
  $('snap').onclick = () => {
    snap = points = !(snap || points)
    refresh()
  }
  new ResizeObserver(() => {
    if (visible()) {
      if (scale === baseScale) fit()
      else paint()
    }
  }).observe(surface)
  function exportFile() {
    try {
      readDoc({ format, entities: doc.filter((e) => !hidden.has(e.layer)) }, engine)
      const ptr = engine.sketch_finish()
      const bytes = new Uint8Array(engine.memory.buffer, Math.abs(ptr), engine.length())
      if (ptr < 0) throw Error(new TextDecoder().decode(bytes))
      save(bytes, '二维草图.dxf')
      notify('已导出可见图层 · DXF')
    } catch (e) {
      notify(e.message)
    }
  }
  function lockUI(on) {
    for (const id of [
      'save',
      'export',
      'snap',
      'reset',
      'blank',
      'solidOpen',
      'duplicate',
      'remove',
      'undo',
      'redo',
      'attrBtn',
    ])
      $(id).disabled = on
    $('sketchTree').inert = on
    $('tools').inert = on
    $('load').disabled = !!preview
    document.body.classList.toggle('previewing', on)
    if (on) {
      $('hint').textContent = '预览副本 · 拖动画布平移 · 滚轮缩放 · Esc 暂停'
      $('saved').textContent = '未应用'
    }
  }
  // Keep the editable tree and its handlers intact while previewing a separate list.
  function previewRows(view) {
    const items = $('objects')
    items.innerHTML = view.doc.map((e, i) => rowHtml(e, i, view.focus)).join('')
    items.previousElementSibling.querySelector('small').textContent = view.doc.length
    if (view.doc.length) icons()
  }
  const refreshChat = createSketchChat({
    extrude: solid.preview,
    context: () => {
      const review = preview && agent.reviewing()
      return {
        revision,
        format,
        entities: review ? preview.doc : doc,
        selection: review ? -1 : selected,
        blocked: protect(),
        ...(review || { measured: solid.measured(revision) }),
      }
    },
    revise: (options) => agent.revise(options),
    active: () =>
      visible() && (!preview || agent.reviewing()) && document.body.classList.contains('assistant'),
  })
  const agent = createAgent({
    solid,
    refreshChat,
    enter,
    modeChanged() {
      if (!preview && visible()) setTool('select')
    },
    visible,
    active,
    notify,
    save,
    inspect: () => ({ revision, format, entities: doc, blocked: protect() }),
    validate: (plan) => commands(engine, doc, protect(), plan),
    update(view, initial) {
      if (initial) {
        const items = $('objects')
        beforeView = { center, scale, baseScale, tool, items, scroll: items.scrollTop }
        items.replaceWith(items.cloneNode(false))
        setTool('pan')
      }
      preview = view
      if (initial) lockUI(true)
      if (initial || view.rebuild) previewRows(view)
      else patchTree(view)
      if (initial || (scale === baseScale && (view.refit || view.rebuild || view.action === 'clear'))) fit()
      paint()
    },
    end(apply) {
      const result = preview.doc
      preview = null
      lockUI(false)
      if (!apply) ({ center, scale, baseScale } = beforeView)
      setTool(apply ? 'select' : beforeView.tool)
      $('saved').textContent = saved
      if (apply) {
        change(result, result.length === doc.length ? selected : -1)
        fit()
      } else {
        $('objects').replaceWith(beforeView.items)
        beforeView.items.scrollTop = beforeView.scroll
        beforeView.items.previousElementSibling.querySelector('small').textContent = doc.length
        $('undo').disabled = !undo.length
        $('redo').disabled = !redo.length
        $('duplicate').disabled = $('remove').disabled = !canEdit()
        paint()
      }
      beforeView = null
    },
  })
  return {
    snapshotForSolid: () => ({ sketch: { format, entities: doc }, revision, busy: !!preview }),
    busy: () => !!preview,
    closePanel: agent.close,
    visible,
    leave,
    pan: () => setTool('pan'),
    fit,
    zoom,
    toggleGrid: () => {
      grid = !grid
      active('grid', grid)
      paint()
    },
    key,
    undo: () => history(undo, redo),
    redo: () => history(redo, undo),
    reset: () => load(sample.entities),
    open: (raw) => {
      const list = readDoc(raw, engine)
      enter()
      load(list)
      agent.show()
    },
    saveFile: () => save(content(), '二维草图.drawing'),
    exportFile,
  }
}
