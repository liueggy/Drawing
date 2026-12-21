const $ = (id) => document.getElementById(id)
export function desktopControls(save) {
  const bridge = window.desktop
  if (!bridge) return
  const panel = $('desktopPanel'),
    toggle = $('connectAgent'),
    url = $('endpoint'),
    key = $('endpointKey'),
    name = $('endpointModel'),
    notice = $('serviceStatus')
  let disconnect,
    id = 0
  $('desktopSettings').hidden = false
  $('desktopSettings').onclick = async () => {
    $('desktopVersion').textContent = 'Drawing ' + (await bridge.version())
    panel.showModal()
    $('logPreview').textContent = (await bridge.logs()).trim().split('\n').slice(-6).join('\n') || '暂无记录'
  }
  $('closeDesktop').onclick = () => panel.close()
  panel.onclose = () => {
    key.value = ''
  }
  $('saveLog').onclick = async () => save(await bridge.logs(), 'Drawing-diagnostics.txt')
  $('clearLog').onclick = async () => {
    try {
      await bridge.clear()
      $('logPreview').textContent = '暂无记录'
    } catch {
      $('logPreview').textContent = '清理失败，请检查目录权限。'
    }
  }
  $('agentForm').onsubmit = async (e) => {
    e.preventDefault()
    toggle.disabled = true
    try {
      if (disconnect) {
        disconnect()
        disconnect = null
        await bridge.configure(null)
      } else {
        const ok = await bridge.configure({ url: url.value.trim(), model: name.value.trim(), key: key.value })
        key.value = ''
        if (!ok) {
          notice.textContent = '未连接。仅支持 HTTPS 或本机 HTTP 接口。'
          return
        }
        disconnect = window.DrawingWorkspace.connect(async (context, signal) => {
          const ticket = ++id,
            stop = () => bridge.stop(ticket)
          signal.addEventListener('abort', stop, { once: true })
          try {
            const response = await bridge.ask(ticket, context)
            if (response.error) throw Error(response.error)
            return response.result
          } finally {
            signal.removeEventListener('abort', stop)
          }
        })
      }
      url.disabled = name.disabled = key.disabled = !!disconnect
      toggle.textContent = disconnect ? '断开连接' : '启用服务'
      notice.textContent = disconnect ? '已配置 · 发送指令时调用' : '当前使用离线指令'
    } catch {
      notice.textContent = '无法设置模型服务。'
    } finally {
      toggle.disabled = false
    }
  }
  window.addEventListener('error', () => bridge.log('ui', 'failed'))
  window.addEventListener('unhandledrejection', () => bridge.log('ui', 'failed'))
}
export async function printSheet(sheet) {
  const img = new Image()
  img.id = 'printDrawing'
  const url = URL.createObjectURL(sheet)
  try {
    img.src = url
    await img.decode()
    document.body.appendChild(img)
    await window.desktop.pdf()
  } finally {
    img.remove()
    URL.revokeObjectURL(url)
  }
}
