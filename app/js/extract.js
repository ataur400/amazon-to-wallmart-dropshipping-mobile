/* Injected into samsclub.com / walmart.com tabs. Reads the page the same way the
   browser shows it (Next.js __NEXT_DATA__ JSON), and returns compact product data. */
(function () {
  'use strict';

  const WALMART_SELLER_ID = 'F55CDC31AB754BB68FE0B39041159D63';

  function toNum(v) {
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    const m = String(v).replace(/,/g, '').match(/-?\d+(\.\d+)?/);
    return m ? parseFloat(m[0]) : null;
  }

  function isBlocked(doc, href, status) {
    const title = (doc.title || '').toLowerCase();
    const body = (doc.body && doc.body.innerText ? doc.body.innerText.slice(0, 3000) : '').toLowerCase();
    if (status === 403 || status === 429) return true;
    if (/robot or human|access denied|access to this page has been denied|are you a robot|verify you are human|press & hold|press and hold/.test(title + ' ' + body)) return true;
    if (/\/blocked|captcha/i.test(href || '')) return true;
    if (doc.querySelector('#px-captcha, iframe[src*="captcha"], [class*="px-captcha"]')) return true;
    return false;
  }

  function nextData(doc) {
    const el = doc.getElementById('__NEXT_DATA__');
    if (!el) return null;
    try { return JSON.parse(el.textContent); } catch (e) { return null; }
  }

  // Walk JSON and collect product-like objects.
  function collectProducts(root, limit) {
    const out = new Map();
    const stack = [root];
    let steps = 0;
    while (stack.length && steps < 400000) {
      steps++;
      const o = stack.pop();
      if (!o || typeof o !== 'object') continue;
      if (Array.isArray(o)) { for (let i = o.length - 1; i >= 0; i--) stack.push(o[i]); continue; }
      if ((o.usItemId || o.itemId || o.productId) && typeof o.name === 'string' && (o.priceInfo || o.price !== undefined || o.finalPrice)) {
        const id = String(o.usItemId || o.itemId || o.productId);
        const prev = out.get(id);
        if (!prev || (!prev.priceInfo && o.priceInfo)) out.set(id, o);
        if (out.size >= limit) break;
        // still walk children: some tiles nest variants
      }
      for (const k in o) { const v = o[k]; if (v && typeof v === 'object') stack.push(v); }
    }
    return [...out.values()];
  }

  const SALES_RE = /(\d[\d,]*)\s*\+?\s*(?:bought|sold|purchased)\s+(since yesterday|in the (?:past|last) (?:24 hours|day|week|7 days|month|30 days))/i;

  function salesSignal(text) {
    const m = String(text || '').match(SALES_RE);
    if (!m) return null;
    const n = parseInt(m[1].replace(/,/g, ''), 10);
    const per = m[2].toLowerCase();
    let monthly = n;
    if (/yesterday|24 hours|day/.test(per)) monthly = n * 30;
    else if (/week|7 days/.test(per)) monthly = Math.round(n * 4.3);
    return { raw: m[0], monthly };
  }

  function priceOf(o) {
    const pi = o.priceInfo || {};
    const cands = [
      pi.currentPrice && (pi.currentPrice.price ?? pi.currentPrice.priceString),
      pi.finalPrice && (pi.finalPrice.price ?? pi.finalPrice),
      pi.linePrice, pi.itemPrice, pi.priceDisplay,
      o.finalPrice && (o.finalPrice.price ?? o.finalPrice),
      typeof o.price === 'object' && o.price ? (o.price.price ?? o.price.finalPrice) : o.price
    ];
    for (const c of cands) { const n = toNum(c); if (n !== null && n > 0) return n; }
    return null;
  }

  // Sam's Club "Instant Savings": regular (was) price, savings and end date when the page has them.
  function dealOf(o, price, json, badges) {
    const pi = o.priceInfo || {};
    const num = (v) => toNum(v && typeof v === 'object' ? (v.price ?? v.amount ?? v.priceString ?? v.value) : v);
    let was = null;
    for (const c of [pi.wasPrice, pi.listPrice, pi.strikethroughPrice, pi.originalPrice, pi.regularPrice, pi.beforeSavingsPrice, o.wasPrice, o.listPrice]) { const n = num(c); if (n && price && n > price + 0.01) { was = n; break; } }
    if (!was) {
      for (const c of [pi.savingsAmount, pi.savings, pi.instantSavings, o.savingsAmount, o.savings]) { const n = num(c); if (n && n > 0.01 && price) { was = +(price + n).toFixed(2); break; } }
    }
    const tagged = /instant\s*savings|savings|price drop|clearance/i.test(badges);
    const m = json.match(/"(?:savingsEndDate|endDate|offerEndDate|promoEndDate|instantSavingsEndDate)"\s*:\s*"([^"]{8,30})"/);
    return { wasPrice: was, savings: was ? +(was - price).toFixed(2) : null, isDeal: !!was || tagged, dealEnds: m ? m[1].slice(0, 10) : '' };
  }

  function imageOf(o) {
    const ii = o.imageInfo || {};
    let u = ii.thumbnailUrl || (ii.allImages && ii.allImages[0] && ii.allImages[0].url) || o.image || o.imageUrl || o.thumbnailUrl || (o.images && o.images[0] && (o.images[0].url || o.images[0]));
    if (u && typeof u === 'object') u = u.url || u.src;
    if (!u) return '';
    u = String(u);
    if (u.startsWith('//')) u = 'https:' + u;
    return u;
  }

  function absUrl(u, origin) {
    if (!u) return '';
    u = String(u);
    if (/^https?:/i.test(u)) return u.split('?')[0];
    return origin + (u.startsWith('/') ? '' : '/') + u.split('?')[0];
  }

  function compact(o, origin) {
    const json = JSON.stringify(o);
    const badges = JSON.stringify([o.badges, o.fulfillmentBadgeGroups, o.fulfillmentBadges, o.shippingOption, o.fulfillmentSummary, o.flags, o.badge].filter(Boolean)).slice(0, 4000);
    const sellerName = o.sellerName || o.sellerDisplayName || (o.seller && o.seller.name) || '';
    const sellerId = o.sellerId || o.catalogSellerId || '';
    const rating = toNum(o.averageRating ?? (o.rating && (o.rating.averageRating ?? o.rating.average)) ?? o.customerRating);
    const reviews = toNum(o.numberOfReviews ?? o.reviewCount ?? (o.rating && (o.rating.numberOfReviews ?? o.rating.count)) ?? o.numReviews);
    const avail = (o.availabilityStatusV2 && (o.availabilityStatusV2.value || o.availabilityStatusV2.display)) || o.availabilityStatus || o.availabilityStatusDisplayValue || '';
    const unitPrice = o.priceInfo && o.priceInfo.unitPrice ? (o.priceInfo.unitPrice.priceString || o.priceInfo.unitPrice) : '';
    return {
      id: String(o.usItemId || o.itemId || o.productId),
      name: String(o.name || '').replace(/&amp;/g, '&').trim(),
      brand: o.brand && typeof o.brand === 'object' ? (o.brand.name || '') : (o.brand || ''),
      price: priceOf(o),
      unitPrice: typeof unitPrice === 'string' ? unitPrice : '',
      rating, reviews: reviews === null ? 0 : reviews,
      image: imageOf(o),
      url: absUrl(o.canonicalUrl || o.productUrl || o.url, origin),
      sellerName: String(sellerName || ''),
      sellerId: String(sellerId || ''),
      walmartIsSeller: /^walmart(\.com)?$/i.test(String(sellerName).trim()) || String(sellerId) === WALMART_SELLER_ID,
      availability: String(avail || ''),
      outOfStock: /^\s*(out[_ ]of[_ ]stock|sold[_ ]out)\s*$/i.test(String(avail || '')),
      shippingOk: /FF_SHIPPING|shipping|ship to home|delivery|SHIP/i.test(badges),
      shippingUnavailable: /shipping not available|not available for shipping|in[- ]club only/i.test(badges),
      sponsored: !!(o.isSponsoredFlag || o.isSponsored || /"sponsored"\s*:\s*true/i.test(json.slice(0, 3000))),
      variantCount: toNum(o.variantCount) || 0,
      sales: salesSignal(json),
      ...dealOf(o, priceOf(o), json, badges)
    };
  }

  function findSpecs(root) {
    const specs = [];
    const stack = [root];
    let steps = 0;
    while (stack.length && steps < 200000) {
      steps++;
      const o = stack.pop();
      if (!o || typeof o !== 'object') continue;
      if (Array.isArray(o)) {
        if (o.length && o.every((x) => x && typeof x === 'object' && typeof x.name === 'string' && (typeof x.value === 'string' || typeof x.value === 'number')))
          for (const x of o) specs.push({ name: x.name, value: String(x.value) });
        for (const x of o) stack.push(x);
        continue;
      }
      for (const k in o) { const v = o[k]; if (v && typeof v === 'object') stack.push(v); }
    }
    return specs;
  }

  function parseWeightLb(text) {
    if (!text) return null;
    const t = String(text).toLowerCase().replace(/,/g, '');
    const m = t.match(/(\d+(?:\.\d+)?)\s*(lb|lbs|pound|pounds|oz|ounce|ounces|g|gram|grams|kg|kilogram|kilograms)\b/);
    if (!m) return null;
    const v = parseFloat(m[1]);
    const u = m[2];
    if (/^lb|pound/.test(u)) return v;
    if (/^oz|ounce/.test(u)) return v / 16;
    if (/^kg|kilogram/.test(u)) return v * 2.20462;
    return v / 453.592;
  }

  function walmartItem(nd, wantedId, origin) {
    const data = nd && nd.props && nd.props.pageProps && nd.props.pageProps.initialData && nd.props.pageProps.initialData.data;
    let product = data && data.product;
    if (!product) {
      const all = collectProducts(nd, 50);
      product = all.find((p) => String(p.usItemId) === String(wantedId)) || all[0];
    }
    if (!product) return null;
    const base = compact(product, origin);
    const reviewsData = data && data.reviews;
    if (reviewsData) {
      const rc = toNum(reviewsData.totalReviewCount ?? reviewsData.reviewCount);
      const ar = toNum(reviewsData.averageOverallRating ?? reviewsData.roundedAverageOverallRating);
      if (rc !== null) base.reviews = rc;
      if (ar !== null) base.rating = ar;
    }
    const specs = findSpecs(data && data.idml ? data.idml : (data || nd)).slice(0, 80);
    const weightSpec = specs.find((s) => /shipping weight/i.test(s.name)) || specs.find((s) => /assembled product weight|item weight|product weight|^weight$/i.test(s.name)) || specs.find((s) => /weight/i.test(s.name));
    base.weightLb = weightSpec ? parseWeightLb(weightSpec.value) : null;
    base.weightLabel = weightSpec ? `${weightSpec.name}: ${weightSpec.value}` : '';
    const countSpec = specs.find((s) => /count per pack|number of pieces|pieces count|total count|pack size|multipack quantity|^count$/i.test(s.name));
    const cnum = countSpec ? toNum(countSpec.value) : null;
    base.specCount = cnum && cnum > 0 && cnum < 10000 ? Math.round(cnum) : null;
    const sizeSpec = specs.find((s) => /net content|net weight|^size$|fluid ounces|volume capacity|food weight/i.test(s.name) && /\d/.test(s.value));
    base.specSize = sizeSpec ? `${sizeSpec.value}` : '';
    const dimSpec = specs.find((s) => /dimensions/i.test(s.name));
    base.dimensions = dimSpec ? dimSpec.value : '';
    const extraOffers = toNum(product.additionalOfferCount ?? (product.offerCount ? product.offerCount - 1 : null));
    base.sellerCount = extraOffers === null ? null : extraOffers + 1;
    const path = product.category && product.category.path ? product.category.path.map((c) => c.name || c).join(' > ') : '';
    base.categoryPath = path;
    // Is Walmart.com also one of the offers (not only the buy box)?
    const pj = JSON.stringify(product).slice(0, 200000);
    base.walmartInOffers = base.walmartIsSeller || new RegExp('"sellerId"\\s*:\\s*"' + WALMART_SELLER_ID + '"', 'i').test(pj) || /"seller(Display)?Name"\s*:\s*"Walmart(\.com)?"/i.test(pj);
    // A brand shop is set up by the brand owner in Walmart Brand Portal — a sign the brand actively manages its listings.
    base.brandShop = /"brandUrl"\s*:\s*"[^"]*\/(brand|cp)\/|brandShop|"isBrandShop"\s*:\s*true/i.test(pj);
    base.fulfillment = /WFS|"fulfillmentType":"FC"|walmart fulfillment/i.test(JSON.stringify(product).slice(0, 20000)) ? 'WFS' : '';
    base.sales = base.sales || salesSignal(JSON.stringify(product));
    base.brand = base.brand || (product.brand || '');
    return base;
  }

  function run(doc, href, kind, status, wantedId) {
    const origin = (href.match(/^https?:\/\/[^/]+/) || [''])[0];
    const res = { ok: true, kind, url: href, title: doc.title || '', blocked: false, hasData: false, items: [], product: null, totalPages: null, error: null };
    if (isBlocked(doc, href, status)) { res.ok = false; res.blocked = true; return res; }
    const nd = nextData(doc);
    if (!nd) { res.ok = false; res.error = 'No product data found on page (layout may have changed or page did not finish loading)'; return res; }
    res.hasData = true;
    try {
      if (kind === 'walmart-item') {
        res.product = walmartItem(nd, wantedId, origin);
        if (!res.product) { res.ok = false; res.error = 'Product data missing on item page'; }
      } else {
        const raw = collectProducts(nd, 120);
        res.items = raw.map((o) => compact(o, origin)).filter((x) => x.name && x.price);
        const pg = JSON.stringify(nd).match(/"(?:maxPage|totalPages|pageCount)"\s*:\s*(\d+)/);
        res.totalPages = pg ? parseInt(pg[1], 10) : null;
      }
    } catch (e) { res.ok = false; res.error = 'Parse error: ' + e.message; }
    return res;
  }

  // Navigate mode: read the current page.
  // Is the current tab still showing a human-check page?
  globalThis.__swfIsBlocked = function () {
    return { blocked: isBlocked(document, location.href, 200), hasData: !!document.getElementById('__NEXT_DATA__'), url: location.href };
  };

  globalThis.__swfReadPage = function (kind, wantedId) {
    return run(document, location.href, kind, 200, wantedId);
  };

  // Fetch mode: request a same-site URL with the user's session and parse it.
  globalThis.__swfFetchPage = async function (url, kind, wantedId) {
    try {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 25000);
      let r, html;
      try {
        r = await fetch(url, { credentials: 'include', headers: { accept: 'text/html,application/xhtml+xml' }, signal: ctl.signal });
        html = await r.text();
      } finally { clearTimeout(timer); }
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return run(doc, r.url || url, kind, r.status, wantedId);
    } catch (e) {
      return { ok: false, kind, url, blocked: false, error: e && e.name === 'AbortError' ? 'Page took too long to answer (25 s)' : 'Network error: ' + e.message, items: [] };
    }
  };

  // Exposed for unit tests.
  globalThis.__swfTest = { run, salesSignal, parseWeightLb, collectProducts };
})();
