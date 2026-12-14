/* Store scan — reverse sourcing.
   Reads the products of Walmart seller stores you give it, then looks for the same product on
   Sam's Club and Amazon. Keeps products where buying from the source and selling on Walmart
   (WFS fees included) leaves at least your minimum profit.
   Uses the same page reader as the main scan: same pacing, saved pages and human-check handling.
   Created by Engr Ataur Rahman · WhatsApp +88 01741 282813 */
(function () {
  'use strict';
  const SWF = (window.SWF = window.SWF || {});
  const Match = () => SWF.Match;

  // ---------- reading what the user gives us ----------
  const WM_RE = /https?:\/\/(?:www\.)?walmart\.com\/[^\s"'<>,)\]]+/gi;

  // A store link → { kind: 'store', id, url } ; an item link → { kind: 'item', id, url }
  function parseLink(raw) {
    const url = String(raw).replace(/&amp;/g, '&').replace(/[.;]+$/, '');
    let m = url.match(/walmart\.com\/(?:global\/)?seller\/(\d+)/i);
    if (m) return { kind: 'store', id: m[1], url: `https://www.walmart.com/global/seller/${m[1]}` };
    m = url.match(/[?&](?:sellerId|seller_id|retailer_id)(?:=|%3A|:)(\d+)/i);
    if (m) return { kind: 'store', id: m[1], url: `https://www.walmart.com/global/seller/${m[1]}` };
    m = url.match(/walmart\.com\/ip\/(?:[^/?#]+\/)?(\d{5,})/i);
    if (m) return { kind: 'item', id: m[1], url: `https://www.walmart.com/ip/${m[1]}` };
    return null;
  }

  // Bare seller IDs typed one per line are accepted too.
  function parseText(text) {
    const out = new Map();
    for (const u of String(text || '').match(WM_RE) || []) { const p = parseLink(u); if (p) out.set(p.kind + p.id, p); }
    for (const line of String(text || '').split(/\r?\n/)) {
      const t = line.trim();
      if (/^\d{5,12}$/.test(t)) out.set('store' + t, { kind: 'store', id: t, url: `https://www.walmart.com/global/seller/${t}` });
    }
    return [...out.values()];
  }

  // .xlsx is a zip file: read every XML part (cells, shared strings, hyperlinks) and pick out the links.
  async function xlsxText(buf) {
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('Not an Excel (.xlsx) file');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const dec = new TextDecoder();
    let text = '';
    for (let n = 0; n < count; n++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), comLen = dv.getUint16(p + 32, true);
      const local = dv.getUint32(p + 42, true);
      const name = dec.decode(new Uint8Array(buf, p + 46, nameLen));
      p += 46 + nameLen + extraLen + comLen;
      if (!/\.(xml|rels)$/i.test(name)) continue;
      const lName = dv.getUint16(local + 26, true), lExtra = dv.getUint16(local + 28, true);
      const data = new Uint8Array(buf, local + 30 + lName + lExtra, csize);
      let bytes = data;
      if (method === 8) {
        const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
        bytes = new Uint8Array(await new Response(ds).arrayBuffer());
      } else if (method !== 0) continue;
      text += '\n' + dec.decode(bytes).replace(/<[^>]+>/g, (t) => (/Target="/.test(t) ? ' ' + (t.match(/Target="([^"]+)"/) || [])[1] + ' ' : '\n'));
    }
    return text;
  }

  async function readFile(file) {
    if (/\.xlsx$/i.test(file.name)) return xlsxText(await file.arrayBuffer());
    if (/\.xls$/i.test(file.name)) throw new Error('Old .xls files are not supported — save it as .xlsx or .csv');
    return file.text();
  }

  // Google Sheets link → CSV text (the sheet must be shared "Anyone with the link").
  async function googleSheetText(link) {
    const id = (link.match(/\/spreadsheets\/d\/([\w-]+)/) || [])[1];
    if (!id) return '';
    const gid = (link.match(/[#&?]gid=(\d+)/) || [])[1];
    const url = `https://docs.google.com/spreadsheets/d/${id}/export?format=csv${gid ? '&gid=' + gid : ''}`;
    const r = await SWF.net.fetch(url, {});
    if (!r.ok) throw new Error('Google Sheet could not be read (HTTP ' + r.status + ') — share it as "Anyone with the link can view"');
    const t = await r.text();
    if (/<html/i.test(t.slice(0, 200))) throw new Error('Google Sheet is private — share it as "Anyone with the link can view"');
    return t;
  }

  // ---------- the scan ----------
  const SOURCES = {
    sams: { label: "Sam's Club", kind: 'sams-search', url: (S, q) => S.advanced.samsSearchUrl.replace('{q}', encodeURIComponent(q)).replace('{page}', 1) },
    amazon: { label: 'Amazon', kind: 'amazon-search', url: (S, q) => `https://www.amazon.com/s?k=${encodeURIComponent(q)}` },
    target: { label: 'Target', kind: 'target-search', url: (S, q) => `https://www.target.com/s?searchTerm=${encodeURIComponent(q)}` },
    costco: { label: 'Costco', kind: 'costco-search', url: (S, q) => `https://www.costco.com/CatalogSearch?dept=All&keyword=${encodeURIComponent(q)}` }
  };

  // Amazon titles are long keyword lists ("…, Classic Colors, Back to School Supplies, Gift for Kids").
  // For matching keep the first part (about as long as the Walmart title) plus every size / count phrase.
  const SIZE_RE = /\b\d+(?:\.\d+)?\s*-?\s*(?:fl\.?\s*oz|oz|ounces?|lbs?|pounds?|ml|liters?|l|g|grams?|kg|count|ct|pack|pk|pieces?|pcs|sheets|rolls|bags|pods|tablets|capsules)\b|\b(?:pack|set|case) of \d+\b/gi;
  function compactTitle(name, refName) {
    const words = String(name || '').replace(/[|–—]/g, ',').split(/\s+/);
    const keep = Math.max(6, String(refName || '').split(/\s+/).length + 3);
    let head = words.slice(0, keep).join(' ');
    const cut = head.lastIndexOf(',');
    if (words.length > keep && cut > 20) head = head.slice(0, cut);
    head = head.replace(/[,\s]+$/, '');
    const sizes = (String(name).match(SIZE_RE) || []).filter((x) => !/^(pack|set|case) of 1$|^1\s*(pack|pk|count|ct)$/i.test(x.trim()) && !head.toLowerCase().includes(x.toLowerCase()));
    return (head + (sizes.length ? ', ' + [...new Set(sizes)].slice(0, 3).join(', ') : '')).trim();
  }

  SWF.StoreScan = { compactTitle, parseText, parseLink, readFile, googleSheetText, xlsxText, SOURCES };

  const E = SWF.Engine.prototype;

  // targets: [{kind:'store'|'item', id, url}]; hooks: { onFound(rec), onProgress(p), onStore(s), onDrop(reason) }
  E.runStore = async function (targets, hooks) {
    if (this.state !== 'idle') return;
    const S = this.h.getSettings();
    const C = S.store;
    const H = hooks || {};
    this.stats = this.freshStats();
    this.pace = { sams: 1, walmart: 1, walmartB: 1, amazon: 1.4, target: 1.2, costco: 1.3 };
    this.last = { sams: 0, walmart: 0, walmartB: 0, amazon: 0, target: 0, costco: 0 };
    this.down = {}; this.floor = {}; this.urlTries = {};
    this.setState('running');
    this.beat();
    try { await SWF.Platform.keepAwake(); } catch (e) { /* ignore */ }
    const P = Math.max(1, Math.min(4, parseInt(S.search.parallel, 10) || 2));
    const srcs = Object.keys(SOURCES).filter((k) => C.sources[k]);
    const prog = { stores: targets.filter((t) => t.kind === 'store').length, storesDone: 0, items: 0, checked: 0, found: 0, current: '' };
    const push = () => { H.onProgress && H.onProgress({ ...prog }); this.beat(); };
    const t0 = Date.now();
    this.log(`Store scan started — ${prog.stores} store${prog.stores === 1 ? '' : 's'}, sources: ${srcs.map((k) => SOURCES[k].label).join(' + ')}, minimum profit $${C.minProfit}.`);
    const seen = new Set();
    const stop = () => this.state === 'stopping';
    try {
      for (const t of targets) {
        if (stop()) break;
        let items = [];
        let storeName = '';
        if (t.kind === 'item') {
          prog.current = 'Walmart item ' + t.id; push();
          const r = await this.page('walmart', t.url, 'walmart-item', t.id);
          if (r && r.ok && r.product) items = [{ ...r.product, _full: r.product }];
        } else {
          for (let pg = 1; pg <= Math.max(1, C.pagesPerStore); pg++) {
            if (stop()) break;
            prog.current = `Store ${t.id} — page ${pg}`; push();
            let r = await this.page('walmart', t.url + (pg > 1 ? `?page=${pg}` : ''), 'walmart-store');
            if (pg === 1 && (!r || !r.ok || !r.items.length)) {
              // Some stores only list products on their "shop all" page.
              r = await this.page('walmart', `https://www.walmart.com/global/seller/${t.id}/cp/shopall`, 'walmart-store');
            }
            if (!r || !r.ok || !r.items.length) { if (pg === 1) this.log(`Store ${t.id}: no products could be read${r && r.error ? ' (' + r.error + ')' : ''}.`, 'warn'); break; }
            storeName = storeName || r.storeName || (r.items.find((x) => x.sellerName && !x.walmartIsSeller) || {}).sellerName || '';
            const have = new Set(items.map((x) => x.id));
            const fresh = r.items.filter((x) => !have.has(x.id));
            if (!fresh.length) break;              // the store has no more pages
            items.push(...fresh);
            if (items.length >= C.maxItemsPerStore || (r.totalPages && pg >= r.totalPages)) break;
          }
          prog.storesDone++;
          H.onStore && H.onStore({ id: t.id, name: storeName, url: t.url, items: items.length });
          this.log(`Store ${storeName || t.id}: ${items.length} products read.`);
        }
        items = items.filter((w) => w && w.id && !seen.has(w.id) && seen.add(w.id)).slice(0, C.maxItemsPerStore);
        // Most promising first: in price range, most reviews.
        const inRange = (w) => w.price >= C.walmartMin && w.price <= C.walmartMax;
        items.sort((a, b) => (inRange(b) - inRange(a)) * 1000 + ((b.reviews || 0) - (a.reviews || 0)));
        prog.items += items.length; push();
        if (stop()) break;
        await this.pool(items, P, async (w, worker) => {
          const r = await this.storeItem(w, { id: t.id, name: storeName || w.sellerName || '', url: t.url }, S, srcs, worker);
          prog.checked++;
          if (r && r.rec) { prog.found++; H.onFound && H.onFound(r.rec); }
          else if (r && r.reason) H.onDrop && H.onDrop(r.reason);
          push();
        }, () => false);
      }
    } catch (e) {
      this.log('Store scan error: ' + (e && e.message ? e.message : e), 'error');
    }
    const mins = ((Date.now() - t0) / 60000).toFixed(1);
    this.log(`Store scan finished in ${mins} min — ${prog.checked} products checked, ${prog.found} profitable.`, 'ok');
    const src = this.stats.src || {};
    for (const k of srcs) { const n = src[k] || { searches: 0, results: 0, matches: 0 }; this.log(`${SOURCES[k].label}: ${n.searches} searches, ${n.results} products read, ${n.matches} matched.`); }
    prog.sources = Object.fromEntries(srcs.map((k) => [k, { searches: (src[k] || {}).searches || 0, matches: (src[k] || {}).matches || 0 }]));
    prog.amazon = src.amazon ? { searches: src.amazon.searches, matches: src.amazon.matches } : null;
    prog.current = ''; push();
    const stopped = this.state === 'stopping';
    await this.closeAll();
    if (stopped) this.log('Stopped — scan browsers closed. Results are saved.', 'ok');
    this.setState('idle');
    if (S.search.notify) this.notify('Store scan finished', `${prog.found} profitable products found.`);
    H.onDone && H.onDone({ ...prog, mins });
  };

  // "Test Amazon" / "Test Sam's Club": one search, report what came back.
  E.testSource = async function (site, query) {
    if (this.state !== 'idle') return { error: 'A scan is running' };
    const S = this.h.getSettings();
    this.pace = this.pace || {}; this.last = this.last || {};
    this.pace[site] = this.pace[site] || 1; this.last[site] = this.last[site] || 0;
    const src = SOURCES[site];
    const r = await this.page(site, src.url(S, query), src.kind, null, 1, 0);
    try { await this.closeTabs(); } catch (e) { /* ignore */ }
    if (!r) return { error: 'No answer' };
    return { ok: r.ok, blocked: !!r.blocked, noResults: !!r.noResults, count: (r.items || []).length, error: r.error || '', sample: (r.items || []).slice(0, 3).map((x) => `${x.name.slice(0, 70)} — $${x.price}`) };
  };

  // One Walmart product from a store → best source (Sam's Club / Amazon) → profit.
  E.storeItem = async function (w0, store, S, srcs, worker) {
    const C = S.store, F = S.filters, M = Match(), Fees = SWF.Fees;
    let wm = { ...w0, url: `https://www.walmart.com/ip/${w0.id}` };
    if (!wm.price) return { reason: 'No Walmart price' };
    if (wm.price < C.walmartMin || wm.price > C.walmartMax) return { reason: 'Walmart price outside range' };
    if (C.skipWalmartSold && (wm.walmartIsSeller)) return { reason: 'Sold by Walmart.com' };
    const rv = Number(wm.reviews) || 0;
    if (C.minReviews > 0 && rv < C.minReviews) return { reason: `Fewer than ${C.minReviews} Walmart reviews` };
    if (C.maxReviews > 0 && rv > C.maxReviews) return { reason: `More than ${C.maxReviews} Walmart reviews` };
    // Brand / listing safety first (cheap, no requests)
    const risk0 = SWF.Risk.assess({ sams: { name: wm.name, brand: wm.brand }, wm }, S);
    if (!SWF.Risk.allowed(risk0.level, (S.compliance || {}).maxRisk)) return { reason: 'Listing risk ' + risk0.level };

    // Find the product on each source
    const q = M.searchQuery(wm.name);
    // All sources are searched at the same time (each site has its own pace), then the cheapest match wins.
    const one = async (k) => {
      if (this.state === 'stopping') return null;
      const src = SOURCES[k];
      const r = await this.page(k, src.url(S, q), src.kind, null, 1, worker);
      const n = (this.stats.src = this.stats.src || {})[k] = this.stats.src[k] || { searches: 0, results: 0, matches: 0, empty: 0 };
      n.searches++;
      if (r && r.ok && !r.items.length) n.empty++;
      if (r && r.ok && !r.items.length && !n.results && n.empty >= 5 && !n.warned) { n.warned = true; this.log(`${src.label}: 5 searches in a row opened but no products could be read — use "Test ${src.label}" in Store scan and send a screenshot of the Log.`, 'warn'); }
      if (r && !r.ok && r.error && (n.errors = (n.errors || 0) + 1) <= 2) this.log(`${src.label}: ${r.error}`, 'warn');
      if (!r || !r.ok || !r.items.length) return null;
      n.results += r.items.length;
      let cands = r.items.filter((x) => x.price > 0);
      if (k === 'amazon') cands = cands.filter((x) => !x.sponsored).concat(cands.filter((x) => x.sponsored));
      cands = cands.slice(0, 12);
      if (k !== 'sams') cands = cands.map((x) => ({ ...x, _full: x.name, name: compactTitle(x.name, wm.name) }));
      let best = await M.pickBest(wm, cands, F);
      if (best && best.item && best.item._full) best = { ...best, item: { ...best.item, name: best.item._full } };
      if (!best || !best.item) return null;
      n.matches++;
      return { k, item: best.item, match: best.result };
    };
    const found = (await Promise.all(srcs.map(one))).filter(Boolean);
    if (!found.length) return { reason: 'Not found on ' + srcs.map((k) => SOURCES[k].label).join(' / ') };

    const buyOf = (f) => f.item.price;   // tax / shipping / membership come from your Fees settings (landed cost)
    found.sort((a, b) => buyOf(a) - buyOf(b));
    // Quick screen at the lightest weight
    const quick = Fees.calc({ buy: buyOf(found[0]), sell: wm.price, weightLb: 0.5, weightSource: 'screen', group: 'grocery' }, S.costs);
    if (quick.profit < C.minProfit) return { reason: 'Not enough profit' };

    // Walmart item page: real weight, category, sellers, is Walmart selling it too?
    if (!w0._full) {
      const ir = await this.page('walmart', `https://www.walmart.com/ip/${wm.id}`, 'walmart-item', wm.id, 1, worker);
      if (ir && ir.ok && ir.product) wm = { ...wm, ...ir.product, price: ir.product.price || wm.price };
    } else wm = { ...wm, ...w0._full };
    if (C.skipWalmartSold && (wm.walmartIsSeller || wm.walmartInOffers)) return { reason: 'Walmart.com also sells it' };
    const group = wm.categoryPath ? Fees.referralGroupFromPath(wm.categoryPath, 'default') : 'default';

    for (const f of found) {
      if (this.state === 'stopping') return null;
      let src = { ...f.item };
      // Amazon: open the product page for the real seller, stock and weight.
      if (f.k === 'amazon') {
        const ar = await this.page('amazon', src.url, 'amazon-item', src.id, 1, worker);
        if (ar && ar.ok && ar.product) src = { ...src, ...ar.product, price: ar.product.price || src.price };
        if (C.excludeSoldByAmazon && src.soldByAmazon) { this.log(`Amazon: "${src.name.slice(0, 50)}" is sold by Amazon.com — skipped (you chose third-party sellers only).`); continue; }
        if (src.available === false) continue;
      }
      const buy = src.price;
      const weight = wm.weightLb || src.weightLb || null;
      const calc = Fees.calc({ buy, sell: wm.price, weightLb: weight, weightSource: wm.weightLb ? 'walmart' : 'source', group }, S.costs);
      if (calc.profit < C.minProfit) continue;
      const roi = calc.roi;
      if (C.minRoi && roi < C.minRoi) continue;
      const risk = SWF.Risk.assess({ sams: { name: wm.name, brand: wm.brand }, wm }, S);
      if (!SWF.Risk.allowed(risk.level, (S.compliance || {}).maxRisk)) return { reason: 'Listing risk ' + risk.level };
      return {
        rec: {
          key: `${wm.id}_${f.k}_${src.id}`, at: Date.now(), store,
          walmart: { id: wm.id, name: wm.name, price: wm.price, url: wm.url, image: wm.image, reviews: wm.reviews, rating: wm.rating, sellerName: wm.sellerName, sellerCount: wm.sellerCount ?? null, weightLb: wm.weightLb || null, brand: wm.brand || '' },
          source: { site: f.k, label: SOURCES[f.k].label, id: src.id, name: src.name, price: src.price, buy, url: src.url, image: src.image, reviews: src.reviews || 0, sellerName: src.sellerName || '', soldByAmazon: !!src.soldByAmazon, monthlySales: src.monthlySales || null },
          match: f.match ? f.match.score : null,
          profit: +calc.profit.toFixed(2), roi: +roi.toFixed(1), fees: calc, risk: risk.level,
          riskNotes: risk.items.filter((x) => x.sev !== 'info' && x.sev !== 'low').map((x) => x.text).slice(0, 3)
        }
      };
    }
    return { reason: 'Not enough profit' };
  };
})();
