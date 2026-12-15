/* eBaytoAWS dashboard — settings, scans, live view, results, calculator, history.
   Created by Engr Ataur Rahman · WhatsApp +88 01741 282813 */
(function () {
  'use strict';
  const SWF = window.SWF;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => (n === null || n === undefined || Number.isNaN(n) ? '—' : (n < 0 ? '−$' : '$') + Math.abs(n).toFixed(2));
  const I = (n, c, sz = 'xs') => SWF.Icons.el(n, c, sz);
  const isDesktop = !!SWF.isDesktop;
  const hasChrome = !isDesktop && typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  const canScan = !!SWF.Platform;
  const SRC = SWF.Ebay.SOURCES;
  const imgTag = (u) => (u ? `<img src="${esc(u)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<img alt="">');
  const fmtDate = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const SV = {
    sold: '<svg viewBox="0 0 24 24"><path d="M3 17l6-6 4 4 8-8M15 7h6v6"/></svg>',
    tag: '<svg viewBox="0 0 24 24"><path d="M20 12l-8 8-9-9V3h8z"/><path d="M7.5 7.5h.01"/></svg>',
    clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    users: '<svg viewBox="0 0 24 24"><path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"/><circle cx="10" cy="7.5" r="3.5"/></svg>',
    fire: '<svg viewBox="0 0 24 24"><path d="M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-3 2-4 2-7 2 1 3 3 3 3"/></svg>'
  };
  const fmtDay = (t) => (t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');

  const store = {
    async get(keys) { if (isDesktop) return window.desktop.store.get(keys); if (hasChrome) return chrome.storage.local.get(keys); const o = {}; for (const k of keys) { try { o[k] = JSON.parse(localStorage.getItem(k)); } catch (e) { o[k] = null; } } return o; },
    async set(obj) { if (isDesktop) return window.desktop.store.set(obj); if (hasChrome) return chrome.storage.local.set(obj); for (const k in obj) localStorage.setItem(k, JSON.stringify(obj[k])); }
  };
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  let S = SWF.deepMerge(SWF.DEFAULT_SETTINGS, {});
  SWF._settings = () => S;
  let results = {};
  let saved = new Set();
  let runs = [];
  let logs = [];
  let tab = 'scan';
  let view = { f: 'all', q: '', sort: 'profit', run: null, limit: 60 };
  let freshKeys = new Set();
  let cur = null;          // the scan running now
  let why = {};

  const saveSettings = debounce(() => store.set({ eba_settings: S }), 300);
  const saveResults = debounce(() => store.set({ eba_results: results, eba_saved: [...saved] }), 700);
  const saveRuns = debounce(() => store.set({ eba_runs: runs }), 700);
  const saveLog = debounce(() => store.set({ eba_log: logs.slice(0, 500) }), 1500);

  // ---------------- settings ----------------
  const getPath = (o, p) => p.split('.').reduce((a, k) => (a ? a[k] : undefined), o);
  const setPath = (o, p, v) => { const ks = p.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => (a[k] = a[k] || {}), o); t[last] = v; };
  function bindInputs() {
    $$('[data-k]').forEach((el) => {
      const k = el.dataset.k, v = getPath(S, k);
      if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? '';
      el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
        let val = el.type === 'checkbox' ? el.checked : el.value;
        if (el.tagName === 'SELECT' && typeof getPath(S, k) === 'number') val = parseFloat(val);
        if (el.type === 'number') { val = val === '' ? 0 : parseFloat(val); if (!Number.isFinite(val)) val = 0; }
        setPath(S, k, val);
        saveSettings(); renderChips(); renderCalc();
        if (k === 'ebay.fees.perOrderThreshold') $('#thrLbl').textContent = val;
      });
    });
  }

  function renderCats() {
    const box = $('#catGrid');
    const on = new Set(S.ebay.groups || []);
    box.innerHTML = SWF.CATEGORIES.map((c) => `<div class="cat ${on.has(c.id) ? 'on' : ''}" data-id="${c.id}"><span class="tick">${SWF.Icons.svg('check')}</span>${I(c.icon, c.color, 'md')}<div><b>${esc(c.label)}</b><small>${c.keywords.length} keywords</small></div></div>`).join('');
    $$('.cat', box).forEach((el) => el.addEventListener('click', () => {
      const set = new Set(S.ebay.groups || []);
      set.has(el.dataset.id) ? set.delete(el.dataset.id) : set.add(el.dataset.id);
      S.ebay.groups = SWF.CATEGORIES.map((c) => c.id).filter((x) => set.has(x));
      el.classList.toggle('on'); saveSettings(); renderChips();
    }));
  }
  function keywordList() {
    const own = String(S.ebay.keywords || '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    const grp = (S.ebay.groups || []).flatMap((id) => (SWF.CATEGORIES.find((c) => c.id === id) || { keywords: [] }).keywords);
    return [...new Set([...own, ...grp].map((s) => s.toLowerCase()))];
  }
  function renderChips() {
    const E = S.ebay;
    const srcs = Object.keys(SRC).filter((k) => E.sources[k]).map((k) => SRC[k].label);
    const chips = [
      I('cart', 'orange') + `Buy on <b>${srcs.join(' · ') || 'no source!'}</b>`,
      I('tag', 'blue') + `Sell on <b>eBay</b>`,
      I('coins', 'green') + `Profit <b>$${E.minProfit}+</b>${E.minRoi ? ` · ROI <b>${E.minRoi}%+</b>` : ''}`,
      I('trend', 'purple') + `Sold 90 days <b>${E.minSold}+</b>`,
      I('dollar', 'gold') + `Buy <b>$${E.buyMin}–$${E.buyMax}</b> · eBay <b>$${E.sellMin}–$${E.sellMax}</b>`,
      I('percent', 'red') + `eBay fee <b>${E.fees.fvfPct}%</b> + $${Number(E.fees.perOrderHigh).toFixed(2)}`,
      tab === 'seller' ? I('users', 'pink') + `<b>${sellers().length}</b> sellers` : I('search', 'indigo') + `<b>${keywordList().length}</b> keywords`
    ];
    $('#criteriaChips').innerHTML = chips.map((c) => `<span class="chip">${c}</span>`).join('');
  }

  // ---------------- tabs ----------------
  function showTab(t) {
    tab = t;
    try { localStorage.setItem('eba_tab', t); } catch (e) { /* ignore */ }
    $$('.tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === t));
    $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + t));
    document.body.classList.toggle('on-scan', t === 'scan' || t === 'seller');
    $('#btnStartTx').textContent = t === 'seller' ? 'Start seller scan' : 'Start product search';
    if (t === 'results') renderResults();
    if (t === 'scan' || t === 'seller') $('#liveWin').classList.remove('open'); else if (engine.state === 'running' && !$('#liveWin').classList.contains('min')) $('#liveWin').classList.add('open');
    if (t === 'history') renderHistory();
    if (t === 'fees') renderCalc();
    renderChips();
  }

  // ---------------- engine ----------------
  const engine = new SWF.Engine({
    onLog, onState, onBlocked, onLive, onLimit,
    onStats: () => {}, onSams: () => {}, onWalmart: () => {}, onResult: () => {}, onCheck: () => {},
    getSettings: () => S, getSeen: () => null, markSeen: () => {}
  });

  function onLog(e) {
    logs.unshift(e); if (logs.length > 800) logs.length = 800;
    saveLog(); renderLogSoon();
  }
  const renderLogSoon = debounce(renderLog, 200);
  function renderLog() {
    const box = $('#logBox'); if (!box) return;
    box.innerHTML = logs.slice(0, 400).map((l) => `<div class="${l.level}"><span class="tm">${new Date(l.t).toLocaleTimeString()}</span>${esc(l.msg)}</div>`).join('') || '<div class="tm">Nothing logged yet.</div>';
    const last = logs[0];
    if (last && engine.state !== 'idle' && (last.level === 'warn' || last.level === 'error')) $('#nowText').innerHTML = `<span class="${last.level}">${esc(last.msg)}</span>`;
  }

  let limitTimer = null;
  function onLimit(info) {
    const b = $('#limitBanner');
    clearInterval(limitTimer);
    if (!info) { b.classList.add('hidden'); return; }
    if (info.stopped) { $('#limitText').textContent = 'eBay kept limiting searches — the scan stopped and kept every result. Try again in about an hour at "Normal" or "Careful" speed.'; b.classList.remove('hidden'); return; }
    b.classList.remove('hidden');
    const tick = () => {
      const ms = Math.max(0, info.until - Date.now());
      $('#limitText').innerHTML = `The scan waits and continues by itself in <span class="cd">${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}</span>, reading eBay more slowly (cool-down ${info.n}/5). Results are saved. Nothing to do.`;
      if (engine.state === 'running') $('#nowText').textContent = `eBay cool-down — continuing in ${Math.ceil(ms / 1000)} s`;
      if (!ms) clearInterval(limitTimer);
    };
    tick(); limitTimer = setInterval(tick, 1000);
  }
  let blockedTab = null;
  function onState(s) {
    const pill = $('#statePill');
    pill.className = 'pill ' + s;
    $('#stateText').textContent = { idle: 'Ready', running: 'Scanning', paused: 'Paused', stopping: 'Stopping', checking: 'Testing' }[s] || s;
    if (s === 'paused') {
      clearInterval(onState.t);
      onState.t = setInterval(() => {
        if (engine.state !== 'paused') return clearInterval(onState.t);
        if (engine.breakUntil) $('#stateText').textContent = 'Human check — fresh tab in ' + Math.max(0, Math.ceil((engine.breakUntil - Date.now()) / 1000)) + ' s';
        else if (engine.humanWait) $('#stateText').textContent = 'Human check — closing it…';
        if (engine.breakUntil) $('#nowText').textContent = `A site asked "are you human?" — short break, the scan continues by itself in ${Math.max(0, Math.ceil((engine.breakUntil - Date.now()) / 1000))} s.`;
      }, 500);
    }
    const idle = s === 'idle';
    if (isDesktop) window.desktop.setBusy(s === 'running' || s === 'paused');
    document.body.classList.toggle('is-running', s === 'running');
    ['#btnStart', '#scanStart', '#sellerStart'].forEach((q) => { $(q).disabled = !idle; });
    $('#btnPause').disabled = idle || s === 'stopping';
    $('#btnPause span').textContent = s === 'paused' ? 'Resume' : 'Pause';
    $('#btnStop').disabled = idle || s === 'stopping';
    if (s !== 'paused') $('#blockedBanner').classList.add('hidden');
    if (idle && !cur) $('#nowText').textContent = 'Ready.';
    if (idle) { clearInterval(limitTimer); if (!/kept limiting/.test($('#limitText').textContent)) $('#limitBanner').classList.add('hidden'); }
    const w = $('#liveWin');
    w.classList.toggle('idle', idle); w.classList.toggle('running', s === 'running');
    if (s === 'running' && !w.classList.contains('min') && tab !== 'scan' && tab !== 'seller') w.classList.add('open');
    if (idle) setTimeout(() => { if (engine.state === 'idle') w.classList.remove('open'); }, 4000);
    $('.st-livecard').classList.toggle('on', s === 'running');
    document.title = s === 'running' ? '● Scanning — eBaytoAWS' : 'eBaytoAWS Product Finder';
    lwRender();
  }
  function onBlocked({ name, tabId }) {
    blockedTab = tabId;
    $('#blockedTitle').textContent = `${name} is asking "are you human?"`;
    $('#blockedText').textContent = ` Complete the check in the ${name} window — the scan continues by itself once it is done.`;
    $('#blockedBanner').classList.remove('hidden');
    toast(`${name} check — scan paused`);
  }

  // ---------------- live ----------------
  const SITE_TAG = { walmart: 'WALMART', walmartB: 'WALMART', sams: "SAM'S", amazon: 'AMAZON', ebay: 'EBAY' };
  let lwEvents = [];
  const liveMap = new Map();
  function liveText(ev) {
    const q = ev.q ? `<em>“</em>${esc(ev.q)}<em>”</em>` : '';
    switch (ev.kind) {
      case 'ebay-sold': return /_ssn=/.test(ev.url) ? 'Reading seller\'s sold items ' + q : 'Sold listings ' + q;
      case 'ebay-search': return /_ssn=/.test(ev.url) ? 'Reading seller\'s listings ' + q : 'Active listings ' + q;
      case 'walmart-item': case 'amazon-item': return 'Opening product page (weight, seller)';
      default: return 'Searching ' + q;
    }
  }
  const ago = (t) => { const s = Math.max(0, Math.round((Date.now() - t) / 1000)); return s < 60 ? s + 's' : Math.round(s / 60) + 'm'; };
  function lwRender() {
    const box = $('#lwList'); if (!box) return;
    box.innerHTML = lwEvents.length ? lwEvents.slice(0, 9).map((ev) => ev.type === 'found'
      ? `<div class="lw-row"><span class="lw-site ok">PROFIT</span><span class="tx">+${money(ev.profit)} · ${esc(ev.name)}</span><span class="ag">${ago(ev.t)}</span></div>`
      : `<div class="lw-row"><span class="lw-site ${ev.site === 'walmartB' ? 'walmart' : ev.site}">${SITE_TAG[ev.site] || ev.site}</span><span class="tx">${liveText(ev)}</span><span class="ag">${ago(ev.t)}</span></div>`).join('')
      : '<div class="lw-empty">Nothing is being searched right now.</div>';
    const n = lwEvents.filter((e) => e.type === 'page' && Date.now() - e.t < 60000).length;
    $('#lwState').textContent = engine.state === 'running' ? `${n} pages / min` : engine.state === 'paused' ? 'paused' : engine.state === 'stopping' ? 'stopping…' : 'idle';
  }
  function sideLiveRender() {
    const box = $('#liveList');
    const rows = [...liveMap.values()].sort((a, b) => b.t - a.t).slice(0, 12);
    if (!rows.length) return;
    box.innerHTML = rows.map((r) => {
      const st = r.status === 'found' ? `+${money(r.profit)}` : r.status === 'checking' ? 'Checking…' : r.status === 'stopped' ? 'Stopped' : esc(r.reason || 'Not kept');
      const lab = r.site === 'ebay' ? 'eBay' : SRC[r.site] ? SRC[r.site].label : '';
      return `<div class="st-lrow ${r.status}">${imgTag(r.image)}<div style="min-width:0"><div class="nm">${esc(r.name || '')}</div><div class="sub">${r.price ? lab + ' ' + money(r.price) : ''}${r.status === 'checking' && r.step ? ' · ' + esc(r.step) + '…' : ''}</div></div><span class="st-lstat ${r.status}">${st}</span></div>`;
    }).join('');
    const done = [...liveMap.values()].filter((r) => r.status !== 'checking' && Date.now() - r.t < 60000).length;
    $('#liveRate').textContent = engine.state === 'running' ? `${done} products / min` : '';
  }
  function onLive(ev) {
    if (ev.type === 'page') { lwEvents.unshift(ev); if (lwEvents.length > 40) lwEvents.length = 40; }
    if (ev.type === 'item') {
      const prev = liveMap.get(ev.id) || {};
      liveMap.set(ev.id, { ...prev, ...ev, status: ev.status || prev.status, name: ev.name || prev.name, image: ev.image || prev.image, price: ev.price || prev.price, site: ev.site || prev.site, t: ev.status === 'checking' ? ev.t : (prev.t || ev.t) });
      if (liveMap.size > 60) liveMap.delete(liveMap.keys().next().value);
      if (ev.status === 'found') lwEvents.unshift({ type: 'found', t: ev.t, name: ev.name || prev.name, profit: ev.profit });
    }
    liveSoon();
  }
  let lvT = null;
  function liveSoon() { if (lvT) return; lvT = setTimeout(() => { lvT = null; lwRender(); sideLiveRender(); }, 150); }
  setInterval(() => { if (engine.state !== 'idle') { lwRender(); sideLiveRender(); } }, 1000);

  // ---------------- running a scan ----------------
  function whyKey(r) {
    const s = String(r || '');
    if (/^Not found on eBay/.test(s)) return 'Not found on eBay';
    if (/^Not found on /.test(s)) return 'Not found on the sources';
    if (/^Fewer than .* sold|No eBay sales/.test(s)) return 'Not enough eBay sales';
    return s;
  }
  function renderWhy() {
    const list = Object.entries(why).sort((a, b) => b[1] - a[1]);
    const tot = list.reduce((n, x) => n + x[1], 0);
    $('#whyTotal').textContent = tot ? `(${tot})` : '';
    $('#whyList').innerHTML = list.length ? list.map(([k, n]) => `<div class="st-wrow"><span>${esc(k)}</span><i style="--w:${Math.round((n / tot) * 100)}%"></i><b>${n}</b></div>`).join('') : '<div class="muted">Appears during a scan.</div>';
  }
  // Numbers glide to their new value; the profitable counter bumps when it grows.
  function setNum(id, v) {
    const el = $(id); if (!el) return;
    const from = parseInt(el.textContent, 10) || 0;
    if (from === v) return;
    if (v > from && id === '#kFound') { el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump'); }
    cancelAnimationFrame(el._raf);
    const t0 = performance.now(), d = Math.min(600, 120 + Math.abs(v - from) * 20);
    const step = (t) => { const k = Math.min(1, (t - t0) / d); el.textContent = Math.round(from + (v - from) * (1 - Math.pow(1 - k, 3))); if (k < 1) el._raf = requestAnimationFrame(step); };
    el._raf = requestAnimationFrame(step);
  }
  function onProgress(p) {
    setNum('#kItems', p.items); setNum('#kChecked', p.checked); setNum('#kFound', p.found);
    const pctDone = p.keywords ? ((p.kwDone + (p.items ? p.checked / Math.max(1, p.items) : 0) * 0.999) / p.keywords) : p.sellers ? ((p.sellersDone + (p.items ? p.checked / Math.max(1, p.items) : 0) * 0.999) / p.sellers) : 0;
    $('#barFill').style.width = Math.min(100, Math.round(pctDone * 100)) + '%';
    if (p.current) $('#nowText').textContent = p.current;
    const st = engine.ebSrc || {};
    $('#srcStat').innerHTML = Object.entries(st).map(([k, n]) => `<span class="s-${k}">${k === 'ebay' ? 'eBay' : SRC[k].label} <b>${n.searches}</b> searches · <b>${n.results}</b> read</span>`).join('');
    if (cur) { cur.items = p.items; cur.checked = p.checked; cur.found = p.found; }
  }
  function onFound(rec) {
    rec.runId = cur ? cur.id : null;
    const old = results[rec.key];
    results[rec.key] = old ? { ...rec, at: old.at } : rec;
    if (cur && !cur.keys.includes(rec.key)) cur.keys.push(rec.key);
    freshKeys.add(rec.key);
    saveResults(); renderRecent(); updateCounts(); heroStats();
    if (tab === 'results') renderResultsSoon();
  }
  let rrRaf = 0;
  function renderResultsSoon() { if (rrRaf) return; rrRaf = requestAnimationFrame(() => { rrRaf = 0; renderResults(); }); }
  function heroStats() {
    const a = list();
    setNum('#hsFound', a.length);
    $('#hsSaved').textContent = a.filter((r) => saved.has(r.key)).length;
    $('#hsBest').textContent = a.length ? '+' + money(Math.max(...a.map((r) => r.profit))) : '—';
    setNum('#hsRuns', runs.length);
  }
  function begin(type, inputs) {
    if (!canScan) return toast('Open this in the app or as a Chrome extension to scan'), false;
    if (engine.state !== 'idle') return false;
    if (!Object.values(S.ebay.sources).some(Boolean)) return toast('Pick at least one source — Walmart, Amazon or Sam\'s Club'), false;
    why = {}; renderWhy(); liveMap.clear(); lwEvents = [];
    $('#liveList').innerHTML = '<div class="muted st-live-empty">Starting…</div>';
    $('#kItems').textContent = $('#kChecked').textContent = $('#kFound').textContent = '0';
    $('#barFill').style.width = '0%';
    freshKeys = new Set();
    cur = { id: 'r' + Date.now(), at: Date.now(), type, inputs: inputs.slice(0, 200), items: 0, checked: 0, found: 0, keys: [], why: {} };
    return true;
  }
  const hooks = () => ({
    onFound, onProgress,
    onDrop: (r) => { const k = whyKey(r); why[k] = (why[k] || 0) + 1; renderWhySoon(); },
    onDone: (p) => {
      if (cur) { cur.end = Date.now(); cur.why = { ...why }; cur.sources = p.sources || {}; runs.unshift(cur); if (runs.length > 200) runs.length = 200; saveRuns(); }
      const n = cur ? cur.found : p.found;
      cur = null;
      $('#nowText').innerHTML = `Finished — <b>${p.checked}</b> products checked, <b class="g">${n}</b> profitable. <button class="link" id="goRes">See results →</button>`;
      const g = $('#goRes'); if (g) g.addEventListener('click', () => showTab('results'));
      $('#barFill').style.width = '100%';
      updateCounts(); heroStats(); saveCache(); toast(`Scan finished — ${n} profitable products`);
    }
  });
  const renderWhySoon = debounce(renderWhy, 250);
  function startKeywords() {
    const kws = keywordList();
    if (!kws.length) return toast('Type a keyword or pick a group first');
    if (!begin('keyword', kws)) return;
    showTab('scan');
    engine.runEbayKeywords(kws, hooks());
  }
  const sellers = () => SWF.Ebay.parseSellers($('#sellerInput').value);
  function renderSellers() {
    const s = sellers();
    $('#sellerList').innerHTML = s.length ? s.map((x) => `<span class="st-chip">${I('users', 'pink')}${esc(x)}</span>`).join('') : '<span class="muted">No sellers added yet.</span>';
    renderChips();
  }
  function startSellers() {
    const s = sellers();
    if (!s.length) return toast('Add at least one eBay seller');
    if (!begin('seller', s)) return;
    engine.runEbaySellers(s, hooks());
  }

  // ---------------- results ----------------
  const list = () => Object.values(results);
  function updateCounts() {
    const a = list();
    $('#resCount').textContent = a.length;
    $('#fcAll').textContent = a.length;
    $('#fcWalmart').textContent = a.filter((r) => r.source.site === 'walmart').length;
    $('#fcAmazon').textContent = a.filter((r) => r.source.site === 'amazon').length;
    $('#fcSams').textContent = a.filter((r) => r.source.site === 'sams').length;
    $('#fcPossible').textContent = a.filter((r) => r.possible).length;
    $('#fcSaved').textContent = a.filter((r) => saved.has(r.key)).length;
    $('#histCount').textContent = runs.length;
  }
  function filtered() {
    const q = view.q.trim().toLowerCase();
    let a = list().filter((r) => {
      if (view.run && r.runId !== view.run) { const run = runs.find((x) => x.id === view.run); if (!run || !run.keys.includes(r.key)) return false; }
      if (view.f === 'possible') return r.possible;
      if (view.f === 'saved') return saved.has(r.key);
      if (view.f !== 'all' && r.source.site !== view.f) return false;
      return true;
    });
    if (q) a = a.filter((r) => `${r.source.name} ${r.ebay.title} ${r.context} ${r.source.brand}`.toLowerCase().includes(q));
    const key = { avgprofit: (r) => { const a = avgPrice(r); return a ? profitAt(r, a) : r.profit; }, sellers: (r) => -((r.ebay.stats && r.ebay.stats.sellerCount) || r.ebay.activeCount || 0), profit: (r) => r.profit, roi: (r) => r.roi, sold: (r) => (r.ebay.soldCount || 0) * 1000 + (r.ebay.hotSold || 0), margin: (r) => r.margin, newest: (r) => r.at }[view.sort] || ((r) => r.profit);
    return a.sort((x, y) => key(y) - key(x));
  }
  function feeRows(c) {
    return `<div><span>eBay price (buyer pays)</span><b>${money(c.sell)}</b></div>
      <div><span>Final value fee</span><b>−${money(c.fvf)}</b></div>
      <div><span>Per-order fee</span><b>−${money(c.perOrder)}</b></div>
      ${c.ads ? `<div><span>Promoted ad</span><b>−${money(c.ads)}</b></div>` : ''}
      <div><span>Label (${esc(c.labelTier)}${c.weightKnown ? '' : ', est.'})</span><b>−${money(c.label)}</b></div>
      <div><span>Packaging</span><b>−${money(c.packaging)}</b></div>
      ${c.returns ? `<div><span>Returns allowance</span><b>−${money(c.returns)}</b></div>` : ''}
      <div><span>Buy cost${c.buyTax ? ' + tax' : ''}</span><b>−${money(c.landed)}</b></div>
      <div class="t"><span>Net profit</span><b>${money(c.profit)}</b></div>`;
  }
  function card(r) {
    const s = r.source, e = r.ebay, c = r.fees;
    const mkt = [];
    if (e.soldRead) mkt.push(`<span class="g">${SV.sold}${e.soldCount}${e.soldMore ? '+' : ''} sold / 90 days</span>`);
    if (e.soldMedian) mkt.push(`<span>${SV.tag}sold median ${money(e.soldMedian)}${e.soldLow !== null && e.soldHigh !== null && e.soldLow !== e.soldHigh ? ` (${money(e.soldLow)}–${money(e.soldHigh)})` : ''}</span>`);
    if (e.lastSold) mkt.push(`<span>${SV.clock}last sold ${fmtDay(e.lastSold)}</span>`);
    if (e.activeCount || e.activeLow) mkt.push(`<span class="${e.activeCount > 15 ? 'o' : ''}">${SV.users}${e.activeCount} competing${e.activeLow ? ' · low ' + money(e.activeLow) : ''}</span>`);
    if (e.hotSold) mkt.push(`<span class="g">${SV.fire}${e.hotSold}+ sold (active listings)</span>`);
    if (e.seller) mkt.push(`<span>seller ${esc(e.seller)}</span>`);
    const also = (alsoMap.get(groupKey(r)) || []).filter((x) => x.key !== r.key && x.source.site !== s.site).sort((a, b) => a.source.price - b.source.price).slice(0, 2);
    const fresh = freshKeys.has(r.key);
    const flags = (r.flags || []).map((f) => `<span class="${/^VeRO/.test(f) ? 'v' : ''}">${esc(f)}</span>`).join('');
    return `<div class="eb-card ${r.possible ? 'possible' : ''} ${fresh ? 'fresh' : ''}" data-key="${esc(r.key)}">
      <div class="st-side">${imgTag(s.image)}<div class="mn"><span class="st-badge ${s.site}">BUY · ${esc(s.label)}</span>${fresh ? '<span class="eb-new">NEW</span>' : ''}${r.possible ? `<span class="st-poss" title="${esc(r.matchNote || 'Not fully sure it is the same product — compare size, count and picture')}">CHECK MATCH ${r.match || ''}%</span>` : ''}
        <a class="t" href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>
        <div class="s"><span class="pr">${money(s.price)}</span>${s.units > 1 ? ` (${s.units} × ${money(s.unitPrice)})` : ''}${s.reviews ? ' · ' + s.reviews.toLocaleString() + ' reviews' : ''}${s.weightLb ? ' · ' + s.weightLb.toFixed(2) + ' lb' : ''}${s.sellerName ? ' · ' + esc(s.sellerName) : ''}</div>
        ${also.length ? `<div class="eb-also">Also on ${also.map((x) => `<b>${esc(x.source.label)} ${money(x.source.price)}</b>`).join(' · ')}</div>` : ''}
        <div class="eb-links"><span class="muted">${r.mode === 'seller' ? 'seller' : 'keyword'}: ${esc(r.context || '')}</span></div></div></div>
      <div class="st-arrow">→</div>
      <div class="st-side">${imgTag(e.image || s.image)}<div class="mn"><span class="st-badge ebay">SELL · eBay</span>
        <a class="t" href="${esc(e.url || e.soldUrl)}" target="_blank" rel="noopener">${esc(e.title || s.name)}</a>
        <div class="s"><span class="pr">${money(e.sell)}</span> · ${esc(e.basis || '')}</div>
        <div class="eb-mkt">${mkt.join('')}</div>
        ${priceBlock(r)}
        <div class="eb-links"><a href="${esc(e.soldUrl)}" target="_blank" rel="noopener">Sold listings ↗</a><a href="${esc(e.activeUrl)}" target="_blank" rel="noopener">Active listings ↗</a></div></div></div>
      <div class="eb-pf"><small class="pl">Net profit per sale</small><div class="p">+${money(r.profit)}</div><div class="eb-chips"><span>ROI ${Math.round(r.roi)}%</span><span>margin ${Math.round(r.margin)}%</span></div>
        <div class="r">eBay fees ${money(c.ebayFees)} · ship ${money(c.shipping)}</div>
        ${r.needFor ? `<div class="r">$${S.ebay.minProfit} profit needs ≥ ${money(r.needFor)}</div>` : ''}
        <div class="eb-flags">${flags}</div>
        <details><summary>Fee breakdown ▾</summary><div class="eb-fees">${feeRows(c)}</div></details>
        <div class="eb-acts"><button data-act="save" class="${saved.has(r.key) ? 'on' : ''}">${saved.has(r.key) ? '★ Saved' : '☆ Save'}</button><button data-act="copy">Copy title</button><button data-act="del">Remove</button></div></div>
    </div>`;
  }
  const profitAt = (r, price) => SWF.EbayFees.calc({ buy: r.source.price, sell: price, weightLb: r.source.weightLb || null }, S.ebay.fees).profit;
  const avgPrice = (r) => { const st = r.ebay.stats; return st ? ((st.sold || st.active || st.all || {}).avg || null) : null; };
  // Lowest / average / highest eBay price, with your profit at each, and every seller's price.
  function priceBlock(r) {
    const st = r.ebay.stats;
    if (!st || !st.all) return '';
    const sd = st.sold, ac = st.active, all = st.all;
    const avg = (sd || ac).avg;
    const cell = (label, price, cls, note) => { const p = profitAt(r, price); return `<div class="lad ${cls}"><span>${label}</span><b>${money(price)}</b><em class="${p >= S.ebay.minProfit ? 'ok' : p >= 0 ? 'lo' : 'neg'}">${p >= 0 ? '+' : ''}${money(p)}</em>${note ? `<small>${note}</small>` : ''}</div>`; };
    const span = Math.max(0.01, all.high - all.low);
    const pos = (v) => Math.max(0, Math.min(100, ((v - all.low) / span) * 100)).toFixed(1);
    const rows = (st.sellers || []).map((x) => `<a class="sr" href="${esc(x.url)}" target="_blank" rel="noopener"><span class="nm">${esc(x.seller || 'seller')}</span><span class="st ${x.active ? 'a' : 's'}">${x.active ? 'Selling now' + (x.hot ? ` · ${x.hot} sold` : '') : 'Sold ' + fmtDay(x.soldAt)}</span><b>${money(x.price)}</b></a>`).join('');
    return `<div class="eb-price">
      <div class="eb-ladder">${cell('Lowest', all.low, 'l')}${cell('Average', avg, 'm', sd ? `${sd.n} sold` : `${ac.n} listed`)}${cell('Highest', all.high, 'h')}</div>
      <div class="eb-rangebar" title="eBay price range"><i class="fill"></i><i class="mk avg" style="left:${pos(avg)}%"></i><i class="mk you" style="left:${pos(r.ebay.sell)}%" title="Price used for profit"></i></div>
      <div class="eb-rangeleg"><span><i class="d avg"></i>average ${money(avg)}</span><span><i class="d you"></i>used for profit ${money(r.ebay.sell)}</span>${sd && sd.median ? `<span>sold median ${money(sd.median)}</span>` : ''}</div>
      ${rows ? `<details class="eb-sellers"><summary>${st.sellerCount || (st.sellers || []).length} eBay seller${(st.sellerCount || 0) === 1 ? '' : 's'} · see every price</summary><div class="eb-srows">${rows}</div></details>` : ''}
    </div>`;
  }
  let alsoMap = new Map();
  const groupKey = (r) => SWF.Match.norm(r.ebay.title || r.ebay.q).slice(0, 60);
  function renderResults() {
    updateCounts();
    const a = filtered();
    const run = view.run && runs.find((x) => x.id === view.run);
    $('#runBar').style.display = run ? '' : 'none';
    if (run) $('#runBar').innerHTML = `<span>Showing the ${run.type === 'seller' ? 'seller scan' : 'product search'} of ${fmtDate(run.at)} — ${run.found} profitable</span><button id="runAll">Show all results</button>`;
    alsoMap = new Map();
    for (const r of list()) { const k = groupKey(r); if (!alsoMap.has(k)) alsoMap.set(k, []); alsoMap.get(k).push(r); }
    const shown = a.slice(0, view.limit);
    $('#resList').innerHTML = shown.map(card).join('') + (a.length > shown.length ? `<div class="eb-more"><button id="moreBtn">Show ${Math.min(60, a.length - shown.length)} more · ${a.length - shown.length} left</button></div>` : '');
    $('#resEmpty').style.display = a.length ? 'none' : '';
  }
  function renderRecent() {
    const a = list().sort((x, y) => y.at - x.at).slice(0, 6);
    $('#recent').innerHTML = a.length ? a.map((r) => `<div class="rr">${imgTag(r.source.image)}<div style="min-width:0"><div class="nm">${esc(r.source.name)}</div><div class="sb">${esc(r.source.label)} ${money(r.source.price)} → eBay ${money(r.ebay.sell)}</div></div><b>+${money(r.profit)}</b></div>`).join('') : '<div class="muted">Nothing yet.</div>';
  }
  function exportCsv() {
    const a = tab === 'results' ? filtered() : list();
    if (!a.length) return toast('No results to export');
    const cell = (v) => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const head = ['Found', 'Source', 'Source title', 'Buy price', 'Units', 'Source link', 'Source reviews', 'Weight (lb)', 'eBay title', 'eBay price', 'Price basis', 'Sold 90 days', 'Sold median', 'Lowest eBay price', 'Average eBay price', 'Highest eBay price', 'eBay sellers', 'Competing', 'Lowest active', 'eBay sold link', 'eBay fees', 'Label', 'Packaging', 'Net profit', 'ROI %', 'Margin %', 'Match %', 'Flags', 'Keyword / seller'];
    const rows = a.map((r) => [new Date(r.at).toISOString().slice(0, 16).replace('T', ' '), r.source.label, r.source.name, r.source.price, r.source.units || 1, r.source.url, r.source.reviews, r.fees.unitLb, r.ebay.title, r.ebay.sell, r.ebay.basis, r.ebay.soldRead ? r.ebay.soldCount : '', r.ebay.soldMedian ?? '', r.ebay.stats && r.ebay.stats.all ? r.ebay.stats.all.low : '', avgPrice(r) ?? '', r.ebay.stats && r.ebay.stats.all ? r.ebay.stats.all.high : '', r.ebay.stats ? r.ebay.stats.sellerCount : '', r.ebay.activeCount, r.ebay.activeLow ?? '', r.ebay.soldUrl, r.fees.ebayFees, r.fees.label, r.fees.packaging, r.profit, r.roi, r.margin, r.match ?? '', (r.flags || []).join('; '), r.context].map(cell).join(','));
    const el = document.createElement('a');
    el.href = URL.createObjectURL(new Blob(['﻿' + [head.join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    el.download = `ebaytoaws-results-${new Date().toISOString().slice(0, 10)}.csv`; el.click();
    setTimeout(() => URL.revokeObjectURL(el.href), 4000);
    toast(`Exported ${a.length} products`);
  }

  // ---------------- history ----------------
  function renderHistory() {
    const box = $('#histList');
    box.innerHTML = runs.length ? runs.map((r) => {
      const mins = r.end ? ((r.end - r.at) / 60000).toFixed(1) + ' min' : '';
      const top = Object.entries(r.why || {}).sort((a, b) => b[1] - a[1])[0];
      return `<div class="eb-hrow" data-run="${r.id}"><div class="w"><b>${fmtDate(r.at)}</b><span>${r.type === 'seller' ? 'eBay seller scan' : 'Product search'} · ${mins}</span></div>
        <div class="what"><em>${r.inputs.length} ${r.type === 'seller' ? 'sellers' : 'keywords'}</em>${esc(r.inputs.slice(0, 8).join(', '))}${top ? ` · most dropped: ${esc(top[0])} (${top[1]})` : ''}</div>
        <div class="n"><b>${r.checked}</b> checked</div><div class="f">${r.found} profitable</div></div>`;
    }).join('') : '<div class="empty"><i class="gi gi-xl c-gold">' + SWF.Icons.svg('clock') + '</i><b>No scans yet</b><span>Finished and stopped scans are saved here.</span></div>';
    $$('.eb-hrow', box).forEach((el) => el.addEventListener('click', () => { view.run = el.dataset.run; view.f = 'all'; $$('#resFilter button').forEach((b) => b.classList.toggle('on', b.dataset.f === 'all')); showTab('results'); }));
  }

  // ---------------- calculator ----------------
  function renderCalc() {
    const out = $('#calcOut'); if (!out) return;
    const units = Math.max(1, parseInt($('#cUnits').value, 10) || 1);
    const buy = (parseFloat($('#cBuy').value) || 0) * units;
    const sell = parseFloat($('#cSell').value) || 0;
    const wt = (parseFloat($('#cWt').value) || 0) * units;
    const c = SWF.EbayFees.calc({ buy, sell, weightLb: wt || null }, S.ebay.fees);
    const need = SWF.EbayFees.priceFor(S.ebay.minProfit, { buy, weightLb: wt || null }, S.ebay.fees);
    out.innerHTML = `<div class="bk">${feeRows(c)}</div>
      <div class="big"><span>Net profit per sale</span><b class="${c.profit >= 0 ? 'pos' : 'neg'}">${money(c.profit)}</b><span>ROI ${c.roi}% · margin ${c.margin}% · eBay takes ${c.feePct}% of the price</span>
      <span>Price needed for $${S.ebay.minProfit} profit: <b style="font-size:15px;letter-spacing:0">${money(need)}</b></span></div>`;
  }

  // ---------------- tests ----------------
  async function test(site) {
    if (!canScan) return toast('Load this as a Chrome extension first');
    if (engine.state !== 'idle') return toast('Stop the scan first');
    const box = $('#testOut');
    const name = site === 'ebay' ? 'eBay' : SRC[site].label;
    const q = site === 'ebay' ? 'crayola washable markers 10 count' : 'crayola markers';
    const row = document.createElement('div'); row.textContent = `Testing ${name}…`; box.prepend(row);
    const r = await engine.ebTest(site, q);
    if (r.ok && r.count) { row.className = 'ok'; row.innerHTML = `✓ ${name}: read ${r.count} products${site === 'ebay' ? ' from sold listings' : ''}.${r.sample.map((x) => `<small>${esc(x)}</small>`).join('')}`; }
    else if (r.limited) { row.className = 'warn'; row.textContent = '• eBay is limiting searches from this browser right now (eBay shows "Error Page"). This happens after many searches — wait 15–30 minutes, then scan at Normal speed.'; }
    else if (r.signin) { row.className = 'warn'; row.textContent = '• eBay asks you to sign in to see sold listings — sign in to ebay.com in this Chrome. Until then the finder uses active listings.'; }
    else if (r.blocked) { row.className = 'warn'; row.textContent = `• ${name} showed a human check — open ${name} in Chrome once, complete it, and test again.`; }
    else { row.className = 'bad'; row.textContent = `✗ ${name}: ${r.error || 'no products could be read'}`; }
    onState('idle');
  }

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------------- events ----------------
  function wire() {
    $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
    $('#btnStart').addEventListener('click', () => (tab === 'seller' ? startSellers() : startKeywords()));
    $('#scanStart').addEventListener('click', startKeywords);
    $('#sellerStart').addEventListener('click', startSellers);
    $('#btnPause').addEventListener('click', () => (engine.state === 'paused' ? engine.resume() : engine.pause()));
    $('#btnStop').addEventListener('click', () => engine.stop());
    $('#btnResume2').addEventListener('click', () => { engine.humanWait = false; engine.resume(); });
    $('#btnShowBlocked').addEventListener('click', () => { if (blockedTab) SWF.Platform.show(blockedTab); });
    $('#btnExport').addEventListener('click', exportCsv);
    $('#btnHistory').addEventListener('click', () => showTab('history'));
    $('#seeAll').addEventListener('click', () => { view.run = null; showTab('results'); });
    $('#catAll').addEventListener('click', () => { S.ebay.groups = SWF.CATEGORIES.map((c) => c.id); saveSettings(); renderCats(); renderChips(); });
    $('#catNone').addEventListener('click', () => { S.ebay.groups = []; saveSettings(); renderCats(); renderChips(); });
    $('#btnWinners').addEventListener('click', () => {
      const have = new Set(keywordList());
      const words = list().sort((a, b) => b.profit - a.profit).slice(0, 40).map((r) => SWF.Match.tokens(r.source.name).slice(0, 3).join(' ')).filter((k) => k && !have.has(k));
      const add = [...new Set(words)].slice(0, 12);
      if (!add.length) return toast('Find a few profitable products first');
      const ta = $('[data-k="ebay.keywords"]');
      ta.value = (ta.value.trim() ? ta.value.trim() + '\n' : '') + add.join('\n');
      ta.dispatchEvent(new Event('input'));
      toast(`Added ${add.length} keywords from your winners`);
    });
    $$('[data-test]').forEach((b) => b.addEventListener('click', () => test(b.dataset.test)));
    const si = $('#sellerInput');
    si.addEventListener('input', debounce(() => { renderSellers(); store.set({ eba_sellers: si.value }); }, 250));
    $$('#resFilter button').forEach((b) => b.addEventListener('click', () => { view.f = b.dataset.f; view.limit = 60; $$('#resFilter button').forEach((x) => x.classList.toggle('on', x === b)); renderResults(); }));
    $('#resSearch').addEventListener('input', debounce((e) => { view.q = e.target.value; view.limit = 60; renderResults(); }, 200));
    $('#resSort').addEventListener('change', (e) => { view.sort = e.target.value; renderResults(); });
    $('#resList').addEventListener('click', (e) => { if (e.target.id === 'moreBtn') { view.limit += 60; renderResults(); } });
    $('#runBar').addEventListener('click', (e) => { if (e.target.id === 'runAll') { view.run = null; renderResults(); } });
    $('#resClear').addEventListener('click', () => {
      if (!confirmInline($('#resClear'))) return;
      results = {}; saved = new Set(); saveResults(); renderResults(); renderRecent();
    });
    $('#resList').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-act]'); if (!b) return;
      const key = b.closest('.eb-card').dataset.key, r = results[key]; if (!r) return;
      if (b.dataset.act === 'save') { saved.has(key) ? saved.delete(key) : saved.add(key); saveResults(); renderResults(); }
      if (b.dataset.act === 'copy') { navigator.clipboard.writeText(r.ebay.title || r.source.name).then(() => toast('Title copied')); }
      if (b.dataset.act === 'del') { delete results[key]; saved.delete(key); saveResults(); renderResults(); renderRecent(); }
    });
    $('#histClear').addEventListener('click', () => { if (!confirmInline($('#histClear'))) return; runs = []; saveRuns(); renderHistory(); updateCounts(); });
    $('#logClear').addEventListener('click', () => { logs = []; saveLog(); renderLog(); });
    $('#logCopy').addEventListener('click', () => navigator.clipboard.writeText(logs.map((l) => new Date(l.t).toLocaleTimeString() + '  ' + l.msg).join('\n')).then(() => toast('Log copied')));
    ['#cBuy', '#cSell', '#cWt', '#cUnits'].forEach((q) => $(q).addEventListener('input', renderCalc));
    $('#lwToggle').addEventListener('click', () => { const w = $('#liveWin'); if (w.classList.contains('open') && !w.classList.contains('min')) { w.classList.add('min'); } else { w.classList.remove('min'); w.classList.add('open'); } });
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); if (engine.state === 'idle') (tab === 'seller' ? startSellers() : startKeywords()); }
      else if (e.key === 'Escape' && (engine.state === 'running' || engine.state === 'paused')) { engine.stop(); toast('Stopping…'); }
    });
    if (isDesktop) {
      document.body.classList.add('is-desktop');
      $$('[data-open-site]').forEach((b) => b.addEventListener('click', () => window.desktop.browser.openForLogin(b.dataset.openSite)));
      $('#btnShowHelpers').addEventListener('click', () => window.desktop.browser.showAll());
      // In-app browser panel: every eBay / Amazon / Walmart / Sam's Club page is shown inside this window.
      const D = window.desktop.inapp;
      let shown = null;
      const measure = () => { if (!shown) return; const r = $('#inappSlot').getBoundingClientRect(); D.rect({ x: r.left, y: r.top, w: r.width, h: r.height }); };
      const reasons = { check: ['The site asks "are you human?" — complete it below; the scan then continues by itself', 'warn'], login: ['Sign in, then click Hide — the app remembers it', ''], browsers: ['Scan browser — the scan keeps running when you hide this', ''], 'Product page': ['Product page', ''] };
      D.onShow((d) => {
        shown = d.id;
        $('#inapp').style.display = 'flex';
        $('#inappTitle').textContent = d.title;
        const rs = reasons[d.reason] || [d.reason || '', ''];
        const re = $('#inappReason'); re.textContent = rs[0]; re.className = 'inapp-reason ' + rs[1]; re.style.display = rs[0] ? '' : 'none';
        $('#inappTabs').innerHTML = d.viewer ? '' : (d.list || []).map((x) => `<button data-view="${x.id}" class="${x.id === d.id ? 'on' : ''}">${esc(x.title)}</button>`).join('');
        setTimeout(measure, 30); setTimeout(measure, 300);
      });
      D.onHide(() => { shown = null; $('#inapp').style.display = 'none'; });
      D.onRemeasure(measure);
      D.onToast((m) => toast(m));
      window.addEventListener('resize', measure);
      $('#inappClose').addEventListener('click', () => D.close());
      $$('#inapp [data-nav]').forEach((b) => b.addEventListener('click', () => D.nav(b.dataset.nav)));
      $('#inappTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-view]'); if (b) window.desktop.browser.showView(Number(b.dataset.view)); });
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && shown) D.close(); });
    }
    if (!isDesktop) window.addEventListener('beforeunload', (e) => { if (engine.state === 'running' || engine.state === 'paused') { e.preventDefault(); e.returnValue = ''; } });
  }
  function saveCache() { try { store.set({ eba_cache: engine.exportCache() }); } catch (e) { /* ignore */ } }
  setInterval(() => { if (engine.state === 'running') saveCache(); }, 120000);
  // Two clicks to confirm (no browser dialogs).
  function confirmInline(btn) {
    if (btn.dataset.sure === '1') { btn.dataset.sure = ''; btn.querySelector('span').textContent = btn.dataset.tx; return true; }
    btn.dataset.tx = btn.querySelector('span').textContent; btn.dataset.sure = '1'; btn.querySelector('span').textContent = 'Click again to confirm';
    setTimeout(() => { if (btn.dataset.sure === '1') { btn.dataset.sure = ''; btn.querySelector('span').textContent = btn.dataset.tx; } }, 3000);
    return false;
  }
  function clock() { $('#clockText').textContent = new Date().toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }); }

  // ---------------- start ----------------
  (async function init() {
    const d = await store.get(['eba_settings', 'eba_results', 'eba_saved', 'eba_runs', 'eba_log', 'eba_sellers', 'eba_cache', 'eba_seen_ver']);
    S = SWF.deepMerge(SWF.DEFAULT_SETTINGS, SWF.migrate(d.eba_settings) || {});
    results = d.eba_results || {};
    saved = new Set(d.eba_saved || []);
    runs = d.eba_runs || [];
    logs = d.eba_log || [];
    $('#ver').textContent = SWF.VERSION;
    $('#sellerInput').value = d.eba_sellers || '';
    $('#thrLbl').textContent = S.ebay.fees.perOrderThreshold;
    SWF.Icons.hydrate(document);
    bindInputs(); renderCats(); renderSellers(); wire(); renderChips(); renderCalc(); renderRecent(); updateCounts(); renderLog();
    clock(); setInterval(clock, 30000);
    const nc = engine.importCache(d.eba_cache); if (nc) onLog({ t: Date.now(), msg: `${nc} pages from earlier scans ready to reuse — repeat searches are faster.`, level: 'info' });
    heroStats();
    let last = null; try { last = localStorage.getItem('eba_tab'); } catch (e) { /* ignore */ }
    if (last && $(`.tab[data-tab="${last}"]`)) showTab(last);
    if (d.eba_seen_ver !== SWF.VERSION) { store.set({ eba_seen_ver: SWF.VERSION }); setTimeout(() => toast(`v${SWF.VERSION}: lowest / average / highest eBay price with every seller, and scans that never freeze`), 700); }
    onState('idle');
    if (!canScan) toast('Preview mode — load the folder as a Chrome extension to scan');
  })();
})();
