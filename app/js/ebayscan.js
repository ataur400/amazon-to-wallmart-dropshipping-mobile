/* eBaytoAWS scan — buy on Walmart / Amazon / Sam's Club, sell on eBay.
   Two ways to search:
     • Product search: keywords → products on the sources → the same product on eBay (sold in the last
       90 days + active listings) → profit after every eBay fee.
     • eBay seller scan: what an eBay seller sold (or lists) → the same product on the sources → profit.
   Uses the same page reader as the other finders: same pacing, saved pages and human-check handling.
   Created by Engr Ataur Rahman · WhatsApp +88 01741 282813 */
(function () {
  'use strict';
  const SWF = (window.SWF = window.SWF || {});
  const M = () => SWF.Match;
  const FEES = () => SWF.EbayFees;

  const SOURCES = {
    walmart: { label: 'Walmart', kind: 'walmart-search', url: (S, q) => `https://www.walmart.com/search?q=${encodeURIComponent(q)}` },
    amazon: { label: 'Amazon', kind: 'amazon-search', url: (S, q) => `https://www.amazon.com/s?k=${encodeURIComponent(q)}&language=en_US&currency=USD` },
    sams: { label: "Sam's Club", kind: 'sams-search', url: (S, q) => S.advanced.samsSearchUrl.replace('{q}', encodeURIComponent(q)).replace('{page}', 1) }
  };

  // ---------- eBay links ----------
  function ebayUrl(o, E) {
    const u = new URL('https://www.ebay.com/sch/i.html');
    if (o.q) u.searchParams.set('_nkw', o.q);
    if (o.seller) u.searchParams.set('_ssn', o.seller);
    if (o.sold) { u.searchParams.set('LH_Sold', '1'); u.searchParams.set('LH_Complete', '1'); }
    if (E.newOnly !== false) u.searchParams.set('LH_ItemCondition', '1000');
    u.searchParams.set('LH_BIN', '1');
    if (E.usOnly !== false) u.searchParams.set('LH_PrefLoc', '1');            // item located in the US
    // Prices and shipping as a US buyer sees them (not shipping to your own country).
    u.searchParams.set('_fcid', '1');
    u.searchParams.set('_stpos', String(E.usZip || '10001'));
    if (!o.sold && !o.seller) u.searchParams.set('_sop', '15');      // lowest price + shipping first
    u.searchParams.set('_ipg', String(o.ipg || 60));
    if (o.page > 1) u.searchParams.set('_pgn', String(o.page));
    return u.toString();
  }
  const ebaySoldLink = (q, E) => ebayUrl({ q, sold: true }, E);

  // eBay seller links / names → seller usernames.
  function parseSellers(text) {
    const out = new Set();
    const t = String(text || '');
    const re = /ebay\.com\/(?:str|usr)\/([A-Za-z0-9._\-]{2,64})|[?&]_ssn=([A-Za-z0-9._\-]{2,64})|ebay\.com\/sch\/([A-Za-z0-9._\-]{2,64})\/m\.html/gi;
    let m;
    while ((m = re.exec(t))) out.add((m[1] || m[2] || m[3]).toLowerCase());
    for (const line of t.split(/[\r\n,]+/)) {
      const s = line.trim().replace(/^@/, '');
      if (/^[A-Za-z0-9._\-]{2,64}$/.test(s) && !/^https?$/i.test(s)) out.add(s.toLowerCase());
    }
    return [...out];
  }

  // eBay titles: drop selling words so the source search finds the product.
  function cleanTitle(t) {
    return String(t || '')
      .replace(/\b(new|brand new|sealed|nib|nwt|fast|free|ship(?:ping)?|usa|us seller|authentic|genuine|lot|bundle|sale|hot|best|deal|ships? today|same day)\b/gi, ' ')
      .replace(/[!*~|•#]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function ebayQuery(name) {
    let q = M().searchQuery(String(name || '').replace(/[,;:|/]+/g, ' '));
    const w = q.split(' ').filter(Boolean);
    if (w.length > 9) q = w.slice(0, 9).join(' ');
    return q;
  }

  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const pct = (a, p) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor((s.length - 1) * p))]; };
  const r2 = (n) => Math.round(n * 100) / 100;

  function veroHit(name, brand, E) {
    const list = String(E.veroBrands || '').split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
    const t = ' ' + M().norm((brand || '') + ' ' + name) + ' ';
    for (const b of list) { const n = M().norm(b); if (n && t.includes(' ' + n + ' ')) return b; }
    return '';
  }

  // How many retail units a listing is: "2 Pack", "Lot of 3", "Pack of 6", "3x". A number that is only the
  // piece count ("Markers 10 Pack" = 10 markers) counts as 1 unit.
  function multOf(title) {
    const t = M().norm(title);
    let m = t.match(/\blot of (\d{1,3})\b/) || t.match(/\b(\d{1,3})\s*-?\s*lot\b/);
    if (m) return Math.max(1, parseInt(m[1], 10));
    m = t.match(/\b(?:pack|set|case|bundle) of (\d{1,3})\b/) || t.match(/\b(\d{1,3})\s*-?\s*(?:pack|pk|pks|packs|bundle|count bundle)\b/) || t.match(/^(\d{1,2})\s*x\s/);
    if (!m) return 1;
    const n = parseInt(m[1], 10);
    if (n <= 1) return 1;
    const count = M().packCount(t);
    const others = (t.match(/\b\d+(?:\.\d+)?\s*-?\s*(?:ct|count|pcs|pieces|sheets|rolls|bags|pods|tablets|capsules|oz|floz|lb|lbs|ml|g)\b/g) || []).length;
    if (!others && count === n) return 1;
    return n;
  }

  // Which eBay listings are the same product as the source item? (text checks: brand, size, count, flavor)
  function sameOnEbay(src, listings, E) {
    const F = { strictness: 'smart', matchMin: Number(E.matchMin) || 72, minAgree: 1 };
    const sure = [], near = [];
    const mS = multOf(src.name);
    for (const l of listings) {
      if (l.fewerWords) continue;
      if (l.priceRange) continue;                       // "$3.00 to $6.00": a listing with several variants — price unclear
      if (multOf(l.name) !== mS) continue;            // a 2-pack / lot is a different sale
      if (E.newOnly !== false && l.condition && !l.isNew) continue;
      const t = M().compareText(src, l, F);
      const fin = M().finalize(t, null, F);
      if (fin.verdict === 'match' || (!t.conflict && t.tSim >= 0.5 && fin.score >= F.matchMin - 8)) sure.push({ l, score: fin.score });
      else if (!t.conflict && t.tSim >= 0.38) near.push({ l, score: fin.score, why: fin.reason });
    }
    return { sure, near };
  }

  // Price picture of one product on eBay: lowest, average, median, highest and every seller's price.
  // The average leaves out odd prices (under half or over twice the median) so one strange listing can't move it.
  function priceStats(list) {
    const v = list.map((x) => x.l.total).filter((n) => n > 0);
    if (!v.length) return null;
    const med = median(v);
    const core = v.filter((n) => n >= med * 0.5 && n <= med * 2);
    const avg = core.reduce((a, b) => a + b, 0) / (core.length || 1);
    return { n: v.length, low: Math.min(...v), high: Math.max(...v), avg: r2(avg), median: r2(med) };
  }
  function sellerRows(sold, act) {
    const rows = [];
    for (const x of act) rows.push({ seller: x.l.seller || '', price: x.l.total, url: x.l.url, active: true, hot: x.l.soldCount || 0 });
    for (const x of sold) rows.push({ seller: x.l.seller || '', price: x.l.total, url: x.l.url, active: false, soldAt: x.l.soldAt || null });
    return rows.sort((a, b) => (b.active - a.active) || (a.price - b.price)).slice(0, 30);
  }

  const SE = SWF.Engine.prototype;

  // Shared start / finish for both scan types.
  SE.ebStart = function () {
    this.stats = this.freshStats();
    this.pace = { sams: 1, walmart: 1, walmartB: 1, amazon: 1.4, ebay: 1.6 };
    this.ebLimitN = 0; this.coolP = null; this.coolWait = false; this.kickP = null;
    this.last = { sams: 0, walmart: 0, walmartB: 0, amazon: 0, ebay: 0 };
    this.down = {}; this.floor = {}; this.urlTries = {};
    this.ebSignin = false; this.ebSrc = {};
    this.armStop();
    this.setState('running');
    this.beat();
    this.watchdog();
    try { SWF.Platform.keepAwake(); } catch (e) { /* ignore */ }
  };
  SE.ebFinish = async function (prog, H, t0, what) {
    const mins = ((Date.now() - t0) / 60000).toFixed(1);
    this.log(`${what} finished in ${mins} min — ${prog.checked} products checked, ${prog.found} profitable.`, 'ok');
    for (const [k, n] of Object.entries(this.ebSrc || {})) this.log(`${k === 'ebay' ? 'eBay' : SOURCES[k].label}: ${n.searches} searches, ${n.results} listings read${n.matches !== undefined ? `, ${n.matches} matches` : ''}.`);
    prog.current = ''; prog.sources = { ...this.ebSrc }; H.onProgress && H.onProgress({ ...prog });
    const stopped = this.state === 'stopping';
    await this.closeAll();
    if (stopped) this.log('Stopped — scan browsers closed. Results are saved.', 'ok');
    this.setState('idle');
    if (this.h.getSettings().search.notify) this.notify(what + ' finished', `${prog.found} profitable products found.`);
    H.onDone && H.onDone({ ...prog, mins });
  };
  const tally = (eng, k, f) => { const n = (eng.ebSrc[k] = eng.ebSrc[k] || { searches: 0, results: 0, matches: 0 }); f(n); };

  // One eBay search (sold or active) for a product name → what the market looks like.
  SE.ebMarket = async function (src, E, worker) {
    const q = ebayQuery(src.name);
    const soldUrl = ebaySoldLink(q, E), activeUrl = ebayUrl({ q }, E);
    const wantSold = !this.ebSignin;
    // Sold listings first. Active listings are read only when the sold prices leave room for profit
    // (or sold prices can't be read) — about half the eBay requests, so eBay limits this browser far less.
    const sr = wantSold ? await this.page('ebay', soldUrl, 'ebay-sold', null, 1, worker) : null;
    if (this.state === 'stopping') return null;
    let needActive = E.checkActive !== false || !wantSold;
    if (needActive && sr && sr.ok && !sr.signin) {
      const s0 = sameOnEbay(src, sr.items.filter((l) => !l.soldAt || Date.now() - l.soldAt <= (Number(E.soldDays) || 90) * 86400000), E);
      const tot = s0.sure.map((x) => x.l.total);
      if (!tot.length && !s0.near.length && E.minSold > 0) needActive = false;          // never sold: nothing to compete for
      else if (tot.length) {
        const best = Math.max(median(tot), priceStats(s0.sure) ? priceStats(s0.sure).avg : 0);
        const q0 = FEES().calc({ buy: src.price, sell: best, weightLb: src.weightLb || null }, E.fees);
        if (q0.profit < E.minProfit - 1) needActive = false;                             // even the sold price is too low
      }
    }
    const ar = needActive ? await this.page('ebay', activeUrl, 'ebay-search', null, 1, worker) : null;
    if (this.state === 'stopping') return null;
    if (sr && sr.signin && !this.ebSignin) {
      this.ebSignin = true;
      this.log('eBay asks you to sign in to see SOLD listings. Sign in to ebay.com in this Chrome, then start again — until then the finder uses active listings and their "sold" counts.', 'warn');
    }
    tally(this, 'ebay', (n) => { n.searches += (sr ? 1 : 0) + (ar ? 1 : 0); n.results += ((sr && sr.items) || []).length + ((ar && ar.items) || []).length; });
    const now = Date.now(), days = Number(E.soldDays) || 90;
    const sold = sr && sr.ok ? sameOnEbay(src, sr.items.filter((l) => !l.soldAt || now - l.soldAt <= days * 86400000), E) : { sure: [], near: [] };
    const act = ar && ar.ok ? sameOnEbay(src, ar.items, E) : { sure: [], near: [] };
    const sTot = sold.sure.map((x) => x.l.total);
    const aTot = act.sure.map((x) => x.l.total);
    const hot = act.sure.reduce((n, x) => n + (x.l.soldCount || 0), 0);
    const sStat = priceStats(sold.sure), aStat = priceStats(act.sure);
    const allStat = priceStats(sold.sure.concat(act.sure));
    const rows = sellerRows(sold.sure, act.sure);
    const sellerCount = new Set(rows.filter((r) => r.seller).map((r) => r.seller.toLowerCase())).size;
    const mk = {
      q, soldUrl, activeUrl, signin: !!(sr && sr.signin) || this.ebSignin,
      soldRead: !!(sr && sr.ok), soldCount: sold.sure.length, soldMore: !!(sr && sr.ok && sr.items.length >= 55 && sold.sure.length >= 50),
      soldMedian: sTot.length ? r2(median(sTot)) : null, soldLow: sTot.length ? Math.min(...sTot) : null, soldHigh: sTot.length ? Math.max(...sTot) : null,
      lastSold: sold.sure.reduce((t, x) => Math.max(t, x.l.soldAt || 0), 0) || null,
      activeCount: act.sure.length, activeLow: aTot.length ? Math.min(...aTot) : null, activeP25: aTot.length ? r2(pct(aTot, 0.25)) : null, hotSold: hot,
      totalActive: ar && ar.totalItems,
      best: (sold.sure.concat(act.sure).sort((a, b) => b.score - a.score)[0] || {}).l || null,
      near: !sold.sure.length && !act.sure.length ? ((sold.near.concat(act.near).sort((a, b) => b.score - a.score)[0]) || null) : null,
      sample: sold.sure.slice(0, 6).map((x) => ({ name: x.l.name, total: x.l.total, url: x.l.url, soldAt: x.l.soldAt })),
      stats: { sold: sStat, active: aStat, all: allStat, sellers: rows, sellerCount }
    };
    let sell = null, basis = '';
    const pb = E.priceBasis || 'smart';
    if (pb === 'average' && (sStat || aStat)) { sell = (sStat || aStat).avg; basis = sStat ? 'Average sold price' : 'Average active price'; }
    else if (pb === 'sold' && mk.soldMedian) { sell = mk.soldMedian; basis = 'Sold median'; }
    else if (pb === 'active' && mk.activeP25) { sell = mk.activeP25; basis = 'Lowest active'; }
    else if (mk.soldMedian && mk.activeP25) { sell = Math.min(mk.soldMedian, mk.activeP25); basis = sell === mk.soldMedian ? 'Sold median' : 'Lowest active'; }
    else if (mk.soldMedian) { sell = mk.soldMedian; basis = 'Sold median'; }
    else if (mk.activeP25) { sell = mk.activeP25; basis = 'Lowest active'; }
    mk.sell = sell; mk.basis = basis;
    return mk;
  };

  // Source item page: weight, seller (Amazon.com?), stock.
  SE.ebSourceDetail = async function (k, it, worker) {
    if (k === 'walmart' && it.id) {
      const r = await this.page('walmart', `https://www.walmart.com/ip/${it.id}`, 'walmart-item', it.id, 1, worker);
      if (r && r.ok && r.product) return { ...it, ...r.product, price: r.product.price || it.price, image: it.image || r.product.image, url: it.url || r.product.url };
    }
    if (k === 'amazon' && it.url) {
      const r = await this.page('amazon', it.url, 'amazon-item', it.id, 1, worker);
      if (r && r.ok && r.product) return { ...it, ...r.product, price: r.product.price || it.price, name: it.name, image: it.image || r.product.image };
    }
    return it;
  };

  // Final checks + the record shown in Results.
  SE.ebEvaluate = async function (k, src0, mk, ctx, S, worker) {
    const E = S.ebay, F = FEES();
    if (!mk || !mk.sell) return { reason: mk && mk.near ? 'Only a possible match on eBay' : mk && mk.signin ? 'Not found on eBay (active listings)' : 'Not found on eBay' };
    if (mk.sell < E.sellMin || mk.sell > E.sellMax) return { reason: 'eBay price outside range' };
    if (mk.soldRead && E.minSold > 0 && mk.soldCount < E.minSold) return { reason: `Fewer than ${E.minSold} sold on eBay` };
    if (!mk.soldRead && E.minSold > 0 && mk.hotSold < E.minSold) return { reason: 'No eBay sales seen' };
    if (E.maxCompetitors > 0 && mk.activeCount > E.maxCompetitors) return { reason: 'Too many eBay competitors' };
    const quick = F.calc({ buy: src0.price, sell: mk.sell, weightLb: src0.weightLb || null }, E.fees);
    if (quick.profit < E.minProfit - 1) return { reason: 'Not enough profit' };
    const units = ctx.units || 1;
    let src = await this.ebSourceDetail(k, units > 1 ? { ...src0, price: src0.unitPrice } : src0, worker);
    if (this.state === 'stopping') return null;
    if (units > 1) src = { ...src, unitPrice: src.price, price: r2(src.price * units), weightLb: src.weightLb ? src.weightLb * units : null };
    if (src.available === false || src.outOfStock) return { reason: `Out of stock on ${SOURCES[k].label}` };
    if (k === 'amazon' && E.excludeSoldByAmazon && src.soldByAmazon) return { reason: 'Sold by Amazon.com' };
    const calc = F.calc({ buy: src.price, sell: mk.sell, weightLb: src.weightLb || null, weightSource: SOURCES[k].label }, E.fees);
    if (calc.profit < E.minProfit) return { reason: 'Not enough profit' };
    if (E.minRoi && calc.roi < E.minRoi) return { reason: 'ROI below your minimum' };
    const vero = veroHit(src.name, src.brand, E);
    if (vero && E.hideVero) return { reason: 'VeRO brand' };
    const flags = [];
    if (vero) flags.push(`VeRO brand: ${vero}`);
    if (!calc.weightKnown) flags.push('Weight estimated');
    if (src.price > 0 && mk.sell > src.price * 6) flags.push('Big price gap — double-check it is the same product');
    if (!mk.soldRead) flags.push(mk.signin ? 'Sold data hidden — sign in to eBay' : 'Sold data not read');
    if (mk.activeLow && mk.soldMedian && mk.activeLow < mk.soldMedian * 0.8) flags.push('Someone lists much cheaper now');
    if (k === 'amazon' && src.soldByAmazon) flags.push('Sold by Amazon.com');
    if (units > 1) flags.push(`Bundle: buy ${units} × ${'$' + (src.unitPrice || 0).toFixed(2)}`);
    const need = F.priceFor(E.minProfit, { buy: src.price, weightLb: src.weightLb || null }, E.fees);
    return {
      rec: {
        key: `${k}_${src.id}_${M().norm(mk.q).slice(0, 40)}`, at: Date.now(), mode: ctx.mode, context: ctx.label || '',
        possible: !!ctx.possible, match: ctx.match || null, matchNote: ctx.matchNote || '',
        source: { site: k, label: SOURCES[k].label, id: src.id, name: src.name, price: src.price, url: src.url, image: src.image || src0.image, reviews: src.reviews || 0, rating: src.rating || null, sellerName: src.sellerName || '', soldByAmazon: !!src.soldByAmazon, weightLb: src.weightLb || null, brand: src.brand || '', units, unitPrice: src.unitPrice || src.price },
        ebay: { q: mk.q, soldUrl: mk.soldUrl, activeUrl: mk.activeUrl, sell: mk.sell, basis: mk.basis, soldRead: mk.soldRead, soldCount: mk.soldCount, soldMore: mk.soldMore, soldMedian: mk.soldMedian, soldLow: mk.soldLow, soldHigh: mk.soldHigh, lastSold: mk.lastSold, activeCount: mk.activeCount, activeLow: mk.activeLow, hotSold: mk.hotSold, title: mk.best ? mk.best.name : '', image: mk.best ? mk.best.image : '', url: mk.best ? mk.best.url : '', sample: mk.sample, seller: ctx.seller || '', stats: mk.stats || null },
        fees: calc, profit: calc.profit, roi: calc.roi, margin: calc.margin, needFor: need, vero, flags
      }
    };
  };

  // ================= Product search: keywords → sources → eBay =================
  SE.runEbayKeywords = async function (keywords, hooks) {
    if (this.state !== 'idle') return;
    const S = this.h.getSettings(), E = S.ebay, H = hooks || {};
    this.ebStart();
    const P = Math.max(1, Math.min(4, parseInt(S.search.parallel, 10) || 2));
    const srcs = Object.keys(SOURCES).filter((k) => E.sources[k]);
    const prog = { keywords: keywords.length, kwDone: 0, items: 0, checked: 0, found: 0, current: '' };
    const push = () => { H.onProgress && H.onProgress({ ...prog }); this.beat(); };
    const t0 = Date.now();
    this.log(`Product search started — ${keywords.length} keyword${keywords.length === 1 ? '' : 's'}, sources: ${srcs.map((k) => SOURCES[k].label).join(' + ')}, sell on eBay, minimum profit $${E.minProfit}.`);
    const seen = new Set();
    let nextLists = null;
    const fetchLists = (kw) => Promise.all(srcs.map(async (k) => {
      const r = await this.page(k, SOURCES[k].url(S, kw), SOURCES[k].kind, null, 1, 0);
      tally(this, k, (n) => { n.searches++; n.results += ((r && r.items) || []).length; });
      if (r && !r.ok && r.error && !r.stopped) this.log(`${SOURCES[k].label}: ${r.error}`, 'warn');
      if (!r || !r.ok) return [];
      return r.items.filter((x) => x && x.price > 0 && x.name)
        .filter((x) => x.price >= E.buyMin && x.price <= E.buyMax && !x.outOfStock && !x.shippingUnavailable)
        .filter((x) => !E.minSourceReviews || (x.reviews || 0) >= E.minSourceReviews)
        .sort((a, b) => (b.reviews || 0) - (a.reviews || 0))
        .slice(0, Math.max(1, Number(E.perKeyword) || 20)).map((x) => ({ k, it: x }));
    })).catch((e) => { this.log('Source search error: ' + (e && e.message ? e.message : e), 'warn'); return []; });
    try {
      for (const kw of keywords) {
        if (this.state === 'stopping') break;
        prog.current = `“${kw}” — checking products`; push();
        const lists = await (nextLists || fetchLists(kw));
        // Read the next keyword's source pages while this keyword's products are checked: no gap between keywords.
        const ni = keywords.indexOf(kw) + 1;
        nextLists = ni < keywords.length && this.state !== 'stopping' ? fetchLists(keywords[ni]) : null;
        // Take the sources in turns (1st Walmart, 1st Amazon, 1st Sam's, 2nd …) so every source is checked early.
        const byIdx = [];
        const max = Math.max(0, ...lists.map((l) => l.length));
        for (let i = 0; i < max; i++) for (const l of lists) { const x = l[i]; if (x && !seen.has(x.k + x.it.id)) { seen.add(x.k + x.it.id); byIdx.push(x); } }
        prog.items += byIdx.length; prog.current = `“${kw}” — checking ${byIdx.length} products on eBay`; push();
        if (!byIdx.length) this.log(`“${kw}”: no source products in your price / review range.`);
        await this.pool(byIdx, P, async ({ k, it }, worker) => {
          this.live({ type: 'item', id: k + it.id, name: it.name, image: it.image, price: it.price, site: k, status: 'checking' });
          this.live({ type: 'item', id: k + it.id, step: 'eBay prices' });
          const mk = await this.ebMarket(it, E, worker);
          if (this.state === 'stopping') { this.live({ type: 'item', id: k + it.id, status: 'stopped' }); return; }
          let r = null;
          if (mk && mk.sell) r = await this.ebEvaluate(k, it, mk, { mode: 'keyword', label: kw }, S, worker);
          else if (mk && mk.near && E.showPossible !== false && mk.near.score >= (Number(E.possibleMin) || 60)) {
            // Close but not certain: price it from that one listing and mark "Check match".
            const one = { ...mk, sell: mk.near.l.total, basis: mk.near.l.soldAt ? 'Sold (1 listing)' : 'Active (1 listing)', soldCount: mk.near.l.soldAt ? 1 : 0, best: mk.near.l, hotSold: mk.near.l.soldCount || 0 };
            r = await this.ebEvaluate(k, it, { ...one, soldRead: false }, { mode: 'keyword', label: kw, possible: true, match: mk.near.score, matchNote: mk.near.why || 'Title is close — check it is the same product' }, { ...S, ebay: { ...E, minSold: 0 } }, worker);
          } else r = { reason: mk && mk.signin && !mk.activeCount ? 'Not found on eBay (active listings)' : 'Not found on eBay' };
          prog.checked++;
          if (r && r.rec) { prog.found++; H.onFound && H.onFound(r.rec); this.live({ type: 'item', id: k + it.id, status: 'found', profit: r.rec.profit, name: it.name }); }
          else { if (r && r.reason) H.onDrop && H.onDrop(r.reason); this.live({ type: 'item', id: k + it.id, status: r === null ? 'stopped' : 'dropped', reason: r && r.reason }); }
          push();
        }, () => false);
        prog.kwDone++; push();
      }
    } catch (e) { this.log('Scan error: ' + (e && e.message ? e.message : e), 'error'); }
    await this.ebFinish(prog, H, t0, 'Product search');
  };

  // ================= eBay seller scan: seller's listings → sources =================
  SE.runEbaySellers = async function (sellers, hooks) {
    if (this.state !== 'idle') return;
    const S = this.h.getSettings(), E = S.ebay, H = hooks || {};
    this.ebStart();
    const P = Math.max(1, Math.min(4, parseInt(S.search.parallel, 10) || 2));
    const srcs = Object.keys(SOURCES).filter((k) => E.sources[k]);
    const sold = E.sellerMode !== 'active';
    const prog = { sellers: sellers.length, sellersDone: 0, items: 0, checked: 0, found: 0, current: '' };
    const push = () => { H.onProgress && H.onProgress({ ...prog }); this.beat(); };
    const t0 = Date.now();
    this.log(`eBay seller scan started — ${sellers.length} seller${sellers.length === 1 ? '' : 's'}, reading their ${sold ? 'SOLD items' : 'active listings'}, sources: ${srcs.map((k) => SOURCES[k].label).join(' + ')}.`);
    try {
      for (const seller of sellers) {
        if (this.state === 'stopping') break;
        const all = [];
        for (let pg = 1; pg <= Math.max(1, Number(E.sellerPages) || 5); pg++) {
          if (this.state === 'stopping') break;
          prog.current = `${seller} — page ${pg} · ${all.length} listings`; push();
          const url = ebayUrl({ seller, sold, page: pg, ipg: 240 }, E);
          const r = await this.page('ebay', url, sold ? 'ebay-sold' : 'ebay-search', null, 1, 0);
          tally(this, 'ebay', (n) => { n.searches++; n.results += ((r && r.items) || []).length; });
          if (r && r.signin) { this.log(`eBay asks you to sign in to see ${seller}'s sold items — sign in to ebay.com in this Chrome, or switch the seller scan to "Active listings".`, 'warn'); break; }
          if (!r || !r.ok || !r.items.length) { if (pg === 1) this.log(`${seller}: no listings could be read${r && r.error ? ' (' + r.error + ')' : ''}.`, 'warn'); break; }
          all.push(...r.items.filter((x) => !x.fewerWords));
          if (!r.hasNext || r.items.length < 50) break;
        }
        // The same product sold several times = one product with a sold count.
        const groups = new Map();
        for (const l of all) {
          if (E.newOnly !== false && l.condition && !l.isNew) continue;
          const key = M().norm(l.name).slice(0, 70);
          const g = groups.get(key) || { l, totals: [], n: 0, hot: 0 };
          g.totals.push(l.total); g.n++; g.hot = Math.max(g.hot, l.soldCount || 0);
          groups.set(key, g);
        }
        let prods = [...groups.values()].map((g) => ({ ...g.l, total: r2(median(g.totals)), times: g.n, hot: g.hot }))
          .filter((x) => x.total >= E.sellMin && x.total <= E.sellMax)
          .sort((a, b) => (b.times - a.times) || (b.hot - a.hot));
        prog.items += prods.length; prog.current = `${seller} — checking ${prods.length} products on the sources`; push();
        this.log(`${seller}: ${all.length} listings read → ${prods.length} different products in your eBay price range.`);
        await this.pool(prods, P, async (eb, worker) => {
          this.live({ type: 'item', id: 'eb' + eb.id, name: eb.name, image: eb.image, price: eb.total, site: 'ebay', status: 'checking' });
          const r = await this.ebFromListing(eb, seller, sold, srcs, S, worker);
          prog.checked++;
          if (r && r.rec) { prog.found++; H.onFound && H.onFound(r.rec); this.live({ type: 'item', id: 'eb' + eb.id, status: 'found', profit: r.rec.profit, name: eb.name }); }
          else { if (r && r.reason) H.onDrop && H.onDrop(r.reason); this.live({ type: 'item', id: 'eb' + eb.id, status: r === null ? 'stopped' : 'dropped', reason: r && r.reason }); }
          push();
        }, () => false);
        prog.sellersDone++; push();
      }
    } catch (e) { this.log('Scan error: ' + (e && e.message ? e.message : e), 'error'); }
    await this.ebFinish(prog, H, t0, 'eBay seller scan');
  };

  // One eBay product → cheapest same product on the sources.
  SE.ebFromListing = async function (eb, seller, sold, srcs, S, worker) {
    const E = S.ebay;
    const q = M().searchQuery(cleanTitle(eb.name));
    const F = { strictness: 'smart', matchMin: Number(E.matchMin) || 72, minAgree: 1, imageMatchPct: 90 };
    const subject = { name: eb.name, image: eb.image, brand: '' };
    const found = (await Promise.all(srcs.map(async (k) => {
      if (this.state === 'stopping') return [];
      const r = await this.page(k, SOURCES[k].url(S, q), SOURCES[k].kind, null, 1, worker);
      tally(this, k, (n) => { n.searches++; n.results += ((r && r.items) || []).length; });
      if (!r || !r.ok || !r.items.length) return [];
      const cands = r.items.filter((x) => x.price > 0 && x.price >= E.buyMin && x.price <= E.buyMax && !x.outOfStock).slice(0, 12);
      if (!cands.length) return [];
      const best = await M().pickBest(subject, cands, F);
      if (best && best.item) { tally(this, k, (n) => { n.matches++; }); return [{ k, it: best.item, match: best.result.score, possible: false }]; }
      if (E.showPossible !== false && best && best.near && best.near.result.score >= (Number(E.possibleMin) || 60)) return [{ k, it: best.near.item, match: best.near.result.score, possible: true, note: best.near.result.reason }];
      return [];
    }))).flat();
    if (this.state === 'stopping') return null;
    if (!found.length) return { reason: 'Not found on ' + srcs.map((k) => SOURCES[k].label).join(' / ') };
    // eBay "2 Pack" / "Lot of 3" made from single source items: buy that many.
    const mE = multOf(eb.name);
    for (const f of found) {
      const mS = multOf(f.it.name);
      const units = mE / mS;
      f.units = Number.isInteger(units) && units >= 1 ? units : 0;
      if (f.units > 1) f.it = { ...f.it, unitPrice: f.it.price, price: r2(f.it.price * f.units), weightLb: f.it.weightLb ? f.it.weightLb * f.units : null };
    }
    for (let i = found.length - 1; i >= 0; i--) if (!found[i].units) found.splice(i, 1);
    if (!found.length) return { reason: 'eBay listing is a bigger pack / lot' };
    found.sort((a, b) => (a.possible - b.possible) || (a.it.price - b.it.price));
    const mk = {
      q: ebayQuery(eb.name), soldUrl: ebaySoldLink(ebayQuery(eb.name), E), activeUrl: ebayUrl({ q: ebayQuery(eb.name) }, E),
      sell: eb.total, basis: sold ? `${seller}'s sold price` : `${seller}'s price`, soldRead: sold, soldCount: sold ? eb.times : 0, soldMore: false,
      soldMedian: sold ? eb.total : null, soldLow: null, soldHigh: null, lastSold: eb.soldAt || null, activeCount: sold ? 0 : 1, activeLow: sold ? null : eb.total, hotSold: eb.hot || 0,
      best: eb, sample: [{ name: eb.name, total: eb.total, url: eb.url, soldAt: eb.soldAt }]
    };
    let why = 'Not enough profit';
    for (const f of found) {
      const r = await this.ebEvaluate(f.k, f.it, mk, { mode: 'seller', label: seller, seller, possible: f.possible, match: f.match, matchNote: f.note || '', units: f.units }, { ...S, ebay: { ...E, minSold: Math.min(E.minSold, sold ? 1 : 0) } }, worker);
      if (r === null) return null;
      if (r.rec) {
        // Show the whole market for this product too (every seller's price, average), not only this seller's.
        try {
          const m2 = await this.ebMarket({ name: eb.name, brand: '' }, E, worker);
          if (m2 && m2.stats) Object.assign(r.rec.ebay, { stats: m2.stats, soldUrl: m2.soldUrl, activeUrl: m2.activeUrl, activeCount: m2.activeCount, activeLow: m2.activeLow });
        } catch (e) { /* stats are extra */ }
        return r;
      }
      why = r.reason;
    }
    return { reason: why };
  };

  // "Test" buttons: one search, report what came back.
  SE.ebTest = async function (site, query) {
    if (this.state !== 'idle') return { error: 'A scan is running' };
    const S = this.h.getSettings();
    this.pace = { ...(this.pace || {}), [site]: 1 }; this.last = { ...(this.last || {}), [site]: 0 };
    const url = site === 'ebay' ? ebaySoldLink(query, S.ebay) : SOURCES[site].url(S, query);
    const r = await this.page(site, url, site === 'ebay' ? 'ebay-sold' : SOURCES[site].kind, null, 1, 0);
    try { await this.closeAll(); } catch (e) { /* ignore */ }
    if (!r) return { error: 'No answer' };
    return { ok: r.ok, limited: !!r.limited, signin: !!r.signin, blocked: !!r.blocked, count: (r.items || []).length, error: r.error || '', sample: (r.items || []).slice(0, 3).map((x) => `${x.name.slice(0, 70)} — $${(x.total || x.price).toFixed(2)}${x.soldAt ? ' (sold)' : ''}`) };
  };

  SWF.Ebay = { multOf, SOURCES, ebayUrl, ebaySoldLink, parseSellers, cleanTitle, ebayQuery, sameOnEbay, veroHit };
})();
