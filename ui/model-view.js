import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'
import { reduced } from './movement.js'

// One indexed collection of geometries per part definition. Instances share GPU buffers.
export function modelView(host, instances, onPick) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  const canvas = renderer.domElement
  host.append(canvas)
  const scene = new T.Scene(),
    camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 100)
  camera.up.set(0, 0, 1)
  const controls = new OrbitControls(camera, canvas)
  controls.minZoom = 0.2
  controls.maxZoom = 24
  const root = new T.Group()
  scene.add(root, new T.HemisphereLight(0xffffff, 0xb4bfdc, 1.65))
  for (const [x, y, z, power] of [
    [-3, -2, 6, 2.25],
    [3, 4, 3, 1.7],
    [2, -3, -1, 0.6],
  ]) {
    const lamp = new T.DirectionalLight(0xfff9f1, power)
    lamp.position.set(x, y, z)
    scene.add(lamp)
  }
  const objects = [],
    resources = new Map()
  let disposed = false,
    level = 0,
    frame,
    selected = null,
    pose = null
  const draw = () => renderer.render(scene, camera)
  function fit() {
    const { clientWidth: w, clientHeight: h } = host
    if (!w || !h) return
    const span = Math.min(w, h * 1.08) * 0.42
    camera.left = -(camera.right = w / (2 * span))
    camera.bottom = -(camera.top = h / (2 * span))
    camera.updateProjectionMatrix()
    renderer.setSize(w, h)
    draw()
  }
  function position(mesh, item) {
    mesh.position.set(...(item.at || [0, 0, 0]))
    mesh.rotation.set(0, 0, 0)
    if (item.angle) mesh.rotation[(item.axis || 'Z').toLowerCase()] = (item.angle * Math.PI) / 180
  }
  function move(tracks, t, hit = []) {
    cancelAnimationFrame(frame)
    if (level) {
      level = 0
      layout()
    }
    pose = tracks ? { tracks, t, hit } : null
    for (const mesh of objects) {
      const i = mesh.userData.index
      position(mesh, instances[i])
      const tr = tracks?.find((x) => x.index === i)
      if (tr) {
        const pivot = new T.Vector3(...tr.pivot)
        const rot = new T.Quaternion().setFromAxisAngle(
          new T.Vector3(...['X', 'Y', 'Z'].map((axis) => +(axis === tr.axis))),
          (t * tr.angle * Math.PI) / 180,
        )
        mesh.position
          .sub(pivot)
          .applyQuaternion(rot)
          .add(pivot)
          .addScaledVector(new T.Vector3(...tr.travel), t)
        mesh.quaternion.premultiply(rot)
      }
      mesh.material.emissive.setHex(hit.includes(i) ? 0xb91d1a : 0)
    }
    draw()
  }
  function explosionOffset(item) {
    const p = item.explodePath
    if (!p || p.length < 2) return (item.explode || [0, 0, 0]).map((x) => x * level)
    const u = level * (p.length - 1), i = Math.min(Math.floor(u), p.length - 2), f = u - i
    return p[i].map((x, j) => x + f * (p[i + 1][j] - x))
  }
  function layout() {
    if (!objects.length) return
    root.scale.setScalar(1)
    root.position.set(0, 0, 0)
    for (const mesh of objects) {
      const item = instances[mesh.userData.index]
      mesh.position
        .set(...(item.at || [0, 0, 0]))
        .add(new T.Vector3(...explosionOffset(item)))
    }
    root.position.set(0, 0, 0)
    root.scale.setScalar(1)
    root.updateMatrixWorld(true)
    const box = new T.Box3().setFromObject(root)
    const radius = Math.max(box.getBoundingSphere(new T.Sphere()).radius, 1e-6)
    root.position.copy(box.getCenter(new T.Vector3())).multiplyScalar(-1 / radius)
    root.scale.setScalar(1 / radius)
    draw()
  }
  function reset() {
    camera.position.set(3.7, -6, 5.4)
    camera.zoom = 1
    controls.target.set(0, 0, 0)
    controls.update()
    fit()
  }
  const observer = new ResizeObserver(fit)
  observer.observe(host)
  controls.addEventListener('change', draw)
  reset()
  const ray = new T.Raycaster()
  let start
  canvas.onpointerdown = (e) => {
    start = [e.clientX, e.clientY]
  }
  canvas.onpointerup = (e) => {
    if (!start || e.button !== 0 || Math.hypot(e.clientX - start[0], e.clientY - start[1]) > 4) return
    const rect = canvas.getBoundingClientRect()
    ray.setFromCamera(
      new T.Vector2(
        (2 * (e.clientX - rect.left)) / rect.width - 1,
        1 - (2 * (e.clientY - rect.top)) / rect.height,
      ),
      camera,
    )
    onPick(ray.intersectObjects(objects, false)[0]?.object.userData.index ?? null)
  }
  function highlight(value) {
    selected = value
    for (const mesh of objects) {
      const hit = mesh.userData.index === selected
      mesh.material.emissive.setHex(hit ? 0x393079 : 0)
      mesh.material.opacity = value === null || hit ? 1 : 0.23
      mesh.material.transparent = mesh.material.opacity < 1
      mesh.children[0].visible = value === null || hit
    }
    draw()
  }
  return {
    reset,
    highlight,
    move,
    async add({ id, mesh, color }) {
      if (disposed || resources.has(id)) return
      const bytes = await mesh.arrayBuffer()
      if (disposed || resources.has(id)) return
      const geom = new STLLoader().parse(bytes)
      const edges = new T.EdgesGeometry(geom, 24)
      const line = new T.LineBasicMaterial({ color: 0x182139, opacity: 0.56, transparent: true })
      resources.set(id, { geom, edges, line })
      instances.forEach((p, index) => {
        if (p.part !== id) return
        const obj = new T.Mesh(geom, new T.MeshStandardMaterial({ color, metalness: 0.26, roughness: 0.47 }))
        obj.userData.index = index
        if (p.angle) obj.rotation[(p.axis || 'Z').toLowerCase()] = (p.angle * Math.PI) / 180
        obj.add(new T.LineSegments(edges, line))
        objects.push(obj)
        root.add(obj)
      })
      layout()
      if (selected !== null) highlight(selected)
      if (pose) move(pose.tracks, pose.t, pose.hit)
    },
    explode(value) {
      cancelAnimationFrame(frame)
      const from = level,
        start = performance.now()
      const tick = (now) => {
        const amount = reduced() ? 1 : Math.min(1, Math.max(0, (now - start) / (instances.some((i) => i.explodePath) ? 4500 : 420)))
        level = from + (value - from) * (1 - (1 - amount) ** 3)
        layout()
        if (amount < 1) frame = requestAnimationFrame(tick)
      }
      frame = requestAnimationFrame(tick)
    },
    dispose() {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      controls.dispose()
      for (const mesh of objects) mesh.material.dispose()
      for (const r of resources.values()) for (const obj of Object.values(r)) obj.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
}
