// Allowlisted diagnostic codes only. Do not serialize an Error or a job.
const fs = require('node:fs')
const path = require('node:path')
const events = new Set(
  'start quit renderer ui kernel sketch model sheet parts accept reject save agent request export project pdf'.split(
    ' ',
  ),
)
const states = new Set('ok failed stopped timeout warning'.split(' '))
const stages = new Set(
  'load kernel solve validate mesh assemble project step dxf interference motion fillet chamfer add cut intersect box cylinder slot loft sphere extrude revolve reuse http syntax storage'.split(
    ' ',
  ),
)
const limit = 32768
function createLog(dir) {
  const current = path.join(dir, 'drawing.log'),
    old = path.join(dir, 'drawing.1.log')
  let prev = '',
    last = 0
  function record(event, status = 'ok', ms, stage) {
    if (!events.has(event) || !states.has(status)) return
    const at = Date.now(),
      key = [event, status, stages.has(stage) ? stage : ''].join('/')
    if (key === prev && at - last < 2500) return
    const line =
      JSON.stringify({
        at: new Date(at).toISOString(),
        event,
        status,
        ms: Number.isFinite(ms) ? Math.max(0, Math.min(86400000, Math.round(ms))) : undefined,
        stage: stages.has(stage) ? stage : undefined,
      }) + '\n'
    try {
      fs.mkdirSync(dir, { recursive: true })
      if ((fs.statSync(current, { throwIfNoEntry: false })?.size || 0) + line.length > limit) {
        fs.rmSync(old, { force: true })
        fs.renameSync(current, old)
      }
      fs.appendFileSync(current, line, { mode: 0o600 })
      prev = key
      last = at
    } catch {} // A read-only profile must not prevent CAD from starting.
  }
  function read() {
    return [old, current]
      .map((p) => {
        try {
          if (fs.statSync(p).size <= limit) return fs.readFileSync(p, 'utf8')
        } catch {}
        return ''
      })
      .join('')
  }
  function clear() {
    for (const f of [old, current]) fs.rmSync(f, { force: true })
    prev = ''
  }
  return { record, read, clear }
}
module.exports = { createLog }
