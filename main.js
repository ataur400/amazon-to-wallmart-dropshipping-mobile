// Sam's Club → Walmart Product Finder — desktop app (Electron main process)
// Created by Engr Ataur Rahman · WhatsApp +88 01741 282813
'use strict';
const { app, BrowserWindow, ipcMain, Notification, shell, session, dialog, powerSaveBlocker, Menu, net } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_DIR = path.join(__dirname, 'app');
const EXTRACT = fs.readFileSync(path.join(APP_DIR, 'js', 'extract.js'), 'utf8');
const ICON = path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const SHOP = 'persist:shop'; // one shared, remembered browser profile for Sam's Club + Walmart
const SHOP2 = 'persist:shop2'; // second, separate Walmart profile for Dual channel scanning

let mainWin = null;
let busy = false;
let quitting = false;
let awakeId = null;
const helpers = new Map(); // id -> BrowserWindow
let nextId = 1;

// Identify as normal Chrome (without the "Electron" and app-name tokens).
function cleanUA(ua) { return ua.replace(/\s?Electron\/\S+/i, '').replace(/\s?sams-walmart-finder\/\S+/i, '').replace(/\s?SW Product Finder\/\S+/i, ''); }

// ---------------- storage (JSON file in the user's app-data folder) ----------------
const DATA_FILE = () => path.join(app.getPath('userData'), 'finder-data.json');
let data = null; let saveTimer = null;
function loadData() {
  if (data) return data;
  try { data = JSON.parse(fs.readFileSync(DATA_FILE(), 'utf8')); } catch (e) { data = {}; }
  return data;
}
function saveSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 800);
}
function saveNow() {
  clearTimeout(saveTimer);
  try {
    const tmp = DATA_FILE() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data || {}));
    fs.renameSync(tmp, DATA_FILE());
  } catch (e) { console.error('save failed', e); }
}

// ---------------- windows ----------------
function createMain() {
  mainWin = new BrowserWindow({
    width: 1480, height: 940, minWidth: 1100, minHeight: 700, icon: ICON, show: false,
    title: "Sam's Club → Walmart Product Finder",
    backgroundColor: '#eef1fb',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  mainWin.loadFile(path.join(APP_DIR, 'app.html'));
  mainWin.once('ready-to-show', () => { mainWin.maximize(); mainWin.show(); });
  // Product links open in the user's normal browser.
  mainWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  mainWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); shell.openExternal(url); } });
  mainWin.on('close', (e) => {
    if (busy && !quitting) {
      const r = dialog.showMessageBoxSync(mainWin, { type: 'question', buttons: ['Keep scanning', 'Quit anyway'], defaultId: 0, cancelId: 0,
        title: 'Scan is running', message: 'A scan is still running. Quit the app? Results found so far are saved.' });
      if (r === 0) { e.preventDefault(); return; }
    }
    quitting = true;
  });
  mainWin.on('closed', () => { mainWin = null; for (const w of helpers.values()) if (!w.isDestroyed()) w.destroy(); helpers.clear(); app.quit(); });
}

function createHelper(title, partition) {
  const w = new BrowserWindow({
    width: 1280, height: 900, show: false, icon: ICON, title, autoHideMenuBar: true,
    webPreferences: { partition: partition || SHOP, contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  // Closing a helper only hides it — the scan keeps using it.
  w.on('close', (e) => { if (!quitting) { e.preventDefault(); w.hide(); } });
  w.webContents.setWindowOpenHandler(({ url }) => { w.loadURL(url); return { action: 'deny' }; });
  const id = nextId++;
  helpers.set(id, w);
  w.on('closed', () => helpers.delete(id));
  return { id, w };
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((resolve) => setTimeout(() => resolve('timeout'), ms))]);
}
async function load(w, url, ms) {
  const r = await withTimeout(w.webContents.loadURL(url).then(() => true).catch(() => 'error'), ms || 40000);
  return r === true;
}
const helper = (id) => { const w = helpers.get(id); if (!w || w.isDestroyed()) throw new Error('Browser window was closed'); return w; };

// ---------------- IPC ----------------
ipcMain.handle('browser:open', async (e, key, url) => {
  const k = String(key);
  const second = k.startsWith('walmartB');
  const site = k.startsWith('walmart') ? (second ? 'Walmart (channel 2)' : 'Walmart') : "Sam's Club";
  const { id, w } = createHelper(`${site} — Product Finder browser`, second ? SHOP2 : SHOP);
  await load(w, url);
  return id;
});
ipcMain.handle('browser:alive', (e, id) => { const w = helpers.get(id); return !!(w && !w.isDestroyed()); });
ipcMain.handle('browser:navigate', async (e, id, url, ms) => load(helper(id), url, ms));
ipcMain.handle('browser:call', async (e, id, fn, args) => {
  if (!/^__swf(ReadPage|FetchPage|IsBlocked)$/.test(fn)) throw new Error('Not allowed');
  const code = `${EXTRACT}\n;globalThis.${fn}(...${JSON.stringify(args || [])});`;
  return helper(id).webContents.executeJavaScript(code, false);
});
ipcMain.handle('browser:show', (e, id) => {
  const w = helper(id);
  w.show(); w.focus(); w.moveTop();
  if (process.platform === 'win32') w.flashFrame(true);
  return true;
});
ipcMain.handle('browser:hide', (e, id) => { const w = helpers.get(id); if (w && !w.isDestroyed()) w.hide(); if (mainWin) mainWin.focus(); return true; });
ipcMain.handle('browser:close', (e, id) => { const w = helpers.get(id); if (w && !w.isDestroyed()) w.destroy(); helpers.delete(id); return true; });
ipcMain.handle('browser:showAll', () => {
  if (!helpers.size) { dialog.showMessageBox(mainWin, { message: 'No helper browsers are open yet. Start a scan, or use Tools → "Built-in browsers" to sign in.' }); return false; }
  for (const w of helpers.values()) if (!w.isDestroyed()) w.show();
  return true;
});
ipcMain.handle('browser:openForLogin', async (e, site) => {
  const url = site === 'walmart' ? 'https://www.walmart.com/account/login' : 'https://www.samsclub.com/login';
  const { w } = createHelper(`${site === 'walmart' ? 'Walmart' : "Sam's Club"} — sign in`);
  w.show();
  await load(w, url);
  return true;
});

ipcMain.handle('notify', (e, title, body) => {
  try { if (Notification.isSupported()) new Notification({ title, body, icon: ICON }).show(); } catch (err) { /* optional */ }
  if (mainWin && !mainWin.isFocused() && process.platform === 'win32') mainWin.flashFrame(true);
  return true;
});
ipcMain.handle('keepAwake', (e, on) => {
  if (on && awakeId === null) awakeId = powerSaveBlocker.start('prevent-app-suspension');
  if (!on && awakeId !== null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
  return true;
});
ipcMain.on('setBusy', (e, b) => {
  busy = !!b;
  if (!busy && awakeId !== null) { powerSaveBlocker.stop(awakeId); awakeId = null; }
});

ipcMain.handle('store:get', (e, keys) => {
  const d = loadData(); const out = {};
  for (const k of keys || []) out[k] = d[k] === undefined ? null : d[k];
  return out;
});
ipcMain.handle('store:set', (e, obj) => { const d = loadData(); Object.assign(d, obj || {}); saveSoon(); return true; });

// Pictures and AI requests go through here: no browser CORS limits.
const NET_ALLOWED = /^https:\/\/([a-z0-9-]+\.)*(walmartimages\.com|samsclub\.com|scene7\.com|anthropic\.com|openai\.com|googleapis\.com|x\.ai|groq\.com|openrouter\.ai)(\/|$)|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i;
ipcMain.handle('net:fetch', async (e, url, o) => {
  const opts = o || {};
  const custom = (loadData().swf_settings || {}).ai;
  const customBase = custom && custom.providers && custom.providers.custom && custom.providers.custom.base;
  const allowed = NET_ALLOWED.test(url) || (customBase && url.startsWith(String(customBase).replace(/\/+$/, '')));
  if (!allowed) return { error: 'Address not allowed: ' + url };
  try {
    const res = await net.fetch(url, { method: opts.method || 'GET', headers: opts.headers || {}, body: opts.body, signal: AbortSignal.timeout(Math.min(120000, opts.timeout || 45000)) });
    const buf = Buffer.from(await res.arrayBuffer());
    const headers = {}; res.headers.forEach((v, k) => { headers[k] = v; });
    return { status: res.status, headers, base64: buf.toString('base64') };
  } catch (err) {
    return { error: err.name === 'TimeoutError' || err.name === 'AbortError' ? 'No answer in time' : (err.message || String(err)) };
  }
});

// ---------------- app ----------------
app.whenReady().then(() => {
  const shop = session.fromPartition(SHOP);
  shop.setUserAgent(cleanUA(shop.getUserAgent()));
  const shop2 = session.fromPartition(SHOP2);
  shop2.setUserAgent(cleanUA(shop2.getUserAgent()));
  session.defaultSession.setUserAgent(cleanUA(session.defaultSession.getUserAgent()));
  shop.setPermissionRequestHandler((wc, perm, cb) => cb(false));

  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'quit' }] },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { label: 'Help', submenu: [
      { label: 'WhatsApp — Engr Ataur Rahman', click: () => shell.openExternal('https://wa.me/8801741282813') },
      { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) }
    ] }
  ]));
  createMain();
  if (process.env.SWF_SMOKE) smokeTest();
});

// Self-test used by the automatic Windows build (SWF_SMOKE=1). Not used in normal runs.
function smokeTest() {
  const out = process.env.SWF_SMOKE_OUT || path.join(process.cwd(), 'smoke.json');
  const errors = [];
  const finish = (r) => { try { fs.writeFileSync(out, JSON.stringify({ ...r, errors }, null, 2)); } catch (_) {} quitting = true; app.exit(r.ok ? 0 : 1); };
  setTimeout(() => finish({ ok: false, reason: 'timeout' }), 90000);
  mainWin.webContents.on('console-message', (...a) => { const m = a[0] && a[0].message ? a[0] : { level: a[1], message: a[2] }; if (m.level === 3 || m.level === 'error') errors.push(String(m.message)); });
  mainWin.webContents.once('did-finish-load', () => setTimeout(async () => {
    try {
      const r = await mainWin.webContents.executeJavaScript(`(async () => {
        const res = { desktop: !!(window.SWF && SWF.isDesktop), startBtn: !!document.getElementById('btnStart'),
          tools: !!document.querySelector('[data-open-site]'), version: window.SWF && SWF.VERSION };
        try {
          const h = await window.desktop.browser.open('sams', 'https://www.samsclub.com/');
          const id = h && (h.id || h);
          res.helperOpened = !!id;
          res.readCall = await window.desktop.browser.call(id, '__swfIsBlocked', []);
          res.helperOk = true;
          await window.desktop.browser.close(id);
        } catch (e) { res.helperError = String(e && e.message || e); }
        return res;
      })()`);
      finish({ ok: r.desktop && r.startBtn && r.helperOk === true, ...r });
    } catch (e) { finish({ ok: false, reason: String(e) }); }
  }, 4000));
}
app.on('before-quit', () => { quitting = true; saveNow(); });
app.on('window-all-closed', () => { saveNow(); app.quit(); });
// Only one copy of the app at a time.
if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => { if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); } });
