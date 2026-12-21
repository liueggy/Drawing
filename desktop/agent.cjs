const fs = require('node:fs')
const path = require('node:path')
function settings(input) {
  const url = new URL(input.url)
  if (
    (url.protocol !== 'https:' &&
      !(url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    !input.model.trim() ||
    input.model.length > 256 ||
    input.key.length > 4096
  )
    throw Error('invalid')
  return { url: url.href, key: input.key.trim(), model: input.model.trim() }
}
async function complete(config, request, signal) {
  const { image, ...ctx } = request
  const text = JSON.stringify(ctx)
  if (!['model', 'assembly', 'sketch'].includes(ctx.document) || text.length > 512000) throw Error('size')
  if (
    image &&
    (ctx.document !== 'model' ||
      typeof image !== 'string' ||
      image.length > 8000000 ||
      !image.startsWith('data:image/jpeg;base64,/9j/'))
  )
    throw Error('image')
  const content = image
    ? [
        { type: 'text', text },
        { type: 'image_url', image_url: { url: image } },
      ]
    : text
  const system = fs.readFileSync(path.join(__dirname, 'prompt.txt'), 'utf8')
  const res = await fetch(config.url, {
    signal,
    method: 'POST',
    redirect: 'error',
    headers: {
      'Content-Type': 'application/json',
      ...(config.key ? { Authorization: 'Bearer ' + config.key } : {}),
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content },
      ],
    }),
  })
  if (!res.ok) {
    await res.body?.cancel()
    throw Error('http')
  }
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.length
    if (size > 1048576) throw Error('size')
    chunks.push(chunk)
  }
  const data = JSON.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')).choices[0].message.content)
  const allowed = {
    model: ['ui', 'model', 'action'],
    assembly: ['ui', 'patch'],
    sketch: ['ui', 'plan', 'extrude', 'extrude,plan', 'expectedSize,extrude,plan'],
  }[ctx.document]
  if (
    !allowed.includes(
      Object.keys(data)
        .filter((k) => k !== 'reply')
        .sort()
        .join(','),
    )
  )
    throw Error('syntax')
  return data
}
module.exports = { settings, complete }
