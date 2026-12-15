/* Scan engine — drives real browser tabs on walmart.com, samsclub.com, amazon.com and ebay.com */
(function (g) {
  'use strict';
  const SWF = g.SWF;
  const { Fees, Match } = SWF;

  // Sleep through a worker: page timers get throttled to ~1/minute when the dashboard tab is in the
  // background, which made long scans look frozen. Worker timers keep normal speed.
  const workerSleep = (() => {
    try {
      const w = new Worker('js/timer-worker.js');
      let n = 0; const pend = new Map();
      w.onmessage = (e) => { const r = pend.get(e.data); pend.delete(e.data); if (r) r(); };
      return (ms) => new Promise((r) => { const id = ++n; pend.set(id, r); w.postMessage({ id, ms }); });
    } catch (e) { return null; }
  })();
  const sleep = (ms) => (workerSleep ? workerSleep(Math.max(0, ms)) : new Promise((r) => setTimeout(r, ms)));
  // Never let one browser call hang the whole scan.
  const withTimeout = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`${what} timed out after ${Math.round(ms / 1000)}s`); })]);
  const rand = (a, b) => a + Math.random() * (b - a);

  class Engine {
    constructor(hooks) {
      this.h = hooks; // { onLog, onStats, onSams, onWalmart, onResult, onState, onBlocked, getSettings, getSeen, markSeen }
      this.state = 'idle';
      this.tabs = {};
      this.opening = {};
      this.gate = {};
      this.cache = new Map();
      this.waiters = [];
      this.humanWait = false;
      this.urlTries = {};
      this.pools = {};
      this.groupId = null;
      this.pace = { sams: 1, walmart: 1, walmartB: 1, amazon: 1.4 };
      this.last = { sams: 0, walmart: 0, walmartB: 0, amazon: 0 };
      this.down = {};
      this.floor = {};
            this.stats = this.freshStats();
    }

    beat() { this.lastBeat = Date.now(); }

    freshStats() { return { reasons: {}, samsScanned: 0, walmartChecked: 0, matched: 0, profitable: 0, dropped: 0, keywordIndex: 0, keywordTotal: 0, keyword: '', category: '', startedAt: Date.now() }; }
    setState(s) { this.state = s; this.h.onState(s); }
    log(msg, level = 'info') { this.h.onLog({ t: Date.now(), msg, level }); }
    bump(k, n = 1) { this.stats[k] += n; this.h.onStats({ ...this.stats }); }

    // ---------- tab plumbing ----------
    // ---------- tab plumbing ----------
    tabKey(site, worker, ch) {
      const mode = this.h.getSettings().search.browseMode;
      const base = ch === 'B' ? 'walmartB' : 'walmart';
      return site === 'walmart' && mode === 'navigate' ? base + (worker || 0) : site === 'walmart' ? base + '0' : site;
    }

    // Dual channel (desktop app): Walmart is read through two separate browser profiles, each with its
    // own pace. Twice the Walmart speed, and if one channel gets a human check the other keeps scanning.
    dualOn() { return !!(SWF.isDesktop && this.h.getSettings().search.dualChannel); }
    pickChannel(worker, force) {
      if (force) return force;
      if (!this.dualOn()) return 'A';
      const pref = (worker || 0) % 2 ? 'B' : 'A', other = pref === 'A' ? 'B' : 'A';
      return this.down[pref] && !this.down[other] ? other : pref;
    }

    // A channel showed a human check while the other channel still works: keep scanning on the other one,
    // pop this window up for the person, and bring the channel back as soon as the check is completed.
    async watchChannel(ch, tabId, gk) {
      const S = this.h.getSettings().search;
      const label = ch === 'B' ? 'Walmart channel 2' : 'Walmart channel 1';
      if (S.onCheck === 'auto') {
        this.floor[gk] = Math.min(3, (this.floor[gk] || 1) + 0.5);
        this.log(`${label} showed a "Robot or human?" check — closing it in 10 s; the other channel keeps scanning.`, 'warn');
        await sleep(10000);
        try { await SWF.Platform.close(tabId); } catch (e) { /* ignore */ }
        for (const k of Object.keys(this.tabs)) if (this.tabs[k] === tabId) this.tabs[k] = null;
        this.chBreaks = (this.chBreaks || 0) + 1;
        const secs = Math.min(600, Math.max(10, Number(S.breakSec) || 10) * Math.pow(2, this.chBreaks - 1));
        const until = Date.now() + secs * 1000;
        while (Date.now() < until && this.state !== 'stopping' && this.state !== 'idle') await sleep(5000);
        this.pace[gk] = Math.max(this.pace[gk], (this.floor[gk] || 1) + 0.5);
        this.log(`${label} is back after ${Math.round(secs)} s.`, 'ok');
        this.down[ch] = false;
        return;
      }
      this.log(`${label} is showing a "Robot or human?" check — scanning continues on the other channel. Complete the check in the window that opened.`, 'warn');
      if (S.notify) this.notify(`${label} needs a human check`, 'The scan keeps running on the other channel. Complete the check in the window that just opened.');
      try { await SWF.Platform.show(tabId); } catch (e) { /* ignore */ }
      const started = Date.now();
      const coolMs = Math.max(1, Number(S.coolDownMin) || 10) * 60000;
      while (this.down[ch] && this.state !== 'stopping' && this.state !== 'idle') {
        await sleep(3000);
        let st = null;
        try { st = await withTimeout(SWF.Platform.call(tabId, '__swfIsBlocked', []), 15000, 'Page script'); } catch (e) { st = null; }
        if (st && !st.blocked && st.hasData) { this.log(`${label}: check completed — channel back in use.`, 'ok'); break; }
        if (Date.now() - started > coolMs) { this.log(`${label}: nobody completed the check — trying it again at a slower pace.`, 'warn'); break; }
      }
      try { if (SWF.Platform.hide) await SWF.Platform.hide(tabId); } catch (e) { /* ignore */ }
      this.pace[gk] = Math.max(this.pace[gk], 2);
      this.down[ch] = false;
    }

    async ensureTab(key) {
      const P = SWF.Platform;
      if (this.tabs[key] && await P.alive(this.tabs[key])) return this.tabs[key];
      this.tabs[key] = null;
      if (this.opening[key]) return this.opening[key];
      this.opening[key] = P.open(key).then((h) => {
        // Stop was pressed while this tab was opening: close it right away.
        if (this.state === 'stopping') { P.close(h); throw new Error('Scan stopped'); }
        this.tabs[key] = h; return h;
      });
      try { return await this.opening[key]; } finally { delete this.opening[key]; }
    }

    // Per-site rate limiter shared by all parallel workers (requests start at least `gap` apart).
    async pace_(site) {
      const prev = this.gate[site] || Promise.resolve();
      let release;
      this.gate[site] = new Promise((r) => { release = r; });
      await prev;
      try {
        const sp = SWF.SPEEDS[this.h.getSettings().search.speed] || SWF.SPEEDS.normal;
        let gap = rand(sp.min, sp.max) * this.pace[site];
        // Desktop app: eBay is read gently — one page at a time, 4–7 s apart — so eBay does not limit the app.
        if (SWF.isDesktop && site === 'ebay') gap = Math.max(gap, rand(4000, 7000) * Math.max(1, this.pace[site] / 1.6));
        const wait = this.last[site] + gap - Date.now();
        if (wait > 0) await this.sleepInterruptible(wait);
        this.last[site] = Date.now();
      } finally { release(); }
    }

    async sleepInterruptible(ms) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (this.state === 'stopping') return;
        await sleep(Math.min(200, end - Date.now()));
      }
    }

    // Load a page and read it. Uses a short-lived cache, handles human checks and retries.
    async page(site, url, kind, wantedId, attempt = 1, worker = 0, force = null) {
      if (this.state === 'stopping') return null;
      this.beat();
      const hit = this.cache.get(url);
      if (hit && Date.now() - hit.t < this.cacheTtl(kind)) { this.stats.cacheHits = (this.stats.cacheHits || 0) + 1; return hit.res; }
      if (this.meter) this.meter.push({ t: Date.now(), site });
      await this.checkpoint();
      if (this.state === 'stopping') return null;
      const ch = site === 'walmart' ? this.pickChannel(worker, force) : 'A';
      const gk = site === 'walmart' && ch === 'B' ? 'walmartB' : site;   // pace gate of this channel
      await this.pace_(gk);
      await this.checkpoint();
      if (this.state === 'stopping') return null;
      const key = this.tabKey(site, worker, ch);
      { let q = ''; try { const u = new URL(url); q = u.searchParams.get('q') || u.searchParams.get('k') || u.searchParams.get('keyword') || u.searchParams.get('_nkw') || u.searchParams.get('_ssn') || ''; } catch (e) { /* ignore */ }
        this.live({ type: 'page', site, kind, url, q }); }
      let tabId;
      try {
        const kp = this.kickP;
        tabId = await (kp ? Promise.race([this.ensureTab(key), kp.then(() => { throw new Error('Scan window did not open'); })]) : this.ensureTab(key));
      } catch (e) {
        if (this.state === 'stopping') return null;
        this.tabs[key] = null; delete this.opening[key];
        if (attempt < 2) return this.page(site, url, kind, wantedId, attempt + 1, worker);
        return { ok: false, error: e.message || String(e), items: [] };
      }
      // Desktop app: eBay pages are opened like a normal visit (the whole page loads) instead of background
      // requests — eBay accepts that from the app far better.
      const mode = SWF.isDesktop && site === 'ebay' ? 'navigate' : this.h.getSettings().search.browseMode;
      let res;
      const P = SWF.Platform;
      const home = site === 'sams' ? 'https://www.samsclub.com/' : site === 'amazon' ? 'https://www.amazon.com/' : site === 'ebay' ? 'https://www.ebay.com/' : 'https://www.walmart.com/';
      try {
        if (mode === 'fetch') {
          try {
            res = await this.untilStop(withTimeout(P.call(tabId, '__swfFetchPage', [url, kind, wantedId || null]), 45000, 'Page script'));
          } catch (e) {
            if (this.state === 'stopping') return null;
            // The helper page is on an error page — reload the site home page once, then continue.
            await P.navigate(tabId, home);
            res = await withTimeout(P.call(tabId, '__swfFetchPage', [url, kind, wantedId || null]), 45000, 'Page script');
          }
          if (res && res.blocked) {
            // Show the real page so the user can complete the check themselves.
            await P.navigate(tabId, url);
          }
        } else {
          await P.navigate(tabId, url);
          await sleep(rand(300, 700));
          res = await this.readTab(tabId, kind, wantedId);
          if (res && !res.ok && !res.blocked && !res.hasData) { await sleep(1500); res = await this.readTab(tabId, kind, wantedId); }
        }
      } catch (e) {
        res = { ok: false, error: e.message || String(e) };
      }

      if (this.state === 'stopping' || (res && res.stopped)) return null;
      if (res && res.limited) {
        if (this.state !== 'running' && this.state !== 'paused') return res;   // a test, not a scan
        const go = await this.ebayCool();
        if (!go) return null;
        return this.page(site, url, kind, wantedId, attempt, worker);
      }
      // eBay answered normally again: end any cool-down at once (eBay stays at the slower pace).
      if (site === 'ebay' && res && res.ok && this.ebLimitN) { this.ebLimitN = 0; this.coolUntil = 0; if (this.h.onLimit) this.h.onLimit(null); this.log('eBay is answering again — continuing.', 'ok'); }
      if (res && res.blocked) {
        this.okStreak = 0;
        this.pace[gk] = Math.min(4, this.pace[gk] * 1.8);
        const other = ch === 'A' ? 'B' : 'A';
        if (site === 'walmart' && this.dualOn() && !this.down[other]) {
          if (!this.down[ch]) { this.down[ch] = true; this.watchChannel(ch, tabId, gk); }
          this.stats.channelSwitches = (this.stats.channelSwitches || 0) + 1;
          return this.page(site, url, kind, wantedId, attempt, worker, other);
        }
        const ok = await this.waitForHuman(gk, tabId, url);
        if (ok === 'skip') return { ok: false, skipped: true, error: 'Skipped after repeated human checks', items: [] };
        if (!ok) return null;
        this.down = {};
        return this.page(site, url, kind, wantedId, attempt, worker);
      }
      if (!res || !res.ok) {
        this.pace[gk] = Math.min(4, this.pace[gk] * 1.3);
        if (res && res.skipped) return res;
        if (res && res.signin) return res;                 // eBay: signed out — handled by the eBay scan
        if (attempt < 2) { this.log(`${SITE_NAME(site)}: ${res && res.error ? res.error : 'page failed'} — retrying`, 'warn'); return this.page(site, url, kind, wantedId, attempt + 1, worker); }
        this.log(`${SITE_NAME(site)}: ${res && res.error ? res.error : 'page failed'} (${url})`, 'error');
        return res;
      }
      // Smooth run: speed up a little (never below 85% of the chosen speed); any problem slows down again.
      this.okStreak = (this.okStreak || 0) + 1;
      if (this.floor[gk] && this.okStreak % 30 === 0) this.floor[gk] = Math.max(1, this.floor[gk] - 0.5);   // 30 good pages in a row: speed back up
      this.pace[gk] = Math.max(this.floor[gk] || (this.okStreak > 25 ? 0.85 : 1), this.pace[gk] * 0.9);
      this.coolTries = 0;
      this.cache.set(url, { t: Date.now(), res, kind });
      if (this.cache.size > 3000) this.cache.delete(this.cache.keys().next().value);
      return res;
    }

    // Walmart pages are reused for `cacheHours` (also across scans); Sam's search pages for 30 minutes (prices change).
    cacheTtl(kind) {
      const h = Number(this.h.getSettings().search.cacheHours) || 0;
      if (/^ebay-sold/.test(kind || '')) return 6 * 3600000;            // eBay sold history changes slowly
      if (/^(walmart-item|amazon-item)/.test(kind || '')) return Math.max(h, 6) * 3600000;   // weight / seller pages
      return /^walmart/.test(kind || '') && h > 0 ? h * 3600000 : 30 * 60000;
    }

    // Saved between scans so repeat scans skip pages already read.
    exportCache() {
      const out = {}; let n = 0;
      const now = Date.now();
      for (const [url, e] of [...this.cache.entries()].reverse()) {
        if (!/^(walmart|ebay-sold|amazon-item)/.test(e.kind || '') || now - e.t > this.cacheTtl(e.kind) || !e.res || !e.res.ok) continue;
        const res = /search|sold/.test(e.kind) ? { ...e.res, items: (e.res.items || []).slice(0, 60) } : e.res;
        out[url] = { t: e.t, kind: e.kind, res };
        if (++n >= 2500) break;
      }
      return out;
    }
    importCache(obj) {
      if (!obj) return 0;
      const now = Date.now(); let n = 0;
      for (const url of Object.keys(obj)) { const e = obj[url]; if (e && e.res && now - e.t < this.cacheTtl(e.kind)) { this.cache.set(url, e); n++; } }
      return n;
    }

    readTab(tabId, kind, wantedId) {
      return this.untilStop(withTimeout(SWF.Platform.call(tabId, '__swfReadPage', [kind, wantedId || null]), 45000, 'Page script'));
    }

    // Human check (CAPTCHA): never solved or bypassed automatically.
    // While paused we watch the tab: as soon as the check is gone (completed by a person, or it
    // cleared by itself) the scan resumes on its own. If nobody completes it, we wait a cool-down
    // period and retry at a slower pace; after the last retry the scan stops and keeps all results.
    // Hands-free: close the page that shows the check, take a break (Walmart is asking us to slow down),
    // then open a fresh tab and continue with the very same product. Never solves or bypasses the check.
    // Hands-free: the page with the check is closed after 5 s and a fresh tab opens 10 s later, continuing
    // with the same product (up to 3 quick tries). If Walmart still asks, the check is shown to you once
    // (one press & hold usually lets the scan run fast again) — or, if you prefer, it keeps waiting by itself.
    // It never solves or bypasses the check.
    async handsFree(site, tabId, url) {
      const S = this.h.getSettings().search;
      const name = SITE_NAME(site);
      this.coolTries = (this.coolTries || 0) + 1;                 // consecutive, reset by any page that works
      const n = this.coolTries;
      this.urlTries[url] = (this.urlTries[url] || 0) + 1;
      this.stats.breaks = (this.stats.breaks || 0) + 1;
      const quick = Math.max(1, Number(S.quickRetries) || 3);
      const closeMs = Math.max(3, Number(S.closeSec) || 5) * 1000;
      this.floor[site] = Math.min(2.5, (this.floor[site] || 1) + 0.25);   // a little slower after each check
      this.pace[site] = Math.max(this.pace[site], this.floor[site]);
      this.okStreak = 0;

      if (n > quick && S.afterRetries !== 'wait') {
        this.log(`${name} still asks after ${quick} quick tries — showing you the check once. Press & hold it; the scan then continues by itself.`, 'warn');
        this.coolTries = 0;
        return this.askHuman(site, tabId, url);
      }
      if (this.urlTries[url] > quick + 1) {
        this.log('Skipping one product — its Walmart page kept showing the check.', 'warn');
        return 'skip';
      }
      this.log(`${name} showed a "Robot or human?" check — closing it in ${closeMs / 1000} s.`, 'warn');
      this.humanWait = true;
      this.setState('paused');
      await sleep(closeMs);
      try { await SWF.Platform.close(tabId); } catch (e) { /* already closed */ }
      for (const k of Object.keys(this.tabs)) if (this.tabs[k] === tabId) this.tabs[k] = null;
      const base = Math.max(5, Number(S.breakSec) || 10);
      const secs = n <= quick ? base : Math.min(180, base * Math.pow(2, n - quick));   // 'wait' mode grows after the quick tries
      const nice = secs < 90 ? `${Math.round(secs)} s` : `${Math.round(secs / 60)} min`;
      this.log(`Opening a fresh tab in ${nice} (try ${n}${n <= quick ? '/' + quick : ''}), continuing with the same product.`, 'warn');
      const until = Date.now() + secs * 1000;
      this.breakUntil = until;
      while (this.state === 'paused' && Date.now() < until) {
        await new Promise((r) => { this.waiters.push(r); sleep(1000).then(r); });
      }
      this.humanWait = false; this.breakUntil = 0;
      this.coolTries = n;
      if (this.state === 'paused') this.resume();
      return this.state !== 'stopping';
    }

    async waitForHuman(site, tabId, url) {
      if (this.state === 'paused' && this.humanWait) { await this.checkpoint(); return this.state !== 'stopping'; }
      const S = this.h.getSettings().search;
      if (S.onCheck === 'auto') return this.handsFree(site, tabId, url);
      return this.askHuman(site, tabId, url);
    }

    async askHuman(site, tabId, url) {
      const S = this.h.getSettings().search;
      this.humanWait = true;
      const name = SITE_NAME(site);
      this.blockCount = (this.blockCount || 0) + 1;
      this.log(`${name} is showing a "Robot or human?" check. Scan paused — it will continue by itself as soon as the check is completed.`, 'warn');
      this.setState('paused');
      this.h.onBlocked({ site, name, tabId, coolDownMin: S.coolDownMin });
      if (S.notify) this.notify(`${name} needs a human check`, `Complete it in the ${name} tab — the scan resumes automatically.`);
      try { await SWF.Platform.show(tabId); } catch (e) { /* ignore */ }

      const started = Date.now();
      const coolMs = Math.max(1, Number(S.coolDownMin) || 10) * 60000;
      while (this.state === 'paused' && this.humanWait) {
        await new Promise((r) => { this.waiters.push(r); sleep(2500).then(r); });
        if (this.state !== 'paused') break;                       // Resume / Stop pressed
        if (S.autoResume !== false) {
          let st = null;
          try {
            st = await withTimeout(SWF.Platform.call(tabId, '__swfIsBlocked', []), 15000, 'Page script');
          } catch (e) { st = null; }                               // page still loading
          if (st && !st.blocked && st.hasData) {
            this.log('Human check completed — resuming automatically.', 'ok');
            try { if (SWF.Platform.hide) await SWF.Platform.hide(tabId); } catch (e) { /* ignore */ }
            this.pace[site] = Math.max(this.pace[site], 2);        // continue a little slower
            this.resume();
            break;
          }
        }
        if (Date.now() - started > coolMs) {
          const maxTries = Number(S.coolDownTries) || 0;
          this.coolTries = (this.coolTries || 0) + 1;              // consecutive, reset by any success on this site
          this.urlTries[url] = (this.urlTries[url] || 0) + 1;
          if (this.coolTries <= maxTries + 1 && this.urlTries[url] > maxTries) {
            // This one page keeps asking, but the site works otherwise: skip the item and move on.
            this.log(`Skipping one product — its Walmart page kept asking for a human check.`, 'warn');
            this.pace[site] = 4;
            this.humanWait = false;
            this.resume();
            return 'skip';
          }
          if (this.coolTries > maxTries + 1) {
            this.log(`${name} check was not completed after ${this.coolTries - 1} cool-down retries — stopping. All results found so far are saved.`, 'error');
            if (S.notify) this.notify('Scan stopped', `${name} kept asking for a human check. Results found so far are saved.`);
            this.humanWait = false;
            this.stop();
            return false;
          }
          this.log(`Nobody completed the check for ${S.coolDownMin} min — retrying at a slower pace (cool-down ${this.coolTries}/${S.coolDownTries}).`, 'warn');
          this.pace[site] = 4;
          this.resume();
          break;
        }
      }
      this.humanWait = false;
      await this.checkpoint();
      return this.state !== 'stopping';
    }

    notify(title, message) {
      try { SWF.Platform.notify(title, message); } catch (e) { /* optional */ }
    }

    async checkpoint() {
      while (this.state === 'paused') {
        await new Promise((r) => { this.waiters.push(r); sleep(800).then(r); });
      }
    }
    wake() { const w = this.waiters; this.waiters = []; w.forEach((r) => r()); }

    pause() { if (this.state === 'running') { this.setState('paused'); this.log('Paused.'); } }
    resume() { if (this.state === 'paused') { this.setState('running'); this.log('Resumed.'); this.wake(); } }
    // Stop: everything stops now and every browser tab the scan opened is closed at once.
    stop() {
      if (this.state === 'running' || this.state === 'paused') {
        this.setState('stopping');
        this.humanWait = false; this.breakUntil = 0;
        this.log('Stopping — closing the scan browsers…');
        if (this._stopR) this._stopR();
        this.wake();
        this.closeAll();
      }
    }
    // Live view: what is being searched right now.
    live(ev) { try { if (this.h.onLive) this.h.onLive({ t: Date.now(), ...ev }); } catch (e) { /* UI only */ } }

    // Anything waiting on a page gives up the moment Stop is pressed.
    armStop() { this.stopP = new Promise((r) => { this._stopR = r; }); }
    untilStop(p) {
      const race = [p];
      if (this.stopP) race.push(this.stopP.then(() => ({ ok: false, stopped: true, items: [], error: 'Stopped' })));
      if (this.kickP) race.push(this.kickP.then(() => ({ ok: false, kicked: true, items: [], error: 'Page did not answer' })));
      return race.length > 1 ? Promise.race(race) : p;
    }
    // Watchdog: if nothing at all moves for 75 s (a browser call hung), every waiting page gives up,
    // the scan window is reopened and the scan carries on by itself — it never sits frozen.
    // eBay answered "Error Page" (it is limiting this browser). Every eBay request waits for one shared
    // cool-down (1.5 → 4 → 8 → 15 min), eBay is read more slowly afterwards, then the same page is tried again.
    // Other work keeps going. After 5 cool-downs in a row the scan stops and keeps every result.
    ebayCool() {
      if (this.coolP) return this.coolP;
      this.ebLimitN = (this.ebLimitN || 0) + 1;
      const n = this.ebLimitN;
      const mins = [1.5, 4, 8, 15, 15][Math.min(4, n - 1)];
      this.pace.ebay = Math.min(6, Math.max(2, (this.pace.ebay || 1) * 1.6));
      this.floor.ebay = Math.max(this.floor.ebay || 1, 2);
      if (n > 5) {
        this.log('eBay kept limiting searches after 5 cool-downs — stopping. Every result found so far is saved. Try again in an hour, at a slower speed.', 'error');
        if (this.h.onLimit) this.h.onLimit({ stopped: true });
        this.stop();
        return Promise.resolve(false);
      }
      const until = Date.now() + mins * 60000;
      this.log(`eBay is limiting searches from this browser ("Error Page"). Waiting ${mins} min, then continuing more slowly (cool-down ${n}/5).`, 'warn');
      if (this.h.onLimit) this.h.onLimit({ until, n });
      this.coolWait = true;
      const p = (async () => {
        await sleep(0);
        this.coolUntil = until;
        while (Date.now() < this.coolUntil && this.state !== 'stopping' && this.state !== 'idle') { await sleep(1000); this.beat(); }
        this.coolWait = false;
        if (this.coolP === p) this.coolP = null;
        return this.state !== 'stopping' && this.state !== 'idle';
      })();
      this.coolP = p;
      return p;
    }
    armKick() { this.kickP = new Promise((r) => { this._kickR = r; }); }
    async watchdog() {
      if (this._watching) return;
      this._watching = true;
      this.armKick();
      this.kicks = 0;
      while (this.state !== 'idle') {
        await sleep(5000);
        if (this.state !== 'running' || this.humanWait || this.coolWait) { this.beat(); continue; }
        if (Date.now() - (this.lastBeat || Date.now()) > 75000) {
          this.kicks++;
          this.log('Nothing answered for 75 s — reopening the scan window and carrying on.', 'warn');
          const k = this._kickR; this.armKick(); if (k) k();
          this.gate = {};
          try { await this.closeAll(); } catch (e) { /* ignore */ }
          this.beat();
        }
      }
      this._watching = false;
    }
    async closeAll() {
      const ids = Object.values(this.tabs).filter(Boolean);
      this.tabs = {};
      await Promise.all(ids.map((h) => Promise.resolve(SWF.Platform.close(h)).catch(() => {})));
      try { if (SWF.Platform.closeAll) await SWF.Platform.closeAll(); } catch (e) { /* ignore */ }
    }

    async closeTabs() { return this.closeAll(); }

    buildQueue(S) {
      const q = [];
      const custom = (S.search.customKeywords || '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
      for (const kw of custom) q.push({ keyword: kw, category: 'Custom', referral: null });
      for (const id of S.search.categories) {
        const c = SWF.CATEGORIES.find((x) => x.id === id);
        if (c) for (const kw of c.keywords) q.push({ keyword: kw, category: c.label, referral: c.referral, catId: c.id });
      }
      return q;
    }

    // Run fn over items with `n` parallel workers; stops early on stop / target reached.
    async pool(items, n, fn, done) {
      let i = 0;
      const worker = async (w) => {
        while (i < items.length && this.state !== 'stopping' && !done()) {
          const it = items[i++];
          try { await fn(it, w); } catch (e) { this.log('Item error: ' + (e && e.message ? e.message : e), 'error'); }
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, n) }, (_, w) => worker(w)));
    }

    // ---------- main loop ----------
    async run() {
      if (this.state === 'running') return;
      const S = this.h.getSettings();
      this.stats = this.freshStats();
      this.pace = { sams: 1, walmart: 1, walmartB: 1, amazon: 1.4 };
      this.last = { sams: 0, walmart: 0, walmartB: 0, amazon: 0 };
      this.down = {};
      this.floor = {};
      this.armStop();
      this.setState('running');
      this.beat();
      this.aiCalls = 0; this.aiStopLogged = false; this.aiErrCount = 0; SWF.AI.reset();
      if (SWF.AI.ready(S.ai)) { const c = SWF.AI.cfgOf(S.ai, S.ai.provider); this.log(`AI assistant on — ${c.P.label}, ${c.model}${S.ai.backup ? ' (backup: ' + SWF.AI.PROVIDERS[S.ai.backup].label + ')' : ''}, mode: ${S.ai.mode}.`); }
      try { await SWF.Platform.keepAwake(); } catch (e) { /* ignore */ }
      this.meter = [];
      clearInterval(this.speedTimer);
      let lastChecked = 0;
      this.speedTimer = setInterval(() => {
        if (this.state !== 'running') return;
        const now = Date.now(); this.meter = this.meter.filter((m) => now - m.t < 60000);
        const wm = this.meter.filter((m) => m.site === 'walmart').length, sm = this.meter.length - wm;
        const items = this.stats.walmartChecked - lastChecked; lastChecked = this.stats.walmartChecked;
        const slow = Math.max(this.pace.walmart, this.floor.walmart || 1);
        this.log(`Speed: ${items} products checked in the last minute · ${wm} Walmart + ${sm} Sam's pages · saved pages used ${this.stats.cacheHits || 0} · smart skips ${this.stats.smartSkips || 0}${slow > 1.2 ? ` · slowed ×${slow.toFixed(1)} after checks` : ''}`);
      }, 60000);
      clearInterval(this.watch);
      this.watch = setInterval(() => {
        if (this.state === 'running' && Date.now() - this.lastBeat > 150000) {
          this.log('No activity for 2.5 min — a page did not answer; it will time out and the scan continues.', 'warn');
          this.beat();
        }
      }, 30000);
      const queue = this.buildQueue(S);
      const wins = (this.h.keywordWins && this.h.keywordWins()) || {};
      if (Object.keys(wins).length) {
        const scoreKw = (j) => { const w = wins[j.keyword.toLowerCase()]; return w ? (w.wins * 10 + 1) / (w.tried + 3) : 0.2; };
        queue.sort((a, b) => scoreKw(b) - scoreKw(a));
        const top = queue.filter((j) => wins[j.keyword.toLowerCase()] && wins[j.keyword.toLowerCase()].wins).length;
        if (top) this.log(`Learning from your history: ${top} keyword${top > 1 ? 's' : ''} that found profitable products before go first.`);
      }
      this.stats.keywordTotal = queue.length;
      this.h.onStats({ ...this.stats });
      if (!queue.length) { this.log('Pick at least one category or type a keyword.', 'warn'); this.setState('idle'); return; }
      let P = Math.max(1, Math.min(4, parseInt(S.search.parallel, 10) || 1));
      if (this.dualOn()) { P = Math.min(6, Math.max(4, P * 2)); this.log('Dual channel on — Walmart is read through two separate browser profiles at the same time.'); }
      this.log(`Scan started — ${queue.length} Sam's Club searches, ${P} parallel Walmart check${P > 1 ? 's' : ''}, target ${S.search.resultsTarget} profitable products.`);
      const seenThisRun = new Set();
      const targetHit = () => this.stats.profitable >= S.search.resultsTarget;
      const samsUrl = (kw, pg) => S.advanced.samsSearchUrl.replace('{q}', encodeURIComponent(kw)).replace('{page}', pg);
      const maxPages = Math.max(1, S.search.pagesPerKeyword);

      try {
        outer:
        for (let qi = 0; qi < queue.length; qi++) {
          const job = queue[qi];
          Object.assign(this.stats, { keywordIndex: qi + 1, keyword: job.keyword, category: job.category });
          this.h.onStats({ ...this.stats });
          let pending = this.page('sams', samsUrl(job.keyword, 1), 'sams-search');
          for (let page = 1; page <= maxPages; page++) {
            if (this.state === 'stopping') break outer;
            const res = await pending;
            pending = null;
            if (!res || !res.ok || !res.items.length) break;
            const lastPage = page >= maxPages || (res.totalPages && page >= res.totalPages);
            // Read the next Sam's page while Walmart checks run.
            if (!lastPage) pending = this.page('sams', samsUrl(job.keyword, page + 1), 'sams-search');
            // Load the Walmart results for the same keyword once — many items match from this pool.
            if (page === 1 && (S.search.poolSearch || S.search.depth === 'quick') && !this.pools[job.keyword]) {
              const pool = new Map();
              const pages = Math.max(1, Math.min(5, Number(S.search.poolPages) || 1));
              const reqs = [];
              for (let pp = 1; pp <= pages; pp++) {
                const u = S.advanced.walmartSearchUrl.replace('{q}', encodeURIComponent(job.keyword)) + (pp > 1 ? `&page=${pp}` : '');
                reqs.push(this.page('walmart', u, 'walmart-search').then((pr) => { if (pr && pr.ok) pr.items.forEach((w) => pool.set(w.id, w)); }));
              }
              await Promise.all(reqs);
              this.pools[job.keyword] = [...pool.values()];
            }
            // Check the most promising items first: national brands, in the buy range, most reviews.
            // Sam's Instant Savings first: a lower buy price is the fastest way to a profitable match.
            const rank = (it) => (it.wasPrice ? 700 : it.isDeal ? 300 : 0) + (S.search.mode !== 'same' && (Match.packCount(it.name) || 0) >= 2 ? 600 : 0) + (it.price >= S.filters.samsMin && it.price <= S.filters.samsMax ? 1000 : 0) - (/member'?s\s*mark/i.test(it.name) ? 500 : 0) + Math.min(400, it.reviews || 0);
            const todo = res.items.filter((it) => !seenThisRun.has(it.id) && seenThisRun.add(it.id)).sort((a, b) => rank(b) - rank(a));
            await this.pool(todo, P, (it, w) => this.processItem(it, job, S, w), targetHit);
            if (targetHit()) { this.log(`Target reached: ${this.stats.profitable} profitable products.`, 'ok'); break outer; }
            if (lastPage) break;
          }
        }
      } catch (e) {
        this.log('Unexpected error: ' + (e && e.message ? e.message : e), 'error');
      }
      const mins = ((Date.now() - this.stats.startedAt) / 60000).toFixed(1);
      this.log(`Scan finished in ${mins} min — ${this.stats.samsScanned} Sam's items, ${this.stats.walmartChecked} Walmart checks, ${this.stats.profitable} profitable.`, 'ok');
      clearInterval(this.watch);
      clearInterval(this.speedTimer);
      const stopped = this.state === 'stopping';
      await this.closeAll();
      if (stopped) this.log('Stopped — scan browsers closed. Results are saved.', 'ok');
      if (this.h.onRunEnd) this.h.onRunEnd({ startedAt: this.stats.startedAt, endedAt: Date.now(), stats: { ...this.stats }, keywords: queue.map((q) => q.keyword), categories: [...new Set(queue.map((q) => q.category))], preset: S.preset || '', filters: { ...S.filters } });
      this.setState('idle');
      if (S.search.notify) this.notify('Scan finished', `${this.stats.profitable} profitable products found.`);
      this.h.onFinish && this.h.onFinish({ ...this.stats });
    }

    aiOn(S) { const A = S.ai || {}; return !!(SWF.AI.ready(A) && this.aiCalls < (Number(A.maxCalls) || 300)); }
    async aiCheck(sams, wm, split, N, S) {
      this.aiCalls++;
      try { const r = await this.untilStop(SWF.AI.verify({ sams, wm, split, N }, S.ai)); if (!r || r.stopped) return null; r.wmId = wm.id; this.stats.aiChecks = (this.stats.aiChecks || 0) + 1; return r; }
      catch (e) { this.aiErr(e); return null; }
    }
    aiErr(e) {
      const m = e && e.message ? e.message : String(e);
      if (!SWF.AI.ready(this.h.getSettings().ai)) { if (!this.aiStopLogged) { this.aiStopLogged = true; this.log('AI turned off for this scan: ' + m, 'error'); this.h.onAiError && this.h.onAiError(m); } }
      else if ((this.aiErrCount = (this.aiErrCount || 0) + 1) <= 3) this.log('AI: ' + m + ' — continuing without AI for this item.', 'warn');
    }

    tally(reason) {
      const key = String(reason || 'Other')
        .replace(/^No reliable match.*/, 'No matching product on Walmart')
        .replace(/^Walmart price .*outside.*/, 'Walmart price outside range')
        .replace(/^Below minimum profit.*/, 'Not enough profit')
        .replace(/^Profit .*/, 'Not enough profit').replace(/^ROI .*/, 'ROI too low')
        .replace(/^Only \d+ Walmart reviews.*|^Reviews .*/, 'Too few Walmart reviews')
        .replace(/^Sales ~.*/, 'Monthly sales too low').replace(/^Weight .*/, 'Too heavy')
        .replace(/^\d+ seller.*|^\d+ sellers.*/, 'Seller count outside range')
        .replace(/^Excluded word.*/, 'Excluded word').replace(/^Walmart\.com sells.*/, 'Walmart.com sells it').replace(/^Different flavor.*/, 'Different flavor / variant').replace(/^No single-unit listing.*/, 'No single-unit listing on Walmart').replace(/^AI: not the same.*/, 'AI: not the same product').replace(/^AI: units.*/, 'AI: not labeled for individual sale').replace(/^Listing risk blocked.*/, 'Prohibited / avoided brand').replace(/^Listing risk (high|medium).*/, 'Listing risk too high (brand / approval)').replace(/^Walmart spec.*/, 'Size / count differs (Walmart spec)');
      this.stats.reasons[key] = (this.stats.reasons[key] || 0) + 1;
    }

    record(sams, wm, ok, reason, extra) {
      if (!this.h.onCheck) return;
      this.h.onCheck({
        t: Date.now(), ok, reason, keyword: this.stats.keyword,
        sams: { id: sams.id, name: sams.name, price: sams.price, url: sams.url || `https://www.samsclub.com/ip/${sams.id}`, image: sams.image },
        wm: wm ? { id: wm.id, name: wm.name, price: wm.price, url: `https://www.walmart.com/ip/${wm.id}`, image: wm.image, reviews: wm.reviews || 0 } : null,
        ...(extra || {})
      });
    }

    drop(sams, reason, wm) {
      this.tally(reason);
      this.record(sams, wm, false, reason);
      this.bump('dropped');
      this.h.onWalmart({ sams, wm, ok: false, reason });
    }

    async processItem(it, job, S, worker = 0) {
      const F = S.filters;
      if (!it.url) it.url = `https://www.samsclub.com/ip/${it.id}`;
      this.bump('samsScanned');
      this.h.onSams(it);
      const mode = S.search.mode || 'same';
      const N = Match.packCount(it.name);
      const isPack = N && N >= Math.max(2, F.minPack || 2) && N <= (F.maxPack || 48);

      // 1) Sam's Club pre-filters (no Walmart request needed)
      const ex = (F.excludeWords || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
      const hit = ex.find((w) => it.name.toLowerCase().includes(w));
      if (hit) return this.drop(it, `Excluded word: "${hit}"`);
      if (it.outOfStock) return this.drop(it, "Out of stock on Sam's Club");
      if (F.shipOnlyOnSams && it.shippingUnavailable) return this.drop(it, "Not available for shipping on Sam's Club");
      if (S.search.skipPrivateLabel && /member'?s\s*mark/i.test(it.name)) { this.tally("Sam's own brand (Member's Mark)"); this.bump('dropped'); return; }
      const early = SWF.Risk.assess({ sams: it, wm: {}, categoryId: job.catId }, S);
      if (early.level === 'blocked') return this.drop(it, 'Listing risk blocked: ' + early.items.find((x) => x.sev === 'block').text);
      const seen = this.h.getSeen(it.id);
      if (seen && S.search.skipSeenDays > 0 && Date.now() - seen < S.search.skipSeenDays * 86400000) { this.tally('Already checked recently'); this.bump('dropped'); return; }

      const sameOk = it.price >= F.samsMin && it.price <= F.samsMax;
      const splitOk = isPack && it.price <= (F.samsPackMax || 80) && (it.price / N) <= F.samsMax;
      const tries = [];
      if ((mode === 'same' || mode === 'both' || mode === 'all') && sameOk) tries.push('same');
      if ((mode === 'split' || mode === 'both' || mode === 'all') && splitOk) tries.push('split');
      if (mode === 'all' && sameOk) tries.push('bundle');
      if (!tries.length) {
        if (mode === 'split' && !isPack) { this.tally("Not a multi-pack on Sam's Club"); this.bump('dropped'); return; }
        this.tally(mode === 'split' ? "Sam's pack price outside range" : "Sam's price outside buy range"); this.bump('dropped'); return;
      }

      let last = null;
      for (const variant of tries) {
        if (this.state === 'stopping') return;
        const r = await this.evaluate(it, job, S, worker, variant, N);
        if (!r) return;                       // stopped
        if (r.passed) return;                 // profitable — recorded inside
        if (!last || !/No Walmart results|No single-unit listing|No multi-pack listing/.test(r.reason)) last = r;
      }
      this.h.markSeen(it.id);
      this.bump('walmartChecked');
      if (last) this.drop(it, last.reason, last.wm);
    }

    // One attempt: 'same' = identical pack on both sites; 'split' = Sam's multi-pack sold as single units on Walmart.
    async evaluate(it, job, S, worker, variant, N) {
      const F = S.filters;
      const split = variant === 'split';
      const bundle = variant === 'bundle';
      // What we look for on Walmart: the same item, one unit of the Sam's pack, or a 2–6 pack of the Sam's item.
      const subject = split || bundle ? { ...it, name: Match.singleTitle(it.name) } : it;
      const filt = (arr) => {
        if (split) return arr.filter((w) => Match.unitsPerSale(w.name, N) !== null);
        if (bundle) return arr.map((w) => { const j = Match.bundleUnits(w.name, it.name); return j ? { ...w, name: Match.singleTitle(w.name), _orig: w, _j: j } : null; }).filter(Boolean);
        return arr;
      };
      const unwrap = (b) => {
        if (!b || !bundle) return b;
        const fix = (x) => (x && x.item && x.item._orig ? { ...x, item: { ...x.item._orig, _j: x.item._j } } : x);
        const out = fix(b); if (out && out.near) out.near = fix(out.near);
        return out;
      };

      // 2) Match on Walmart — keyword pool first (no extra request), then a search for this product.
      let best = null;
      const pool = this.pools[job.keyword];
      let poolNear = 0;
      if (S.search.poolSearch && pool && pool.length) {
        const brand = Match.norm(it.brand || it.name).split(' ')[0];
        const near = pool.filter((w) => brand.length > 2 && Match.norm(w.name).includes(brand));
        poolNear = near.length;
        if (near.length) {
          const b = unwrap(await Match.pickBest(subject, filt(near), F));
          if (b.item && b.result.score >= Math.max(80, F.matchMin)) best = b;
        }
      }
      // Smart depth: search Walmart for a single product only when it is worth it (deal, real demand,
      // a near match in the keyword results, or a multi-pack); everything else uses the keyword results.
      const promising = it.isDeal || (it.reviews || 0) >= 150 || poolNear > 0 || (S.search.mode !== 'same' && (Match.packCount(it.name) || 0) >= 2);
      if (!best && S.search.depth === 'smart' && !promising) {
        best = { item: null, reason: 'Not in the keyword results (Smart depth skipped a low-demand item)' };
        this.stats.smartSkips = (this.stats.smartSkips || 0) + 1;
      }
      // Same / split / bundle reuse one Walmart search for this product instead of searching 3 times.
      if (!best && (split || bundle) && it._cands) {
        const c = filt(it._cands);
        if (c.length) { const b = unwrap(await Match.pickBest(subject, c, F)); if (b.item) best = b; }
        if (!best && bundle) best = { item: null, reason: 'No multi-pack listing on Walmart' };
      }
      if (!best && S.search.depth === 'quick') {
        // Quick mode: only the keyword pool is used — much faster, finds the obvious matches.
        const brand = Match.norm(it.brand || it.name).split(' ')[0];
        const near = (pool || []).filter((w) => brand.length > 2 && Match.norm(w.name).includes(brand));
        best = near.length ? unwrap(await Match.pickBest(subject, filt(near), F)) : { item: null, reason: 'Not in the keyword results (Quick mode)' };
        this.stats.quickChecks = (this.stats.quickChecks || 0) + 1;
      }
      if (!best) {
        const q = Match.searchQuery(subject.name) + (bundle ? ' 2 pack' : '');
        const sres = await this.page('walmart', S.advanced.walmartSearchUrl.replace('{q}', encodeURIComponent(q)), 'walmart-search', null, 1, worker);
        if (this.state === 'stopping' || !sres) return null;
        if (!sres.ok) return { passed: false, reason: 'Walmart search failed' };
        let cands = sres.items.slice(0, Math.max(1, S.search.walmartCandidates));
        if (!split && !bundle) it._cands = sres.items.slice(0, 20);
        cands = filt(cands);
        best = cands.length ? unwrap(await Match.pickBest(subject, cands, F)) : { item: null, reason: bundle ? 'No multi-pack listing on Walmart' : 'No Walmart results' };
        // Claude: better search words when nothing usable was found
        if (!best.item && !best.near && !bundle && this.aiOn(S) && S.ai.rewriteSearch) {
          this.aiCalls++;
          const q2 = await SWF.AI.rewriteQuery(it.name, split, S.ai).catch((e) => { this.aiErr(e); return null; });
          if (q2 && q2.toLowerCase() !== q.toLowerCase()) {
            const s2 = await this.page('walmart', S.advanced.walmartSearchUrl.replace('{q}', encodeURIComponent(q2)), 'walmart-search', null, 1, worker);
            if (this.state === 'stopping' || !s2) return null;
            if (s2.ok) {
              let c2 = s2.items.slice(0, Math.max(1, S.search.walmartCandidates));
              if (split) c2 = c2.filter((w) => Match.unitsPerSale(w.name, N) !== null);
              const b2 = await Match.pickBest(subject, c2, F);
              if (b2.item || b2.near) { best = b2; this.stats.aiSearch = (this.stats.aiSearch || 0) + 1; }
            }
          }
        }
      } else this.stats.poolHits = (this.stats.poolHits || 0) + 1;

      // Claude second opinion on unsure matches
      let ai = null;
      const A = S.ai || {};
      if (this.aiOn(S) && A.mode !== 'final') {
        if (!best.item && best.near) {
          ai = await this.aiCheck(it, best.near.item, split, N, S);
          if (ai && ai.same && ai.confidence >= 80) { best = { item: best.near.item, result: { ...best.near.result, aiRescued: true } }; this.stats.aiRescued = (this.stats.aiRescued || 0) + 1; }
        } else if (best.item && (A.mode === 'all' || best.result.score < 85)) {
          ai = await this.aiCheck(it, best.item, split, N, S);
          if (ai && !ai.same && ai.confidence >= 70) return { passed: false, wm: best.item, reason: `AI: not the same product — ${ai.reason}` };
        }
      }
      if (!best.item && bundle) return { passed: false, reason: 'No multi-pack listing on Walmart' };
      if (!best.item) return { passed: false, reason: split ? (/No Walmart results/.test(best.reason) ? 'No single-unit listing on Walmart' : best.reason.replace('No reliable match', 'No single-unit listing')) : best.reason };

      let wm = { ...best.item, url: `https://www.walmart.com/ip/${best.item.id}` };
      const match = best.result;
      // Units in one Walmart sale (1 for a single, k for a smaller pack) and cost of those units.
      const k = split ? (Match.unitsPerSale(wm.name, N) || 1) : null;
      const J = bundle ? (best.item._j || Match.bundleUnits(wm.name, it.name) || 2) : null;
      const buy = split ? it.price / N * k : bundle ? it.price * J : it.price;
      const bundleInfo = bundle ? { j: J, unitPrice: it.price, buyPerSale: buy } : null;
      const splitInfo = split ? { N, k, packPrice: it.price, unitCost: it.price / N, buyPerSale: buy, salesPerPack: N / k } : null;

      // 3) Quick price screen before opening the item page
      if (wm.price < F.walmartMin || wm.price > F.walmartMax) return { passed: false, wm, reason: `Walmart price $${wm.price.toFixed(2)} outside $${F.walmartMin}–$${F.walmartMax}` };
      const group0 = job.referral || 'default';
      const optimistic = ['grocery', 'beauty_health', 'baby', group0]
        .map((grp) => Fees.calc({ buy, sell: wm.price, weightLb: 0.5, weightSource: 'screen', group: grp }, S.costs))
        .reduce((a, b) => (b.profit > a.profit ? b : a));
      if (optimistic.profit < F.minProfit) return { passed: false, wm, reason: `Below minimum profit even at lightest weight ($${optimistic.profit.toFixed(2)})` };
      if (wm.reviews && wm.reviews < F.minReviews && F.minReviews > 0) return { passed: false, wm, reason: `Only ${wm.reviews} Walmart reviews (min ${F.minReviews})` };
      const sb0 = soldByFail(wm, F);
      if (sb0) return { passed: false, wm, reason: sb0 };
      // Brand protection before opening the item page (risk only grows with more details, so this is safe to decide now)
      const risk0 = SWF.Risk.assess({ sams: it, wm, split, categoryId: job.catId }, S);
      if (!SWF.Risk.allowed(risk0.level, (S.compliance || {}).maxRisk)) {
        const w0 = risk0.items.find((x) => x.sev === 'block') || risk0.items.find((x) => x.sev === 'high') || risk0.items.find((x) => x.sev === 'medium');
        this.stats.earlySkips = (this.stats.earlySkips || 0) + 1;
        return { passed: false, wm, reason: `Listing risk ${risk0.level}: ${w0 ? w0.text : ''}` };
      }

      // 4) Walmart item page — sellers, weight, category, reviews, sales signal
      const ires = await this.page('walmart', S.advanced.walmartItemUrl.replace('{id}', wm.id), 'walmart-item', wm.id, 1, worker);
      if (this.state === 'stopping' || !ires) return null;
      if (ires.ok && ires.product) {
        const p = { ...ires.product };
        if (!p.reviews) delete p.reviews;
        if (!p.price) delete p.price;
        wm = { ...wm, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== null && v !== '' && v !== undefined)) };
        wm.url = `https://www.walmart.com/ip/${wm.id}`;
      } else {
        this.log(`Walmart item page unreadable for ${wm.id} — using search data only.`, 'warn');
      }
      this.bump('matched');

      // 5) Profit with real weight + category
      const group = wm.categoryPath ? Fees.referralGroupFromPath(wm.categoryPath, group0) : group0;
      const calc = Fees.calc({ buy, sell: wm.price, weightLb: wm.weightLb, weightSource: 'walmart', group }, S.costs);

      // 6) Picture similarity + Walmart spec re-check
      const ic = match.checks.image;
      const image = { sim: match.checks.imageSim ?? null, label: ic === 'match' ? 'similar' : ic === 'possible' ? 'possible' : ic === 'diff' ? 'different' : 'unverified' };
      const spec = split || bundle ? { conflict: '', confirmed: [] } : Match.verifySpecs(it, wm, F);
      if (split && wm.specCount && wm.specCount > 1 && wm.specCount !== k) spec.conflict = `Walmart listing is a ${wm.specCount}-pack, not ${k === 1 ? 'a single' : 'a ' + k + '-pack'}`;
      if (spec.confirmed.includes('count') && match.checks.count !== 'match') match.checks.count = 'match';
      if (spec.confirmed.includes('size') && match.checks.size !== 'match') match.checks.size = 'match';

      // 7) All filters
      const fails = [];
      const flags = [];
      if (spec.conflict) fails.push(spec.conflict);
      if (calc.tooHeavy) fails.push('Over 50 lb');
      if (wm.weightLb && wm.weightLb > F.maxWeightLb) fails.push(`Weight ${wm.weightLb.toFixed(2)} lb > ${F.maxWeightLb} lb`);
      if (!calc.weightKnown) flags.push(`Weight not found — used ${S.costs.fallbackWeightLb} lb`);
      if (F.minReviews > 0 && (wm.reviews || 0) < F.minReviews) fails.push(`Reviews ${wm.reviews || 0} < ${F.minReviews}`);
      if (F.minRating > 0 && wm.rating && wm.rating < F.minRating) fails.push(`Rating ${wm.rating} < ${F.minRating}`);
      const sb1 = soldByFail(wm, F);
      if (sb1) fails.push(sb1);
      if (wm.sellerCount !== null && wm.sellerCount !== undefined) {
        if (wm.sellerCount < F.minSellers) fails.push(`${wm.sellerCount} seller(s) < ${F.minSellers}`);
        if (wm.sellerCount > F.maxSellers) fails.push(`${wm.sellerCount} sellers > ${F.maxSellers}`);
      } else flags.push('Seller count not shown');
      const monthly = wm.sales ? wm.sales.monthly : null;
      if (F.minMonthlySales > 0) {
        if (monthly !== null && monthly < F.minMonthlySales) fails.push(`Sales ~${monthly}/mo < ${F.minMonthlySales}`);
        if (monthly === null) { if (F.unknownSales === 'drop') fails.push('Monthly sales not shown by Walmart'); else flags.push('Monthly sales not shown — verify'); }
      }
      if (calc.profit < F.minProfit) fails.push(`Profit $${calc.profit.toFixed(2)} < $${F.minProfit}`);
      if (calc.roi < F.minROI) fails.push(`ROI ${calc.roi}% < ${F.minROI}%`);
      if (image.label === 'different') flags.push(`Pictures only ${image.sim}% alike — compare manually`);
      if (image.label === 'unverified') flags.push('Picture could not be compared');
      if (/member'?s mark/i.test(it.name)) flags.push("Member's Mark is Sam's private label — check brand rules on Walmart");
      if (split) {
        flags.push(`Bulk split: 1 Sam's pack (${N}) = ${N / k} Walmart sale${N / k > 1 ? 's' : ''} of ${k === 1 ? '1 unit' : k + ' units'}`);
        flags.push('Check each unit has its own barcode/label and is not marked "not for individual sale"');
        if (N % k) flags.push(`Pack of ${N} does not divide evenly into ${k}s — ${N % k} unit(s) left over`);
      } else if (match.checks.sizeNote === 'each-vs-total') flags.push('Size may be per-item on one site and total on the other — verify');
      else if (match.checks.count === 'partial' || match.checks.size === 'partial') flags.push('Size or piece count shown on one site only — verify');
      if (bundle) flags.push(`Bundle: buy ${J} × this Sam's item for one Walmart ${J}-pack sale — pack them together and label as the listing shows`);
      if (wm.variantCount > 1) flags.push('Walmart listing has variations — pick the right one');

      // 8) Claude final check on products that would pass
      if (!fails.length && this.aiOn(S) && A.mode !== 'all' && (!ai || ai.wmId !== wm.id)) ai = await this.aiCheck(it, wm, split, N, S);
      if (ai) {
        if (!ai.same && ai.confidence >= 70) fails.push(`AI: not the same product — ${ai.reason}`);
        else if (ai.same) flags.push(`AI: same product (${ai.confidence}% sure) — ${ai.reason}`);
        if (split && ai.individualSale === 'no') fails.push('AI: units do not look labeled for individual sale');
        if (split && ai.unitsPerListing && ai.unitsPerListing !== k) flags.push(`AI thinks the Walmart listing has ${ai.unitsPerListing} units (expected ${k})`);
      }

      // 9) Listing safety: Walmart category approvals, prohibited items, brand-complaint risk
      const risk = SWF.Risk.assess({ sams: it, wm, split, categoryId: job.catId, calc, aiCategory: ai ? ai.category : null }, S);
      if (!SWF.Risk.allowed(risk.level, (S.compliance || {}).maxRisk)) {
        const worst = risk.items.find((x) => x.sev === 'block') || risk.items.find((x) => x.sev === 'high') || risk.items.find((x) => x.sev === 'medium');
        fails.push(`Listing risk ${risk.level}: ${worst ? worst.text : ''}`);
      }

      // Profit if the Sam's Instant Savings ends (buy at the regular price)
      let dealProfit = null;
      if (it.wasPrice && it.price) {
        const regBuy = buy * (it.wasPrice / it.price);
        dealProfit = +(calc.profit - (regBuy - buy)).toFixed(2);
        flags.push(`Sam's Instant Savings: $${it.price.toFixed(2)} (regular $${it.wasPrice.toFixed(2)})${it.dealEnds ? ' until ' + it.dealEnds : ''} — at the regular price profit would be $${dealProfit.toFixed(2)}. Buy while the deal lasts.`);
      } else if (it.isDeal) flags.push('Sam\'s shows a savings badge on this item — the price may go up when the deal ends.');
      const score = Math.max(0, this.score(calc, match, wm, image, F) - (risk.level === 'high' ? 25 : risk.level === 'medium' ? 8 : 0));
      const result = {
        key: `${it.id}_${wm.id}${split ? '_split' : bundle ? '_bundle' : ''}`, bundle: bundleInfo, foundAt: Date.now(), keyword: job.keyword, category: job.category, mode: variant, split: splitInfo,
        sams: { id: it.id, name: it.name, price: it.price, url: it.url, image: it.image, rating: it.rating, reviews: it.reviews, unitPrice: it.unitPrice, brand: it.brand,
          wasPrice: it.wasPrice || null, savings: it.savings || null, isDeal: !!it.isDeal, dealEnds: it.dealEnds || '' },
        dealProfit: dealProfit,
        walmart: { id: wm.id, name: wm.name, price: wm.price, url: `https://www.walmart.com/ip/${wm.id}`, image: wm.image, rating: wm.rating, reviews: wm.reviews || 0,
          sellerName: wm.sellerName, sellerCount: wm.sellerCount ?? null, walmartIsSeller: !!wm.walmartIsSeller, walmartInOffers: !!wm.walmartInOffers, brandShop: !!wm.brandShop, weightLb: wm.weightLb ?? null, weightLabel: wm.weightLabel || '',
          dimensions: wm.dimensions || '', categoryPath: wm.categoryPath || '', sales: wm.sales || null, fulfillment: wm.fulfillment || '' },
        match: { score: match.score, checks: match.checks, agree: match.agree }, image, group, calc: stripFns(calc),
        status: fails.length ? 'fail' : 'pass', fails, flags, score, risk, brand: risk.brand, ai
      };
      this.h.onResult(result);
      if (fails.length) return { passed: false, wm, reason: fails[0] };
      this.h.markSeen(it.id);
      this.bump('walmartChecked');
      const tag = split ? ` · bulk split ${N}→${k === 1 ? 'singles' : k + 's'}` : bundle ? ` · bundle ${J}-pack` : '';
      this.record(it, wm, true, `+$${calc.profit.toFixed(2)} profit${tag}`, { profit: calc.profit, roi: calc.roi, split: splitInfo });
      this.bump('profitable');
      this.h.onWalmart({ sams: it, wm, ok: true, reason: `+$${calc.profit.toFixed(2)} profit · ROI ${calc.roi}%${tag}` });
      return { passed: true };
    }

    score(calc, match, wm, image, F) {
      const clamp = (x) => Math.max(0, Math.min(1, x));
      const profitPart = clamp(calc.profit / Math.max(1, F.minProfit * 2));
      const roiPart = clamp(calc.roi / Math.max(1, F.minROI * 3));
      const demand = clamp(Math.log10((wm.reviews || 0) + 1) / 3.3) * 0.6 + (wm.sales ? clamp(wm.sales.monthly / Math.max(1, F.minMonthlySales * 2)) * 0.4 : 0.15);
      const comp = wm.sellerCount ? clamp(1 - Math.abs(wm.sellerCount - 4) / 12) : 0.5;
      const img = image.label === 'similar' ? 1 : image.label === 'possible' ? 0.7 : image.label === 'unverified' ? 0.55 : 0.1;
      const s = match.score / 100 * 30 + profitPart * 22 + roiPart * 13 + demand * 17 + comp * 8 + img * 10;
      return Math.round(s);
    }
  }

  // Seller filter: "Sold by other sellers" / "Sold by Walmart". Returns a drop reason or null.
  const SITE_NAME = (site) => (site === 'sams' ? "Sam's Club" : site === 'amazon' ? 'Amazon' : site === 'ebay' ? 'eBay' : 'Walmart');

  function soldByFail(wm, F) {
    const others = F.soldByOthers !== false, walmart = !!F.soldByWalmart;
    if (others && walmart) return null;
    const wmSells = !!(wm.walmartIsSeller || wm.walmartInOffers);
    if (walmart && !others) return wmSells ? null : 'Not sold by Walmart (you chose "Sold by Walmart" only)';
    if (wm.walmartIsSeller) return 'Sold by Walmart.com — skipped (you only sell where Walmart does not)';
    if (wm.walmartInOffers) return 'Walmart.com is also a seller on this listing — skipped';
    return null;
  }

  function stripFns(o) { const c = {}; for (const k in o) if (typeof o[k] !== 'function') c[k] = o[k]; return c; }

  SWF.Engine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
