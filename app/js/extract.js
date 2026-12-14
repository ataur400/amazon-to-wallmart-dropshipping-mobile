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
    // Amazon's own check page
    if (/amazon\./i.test(href || '') && (doc.querySelector('form[action*="validateCaptcha"]') || /enter the characters you see below|sorry, we just need to make sure you're not a robot/.test(body))) return true;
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

  // ---------- Amazon (plain HTML pages) ----------
  const txt = (el) => (el && el.textContent ? el.textContent.replace(/\s+/g, ' ').trim() : '');
  function amazonCount(t) {
    const m = String(t || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([kKmM])?/);
    if (!m) return 0;
    return Math.round(parseFloat(m[1]) * (m[2] ? (/k/i.test(m[2]) ? 1000 : 1000000) : 1));
  }
  function amazonSearch(doc, origin) {
    const out = [];
    let els = doc.querySelectorAll('[data-component-type="s-search-result"][data-asin]');
    if (!els.length) els = doc.querySelectorAll('.s-result-item[data-asin]:not([data-asin=""]), div[data-asin][data-index]:not([data-asin=""])');
    for (const el of els) {
      const asin = el.getAttribute('data-asin');
      if (!asin) continue;
      const name = txt(el.querySelector('h2 span')) || (el.querySelector('h2') && el.querySelector('h2').getAttribute('aria-label')) || txt(el.querySelector('h2')) || txt(el.querySelector('[data-cy="title-recipe"] span'));
      const pEl = el.querySelector('.a-price:not(.a-text-price) .a-offscreen') || el.querySelector('.a-price .a-offscreen');
      let price = toNum(txt(pEl));
      if (!price) { const wh = txt(el.querySelector('.a-price-whole')), fr = txt(el.querySelector('.a-price-fraction')); if (wh) price = toNum(wh.replace(/\D/g, '') + '.' + (fr.replace(/\D/g, '') || '00')); }
      if (!name || !price) continue;
      const rate = el.querySelector('.a-icon-alt');
      const revEl = el.querySelector('[aria-label$="ratings"], [aria-label$="rating"], a[href*="customerReviews"] span');
      const bought = (txt(el).match(/([\d.,]+[kKmM]?)\+?\s*bought in past month/i) || [])[1];
      const img = el.querySelector('img.s-image');
      out.push({
        id: asin, name, price, url: origin + '/dp/' + asin, image: img ? img.getAttribute('src') : '',
        rating: toNum(txt(rate)), reviews: amazonCount(revEl ? (revEl.getAttribute('aria-label') || txt(revEl)) : ''),
        sponsored: /sponsored/i.test(txt(el.querySelector('.puis-sponsored-label-text, .s-sponsored-label-text')) || ''),
        monthlySales: bought ? amazonCount(bought) : null, brand: '', source: 'amazon'
      });
    }
    return out;
  }
  function amazonItem(doc, origin, href) {
    const name = txt(doc.querySelector('#productTitle'));
    if (!name) return null;
    const pEl = doc.querySelector('#corePrice_feature_div .a-offscreen, #corePriceDisplay_desktop_feature_div .a-price .a-offscreen, #apex_desktop .a-price .a-offscreen, #price_inside_buybox, #priceblock_ourprice');
    const seller = txt(doc.querySelector('#merchantInfoFeature_feature_div .offer-display-feature-text-message, #sellerProfileTriggerId, #merchant-info a'))
      || ((txt(doc.querySelector('#tabular-buybox, #merchant-info')).match(/sold by\s+([^.]+?)(?:\s+and|\.|$)/i) || [])[1] || '');
    const shipsFrom = txt(doc.querySelector('#fulfillerInfoFeature_feature_div .offer-display-feature-text-message'));
    const details = txt(doc.querySelector('#detailBullets_feature_div, #productDetails_techSpec_section_1, #productDetails_detailBullets_sections1, #prodDetails'));
    const avail = txt(doc.querySelector('#availability'));
    const asin = (href.match(/\/dp\/([A-Z0-9]{10})/) || [])[1] || '';
    return {
      id: asin, name, price: toNum(txt(pEl)), url: asin ? origin + '/dp/' + asin : href,
      sellerName: seller.trim(), shipsFrom: shipsFrom.trim(),
      soldByAmazon: /^amazon(\.com)?\b/i.test(seller.trim()) && !/amazon\.com services/i.test(seller),
      available: !/currently unavailable|out of stock/i.test(avail) && !!toNum(txt(pEl)),
      weightLb: parseWeightLb(details), brand: txt(doc.querySelector('#bylineInfo')).replace(/^(visit the|brand:)\s*/i, '').replace(/\s*store$/i, ''),
      image: (doc.querySelector('#landingImage') || {}).src || ''
    };
  }

  // ---------- Target / Costco (pages built in the browser) ----------
  // 1) the site's own data inside the page, 2) standard product tags (JSON-LD), 3) the product tiles on screen.
  function scriptJson(doc) {
    const out = [];
    for (const sc of doc.querySelectorAll('script')) {
      const t = sc.textContent || '';
      if (t.length < 200) continue;
      try {
        if (sc.type === 'application/ld+json') { out.push(JSON.parse(t)); continue; }
        const enc = t.match(/JSON\.parse\(\s*"((?:\\.|[^"\\])*)"\s*\)/);
        if (enc) { out.push(JSON.parse(JSON.parse('"' + enc[1] + '"'))); continue; }
        const m = t.match(/__(?:APOLLO_STATE|TGT_DATA|PRELOADED_QUERIES|INITIAL_STATE|NEXT_DATA)__\s*=\s*/);
        if (m) { const a = t.indexOf('{', m.index), b = t.lastIndexOf('}'); if (a > 0 && b > a) out.push(JSON.parse(t.slice(a, b + 1))); }
        else if (sc.id === '__NEXT_DATA__' || sc.type === 'application/json') out.push(JSON.parse(t));
      } catch (e) { /* not JSON */ }
    }
    return out;
  }
  function walk(root, visit, cap) {
    const st = [root]; let n = 0;
    while (st.length && n++ < (cap || 300000)) {
      const o = st.pop();
      if (!o || typeof o !== 'object') continue;
      if (Array.isArray(o)) { for (let i = o.length - 1; i >= 0; i--) st.push(o[i]); continue; }
      visit(o);
      for (const k in o) { const v = o[k]; if (v && typeof v === 'object') st.push(v); }
    }
  }
  const money = (v) => { const n = toNum(v); return n && n > 0 && n < 5000 ? n : null; };
  function renderedItems(doc, origin, site) {
    const out = new Map();
    const add = (id, name, price, url, image, extra) => {
      id = String(id || ''); name = String(name || '').replace(/\s+/g, ' ').trim(); price = money(price);
      if (!id || !name || !price || out.has(id)) return;
      out.set(id, { id, name, price, url: url && url.startsWith('http') ? url : origin + (url || ''), image: image || '', reviews: 0, rating: null, brand: '', source: site, ...(extra || {}) });
    };
    // 1) the site's own data
    for (const j of scriptJson(doc)) {
      walk(j, (o) => {
        if (site === 'target' && o.tcin && o.item && o.price) {
          const it = o.item, pd = it.product_description || {};
          const pr = o.price.current_retail ?? o.price.reg_retail ?? o.price.formatted_current_price;
          add(o.tcin, pd.title, pr, (it.enrichment && it.enrichment.buy_url) || `/p/-/A-${o.tcin}`, ((it.enrichment || {}).images || {}).primary_image_url,
            { reviews: ((o.ratings_and_reviews || {}).statistics || {}).rating ? ((o.ratings_and_reviews.statistics.rating || {}).count || 0) : 0, brand: ((it.primary_brand || {}).name) || '' });
        }
        // Costco search data (item_number / name / price fields)
        if (site === 'costco' && (o.item_number || o.itemNumber || o.item_location_partNumber) && (o.name || o.item_product_name) && (o.item_location_pricing_salePrice ?? o.price ?? o.salePrice) !== undefined) {
          const id = o.item_number || o.itemNumber || o.item_location_partNumber;
          add(id, o.name || o.item_product_name, o.item_location_pricing_salePrice ?? o.salePrice ?? o.price, o.item_url || o.url || `/.product.${id}.html`, o.item_product_primary_image || o.image || '',
            { reviews: o.item_review_count || o.reviewCount || 0, brand: o.Brand_attr || o.brand || '' });
        }
        // standard product tags
        if ((o['@type'] === 'Product' || o['@type'] === 'ProductGroup') && o.name) {
          const of = Array.isArray(o.offers) ? o.offers[0] : o.offers || {};
          add(o.sku || o.productID || o.url, o.name, of.price ?? of.lowPrice, o.url || of.url, Array.isArray(o.image) ? o.image[0] : o.image, { brand: (o.brand && (o.brand.name || o.brand)) || '' });
        }
      });
    }
    // 3) product tiles on screen
    if (!out.size) {
      const idRe = site === 'target' ? /\/-\/A-(\d{6,})/ : /\.product\.(\d{6,})\.html/;
      for (const a of doc.querySelectorAll('a[href]')) {
        const href = a.getAttribute('href') || '';
        const m = href.match(idRe);
        if (!m || out.has(m[1])) continue;
        let box = a, priceTxt = '';
        for (let up = 0; up < 7 && box.parentElement; up++) {
          box = box.parentElement;
          const cur = box.querySelector('[data-test="current-price"], [data-testid*="price"], .price, [class*="price"]');
          const tt = (cur ? cur.textContent : box.textContent) || '';
          const pm = tt.match(/\$\s*(\d[\d,]*\.\d{2})/) || tt.replace(/\s+/g, ' ').match(/\$\s*(\d[\d,]*)\s+(\d{2})\b/);
          if (pm) { priceTxt = pm[2] ? pm[1] + '.' + pm[2] : pm[1]; break; }
        }
        const name = a.getAttribute('aria-label') || a.title || txt(a) || txt(box.querySelector('[data-test="product-title"], [data-testid*="title"], .description'));
        const img = box.querySelector('img');
        if (name && name.length > 8) add(m[1], name, priceTxt, href, img ? img.src : '');
      }
    }
    return [...out.values()];
  }

  function run(doc, href, kind, status, wantedId) {
    const origin = (href.match(/^https?:\/\/[^/]+/) || [''])[0];
    const res = { ok: true, kind, url: href, title: doc.title || '', blocked: false, hasData: false, items: [], product: null, totalPages: null, error: null };
    if (isBlocked(doc, href, status)) { res.ok = false; res.blocked = true; return res; }
    if (/^(target|costco)/.test(kind)) {
      const site = kind.split('-')[0];
      const body = (doc.body && doc.body.innerText || '').slice(0, 4000).toLowerCase();
      res.hasData = !!doc.querySelector('header, #header, [data-test="@web/Header"]');
      try { res.items = renderedItems(doc, origin, site); } catch (e) { res.ok = false; res.error = 'Parse error: ' + e.message; }
      res.noResults = !res.items.length && /no results|we couldn.t find|0 results|did not match any/.test(body);
      if (!res.items.length && res.ok) { res.ok = false; res.error = res.noResults ? '' : 'No products on the page yet'; }
      if (res.noResults) res.ok = true;
      return res;
    }
    if (/^amazon/.test(kind)) {
      res.hasData = !!doc.querySelector('#nav-logo, #navbar, [data-component-type="s-search-result"], #productTitle');
      try {
        if (kind === 'amazon-item') { res.product = amazonItem(doc, origin, href); if (!res.product) { res.ok = false; res.error = 'Amazon product data missing'; } }
        else { res.items = amazonSearch(doc, origin); if (!res.items.length && !res.hasData) { res.ok = false; res.error = 'Amazon page had no results'; } }
      } catch (e) { res.ok = false; res.error = 'Parse error: ' + e.message; }
      return res;
    }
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
        if (kind === 'walmart-store') {
          const sj = JSON.stringify(nd);
          const sm = sj.match(/"(?:sellerDisplayName|storeName|sellerName)"\s*:\s*"([^"]{2,80})"/);
          res.storeName = sm ? sm[1] : '';
        }
      }
    } catch (e) { res.ok = false; res.error = 'Parse error: ' + e.message; }
    return res;
  }

  // Navigate mode: read the current page.
  // Is the current tab still showing a human-check page?
  globalThis.__swfIsBlocked = function () {
    return { blocked: isBlocked(document, location.href, 200), hasData: !!(document.getElementById('__NEXT_DATA__') || document.querySelector('#nav-logo, #navbar')), url: location.href };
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
  globalThis.__swfTest = { run, salesSignal, parseWeightLb, collectProducts, amazonSearch, amazonItem, renderedItems };
})();
