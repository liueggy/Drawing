import init from 'replicad-opencascadejs'
import { buildModel, projections } from '../ui/model-core.mjs'
import { cadSheet } from '../ui/cad-sheet.mjs'
import { applyAction } from '../ui/cad-actions.mjs'
import fixture from '../examples/vise.json' with { type: 'json' }

// Compare exactly the same edited part and assembly. Exclude WASM startup.
const oc = await init({ print: () => {} })
const model = applyAction(fixture, { type: 'edit', part: 'Guide', feature: 0, values: { radius: 4.9 } })
const original = buildModel(oc, fixture, () => {}, { cache: [] })
let shape
const times = { baseline: [], reuse: [], sheet: [] }
for (let i = 0; i < 6; i++) {
  for (const type of i % 2 ? ['baseline', 'reuse'] : ['reuse', 'baseline']) {
    const start = performance.now()
    const out = buildModel(oc, model, () => {}, { cache: type === 'reuse' ? original.cache : [] })
    const elapsed = performance.now() - start
    if (i) times[type].push(elapsed)
    const signature = JSON.stringify([out.size, out.bom.map((p) => p.volume), out.checks])
    if (shape && shape !== signature) throw Error('Model regression')
    shape = signature
    if (!i && type === 'baseline') {
      const paths = projections(out.solid)
      for (let n = 0; n < 6; n++) {
        const t = performance.now()
        cadSheet(paths, out.bounds, model.title, model.instances.length, null, { hidden: false })
        if (n) times.sheet.push(performance.now() - t)
      }
    }
  }
}
for (const [name, values] of Object.entries(times))
  console.log(name, values.map(Math.round), 'median', Math.round([...values].sort((a, b) => a - b)[2]), 'ms')
