import { motionCSV } from '../ui/motion-plan.mjs'
import { holeCSV } from '../ui/holes.mjs'
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import init from 'replicad-opencascadejs'
import { buildModel, projections } from '../ui/model-core.mjs'
import { cadSheet } from '../ui/cad-sheet.mjs'
async function run() {
  const [file, out, frame, ...rest] = process.argv.slice(2)
  if (!file || !out || rest.length) throw Error('node scripts/model.mjs MODEL.json NEW_DIR [TEMPLATE.dxf]')
  if ((await stat(file)).size > 131072 || (frame && (await stat(frame)).size > 524288))
    throw Error('输入文件过大')
  const model = JSON.parse(await readFile(file, 'utf8'))
  const report = (tool, detail) => console.error(JSON.stringify({ tool, detail }))
  const { solid, bounds, size, bom, step, stl, checks, assessment, holes, sweep, placed, relations } =
    buildModel(await init({ print: () => {} }), model, report, { sweep: true })
  if (placed) model.instances = placed
  const { dxf, sheet, scale, dimensions, note } = cadSheet(
    projections(solid, report),
    bounds,
    model.title,
    model.instances.length,
    frame && (await readFile(frame, 'utf8')),
    model.spec,
    holes,
    model,
  )
  const summary = {
    size,
    scale,
    note,
    relations,
    dimensions,
    checks,
    assessment,
    holes,
    motion: sweep && { first: sweep.first, worst: sweep.worst, unchecked: sweep.unchecked },
    bom: bom.map(({ mesh, ...data }) => data),
  }
  await mkdir(out)
  for (const [ext, data] of Object.entries({
    step,
    stl,
    dxf,
    svg: sheet,
    ...(holes.length ? { 'holes.csv': new Blob([holeCSV(holes)]) } : {}),
    ...(sweep ? { 'motion.csv': new Blob([motionCSV(sweep)]) } : {}),
    'report.json': new Blob([JSON.stringify(summary, null, 2)]),
    json: new Blob([JSON.stringify(model, null, 2)]),
  }))
    await writeFile(join(out, 'model.' + ext), new Uint8Array(await data.arrayBuffer()), { flag: 'wx' })
  console.log(JSON.stringify(summary))
}
run().catch((e) => {
  console.error(e.message || 'CAD 生成失败')
  process.exitCode = 1
})
