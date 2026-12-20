import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { STLLoader } from 'three/addons/loaders/STLLoader.js'

// Display exactly the mesh exported by OCCT. Keep no render loop while idle.
export function viewSolid(host, buffer) {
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
    const span = Math.min(w, h * 1.45) * 0.43
    camera.left = -(camera.right = w / (2 * span))
    camera.bottom = -(camera.top = h / (2 * span))
    camera.updateProjectionMatrix()
    renderer.setSize(w, h)
    draw()
  }
  const reset = () => {
    camera.position.set(2, -4, 4.6)
    camera.zoom = 1
    controls.target.set(0, 0, 0)
    controls.update()
    fit()
  }
  reset()
  const observer = new ResizeObserver(fit)
  observer.observe(host)
  controls.addEventListener('change', draw)
  return {
    reset,
    dispose() {
      observer.disconnect()
      controls.dispose()
      for (const o of [edges, plate]) {
        o.geometry.dispose()
        o.material.dispose()
      }
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    },
  }
}
