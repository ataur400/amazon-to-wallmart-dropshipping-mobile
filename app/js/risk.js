/* Listing safety check — Walmart Marketplace policy & brand-complaint risk.
   Based on Walmart Marketplace Learn policies (Prohibited Products, IP, Food, Pricing rules, WFS).
   It is a screening aid, not legal advice: always confirm in Seller Center before listing. */
(function (g) {
  'use strict';
  const SWF = g.SWF;

  // Walmart categories that need pre-approval or are limited to certain sellers.
  const GATES = {
    ingestible:  { label: 'Ingestible products (food, drinks, snacks)', re: /\b(food|grocery|snack|beverage|drink|coffee|k-?cup|tea\b|candy|chocolate|gum\b|mints?\b|cereal|oatmeal|pantry|spice|seasoning|sauce|condiment|syrup|honey|sugar|sweetener|creamer|cookie|cracker|chips?\b|jerky|nuts?\b|popcorn|pasta|rice\b|broth|soup|bar\b|bars\b|protein|electrolyte|drink mix|juice|water enhancer)\b/i },
    supplements: { label: 'Dietary supplements', re: /\b(supplement|vitamin|multivitamin|probiotic|melatonin|fish oil|omega|collagen|protein powder|gummies|elderberry|biotin|magnesium|zinc)\b/i },
    topical:     { label: 'Topical products (applied to skin/hair)', re: /\b(lotion|sunscreen|spf|moisturi[sz]er|cream\b|ointment|balm|deodorant|antiperspirant|shampoo|conditioner|body wash|hand soap|face wash|cleanser|serum|lip\b|chapstick|hair (gel|spray|oil)|petroleum jelly|hand sanitizer)\b/i },
    beauty:      { label: 'Beauty & personal care (brand owners / authorized distributors only)', re: /\b(beauty|cosmetic|makeup|mascara|lipstick|nail polish|skin ?care|hair ?care|personal care|razor|toothpaste|mouthwash|floss|toothbrush)\b/i },
    otc:         { label: 'Over-the-counter (OTC) drugs', re: /\b(pain reliever|ibuprofen|acetaminophen|aspirin|naproxen|allergy|antihistamine|antacid|heartburn|cough|cold (&|and) flu|decongestant|laxative|sleep aid|anti-?diarrheal|hydrocortisone|antibiotic ointment|nicotine)\b/i },
    medical:     { label: 'Medical devices', re: /\b(thermometer|blood pressure|glucose|test strips?|pulse oximeter|hearing aid|bandages?|gauze|first aid kit|heating pad|brace\b|compression)\b/i },
    fragrance:   { label: 'Fragrance', re: /\b(perfume|cologne|eau de (parfum|toilette)|body mist|fragrance mist)\b/i },
    pet:         { label: 'Pet foods, supplements & medicines', re: /\b(dog|cat|pet)\b.*\b(food|treats?|chews?|supplement|flea|tick|dewormer)\b|\b(flea|tick) (treatment|collar)\b/i }
  };
  const GATE_FROM_PATH = [
    [/food|grocery|beverage|snack|coffee|pantry|candy/i, 'ingestible'],
    [/vitamin|supplement/i, 'supplements'],
    [/beauty|personal care|skin care|hair care|oral care|bath & body/i, 'beauty'],
    [/medicine|pharmacy|pain relief|allergy|digestive health|cough|cold/i, 'otc'],
    [/medical supplies|first aid|home health care/i, 'medical'],
    [/fragrance|perfume|cologne/i, 'fragrance'],
    [/pet food|pet supplies.*(food|treats|health)|dog food|cat food/i, 'pet']
  ];
  const CAT_TO_GATE = { snacks: 'ingestible', beverages: 'ingestible', pantry: 'ingestible', health: 'supplements', personal: 'beauty', baby: null, pet: null };

  // Not allowed at all on Walmart Marketplace / WFS.
  const PROHIBITED = [
    [/\b(infant formula|baby formula|baby food|toddler formula)\b/i, 'Infant formula & baby food are prohibited on Walmart Marketplace'],
    [/\b(frozen|refrigerated|keep refrigerated|fresh (meat|fish|produce|fruit|vegetables)|ice cream|raw milk)\b/i, 'Refrigerated, frozen and fresh foods are prohibited'],
    [/\b(alcohol|wine|beer|liquor|spirits)\b/i, 'Alcoholic beverages are prohibited'],
    [/\b(tobacco|cigarette|cigar|vape|e-?cig|nicotine pouch)\b/i, 'Tobacco & vaping products are prohibited'],
    [/\b(cbd|thc|delta-?8|kratom)\b/i, 'CBD / THC / kratom products are prohibited'],
    [/\b(gift card|membership)\b/i, 'Gift cards and memberships cannot be resold'],
    [/\b(used|open box|refurbished|pre-?owned)\b/i, 'Only new-condition items are allowed (Resold program is invite-only)']
  ];
  // Needs hazmat review before WFS will take it.
  const HAZMAT = /\b(aerosol|spray can|lithium|batter(y|ies)|flammable|propane|butane|lighter|bleach|ammonia|nail polish|pesticide|insecticide|bug spray|charcoal lighter|fuel|paint)\b/i;

  // Walmart & Sam's Club own brands — trademarks owned by Walmart.
  const WALMART_OWN = /\b(member'?s mark|great value|equate|mainstays|parent'?s choice|marketside|spring valley|ol'? roy|special kitty|hyper tough|ozark trail|onn\.?|time and tru|george|bettergoods|freshness guaranteed|athletic works|pen \+ gear|way to celebrate|holiday time)\b/i;

  function detectGates(text, path, catId) {
    const found = new Set();
    for (const [re, g2] of GATE_FROM_PATH) if (path && re.test(path)) found.add(g2);
    if (catId && CAT_TO_GATE[catId]) found.add(CAT_TO_GATE[catId]);
    for (const k of Object.keys(GATES)) if (GATES[k].re.test(text)) found.add(k);
    // A supplement is also ingestible; beauty items are usually topical.
    if (found.has('supplements')) found.add('ingestible');
    return [...found];
  }

  // Does the seller name belong to the brand? ("Splenda" vs "Splenda Brand Store", "Kind Snacks" vs "KIND LLC")
  function brandOwnsListing(brand, sellerName) {
    const n = (x) => String(x || '').toLowerCase().replace(/[®™'’.]/g, '').replace(/&/g, ' and ').replace(/\b(inc|llc|co|corp|company|official|store|shop|brand|brands|usa|us)\b/g, ' ').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    const b = n(brand), sl = n(sellerName);
    if (!b || !sl || /^walmart( com)?$/.test(sl)) return false;
    const bf = b.split(' ')[0], sf = sl.split(' ')[0];
    if (bf.length > 2 && (` ${sl} `).includes(` ${bf} `)) return true;
    if (sf.length > 3 && (` ${b} `).includes(` ${sf} `)) return true;
    return b.replace(/ /g, '') === sl.replace(/ /g, '');
  }

  function brandOf(sams, wm) {
    const b = (sams.brand || wm.brand || '').trim();
    if (b) return b;
    const w = String(sams.name || wm.name || '').replace(/[®™]/g, '').split(/[\s,]+/).filter(Boolean);
    // Most brands are one word ("Splenda"); short first words usually belong to two-word brands ("St. Elmo", "Dr Pepper").
    const first = (w[0] || '').replace(/[^A-Za-z0-9'&.-]/g, '');
    return first.length <= 3 && w[1] ? `${first} ${w[1].replace(/[^A-Za-z0-9'&.-]/g, '')}` : first;
  }

  /**
   * assess({ sams, wm, split, categoryId, calc }, S) -> { level, score, items:[{sev, text}], gates, brand }
   * sev: 'block' | 'high' | 'medium' | 'low' | 'info'
   */
  function assess(ctx, S) {
    const C = S.compliance || {};
    const sams = ctx.sams, wm = ctx.wm || {};
    const text = `${sams.name} ${wm.name || ''}`;
    const path = wm.categoryPath || '';
    const items = [];
    const add = (sev, t) => items.push({ sev, text: t });

    // 1) Prohibited outright
    for (const [re, msg] of PROHIBITED) if (re.test(text) || re.test(path)) add('block', msg);

    // 2) Category approvals
    const gates = detectGates(text, path, ctx.categoryId);
    const AI_GATE = { food: 'ingestible', supplement: 'supplements', beauty: 'beauty', topical: 'topical', otc_drug: 'otc', medical: 'medical', fragrance: 'fragrance', pet: 'pet' };
    if (ctx.aiCategory && AI_GATE[ctx.aiCategory] && !gates.includes(AI_GATE[ctx.aiCategory])) gates.push(AI_GATE[ctx.aiCategory]);
    const approvals = C.approvals || {};
    for (const gk of gates) {
      const label = GATES[gk] ? GATES[gk].label : gk;
      if (approvals[gk]) add('info', `Approved category: ${label}`);
      else add(C.missingApproval === 'drop' ? 'high' : 'medium', `Needs Walmart pre-approval: ${label}`);
    }
    if (gates.includes('beauty') && !approvals.beauty) add('high', 'Walmart limits beauty & personal care to brand owners and authorized distributors — Sam\'s Club receipts are usually not accepted as proof');

    // 3) Brand / IP complaint risk
    const brand = brandOf(sams, wm);
    const bl = brand.toLowerCase();
    const lowText = text.toLowerCase();
    const guard = C.brandGuard || 'normal';                // off | normal | strict
    const list = (v) => String(v || '').split(/[\n,]+/).map((x) => x.trim().toLowerCase()).filter((x) => x.length > 1);
    const hitIn = (arr) => arr.find((a) => bl === a || bl.startsWith(a + ' ') || new RegExp('(^|[^a-z0-9])' + a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)').test(lowText));
    const hitAvoid = hitIn(list(C.avoidBrands));
    if (hitAvoid) add('block', `Brand on your avoid list: "${hitAvoid}"`);
    if (WALMART_OWN.test(text)) add('high', 'Walmart / Sam\'s Club private-label brand (trademark owned by Walmart) — high complaint & approval risk');
    if (guard !== 'off') {
      const hitWatch = hitIn(list(C.watchBrands));
      if (hitWatch) add('high', `"${hitWatch}" is on the brand watch list — known for strict authorized-seller programs and IP complaints against resellers`);
      if (C.brandSellerRisk !== false && brandOwnsListing(brand, wm.sellerName)) {
        add('high', `The brand itself ("${wm.sellerName}") holds this Walmart listing — brands that sell directly often file complaints against resellers`);
      }
      if (wm.brandShop) add(guard === 'strict' ? 'high' : 'medium', 'The brand has a Walmart brand shop (set up in Brand Portal) — it actively manages its listings and can file IP claims');
      const sc = wm.sellerCount;
      if (guard === 'strict') {
        if (sc !== null && sc !== undefined && sc < 3) add('high', `Only ${sc} seller${sc === 1 ? '' : 's'} on this listing — strict brand protection keeps listings where 3+ resellers already sell without trouble`);
      } else if (sc === 1 && !wm.walmartIsSeller) add('medium', 'Only one seller on this listing — you would be the only competitor, and new sellers on single-seller listings get noticed by brand owners');
      if (sc >= 3) add('low', `${sc} sellers already list it — resellers are common on this listing, lower complaint risk`);
    }

    // 4) Bulk split (multi-pack sold as singles)
    if (ctx.split) {
      if (gates.includes('ingestible') || gates.includes('supplements')) add('medium', 'Bulk split of food: only OK if every unit is a complete retail package with its own UPC, nutrition facts and net quantity — Walmart prohibits food not in original retail packaging or not labeled for individual sale');
      else add('medium', 'Bulk split: each unit must be new, sealed and carry its own UPC barcode and full label; items marked "not for individual sale" are not allowed');
    }

    // 5) Pricing rule (Walmart unpublishes prices far above other retailers)
    const unitCost = ctx.calc ? ctx.calc.buy : sams.price;
    const mult = unitCost > 0 ? (wm.price || 0) / unitCost : 0;
    if (mult >= 3) add('medium', `Walmart price is ${mult.toFixed(1)}× the Sam's cost — if other stores sell it much cheaper, Walmart may unpublish it ("Reasonable price not satisfied")`);

    // 6) WFS operational rules
    if (HAZMAT.test(text)) add('medium', 'Possible hazmat (aerosol / battery / flammable) — WFS needs a hazmat review before it accepts the item');
    if (gates.includes('ingestible') || gates.includes('supplements') || gates.includes('pet')) add('info', 'WFS: label every unit with an expiry date (MM-DD-YYYY); inventory within 60 days of expiry is refused and within 30 days is removed');

    const rank = { block: 4, high: 3, medium: 2, low: 1, info: 0 };
    const worst = items.reduce((m, it) => Math.max(m, rank[it.sev]), 0);
    const level = worst >= 4 ? 'blocked' : worst === 3 ? 'high' : worst === 2 ? 'medium' : 'low';
    const score = Math.max(0, 100 - items.reduce((s, it) => s + ({ block: 100, high: 35, medium: 15, low: 0, info: 0 }[it.sev]), 0));
    return { level, score, items, gates, brand };
  }

  const LEVELS = ['low', 'medium', 'high', 'blocked'];
  function allowed(level, maxRisk) { return LEVELS.indexOf(level) <= LEVELS.indexOf(maxRisk || 'high') && level !== 'blocked'; }

  SWF.Risk = { assess, allowed, brandOwnsListing, brandOf, GATES, LEVELS };
})(typeof window !== 'undefined' ? window : globalThis);
