import { build } from 'esbuild'
import { readFileSync as read, writeFileSync as write, mkdirSync } from 'node:fs'
const text = (p) => read(p, 'utf8')
for (const lite of [false, true]) {
  const js = (
    await build({
      entryPoints: ['ui/app.js'],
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
    .replace('/*STYLE*/', () => text('ui/style.css'))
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
