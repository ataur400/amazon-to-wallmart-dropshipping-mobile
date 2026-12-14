// Safe bridge between the app window and the main process.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  isDesktop: true,
  browser: {
    open: (key, url) => ipcRenderer.invoke('browser:open', key, url),
    alive: (id) => ipcRenderer.invoke('browser:alive', id),
    navigate: (id, url, ms) => ipcRenderer.invoke('browser:navigate', id, url, ms),
    call: (id, fn, args) => ipcRenderer.invoke('browser:call', id, fn, args),
    show: (id) => ipcRenderer.invoke('browser:show', id),
    hide: (id) => ipcRenderer.invoke('browser:hide', id),
    close: (id) => ipcRenderer.invoke('browser:close', id),
    closeAll: () => ipcRenderer.invoke('browser:closeAll'),
    showAll: () => ipcRenderer.invoke('browser:showAll'),
    openForLogin: (site) => ipcRenderer.invoke('browser:openForLogin', site),
    showView: (id) => ipcRenderer.invoke('browser:showView', id)
  },
  // In-app panel: Sam's Club / Walmart pages are shown inside the app window, never in a separate browser.
  inapp: {
    onShow: (cb) => ipcRenderer.on('inapp:show', (e, d) => cb(d)),
    onHide: (cb) => ipcRenderer.on('inapp:hide', () => cb()),
    onUrl: (cb) => ipcRenderer.on('inapp:url', (e, u) => cb(u)),
    onRemeasure: (cb) => ipcRenderer.on('inapp:remeasure', () => cb()),
    onToast: (cb) => ipcRenderer.on('inapp:toast', (e, m) => cb(m)),
    rect: (r) => ipcRenderer.send('inapp:rect', r),
    close: () => ipcRenderer.invoke('inapp:close'),
    nav: (what) => ipcRenderer.invoke('inapp:nav', what)
  },
  viewer: { open: (url) => ipcRenderer.invoke('viewer:open', url) },
  notify: (title, body) => ipcRenderer.invoke('notify', title, body),
  keepAwake: (on) => ipcRenderer.invoke('keepAwake', on),
  setBusy: (b) => ipcRenderer.send('setBusy', b),
  store: {
    get: (keys) => ipcRenderer.invoke('store:get', keys),
    set: (obj) => ipcRenderer.invoke('store:set', obj)
  },
  net: { fetch: (url, opts) => ipcRenderer.invoke('net:fetch', url, opts) }
});
