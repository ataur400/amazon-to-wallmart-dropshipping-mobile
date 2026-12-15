// eBaytoAWS Product Finder — desktop app (Electron main process)
// Created by Engr Ataur Rahman · WhatsApp +88 01741 282813
'use strict';
const { app, BrowserWindow, WebContentsView, ipcMain, Notification, shell, session, dialog, powerSaveBlocker, Menu, net } = require('electron');
const path = require('path');
const fs = require('fs');

const APP_DIR = path.join(__dirname, 'app');
const EXTRACT = fs.readFileSync(path.join(APP_DIR, 'js', 'extract.js'), 'utf8');
const ICON = path.join(__dirname, 'build', process.platform === 'win32' ? 'icon.ico' : 'icon.png');
const SHOP = 'persist:shop'; // one shared, remembered browser profile for eBay, Amazon, Walmart and Sam's Club
const SHOP2 = 'persist:shop2'; // second, separate Walmart profile for Dual channel scanning

let mainWin = null;
let busy = false;
let quitting = false;
let awakeId = null;
const helpers = new Map(); // id -> { view, title } — browsers that live INSIDE the app window (never separate windows)
let shownId = null;          // helper currently shown in the in-app panel
let viewerId = null;         // in-app viewer for product links
let nextId = 1;

// Identify as normal Chrome (without the "Electron" and app-name tokens).
function cleanUA(ua) { return ua.replace(/\s?Electron\/\S+/i, '').replace(/\s?ebaytoaws-product-finder\/\S+/i, '').replace(/\s?eBaytoAWS Product Finder\/\S+/i, ''); }

// ---------------- storage (JSON file in the user's app-data folder) ----------------
const DATA_FILE = () => path.join(app.getPath('userData'), 'eaws-data.json');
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
    title: 'eBaytoAWS Product Finder — Created by Engr Ataur Rahman',
    backgroundColor: '#eef1fb',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, backgroundThrottling: false }
  });
  mainWin.loadFile(path.join(APP_DIR, 'app.html'));
  mainWin.once('ready-to-show', () => { mainWin.maximize(); mainWin.show(); });
  // Product links open inside the app (in-app viewer panel), not in another browser.
  mainWin.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) openViewer(url); return { action: 'deny' }; });
  mainWin.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:')) { e.preventDefault(); if (/^https?:/i.test(url)) openViewer(url); } });
  mainWin.on('resize', () => { if (shownId !== null) mainWin.webContents.send('inapp:remeasure'); });
  mainWin.on('close', (e) => {
    if (busy && !quitting) {
      const r = dialog.showMessageBoxSync(mainWin, { type: 'question', buttons: ['Keep scanning', 'Quit anyway'], defaultId: 0, cancelId: 0,
        title: 'Scan is running', message: 'A scan is still running. Quit the app? Results found so far are saved.' });
      if (r === 0) { e.preventDefault(); return; }
    }
    quitting = true;
  });
  mainWin.on('closed', () => { mainWin = null; for (const h of helpers.values()) { try { h.view.webContents.close(); } catch (e) { /* gone */ } } helpers.clear(); app.quit(); });
}

// A helper browser is a WebContentsView inside the main window. It stays invisible while the scan works;
// it is shown in the in-app panel only for a human check, a sign-in, or when you ask to see it.
function createHelper(title, partition) {
  const view = new WebContentsView({ webPreferences: { partition: partition || SHOP, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
  view.setBackgroundColor('#ffffff');
  mainWin.contentView.addChildView(view);
  hideView(view);
  view.webContents.setWindowOpenHandler(({ url }) => { view.webContents.loadURL(url); return { action: 'deny' }; });
  view.webContents.setAudioMuted(true);
  const id = nextId++;
  helpers.set(id, { view, title });
  view.webContents.on('destroyed', () => { helpers.delete(id); if (shownId === id) panelClosed(); });
  return { id, view, w: view };
}
function hideView(view) {
  if (typeof view.setVisible === 'function') view.setVisible(false);
  const b = mainWin ? mainWin.getContentBounds() : { width: 1280, height: 900 };
  // keep a normal page size so pages lay out as in a real browser, but invisible
  view.setBounds({ x: 0, y: 0, width: Math.max(800, b.width), height: Math.max(600, b.height) });
  if (typeof view.setVisible !== 'function') view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
}
function panelClosed() {
  shownId = null;
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('inapp:hide');
}
// Show a helper in the in-app panel. The app page draws the panel and reports where the browser goes.
function showInPanel(id, reason) {
  const h = helpers.get(id);
  if (!h || !mainWin) return false;
  if (shownId !== null && shownId !== id) { const o = helpers.get(shownId); if (o) hideView(o.view); }
  shownId = id;
  const list = [...helpers.entries()].filter(([k]) => k !== viewerId || k === id).map(([k, v]) => ({ id: k, title: v.title }));
  mainWin.webContents.send('inapp:show', { id, title: h.title, reason: reason || '', list, url: h.view.webContents.getURL(), viewer: id === viewerId });
  if (mainWin.isMinimized()) mainWin.restore();
  return true;
}
function placeShown(r) {
  const h = helpers.get(shownId);
  if (!h || !r) return;
  const z = mainWin.webContents.getZoomFactor ? mainWin.webContents.getZoomFactor() : 1;
  h.view.setBounds({ x: Math.round(r.x * z), y: Math.round(r.y * z), width: Math.max(200, Math.round(r.w * z)), height: Math.max(200, Math.round(r.h * z)) });
  if (typeof h.view.setVisible === 'function') h.view.setVisible(true);
  mainWin.contentView.addChildView(h.view);   // bring to front
}
async function openViewer(url) {
  if (viewerId === null || !helpers.get(viewerId)) {
    const { id } = createHelper('Product page', SHOP);
    viewerId = id;
  }
  const h = helpers.get(viewerId);
  showInPanel(viewerId, 'Product page');
  await load(h.view, url, 30000);
  if (shownId === viewerId) mainWin.webContents.send('inapp:url', h.view.webContents.getURL());
}

function withTimeout(p, ms) {
  return Promise.race([p, new Promise((resolve) => setTimeout(() => resolve('timeout'), ms))]);
}
async function load(w, url, ms) {
  const r = await withTimeout(w.webContents.loadURL(url).then(() => true).catch(() => 'error'), ms || 40000);
  return r === true;
}
const helper = (id) => { const h = helpers.get(id); if (!h || h.view.webContents.isDestroyed()) throw new Error('Browser was closed'); return h.view; };

// ---------------- IPC ----------------
ipcMain.handle('browser:open', async (e, key, url) => {
  const k = String(key);
  const second = k.startsWith('walmartB');
  const site = k.startsWith('walmart') ? (second ? 'Walmart (channel 2)' : 'Walmart') : k.startsWith('amazon') ? 'Amazon' : k.startsWith('ebay') ? 'eBay' : "Sam's Club";
  const { id, w } = createHelper(`${site} — Product Finder browser`, second ? SHOP2 : SHOP);
  await load(w, url);
  return id;
});
ipcMain.handle('browser:alive', (e, id) => { const h = helpers.get(id); return !!(h && !h.view.webContents.isDestroyed()); });
ipcMain.handle('browser:navigate', async (e, id, url, ms) => load(helper(id), url, ms));
ipcMain.handle('browser:call', async (e, id, fn, args) => {
  if (!/^__swf(ReadPage|FetchPage|IsBlocked)$/.test(fn)) throw new Error('Not allowed');
  const code = `${EXTRACT}\n;globalThis.${fn}(...${JSON.stringify(args || [])});`;
  return helper(id).webContents.executeJavaScript(code, false);
});
ipcMain.handle('browser:show', (e, id) => {
  helper(id);
  showInPanel(id, 'check');
  if (!mainWin.isFocused()) { if (process.platform === 'win32') mainWin.flashFrame(true); mainWin.show(); }
  return true;
});
ipcMain.handle('browser:hide', (e, id) => {
  const h = helpers.get(id);
  if (h) hideView(h.view);
  if (shownId === id) panelClosed();
  return true;
});
ipcMain.handle('browser:close', (e, id) => {
  const h = helpers.get(id);
  if (h) { try { mainWin.contentView.removeChildView(h.view); } catch (err) { /* ignore */ } try { h.view.webContents.close(); } catch (err) { /* ignore */ } }
  helpers.delete(id);
  if (shownId === id) panelClosed();
  return true;
});
ipcMain.handle('browser:closeAll', () => {
  // Stop pressed: close every scan browser (keeps an open product page / sign-in panel).
  for (const [id, h] of [...helpers.entries()]) {
    if (id === viewerId || /sign in/.test(h.title)) continue;
    try { mainWin.contentView.removeChildView(h.view); h.view.webContents.close(); } catch (err) { /* ignore */ }
    helpers.delete(id);
    if (shownId === id) panelClosed();
  }
  return true;
});
ipcMain.handle('browser:showAll', () => {
  const ids = [...helpers.keys()].filter((k) => k !== viewerId);
  if (!ids.length) { mainWin.webContents.send('inapp:toast', 'No scan browsers are open yet — start a scan, or sign in from Settings.'); return false; }
  showInPanel(ids[0], 'browsers');
  return true;
});
ipcMain.handle('browser:showView', (e, id) => showInPanel(id, 'browsers'));
ipcMain.handle('browser:openForLogin', async (e, site) => {
  const SIGNIN = { ebay: ['eBay', 'https://signin.ebay.com/signin/'], amazon: ['Amazon', 'https://www.amazon.com/ap/signin?openid.pape.max_auth_age=0&openid.return_to=https%3A%2F%2Fwww.amazon.com%2F&openid.identity=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select&openid.assoc_handle=usflex&openid.mode=checkid_setup&openid.claimed_id=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0%2Fidentifier_select&openid.ns=http%3A%2F%2Fspecs.openid.net%2Fauth%2F2.0'], walmart: ['Walmart', 'https://www.walmart.com/account/login'], sams: ["Sam's Club", 'https://www.samsclub.com/login'] };
  const [name, url] = SIGNIN[site] || SIGNIN.ebay;
  const { id, view } = createHelper(`${name} — sign in`, SHOP);
  showInPanel(id, 'login');
  await load(view, url);
  return true;
});
// in-app panel
ipcMain.on('inapp:rect', (e, r) => placeShown(r));
ipcMain.handle('inapp:close', () => {
  const id = shownId;
  const h = helpers.get(id);
  if (h) {
    if (id === viewerId || /sign in/.test(h.title)) { try { mainWin.contentView.removeChildView(h.view); h.view.webContents.close(); } catch (err) { /* ignore */ } helpers.delete(id); if (id === viewerId) viewerId = null; }
    else hideView(h.view);
  }
  panelClosed();
  return true;
});
ipcMain.handle('inapp:nav', (e, what) => {
  const h = helpers.get(shownId); if (!h) return false;
  const wc = h.view.webContents;
  if (what === 'back') { const nh = wc.navigationHistory; if (nh ? nh.canGoBack() : wc.canGoBack()) (nh ? nh.goBack() : wc.goBack()); }
  if (what === 'reload') wc.reload();
  if (what === 'external') shell.openExternal(wc.getURL());
  return true;
});
ipcMain.handle('viewer:open', (e, url) => { if (/^https?:/i.test(url)) openViewer(url); return true; });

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
const NET_ALLOWED = /^https:\/\/([a-z0-9-]+\.)*(walmartimages\.com|samsclub\.com|scene7\.com|ebayimg\.com|ebaystatic\.com|anthropic\.com|openai\.com|googleapis\.com|docs\.google\.com|googleusercontent\.com|media-amazon\.com|x\.ai|groq\.com|openrouter\.ai)(\/|$)|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i;
ipcMain.handle('net:fetch', async (e, url, o) => {
  const opts = o || {};
  const custom = (loadData().eba_settings || {}).ai;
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
      { label: 'Open data folder', click: () => shell.openPath(app.getPath('userData')) },
      { label: 'About eBaytoAWS Product Finder', click: () => dialog.showMessageBox(mainWin, { type: 'info', title: 'About', message: `eBaytoAWS Product Finder v${app.getVersion()}`, detail: 'Buy on Amazon, Walmart and Sam\'s Club — sell on eBay.\nCreated by Engr Ataur Rahman · WhatsApp +88 01741 282813' }) }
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
          tools: !!document.querySelector('[data-open-site]'), version: window.SWF && SWF.VERSION, ebayScan: !!(SWF.Engine && SWF.Engine.prototype.runEbayKeywords) };
        try {
          const h = await window.desktop.browser.open('ebay', 'https://www.ebay.com/');
          const id = h && (h.id || h);
          res.helperOpened = !!id;
          res.readCall = await window.desktop.browser.call(id, '__swfIsBlocked', []);
          res.helperOk = true;
          await window.desktop.browser.show(id);
          await new Promise((r) => setTimeout(r, 800));
          res.panelShown = getComputedStyle(document.getElementById('inapp')).display !== 'none';
          await window.desktop.browser.hide(id);
          await window.desktop.browser.close(id);
        } catch (e) { res.helperError = String(e && e.message || e); }
        return res;
      })()`);
      r.windows = BrowserWindow.getAllWindows().length;   // must stay 1: no separate browser windows
      finish({ ok: r.desktop && r.startBtn && r.ebayScan && r.helperOk === true && r.panelShown === true && r.windows === 1, ...r });
    } catch (e) { finish({ ok: false, reason: String(e) }); }
  }, 4000));
}
app.on('before-quit', () => { quitting = true; saveNow(); });
app.on('window-all-closed', () => { saveNow(); app.quit(); });
// Only one copy of the app at a time.
if (!app.requestSingleInstanceLock()) app.quit();
else app.on('second-instance', () => { if (mainWin) { if (mainWin.isMinimized()) mainWin.restore(); mainWin.focus(); } });
