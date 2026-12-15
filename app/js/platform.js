/* Platform layer — the same scanner runs as a Chrome extension or as the Windows/Mac desktop app.
   Chrome: helper tabs in the user's Chrome.  Desktop: helper browser windows inside the app
   (window.desktop is provided by the desktop app's preload script). */
(function (g) {
  'use strict';
  const SWF = g.SWF;
  const HOME = { sams: 'https://www.samsclub.com/', walmart: 'https://www.walmart.com/', amazon: 'https://www.amazon.com/', ebay: 'https://www.ebay.com/' };
  const siteOf = (key) => (key.startsWith('walmart') ? 'walmart' : key.startsWith('amazon') ? 'amazon' : key.startsWith('ebay') ? 'ebay' : 'sams');

  // ---------- Chrome extension ----------
  function chromePlatform() {
    let groupId = null;
    let scanWin = null;
    let showing = false;   // the scan window is up because a check is shown to the person
    const exec = (opts, ms = 45000) => Promise.race([chrome.scripting.executeScript(opts), new Promise((_, rej) => setTimeout(() => rej(new Error('Page script timed out')), ms))]);
    const waitComplete = (tabId, timeout) => new Promise((resolve) => {
      let done = false, sawLoading = false;
      const finish = (v) => { if (done) return; done = true; chrome.tabs.onUpdated.removeListener(fn); clearTimeout(timer); resolve(v); };
      const fn = (id, info) => {
        if (id !== tabId) return;
        if (info.status === 'loading') sawLoading = true;
        if (info.status === 'complete' && sawLoading) finish(true);
      };
      chrome.tabs.onUpdated.addListener(fn);
      const timer = setTimeout(() => finish(false), timeout);
      chrome.tabs.get(tabId).then((t) => { if (t.status === 'complete' && !t.pendingUrl) { sawLoading = true; setTimeout(() => chrome.tabs.get(tabId).then((t2) => { if (t2.status === 'complete') finish(true); }).catch(() => finish(false)), 400); } }).catch(() => finish(false));
    });
    return {
      name: 'chrome',
      async alive(h) { try { await chrome.tabs.get(h); return true; } catch (e) { return false; } },
      // Hidden scanning: helper tabs live in their own minimized window, so nothing appears while you work.
      // A human check brings that window to the front; it is minimized again when the scan continues.
      async open(key) {
        const hidden = !!(SWF._settings && SWF._settings().search.hiddenScan !== false);
        let tab;
        if (hidden) {
          let win = null;
          if (scanWin !== null) { try { win = await chrome.windows.get(scanWin); } catch (e) { scanWin = null; } }
          if (!win) {
            win = await chrome.windows.create({ url: HOME[siteOf(key)], focused: false, state: 'minimized' });
            scanWin = win.id;
            try { await chrome.windows.update(scanWin, { state: 'minimized' }); } catch (e) { /* ignore */ }
            tab = (win.tabs || [])[0] || (await chrome.tabs.query({ windowId: win.id }))[0];
          } else tab = await chrome.tabs.create({ url: HOME[siteOf(key)], active: false, windowId: scanWin });
          try { const w2 = await chrome.windows.get(scanWin); if (w2.state !== 'minimized' && !showing) await chrome.windows.update(scanWin, { state: 'minimized' }); } catch (e) { /* ignore */ }
        } else {
          const me = await chrome.tabs.getCurrent();
          tab = await chrome.tabs.create({ url: HOME[siteOf(key)], active: false, windowId: me ? me.windowId : undefined, index: me ? me.index + 1 : undefined });
        }
        try { await chrome.tabs.update(tab.id, { autoDiscardable: false }); } catch (e) { /* older Chrome */ }
        try {
          if (groupId !== null) { try { await chrome.tabGroups.get(groupId); } catch (e) { groupId = null; } }
          if (groupId === null) { groupId = await chrome.tabs.group({ tabIds: [tab.id], ...(hidden ? { createProperties: { windowId: scanWin } } : {}) }); await chrome.tabGroups.update(groupId, { title: 'eBaytoAWS — do not close', color: 'blue', collapsed: !hidden }); }
          else await chrome.tabs.group({ tabIds: [tab.id], groupId });
        } catch (e) { /* optional */ }
        await waitComplete(tab.id, 40000);
        if (hidden && !showing && scanWin !== null) { try { await chrome.windows.update(scanWin, { state: 'minimized' }); } catch (e) { /* ignore */ } }
        return tab.id;
      },
      async navigate(h, url) { await chrome.tabs.update(h, { url }); return waitComplete(h, 40000); },
      async call(h, fnName, args) {
        await exec({ target: { tabId: h }, files: ['js/extract.js'] });
        const [r] = await exec({ target: { tabId: h }, func: (n, a) => globalThis[n](...a), args: [fnName, args] });
        return r && r.result;
      },
      async show(h) { showing = true; try { const t = await chrome.tabs.get(h); await chrome.tabs.update(h, { active: true }); await chrome.windows.update(t.windowId, { state: 'normal', focused: true, drawAttention: true }); } catch (e) { /* ignore */ } },
      async hide(h) { showing = false; try { const t = await chrome.tabs.get(h); if (t.windowId === scanWin) await chrome.windows.update(scanWin, { state: 'minimized' }); } catch (e) { /* ignore */ } },
      async closeAll() {
        // Close the whole hidden scan window (every Sam's Club / Walmart / Amazon tab in it).
        if (scanWin !== null) { const w = scanWin; scanWin = null; groupId = null; showing = false; try { await chrome.windows.remove(w); } catch (e) { /* already closed */ } }
        else if (groupId !== null) { try { const tabs = await chrome.tabs.query({ groupId }); if (tabs.length) await chrome.tabs.remove(tabs.map((t) => t.id)); } catch (e) { /* ignore */ } groupId = null; }
      },
      async showAll() { showing = true; if (scanWin !== null) { try { await chrome.windows.update(scanWin, { state: 'normal', focused: true }); } catch (e) { scanWin = null; } } },
      async close(h) { try { await chrome.tabs.remove(h); } catch (e) { /* gone */ } },
      notify(title, message) { try { chrome.notifications.create('', { type: 'basic', iconUrl: 'icons/icon128.png', title, message, priority: 2 }); } catch (e) { /* optional */ } },
      async keepAwake() { try { const me = await chrome.tabs.getCurrent(); if (me) await chrome.tabs.update(me.id, { autoDiscardable: false }); } catch (e) { /* ignore */ } },
      fetch: (url, opts) => fetch(url, opts)
    };
  }

  // ---------- Desktop app ----------
  function desktopPlatform() {
    const D = g.desktop;
    return {
      name: 'desktop',
      alive: (h) => D.browser.alive(h),
      open: (key) => D.browser.open(key, HOME[siteOf(key)]),
      navigate: (h, url) => D.browser.navigate(h, url, 40000),
      call: (h, fnName, args) => D.browser.call(h, fnName, args),
      show: (h) => D.browser.show(h),
      hide: (h) => D.browser.hide(h),
      close: (h) => D.browser.close(h),
      closeAll: () => (D.browser.closeAll ? D.browser.closeAll() : null),
      notify: (title, message) => D.notify(title, message),
      keepAwake: () => D.keepAwake(true),
      // Network requests from the main process: no CORS limits for pictures and AI APIs.
      async fetch(url, opts) {
        const o = opts || {};
        const r = await D.net.fetch(url, { method: o.method || 'GET', headers: o.headers || {}, body: typeof o.body === 'string' ? o.body : undefined, timeout: o.timeout || 45000 });
        if (r.error) throw new Error(r.error);
        const bytes = r.base64 ? Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0)) : new Uint8Array(0);
        return new Response(bytes, { status: r.status, headers: r.headers || {} });
      }
    };
  }

  SWF.Platform = g.desktop && g.desktop.isDesktop ? desktopPlatform() : (typeof chrome !== 'undefined' && chrome.tabs ? chromePlatform() : null);
  SWF.isDesktop = !!(g.desktop && g.desktop.isDesktop);
  // Shared network helper for pictures and AI calls.
  SWF.net = { fetch: (url, opts) => (SWF.Platform ? SWF.Platform.fetch(url, opts) : fetch(url, opts)) };
})(typeof window !== 'undefined' ? window : globalThis);
