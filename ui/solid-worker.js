import { assess } from './rules.mjs'
import { buildModel, projections } from './model-core.mjs'
import { cadSheet } from './cad-sheet.mjs'
import init from 'replicad-opencascadejs'
import { generate, inputs } from './solid-core.mjs'

// Pipe the compressed bytes into the browser's native compiler. Avoid retaining
// an uncompressed Wasm buffer alongside OCCT's heap and the compiled module.
function kernel(packed) {
  const stream = new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))
  const response = new Response(stream, { headers: { 'Content-Type': 'application/wasm' } })
  return new Promise((resolve, reject) => {
    init({
      print: () => {},
      instantiateWasm(imports, receive) {
        WebAssembly.instantiateStreaming(response, imports)
          .then(({ instance }) => receive(instance))
          .catch(reject)
        return {}
      },
    }).then(resolve, reject)
  })
}
self.onmessage = async ({ data }) => {
  try {
    if (!data.reflow && !data.packed) {
      const payload = await fetch('./kernel.wasm.gz')
      if (!payload.ok) throw Error('内核资源读取失败')
      data.packed = await payload.arrayBuffer()
    }
    if (data.model) {
      const report = (tool, detail, part) => self.postMessage({ progress: { tool, detail, part } })
      if (data.reflow) {
        report('dxf', 'DXF · mm')
        const { paths, bounds } = data.reflow
        self.postMessage({
          ...cadSheet(
            paths,
            bounds,
            data.model.title,
            data.model.instances.length,
            data.template,
            data.model.spec,
            data.reflow.holes,
            data.model,
          ),
          assessment: assess(data.reflow.size, data.model.spec),
        })

        return
      }
      report('kernel', 'Open CASCADE')
      const oc = await kernel(data.packed)
      const { solid, bounds, ...out } = buildModel(oc, data.model, report, {
        cache: data.cache || [],
        motionOnly: data.motionOnly,
      })
      if (data.motionOnly) {
        self.postMessage(out)
        return
      }
      try {
        const paths = projections(solid, report)
        if (paths.reduce((n, p) => n + p[0].length + p[1].length, 0) < 1500000)
          out.reflow = { paths, bounds, holes: out.holes, size: out.size }
        report('dxf', 'DXF · mm')
        Object.assign(
          out,
          cadSheet(
            paths,
            bounds,
            data.model.title,
            data.model.instances.length,
            data.template,
            data.model.spec,
            out.holes,
            data.model,
          ),
        )
      } catch (e) {
        if (data.template || data.model.spec?.scale) throw e
        out.warning = e.message || '无法生成三视图'
      }
      self.postMessage(out)
      return
    }
    const params = inputs(data.sketch, data.thickness, data.radius, data)
    const oc = await kernel(data.packed)
    self.postMessage(generate(oc, params))
  } catch (e) {
    self.postMessage({ error: e.message || 'Open CASCADE 建模失败，请检查尺寸和轮廓' })
  }
}
