import fs from 'node:fs'
import { NtExecutable, NtExecutableResource } from 'pe-library'
import { Resource, Data } from 'resedit'
import { join } from 'node:path'
import meta from '../desktop/package.json' with { type: 'json' }
const root = process.argv[2]
const runtime = join(root, 'electron.exe')
const app = NtExecutable.from(fs.readFileSync(runtime), { ignoreCert: true })
const res = NtExecutableResource.from(app)
const icons = Data.IconFile.from(fs.readFileSync('assets/Drawing.ico')).icons.map((i) => i.data)
const group = Resource.IconGroupEntry.fromEntries(res.entries)[0]
Resource.IconGroupEntry.replaceIconsForResource(res.entries, group.id, group.lang, icons)
const vi = Resource.VersionInfo.fromEntries(res.entries)[0]
vi.setFileVersion(meta.version)
vi.setProductVersion(meta.version)
vi.setStringValues(
  { lang: 1033, codepage: 1200 },
  {
    FileDescription: 'Drawing 图灵',
    ProductName: 'Drawing',
    CompanyName: 'Drawing',
    OriginalFilename: 'Drawing.exe',
    InternalName: 'Drawing',
  },
)
vi.outputToResourceEntries(res.entries)
res.outputResource(app)
fs.writeFileSync(join(root, 'Drawing.exe'), Buffer.from(app.generate()))
fs.unlinkSync(runtime)
