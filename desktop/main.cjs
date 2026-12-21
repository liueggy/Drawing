const { app, BrowserWindow, Menu, session, dialog, ipcMain, protocol } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const { createLog } = require('./log.cjs')
const { settings, complete } = require('./agent.cjs')
const page = 'drawing://workbench/index.html'
protocol.registerSchemesAsPrivileged([
  { scheme: 'drawing', privileges: { standard: true, secure: true, supportFetchAPI: true } },
])
app.setName('Drawing')
app.setAppUserModelId('Drawing.Workbench')
const log = createLog(path.join(app.getPath('userData'), 'logs'))
let win,
  provider = null
const active = new Map()
const trusted = (e) =>
  win && !win.isDestroyed() && e.senderFrame === win.webContents.mainFrame && e.senderFrame.url === page
function handle(key, fn) {
  ipcMain.handle(key, (e, ...args) => {
    if (!trusted(e)) throw Error('untrusted')
    return fn(...args)
  })
}
handle('version', () => app.getVersion())
handle('logs', () => log.read())
handle('clear', () => {
  log.clear()
  return true
})
ipcMain.on('event', (e, ...args) => {
  if (trusted(e)) log.record(...args)
})
handle('configure', async (input) => {
  if (!input) {
    provider = null
    for (const controller of active.values()) controller.abort()
    return true
  }
  let next
  try {
    next = settings(input)
  } catch {
    return false
  }
  const answer = await dialog.showMessageBox(win, {
    type: 'question',
    message: '允许将设计上下文发送至此服务？',
    detail: next.url + '\n包括对话、建模参数和主动附加的参考图。凭据只在本次运行中使用。',
    buttons: ['取消', '连接'],
    defaultId: 0,
    cancelId: 0,
  })
  if (answer.response !== 1) return false
  provider = next
  return true
})
ipcMain.on('abort', (e, id) => {
  if (trusted(e)) active.get(id)?.abort()
})
handle('ask', async (id, ctx) => {
  if (!provider || active.size >= 2 || active.has(id)) return { error: '服务未连接或正忙。' }
  const c = new AbortController()
  active.set(id, c)
  const timer = setTimeout(() => c.abort(), 55000)
  const start = Date.now()
  try {
    const result = await complete(provider, ctx, c.signal)
    log.record('agent', 'ok', Date.now() - start)
    return { result }
  } catch (err) {
    const invalid = err instanceof SyntaxError || err.message === 'syntax'
    log.record(
      'agent',
      c.signal.aborted ? 'stopped' : 'failed',
      Date.now() - start,
      invalid ? 'syntax' : 'http',
    )
    return {
      error: c.signal.aborted
        ? '请求取消或超时。'
        : invalid
          ? '模型回复不符合工具格式。'
          : '连接失败，请检查接口地址、模型名与密钥。',
    }
  } finally {
    clearTimeout(timer)
    active.delete(id)
  }
})
handle('pdf', async () => {
  const { filePath, canceled } = await dialog.showSaveDialog(win, {
    defaultPath: 'Drawing.pdf',
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (canceled) return false
  try {
    const data = await win.webContents.printToPDF({
      landscape: true,
      printBackground: true,
      pageSize: 'A4',
      preferCSSPageSize: true,
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
    })
    await fs.writeFile(filePath, data)
    log.record('pdf')
    return true
  } catch {
    log.record('pdf', 'failed')
    throw Error('写入 PDF 失败')
  }
})
function open() {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore()
    win.focus()
    return
  }
  win = new BrowserWindow({
    title: 'Drawing 图灵',
    width: 1440,
    height: 920,
    minWidth: 1024,
    minHeight: 720,
    backgroundColor: '#f3f5fb',
    icon: path.join(__dirname, 'Drawing.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: false,
      devTools: !app.isPackaged,
    },
  })
  const web = win.webContents
  web.setWindowOpenHandler(() => ({ action: 'deny' }))
  web.on('will-navigate', (e) => e.preventDefault())
  web.on('render-process-gone', () => {
    log.record('renderer', 'failed')
    dialog.showErrorBox('Drawing', '绘图进程意外停止，请重新打开软件并恢复上次采纳的设计。')
    app.quit()
  })
  win.once('ready-to-show', () => win.show())
  win.loadURL(page).catch(() => {
    dialog.showErrorBox('Drawing', '工作台文件加载失败，请重新安装。')
    app.quit()
  })
}
if (!app.requestSingleInstanceLock()) app.quit()
else {
  app.on('second-instance', () => {
    if (app.isReady()) open()
  })
  app.whenReady().then(() => {
    log.record('start')
    Menu.setApplicationMenu(null)
    session.defaultSession.setPermissionRequestHandler((_, __, done) => done(false))
    session.defaultSession.on('will-download', (event, item, sender) => {
      if (sender !== win.webContents || !item.getURL().startsWith('blob:')) {
        event.preventDefault()
        return
      }
      item.setSaveDialogOptions({
        title: '保存设计文件',
        defaultPath: path.join(app.getPath('documents'), path.basename(item.getFilename())),
      })
      item.once('done', (_, s) =>
        log.record('save', s === 'completed' ? 'ok' : s === 'cancelled' ? 'stopped' : 'failed'),
      )
    })
    protocol.handle('drawing', async (req) => {
      const file =
        req.url === page
          ? 'Drawing.html'
          : req.url === 'drawing://workbench/worker.js'
            ? 'worker.js'
            : req.url === 'drawing://workbench/kernel.wasm.gz'
              ? 'kernel.wasm.gz'
              : null
      if (!file) return new Response('', { status: 404 })
      if (file === 'worker.js')
        return new Response(await fs.readFile(path.join(__dirname, file)), {
          headers: {
            'Content-Type': 'text/javascript',
            'Content-Security-Policy':
              "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self'",
          },
        })
      if (file === 'kernel.wasm.gz')
        return new Response(await fs.readFile(path.join(__dirname, file)), {
          headers: { 'Content-Type': 'application/octet-stream' },
        })
      return new Response(await fs.readFile(path.join(__dirname, file)), {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Security-Policy':
            "default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'; style-src 'unsafe-inline'; img-src 'self' data: blob:; worker-src 'self' blob:; connect-src 'self' blob: data:; base-uri 'none'; form-action 'none'",
        },
      })
    })
    open()
  })
  app.on('window-all-closed', () => app.quit())
  app.on('before-quit', () => log.record('quit'))
}
