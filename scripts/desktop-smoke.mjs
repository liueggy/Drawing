// Exercise the packaged Electron binary on a disposable profile. Intercept only
// OS save destinations and the connection consent dialog in this test process.
import { _electron as electron } from 'playwright-core'
import { mkdtemp, mkdir, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import assert from 'node:assert/strict'
const [exe, dir, ...flags] = process.argv.slice(2)
const output = resolve(dir)
await mkdir(output, { recursive: true })
const profile = await mkdtemp(join(tmpdir(), 'drawing-desktop-'))
async function launch() {
  const app = await electron.launch({
    executablePath: resolve(exe),
    args: [...flags, '--user-data-dir=' + profile],
    timeout: 25000,
  })
  const p = await app.firstWindow({ timeout: 25000 })
  p.setDefaultTimeout(15000)
  p.on('pageerror', (err) => console.error('UI ERROR', err.message))
  p.on('console', (m) => {
    if (m.type() === 'error') console.error(m.text().slice(0, 160))
  })
  await app.evaluate(({ dialog, session }, output) => {
    session.defaultSession.on('will-download', (_, item) =>
      item.setSavePath(output + '/' + item.getFilename()),
    )
    dialog.showSaveDialog = async () => ({ filePath: output + '/sheet.pdf', canceled: false })
    dialog.showMessageBox = async () => ({ response: 1 })
  }, output)
  return { app, p }
}
const service = createServer((req, res) => {
  let raw = ''
  req.on('data', (buf) => (raw += buf))
  req.on('end', () => {
    if (req.headers.authorization !== 'Bearer LOCAL_TEST_KEY' || !raw.includes('test-slot')) {
      res.writeHead(400)
      res.end()
      return
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                action: { type: 'edit', part: 'Post', feature: 0, values: { height: 46 } },
              }),
            },
          },
        ],
      }),
    )
  })
})
service.listen(0, '127.0.0.1')
let { app, p } = await launch()
async function done() {
  await p.waitForFunction(
    () => window.DrawingCAD && !DrawingCAD.inspect().busy && DrawingCAD.inspect().model,
    null,
    { timeout: 95000 },
  )
  const state = await p.evaluate(() => DrawingCAD.inspect())
  console.log(state.model.title, state.size, state.error)
  assert(!state.error)
  return state
}
const snap = async (name) => {
  await p.waitForTimeout(450)
  await p.screenshot({ path: join(output, name + '.png') })
}
async function file(name) {
  for (let i = 0; i < 100; i++) {
    if (
      await stat(join(output, name)).then(
        (s) => s.size > 100,
        () => false,
      )
    )
      return
    await p.waitForTimeout(100)
  }
  throw Error('Missing ' + name)
}
try {
  assert.deepEqual((await done()).size, [120, 80, 8])
  await snap('start')
  await p.click('#newPart')
  await p.selectOption('#presetKind', 'flange')
  await p.fill('#create-seat', '12')
  await p.fill('#create-sink', '4')
  await snap('params')
  await p.click('#paramSubmit')
  assert.equal((await done()).openings.length, 7)
  await p.click('#cad2d')
  await snap('sheet')
  await p.click('#cadPdf')
  await file('sheet.pdf')
  await p.click('#cadDxf')
  await file('model.dxf')
  await p.click('#sampleStand')
  await done()
  await p.click('#acceptModel')
  await p.click('#desktopSettings')
  await p.fill('#endpoint', 'http://127.0.0.1:' + service.address().port + '/v1/chat/completions')
  await p.fill('#endpointModel', 'mock')
  await p.fill('#endpointKey', 'LOCAL_TEST_KEY')
  await p.click('#connectAgent')
  await p.waitForSelector('#endpoint:disabled')
  await p.click('#closeDesktop')
  await p.evaluate(() => DrawingCAD.request('test-slot'))
  assert.deepEqual((await done()).size, [132, 92, 60])
  await snap('review')
  await p.click('#acceptModel')
  await p.click('#modelSave')
  await file('Drawing.drawingcad')
  await p.click('#cadPack')
  await done()
  await file('Drawing-CAD.zip')
  await p.click('#desktopSettings')
  await snap('diagnostics')
  await p.click('#saveLog')
  await file('Drawing-diagnostics.txt')
  const logs = await readFile(join(output, 'Drawing-diagnostics.txt'), 'utf8')
  assert(logs.includes('export') && !/test-slot|LOCAL_TEST_KEY|支架|localhost|127\.0\./.test(logs))
  await p.click('#clearLog')
  assert.equal(await p.evaluate(() => desktop.logs()), '')
  await app.close()
  ;({ app, p } = await launch())
  assert.deepEqual((await done()).size, [132, 92, 60])
  await p.setInputFiles('#cadFile', join(output, 'Drawing.drawingcad'))
  assert((await done()).pending)
  await p.click('#rejectModel')
  await p.evaluate(() => DrawingCAD.request('安装板 130×90×8，孔距 100×60，孔径 6.5，圆角 4'))
  assert.deepEqual((await done()).size, [130, 90, 8])
  console.log('Desktop passed')
} finally {
  service.close()
  await app.close().catch(() => {})
}
