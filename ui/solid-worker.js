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
    const params = inputs(data.sketch, data.thickness, data.radius, data)
    const oc = await kernel(data.packed)
    self.postMessage(generate(oc, params))
  } catch (e) {
    self.postMessage({ error: e.message || 'Open CASCADE 建模失败，请检查尺寸和轮廓' })
  }
}
