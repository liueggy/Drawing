import { build } from 'esbuild'
import { mkdirSync, copyFileSync, writeFileSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
const req = createRequire(import.meta.url)
const dest = 'dist/native/'
mkdirSync(dest, { recursive: true })
await build({
  entryPoints: ['native/worker.mjs'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node22',
  outfile: dest + 'worker.cjs',
  external: ['./replicad_single.cjs'],
  legalComments: 'inline',
})
copyFileSync(req.resolve('replicad-opencascadejs'), dest + 'replicad_single.cjs')
copyFileSync(req.resolve('replicad-opencascadejs/wasm'), dest + 'replicad_single.wasm')
const prompt = readFileSync('scripts/desktop_agent.py', 'utf8').split('SYSTEM = """')[1]?.split('"""')[0]
if (!prompt) throw Error('Agent system prompt missing')

writeFileSync(dest + 'prompt.txt', prompt)
copyFileSync(new URL(import.meta.resolve('replicad-opencascadejs')), dest + 'replicad_single.js')
writeFileSync(dest + 'package.json', JSON.stringify({ type: 'module' }))
const license = (path) => readFileSync(path, 'utf8')
const modules = ['replicad', 'replicad-opencascadejs', 'flatbush', 'opentype.js']
writeFileSync(
  dest + 'OCCT-NOTICES.txt',
  [
    license('OCCT.md'),
    license('licenses/FreeType.txt'),
    license('licenses/RapidJSON.txt'),
    ...modules.map((n) => n + '\n' + license('node_modules/' + n + '/LICENSE')),
  ].join('\n'),
)
