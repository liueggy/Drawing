// Additional installed-app regression for local image generation, templates,
// cancellation and preserving a previously accepted document.
import { _electron as electron } from 'playwright-core'
import { mkdtemp, mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const [exe, dir, ...flags] = process.argv.slice(2)
const profile = await mkdtemp(join(tmpdir(), 'drawing-documents-'))
await mkdir(dir, { recursive: true })
const app = await electron.launch({
  executablePath: resolve(exe),
  args: [...flags, '--user-data-dir=' + profile],
})
try {
  const page = await app.firstWindow()
  const wait = async () => {
    await page.waitForFunction(
      () => window.DrawingCAD && !DrawingCAD.inspect().busy && DrawingCAD.inspect().model,
      null,
      { timeout: 60000 },
    )
    return page.evaluate(() => DrawingCAD.inspect())
  }
  assert.deepEqual((await wait()).size, [120, 80, 8])
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 300
    canvas.height = 180
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = 'white'
    ctx.fillRect(0, 0, 300, 180)
    ctx.fillStyle = 'black'
    ctx.fillRect(30, 30, 240, 120)
    ctx.fillStyle = 'white'
    for (const x of [70, 230]) {
      ctx.beginPath()
      ctx.arc(x, 90, 16, 0, Math.PI * 2)
      ctx.fill()
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve))
    const files = new DataTransfer()
    files.items.add(new File([blob], 'reference-test.png', { type: 'image/png' }))
    const element = document.querySelector('#photoFile')
    element.files = files.files
    element.dispatchEvent(new Event('change'))
  })
  await page.waitForSelector('#photoBox')
  await page.click('#sendModel')
  const result = await wait()
  assert.equal(result.openings.length, 2)
  assert.equal(result.size[0], 100)
  await page.click('#acceptModel')
  await page.setInputFiles('#templateFile', 'examples/A4.dxf')
  await page.waitForSelector('#cadPaper img')
  assert.equal((await wait()).error, null)
  await page.waitForTimeout(450)
  await page.screenshot({ path: join(dir, 'image-drawing.png') })
  await page.click('#rejectModel')
  await page.setInputFiles('#templateFile', {
    name: 'invalid.dxf',
    mimeType: 'application/dxf',
    buffer: Buffer.from('invalid'),
  })
  await page.waitForFunction(() => DrawingCAD.inspect().error)
  assert.deepEqual((await wait()).model, result.model)
  await page.click('#sampleVise')
  await page.click('#cancelModel')
  const state = await wait()
  assert.match(state.error, /停止/)
  assert.deepEqual(state.model, result.model)
  const log = await page.evaluate(() => desktop.logs())
  assert(
    log.includes('"status":"stopped"') && log.includes('"status":"failed"') && !log.includes('invalid.dxf'),
  )
  console.log('Desktop image, template, cancellation and recovery passed')
} finally {
  await app.close()
}
