import { Zip, ZipPassThrough } from 'fflate'
import { holeCSV } from './holes.mjs'
import { motionCSV } from './motion-plan.mjs'

// Store chunks without recompressing large CAD files or making a single giant buffer.
export async function pack(result, buildPart) {
  const { model, step, stl, sheet, dxf, template, holes, bom, size, checks, assessment, sweep, scale } =
    result
  if (!dxf || !sheet || !step || !stl || assessment.some((a) => !a.ok))
    throw Error('请先完成出图和尺寸验收。')
  const entries = {
    'model.json': JSON.stringify(model, null, 2),
    'assembly.step': step,
    'assembly.stl': stl,
    'drawing.dxf': dxf,
    'drawing.svg': sheet,
    'inspection.json': JSON.stringify(
      {
        units: 'mm',
        size,
        scale,
        assessment,
        relations: result.relations,
        dimensions: result.dimensions,
        machiningNote: result.note || undefined,
        checks,
        bom: bom.map(({ mesh, ...row }) => row),
        motion: sweep
          ? {
              first: sweep.first,
              worst: sweep.worst,
              unchecked: sweep.unchecked,
              samples: sweep.frames.length,
            }
          : null,
        motionStatus: sweep ? 'sampled' : model.motion ? 'not_checked' : 'not_defined',
        note: '运动仅按离散位置检查。静态和运动均需复核未检查项、配合与公差。',
      },
      null,
      2,
    ),
  }
  if (holes.length) entries['top-openings.csv'] = holeCSV(holes)
  if (sweep) entries['motion.csv'] = motionCSV(sweep)
  if (template) entries['template.dxf'] = template
  const chunks = []
  const zip = new Zip((error, bytes) => {
    if (error) throw error
    chunks.push(bytes)
  })
  async function append(name, file) {
    const entry = new ZipPassThrough(name)
    zip.add(entry)
    const reader = (typeof file === 'string' ? new Blob([file]) : file).stream().getReader()
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      entry.push(value)
    }
    entry.push(new Uint8Array(), true)
  }
  for (const [name, file] of Object.entries(entries)) await append(name, file)
  const rows = ['id,name,quantity,unit_volume_mm3']
  for (const item of bom) {
    const escape = (v) =>
      '"' +
      String(v)
        .replace(/^[=+@-]/, "'$&")
        .replaceAll('"', '""') +
      '"'
    rows.push([item.id, escape(item.name), item.count, item.volume].join(','))
  }
  await append('BOM.csv', '\ufeff' + rows.join('\r\n') + '\r\n')
  if (buildPart && model.instances.length > 1) {
    for (const [i, part] of model.parts.entries()) {
      const out = await buildPart(part, i)
      if (!out.sheet || !out.dxf || !out.step) throw Error(part.name + ' 单件出图失败，请检查图框和精度。')
      const dir = 'parts/' + String(i + 1).padStart(2, '0') + '-' + part.id + '/'
      await append(dir + 'part.dxf', out.dxf)
      await append(dir + 'part.svg', out.sheet)
      await append(dir + 'part.step', out.step)
      if (out.holes.length) await append(dir + 'openings.csv', holeCSV(out.holes))
      await append(
        dir + 'inspection.json',
        JSON.stringify(
          {
            quantity: bom[i].count,
            size: out.size,
            scale: out.scale,
            dimensions: out.dimensions,
            holes: out.holes,
          },
          null,
          2,
        ),
      )
    }
  }
  zip.end()
  return new Blob(chunks, { type: 'application/zip' })
}
