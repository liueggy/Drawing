const fs = require('node:fs')
const path = require('node:path')
class AgentError extends Error {}
function endpoint(input) {
  let url
  try { url = new URL(String(input.url || '').trim()) }
  catch { throw new AgentError('请输入有效的 API 地址。') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) ||
      url.username || url.password || url.hash || url.search)
    throw new AgentError('远程接口必须使用 HTTPS；地址不能包含账号、密码、查询参数或片段。')
  let prefix = url.pathname.replace(/\/+$/, '')
  const explicit = prefix.endsWith('/chat/completions') || prefix.endsWith('/models')
  if (prefix.endsWith('/chat/completions')) prefix = prefix.slice(0, -'/chat/completions'.length)
  else if (prefix.endsWith('/models')) prefix = prefix.slice(0, -'/models'.length)
  if (!prefix && !explicit) prefix = '/v1'
  url.pathname = prefix + '/chat/completions'
  const key = String(input.key || '').trim()
  if (key.length > 4096 || /[\r\n\0]/.test(key))
    throw new AgentError('API Key 格式无效。')
  const modelsUrl = new URL(url.href)
  modelsUrl.pathname = prefix + '/models'
  return { url: url.href, modelsUrl: modelsUrl.href, key }
}
function settings(input) {
  const model = String(input.model || '').trim()
  if (!model || model.length > 256 || /[\r\n\0]/.test(model))
    throw new AgentError('请输入或选择有效的模型 ID。')
  const { url, key } = endpoint(input)
  return { url, key, model }
}
function explain(error) {
  return error instanceof AgentError ? error.message : 'API 连接失败或响应格式不兼容，请检查网络、地址和模型。'
}
function headers(config, json = false) {
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(config.key ? { Authorization: 'Bearer ' + config.key } : {}),
  }
}
function statusError(status, models = false) {
  if (status === 401 || status === 403) return new AgentError('认证失败：请检查 API Key 和接口权限。')
  if (status === 404) return new AgentError(models ? '接口未提供模型列表（404），可手动输入模型 ID。' : '模型或 Chat Completions 接口不存在（404）。')
  if (status === 429) return new AgentError('接口限流或额度不足（429），请稍后重试。')
  if (status === 400 && !models) return new AgentError('请求被模型拒绝（400）。请检查模型是否支持图片输入及 Chat Completions。')
  return new AgentError('服务返回 HTTP ' + status + '，请检查服务状态。')
}
async function boundedJson(res, limit = 1048576) {
  const chunks = []
  let size = 0
  if (!res.body) throw new AgentError('接口没有返回数据。')
  for await (const chunk of res.body) {
    size += chunk.length
    if (size > limit) throw new AgentError('接口响应超出大小限制。')
    chunks.push(chunk)
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) }
  catch { throw new AgentError('接口返回的不是有效 JSON。') }
}
async function models(input, signal) {
  const config = endpoint(input)
  const res = await fetch(config.modelsUrl, { signal, method: 'GET', redirect: 'error', headers: headers(config) })
  if (!res.ok) {
    await res.body?.cancel()
    throw statusError(res.status, true)
  }
  const data = await boundedJson(res)
  if (!Array.isArray(data.data)) throw new AgentError('模型列表格式不兼容，可手动输入模型 ID。')
  const ids = [...new Set(data.data.map(row=>row && row.id).filter(id=>typeof id === 'string' && id.trim() && id.length <= 256 && !/[\r\n\0]/.test(id)))].sort((a,b)=>a.localeCompare(b))
  return { models: ids.slice(0,1000), count: ids.length, truncated: ids.length > 1000 }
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
      !(image.startsWith('data:image/jpeg;base64,/9j/') || image.startsWith('data:image/png;base64,iVBORw0KGgo')))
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
    headers: headers(config, true),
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
    throw statusError(res.status)
  }
  const raw = await boundedJson(res)
  let data
  try { data = JSON.parse(raw.choices[0].message.content) }
  catch { throw new AgentError('模型未返回有效的 CAD JSON 方案。') }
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
module.exports = { settings, complete, models, explain }
