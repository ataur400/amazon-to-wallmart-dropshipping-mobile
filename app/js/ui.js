/* Dashboard UI — settings binding, live feeds, results, calculator, tools */
(function () {
  'use strict';
  const SWF = window.SWF;
  const { Fees } = SWF;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => (n === null || n === undefined || Number.isNaN(n) ? '—' : (n < 0 ? '−$' : '$') + Math.abs(n).toFixed(2));
  const I = (n, c, sz = 'xs', a) => SWF.Icons.el(n, c, sz, a);
  const hasChrome = typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local;
  const isDesktop = !!SWF.isDesktop;
  const canScan = !!SWF.Platform;

  // ---------------- storage ----------------
  const store = {
    async get(keys) { if (isDesktop) return window.desktop.store.get(keys); if (hasChrome) return chrome.storage.local.get(keys); const o = {}; for (const k of keys) { try { o[k] = JSON.parse(localStorage.getItem(k)); } catch (e) { o[k] = null; } } return o; },
    async set(obj) { if (isDesktop) return window.desktop.store.set(obj); if (hasChrome) return chrome.storage.local.set(obj); for (const k in obj) localStorage.setItem(k, JSON.stringify(obj[k])); }
  };
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  let S = SWF.deepMerge(SWF.DEFAULT_SETTINGS, {});
  SWF._settings = () => S;   // read by the platform layer (hidden scan window)
  let results = {};      // key -> result
  let seen = {};         // samsId -> timestamp
  let saved = new Set();
  let logs = [];
  let hist = { runs: [], checks: [] };
  let runFound = [];
  let hview = { tab: 'scans', q: '' };
  let view = { filter: 'pass', q: '', sort: 'score' };

  const saveSettings = debounce(() => store.set({ swf_settings: S }), 300);
  const saveResults = debounce(() => store.set({ swf_results: results, swf_saved: [...saved] }), 800);
  const saveSeen = debounce(() => store.set({ swf_seen: seen }), 1500);
  const saveHist = debounce(() => store.set({ swf_hist: hist }), 1500);
  const saveLog = debounce(() => store.set({ swf_log: logs.slice(0, 400) }), 1500);

  // ---------------- settings binding ----------------
  const getPath = (o, p) => p.split('.').reduce((a, k) => (a ? a[k] : undefined), o);
  const setPath = (o, p, v) => { const ks = p.split('.'); const last = ks.pop(); const t = ks.reduce((a, k) => (a[k] = a[k] || {}), o); t[last] = v; };

  function bindInputs() {
    $$('[data-k]').forEach((el) => {
      const k = el.dataset.k;
      const v = getPath(S, k);
      if (el.type === 'checkbox') el.checked = !!v; else if (el.type === 'radio') el.checked = el.value === v; else el.value = v ?? '';
      el.addEventListener(el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input', () => {
        let val = el.type === 'checkbox' ? el.checked : el.value;
        if (el.tagName === 'SELECT' && typeof getPath(S, k) === 'number') val = parseFloat(val);
        if (el.type === 'number') { val = val === '' ? 0 : parseFloat(val); if (!Number.isFinite(val)) val = 0; }
        setPath(S, k, val);
        saveSettings(); renderChips(); renderCalc(); applyMethod(); if (k.startsWith('ai.')) updateAiUi();
        if (k === 'costs.method' || k.startsWith('costs.sheet') || k.startsWith('compliance.')) renderResults();
        if (k.startsWith('filters.')) renderResults();
      });
    });
  }

  function renderCats() {
    const box = $('#catGrid');
    box.innerHTML = SWF.CATEGORIES.map((c) => `<div class="cat ${S.search.categories.includes(c.id) ? 'on' : ''}" data-id="${c.id}"><span class="tick">${SWF.Icons.svg('check')}</span>${I(c.icon, c.color, 'md')}<div><b>${esc(c.label)}</b><small>${c.keywords.length} searches</small></div></div>`).join('');
    $$('.cat', box).forEach((el) => el.addEventListener('click', () => {
      const id = el.dataset.id;
      const set = new Set(S.search.categories);
      set.has(id) ? set.delete(id) : set.add(id);
      S.search.categories = SWF.CATEGORIES.map((c) => c.id).filter((x) => set.has(x));
      el.classList.toggle('on'); saveSettings(); renderChips();
    }));
  }

  function renderChips() {
    const F = S.filters;
    const nKw = (S.search.customKeywords || '').split(/[\n,]+/).filter((s) => s.trim()).length + S.search.categories.reduce((n, id) => n + (SWF.CATEGORIES.find((c) => c.id === id) || { keywords: [] }).keywords.length, 0);
    const modeName = { smart: 'Smart match', strict: 'Strict match', loose: 'Loose match' }[F.strictness] || 'Smart match';
    const chips = [
      I('layers', 'orange') + `<b>${{ same: 'Same pack', split: 'Bulk split', both: 'Same + bulk split', all: 'All-in-one (same + split + bundle)' }[S.search.mode || 'same']}</b>`,
      I('search', 'indigo') + `<b>${nKw}</b> searches`,
      I('cart', 'orange') + `Sam's <b>$${F.samsMin}–$${F.samsMax}</b>`,
      I('tag', 'blue') + `Walmart <b>$${F.walmartMin}–$${F.walmartMax}</b>`,
      F.minReviews ? I('star', 'gold') + `<b>${F.minReviews}+</b> reviews` : null,
      F.minMonthlySales ? I('chart', 'pink') + `<b>${F.minMonthlySales}+</b>/mo sales` : null,
      I('users', 'purple') + `<b>${F.minSellers}–${F.maxSellers}</b> sellers`,
      I('users', 'green') + 'Sold by <b>' + (F.soldByOthers !== false && F.soldByWalmart ? 'anyone' : F.soldByWalmart && F.soldByOthers === false ? 'Walmart only' : 'other sellers') + '</b>',
      (S.compliance || {}).brandGuard !== 'off' ? I('shield', 'pink') + `Brand guard <b>${(S.compliance || {}).brandGuard === 'strict' ? 'Strict' : 'Normal'}</b>` : null,
      I('image', 'teal') + `${modeName} <b>${F.matchMin}%</b>`,
      I('coins', 'green') + `Profit ≥ <b>$${F.minProfit}</b> · ROI ≥ <b>${F.minROI}%</b>`,
      I('weight', 'slate') + `≤ <b>${F.maxWeightLb} lb</b>`,
      I('shield', 'red') + `Risk ≤ <b>${{ low: 'Low', medium: 'Medium', high: 'High' }[(S.compliance || {}).maxRisk || 'medium']}</b>`
    ].filter(Boolean);
    $('#criteriaChips').innerHTML = chips.map((c) => `<span class="chip">${c}</span>`).join('');
  }

  function renderRefTable() {
    const body = $('#refTable tbody');
    const rules = S.costs.referralRules;
    body.innerHTML = Object.entries(rules).map(([k, r]) => `<tr><td>${esc(r.label)}</td>
      <td><input type="number" step="0.1" data-rk="${k}.lowPct" value="${r.lowPct}"> %</td>
      <td>${r.threshold > 0 ? `$<input type="number" step="1" data-rk="${k}.threshold" value="${r.threshold}">` : '<span class="muted">flat</span>'}</td>
      <td>${r.threshold > 0 ? `<input type="number" step="0.1" data-rk="${k}.highPct" value="${r.highPct}"> %` : '—'}</td></tr>`).join('');
    $$('[data-rk]', body).forEach((el) => el.addEventListener('input', () => {
      const [k, f] = el.dataset.rk.split('.');
      rules[k][f] = parseFloat(el.value) || 0;
      saveSettings(); renderCalc();
    }));
    $('#cGroup').innerHTML = Object.entries(rules).map(([k, r]) => `<option value="${k}">${esc(r.label)}</option>`).join('');
    $('#cGroup').value = 'grocery';
  }

  // ---------------- calculator ----------------
  function breakdownHTML(c) {
    const ln = (a, b, cls = '') => `<div class="ln ${cls}"><span>${a}</span><b>${b}</b></div>`;
    return `<div class="brk">
      <h4>${I('warehouse', 'orange')}Sam's Club (landed cost)</h4>
      ${ln("Sam's price", money(c.buy))}${ln('Sales tax', money(c.samsTax))}
      ${ln('Shipping', money(c.samsShip))}${ln('Membership + other', money(c.membership + c.samsOther))}
      ${ln('Landed cost', money(c.landed), 'tot')}
      <h4>${I('receipt', 'red')}Walmart fees &amp; reserves</h4>
      ${ln(c.method === 'sheet' ? `Walmart fee (${c.refPct}% of sale)` : `Referral (${c.refPct}%)`, money(c.referral))}${ln(`WFS fee (${c.shipLb} lb)`, c.wfs === null ? 'n/a' : money(c.wfs))}
      ${ln('Inbound to WFS', money(c.inbound))}${ln('Prep / labeling', money(c.prep))}
      ${ln('Storage reserve', money(c.storage))}${ln('Returns reserve', money(c.returns))}
      ${ln('Low-price surcharge', money(c.surcharge))}${ln('Other', money(c.other))}
      ${ln('Total Walmart fees', money(c.walmartFees), 'tot')}${ln('Total cost per unit', money(c.totalCost), 'tot')}
    </div>`;
  }

  function renderCalc() {
    const buy = parseFloat($('#cBuy').value) || 0, sell = parseFloat($('#cSell').value) || 0;
    const wt = parseFloat($('#cWt').value), qty = parseInt($('#cQty').value, 10) || 0;
    const c = Fees.calc({ buy, sell, weightLb: wt, weightSource: 'entered', group: $('#cGroup').value }, S.costs);
    const F = S.filters;
    const ok = c.profit >= F.minProfit && c.roi >= F.minROI;
    $('#calcOut').innerHTML = `<div class="calc-res">
      <div class="headline ${ok ? '' : 'bad'}">
        <div class="big">${money(c.profit)} <span style="font-size:15px;font-weight:650">net profit / unit</span></div>
        <div class="sub">${ok ? '✓ Meets' : '✗ Misses'} your target ($${F.minProfit} & ${F.minROI}% ROI) · ROI ${c.roi}% · Margin ${c.margin}%</div>
        <div class="meta">
          <div>Break-even Walmart price<b>${money(c.breakEven)}</b></div>
          <div>Price for $${F.minProfit} profit<b>${money(c.priceFor(F.minProfit))}</b></div>
          <div>Max Sam's price for $${F.minProfit}<b>${money(c.maxBuyFor(F.minProfit))}</b></div>
          <div>${qty} units: invest / profit<b>${money(c.landed * qty)} / ${money(c.profit * qty)}</b></div>
        </div>
      </div>
      ${breakdownHTML(c)}</div>`;
  }

  // ---------------- feeds & stats ----------------
  function feedAdd(ul, html, cls) {
    const li = document.createElement('li');
    if (cls) li.className = cls;
    li.innerHTML = html;
    ul.prepend(li);
    while (ul.children.length > 150) ul.lastChild.remove();
  }
  const imgTag = (u) => (u ? `<img src="${esc(u)}" loading="lazy" referrerpolicy="no-referrer" alt="">` : '<img alt="">');

  const samsLink = (it) => it.url || `https://www.samsclub.com/ip/${it.id}`;
  const wmLink = (w) => `https://www.walmart.com/ip/${w.id}`;
  function onSams(it) {
    feedAdd($('#feedSams'), `${imgTag(it.image)}<div class="mn"><a class="t" href="${esc(samsLink(it))}" target="_blank" rel="noopener" title="Open on Sam's Club">${esc(it.name)}</a><div class="s"><b>${money(it.price)}</b> · ${it.reviews || 0} reviews${it.price < S.filters.samsMin || it.price > S.filters.samsMax ? ' · outside buy range' : ''}</div></div>`);
  }
  function onWalmart({ sams, wm, ok, reason }) {
    const title = wm ? wm.name : sams.name;
    const price = wm ? `<b>${money(wm.price)}</b> on Walmart · Sam's ${money(sams.price)} · ` : `Sam's ${money(sams.price)} · `;
    const links = `<div class="fl"><a class="lnk s" href="${esc(samsLink(sams))}" target="_blank" rel="noopener">Sam's ↗</a>${wm ? `<a class="lnk w" href="${esc(wmLink(wm))}" target="_blank" rel="noopener">Walmart ↗</a>` : ''}</div>`;
    feedAdd($('#feedWm'), `${imgTag(wm ? wm.image : sams.image)}<div class="mn"><a class="t" href="${esc(wm ? wmLink(wm) : samsLink(sams))}" target="_blank" rel="noopener">${esc(title)}</a><div class="s">${price}${esc(reason)}</div></div>${links}`, ok ? 'ok' : 'no');
  }
  function onStats(st) {
    const setStat = (id, v) => { const e = $(id); if (e.textContent !== String(v)) { e.textContent = v; const card = e.closest('.stat'); card.classList.remove('bump'); void card.offsetWidth; card.classList.add('bump'); } };
    setStat('#stSams', st.samsScanned); setStat('#stWm', st.walmartChecked); setStat('#stMatch', st.matched);
    setStat('#stProfit', st.profitable); setStat('#stDrop', st.dropped);
    const rs = Object.entries(st.reasons || {}).sort((a, b) => b[1] - a[1]).slice(0, 7);
    if (rs.length) {
      const max = rs[0][1];
      $('#reasons').classList.remove('hidden');
      $('#reasonBars').innerHTML = rs.map(([k, v]) => `<div class="rb"><span>${esc(k)}</span><div class="rbar"><i style="width:${(v / max * 100).toFixed(1)}%"></i></div><b>${v}</b></div>`).join('');
    }
    const pctKw = st.keywordTotal ? (st.keywordIndex - 1) / st.keywordTotal : 0;
    const pctTarget = st.profitable / Math.max(1, S.search.resultsTarget);
    $('#progBar').style.width = Math.min(100, Math.max(pctKw, pctTarget) * 100).toFixed(1) + '%';
    if (engine.state !== 'idle') $('#progText').innerHTML = `<b>${esc(st.category)}</b> · "${esc(st.keyword)}" · search ${st.keywordIndex}/${st.keywordTotal} · ${st.profitable}/${S.search.resultsTarget} found`;
    const mins = (Date.now() - st.startedAt) / 60000;
    const aiTxt = st.aiChecks ? ` · AI ${st.aiChecks} checks${st.aiRescued ? `, ${st.aiRescued} rescued` : ''}` : '';
    $('#progEta').textContent = mins > 0.2 || aiTxt ? `${mins.toFixed(0)} min · ${(st.samsScanned / Math.max(mins, 0.1)).toFixed(0)} items/min${aiTxt}` : '';
  }
  function onLog(e) {
    logs.unshift(e); if (logs.length > 600) logs.length = 600;
    renderLogItem(e, true); saveLog();
  }
  function renderLogItem(e, prepend) {
    const li = document.createElement('li');
    li.innerHTML = `<time>${new Date(e.t).toLocaleTimeString()}</time><span class="${e.level}">${esc(e.msg)}</span>`;
    const ul = $('#logList'); prepend ? ul.prepend(li) : ul.append(li);
    while (ul.children.length > 600) ul.lastChild.remove();
  }
  function onState(s) {
    if (isDesktop) window.desktop.setBusy(s === 'running' || s === 'paused');
    const pill = $('#statePill');
    pill.className = 'pill ' + s;
    $('#stateText').textContent = { idle: 'Ready', running: 'Scanning', paused: 'Paused', stopping: 'Stopping' }[s];
    if (s === 'paused') {
      clearInterval(onState.t);
      onState.t = setInterval(() => {
        if (engine.state !== 'paused') return clearInterval(onState.t);
        if (engine.breakUntil) $('#stateText').textContent = 'Human check — fresh tab in ' + Math.max(0, Math.ceil((engine.breakUntil - Date.now()) / 1000)) + ' s';
        else if (engine.humanWait) $('#stateText').textContent = 'Human check — closing it…';
      }, 500);
    }
    $('#btnStart').disabled = s !== 'idle';
    $('#btnPause').disabled = s === 'idle' || s === 'stopping';
    $('#btnPause span').textContent = s === 'paused' ? 'Resume' : 'Pause';
    $('#btnStop').disabled = s === 'idle' || s === 'stopping';
    $('#progRocket').classList.toggle('running-rocket', s === 'running');
    if (s === 'idle') $('#progText').innerHTML = 'Ready. Press <b>Start scan</b>.';
    if (s === 'paused') $('#progText').innerHTML = '<b>Paused</b> — press Resume to continue.';
    if (s !== 'paused') { $('#blockedBanner').classList.add('hidden'); clearInterval(cdTimer); }
    document.title = s === 'running' ? '● Scanning — SC→WM Finder' : "Sam's Club → Walmart Product Finder";
  }
  let blockedTab = null;
  let cdTimer = null;
  function onBlocked({ name, tabId, coolDownMin }) {
    blockedTab = tabId;
    setTimeout(() => { $('#progText').innerHTML = `<b>Waiting for ${esc(name)} human check</b> — continues automatically when it is completed.`; }, 0);
    $('#blockedTitle').textContent = `${name} is asking "Robot or human?"`;
    $('#blockedText').textContent = ` Complete the check in the ${name} tab — the scan continues by itself once it is done.`;
    const end = Date.now() + (Number(coolDownMin) || 10) * 60000;
    clearInterval(cdTimer);
    const tick = () => { const ms = Math.max(0, end - Date.now()); $('#blockedCd').textContent = ` If nobody does, it retries more slowly in ${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.`; };
    tick(); cdTimer = setInterval(tick, 1000);
    $('#blockedBanner').classList.remove('hidden');
    toast(`${name} check — scan paused`);
  }
  function onResult(r) {
    results[r.key] = r;
    saveResults(); renderResults();
  }

  // ---------------- results ----------------
  function isNear(r) {
    if (r.status === 'pass') return false;
    const F = S.filters;
    const profitOnly = r.fails.every((f) => /^Profit|^ROI/.test(f));
    return r.calc.profit > 0 && (profitOnly || r.calc.profit >= F.minProfit - 1.5) && r.fails.length <= 2;
  }

  function filtered() {
    const all = Object.values(results).map(recalc);
    const q = view.q.trim().toLowerCase();
    let list = all.filter((r) => {
      if (view.filter === 'pass' && r.status !== 'pass') return false;
      if (view.filter === 'near' && !isNear(r)) return false;
      if (view.filter === 'saved' && !saved.has(r.key)) return false;
      if (view.filter === 'split' && !(r.split && r.status === 'pass')) return false;
      if (view.filter === 'deal' && !(r.sams.isDeal && r.status === 'pass')) return false;
      if (view.filter === 'safe' && !(r.status === 'pass' && r.risk && r.risk.level === 'low')) return false;
      if (S.compliance.hideAvoided !== false && isAvoided(r)) return false;
      if (!soldByOk(r.walmart)) return false;
      if (q && !(`${r.sams.name} ${r.walmart.name} ${r.keyword} ${r.category} ${r.sams.brand || ''}`.toLowerCase().includes(q))) return false;
      return true;
    });
    const key = {
      score: (r) => r.score, match: (r) => r.match.score, profit: (r) => r.calc.profit, roi: (r) => r.calc.roi, reviews: (r) => r.walmart.reviews || 0,
      sales: (r) => (r.walmart.sales ? r.walmart.sales.monthly : -1), newest: (r) => r.foundAt
    }[view.sort];
    list.sort((a, b) => key(b) - key(a));
    return list;
  }

  function counts() {
    const all = Object.values(results);
    $('#cPass').textContent = all.filter((r) => r.status === 'pass').length;
    $('#cNear').textContent = all.filter(isNear).length;
    $('#cSaved').textContent = all.filter((r) => saved.has(r.key)).length;
    $('#cSafe').textContent = all.filter((r) => r.status === 'pass' && r.risk && r.risk.level === 'low').length;
    $('#cSplit').textContent = all.filter((r) => r.split && r.status === 'pass').length;
    $('#cDeal').textContent = all.filter((r) => r.sams.isDeal && r.status === 'pass').length;
    $('#cAll').textContent = all.length;
    $('#resCount').textContent = $('#cPass').textContent;
  }

  function checkTag(label, v) {
    const map = { match: ['g', '✓'], similar: ['g', '✓'], diff: ['r', '✗'], different: ['r', '✗'], possible: ['a', '≈'], partial: ['a', 'one side'], unknown: ['n', '?'], na: ['n', '—'], unverified: ['n', '—'] };
    const [c, t] = map[v] || ['n', v];
    return `<span class="tag ${c}">${label} ${t}</span>`;
  }

  function matchTags(r) {
    const m = r.match.checks;
    const cls = r.match.score >= 85 ? 'g' : r.match.score >= 70 ? 'a' : 'r';
    const pic = r.image.sim !== null && r.image.sim !== undefined ? `Picture ${r.image.sim}%` : 'Picture';
    const aiName = r.ai ? ({ anthropic: 'Claude', openai: 'ChatGPT', gemini: 'Gemini', xai: 'Grok', groq: 'Groq', openrouter: 'OpenRouter', ollama: 'Local AI', custom: 'AI' }[r.ai.provider] || 'Claude') : '';
    const aiTag = r.ai ? `<span class="tag ${r.ai.same ? 'ai' : 'r'}" title="${esc(r.ai.reason)}">✦ ${aiName} ${r.ai.same ? '✓' : '✗'} ${r.ai.confidence}%</span>` : '';
    const dealTag = r.sams.wasPrice ? `<span class="tag deal" title="Regular Sam's price ${money(r.sams.wasPrice)}${r.dealProfit !== null && r.dealProfit !== undefined ? ' — profit then ' + money(r.dealProfit) : ''}">Sam's deal −${money(r.sams.savings)}</span>` : r.sams.isDeal ? '<span class="tag deal">Sam\'s deal</span>' : '';
    return aiTag + dealTag + (r.bundle ? `<span class="tag split">Bundle ${r.bundle.j}-pack</span>` : '') + (r.split ? `<span class="tag split">Bulk split ${r.split.N} → ${r.split.k === 1 ? 'singles' : r.split.k + 's'}</span>` : '') + `<span class="tag ${cls}">Match ${r.match.score}%</span>${(r.match.agree || []).length ? `<span class="tag p">${r.match.agree.length}/4 agree</span>` : ''}` +
      checkTag('Brand', m.brand) + checkTag('Size', m.size) + checkTag('Pieces', m.count) + checkTag(pic, r.image.label);
  }

  function salesText(w) {
    if (w.sales) return `<b>~${w.sales.monthly.toLocaleString()}</b>/mo`;
    return '<span class="u">not shown</span>';
  }

  // Re-price a stored result with the current formula & fees (so changing settings updates the table).
  function recalc(r) {
    const buy = r.split ? r.sams.price / r.split.N * r.split.k : r.bundle ? r.sams.price * r.bundle.j : r.sams.price;
    const c = Fees.calc({ buy, sell: r.walmart.price, weightLb: r.walmart.weightLb, weightSource: 'walmart', group: r.group }, S.costs);
    const out = {}; for (const k in c) if (typeof c[k] !== 'function') out[k] = c[k];
    r.calc = out;
    return r;
  }

  function soldTag(w) {
    if (w.walmartIsSeller) return '<span class="soldtag wm">Sold by Walmart</span>';
    if (w.walmartInOffers) return '<span class="soldtag mix">Walmart also sells</span>';
    return `<span class="soldtag ot">Sold by ${esc(w.sellerName || 'other sellers')}</span>`;
  }
  const avoidList = () => String(S.compliance.avoidBrands || '').split(/[\n,]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  function isAvoided(r) {
    const b = String(r.brand || '').toLowerCase(), t = `${r.sams.name} ${r.walmart.name}`.toLowerCase();
    return avoidList().some((a) => a && (b === a || b.startsWith(a + ' ') || t.includes(a)));
  }
  function soldByOk(w) {
    const F = S.filters, others = F.soldByOthers !== false, walmart = !!F.soldByWalmart;
    if (others && walmart) return true;
    const wmSells = !!(w.walmartIsSeller || w.walmartInOffers);
    return walmart && !others ? wmSells : !wmSells;
  }
  function avoidBrand(b) {
    if (!b) return;
    const list = String(S.compliance.avoidBrands || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
    if (!list.some((x) => x.toLowerCase() === b.toLowerCase())) list.push(b);
    S.compliance.avoidBrands = list.join('\n');
    const ta = $('textarea[data-k="compliance.avoidBrands"]'); if (ta) ta.value = S.compliance.avoidBrands;
    saveSettings(); renderResults(); toast(`"${b}" added to brands to avoid${S.compliance.hideAvoided ? ' — its products are hidden' : ''}`);
  }

  function rowHTML(r) {
    const c = r.calc, w = r.walmart, s = r.sams, m = r.match.checks;
    const sc = r.score >= 75 ? 's1' : r.score >= 55 ? 's2' : 's3';
    const lbl = r.score >= 75 ? 'Strong' : r.score >= 55 ? 'Review' : 'Weak';
    return `<tr data-key="${esc(r.key)}">
      <td><div class="prod"><div class="imgs">${imgTag(s.image)}${imgTag(w.image)}</div><div>
        <div class="ptitle">${esc(s.name)}</div><div class="psub">Walmart: ${esc(w.name)}</div>
        <div class="tags">${matchTags(r)}</div>
        <div class="links"><a class="lnk s" href="${esc(s.url)}" target="_blank" rel="noopener">Sam's ↗</a><a class="lnk w" href="${esc(wmLink(w))}" target="_blank" rel="noopener">Walmart ↗</a><button class="lnk star ${saved.has(r.key) ? 'on' : ''}" data-star="${esc(r.key)}">★ ${saved.has(r.key) ? 'Saved' : 'Save'}</button>${r.brand ? `<button class="lnk ban" data-avoid="${esc(r.brand)}" title="Brand complained or you never want it — hide all its products">🚫 Brand</button>` : ''}</div>
        ${r.brand ? `<div class="brandtag">Brand: <b>${esc(r.brand)}</b></div>` : ''}
      </div></div></td>
      <td class="num">${r.split ? `<div class="money">${money(c.landed)}<small>${r.split.k === 1 ? 'per unit' : 'per ' + r.split.k + ' units'}</small><small class="splitnote">pack of ${r.split.N}: ${money(s.price)}</small></div>` : `<div class="money">${money(s.price)}<small>landed ${money(c.landed)}</small></div>`}</td>
      <td class="num"><div class="money">${money(w.price)}<small>${esc(c.group === 'default' ? 'Home/other' : (S.costs.referralRules[c.group] || {}).label || c.group)}</small></div></td>
      <td><div class="fees"><div class="tot">−${money(c.walmartFees).replace('$', '$')}</div>
        <div class="ln">${c.method === 'sheet' ? 'Wlm fee' : 'Referral'} ${c.refPct}%<b>${money(c.referral)}</b></div><div class="ln">WFS fee<b>${money(c.wfs)}</b></div>
        ${c.method === 'sheet' ? `<div class="ln">Prep<b>${money(c.prep)}</b></div>` : `<div class="ln">Inbound + prep<b>${money(c.inbound + c.prep)}</b></div><div class="ln">Storage + returns<b>${money(c.storage + c.returns)}</b></div>`}
        <div class="wt">${c.weightKnown ? `${c.unitLb} lb → ships ${c.shipLb} lb` : `<span style="color:var(--amber)">weight not found · ${c.shipLb} lb assumed</span>`}</div></div></td>
      <td class="num"><div class="profit ${c.profit < 0 ? 'neg' : ''}">${c.profit >= 0 ? '+' : ''}${money(c.profit)}</div><div class="pmeta">ROI ${c.roi}% · Margin ${c.margin}%</div>${r.fails.length ? `<div class="why">✗ ${esc(r.fails[0])}</div>` : ''}</td>
      <td><div class="kv">${(w.reviews || 0).toLocaleString()} reviews${w.rating ? ` · ${w.rating.toFixed(1)}★` : ''}<br>Sales ${salesText(w)}</div></td>
      <td><div class="kv">${w.sellerCount ?? '?'} seller${w.sellerCount === 1 ? '' : 's'}<br>${soldTag(w)}</div></td>
      <td><div class="score ${sc}" style="--v:${r.score}"><div class="in"><b>${r.score}</b><small>${lbl}</small></div></div>${r.risk ? `<div class="risk r-${r.risk.level}" title="${esc(r.risk.items.filter((x) => x.sev !== 'info').map((x) => x.text).join('\n'))}">${I('shield', { low: 'green', medium: 'gold', high: 'red', blocked: 'red' }[r.risk.level])}${{ low: 'Low', medium: 'Medium', high: 'High', blocked: 'Blocked' }[r.risk.level]} risk</div>` : ''}${r.flags.length ? `<div class="kv" style="color:var(--amber);margin-top:6px">⚠ ${r.flags.length} note${r.flags.length > 1 ? 's' : ''}</div>` : ''}</td>
    </tr>`;
  }

  function renderResults() {
    counts();
    const list = filtered();
    $('#resBody').innerHTML = list.slice(0, 400).map(rowHTML).join('');
    SWF.Icons.hydrate($('#resBody'));
    $('#resEmpty').style.display = list.length ? 'none' : 'flex';
  }

  function openDrawer(key) {
    const r = results[key]; if (!r) return;
    recalc(r);
    const c = r.calc, s = r.sams, w = r.walmart, F = S.filters;
    $('#drawerBody').innerHTML = `
      <h2 style="font-size:17px;padding-right:40px">${esc(s.name)}</h2>
      <p class="muted" style="margin:4px 0 0">Found via "${esc(r.keyword)}" · ${esc(r.category)} · ${new Date(r.foundAt).toLocaleString()}</p>
      ${r.bundle ? `<div class="splitbox">${I('box', 'orange', 'md')}<div><b>Bundle</b> — buy <b>${r.bundle.j}</b> of this Sam's item (${money(r.sams.price)} each = ${money(r.sams.price * r.bundle.j)}) and sell them together as the Walmart <b>${r.bundle.j}-pack</b> listing at ${money(r.walmart.price)}. Package and label the units exactly as the listing shows.</div></div>` : ''}
      ${r.split ? `<div class="splitbox">${I('layers', 'orange', 'md')}<div><b>Bulk split</b> — buy the Sam's pack of <b>${r.split.N}</b> for ${money(r.sams.price)} (${money(r.sams.price / r.split.N)} each) and sell <b>${r.split.k === 1 ? 'single units' : r.split.k + '-packs'}</b> on Walmart at ${money(r.walmart.price)}. One Sam's pack = <b>${Math.floor(r.split.N / r.split.k)} Walmart sale${Math.floor(r.split.N / r.split.k) > 1 ? 's' : ''}</b> = about <b>${money(c.profit * Math.floor(r.split.N / r.split.k))}</b> profit per pack.</div></div>` : ''}
      <div class="dside">
        <div class="dbox s"><h4>Sam's Club — buy</h4>${imgTag(s.image)}<div class="t">${esc(s.name)}</div>
          <div class="kv mt8">Price <b>${money(s.price)}</b>${s.unitPrice ? ` · ${esc(s.unitPrice)}` : ''}<br>${s.reviews || 0} reviews${s.rating ? ` · ${Number(s.rating).toFixed(1)}★` : ''}<br>Item ${esc(s.id)}</div>
          <div class="links mt8"><a class="lnk s" href="${esc(s.url)}" target="_blank" rel="noopener">Open on Sam's Club ↗</a></div></div>
        <div class="dbox w"><h4>Walmart — sell</h4>${imgTag(w.image)}<div class="t">${esc(w.name)}</div>
          <div class="kv mt8">Price <b>${money(w.price)}</b> · ${w.sellerCount ?? '?'} sellers · ${soldTag(w)}<br>
          ${(w.reviews || 0).toLocaleString()} reviews${w.rating ? ` · ${Number(w.rating).toFixed(1)}★` : ''} · Sales ${w.sales ? esc(w.sales.raw) + ` (~${w.sales.monthly}/mo)` : 'not shown'}<br>
          ${w.weightLabel ? esc(w.weightLabel) : 'Weight not listed'}${w.dimensions ? '<br>' + esc(w.dimensions) : ''}<br>
          ${w.categoryPath ? esc(w.categoryPath) : ''}<br>Item ${esc(w.id)}${w.sellerName ? ` · Buy box: ${esc(w.sellerName)}` : ''}</div>
          <div class="links mt8"><a class="lnk w" href="${esc(w.url)}" target="_blank" rel="noopener">Open on Walmart ↗</a></div></div>
      </div>
      <ul class="notes">${r.fails.map((f) => `<li class="f">✗ ${esc(f)}</li>`).join('')}${r.flags.map((f) => `<li class="w">⚠ ${esc(f)}</li>`).join('')}</ul>
      <div class="tags">${matchTags(r)}<span class="tag n">Title ${r.match.checks.title}%</span>
        ${r.match.checks.samsCount || r.match.checks.wmCount ? `<span class="tag n">Pieces ${r.match.checks.samsCount ?? '–'} vs ${r.match.checks.wmCount ?? '–'}</span>` : ''}
        ${r.match.checks.samsSize || r.match.checks.wmSize ? `<span class="tag n">Size ${SWF.Match.fmtOz(r.match.checks.samsSize)} vs ${SWF.Match.fmtOz(r.match.checks.wmSize)}</span>` : ''}</div>
      <div class="headline ${r.status === 'pass' ? '' : 'bad'} mt12"><div class="big">${money(c.profit)} <span style="font-size:14px;font-weight:650">net profit / unit</span></div>
        <div class="sub">ROI ${c.roi}% · Margin ${c.margin}% · Score ${r.score}/100</div>
        <div class="meta"><div>Break-even Walmart price<b>${money(c.breakEven)}</b></div><div>Price for $${F.minProfit} profit<b>${money(Fees.calc({ buy: c.buy, sell: c.sell, weightLb: c.weightKnown ? c.unitLb : null, group: c.group }, S.costs).priceFor(F.minProfit))}</b></div></div></div>
      ${r.risk ? `<div class="safetybox s-${r.risk.level}"><div class="sb-h">${I('shield', { low: 'green', medium: 'gold', high: 'red', blocked: 'red' }[r.risk.level], 'md')}<div><b>Listing safety: ${{ low: 'Low', medium: 'Medium', high: 'High', blocked: 'Blocked' }[r.risk.level]} risk</b><span>Brand: ${esc(r.brand || '—')} · Walmart policy &amp; brand-complaint check</span></div>
        <button class="btn3d b-red small" id="btnAvoidBrand" data-brand="${esc(r.brand || '')}">${I('ban', 'red')}<span>Avoid this brand</span></button></div>
        <ul>${r.risk.items.map((x) => `<li class="sv-${x.sev}">${{ block: '⛔', high: '▲', medium: '●', low: '✓', info: 'ℹ' }[x.sev]} ${esc(x.text)}</li>`).join('')}</ul>
        <p class="hint">Screening aid based on Walmart Marketplace policies — confirm category approval in Seller Center before listing.</p></div>` : ''}
      <div class="mt16">${breakdownHTML(c)}</div>
      ${plannerHTML(c, r)}
      <p class="hint">Before buying: open both links, confirm identical product and pack size, check the price history and whether your Walmart account needs brand or category approval.</p>`;
    SWF.Icons.hydrate($('#drawerBody'));
    updatePlanner(c, r);
    $('#plQty').addEventListener('input', () => updatePlanner(c, r));
    const ab = $('#btnAvoidBrand');
    if (ab) ab.addEventListener('click', () => { avoidBrand(ab.dataset.brand); $('#drawer').classList.remove('open'); });
    $('#drawer').classList.add('open');
  }

  // ---------------- CSV ----------------
  function exportCSV() {
    const list = filtered();
    if (!list.length) return toast('Nothing to export in this view');
    const cols = [
      ['Status', (r) => (r.status === 'pass' ? 'Profitable' : 'Not passing')], ['Score', (r) => r.score],
      ["Sam's Club title", (r) => r.sams.name], ["Sam's Club price", (r) => r.sams.price], ["Sam's landed cost", (r) => r.calc.landed], ["Sam's Club URL", (r) => r.sams.url],
      ['Walmart title', (r) => r.walmart.name], ['Walmart price', (r) => r.walmart.price], ['Walmart URL', (r) => r.walmart.url],
      ['Referral %', (r) => r.calc.refPct], ['Referral fee', (r) => r.calc.referral], ['WFS fee', (r) => r.calc.wfs], ['Inbound', (r) => r.calc.inbound], ['Prep', (r) => r.calc.prep],
      ['Storage', (r) => r.calc.storage], ['Returns reserve', (r) => r.calc.returns], ['Other', (r) => r.calc.other + r.calc.surcharge], ['Total Walmart fees', (r) => r.calc.walmartFees],
      ['Net profit', (r) => r.calc.profit], ['ROI %', (r) => r.calc.roi], ['Margin %', (r) => r.calc.margin], ['Break-even price', (r) => r.calc.breakEven],
      ['Unit weight lb', (r) => (r.calc.weightKnown ? r.calc.unitLb : '')], ['Shipping weight lb', (r) => r.calc.shipLb], ['Weight source', (r) => (r.calc.weightKnown ? 'Walmart' : 'Assumed')],
      ['Walmart reviews', (r) => r.walmart.reviews], ['Walmart rating', (r) => r.walmart.rating ?? ''], ['Monthly sales (est.)', (r) => (r.walmart.sales ? r.walmart.sales.monthly : '')], ['Sales signal', (r) => (r.walmart.sales ? r.walmart.sales.raw : 'not shown')],
      ['Walmart sellers', (r) => r.walmart.sellerCount ?? ''], ['Sold by', (r) => (r.walmart.walmartIsSeller ? 'Walmart.com' : (r.walmart.sellerName || 'Other seller') + (r.walmart.walmartInOffers ? ' (Walmart also sells)' : ''))], ['Brand', (r) => r.brand || ''], ['Walmart category', (r) => r.walmart.categoryPath],
      ['Match %', (r) => r.match.score], ['Brand', (r) => r.match.checks.brand], ['Count', (r) => r.match.checks.count], ['Size', (r) => r.match.checks.size], ['Image', (r) => r.image.label],
      ['Listing risk', (r) => (r.risk ? r.risk.level : '')], ['Risk reasons', (r) => (r.risk ? r.risk.items.filter((x) => x.sev !== 'info').map((x) => x.text).join('; ') : '')], ['Brand', (r) => r.brand || ''],
      ['Failed checks', (r) => r.fails.join('; ')], ['Notes', (r) => r.flags.join('; ')], ['Keyword', (r) => r.keyword], ['Source category', (r) => r.category],
      ["Sam's image", (r) => r.sams.image], ['Walmart image', (r) => r.walmart.image], ['Found at', (r) => new Date(r.foundAt).toISOString()]
    ];
    const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const csv = '﻿' + [cols.map((c) => c[0]).join(','), ...list.map((r) => cols.map((c) => cell(c[1](r))).join(','))].join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `samsclub-walmart-${view.filter}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast(`Exported ${list.length} rows`);
  }

  // Export rows in the same column order as the NBK Trade order-management sheet.
  function exportOrderSheet() {
    const list = filtered();
    if (!list.length) return toast('Nothing to export in this view');
    const head = ['Order date', 'Item name', 'SKU', 'Walmart link', 'Supplier link', 'Item pack qty', 'remnd ord case', 'remnd ord pcs', 'actual order qty', 'total cost', 'cost per unit', 'Sale price', 'surce', 'WFS', 'Prep', 'Wlm fee', 'Profit', 'ROI'];
    const cell = (v) => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const rows = list.map((r) => {
      const c = r.calc;
      return ['', r.walmart.name, '', r.walmart.url, r.sams.url, r.split ? r.split.N : r.bundle ? r.bundle.j : 1, '', '', '', '', '', c.sell.toFixed(2), c.landed.toFixed(2), (c.wfs ?? 0).toFixed(2), c.prep.toFixed(2), c.referral.toFixed(2), c.profit.toFixed(2), c.roi.toFixed(2) + '%'].map(cell).join(',');
    });
    const blob = new Blob(['\ufeff' + [head.join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `order-sheet-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    toast(`Exported ${list.length} rows in order-sheet format`);
  }

  function plannerHTML(c, r) {
    if (r && r.split) return `<div class="planner"><h4>${I('box', 'indigo')}Order planner — bulk split</h4>
      <div class="pl-row"><label class="fld"><span>Sam's packs to buy</span><input type="number" min="1" value="5" id="plQty"></label>
      <div class="pl-out" id="plOut"></div></div></div>`;
    return `<div class="planner"><h4>${I('box', 'indigo')}Order planner</h4>
      <div class="pl-row"><label class="fld"><span>Units to order</span><input type="number" min="1" value="20" id="plQty"></label>
      <div class="pl-out" id="plOut"></div></div></div>`;
  }
  function updatePlanner(c, r) {
    const q = Math.max(0, parseInt(($('#plQty') || {}).value, 10) || 0);
    const o = $('#plOut'); if (!o) return;
    if (r && r.split) {
      const sales = Math.floor(r.split.N / r.split.k) * q;
      o.innerHTML = `<div><span>Sam's cost (${q} packs)</span><b>${money(r.sams.price * q)}</b></div><div><span>Walmart units to list</span><b>${sales}</b></div><div><span>Expected profit</span><b class="g">${money(c.profit * sales)}</b></div>`;
      return;
    }
    o.innerHTML = `<div><span>Total cost</span><b>${money(c.landed * q)}</b></div><div><span>Expected profit</span><b class="g">${money(c.profit * q)}</b></div><div><span>Walmart revenue</span><b>${money(c.sell * q)}</b></div>`;
  }

  // ---------------- history ----------------
  function onCheck(c) {
    hist.checks.unshift(c);
    if (hist.checks.length > 6000) hist.checks.length = 6000;
    if (c.ok) {
      runFound.unshift(c);
      $('#foundBox').classList.remove('hidden');
      $('#foundN').textContent = runFound.length;
      $('#foundList').innerHTML = runFound.slice(0, 6).map((f) => `<li>${imgTag(f.wm ? f.wm.image : f.sams.image)}<div class="mn"><a class="t" href="${esc(f.wm.url)}" target="_blank" rel="noopener">${esc(f.wm.name)}</a><div class="s">Sam's ${money(f.sams.price)} → Walmart ${money(f.wm.price)}</div></div><b class="fp">+${money(f.profit)}</b><a class="lnk s" href="${esc(f.sams.url)}" target="_blank" rel="noopener">Sam's ↗</a></li>`).join('');
    }
    saveHist(); updateHistCount();
  }
  function onRunEnd(r) {
    r.found = runFound.slice();
    hist.runs.unshift(r);
    if (hist.runs.length > 300) hist.runs.length = 300;
    store.set({ swf_hist: hist }); updateHistCount();
    if ($('#tab-history').classList.contains('active')) renderHistory();
  }
  function updateHistCount() {
    $('#histCount').textContent = hist.runs.length;
    $('#hScans').textContent = hist.runs.length;
    $('#hProfit').textContent = hist.checks.filter((c) => c.ok).length;
    $('#hChecked').textContent = hist.checks.length;
  }
  const fmtDate = (t) => new Date(t).toLocaleString('en-US', { month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  function checkRow(c) {
    return `<tr><td class="ht">${fmtDate(c.t)}</td>
      <td><div class="hp">${imgTag(c.sams.image)}<div><a class="t" href="${esc(c.sams.url)}" target="_blank" rel="noopener">${esc(c.sams.name)}</a><div class="s">Sam's ${money(c.sams.price)} · "${esc(c.keyword || '')}"</div></div></div></td>
      <td>${c.wm ? `<div class="hp">${imgTag(c.wm.image)}<div><a class="t" href="${esc(c.wm.url)}" target="_blank" rel="noopener">${esc(c.wm.name)}</a><div class="s">Walmart ${money(c.wm.price)} · ${c.wm.reviews || 0} reviews</div></div></div>` : '<span class="muted">—</span>'}</td>
      <td>${c.ok ? `<span class="profit">+${money(c.profit)}</span><div class="pmeta">ROI ${c.roi}%</div>` : `<span class="why">${esc(c.reason)}</span>`}</td></tr>`;
  }
  function renderHistory() {
    const q = hview.q.trim().toLowerCase();
    const body = $('#histBody');
    if (hview.tab === 'scans') {
      const runs = hist.runs.filter((r) => !q || (r.keywords.join(' ') + ' ' + r.categories.join(' ')).toLowerCase().includes(q));
      body.innerHTML = runs.length ? `<div class="runs">${runs.map((r, i) => {
        const st = r.stats; const mins = ((r.endedAt - r.startedAt) / 60000).toFixed(1);
        return `<details class="run"><summary><div class="r-when"><b>${fmtDate(r.startedAt)}</b><span>${mins} min${r.preset ? ' · preset: ' + esc(r.preset) : ''}</span></div>
          <div class="r-what">${esc(r.categories.join(', '))}<span>${esc(r.keywords.slice(0, 6).join(', '))}${r.keywords.length > 6 ? ` +${r.keywords.length - 6} more` : ''}</span></div>
          <div class="r-nums"><span><b>${st.samsScanned}</b>scanned</span><span><b>${st.walmartChecked}</b>checked</span><span class="g"><b>${st.profitable}</b>profitable</span></div><span class="chev">▾</span></summary>
          <div class="r-body">${r.found && r.found.length ? `<table class="htable"><tbody>${r.found.map(checkRow).join('')}</tbody></table>` : '<p class="muted">No profitable products in this scan.</p>'}</div></details>`;
      }).join('')}</div>` : emptyHist('No scans yet — finished and stopped scans are saved here.');
    } else {
      const list = hist.checks.filter((c) => (hview.tab !== 'profit' || c.ok) && (!q || `${c.sams.name} ${c.wm ? c.wm.name : ''} ${c.keyword} ${c.reason}`.toLowerCase().includes(q)));
      body.innerHTML = list.length ? `<div class="table-wrap"><table class="res htable"><thead><tr><th>When</th><th>Sam's Club</th><th>Walmart</th><th>Result</th></tr></thead><tbody>${list.slice(0, 500).map(checkRow).join('')}</tbody></table></div>${list.length > 500 ? `<p class="hint">Showing the newest 500 of ${list.length}. Use search or Export for everything.</p>` : ''}` : emptyHist('Nothing here yet.');
    }
  }
  const emptyHist = (t) => `<div class="empty"><i class="gi gi-xl c-gold">${SWF.Icons.svg('clock')}</i><b>${t}</b></div>`;
  function exportHistory() {
    const list = hview.tab === 'profit' ? hist.checks.filter((c) => c.ok) : hist.checks;
    if (!list.length) return toast('History is empty');
    const cell = (v) => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
    const head = ['When', 'Keyword', "Sam's title", "Sam's price", "Sam's link", 'Walmart title', 'Walmart price', 'Walmart link', 'Walmart reviews', 'Result', 'Profit', 'ROI %'];
    const rows = list.map((c) => [new Date(c.t).toISOString(), c.keyword, c.sams.name, c.sams.price, c.sams.url, c.wm ? c.wm.name : '', c.wm ? c.wm.price : '', c.wm ? c.wm.url : '', c.wm ? c.wm.reviews : '', c.ok ? 'Profitable' : c.reason, c.ok ? c.profit : '', c.ok ? c.roi : ''].map(cell).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + [head.join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `finder-history-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    toast(`Exported ${list.length} rows`);
  }

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('show'), 2600);
  }

  // ---------------- engine ----------------
  const engine = new SWF.Engine({
    onLog, onStats, onSams, onWalmart, onResult, onState, onBlocked, onCheck, onRunEnd,
    onAiError: (m) => { toast('AI: ' + m); updateAiUi(); },
    getSettings: () => S,
    keywordWins: () => {
      const w = {};
      for (const r of Object.values(results)) {
        const k = String(r.keyword || '').toLowerCase(); if (!k) continue;
        w[k] = w[k] || { wins: 0, tried: 0 }; w[k].tried++; if (r.status === 'pass') w[k].wins++;
      }
      return w;
    },
    getSeen: (id) => seen[id],
    markSeen: (id) => { seen[id] = Date.now(); saveSeen(); $('#seenCount').textContent = Object.keys(seen).length; },
    onFinish: (st) => { toast(`Scan finished — ${st.profitable} profitable products`); renderResults(); saveCache(); }
  });
  function saveCache() { const c = engine.exportCache(); store.set({ swf_cache: c }); const el = $('#cacheCount'); if (el) el.textContent = Object.keys(c).length; }
  setInterval(() => { if (engine.state === 'running') saveCache(); }, 120000);

  async function systemCheck() {
    const out = $('#checkOut');
    engine.cache.clear();
    if (engine.state !== 'idle') return toast('Stop the scan first');
    out.innerHTML = '<li>Opening Sam\'s Club and Walmart…</li>';
    const add = (cls, t) => { const li = document.createElement('li'); li.className = cls; li.textContent = t; out.append(li); };
    engine.state = 'checking';
    try {
      const s = await engine.page('sams', S.advanced.samsSearchUrl.replace('{q}', 'coffee').replace('{page}', 1), 'sams-search');
      if (s && s.ok && s.items.length) add('ok', `✓ Sam's Club: read ${s.items.length} products from a test search (e.g. "${s.items[0].name.slice(0, 60)}" ${money(s.items[0].price)}).`);
      else add('bad', `✗ Sam's Club: ${s && s.blocked ? 'human check shown — complete it in the tab and run again' : (s && s.error) || 'could not read products'}.`);
      const w = await engine.page('walmart', S.advanced.walmartSearchUrl.replace('{q}', 'coffee'), 'walmart-search');
      if (w && w.ok && w.items.length) {
        add('ok', `✓ Walmart search: read ${w.items.length} products.`);
        const it = await engine.page('walmart', S.advanced.walmartItemUrl.replace('{id}', w.items[0].id), 'walmart-item', w.items[0].id);
        if (it && it.ok && it.product) {
          const p = it.product;
          add('ok', `✓ Walmart item page: price ${money(p.price)}, ${p.reviews} reviews, sellers ${p.sellerCount ?? 'n/a'}, weight ${p.weightLb ? p.weightLb.toFixed(2) + ' lb' : 'n/a'}.`);
          add(p.sales ? 'ok' : 'warn', p.sales ? `✓ Sales signal found: "${p.sales.raw}"` : '• This item shows no "bought" badge — monthly sales will be marked "not shown" when Walmart hides it.');
        } else add('bad', `✗ Walmart item page: ${(it && it.error) || 'could not read'}`);
      } else add('bad', `✗ Walmart: ${w && w.blocked ? 'human check shown — complete it in the tab and run again' : (w && w.error) || 'could not read products'}.`);
    } catch (e) { add('bad', '✗ ' + e.message); }
    engine.state = 'idle'; onState('idle');
    out.firstElementChild.remove();
  }

  // ---------------- events ----------------
  function wire() {
    $$('.tab').forEach((t) => t.addEventListener('click', () => {
      $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
      document.body.classList.toggle('on-store', t.dataset.tab === 'store');
      $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'tab-' + t.dataset.tab));
      if (t.dataset.tab === 'results') renderResults();
      if (t.dataset.tab === 'history') renderHistory();
    }));
    $('#btnStart').addEventListener('click', () => {
      if (!canScan) return toast('Open this in the desktop app or load it as a Chrome extension to scan');
      runFound = []; $('#foundBox').classList.add('hidden'); $('#foundList').innerHTML = ''; $('#reasons').classList.add('hidden');
      engine.run();
    });
    $('#btnPause').addEventListener('click', () => (engine.state === 'paused' ? engine.resume() : engine.pause()));
    $('#btnResume2').addEventListener('click', () => engine.resume());
    $('#btnShowBlocked').addEventListener('click', async () => { if (blockedTab) { try { await SWF.Platform.show(blockedTab); } catch (e) { toast('That window was closed'); } } });
    $('#btnStop').addEventListener('click', () => engine.stop());
    $('#btnExport').addEventListener('click', exportCSV);
    $('#btnExportSheet').addEventListener('click', exportOrderSheet);
    $('#aiProvider').addEventListener('change', (e) => { S.ai.provider = e.target.value; provView = e.target.value; SWF.AI.reset(); saveSettings(); renderAiProviders(); updateAiUi(); });
    $('#aiBackup').addEventListener('change', (e) => { S.ai.backup = e.target.value; SWF.AI.reset(); saveSettings(); updateAiUi(); });
    $('#btnWinners').addEventListener('click', moreLikeWinners);
    if (isDesktop) {
      document.body.classList.add('is-desktop');
      $$('[data-open-site]').forEach((b) => b.addEventListener('click', () => window.desktop.browser.openForLogin(b.dataset.openSite)));
      $('#btnShowHelpers').addEventListener('click', () => window.desktop.browser.showAll());
      // In-app browser panel: every Sam's Club / Walmart page is shown inside this window.
      const D = window.desktop.inapp;
      let shown = null;
      const measure = () => {
        if (!shown) return;
        const r = $('#inappSlot').getBoundingClientRect();
        D.rect({ x: r.left, y: r.top, w: r.width, h: r.height });
      };
      const reasons = { check: ['"Robot or human?" — press & hold below; the scan then continues by itself', 'warn'], login: ['Sign in, then click Hide — the app remembers it', ''], browsers: ['Scan browser — the scan keeps running when you hide this', ''], 'Product page': ['Product page', ''] };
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
    } else {
      // Chrome: the same button shows the hidden scan window.
      const hb = $('#btnShowHelpers');
      hb.classList.remove('desktop-only'); hb.lastChild.textContent = 'Scan window'; hb.title = 'Show the hidden Sam\'s Club / Walmart scan window';
      hb.addEventListener('click', () => SWF.Platform.showAll && SWF.Platform.showAll());
    }
    startScheduler();
    $('#btnAiIdeas').addEventListener('click', aiIdeas);
    $('#btnHistory').addEventListener('click', () => $('.tab[data-tab="history"]').click());
    $$('#histSeg button').forEach((b) => b.addEventListener('click', () => { $$('#histSeg button').forEach((x) => x.classList.toggle('on', x === b)); hview.tab = b.dataset.h; renderHistory(); }));
    $('#histSearch').addEventListener('input', debounce((e) => { hview.q = e.target.value; renderHistory(); }, 150));
    $('#btnHistExport').addEventListener('click', exportHistory);
    $('#btnHistClear').addEventListener('click', () => { if (!confirmInline('#btnHistClear', 'Click again to clear history')) return; hist = { runs: [], checks: [] }; store.set({ swf_hist: hist }); updateHistCount(); renderHistory(); toast('History cleared'); });
    $$('.preset').forEach((b) => b.addEventListener('click', () => applyPreset(b.dataset.p)));
    $$('[data-k^="filters."]').forEach((el) => el.addEventListener('input', () => { S.preset = ''; $$('.preset').forEach((b) => b.classList.remove('on')); }));
    $('#catAll').addEventListener('click', () => { S.search.categories = SWF.CATEGORIES.map((c) => c.id); renderCats(); renderChips(); saveSettings(); });
    $('#catNone').addEventListener('click', () => { S.search.categories = []; renderCats(); renderChips(); saveSettings(); });

    $$('#resFilter button').forEach((b) => b.addEventListener('click', () => { $$('#resFilter button').forEach((x) => x.classList.toggle('on', x === b)); view.filter = b.dataset.f; renderResults(); }));
    $('#resSearch').addEventListener('input', debounce((e) => { view.q = e.target.value; renderResults(); }, 150));
    $('#resSort').addEventListener('change', (e) => { view.sort = e.target.value; renderResults(); });
    $('#resBody').addEventListener('click', (e) => {
      const av = e.target.closest('[data-avoid]');
      if (av) { e.stopPropagation(); avoidBrand(av.dataset.avoid); return; }
      const star = e.target.closest('[data-star]');
      if (star) { e.stopPropagation(); const k = star.dataset.star; saved.has(k) ? saved.delete(k) : saved.add(k); saveResults(); renderResults(); return; }
      if (e.target.closest('a')) return;
      const tr = e.target.closest('tr[data-key]'); if (tr) openDrawer(tr.dataset.key);
    });
    $('#btnClearResults').addEventListener('click', () => {
      if (!confirmInline('#btnClearResults', 'Click again to clear (saved items stay)')) return;
      for (const k of Object.keys(results)) if (!saved.has(k)) delete results[k];
      saveResults(); renderResults(); toast('Results cleared');
    });
    $$('[data-close]').forEach((x) => x.addEventListener('click', () => $('#drawer').classList.remove('open')));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#drawer').classList.remove('open'); });

    ['#cBuy', '#cSell', '#cWt', '#cQty', '#cGroup'].forEach((s) => $(s).addEventListener('input', renderCalc));

    $('#btnCheck').addEventListener('click', () => { if (canScan) systemCheck(); else toast('Open in the desktop app or Chrome extension first'); });
    $('#btnBackup').addEventListener('click', () => {
      const safe = JSON.parse(JSON.stringify(S)); if (safe.ai && safe.ai.providers) Object.values(safe.ai.providers).forEach((pv) => { pv.key = ''; });
      const blob = new Blob([JSON.stringify({ app: 'swf', version: SWF.VERSION, settings: safe }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `finder-settings-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    });
    $('#restoreFile').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const j = JSON.parse(await f.text());
        if (!j.settings) throw new Error('not a settings backup');
        const keys = {}; Object.entries((S.ai && S.ai.providers) || {}).forEach(([id, pv]) => { keys[id] = pv.key; });
        S = SWF.deepMerge(SWF.DEFAULT_SETTINGS, SWF.migrate(j.settings));
        Object.entries(keys).forEach(([id, k]) => { if (k && S.ai.providers[id] && !S.ai.providers[id].key) S.ai.providers[id].key = k; });
        await store.set({ swf_settings: S }); location.reload();
      } catch (err) { toast('Restore failed: ' + err.message); }
    });
    $('#btnClearCache').addEventListener('click', () => { engine.cache.clear(); store.set({ swf_cache: {} }); $('#cacheCount').textContent = 0; toast('Saved Walmart pages cleared'); });
    $('#btnClearSeen').addEventListener('click', () => { seen = {}; store.set({ swf_seen: {} }); $('#seenCount').textContent = 0; toast('History cleared'); });
    $('#btnReset').addEventListener('click', async () => {
      if (!confirmInline('#btnReset', 'Click again to reset all settings')) return;
      S = SWF.deepMerge(SWF.DEFAULT_SETTINGS, {}); await store.set({ swf_settings: S }); location.reload();
    });
    $('#btnClearLog').addEventListener('click', () => { logs = []; $('#logList').innerHTML = ''; saveLog(); });
    if (!isDesktop) window.addEventListener('beforeunload', (e) => { if (engine.state === 'running' || engine.state === 'paused') { e.preventDefault(); e.returnValue = ''; } });
  }

  // Two-click confirmation without browser dialogs.
  function confirmInline(sel, msg) {
    const b = $(sel);
    if (b.dataset.armed) { delete b.dataset.armed; b.innerHTML = b._orig; b.classList.remove('armed'); return true; }
    b._orig = b.innerHTML; b.dataset.armed = '1'; b.classList.add('armed');
    b.innerHTML = `<span>${esc(msg)}</span>`;
    setTimeout(() => { if (b.dataset.armed) { delete b.dataset.armed; b.innerHTML = b._orig; b.classList.remove('armed'); } }, 3500);
    return false;
  }

  function startClock() {
    const f = () => { $('#clockText').textContent = new Date().toLocaleString('en-US', { weekday: 'short', month: 'short', day: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }); };
    f(); setInterval(f, 15000);
  }

  const PRESETS = {
    sheet:   { samsMin: 2, samsMax: 10, walmartMin: 8, walmartMax: 20, minProfit: 2, minROI: 30, minReviews: 50, minMonthlySales: 300, unknownSales: 'flag', minSellers: 1, maxSellers: 20, strictness: 'smart', minAgree: 2, matchMin: 70 },
    target:  { samsMin: 5, samsMax: 10, walmartMin: 12, walmartMax: 30, minProfit: 5, minROI: 30, minReviews: 100, minMonthlySales: 500, unknownSales: 'flag', minSellers: 1, maxSellers: 15, strictness: 'smart', minAgree: 2, matchMin: 75 },
    explore: { samsMin: 1, samsMax: 15, walmartMin: 6, walmartMax: 35, minProfit: 1.5, minROI: 20, minReviews: 20, minMonthlySales: 0, unknownSales: 'flag', minSellers: 1, maxSellers: 30, strictness: 'smart', minAgree: 1, matchMin: 65 }
  };
  // Daily auto-scan (like the automated scans of big sourcing tools). Runs while the app is open.
  function startScheduler() {
    const tick = () => {
      const sc = S.schedule || {};
      if (!sc.enabled || !sc.time || engine.state !== 'idle' || !canScan) return;
      const d = new Date();
      const today = d.toISOString().slice(0, 10);
      const [hh, mm] = sc.time.split(':').map(Number);
      const due = d.getHours() > hh || (d.getHours() === hh && d.getMinutes() >= mm);
      const late = (d.getHours() * 60 + d.getMinutes()) - (hh * 60 + mm);
      if (due && late <= 180 && sc.lastRun !== today) {
        sc.lastRun = today; saveSettings();
        toast('Daily auto-scan started');
        try { SWF.Platform.notify('Daily auto-scan started', 'Scanning with your saved settings — you will get a notification when it finishes.'); } catch (e) { /* optional */ }
        $('#btnStart').click();
      }
    };
    setInterval(tick, 30000); setTimeout(tick, 5000);
  }

  function applyPreset(name) {
    Object.assign(S.filters, PRESETS[name]);
    S.preset = name;
    $$('[data-k^="filters."]').forEach((el) => { const v = getPath(S, el.dataset.k); if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? ''; });
    $$('.preset').forEach((b) => b.classList.toggle('on', b.dataset.p === name));
    saveSettings(); renderChips(); renderResults();
    toast('Filters set: ' + $(`.preset[data-p="${name}"] b`).textContent);
  }

  // ---------------- AI providers ----------------
  let provView = null;
  function renderAiProviders() {
    const P = SWF.AI.PROVIDERS;
    const opts = (withNone) => (withNone ? '<option value="">— none —</option>' : '') + Object.entries(P).map(([id, p]) => `<option value="${id}">${esc(p.label)}</option>`).join('');
    $('#aiProvider').innerHTML = opts(false); $('#aiProvider').value = S.ai.provider;
    $('#aiBackup').innerHTML = opts(true); $('#aiBackup').value = S.ai.backup || '';
    provView = provView || S.ai.provider;
    $('#provTabs').innerHTML = Object.entries(P).map(([id, p]) => {
      const c = S.ai.providers[id] || {};
      const has = p.noKey || (c.key || '').trim();
      return `<button type="button" class="ptab ${id === provView ? 'on' : ''}" data-p="${id}">${esc(p.label.split(' — ')[0].replace(/ \\(.*\\)/, ''))}${p.free ? '<i class="free">FREE</i>' : ''}${has ? '<i class="dot"></i>' : ''}</button>`;
    }).join('');
    $$('#provTabs .ptab').forEach((b) => b.addEventListener('click', () => { provView = b.dataset.p; renderAiProviders(); }));
    renderProvBox();
  }
  function renderProvBox() {
    const id = provView, p = SWF.AI.PROVIDERS[id];
    const c = S.ai.providers[id] = S.ai.providers[id] || {};
    const showBase = id === 'ollama' || id === 'custom';
    $('#provBox').innerHTML = `
      <div class="pb-h"><b>${esc(p.label)}</b>${p.free ? '<span class="freebadge">Free option</span>' : ''}${p.keyUrl ? `<span class="muted">Key: ${esc(p.keyUrl)}</span>` : ''}</div>
      ${p.noKey ? '<p class="hint" style="margin-top:4px">Install Ollama on this computer and run a vision model (e.g. <code>ollama pull llava</code>). No key needed. Ollama must allow requests from Chrome extensions (OLLAMA_ORIGINS).</p>' : `
      <label class="fld"><span>API key</span><div class="keyrow"><input type="password" id="pvKey" placeholder="${esc(p.keyHint)}" autocomplete="off" spellcheck="false" value="${esc(c.key || '')}"><button class="btn3d b-slate small" id="pvShow" type="button"><span>Show</span></button></div></label>`}
      ${showBase ? `<label class="fld mt8"><span>Base URL</span><input type="text" id="pvBase" placeholder="https://…/v1" value="${esc(c.base || p.base || '')}"></label>` : ''}
      <label class="fld mt8"><span>Model</span><div class="keyrow"><input type="text" id="pvModel" list="pvModels" value="${esc(c.model || p.models[0] || '')}"><button class="btn3d b-slate small" id="pvLoad" type="button"><span>Load models</span></button></div>
        <datalist id="pvModels">${p.models.map((m) => `<option value="${esc(m)}">`).join('')}</datalist></label>
      <div class="row-gap mt12"><button class="btn3d b-purple" id="pvTest" type="button"><i class="gi c-purple gi-sm">${SWF.Icons.svg('check')}</i>Test this AI</button>
        <button class="btn3d b-slate small" id="pvMain" type="button"><span>Use as main AI</span></button><span class="ai-status" id="aiStatus"></span></div>`;
    const save = () => { saveSettings(); updateAiUi(); };
    const k = $('#pvKey'); if (k) k.addEventListener('input', () => { c.key = k.value.trim(); SWF.AI.reset(); save(); });
    const sh = $('#pvShow'); if (sh) sh.addEventListener('click', () => { k.type = k.type === 'password' ? 'text' : 'password'; sh.querySelector('span').textContent = k.type === 'password' ? 'Show' : 'Hide'; });
    const bs = $('#pvBase'); if (bs) bs.addEventListener('input', () => { c.base = bs.value.trim(); save(); });
    $('#pvModel').addEventListener('input', (e) => { c.model = e.target.value.trim(); SWF.AI.reset(); save(); });
    $('#pvMain').addEventListener('click', () => { S.ai.provider = id; $('#aiProvider').value = id; save(); toast(`${p.label.split(' — ')[0]} is now the main AI`); });
    $('#pvLoad').addEventListener('click', async () => {
      const st = $('#aiStatus'); st.className = 'ai-status'; st.textContent = 'Loading models…';
      try {
        const ids = await SWF.AI.listModels(S.ai, id);
        $('#pvModels').innerHTML = ids.map((m) => `<option value="${esc(m)}">`).join('');
        st.className = 'ai-status ok'; st.textContent = `${ids.length} models found — click the Model box to pick one`;
      } catch (e) { st.className = 'ai-status err'; st.textContent = e.message; }
    });
    $('#pvTest').addEventListener('click', async () => {
      const st = $('#aiStatus'); st.className = 'ai-status'; st.textContent = 'Testing…';
      if (id === 'custom' && c.base && !isDesktop && chrome.permissions) {
        try { const o = new URL(c.base).origin + '/*'; const ok = await chrome.permissions.request({ origins: [o] }); if (!ok) { st.className = 'ai-status err'; st.textContent = 'Permission for that address was not given'; return; } } catch (e) { st.className = 'ai-status err'; st.textContent = 'Base URL is not valid'; return; }
      }
      let cls, txt;
      try { const ms = await SWF.AI.test({ ...S.ai, enabled: true }, id); cls = 'ai-status ok'; txt = `Connected — ${c.model || p.models[0]} answered in ${(ms / 1000).toFixed(1)} s`; }
      catch (e) { cls = 'ai-status err'; txt = e.message; }
      SWF.AI.reset(); updateAiUi(); renderAiTabsOnly();
      const st2 = $('#aiStatus'); st2.className = cls; st2.textContent = txt;
    });
  }
  function renderAiTabsOnly() { const keep = provView; renderAiProviders(); provView = keep; }
  function updateAiUi() {
    const A = S.ai || {};
    const ready = SWF.AI.ready(A);
    const p = SWF.AI.PROVIDERS[A.provider];
    $('#aiPill').textContent = ready ? (p ? p.label.split(' — ')[0].replace(/ \(.*\)/, '') : 'On') : A.enabled ? 'Add key' : 'Off';
    $('#aiPill').className = 'ai-pill ' + (ready ? 'on' : A.enabled ? 'warn' : '');
    const u = SWF.AI.usage();
    $('#aiUsage').innerHTML = u.calls ? `This session: <b>${u.calls}</b> AI calls · ${(u.inTok / 1000).toFixed(1)}k in / ${(u.outTok / 1000).toFixed(1)}k out tokens${u.cost ? ` · Claude cost about <b>$${u.cost.toFixed(3)}</b>` : ''}${u.disabled ? `<br><span class="err">${esc(u.disabled)}</span>` : ''}` : `No AI calls yet.${u.disabled ? `<br><span class="err">${esc(u.disabled)}</span>` : ''}`;
  }

  // ---------------- keyword helpers ----------------
  function winnerTitles() {
    const seen = new Set(); const out = [];
    const add = (name) => { if (name && !seen.has(name)) { seen.add(name); out.push(name); } };
    Object.values(results).filter((r) => r.status === 'pass').forEach((r) => add(r.sams.name));
    hist.checks.filter((c) => c.ok).forEach((c) => add(c.sams.name));
    return out;
  }
  function addKeywords(list) {
    const cur = (S.search.customKeywords || '').split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
    const merged = [...new Set([...list, ...cur].map((x) => x.toLowerCase()))].slice(0, 80);
    S.search.customKeywords = merged.join('\n');
    $('textarea[data-k="search.customKeywords"]').value = S.search.customKeywords;
    saveSettings(); renderChips();
  }
  function moreLikeWinners() {
    const titles = winnerTitles();
    if (!titles.length) return toast('No profitable products yet — run a scan first');
    const kws = [];
    for (const t of titles) {
      const w = t.replace(/[®™()]/g, ' ').replace(/,.*$/, '').split(/\s+/).filter(Boolean);
      const brand = w[0] && w[0].length <= 3 && w[1] ? `${w[0]} ${w[1]}` : w[0];
      if (brand && !/member'?s/i.test(brand)) kws.push(brand.toLowerCase());
      const core = w.slice(0, 4).join(' ').toLowerCase();
      if (core) kws.push(core);
    }
    addKeywords([...new Set(kws)].slice(0, 40));
    toast(`Added ${Math.min(40, new Set(kws).size)} keywords from ${titles.length} winners`);
  }
  async function aiIdeas() {
    if (!SWF.AI.ready({ ...S.ai, enabled: true })) { $('#aiFold').open = true; return toast('Connect an AI first (AI assistant panel)'); }
    const b = $('#btnAiIdeas'); b.disabled = true; b.querySelector('span').textContent = 'Thinking…';
    try {
      const kws = await SWF.AI.keywordIdeas(winnerTitles(), { ...S.ai, enabled: true });
      if (!kws.length) throw new Error('No ideas returned');
      addKeywords(kws); toast(`AI added ${kws.length} keyword ideas`);
    } catch (e) { toast('AI keyword ideas: ' + e.message); }
    b.disabled = false; b.querySelector('span').textContent = 'AI keyword ideas'; updateAiUi();
  }

  function applyMethod() {
    document.body.classList.toggle('m-sheet', S.costs.method === 'sheet');
    document.body.classList.toggle('m-split', (S.search.mode || 'same') !== 'same');
  }


  // ---------------- Store scan (reverse sourcing) ----------------
  let stTargets = [], stResults = [], stHist = [], stView = { f: 'all', sort: 'profit', run: null };
  const ST = () => SWF.StoreScan;
  function stAdd(list, from) {
    const have = new Set(stTargets.map((t) => t.kind + t.id));
    let n = 0;
    for (const t of list) if (!have.has(t.kind + t.id)) { stTargets.push(t); have.add(t.kind + t.id); n++; }
    stRenderTargets(); store.set({ swf_store_targets: stTargets });
    toast(n ? `${n} new link${n > 1 ? 's' : ''} added${from ? ' from ' + from : ''}` : 'No new Walmart store or product links found' + (from ? ' in ' + from : ''));
  }
  function stRenderTargets() {
    const stores = stTargets.filter((t) => t.kind === 'store').length, items = stTargets.length - stores;
    $('#stTargets').innerHTML = stTargets.length
      ? `<div class="muted" style="width:100%;font-size:11.5px">${stores} store${stores === 1 ? '' : 's'}${items ? ` + ${items} product link${items === 1 ? '' : 's'}` : ''} — <a href="#" id="stClearTargets">remove all</a></div>` +
        stTargets.slice(0, 200).map((t, i) => `<span class="st-chip ${t.kind}" title="${esc(t.url)}">${t.kind === 'store' ? 'Store ' : 'Item '}${esc(t.name || t.id)}<button data-rm="${i}" title="Remove">×</button></span>`).join('')
      : '<span class="muted">No stores added yet.</span>';
    $('#stkStores').textContent = `0/${stores}`;
  }
  function stFiltered() {
    let a = stResults.filter((r) => (stView.f === 'all' || r.source.site === stView.f) && (!stView.run || r.runId === stView.run));
    const k = { profit: (r) => r.profit, roi: (r) => r.roi, reviews: (r) => r.walmart.reviews || 0, newest: (r) => r.at }[stView.sort];
    return a.sort((x, y) => k(y) - k(x));
  }
  function stCard(r) {
    const w = r.walmart, s = r.source;
    return `<div class="st-card">
      <div class="st-side">${imgTag(w.image)}<div class="mn"><span class="st-badge wm">SELL · Walmart</span><span class="st-store">${esc(r.store && r.store.name || '')}</span>
        <a class="t" href="${esc(w.url)}" target="_blank" rel="noopener">${esc(w.name)}</a>
        <div class="s"><span class="pr">${money(w.price)}</span> · ${w.reviews || 0} reviews${w.sellerCount ? ' · ' + w.sellerCount + ' sellers' : ''}</div></div></div>
      <div class="st-arrow">⇠</div>
      <div class="st-side">${imgTag(s.image)}<div class="mn"><span class="st-badge ${s.site}">BUY · ${esc(s.label)}</span>
        <a class="t" href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>
        <div class="s"><span class="pr">${money(s.price)}</span>${s.sellerName ? ' · sold by ' + esc(s.sellerName) : ''}${s.monthlySales ? ' · ' + s.monthlySales + '+ bought/mo' : ''}${r.match ? ' · match ' + r.match + '%' : ''}</div></div></div>
      <div class="st-pf"><div class="p">+${money(r.profit)}</div><div class="r">ROI ${r.roi}% · fees ${money(r.fees && (r.fees.walmartFees ?? r.fees.wfs))}</div>
        <span class="rk ${r.risk}" title="${esc((r.riskNotes || []).join(' · '))}">${r.risk} risk</span></div>
    </div>`;
  }
  function stRender() {
    $('#stcAll').textContent = stResults.length;
    $('#stcSams').textContent = stResults.filter((r) => r.source.site === 'sams').length;
    $('#stcAmazon').textContent = stResults.filter((r) => r.source.site === 'amazon').length;
    $('#stcTarget').textContent = stResults.filter((r) => r.source.site === 'target').length;
    $('#stcCostco').textContent = stResults.filter((r) => r.source.site === 'costco').length;
    $('#stCount').textContent = stResults.length;
    const a = stFiltered();
    const run = stView.run && stHist.find((h) => h.id === stView.run);
    $('#stRunBar').style.display = run ? '' : 'none';
    if (run) $('#stRunBar').innerHTML = `<span>Showing results of the scan on ${new Date(run.at).toLocaleString()} — ${run.found} profitable</span><button id="stRunAll">Show all results</button>`;
    $('#stHistCount').textContent = stHist.length;
    $('#stList').innerHTML = a.slice(0, 300).map(stCard).join('');
    $('#stEmpty').style.display = a.length ? 'none' : '';
  }
  function stSave() { store.set({ swf_store_results: stResults.slice(0, 3000) }); }
  function stSaveHist() { store.set({ swf_store_hist: stHist.slice(0, 200) }); }
  function stRenderHist() {
    const best = {};
    for (const r of stResults) { const n = (r.store && (r.store.name || r.store.id)) || '?'; best[n] = (best[n] || 0) + 1; }
    const top = Object.entries(best).sort((a, b) => b[1] - a[1]).slice(0, 8);
    $('#stBest').innerHTML = top.length ? '<span class="lbl">Best stores so far:</span>' + top.map(([n, c]) => `<span class="b">${esc(n)} · ${c}</span>`).join('') : '';
    let day = '';
    $('#stHistList').innerHTML = stHist.length ? stHist.map((h) => {
      const d = new Date(h.at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      const head = d !== day ? `<div class="st-day">${d}</div>` : ''; day = d;
      const names = (h.stores || []).map((x) => x.name || x.id).slice(0, 4).join(', ') + ((h.stores || []).length > 4 ? ` +${h.stores.length - 4} more` : '');
      return head + `<div class="st-run"><div class="tm">${new Date(h.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</div>
        <div class="ds"><b>${h.found} profitable</b> · ${h.checked} checked · ${(h.stores || []).length} store${(h.stores || []).length === 1 ? '' : 's'} · ${h.mins || '?'} min${h.sources ? Object.entries(h.sources).filter(([k]) => SWF.StoreScan.SOURCES[k]).map(([k, v]) => ` · ${SWF.StoreScan.SOURCES[k] ? SWF.StoreScan.SOURCES[k].label : k} ${v.matches}/${v.searches}`).join('') : h.amazon ? ` · Amazon ${h.amazon.matches}/${h.amazon.searches}` : ''}<br>${esc(names)}</div>
        <div class="ac"><button class="pri" data-hshow="${h.id}">Show results</button><button data-hagain="${h.id}">Scan again</button><button data-hdel="${h.id}" title="Delete">✕</button></div></div>`;
    }).join('') : '<div class="muted">No store scans yet.</div>';
  }
  async function stLoadText(text, from) { stAdd(ST().parseText(text), from); }
  function wireStore() {
    const drop = $('#stDrop');
    ['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
    ['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, () => drop.classList.remove('over')));
    drop.addEventListener('drop', async (e) => {
      e.preventDefault();
      const files = [...(e.dataTransfer.files || [])];
      if (files.length) { for (const f of files) { try { await stLoadText(await ST().readFile(f), f.name); } catch (err) { toast(f.name + ': ' + err.message); } } }
      else { const t = e.dataTransfer.getData('text'); if (t) stLoadText(t, 'dropped text'); }
    });
    $('#stInput').addEventListener('paste', () => setTimeout(() => { const v = $('#stInput').value; if (/walmart\.com/i.test(v)) { stLoadText(v, 'pasted text'); $('#stInput').value = ''; } }, 50));
    $('#stInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { stLoadText($('#stInput').value, 'text'); $('#stInput').value = ''; } });
    $('#stInput').addEventListener('blur', () => { const v = $('#stInput').value.trim(); if (v) { stLoadText(v, 'text'); $('#stInput').value = ''; } });
    $('#stFile').addEventListener('change', async (e) => {
      for (const f of [...e.target.files]) { try { await stLoadText(await ST().readFile(f), f.name); } catch (err) { toast(f.name + ': ' + err.message); } }
      e.target.value = '';
    });
    $('#stSheetBtn').addEventListener('click', async () => {
      const link = $('#stSheet').value.trim();
      if (!/docs\.google\.com\/spreadsheets/.test(link)) { toast('Paste a Google Sheets link'); return; }
      const b = $('#stSheetBtn'); b.disabled = true;
      try { stLoadText(await ST().googleSheetText(link), 'Google Sheet'); $('#stSheet').value = ''; } catch (err) { toast(err.message); }
      b.disabled = false;
    });
    $('#stTargets').addEventListener('click', (e) => {
      const rm = e.target.closest('[data-rm]');
      if (rm) { stTargets.splice(Number(rm.dataset.rm), 1); stRenderTargets(); store.set({ swf_store_targets: stTargets }); }
      if (e.target.id === 'stClearTargets') { e.preventDefault(); stTargets = []; stRenderTargets(); store.set({ swf_store_targets: [] }); }
    });
    $('#stFilter').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (!b) return; stView.f = b.dataset.f; $$('#stFilter button').forEach((x) => x.classList.toggle('on', x === b)); stRender(); });
    $('#stSort').addEventListener('change', (e) => { stView.sort = e.target.value; stRender(); });
    $('#stClear').addEventListener('click', () => { if (!stResults.length || confirm('Clear all store-scan results?')) { stResults = []; stSave(); stRender(); } });
    $('#stExport').addEventListener('click', () => {
      const head = ['Walmart product', 'Walmart price', 'Walmart link', 'Walmart reviews', 'Store', 'Buy from', 'Source product', 'Source price', 'Source link', 'Source seller', 'Net profit', 'ROI %', 'Match %', 'Risk'];
      const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
      const rows = stFiltered().map((r) => [r.walmart.name, r.walmart.price, r.walmart.url, r.walmart.reviews, r.store && r.store.name, r.source.label, r.source.name, r.source.price, r.source.url, r.source.sellerName, r.profit, r.roi, r.match, r.risk].map(q).join(','));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob(['﻿' + [head.join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      a.download = `store-scan-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    });
    $('#stStart').addEventListener('click', async () => {
      if (!canScan) { toast('Open the app from the extension to scan'); return; }
      const pending = $('#stInput').value.trim(); if (pending) { stAdd(ST().parseText(pending)); $('#stInput').value = ''; }
      if (!stTargets.length) { toast('Add at least one Walmart store link first'); $('#stInput').focus(); return; }
      if (!Object.values(S.store.sources).some(Boolean)) { toast('Pick at least one place to buy from'); return; }
      if (engine.state !== 'idle') { toast('Another scan is running — stop it first'); return; }
      $('#stStart').disabled = true; $('#stStop').disabled = false;
      $('#stNow').textContent = 'Starting…';
      const stores = stTargets.filter((t) => t.kind === 'store').length;
      const runId = 'r' + Date.now();
      const runTargets = stTargets.slice();
      const hEntry = { id: runId, at: Date.now(), stores: runTargets.map((t) => ({ kind: t.kind, id: t.id, url: t.url, name: t.name || '' })), checked: 0, found: 0 };
      stHist.unshift(hEntry); stSaveHist(); stView.run = null;
      await engine.runStore(runTargets, {
        onProgress: (p) => {
          $('#stkStores').textContent = `${p.storesDone}/${stores}`; $('#stkItems').textContent = p.items; $('#stkChecked').textContent = p.checked; $('#stkFound').textContent = p.found;
          const total = Math.max(1, p.items); $('#stBarFill').style.width = Math.min(100, Math.round(p.checked / total * 100)) + '%';
          $('#stNow').textContent = p.current ? 'Reading ' + p.current + '…' : `Checking products — ${p.checked} of ${p.items}`;
        },
        onStore: (st) => { const t = stTargets.find((x) => x.kind === 'store' && x.id === st.id); if (t && st.name) { t.name = st.name; stRenderTargets(); store.set({ swf_store_targets: stTargets }); } },
        onFound: (rec) => { rec.runId = runId; stResults = stResults.filter((r) => r.key !== rec.key); stResults.unshift(rec); hEntry.found++; stSave(); stSaveHist(); stRender(); },
        onDone: (p) => {
          Object.assign(hEntry, { checked: p.checked, found: p.found, mins: p.mins, amazon: p.amazon || null, sources: p.sources || null, end: Date.now() });
          hEntry.stores.forEach((x) => { const t = stTargets.find((y) => y.kind === x.kind && y.id === x.id); if (t && t.name) x.name = t.name; });
          stSaveHist(); stRender(); $('#stNow').textContent = `Finished in ${p.mins} min — ${p.checked} products checked, ${p.found} profitable.`; $('#stBarFill').style.width = '100%'; }
      });
      $('#stStart').disabled = false; $('#stStop').disabled = true;
    });
    $('#stStop').addEventListener('click', () => engine.stop());
    // History
    $('#stHistBtn').addEventListener('click', () => { stRenderHist(); $('#stHist').style.display = 'flex'; });
    $('#stHistClose').addEventListener('click', () => { $('#stHist').style.display = 'none'; });
    $('#stHist').addEventListener('click', (e) => {
      if (e.target.id === 'stHist') { $('#stHist').style.display = 'none'; return; }
      const sh = e.target.closest('[data-hshow]'), ag = e.target.closest('[data-hagain]'), dl = e.target.closest('[data-hdel]');
      if (sh) { stView.run = sh.dataset.hshow; stView.f = 'all'; $$('#stFilter button').forEach((x) => x.classList.toggle('on', x.dataset.f === 'all')); $('#stHist').style.display = 'none'; stRender(); }
      if (ag) { const h = stHist.find((x) => x.id === ag.dataset.hagain); if (h) { stTargets = h.stores.map((x) => ({ ...x })); stRenderTargets(); store.set({ swf_store_targets: stTargets }); $('#stHist').style.display = 'none'; toast(`${h.stores.length} store${h.stores.length === 1 ? '' : 's'} loaded — press Start store scan`); } }
      if (dl) { stHist = stHist.filter((x) => x.id !== dl.dataset.hdel); stSaveHist(); stRenderHist(); stRender(); }
    });
    $('#stRunBar').addEventListener('click', (e) => { if (e.target.id === 'stRunAll') { stView.run = null; stRender(); } });
    // Test a source with one search
    $$('[data-test]').forEach((b) => b.addEventListener('click', async () => {
      const site = b.dataset.test, out = $('#stTestOut');
      if (engine.state !== 'idle') { toast('Stop the running scan first'); return; }
      $$('[data-test]').forEach((x) => { x.disabled = true; });
      const label = SWF.StoreScan.SOURCES[site].label;
      const term = site === 'costco' ? 'kirkland paper towels' : 'crayola markers';
      out.className = 'st-testout'; out.textContent = `Testing ${label} — one search for "${term}"…`;
      const r = await engine.testSource(site, term);
      $$('[data-test]').forEach((x) => { x.disabled = false; });
      if (r.blocked) { out.className = 'st-testout bad'; out.textContent = 'It showed a "Robot or human?" check. The scan handles this by itself; try again in a minute.'; }
      else if (r.ok && r.noResults) { out.className = 'st-testout ok'; out.textContent = `${label} opened fine — it simply has no products for "${term}".`; }
      else if (r.count) { out.className = 'st-testout ok'; out.innerHTML = `${esc(label)} works — ${r.count} products read. e.g. ${esc(r.sample[0] || '')}`; }
      else { out.className = 'st-testout bad'; out.textContent = `${label}: no products could be read${r.error ? ' — ' + r.error : ''}. Send a screenshot of this and the Log tab.`; }
    }));
  }

  // ---------------- init ----------------
  async function init() {
    $('#ver').textContent = SWF.VERSION;
    const d = await store.get(['swf_settings', 'swf_results', 'swf_seen', 'swf_saved', 'swf_log', 'swf_hist', 'swf_cache', 'swf_store_targets', 'swf_store_results', 'swf_store_hist']);
    hist = d.swf_hist && d.swf_hist.runs ? d.swf_hist : { runs: [], checks: [] };
    const oldV = d.swf_settings ? d.swf_settings._v || 1 : SWF.SETTINGS_VERSION;
    S = SWF.deepMerge(SWF.DEFAULT_SETTINGS, SWF.migrate(d.swf_settings) || {});
    if (oldV < SWF.SETTINGS_VERSION) { store.set({ swf_settings: S }); setTimeout(() => toast('Updated to v' + SWF.VERSION + ' — Stop closes every scan browser at once; Costco replaces Home Depot in Store scan'), 600); }
    SWF.Icons.hydrate(document);
    results = d.swf_results || {};
    seen = d.swf_seen || {};
    saved = new Set(d.swf_saved || []);
    logs = d.swf_log || [];
    renderAiProviders(); bindInputs(); applyMethod(); startClock(); updateAiUi(); setInterval(updateAiUi, 5000);
    if (S.preset) $$('.preset').forEach((b) => b.classList.toggle('on', b.dataset.p === S.preset)); renderCats(); renderChips(); renderRefTable(); renderCalc(); renderResults(); wire(); onState('idle');
    logs.slice(0, 200).forEach((e) => renderLogItem(e, false));
    $('#seenCount').textContent = Object.keys(seen).length;
    $('#cacheCount').textContent = engine.importCache(d.swf_cache);
    updateHistCount();
    stTargets = d.swf_store_targets || []; stResults = d.swf_store_results || []; stHist = d.swf_store_hist || [];
    wireStore(); stRenderTargets(); stRender();
  }
  init();
})();
