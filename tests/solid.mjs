import test from 'node:test'
import assert from 'node:assert/strict'
import init from 'replicad-opencascadejs'
import { inputs, generate } from '../ui/solid-core.mjs'
import { readFile } from 'node:fs/promises'

const oc = await init({ print: () => {} })
const base = { kind: 'rect', x: -50, y: -30, a: 100, b: 60, layer: 0 }
const hole = { kind: 'circle', x: 0, y: 0, a: 5, b: 0, layer: 1 }
const run = (entities, depth = 3, radius = 0) =>
  generate(oc, inputs({ format: 'drawing.sketch/1', entities }, depth, radius))
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} != ${b}`)

test('box and circular profile, using exact volumes from OCCT', () => {
  near(run([base]).metrics.volume, 18000)
  near(run([{ ...hole, layer: 0 }]).metrics.volume, 75 * Math.PI)
  near(run([base, hole], 5, 4).metrics.volume, (6000 - (4 - Math.PI) * 16 - 25 * Math.PI) * 5)
})
test('guides ignored, redundant cuts and partial slots', async () => {
  const panel = JSON.parse(await readFile('examples/panel.drawing', 'utf8'))
  const { metrics, step, stl } = run(panel.entities, 5, 6)
  const area = 120 * 70 - (4 - Math.PI) * 36 - 45 * 30 - Math.PI * (4 * 2.4 ** 2 + 100) - 4 * 4 * 3
  near(metrics.volume, 5 * area)
  assert.equal(metrics.redundant, 1)
  assert.match(await step.text(), /MANIFOLD_SOLID_BREP/)
  const data = await stl.arrayBuffer()
  assert.equal(data.byteLength, 84 + new DataView(data).getUint32(80, true) * 50)
  near(run([base, { ...hole, x: -50 }]).metrics.volume, 18000 - 37.5 * Math.PI)
})
test('protect against unsupported geometry and disconnected parts', () => {
  assert.throws(() => run([]), /轮廓/)
  assert.throws(() => run([base, base]), /轮廓/)
  assert.throws(() => run([base], NaN), /厚度/)
  assert.throws(() => run([base], 3, 30), /圆角/)
  assert.throws(() => run([{ ...base, kind: 'line' }]), /开放/)
  assert.throws(() => run([base, { ...hole, x: 200 }]), /之外/)
  assert.throws(() => run([base, { ...hole, a: 100 }]), /整个实体/)
  assert.throws(() => run([base, { ...base, x: 0, y: -40, a: 2, b: 80, layer: 1 }]), /分离/)
  assert.throws(() => run([base, ...Array(129).fill(hole)]), /128/)
})

import { panelPlan } from '../ui/panel-plan.mjs'

test('custom panel geometry and rejection before preview', () => {
  const { plan, expectedSize } = panelPlan('绘制120×80mm安装板，孔径4mm，边距8mm，开窗54×28mm', {
    thickness: 5,
    radius: 6,
  })
  assert.deepEqual(expectedSize, [120, 80, 5])
  assert.equal(plan.steps[0].command.op, 'clear')
  assert.equal(plan.steps.length, 7)
  assert.equal(panelPlan('80x40安装板').plan.steps.length, 6)
  for (const field of ['孔径4，边距2', '边距20', '开窗68×38', '孔径3，孔径4', '开窗12', '其他'])
    assert.throws(() => panelPlan('80x40安装板，' + field))
  assert.throws(() => panelPlan('80x40安装板，边距3', { thickness: 5, radius: 10 }))
})

test('OCCT sheet uses actual top edges, orthogonal views and physical units', async () => {
  const { plan } = panelPlan('120×80安装板，孔径4，边距8，开窗54×28')
  const sketch = plan.steps.slice(1).map((s) => s.command.entity)
  const { svg, metrics } = run(sketch, 5, 6)
  assert.equal(svg.type, 'image/svg+xml')
  near(metrics.volume, 5 * (120 * 80 - 54 * 28 - 4 * Math.PI * 4 - (4 - Math.PI) * 36))
  const sheet = await svg.text()
  for (const id of ['XY', 'XZ', 'YZ', 'centres', 'axonometric']) assert.ok(sheet.includes('id="' + id + '"'))
  assert.match(sheet, /width="[0-9.]+mm"/)
  assert.match(sheet, /120 × 80 × 5 mm/)
  assert.match(sheet, /4 × Ø4.*孔距 104 × 64/)
  assert.doesNotMatch(sheet, /NaN|Infinity/)
  const partial = await run([base, { ...hole, x: -50 }]).svg.text()
  assert.doesNotMatch(partial, /孔距/)
  const disk = await run([{ ...hole, layer: 0, x: 45, y: -21 }]).svg.text()
  assert.match(disk, /10 × 10 × 3 mm/)
})
