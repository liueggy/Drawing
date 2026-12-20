// One short-lived Node process per job. No local server or running CAD required.
import { readFile, stat, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import init from 'replicad-opencascadejs'
import { generate, inputs } from '../ui/solid-core.mjs'

async function main() {
  const [file, out, thickness = '3', radius = '0', ...rest] = process.argv.slice(2)
  if (!file || !out || rest.length)
    throw Error('node scripts/solid.mjs INPUT.drawing NEW_DIR [THICKNESS_MM] [RADIUS_MM]')
  if ((await stat(file)).size > 524288) throw Error('草图文件过大')
  const params = inputs(JSON.parse(await readFile(file, 'utf8')), Number(thickness), Number(radius))
  const oc = await init({ print: () => {} })
  const { step, stl, svg, metrics } = generate(oc, params)
  await mkdir(out)
  for (const [ext, blob] of Object.entries({ step, stl, ...(svg && { svg }) }))
    await writeFile(join(out, 'part.' + ext), new Uint8Array(await blob.arrayBuffer()), { flag: 'wx' })
  console.log(JSON.stringify(metrics))
}
main().catch((e) => {
  console.error(e.message || 'Open CASCADE 建模失败')
  process.exitCode = 1
})
