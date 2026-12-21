import test from 'node:test'
import assert from 'node:assert/strict'
import init from 'replicad-opencascadejs'
import { buildModel, projections } from '../ui/model-core.mjs'
import { sampleFrame, cadSheet } from '../ui/cad-sheet.mjs'
import { applyAction, protectRules } from '../ui/cad-actions.mjs'
import { assess, rules } from '../ui/rules.mjs'
import { motionCSV } from '../ui/motion-plan.mjs'
import { fromRaster } from '../ui/image-model.mjs'
import fixture from '../examples/vise.json' with { type: 'json' }
import nozzle from '../examples/nozzle.json' with { type: 'json' }
const oc = await init({ print: () => {} })
const box = {
  format: 'drawing.model/1',
  title: 'Slide',
  parts: [
    { id: 'Slide', name: '滑块', color: '#666fac', features: [{ op: 'add', shape: 'box', size: [2, 2, 2] }] },
  ],
  instances: [{ part: 'Slide', at: [-4, 0, 0] }, { part: 'Slide' }],
  motion: { samples: 9, tracks: [{ index: 0, travel: [8, 0, 0], pivot: [0, 0, 0], axis: 'X', angle: 0 }] },
}
test('moving parts pass through a stop between two clear endpoints', () => {
  const { sweep } = buildModel(oc, box, () => {}, { motionOnly: true })
  assert.deepEqual(
    sweep.frames.map((i) => i.collisions.length),
    [0, 0, 0, 1, 1, 1, 0, 0, 0],
  )
  assert.equal(sweep.first.sample, 3)
  assert.equal(sweep.worst.sample, 4)
  assert(Math.abs(sweep.worst.volume - 8) < 1e-6)
  assert(!sweep.unchecked)
  assert.match(motionCSV(sweep), /4,0.5,1,2,overlap/)
  for (const bad of [
    { samples: 99, tracks: [] },
    { samples: 3, tracks: [...box.motion.tracks, ...box.motion.tracks] },
  ])
    assert.throws(() => applyAction(box, { type: 'motion', motion: bad }))
})
test('slot, sphere, synchronized movement and unchanged geometry reuse', () => {
  const cold = buildModel(oc, fixture, () => {}, { cache: [] })
  const tools = []
  const warm = buildModel(oc, fixture, (t) => tools.push(t), { cache: cold.cache, sweep: true })
  assert.deepEqual(warm.size, [218, 92, 54])
  assert.equal(tools.filter((t) => t === 'reuse').length, 4)
  assert.deepEqual(warm.checks, { collisions: [], unchecked: 0 })
  assert.equal(warm.sweep.worst, null)
  assert.equal(warm.sweep.unchecked, 0)
  assert.deepEqual(
    warm.bom.map((x) => x.volume),
    cold.bom.map((x) => x.volume),
  )
  const edit = applyAction(fixture, { type: 'edit', part: 'Guide', feature: 0, values: { radius: 4.9 } })
  const updated = buildModel(oc, edit, () => {}, { cache: cold.cache })
  assert(updated.bom[1].volume < cold.bom[1].volume)
  assert.equal(updated.bom[1].count, 2)
  assert.throws(() =>
    applyAction(fixture, { type: 'edit', part: 'Guide', feature: 0, values: { op: 'cut' } }),
  )
})
test('loft and top circular opening extraction, projections and drawing limits', async () => {
  const r = buildModel(oc, nozzle)
  assert.equal(r.holes.length, 5)
  assert.deepEqual(r.holes[2], { x: 56, y: 40, z: 58, diameter: 28 })
  assert.deepEqual(r.holes[0], { x: 10, y: 10, z: 8, diameter: 8 })
  const p = projections(r.solid)
  const a = cadSheet(p, r.bounds, 'Test', 1, sampleFrame(), { hidden: false, iso: false }, r.holes)
  const svg = await a.sheet.text()
  assert(!svg.includes('class="HIDDEN"') && !svg.includes('class="ISO"'))
  assert(svg.includes('H1') && svg.includes('OPENINGS'))
  assert.throws(() => cadSheet(p, r.bounds, 'test', 1, null, { scale: 10 }), /比例/)
})
test('reference images give editable scaled profiles or a revolved solid', () => {
  const width = 160,
    height = 100,
    data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 20; y < 80; y++)
    for (let x = 20; x < 140; x++)
      if (Math.hypot(x - 80, y - 50) > 10) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3)
  const read = (mode) => fromRaster({ data, width, height }, { mode, width: 120, depth: 6, threshold: 128 })
  const model = read('holes'),
    result = buildModel(oc, model)
  assert.equal(result.holes.length, 1)
  assert.equal(result.size[0], 120)
  assert.equal(read('outline').parts[0].features.length, 1)
  assert(buildModel(oc, read('turn')).bom[0].volume > 0)
  assert.throws(() =>
    fromRaster(
      { width, height, data: new Uint8Array(data.length) },
      { mode: 'outline', width: 50, depth: 2, threshold: 64 },
    ),
  )
})
test('agent cannot weaken human acceptance limits', () => {
  const spec = rules({ target: [100, null, 12], tolerance: 0.01 })
  const kept = protectRules({ ...box, spec: { target: [null, null, null] } }, { spec })
  assert.deepEqual(kept.spec, spec)
  assert.deepEqual(
    assess([100.01, 400, 11.95], spec).map((v) => v.ok),
    [true, false],
  )
  assert.throws(() => rules({ tolerance: -1 }))
})
