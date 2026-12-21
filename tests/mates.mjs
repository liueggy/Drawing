import test from 'node:test'
import assert from 'node:assert/strict'
import init from 'replicad-opencascadejs'
import DxfParser from 'dxf-parser'
import stand from '../examples/stand.json' with { type: 'json' }
import { buildModel, projections } from '../ui/model-core.mjs'
import { cadSheet, sampleFrame } from '../ui/cad-sheet.mjs'
import { solveMates, validateMates } from '../ui/mates.mjs'
import { applyAction } from '../ui/cad-actions.mjs'
const oc = await init({ print: () => {} })
const z = { base: 0, target: 1, axis: 'Z', from: 'max', to: 'min', gap: 2 }
test('world translations are grounded independently, including an out-of-order chain', () => {
  const inst = [{ at: [0, 0, -5] }, { at: [10, 0, 0] }, {}]
  const boxes = inst.map(() => [
    [-1, -1, 0],
    [1, 1, 10],
  ])
  const order = [{ ...z, base: 1, target: 2 }, z, { ...z, axis: 'X', base: 1, target: 0, gap: -4 }]
  const r = solveMates(inst, order, boxes)
  assert.deepEqual(
    r.placed.map((i) => i.at),
    [
      [8, 0, -5],
      [10, 0, 7],
      [0, 0, 19],
    ],
  )
  assert.deepEqual(
    r.relations.map((m) => m.actual),
    [2, 2, -4],
  )
  assert.throws(() => solveMates(inst, [z, { ...z, base: 1, target: 0, gap: -22 }], boxes), /闭环/)
  assert.throws(() => solveMates(inst, [z, { ...z, gap: 3 }], boxes), /冲突/)
  assert.throws(() => solveMates(inst, [{ ...z, gap: 10000 }], boxes), /超出/)
  for (const bad of [
    null,
    {},
    Array(145).fill(z),
    ...[{ target: 0 }, { target: 3 }, { axis: '+' }, { from: 'unknown' }, { foo: 0 }, { gap: NaN }].map(
      (o) => [{ ...z, ...o }],
    ),
  ])
    assert.throws(() => validateMates(bad, 3))
})
test('OCCT assembly rebuild uses solved poses, including rotated extents', () => {
  const r = buildModel(oc, stand, () => {}, { cache: [] })
  assert.deepEqual(r.size, [132, 92, 48])
  const raised = applyAction(stand, { type: 'edit', part: 'Post', feature: 0, values: { height: 46 } })
  const changed = buildModel(oc, raised, () => {}, { cache: r.cache })
  assert.deepEqual(changed.placed[5].at, [0, 0, 54])
  assert.equal(raised.instances[5].at[2], 42)
  assert.deepEqual(changed.size, [132, 92, 60])
  assert.deepEqual(changed.checks, { collisions: [], unchecked: 0 })
  const split = applyAction(raised, { type: 'part', index: 5 })
  assert(!split.mates)
  const input = { ...split, instances: [{ part: 'Deck' }, { part: 'Deck', axis: 'X', angle: 90 }] }
  const rotated = buildModel(oc, applyAction(input, { type: 'mates', mates: [z] }))
  assert.equal(rotated.placed[1].at[2], 42)
  assert.equal(rotated.size[2], 76)
})
test('anonymous CAD blocks preserve measured hole spans at multiple scales', async () => {
  const deck = buildModel(oc, applyAction(stand, { type: 'part', index: 5 }))
  const paths = projections(deck.solid)
  const sheet = (scale, pitch = true) =>
    cadSheet(paths, deck.bounds, 'deck', 1, sampleFrame(), { scale, pitch }, deck.holes)
  for (const scale of [1, 0.5]) {
    const r = sheet(scale)
    assert.deepEqual(
      r.dimensions.map((d) => d.mm),
      [108, 68, 6, 84, 48],
    )
    const drawing = new DxfParser().parseSync(await r.dxf.text())
    const dims = drawing.entities.filter((e) => e.type === 'DIMENSION')
    assert.equal(dims.length, 5)
    assert.deepEqual(
      dims.map((d) => d.angle),
      [0, 90, 90, 0, 90],
    )
    assert(dims.every((d) => d.dimensionType === 32))
    assert(dims.every((e) => e.layer === 'DIM' && drawing.blocks[e.block].entities.length === 6))
  }
  assert.equal(sheet(1, false).dimensions.length, 3)
  assert.equal(sheet(0.1).dimensions.length, 3)
})
