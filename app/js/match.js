/* Product matching — brand, size (lb / oz / fl oz / g / ml), piece count and picture.
   "Smart" mode accepts a match when enough of these agree and none clearly conflicts,
   so near-identical listings (~95% the same) are found instead of only perfect ones. */
(function (g) {
  'use strict';
  const SWF = g.SWF;

  const STOP = new Set(('the a an and or of for with in on to by from at as is new pack value bulk ' +
    'count ct pk pcs piece pieces oz fl floz lb lbs g kg ml l size each box bag bags variety assorted ' +
    'original classic premium family club members member mark net wt weight total').split(' '));

  const PACK_WORDS = 'ct|count|pk|pack|pcs|pc|pieces|piece|packets|packet|pouches|pouch|bags|bag|pods|pod|rolls|roll|bars|bar|cans|can|bottles|bottle|cups|cup|sticks|stick|tablets|tablet|caplets|capsules|capsule|softgels|softgel|gummies|wipes|sheets|sheet|servings|loads|tea bags|k-cups|k-cup|units|boxes|box|jars|jar|tubes|tube|refills|refill|trays|tray|cartons|carton|bags';
  const UNIT_TO_OZ = { oz: 1, ounce: 1, floz: 1, lb: 16, pound: 16, g: 0.035274, gram: 0.035274, kg: 35.274, kilogram: 35.274, ml: 0.033814, l: 33.814, liter: 33.814, litre: 33.814, gal: 128, gallon: 128, qt: 32, quart: 32, pt: 16, pint: 16 };

  const FLAVORS = ('sour cream,onion,bbq,barbecue,cheddar,jalapeno,ranch,salt vinegar,vinegar,honey,chocolate,vanilla,strawberry,raspberry,' +
    'lemon,lime,orange,cherry,grape,apple,peach,mango,peppermint,mint,cinnamon,caramel,coconut,hazelnut,maple,garlic,spicy,hot,mild,' +
    'teriyaki,buffalo,sriracha,chipotle,unsalted,lightly salted,decaf,dark roast,medium roast,light roast,blonde,blueberry,banana,watermelon,' +
    'pineapple,pumpkin,pepper,cajun,tropical,berry,fruit punch,citrus,green tea,unscented,lavender,sensitive,whitening,sugar free,zero sugar,' +
    'diet,low sodium,reduced fat,fat free,keto,spearmint,wintergreen,cookies and cream,birthday cake,pecan,pistachio,smoky,smoked,habanero,' +
    'chili lime,dill,pickle,parmesan,mozzarella,pepperoni,beef,chicken,turkey,pork,salmon,tuna,shrimp,steak').split(',');

  function norm(s) {
    return String(s || '').toLowerCase()
      .replace(/&amp;/g, '&').replace(/[®™©]/g, '')
      .replace(/(\d),(\d{3})/g, '$1$2')
      .replace(/fl\.?\s*oz\.?/g, 'floz')
      .replace(/[^a-z0-9.\s-]/g, ' ').replace(/\.(?!\d)/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function tokens(s) {
    return norm(s).split(/[\s-]+/).filter((t) => t && t.length > 1 && !STOP.has(t) && !/^\d+(\.\d+)?$/.test(t));
  }

  // Number of pieces: "24 ct", "Pack of 12", "12-Pack", "6 x 1.5 oz", "40 K-Cups", "2 pk."
  function packCount(title) {
    const t = norm(title);
    let m;
    const counts = [];
    const reA = new RegExp('(\\d+(?:\\.\\d+)?)\\s*-?\\s*(' + PACK_WORDS + ')\\b', 'g');
    while ((m = reA.exec(t))) counts.push(parseFloat(m[1]));
    // one describing word in between: "16 pitcher packets", "100 count tea bags"
    const reB = new RegExp('(\\d+)\\s+(?!oz|floz|lb|lbs|g|kg|ml|l|gal|qt|inch|in|ft|x)([a-z]{3,12})\\s+(' + PACK_WORDS + ')\\b', 'g');
    while ((m = reB.exec(t))) counts.push(parseFloat(m[1]));
    if ((m = t.match(/pack of (\d+)/))) counts.push(parseFloat(m[1]));
    if ((m = t.match(/(\d+)\s*x\s*\d/))) counts.push(parseFloat(m[1]));
    const valid = counts.filter((n) => n >= 2 && n <= 5000);
    return valid.length ? Math.max(...valid) : null;
  }

  // Net size in ounces (weight or volume). "6 x 1.5 oz" = 9 oz total.
  function sizeOz(title) {
    const t = norm(title);
    let m;
    const multi = t.match(/(\d+)\s*(?:x|×)\s*(\d+(?:\.\d+)?)\s*(floz|oz|ounces?|lbs?|g|grams?|ml|kg|l)\b/);
    if (multi) return parseFloat(multi[1]) * parseFloat(multi[2]) * unitOz(multi[3]);
    const re = /(\d+(?:\.\d+)?)\s*(floz|oz|ounces?|lbs?|pounds?|grams?|g|kg|kilograms?|ml|liters?|litres?|l|gal|gallons?|qt|quarts?|pints?|pt)\b/g;
    const found = [];
    while ((m = re.exec(t))) { const f = unitOz(m[2]); if (f) found.push(parseFloat(m[1]) * f); }
    return found.length ? Math.max(...found) : null;
  }
  function unitOz(u) {
    u = String(u).toLowerCase();
    if (UNIT_TO_OZ[u]) return UNIT_TO_OZ[u];
    if (/^lbs?$|^pounds?$/.test(u)) return 16;
    if (/^ounces?$/.test(u)) return 1;
    if (/^grams?$/.test(u)) return 0.035274;
    if (/^kilograms?$/.test(u)) return 35.274;
    if (/^lit(er|re)s?$/.test(u)) return 33.814;
    if (/^gallons?$/.test(u)) return 128;
    if (/^quarts?$/.test(u)) return 32;
    if (/^pints?$/.test(u)) return 16;
    return 0;
  }

  function brandOf(item) {
    if (item.brand) return norm(item.brand);
    return norm(item.name).split(' ').slice(0, 2).join(' ');
  }

  function dice(a, b) {
    if (!a.length || !b.length) return 0;
    const A = new Set(a), B = new Set(b);
    let inter = 0;
    for (const x of A) if (B.has(x)) inter++;
    return (2 * inter) / (A.size + B.size);
  }

  const close = (a, b, tol) => Math.abs(a - b) / Math.max(a, b) <= tol;

  const MODES = {
    strict: { sizeTol: 0.03, titleMin: 0.45, minAgree: 3, needBrand: true },
    smart:  { sizeTol: 0.06, titleMin: 0.30, minAgree: 2, needBrand: false },
    loose:  { sizeTol: 0.12, titleMin: 0.22, minAgree: 1, needBrand: false }
  };
  const modeOf = (F) => MODES[F && F.strictness] || MODES.smart;

  /** Text checks for one Walmart candidate. Hard conflicts mean "different product". */
  function compareText(sams, wm, F) {
    const cfg = modeOf(F);
    const checks = {};
    const tSim = dice(tokens(sams.name), tokens(wm.name));
    checks.title = Math.round(tSim * 100);

    // Brand
    const sb = brandOf(sams), wb = brandOf(wm);
    const sbFirst = sb.split(' ')[0], wbFirst = wb.split(' ')[0];
    if (sams.brand && wm.brand) checks.brand = sb === wb || sb.includes(wb) || wb.includes(sb) ? 'match' : 'diff';
    else if (sbFirst && sbFirst.length > 2 && norm(wm.name).includes(sbFirst)) checks.brand = 'match';
    else checks.brand = sbFirst === wbFirst ? 'match' : 'unknown';

    // Piece count
    const sc = packCount(sams.name), wc = packCount(wm.name);
    checks.samsCount = sc; checks.wmCount = wc;
    checks.count = sc && wc ? (sc === wc ? 'match' : 'diff') : (sc || wc ? 'partial' : 'na');

    // Size (lb / oz / ml…), also accepting "each" vs "total" (2 × 24 oz = 48 oz)
    const ss = sizeOz(sams.name), ws = sizeOz(wm.name);
    checks.samsSize = ss; checks.wmSize = ws;
    if (ss && ws) {
      if (close(ss, ws, cfg.sizeTol)) checks.size = 'match';
      // "each" vs "total" (2 × 24 oz vs 48 oz) is ambiguous: don't reject, but don't count it as agreement.
      else if ((sc && (close(ss, ws * sc, cfg.sizeTol) || close(ss * sc, ws, cfg.sizeTol))) || (wc && (close(ws, ss * wc, cfg.sizeTol) || close(ws * wc, ss, cfg.sizeTol)))) { checks.size = 'partial'; checks.sizeNote = 'each-vs-total'; }
      else checks.size = 'diff';
    } else checks.size = ss || ws ? 'partial' : 'na';

    // Flavor / variant guard: words in the Sam's title (beyond the brand) that Walmart's title lacks.
    const wNorm = ' ' + norm(wm.name).replace(/-/g, ' ') + ' ';
    const brandToks = new Set(tokens(sams.brand || sbFirst));
    const sToks = [...new Set(tokens(sams.name))].filter((t) => !brandToks.has(t));
    const missing = sToks.filter((t) => !wNorm.includes(' ' + t) && !wNorm.includes(t + ' ') && !wNorm.includes(t.replace(/s$/, '')));
    checks.missing = missing;
    const variantRisk = missing.length >= 2 && missing.length / Math.max(1, sToks.length) > 0.3;
    // Flavor / scent words on one side only ("Original" vs "Sour Cream & Onion", "Lemonade" vs "Raspberry Lemonade")
    const fl = (t) => { const n = ' ' + norm(t).replace(/-/g, ' ') + ' '; return FLAVORS.filter((f) => n.includes(' ' + f + ' ')); };
    const fs = fl(sams.name), fw = fl(wm.name);
    const flavorDiff = [...fs.filter((f) => !fw.includes(f)), ...fw.filter((f) => !fs.includes(f))];
    checks.flavorDiff = flavorDiff;

    let conflict = '';
    if (flavorDiff.length) conflict = `Different flavor/variant ("${flavorDiff.slice(0, 2).join('", "')}")`;
    else if (checks.count === 'diff') conflict = `Piece count differs (${sc} vs ${wc})`;
    else if (checks.size === 'diff') conflict = `Size differs (${fmtOz(ss)} vs ${fmtOz(ws)})`;
    else if (checks.brand === 'diff') conflict = 'Brand differs';
    else if (cfg.needBrand && checks.brand !== 'match') conflict = 'Brand not confirmed';
    else if (tSim < cfg.titleMin) conflict = `Titles too different (${checks.title}%)`;
    return { checks, tSim, conflict, variantRisk };
  }

  function fmtOz(oz) {
    if (!oz) return '?';
    return oz >= 16 ? `${(oz / 16).toFixed(2)} lb` : `${oz.toFixed(1)} oz`;
  }

  /** Combine text checks + image similarity into a final decision. */
  function finalize(text, image, F) {
    const cfg = modeOf(F);
    const c = { ...text.checks };
    const thr = Number(F && F.imageMatchPct) || 90;
    if (image && image.sim !== null && image.sim !== undefined) c.image = image.sim >= thr ? 'match' : image.sim >= thr - 15 ? 'possible' : 'diff';
    else c.image = 'na';
    c.imageSim = image ? image.sim : null;

    const agreeKeys = ['brand', 'size', 'count', 'image'].filter((k) => c[k] === 'match');
    const pts = (v, full) => (v === 'match' ? full : v === 'possible' ? full * 0.6 : v === 'partial' || v === 'unknown' || v === 'na' ? full * 0.45 : 0);
    let conf = text.tSim * 30 + pts(c.brand, 20) + pts(c.size, 20) + pts(c.count, 15) + pts(c.image, 15);
    if (c.image === 'match' && c.imageSim >= 97) conf += 6;          // same pack-shot photo
    if (agreeKeys.length >= 3) conf += 5;
    conf = Math.max(0, Math.min(100, Math.round(conf)));

    // Only attributes that can be read on BOTH sites can agree; unknown ones are not held against a match.
    const knownKeys = ['brand', 'size', 'count', 'image'].filter((k) => c[k] === 'match' || c[k] === 'diff' || c[k] === 'possible');
    const wanted = Math.max(cfg.minAgree, Number(F && F.minAgree) || 0);
    const need = Math.max(1, Math.min(wanted, knownKeys.length));
    const minConf = Number(F && F.matchMin) || 75;
    const strongTitle = text.tSim >= 0.6 && agreeKeys.length >= 1;   // near-identical titles + nothing conflicting
    let verdict = 'match', reason = '';
    if (text.conflict) { verdict = 'reject'; reason = text.conflict; }
    else if (text.variantRisk && !(c.imageSim >= 97)) { verdict = 'reject'; reason = `Different flavor/variant? Walmart title lacks "${text.checks.missing.slice(0, 3).join('", "')}"`; }
    else if (F && F.requireImageMatch && c.image === 'diff') { verdict = 'reject'; reason = `Pictures look different (${c.imageSim}%)`; }
    else if (strongTitle && conf >= minConf - 10) { /* accept */ }
    else if (agreeKeys.length < need) { verdict = 'reject'; reason = `Only ${agreeKeys.length} of ${knownKeys.length} readable details agree (need ${need})`; }
    else if (conf < minConf) { verdict = 'reject'; reason = `Match confidence ${conf}% < ${minConf}%`; }
    return { score: conf, verdict, reason, checks: c, agree: agreeKeys };
  }

  // Kept for quick text-only use (tests, calculator).
  function compare(sams, wm, F) { return finalize(compareText(sams, wm, F), null, F); }

  // Build a good Walmart search query from a Sam's Club title (keeps size and count).
  function searchQuery(name) {
    let q = String(name || '')
      .replace(/[®™©]/g, '')
      .replace(/[()]/g, ' ')
      .replace(/\s*[,|–—-]\s*(?:value|bulk|club|family)\s*(?:pack|size)?\b/gi, ' ')
      .replace(/\s+/g, ' ').trim();
    const words = q.split(' ');
    if (words.length > 12) q = words.slice(0, 12).join(' ');
    return q;
  }

  // Perceptual difference hash (64-bit) of an image URL.
  async function dHash(url) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    const res = await SWF.net.fetch(url, { credentials: 'omit', signal: ctl.signal, timeout: 8000 }).finally(() => clearTimeout(t));
    if (!res.ok) throw new Error('img ' + res.status);
    const bmp = await createImageBitmap(await res.blob());
    // Trim to the product: crop a centred square so white margins don't dominate.
    const side = Math.min(bmp.width, bmp.height);
    const sx = (bmp.width - side) / 2, sy = (bmp.height - side) / 2;
    const W = 9, H = 8;
    const cv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : Object.assign(document.createElement('canvas'), { width: W, height: H });
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    ctx.drawImage(bmp, sx, sy, side, side, 0, 0, W, H);
    const d = ctx.getImageData(0, 0, W, H).data;
    const gray = [];
    for (let i = 0; i < W * H; i++) gray.push(d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114);
    let bits = '';
    for (let y = 0; y < H; y++) for (let x = 0; x < W - 1; x++) bits += gray[y * W + x] > gray[y * W + x + 1] ? '1' : '0';
    return bits;
  }

  const hashCache = new Map();
  async function cachedHash(u) {
    if (!hashCache.has(u)) hashCache.set(u, dHash(u).catch(() => null));
    if (hashCache.size > 600) hashCache.delete(hashCache.keys().next().value);
    return hashCache.get(u);
  }

  async function imageSimilarity(urlA, urlB) {
    if (!urlA || !urlB) return { sim: null };
    const small = (u) => {
      u = String(u).split('?')[0];
      if (/walmartimages/.test(u)) return u + '?odnHeight=200&odnWidth=200&odnBg=FFFFFF';
      if (/scene7\.samsclub/.test(u)) return u + '?wid=200&hei=200';
      return u;
    };
    const [a, b] = await Promise.all([cachedHash(small(urlA)), cachedHash(small(urlB))]);
    if (!a || !b) return { sim: null };
    let dist = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) dist++;
    return { sim: Math.round((1 - dist / a.length) * 100) };
  }

  /**
   * Choose the best Walmart listing for a Sam's item.
   * Text checks on every candidate, picture check on the best few, then the final rule.
   */
  async function pickBest(sams, candidates, F) {
    const scored = candidates.map((c) => ({ c, t: compareText(sams, c, F) }));
    const viable = scored.filter((x) => !x.t.conflict).sort((a, b) => b.t.tSim - a.t.tSim).slice(0, 3);
    let best = null, bestFail = null;
    const imgs = await Promise.all(viable.map((x) => imageSimilarity(sams.image, x.c.image)));
    for (let vi = 0; vi < viable.length; vi++) {
      const x = viable[vi];
      const fin = finalize(x.t, imgs[vi], F);
      if (fin.verdict === 'match') { if (!best || fin.score > best.result.score) best = { item: x.c, result: fin }; }
      else if (!bestFail || fin.score > bestFail.fin.score) bestFail = { c: x.c, fin };
    }
    if (best) return best;
    if (bestFail) return { item: null, near: { item: bestFail.c, result: bestFail.fin }, reason: `No reliable match — "${bestFail.c.name.slice(0, 48)}": ${bestFail.fin.reason}` };
    const top = scored.sort((a, b) => b.t.tSim - a.t.tSim)[0];
    return { item: null, reason: top ? `No reliable match — "${top.c.name.slice(0, 48)}": ${top.t.conflict}` : 'No Walmart results' };
  }

  /** Re-check with the Walmart item page's own specifications (count / size fields). */
  function verifySpecs(sams, wm, F) {
    const cfg = modeOf(F);
    const out = { conflict: '', confirmed: [] };
    const sc = packCount(sams.name), ss = sizeOz(sams.name);
    if (wm.specCount && sc) {
      if (wm.specCount === sc) out.confirmed.push('count');
      else if (!(wm.specCount === 1 && !packCount(wm.name))) out.conflict = `Walmart spec says ${wm.specCount} pieces, Sam's ${sc}`;
    }
    if (!out.conflict && wm.specSize && ss) {
      const ws = sizeOz(wm.specSize);
      if (ws) {
        if (close(ss, ws, cfg.sizeTol) || (sc && close(ss, ws * sc, cfg.sizeTol))) out.confirmed.push('size');
        else out.conflict = `Walmart spec size ${fmtOz(ws)} vs Sam's ${fmtOz(ss)}`;
      }
    }
    return out;
  }

  // Sam's title for ONE unit of a multi-pack: "Kinder's Teriyaki 27.5 oz, 2 pk." -> "Kinder's Teriyaki 27.5 oz"
  function singleTitle(name) {
    const PW = '(?:' + PACK_WORDS + ')';
    return String(name || '')
      .replace(new RegExp('\\(?\\s*\\d+\\s*-?\\s*' + PW + '\\.?\\s*\\)?', 'gi'), ' ')
      .replace(/pack of \d+/gi, ' ')
      .replace(/\b\d+\s*[x×]\s*(?=\d)/gi, ' ')
      .replace(/\b(value|variety|club|bulk|multi)[- ]?pack\b/gi, ' ')
      .replace(/[,(]\s*[,)]/g, ' ').replace(/\(\s*\)/g, ' ')
      .replace(/\b\d+\s*[x×]\s*$/i, ' ').replace(/[()]/g, ' ')
      .replace(/\s*,\s*(?=,|$)/g, '').replace(/\s+/g, ' ').trim().replace(/[,\-.]+$/, '').trim();
  }

  // How many units one Walmart listing contains, given a Sam's pack of N.
  // 1 for a single, k for a smaller multipack that divides into N; null if it is the full pack or bigger.
  function unitsPerSale(wmName, N) {
    const k = packCount(wmName);
    if (!k || k === 1) return 1;
    if (k < N) return k;
    return null;
  }

  // "2 pack", "pack of 3", "set of 2", "bundle of 4", "3 x 18 oz" — how many retail units a listing bundles together.
  function packOf(title) {
    const t = norm(title);
    let m;
    const out = [];
    const re = /\b(\d{1,2})\s*-?\s*(?:pack|packs|pk|pks|ct pack|count pack)\b(?!\s*(?:of\s*\d|bags|packets|pods|sticks|cups|bars))/g;
    while ((m = re.exec(t))) out.push(parseInt(m[1], 10));
    if ((m = t.match(/\b(?:pack|set|bundle|case|lot) of (\d{1,2})\b/))) out.push(parseInt(m[1], 10));
    if ((m = t.match(/\b(\d{1,2})\s*x\s*\d/))) out.push(parseInt(m[1], 10));
    const v = out.filter((n) => n >= 2 && n <= 12);
    return v.length ? Math.max(...v) : 1;
  }
  // Bundle: the Walmart listing holds j of the Sam's item (j = 2–6). Returns j or null.
  function bundleUnits(wmName, samsName) {
    const w = packOf(wmName), s = packOf(samsName);
    if (w <= s || w % s) return null;
    const j = w / s;
    return j >= 2 && j <= 6 ? j : null;
  }

  SWF.Match = { singleTitle, unitsPerSale, packOf, bundleUnits, norm, tokens, packCount, sizeOz, compareText, finalize, compare, pickBest, verifySpecs, searchQuery, imageSimilarity, fmtOz, MODES };
})(typeof window !== 'undefined' ? window : globalThis);
