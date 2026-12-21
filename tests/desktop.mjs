import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createLog } from '../desktop/log.cjs'
import { settings } from '../desktop/agent.cjs'
import { generatePart, parsePart, presets, machiningNote } from '../ui/catalog.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import init from 'replicad-opencascadejs'
import { buildModel, projections } from '../ui/model-core.mjs'
import { cadSheet } from '../ui/cad-sheet.mjs'
test('bounded logs allow only known codes and numeric timings', () => {
  const dir = mkdtempSync(join(tmpdir(), 'drawing-log-'))
  try {
    const log = createLog(dir)
    log.record('private', 'failed', 10)
    log.record('model', 'failed', 'private', 'private')
    log.record('model', 'failed', 'private', 'private')
    assert.equal(log.read().trim().split('\n').length, 1)
    assert(!log.read().includes('private'))
    for (let i = 0; i < 1600; i++) log.record(i % 2 ? 'model' : 'sheet', 'ok', i, 'dxf')
    assert(log.read().length <= 65536 && log.read().length > 32768)
    assert.equal(JSON.parse(log.read().trim().split('\n').at(-1)).ms, 1599)
    log.clear()
    assert.equal(log.read(), '')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
test('external model is opt-in and rejects insecure remote endpoints', () => {
  const svc = { url: 'http://127.0.0.1:11434/v1/chat/completions', key: '', model: 'local' }
  assert.deepEqual(settings(svc), svc)
  for (const url of ['http://example.org/', 'file:///tmp', 'https://user:pass@example.org'])
    assert.throws(() => settings({ ...svc, url }))
})
test('holes, counterbores and stock limits before generation', () => {
  const p = presets.plate
  assert.throws(() => generatePart('plate', { ...p, corner: 20, pitchX: 112, pitchY: 72 }))
  assert.throws(() => generatePart('plate', { ...p, seat: 10, sink: 8 }))
  assert.throws(() => generatePart('flange', { ...presets.flange, count: 24, hole: 11 }))
  const plate = parsePart('安装板 120×80×8，孔距 96×56，孔径 6.5，圆角 5')
  assert.deepEqual(plate, generatePart('plate', p))
  assert.match(machiningNote(plate), /4x DIA 6.5 THRU/)
  plate.parts[0].features[1].height = 3
  assert.equal(machiningNote(plate), '')
})
test('machining notes are derived from a checked recipe and included on the exported DXF', async () => {
  const model = parsePart('圆法兰 外径100 内径38 厚12 分度圆76 均布6孔 孔径8 沉孔12深4')
  const oc = await init({ print: () => {} })
  const r = buildModel(oc, model)
  assert.equal(r.holes.length, 7)
  const expected = Math.PI * ((50 ** 2 - 19 ** 2) * 12 - 6 * (4 ** 2 * 12 + (6 ** 2 - 4 ** 2) * 4))
  assert(Math.abs(r.bom[0].volume - expected) < 0.001)
  const sheet = cadSheet(projections(r.solid), r.bounds, model.title, 1, null, undefined, r.holes, model)
  assert.match(await sheet.dxf.text(), /C-BORE DIA 12 x 4 DEEP/)
  assert.match(await sheet.sheet.text(), /PCD 76/)
})
