import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'

// Display exactly the mesh exported by OCCT. Keep no render loop while idle.
export function viewSolid(host, buffer, onOrbit) {
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'low-power' })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  const scene = new T.Scene()
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.01, 100)
  camera.up.set(0, 0, 1)
  const geometry = new STLLoader().parse(buffer)
  geometry.center()
  geometry.computeBoundingSphere()
  const material = new T.MeshStandardMaterial({ color: 0x697cd2, roughness: 0.52, metalness: 0.22 })
  const plate = new T.Mesh(geometry, material)
  plate.scale.setScalar(1 / geometry.boundingSphere.radius)
  scene.add(plate, new T.HemisphereLight(0xffffff, 0xabbad1, 1.55))
  const sun = new T.DirectionalLight(0xfff9eb, 2.35)
  sun.position.set(-3, 2, 6)
  scene.add(sun)
  // Orthographic review uses a single static shadow map. Orbiting only redraws the scene.
  renderer.shadowMap.enabled = true
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  sun.castShadow = plate.castShadow = true
  Object.assign(sun.shadow.camera, { left: -1.25, right: 1.25, top: 1.25, bottom: -1.25, near: 1, far: 12 })
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.radius = 6
  const floor = new T.Mesh(
    new T.PlaneGeometry(6, 6),
    new T.ShadowMaterial({ opacity: 0.15, color: 0x17204b }),
  )
  floor.position.z = geometry.boundingBox.min.z * plate.scale.z - 0.065
  floor.receiveShadow = true
  scene.add(floor)
  const rim = new T.DirectionalLight(0xe1e7ff, 1.25)
  rim.position.set(2, -4, 0.8)
  scene.add(rim)
  const edges = new T.LineSegments(
    new T.EdgesGeometry(geometry, 25),
    new T.LineBasicMaterial({ color: 0x233360 }),
  )
  plate.add(edges)
  host.append(renderer.domElement)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.minZoom = 0.25
  controls.maxZoom = 20
  const draw = () => renderer.render(scene, camera)
  const fit = () => {
    const w = host.clientWidth,
      h = host.clientHeight
    if (!w || !h) return
    const span = Math.min(w, h * 1.45) * 0.39
    camera.left = -(camera.right = w / (2 * span))
    camera.bottom = -(camera.top = h / (2 * span))
    camera.updateProjectionMatrix()
    renderer.setSize(w, h)
    draw()
  }
  const reset = (angle = 'iso') => {
    const axes = { iso: [2, -4, 4.6], top: [0, 0, 7], front: [0, -7, 0], right: [7, 0, 0] }
    camera.position.set(...(axes[angle] || axes.iso))
    camera.zoom = 1
    controls.target.set(0, 0, 0)
    controls.update()
    fit()
  }
  if (onOrbit) controls.addEventListener('start', onOrbit)
  reset()
  const observer = new ResizeObserver(fit)
  observer.observe(host)
  controls.addEventListener('change', draw)
  return {
    reset,
    dispose() {
      observer.disconnect()
      controls.dispose()
      sun.shadow.dispose()
      for (const o of [edges, plate, floor]) {
        o.geometry.dispose()
        o.material.dispose()
      }
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    },
  }
}
