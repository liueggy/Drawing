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
  await transform('@layer pico{' + controls + '}' + text('ui/style.css') + text('ui/sketch.css'), {
    loader: 'css',
    minify: true,
    target: 'es2022',
  })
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
