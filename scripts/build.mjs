import { gzipSync } from 'node:zlib'
import { fileURLToPath } from 'node:url'
import { compile } from 'sass'
import { build, transform } from 'esbuild'
import { readFileSync as read, writeFileSync as write, mkdirSync } from 'node:fs'
const text = (p) => read(p, 'utf8')
const controls = compile('ui/controls.scss', {
  loadPaths: ['node_modules/@picocss/pico/scss'],
  style: 'compressed',
  quietDeps: true,
}).css
const css = (
  await transform(
    '@layer pico{' +
      controls +
      '}' +
      text('ui/style.css') +
      text('ui/sketch.css') +
      text('ui/workspace.css') +
      text('ui/model.css'),
    {
      loader: 'css',
      minify: true,
      target: 'es2022',
    },
  )
).code
for (const lite of [false, true]) {
  const js = (
    await build({
      entryPoints: ['ui/app.js'],
      loader: { '.drawing': 'json' },
      bundle: true,
      define: { LITE: String(lite) },
      minify: true,
      format: 'iife',
      target: 'es2022',
      write: false,
      legalComments: 'inline',
    })
  ).outputFiles[0].text
  const wasm = read('target/wasm32-unknown-unknown/release/drawing.wasm').toString('base64')
  const html = text('ui/index.html')
    .replaceAll('ICON_DATA', 'data:image/png;base64,' + read('assets/app.png').toString('base64'))
    .replace('/*STYLE*/', () => css)
    .replace('/*SCRIPT*/', () => js.replace('WASM_BASE64', wasm).replaceAll('</script', '<\\/script'))
  mkdirSync('dist', { recursive: true })
  write(
    lite ? 'dist/Drawing-2D.html' : 'dist/Drawing.html',
    html.replace(
      '</body>',
      () => '<!--\n' + text('THIRD_PARTY.txt').replaceAll('--', '- -') + '\n--></body>',
    ),
  )
}

// Ship the optional engine as a separate, replaceable file. A classic script can
// pass the worker source to a local file:// page without a server or a CDN.
const worker = await build({
  entryPoints: ['ui/solid-worker.js'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  external: ['node:module'],
  write: false,
  legalComments: 'inline',
})
const compressed = gzipSync(read(fileURLToPath(import.meta.resolve('replicad-opencascadejs/wasm'))), {
  level: 9,
})
const source = worker.outputFiles[0].text
write('dist/worker.js',source)
write('dist/kernel.wasm.gz',compressed)
write(
  'dist/Drawing-OCCT.js',
  `/* Replicad + Open CASCADE. See OCCT-NOTICES.txt. */
document.currentScript.kernel=new Blob([${JSON.stringify(source)}],{type:"text/javascript"});
document.currentScript.packed=${JSON.stringify(compressed.toString('base64'))};
`,
)
const pkgs = ['replicad', 'replicad-opencascadejs', 'flatbush', 'opentype.js']
write(
  'dist/OCCT-NOTICES.txt',
  text('OCCT.md') +
    '\n' +
    text('licenses/FreeType.txt') +
    '\n' +
    text('licenses/RapidJSON.txt') +
    '\n' +
    pkgs.map((n) => '\n' + n + '\n' + text('node_modules/' + n + '/LICENSE')).join('\n'),
)
