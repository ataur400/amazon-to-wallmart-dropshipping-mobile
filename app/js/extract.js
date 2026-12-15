/* Injected into walmart.com / samsclub.com / amazon.com / ebay.com tabs. Reads the page the same way the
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
    if (/robot or human|access denied|access to this page has been denied|are you a robot|verify you are human|press & hold|press and hold|pardon our interruption|security measure|checking your browser/.test(title + ' ' + body)) return true;
    if (/ebay\./i.test(href || '') && /splashui\/(?:captcha|challenge)|\/challenge/i.test(href || '')) return true;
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
  function stackItems(root) {
    const out = new Map(), st = [root]; let n = 0;
    while (st.length && n++ < 300000) {
      const o = st.pop();
      if (!o || typeof o !== 'object') continue;
      if (Array.isArray(o)) { for (const x of o) st.push(x); continue; }
      if (Array.isArray(o.itemStacks)) {
        for (const stack of o.itemStacks) for (const it of (stack && stack.items) || []) {
          if (it && it.usItemId && it.name && !out.has(String(it.usItemId))) out.set(String(it.usItemId), it);
        }
        continue;
      }
      for (const k in o) { const v = o[k]; if (v && typeof v === 'object') st.push(v); }
    }
    return [...out.values()];
  }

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
      if (pEl && /BDT|৳|£|€|INR|₹|CAD|AUD|\bC\$/.test(txt(pEl))) continue;   // amazon.com prices in US dollars only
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
      id: asin, name, price: /\$/.test(txt(pEl)) && !/BDT|৳|£|€|INR|₹|CAD|AUD|\bC\$/.test(txt(pEl)) ? toNum(txt(pEl)) : null, url: asin ? origin + '/dp/' + asin : href,
      sellerName: seller.trim(), shipsFrom: shipsFrom.trim(),
      soldByAmazon: /^amazon(\.com)?\b/i.test(seller.trim()) && !/amazon\.com services/i.test(seller),
      available: !/currently unavailable|out of stock/i.test(avail) && !!toNum(txt(pEl)),
      weightLb: parseWeightLb(details), brand: txt(doc.querySelector('#bylineInfo')).replace(/^(visit the|brand:)\s*/i, '').replace(/\s*store$/i, ''),
      image: (doc.querySelector('#landingImage') || {}).src || ''
    };
  }


  // ---------- eBay search results (new "su-item-card" layout and the older "s-item" layout) ----------
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  function ebayDate(t) {
    const m = String(t || '').match(/\b(?:Sold|Ended)\s+([A-Z][a-z]{2})\s+(\d{1,2}),?\s+(\d{4})/);
    if (!m || MONTHS[m[1].toLowerCase()] === undefined) return null;
    return Date.UTC(+m[3], MONTHS[m[1].toLowerCase()], +m[2]);
  }
  function ebayCount(t) {
    const m = String(t || '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*([kK])?/);
    return m ? Math.round(parseFloat(m[1]) * (m[2] ? 1000 : 1)) : 0;
  }
  function ebaySearch(doc, origin, usOnly = true) {
    const out = [];
    const seen = new Set();
    let cards = [...doc.querySelectorAll('ul.srp-results > li, li[data-listingid], li.s-item, li.s-card')];
    cards = [...new Set(cards)];
    let fewer = false;
    for (const el of cards) {
      const cls = el.className || '';
      // eBay adds "Results matching fewer words" after the real results — those are other products.
      if (/REWRITE_START|srp-river-answer/.test(cls) || /results matching fewer words|fewer words/i.test(txt(el).slice(0, 80))) { if (/fewer words/i.test(txt(el))) fewer = true; continue; }
      const a = el.querySelector('a[href*="/itm/"]');
      if (!a) continue;
      const href = a.getAttribute('href') || '';
      const id = (href.match(/\/itm\/(?:[^/?#]+\/)?(\d{9,15})/) || [])[1] || el.getAttribute('data-listingid') || '';
      if (!id || seen.has(id)) continue;
      const tEl = el.querySelector('.su-item-card__title, .s-card__title, .s-item__title, [role="heading"], h3');
      let name = txt(tEl) || txt(a);
      name = name.replace(/^(New Listing|NEW LISTING|Sponsored)\s*/i, '').replace(/\s*Opens in a new window or tab\s*$/i, '').trim();
      if (!name || /^shop on ebay$/i.test(name)) continue;
      const pText = txt(el.querySelector('.su-item-card__price, .s-card__price, .s-item__price'));
      // US dollars only: skip prices shown in another currency (BDT, GBP, EUR, C $, AU $ …).
      if (!/\$/.test(pText) || /\b(?:C|AU|NZ|HK|S|CA|A)\s?\$|BDT|৳|£|€|GBP|EUR|INR|₹|JPY|¥/i.test(pText)) continue;
      const price = toNum(pText);
      if (!price) continue;
      // Text of the card with a space between every piece (textContent would glue "United States" + "seller").
      const parts = []; const tw = (el.ownerDocument || document).createTreeWalker(el, 4); let tn;
      while ((tn = tw.nextNode())) { const v = tn.nodeValue.trim(); if (v) parts.push(v); }
      const all = parts.join('  ');
      let ship = null;
      const sm = all.match(/\+\s*\$\s*([\d,]+(?:\.\d{1,2})?)\s*(?:shipping|delivery|postage)/i);
      if (sm) ship = toNum(sm[1]);
      // Shipping quoted to an address outside the US (e.g. "+$30.63 delivery" to Bangladesh) is not a US price.
      const intlShip = /international|customs|import charges|to bangladesh|shipping to (?!united states)/i.test(all);
      if (ship !== null && (intlShip || ship > Math.max(15, price * 0.6))) ship = null;
      if (!sm && /free\s+(?:shipping|delivery|postage)|free\s+\d-\d\s+day/i.test(all)) ship = 0;
      const soldAt = ebayDate(all);
      const sc = all.match(/([\d,.]+[kK]?)\+?\s+sold\b(?!\s+[A-Z][a-z]{2}\s)/);
      const sel = all.match(/(?:^|\s)([A-Za-z0-9._*\-]{2,64})\s+(\d{2,3}(?:\.\d)?)%\s+positive\s*\(([\d.,]+[kKmM]?)\)/);
      const cond = txt(el.querySelector('.s-card__subtitle, .s-item__subtitle .SECONDARY_INFO, .SECONDARY_INFO')) || ((all.match(/\b(Brand New|New \(Other\)|Open Box|Pre-Owned|Used|Refurbished|Certified - Refurbished|For parts or not working)\b/i) || [])[1] || '');
      const img = el.querySelector('img');
      const image = img ? (img.getAttribute('src') && !/ir\.ebaystatic|\.gif|^data:/.test(img.getAttribute('src')) ? img.getAttribute('src') : (img.getAttribute('data-src') || img.getAttribute('data-defer-load') || '')) : '';
      const loc = (all.match(/Located in\s+([A-Za-z ,.]+?)(?:\s{2}|$)/) || [])[1] || '';
      if (usOnly && ((loc && !/united states|\bUSA?\b/i.test(loc)) || /\bfrom (?:China|Hong Kong|Japan|United Kingdom|Canada|Australia|Germany|South Korea|Korea|Taiwan|India|Bangladesh|Pakistan|Vietnam|Thailand|Malaysia|Philippines|Indonesia|Mexico)\b/.test(all))) continue;   // outside the US
      seen.add(id);
      out.push({
        id, name, price, priceRange: /\bto\b/i.test(pText), ship, total: ship === null ? price : Math.round((price + ship) * 100) / 100,
        url: (origin || 'https://www.ebay.com') + '/itm/' + id, image,
        condition: cond, isNew: /brand new|\bnew\b/i.test(cond) && !/pre-owned|used|refurb|open box/i.test(cond),
        soldAt, sold: soldAt ? true : false, soldCount: sc ? ebayCount(sc[1]) : 0,
        seller: sel ? sel[1] : '', sellerPct: sel ? parseFloat(sel[2]) : null, sellerFb: sel ? ebayCount(sel[3]) : null,
        bestOffer: /or best offer/i.test(all), auction: /\b\d+\s+bids?\b/i.test(all) && !/buy it now/i.test(all),
        located: (all.match(/Located in ([A-Za-z ,.]+?)(?:\s{2}|$)/) || [])[1] || '',
        fewerWords: fewer, sponsored: /sponsored/i.test(txt(el.querySelector('[aria-labelledby], .s-item__sep, .s-card__sep')))
      });
    }
    return out;
  }
  function ebayTotal(doc) {
    const h = txt(doc.querySelector('.srp-controls__count-heading, h1.srp-controls__count-heading, .result-count__count-heading'));
    const m = h.replace(/,/g, '').match(/(\d+)\+?\s+results?/i);
    return m ? parseInt(m[1], 10) : (/\b0 results\b|no exact matches/i.test(h) ? 0 : null);
  }

  function run(doc, href, kind, status, wantedId) {
    const origin = (href.match(/^https?:\/\/[^/]+/) || [''])[0];
    const res = { ok: true, kind, url: href, title: doc.title || '', blocked: false, hasData: false, items: [], product: null, totalPages: null, error: null };
    // eBay's "Error Page / Something went wrong on our end" (HTTP 403) = eBay is limiting searches from this browser.
    if (/^ebay/.test(kind) && (/error page \| ebay/i.test(doc.title || '') || (status === 403 && /something went wrong on our end/i.test(doc.body ? doc.body.textContent : '')))) {
      res.ok = false; res.limited = true; res.error = 'eBay is limiting searches from this browser'; return res;
    }
    if (isBlocked(doc, href, status)) { res.ok = false; res.blocked = true; return res; }
    if (/^ebay/.test(kind)) {
      if (/signin\.ebay\.|\/signin\//i.test(href)) { res.ok = false; res.signin = true; res.error = 'eBay asks you to sign in to see sold listings'; return res; }
      res.hasData = !!doc.querySelector('#gh, .srp-results, .srp-controls, #mainContent, header');
      try {
        res.items = ebaySearch(doc, origin);
        res.totalItems = ebayTotal(doc);
        const nextBtn = doc.querySelector('a.pagination__next, a[type="next"], .pagination__next');
        res.hasNext = !!(nextBtn && nextBtn.getAttribute('href') && nextBtn.getAttribute('aria-disabled') !== 'true');
        if (!res.items.length && !res.hasData) { res.ok = false; res.error = 'eBay page had no results'; }
      } catch (e) { res.ok = false; res.error = 'Parse error: ' + e.message; }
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
        // Store "Shop all" pages: take only the store's own product grid (40 per page), not carousels or variants.
        let raw = kind === 'walmart-store' ? stackItems(nd) : [];
        if (!raw.length) raw = collectProducts(nd, 120);
        res.items = raw.map((o) => compact(o, origin)).filter((x) => x.name && x.price);
        const pg = JSON.stringify(nd).match(/"(?:maxPage|totalPages|pageCount)"\s*:\s*(\d+)/);
        res.totalPages = pg ? parseInt(pg[1], 10) : null;
        if (kind === 'walmart-store') {
          const sj = JSON.stringify(nd);
          const tc = sj.match(/"(?:totalItemCount|totalItems|itemCount|totalResults|aggregatedCount)"\s*:\s*(\d{1,6})/);
          res.totalItems = tc ? parseInt(tc[1], 10) : null;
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
    return { blocked: isBlocked(document, location.href, 200), hasData: !!(document.getElementById('__NEXT_DATA__') || document.querySelector('#nav-logo, #navbar, #gh, .srp-results')), url: location.href };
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
        const opts = { credentials: 'include', headers: { accept: 'text/html,application/xhtml+xml' }, signal: ctl.signal };
        if (/^ebay/.test(kind)) {
          // eBay sends signed-out visitors of sold listings to signin.ebay.com (another site) — the page
          // can't read that redirect, so look first and report "sign in" instead of a network error.
          const m = await fetch(url, { ...opts, redirect: 'manual' });
          if (m.type === 'opaqueredirect') {
            try { r = await fetch(url, opts); } catch (e) { return { ok: false, kind, url, signin: true, blocked: false, error: 'eBay asks you to sign in to see sold listings', items: [] }; }
          } else r = m;
        } else r = await fetch(url, opts);
        html = await r.text();
      } finally { clearTimeout(timer); }
      const doc = new DOMParser().parseFromString(html, 'text/html');
      return run(doc, r.url || url, kind, r.status, wantedId);
    } catch (e) {
      return { ok: false, kind, url, blocked: false, error: e && e.name === 'AbortError' ? 'Page took too long to answer (25 s)' : 'Network error: ' + e.message, items: [] };
    }
  };

  // Exposed for unit tests.
  globalThis.__swfTest = { run, salesSignal, parseWeightLb, collectProducts, amazonSearch, amazonItem, ebaySearch, ebayDate };
})();
