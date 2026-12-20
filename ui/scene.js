import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

function material(color, extra = {}) {
  return new T.MeshStandardMaterial({ color, roughness: 0.48, metalness: 0.12, ...extra })
}
function mesh(group, geo, mat, x = 0, y = 0, z = 0) {
  const obj = new T.Mesh(geo, mat)
  obj.position.set(x, y, z)
  group.add(obj)
  return obj
}
function dispose(root) {
  root.traverse((o) => {
    o.geometry?.dispose()
    o.material?.map?.dispose()
    o.material?.dispose()
  })
  root.clear()
}
function label(group, text, x, y, z, w, h, color, angle = 0) {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const c = canvas.getContext('2d')
  c.fillStyle = color
  c.font = 'bold 74px sans-serif'
  c.textAlign = 'center'
  c.textBaseline = 'middle'
  c.fillText(text, 256, 64, 500)
  const tex = new T.CanvasTexture(canvas)
  tex.colorSpace = T.SRGBColorSpace
  const m = new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false })
  mesh(group, new T.PlaneGeometry(w, h), m, x, y, z).rotation.z = angle
}
function shade(group, w, h, z, opacity) {
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const ctx = c.getContext('2d')
  ctx.filter = 'blur(13px)'
  ctx.fillStyle = '#1d344d'
  ctx.fillRect(32, 32, 192, 192)
  const m = new T.MeshBasicMaterial({
    map: new T.CanvasTexture(c),
    transparent: true,
    opacity,
    depthWrite: false,
  })
  mesh(group, new T.PlaneGeometry(w * 1.35, h * 1.35), m, 1, 0, z)
}
function sleeve(group, x, y, z, r, R, h, color) {
  const shape = new T.Shape()
  shape.absarc(0, 0, R, 0, Math.PI * 2, false)
  const path = new T.Path()
  path.absarc(0, 0, r, 0, Math.PI * 2, true)
  shape.holes.push(path)
  mesh(
    group,
    new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 20 }),
    material(color),
    x,
    y,
    z,
  )
  mesh(group, new T.RingGeometry(r + 0.03, r + 0.24, 40), material(0x895625), x, y, z + h + 0.015)
}
// Components on the preview PCB are decorative. Batch by colour to keep draw calls low.
function components(g, p = null) {
  const pots = new Map(),
    silk = 0xdde7ff,
    black = 0x1f2630,
    silver = 0xb7c4cc,
    gold = 0xf3b450
  function box(x, y, z, w, h, t, color, angle = 0, rounded = false) {
    const shape = rounded
      ? new RoundedBoxGeometry(w, h, t, 2, 0.36)
      : new T.BoxGeometry(w, h, t).toNonIndexed()
    shape.rotateZ(angle)
    shape.translate(x, y, z + t / 2)
    if (!pots.has(color)) pots.set(color, [])
    pots.get(color).push(shape)
  }
  function chip(x, y, size, pins) {
    box(x, y, 0.25, size, size, 1.75, black, 0, true)
    for (let i = 0; i < pins; i++) {
      const v = ((i - (pins - 1) / 2) * size) / (pins + 1)
      for (const side of [-1, 1]) {
        box(x + v, y + side * (size / 2 + 0.6), 0, 0.43, 2, 0.48, silver)
        box(x + side * (size / 2 + 0.6), y + v, 0, 2, 0.43, 0.48, silver)
      }
    }
    box(x - size * 0.34, y + size * 0.34, 2.02, 0.8, 0.8, 0.04, silver)
  }
  function passive(x, y, n) {
    for (let i = 0; i < n; i++) {
      box(x + i * 2.35, y, 0, 1.45, 3, 0.6, silver)
      box(x + i * 2.35, y, 0, 1.42, 1.85, 0.85, i % 3 ? 0xb89064 : black)
    }
  }
  if (!p) {
    for (let i = 0; i < 11; i++) {
      const x = -21 + i * 2.1
      box(x, -10.5, 0.03, 0.18, 11, 0.04, 0x6494dc)
      box(x - 2, -17.9, 0.03, 0.17, 5.6, 0.04, 0x6494dc, -0.785)
    }
    for (const sign of [-1, 1])
      for (let i = 0; i < 8; i++) box(0, sign * (13 + i * 0.77), 0.03, 55, 0.16, 0.04, 0x475cbd)
    chip(-9, 0, 14, 12)
    chip(-27, 3, 7, 6)
    chip(8, -10, 6, 5)
    label(g, 'MCU', -9, 0, 2.1, 7, 2.4, '#bbc4c8')
    passive(-18, 13, 8)
    passive(-31, -7, 4)
    passive(2, 4, 3)
    passive(-15, -14, 6)
    passive(15, -14, 5)
    const y = 5,
      x = 21
    box(x, y, 0, 22, 23, 1.4, 0x15274e)
    for (let i = 0; i < 12; i++) {
      for (const side of [-1, 1]) box(x + side * 10.8, y - 8 + i * 1.55, 0, 2, 0.8, 1.48, gold)
    }
    box(x, y - 0.8, 1.4, 17.5, 16, 2.3, silver, 0, true)
    label(g, 'RF   2.4G', x, y, 3.78, 12, 3.8, '#43515d')
    for (let i = 0; i < 5; i++) box(-27 + i * 2.15, 16, 0, 0.9, 5, 1, gold)
    for (let i = 0; i < 4; i++) box(-25.95 + i * 2.15, 16 + (i % 2 ? 2 : -2), 0, 2.1, 0.9, 1, gold)
    for (let i = 0; i < 8; i++) {
      const x = 6 + i * 2.5
      box(x, 19, 0.01, 1.25, 1.25, 0.09, gold)
      box(x, 19, 0.105, 0.68, 0.68, 0.05, black)
    }
    for (const x of [-25, -20]) {
      mesh(g, new T.CylinderGeometry(2.2, 2.2, 4.6, 24), material(black), x, -13, 2.3).rotation.x =
        Math.PI / 2
      mesh(g, new T.CircleGeometry(2.04, 28), material(silver), x, -13, 4.63)
    }
    label(g, 'U1', -19, 7, 0.08, 3, 2.1, '#e7edff')
    label(g, 'R8', -30, -11, 0.08, 3, 2.1, '#e7edff')
  } else {
    const front = -p.depth / 2
    box(0, front + 3, 0, 10, 8, 3.6, silver, 0, true)
    box(0, front - 1.02, 0.44, 8.7, 0.17, 2.65, black, 0, true)
    box(0, front - 1.15, 1.5, 6.2, 0.25, 0.58, silver)
    for (let i = 0; i < 6; i++) box(-3.2 + i * 1.28, front + 7.5, 0, 0.64, 2, 0.42, gold)
    label(g, 'DRAWING   /   A1', -19, front + 6, 0.2, 18, 4, '#ced9ff')
    for (let i = 0; i < 7; i++) box(16 + i * 2.2, front + 6, 0, 1.35, 1.35, 0.21, gold)
    // Thin tracks and via pads sit just above the solder mask.
    for (const side of [1, -1])
      for (let j = 0; j < 6; j++) {
        const x = side * (p.width / 2 - 4 - j * 0.82)
        const end = Math.min(19, p.depth / 2 - p.inset - 5)
        box(x, 0, 0.015, 0.21, 2 * end, 0.028, 0x4d68bb)
        for (const dir of [-1, 1]) {
          box((x + side * 24) / 2, dir * end, 0.015, Math.abs(x) - 24, 0.21, 0.028, 0x4d68bb)
        }
      }
    mesh(g, new T.PlaneGeometry(12, 8), new T.MeshBasicMaterial({ color: 0x132551 }), 0, front + 4, 0.02)
  }
  for (const [color, shapes] of pots) {
    mesh(g, mergeGeometries(shapes), material(color))
    shapes.forEach((x) => x.dispose())
  }
}
export function scene(host, onSelect, onZoom) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.6))
  host.append(renderer.domElement)
  const world = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 1, 1500)
  camera.up.set(0, 0, 1)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.minZoom = 0.35
  controls.maxZoom = 6
  const hemi = new T.HemisphereLight(0xffffff, 0xc9daef, 1.46)
  hemi.position.set(0, 0, 1)
  world.add(hemi)
  for (const [x, y, z, p] of [
    [-60, -40, 100, 1.52],
    [35, 60, 52, 1.0],
  ]) {
    const light = new T.DirectionalLight(0xfff9ee, p)
    light.position.set(x, y, z)
    world.add(light)
  }
  const grid = new T.GridHelper(600, 60, 0xa6accc, 0xb8c2df)
  grid.rotation.x = Math.PI / 2
  grid.position.z = -2
  grid.material.transparent = true
  grid.material.opacity = 0.31
  world.add(grid)
  const model = new T.Group()
  world.add(model)
  const shadow = new T.Group()
  world.add(shadow)
  let layers = [],
    params,
    parts = [],
    dist = 18,
    active = 0,
    hidden = [],
    frame = 0,
    fitSpan = 145
  const annotations = [...document.querySelectorAll('#partLabels button')]
  annotations.forEach((b, i) => (b.onclick = () => onSelect(i)))
  function annotate() {
    const w = host.clientWidth,
      h = host.clientHeight
    const labels = annotations.map((button, i) => {
      const point = new T.Vector3(params.width / 2 - 5, -params.depth / 2 + 6, parts[i].thickness)
        .applyMatrix4(layers[i].matrixWorld)
        .project(camera)
      return { button, i, x: ((point.x + 1) * w) / 2, y: ((1 - point.y) * h) / 2 }
    })
    const startX = w - 126
    const show = dist > 0 && w > 690 && h > 420 && camera.zoom <= 1.22
    labels.forEach(({ button, i, x, y }) => {
      button.hidden =
        !show ||
        hidden[i] ||
        x > startX - 12 ||
        x < w * 0.5 ||
        y < 32 ||
        y > h - 65 ||
        labels.some((l) => l.i < i && !hidden[l.i] && Math.abs(y - l.y) < 36)
      if (button.hidden) return
      button.style.top = y + 'px'
      button.style.left = startX + 'px'
      button.style.setProperty('--reach', startX - x + 'px')
      button.classList.toggle('picked', active === i)
      button.lastChild.textContent = parts[i].thickness + ' mm'
    })
  }
  function draw() {
    if (frame || host.hidden) return
    frame = requestAnimationFrame(() => {
      frame = 0
      if (!host.hidden) {
        renderer.render(world, camera)
        if (params) annotate()
        onZoom(camera.zoom)
      }
    })
  }
  controls.addEventListener('change', draw)
  function resize() {
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    const scale = Math.min(w / (params ? params.width * 1.42 + params.depth * 0.42 : 165), h / fitSpan)
    camera.left = -w / (2 * scale)
    camera.right = -camera.left
    camera.top = h / (2 * scale)
    camera.bottom = -camera.top
    camera.updateProjectionMatrix()
    renderer.setSize(w, h)
    draw()
  }
  new ResizeObserver(resize).observe(host)
  function fit() {
    camera.zoom = 1
    camera.position.set(-106, -220, 144)
    controls.target.set(0, 0, 0)
    controls.update()
    resize()
  }
  function update() {
    layers.forEach((l, i) => {
      l.visible = !hidden[i]
      l.children[0].material.color.setHex([0xd2d9e8, 0x293e91, 0x9eacc8][i])
      l.children[1].material.color.setHex(active === i ? 0x5760dc : 0x56658f)
      l.children[1].material.opacity = active === i ? 0.82 : 0.29
    })
    draw()
  }
  function spread(d) {
    dist = d
    const { gap, base, cover } = params
    const z = [base + 2 * (gap + d) + 1.6, base + gap + d, 0]
    const half = (z[0] + cover) / 2
    layers.forEach((g, i) => (g.position.z = z[i] - half))
    grid.position.z = -half - 1
    shadow.position.z = -half - 0.8
    fitSpan = Math.max(105, (params.depth * 0.62 + params.width * 0.28 + half * 1.7) * 1.23)
    resize()
  }
  // These preview parts never change size or position. Detach them before
  // disposing old board geometry and keep their textures/buffers alive.
  const fixedComponents = new T.Group()
  components(fixedComponents)
  function build(p, data, selected, off) {
    params = p
    parts = data
    active = selected
    hidden = off
    fixedComponents.removeFromParent()
    dispose(model)
    dispose(shadow)
    shade(shadow, p.width, p.depth, 0, 0.28)
    layers = parts.map(({ rings, thickness: t }, id) => {
      const group = new T.Group()
      model.add(group)
      const paths = rings.map((r) => r.map(([x, y]) => new T.Vector2(x, y)))
      const shape = new T.Shape(paths[0])
      shape.holes = paths.slice(1).map((r) => new T.Path(r))
      const geom = new T.ExtrudeGeometry(shape, { depth: t, bevelEnabled: false })
      mesh(group, geom, material(0xffffff, { roughness: id === 1 ? 0.74 : 0.58 }))
      group.add(
        new T.LineSegments(new T.EdgesGeometry(geom, 35), new T.LineBasicMaterial({ transparent: true })),
      )
      const top = new T.Group()
      group.add(top)
      top.position.z = t
      for (const x of [-1, 1])
        for (const y of [-1, 1]) {
          const cx = x * (p.width / 2 - p.inset),
            cy = y * (p.depth / 2 - p.inset)
          if (id === 2) sleeve(top, cx, cy, 0, p.hole / 2, 3.6, p.gap, 0xe6ad59)
          if (id === 1) sleeve(top, cx, cy, 0, p.hole / 2, 3.7, 0.15, 0xe9b853)
        }
      if (id === 1) {
        top.add(fixedComponents)
        components(top, p)
      }
      if (id === 0) {
        const glow = new T.PointLight(0xffffff, 620, 150, 2)
        glow.position.set(-p.width * 0.25, p.depth * 0.12, 52)
        top.add(glow)
        const x = -p.width * 0.3,
          y = -p.depth * 0.19
        mesh(top, new T.CircleGeometry(1.45, 32), new T.MeshBasicMaterial({ color: 0x5455ed }), x, y, -0.12)
        label(top, 'D R A W I N G', -p.width * 0.205, p.depth * 0.14, 0.035, 24, 5, '#516678')
      }
      return group
    })
    spread(dist)
    update()
  }
  renderer.domElement.addEventListener('webglcontextrestored', draw)
  const caster = new T.Raycaster()
  let down
  renderer.domElement.addEventListener('pointerdown', (e) => (down = [e.clientX, e.clientY]))
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 4 || e.button !== 0) return
    const r = renderer.domElement.getBoundingClientRect()
    caster.setFromCamera(
      { x: (2 * (e.clientX - r.left)) / r.width - 1, y: 1 - (2 * (e.clientY - r.top)) / r.height },
      camera,
    )
    const hit = caster.intersectObjects(
      layers.filter((x) => x.visible),
      true,
    )[0]
    if (hit) {
      let o = hit.object
      while (o.parent !== model) o = o.parent
      onSelect(layers.indexOf(o))
    }
  })
  fit()
  return {
    build,
    fit,
    spread,
    resize,
    update: (i, off) => {
      active = i
      hidden = off
      update()
    },
    pan: (v) => (controls.mouseButtons.LEFT = v ? T.MOUSE.PAN : T.MOUSE.ROTATE),
    grid: (v) => {
      grid.visible = v
      draw()
    },
    zoom: (f) => {
      camera.zoom = f ? Math.min(6, Math.max(0.35, camera.zoom * f)) : 1
      camera.updateProjectionMatrix()
      draw()
    },
  }
}
