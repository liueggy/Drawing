import test from 'node:test'
import assert from 'node:assert/strict'
import init from 'replicad-opencascadejs'
import DxfParser from 'dxf-parser'
import fixture from '../examples/bearing.json' with { type: 'json' }
import { buildModel, projections } from '../ui/model-core.mjs'
import { cadSheet, sampleFrame } from '../ui/cad-sheet.mjs'

const oc = await init({ print: () => {} })
const unit = {
  format: 'drawing.model/1',
  title: 'Test',
  parts: [
    { id: 'A', name: 'A', color: '#abcdef', features: [{ op: 'add', shape: 'box', size: [10, 8, 5] }] },
  ],
  instances: [{ part: 'A' }],
}
test('STEP preserves named part definitions, occurrences and checked volumes', async () => {
  const tools = []
  const r = buildModel(oc, fixture, (tool) => tools.push(tool))
  assert.deepEqual(r.size, [110, 82, 71])
  assert.equal(r.bom[3].count, 4)
  assert.equal(r.bom[0].volume, 134560.918)
  assert.deepEqual(r.checks, { collisions: [], unchecked: 0 })
  const step = await r.step.text()
  assert.equal(step.match(/NEXT_ASSEMBLY_USAGE_OCCURRENCE/g).length, 7)
  assert.equal(step.match(/PRODUCT\('Bolt'/g).length, 1)
  assert.equal(tools.filter((t) => t === 'mesh').length, 4)
  const paths = projections(r.solid)
  const frame = sampleFrame().replace('{{TITLE}}', 'REV-A {{TITLE}}')
  const result = cadSheet(paths, r.bounds, 'Fixture', 7, frame)
  const dxf = new DxfParser().parseSync(await result.dxf.text())
  assert.equal(dxf.header.$INSUNITS, 4)
  assert(
    dxf.entities.some((e) => e.type === 'ARC' && e.layer === 'VISIBLE' && Math.abs(e.radius - 16.5) < 0.001),
  )
  assert(dxf.entities.some((e) => e.layer === 'HIDDEN'))
  assert(dxf.entities.some((e) => e.layer === 'ISO'))
  assert(!dxf.entities.some((e) => e.layer === 'DRAWING_VIEW'))
  assert(dxf.entities.some((e) => e.text === 'REV-A Fixture'))
  assert.match(await result.sheet.text(), /7 PCS/)
  assert.throws(() => cadSheet(paths, r.bounds, 'Fixture', 7, 'broken'), /DXF/)
  assert.throws(
    () => cadSheet(paths, r.bounds, 'Fixture', 7, frame.replaceAll('DRAWING_VIEW', 'NOT_A_VIEW')),
    /DRAWING_VIEW/,
  )
})
test('rigid rotation and exact positive overlap vs touching solids', () => {
  const r = buildModel(oc, {
    ...unit,
    instances: [
      { part: 'A' },
      { part: 'A', at: [8, 0, 0], angle: 90, axis: 'Z' },
      { part: 'A', at: [17, 0, 0] },
    ],
  })
  assert.equal(r.checks.unchecked, 0)
  assert.equal(r.checks.collisions.length, 1)
  assert(Math.abs(r.checks.collisions[0].volume - 40) < 1e-5)
  assert.deepEqual(r.size, [27, 10, 5])
})
test('invalid instructions, disconnected solids and execution budgets', () => {
  for (const feature of [
    { op: 'cut', shape: 'script' },
    { op: 'add', shape: 'cylinder', radius: 2, height: 10, at: [50, 0, 0] },
    { op: 'cut', shape: 'cylinder', radius: 2, height: 10, pattern: { count: 200, radius: 3 } },
    { op: 'cut', shape: 'cylinder', radius: 2, height: 10, unsafe: true },
  ]) {
    const m = structuredClone(unit)
    m.parts[0].features.push(feature)
    assert.throws(() => buildModel(oc, m))
  }
  assert.throws(() => buildModel(oc, { ...unit, instances: [{ part: 'No' }] }))
})
