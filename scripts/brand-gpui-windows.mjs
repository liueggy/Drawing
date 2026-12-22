import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { NtExecutable, NtExecutableResource } from 'pe-library'
import { Resource, Data } from 'resedit'
import assert from 'node:assert/strict'

// GPUI's Windows platform loads icon group resource ID 1 from the process module.
// Unlike Electron, the plain Rust executable has no icon group by default.
const exe = process.argv[2]
assert(exe, 'Usage: node scripts/brand-gpui-windows.mjs <Drawing.exe>')
const app = NtExecutable.from(fs.readFileSync(exe))
const res = NtExecutableResource.from(app)
const source = Data.IconFile.from(fs.readFileSync(fileURLToPath(new URL('../assets/Drawing.ico', import.meta.url))))
const icons = source.icons.map((entry) => entry.data)
assert(icons.length > 0, 'Drawing.ico must contain icons')
const retained = res.entries.filter((entry) => entry.type !== 3 && entry.type !== 14)
Resource.IconGroupEntry.replaceIconsForResource(res.entries, 1, 1033, icons)
res.outputResource(app)
const output = Buffer.from(app.generate())
const verified = NtExecutableResource.from(NtExecutable.from(output))
const group = Resource.IconGroupEntry.fromEntries(verified.entries).find((entry) => entry.id === 1)
assert(group, 'GPUI icon group 1 missing from generated executable')
assert.equal(group.getIconItemsFromEntries(verified.entries).length, icons.length)
for (const entry of retained) {
  const actual = verified.entries.find((candidate) => candidate.type === entry.type && candidate.id === entry.id && candidate.lang === entry.lang)
  assert(actual && Buffer.from(actual.bin).equals(Buffer.from(entry.bin)), 'An existing non-icon resource was modified')
}
fs.writeFileSync(exe, output)
console.log(`Embedded GPUI taskbar icon group 1 (${icons.length} sizes), preserved other resources.`)
