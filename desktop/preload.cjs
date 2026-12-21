const { contextBridge, ipcRenderer } = require('electron')
contextBridge.exposeInMainWorld('desktop', {
  version: () => ipcRenderer.invoke('version'),
  log: (event, status, ms, stage) => ipcRenderer.send('event', event, status, ms, stage),
  logs: () => ipcRenderer.invoke('logs'),
  clear: () => ipcRenderer.invoke('clear'),
  configure: (settings) => ipcRenderer.invoke('configure', settings),
  ask: (id, context) => ipcRenderer.invoke('ask', id, context),
  stop: (id) => ipcRenderer.send('abort', id),
  pdf: () => ipcRenderer.invoke('pdf'),
})
