// Measure only the translation solve. Bounds are precomputed for this benchmark.
import { solveMates } from '../ui/mates.mjs'
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
for (const count of [6, 48]) {
  const instances = Array.from({ length: count }, () => ({}))
  const bounds = instances.map(() => [
    [-5, -4, 0],
    [5, 4, 10],
  ])
  const mates = instances
    .slice(1)
    .flatMap((_, base) =>
      [...'XYZ'].map((axis) => ({
        base,
        target: base + 1,
        axis,
        from: axis === 'Z' ? 'max' : 'center',
        to: axis === 'Z' ? 'min' : 'center',
        gap: 0,
      })),
    )
    .reverse()
  const times = []
  for (let i = 0; i < 550; i++) {
    bounds[0][1][2] = 10 + (i % 4)
    const start = performance.now()
    const { placed } = solveMates(instances, mates, bounds)
    const elapsed = performance.now() - start
    assert.deepEqual(placed.at(-1).at, [0, 0, 10 * (count - 1) + (i % 4)])
    if (i >= 50) times.push(elapsed)
  }
  times.sort((a, b) => a - b)
  console.log({
    count,
    relations: mates.length,
    median_ms: times[249].toFixed(3),
    p95_ms: times[474].toFixed(3),
  })
}
