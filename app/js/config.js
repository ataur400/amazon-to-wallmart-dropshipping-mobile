/* Sam's Club → Walmart Finder — defaults, categories, referral rules */
(function (g) {
  'use strict';

  const VERSION = '7.12.0';
  const SETTINGS_VERSION = 15;

  // Source categories: each one is a set of Sam's Club search keywords plus the
  // Walmart referral group used when Walmart's own category can't be read.
  const CATEGORIES = [
    { id: 'snacks', icon: 'candy', color: 'pink', label: 'Snacks & Candy', referral: 'grocery',
      keywords: ['snacks', 'chips variety pack', 'candy', 'cookies', 'crackers', 'granola bars', 'protein bars', 'jerky', 'nuts', 'dried fruit', 'gum', 'mints', 'popcorn', 'fruit snacks'] },
    { id: 'beverages', icon: 'coffee', color: 'orange', label: 'Coffee, Tea & Drink Mixes', referral: 'grocery',
      keywords: ['coffee', 'k-cup pods', 'tea', 'drink mix', 'electrolyte powder', 'creamer', 'hot cocoa', 'water enhancer', 'energy drink mix'] },
    { id: 'pantry', icon: 'leaf', color: 'green', label: 'Pantry, Spices & Baking', referral: 'grocery',
      keywords: ['spices', 'seasoning', 'sweetener packets', 'sugar substitute', 'baking', 'sauce', 'condiments', 'honey', 'syrup', 'oatmeal', 'cereal', 'rice', 'pasta', 'peanut butter', 'olive oil', 'broth'] },
    { id: 'household', icon: 'soap', color: 'cyan', label: 'Household & Cleaning', referral: 'default',
      keywords: ['cleaning wipes', 'dish soap', 'dishwasher pods', 'laundry pods', 'dryer sheets', 'trash bags', 'storage bags', 'aluminum foil', 'plastic wrap', 'sponges', 'air freshener', 'cleaner spray', 'stain remover'] },
    { id: 'kitchen', icon: 'utensils', color: 'teal', label: 'Kitchen & Disposables', referral: 'default',
      keywords: ['paper plates', 'plastic cups', 'utensils', 'straws', 'napkins', 'food containers', 'kitchen gadgets', 'parchment paper'] },
    { id: 'health', icon: 'pill', color: 'red', label: 'Health & Vitamins', referral: 'beauty_health',
      keywords: ['vitamins', 'supplements', 'fish oil', 'probiotic', 'first aid', 'bandages', 'protein powder', 'melatonin', 'multivitamin gummies'] },
    { id: 'personal', icon: 'sparkles', color: 'purple', label: 'Personal Care & Beauty', referral: 'beauty_health',
      keywords: ['toothpaste', 'toothbrush', 'dental floss', 'mouthwash', 'deodorant', 'body wash', 'shampoo', 'conditioner', 'lotion', 'lip balm', 'razors', 'cotton swabs', 'hand soap', 'sunscreen'] },
    { id: 'baby', icon: 'baby', color: 'gold', label: 'Baby', referral: 'baby',
      keywords: ['baby wipes', 'baby food pouches', 'baby snacks', 'diaper cream', 'baby shampoo'] },
    { id: 'pet', icon: 'pet', color: 'indigo', label: 'Pet Supplies', referral: 'default',
      keywords: ['dog treats', 'cat treats', 'dental chews', 'pet wipes', 'poop bags', 'cat litter deodorizer'] },
    { id: 'office', icon: 'pen', color: 'blue', label: 'Office & School', referral: 'default',
      keywords: ['pens', 'markers', 'pencils', 'sticky notes', 'tape', 'batteries', 'envelopes', 'glue sticks', 'highlighters'] },
    { id: 'seasonal', icon: 'party', color: 'lime', label: 'Party & Seasonal', referral: 'default',
      keywords: ['party supplies', 'gift wrap', 'candles', 'gift bags', 'birthday candles'] }
  ];

  // Walmart referral-fee rules (whole price is re-rated at the threshold).
  // Editable from the Fees tab. Source: Walmart Marketplace referral fee schedule.
  const REFERRAL_RULES = {
    grocery:       { label: 'Grocery',                lowPct: 8,  threshold: 15,  highPct: 15 },
    beauty_health: { label: 'Beauty / Health / Personal care', lowPct: 8, threshold: 10, highPct: 15 },
    baby:          { label: 'Baby',                   lowPct: 8,  threshold: 10,  highPct: 15 },
    electronics:   { label: 'Consumer electronics',   lowPct: 8,  threshold: 0,   highPct: 8 },
    apparel:       { label: 'Apparel',                lowPct: 5,  threshold: 15,  highPct: 15 },
    default:       { label: 'Home, household & everything else', lowPct: 15, threshold: 0, highPct: 15 }
  };

  // Map words found in Walmart's category path to a referral group.
  const CATEGORY_PATH_MAP = [
    [/grocery|food|beverage|snack|coffee|pantry|candy|breakfast|baking|condiment|spice/i, 'grocery'],
    [/beauty|personal care|health|vitamin|supplement|medicine|oral care|hair care|skin care|wellness|pharmacy/i, 'beauty_health'],
    [/\bbaby\b|infant|toddler/i, 'baby'],
    [/clothing|apparel|shoes|jewelry/i, 'apparel'],
    [/tv|computers|cell phones|cameras|video games|consumer electronics/i, 'electronics']
  ];

  const DEFAULT_EXCLUDE = 'frozen, refrigerated, fresh, perishable, ice cream, alcohol, wine, beer, tobacco, gift card, membership, live plant, propane, aerosol, lithium, firearm, ammunition';

  // Brands widely reported by resellers for strict authorized-seller programs or frequent IP complaints.
  // Starter list — edit it freely in Listing safety.
  const WATCH_BRANDS = ['Apple', 'Nike', 'Adidas', 'Under Armour', 'Lego', 'Disney', 'Marvel', 'Star Wars', 'Pokemon', 'Nintendo',
    'Yeti', 'Hydro Flask', 'Stanley', 'Owala', 'Crocs', 'Olaplex', 'Dyson', 'Bose', 'Beats', 'JBL', 'Vitamix', 'KitchenAid', 'Ninja',
    'Shark', 'Anker', 'OtterBox', 'Keurig', 'Nespresso', 'Fitbit', 'Garmin', 'Theragun', 'Burt\'s Bees', 'CeraVe', 'La Roche-Posay',
    'Neutrogena', 'Oral-B', 'Philips Sonicare', 'Waterpik', 'Rubbermaid', 'Melissa & Doug', 'Squishmallows', 'Funko', 'Hasbro', 'Mattel'].join('\n');

  const DEFAULT_SETTINGS = {
    _v: SETTINGS_VERSION,
    preset: '',
    search: {
      categories: ['snacks', 'beverages', 'pantry', 'household', 'personal'],
      customKeywords: '',
      pagesPerKeyword: 2,
      resultsTarget: 25,
      speed: 'fast',            // careful | normal | fast | turbo
      browseMode: 'fetch',      // fetch (fast, reads pages in the background) | navigate (opens every page)
      parallel: 3,              // Walmart checks running at the same time
      mode: 'same',             // same (identical pack) | split (Sam's multi-pack → Walmart singles) | both
      poolSearch: true,         // match against the keyword's Walmart results first (saves requests)
      skipPrivateLabel: true,   // skip Member's Mark (Sam's own brand — rarely on Walmart)
      skipSeenDays: 7,
      autoResume: true,         // resume by itself when a human check is completed
      coolDownMin: 10,          // if nobody completes it: wait this long, then retry more slowly
      coolDownTries: 3,         // how many cool-down retries before stopping and saving results
      notify: true,
      walmartCandidates: 8,
      poolPages: 2,             // Walmart result pages loaded per keyword for the fast keyword pool
      onCheck: 'auto',          // auto = hands-free (close the check, short break, continue) | ask = show it to me
      closeSec: 5,              // hands-free: close the check page after N seconds
      breakSec: 10,             // hands-free: open a fresh tab N seconds later
      quickRetries: 3,          // quick close/reopen tries in a row
      afterRetries: 'ask',      // then: ask = show me the check once | wait = keep waiting by itself (longer each time)
      hiddenScan: true,         // Chrome: helper tabs in a minimized window (pops up only for human checks)
      dualChannel: false,       // Desktop: two separate Walmart browser profiles in parallel
      cacheHours: 12,           // reuse Walmart pages read in the last N hours (also across scans) — much faster repeat scans
      depth: 'smart',          // smart (search promising products) | normal (every product) | quick (keyword pool only)
    },
    filters: {
      samsMin: 5, samsMax: 10,
      walmartMin: 12, walmartMax: 30,
      minReviews: 100, minRating: 0,
      minMonthlySales: 500, unknownSales: 'flag',   // flag | drop
      minSellers: 1, maxSellers: 15,
      soldByOthers: true,       // keep listings sold by other (third-party) sellers
      soldByWalmart: false,     // keep listings Walmart.com sells itself (off = never compete with Walmart)
      maxWeightLb: 3,
      strictness: 'smart',      // strict | smart | loose
      matchMin: 75,             // overall match confidence needed (%)
      minAgree: 2,              // how many of brand / size / count / image must agree
      imageMatchPct: 90,        // image similarity that counts as "same picture"
      requireImageMatch: false,
      minProfit: 5, minROI: 30,
      minPack: 2, maxPack: 48, samsPackMax: 80,   // bulk-split mode
      shipOnlyOnSams: true,
      excludeWords: DEFAULT_EXCLUDE
    },
    ai: {
      enabled: false,
      provider: 'gemini',       // anthropic | openai | gemini | xai | groq | openrouter | ollama | custom
      backup: '',               // optional second provider used when the first fails or hits its free limit
      providers: {              // per-provider key / model / base URL — keys stay in this browser only
        anthropic: { key: '', model: 'claude-haiku-5-5' },
        openai: { key: '', model: 'gpt-6-luna' },
        gemini: { key: '', model: 'gemini-3.5-flash-lite' },
        xai: { key: '', model: 'grok-4.7' },
        groq: { key: '', model: 'qwen/qwen3.6-27b' },
        openrouter: { key: '', model: 'openrouter/free' },
        ollama: { key: '', model: 'llava', base: 'http://localhost:11434/v1' },
        custom: { key: '', model: '', base: '' }
      },
      mode: 'smart',            // smart (unsure matches + final check) | final (final check only) | all (every match)
      rewriteSearch: true,
      useImages: true,
      maxCalls: 300
    },
    schedule: { enabled: false, time: '02:00', lastRun: '' },
    // Store scan (reverse sourcing): Walmart seller stores → the same product on Sam's Club / Amazon
    store: { sources: { sams: true, amazon: true, target: true, costco: true }, minProfit: 5, minRoi: 0, excludeSoldByAmazon: true, skipWalmartSold: true,
      walmartMin: 8, walmartMax: 60, pagesPerStore: 3, maxItemsPerStore: 120, minReviews: 100, maxReviews: 0 },
    compliance: {
      maxRisk: 'medium',        // low | medium | high — products above this listing risk are dropped
      missingApproval: 'flag',  // flag (medium risk) | drop (high risk) when a category needs Walmart pre-approval you don't have
      approvals: { ingestible: false, supplements: false, topical: false, beauty: false, otc: false, medical: false, fragrance: false, pet: false },
      brandSellerRisk: true,    // treat listings held by the brand itself as high risk
      brandGuard: 'normal',     // off | normal | strict — protection against brand-owner complaints
      watchBrands: WATCH_BRANDS, // brands known for strict reseller enforcement (editable)
      hideAvoided: true,        // hide results of avoided brands right away
      avoidBrands: ''           // brands that complained or that you never want to sell (one per line or comma separated)
    },
    costs: {
      method: 'sheet',          // sheet (NBK Trade order sheet) | full (category referral + all reserves)
      sheetFeePct: 8,           // "Wlm fee" = Sale price × 8%
      sheetPrep: 0.50,          // "Prep" column
      samsTaxPct: 0,            // 0 if you use a Sam's Club tax-exempt (resale) account
      samsShipPerUnit: 0,       // Plus members: free shipping on most items
      membershipPerUnit: 0,
      samsOtherPerUnit: 0,
      referralMode: 'auto',     // auto | manual
      manualReferralPct: 15,
      referralRules: JSON.parse(JSON.stringify(REFERRAL_RULES)),
      wfs: { lb1: 3.45, lb2: 4.95, lb3: 5.45, lb4: 5.75, perLbOver4: 0.40, lb21: 15.55, lb31: 14.55, perLbHeavy: 0.40 },
      packagingLb: 0.10,
      fallbackWeightLb: 2,
      lowPriceSurcharge: false, lowPriceSurchargeAmt: 1.00, lowPriceThreshold: 10,
      inboundPerLb: 0.40, inboundMin: 0.25,
      prepPerUnit: 0.30,
      storagePerUnit: 0.10,
      returnPct: 2,
      otherPerUnit: 0
    },
    advanced: {
      samsSearchUrl: 'https://www.samsclub.com/search?q={q}&page={page}',
      walmartSearchUrl: 'https://www.walmart.com/search?q={q}',
      walmartItemUrl: 'https://www.walmart.com/ip/{id}',
      notifyOnFinish: true
    }
  };

  // Request pacing per site (ms between requests, before jitter).
  const SPEEDS = {
    careful: { min: 3000, max: 5000, label: 'Careful' },
    normal:  { min: 1400, max: 2400, label: 'Normal' },
    fast:    { min: 700,  max: 1300, label: 'Fast' },
    turbo:   { min: 350,  max: 700,  label: 'Turbo' }
  };

  const WALMART_SELLER_ID = 'F55CDC31AB754BB68FE0B39041159D63';

  function deepMerge(base, over) {
    if (Array.isArray(base)) return Array.isArray(over) ? over.slice() : base.slice();
    if (base && typeof base === 'object') {
      const out = {};
      for (const k of Object.keys(base)) out[k] = deepMerge(base[k], over ? over[k] : undefined);
      if (over && typeof over === 'object') for (const k of Object.keys(over)) if (!(k in out)) out[k] = over[k];
      return out;
    }
    return over === undefined || over === null || over === '' && typeof base === 'number' ? base : over;
  }

  // Upgrade settings saved by an older version to the new criteria.
  function migrate(saved) {
    if (!saved) return saved;
    const v = saved._v || 1;
    if (v < 2 && saved.filters) {
      Object.assign(saved.filters, { samsMin: 5, samsMax: 10, walmartMin: 12, walmartMax: 30, strictness: 'smart', matchMin: 75, minAgree: 2, imageMatchPct: 90 });
      if (saved.search) saved.search.walmartCandidates = Math.max(8, saved.search.walmartCandidates || 0);
    }
    if (v < 3) {
      saved.costs = saved.costs || {};
      Object.assign(saved.costs, { method: 'sheet', sheetFeePct: 8, sheetPrep: 0.5 });
      saved.search = saved.search || {};
      Object.assign(saved.search, { browseMode: 'fetch', speed: 'fast', parallel: 2 });
    }
    if (v < 4) {
      saved.search = saved.search || {};
      Object.assign(saved.search, { parallel: Math.max(3, Number(saved.search.parallel) || 0), poolSearch: true, skipPrivateLabel: true, browseMode: 'fetch' });
      if (saved.search.speed === 'careful' || saved.search.speed === 'normal') saved.search.speed = 'fast';
    }
    if (v < 5) {
      saved.compliance = saved.compliance || {};
      if (!saved.compliance.maxRisk) saved.compliance.maxRisk = 'medium';
    }
    if (v < 7 && saved.ai) {
      // v6 had a single Claude key
      const old = saved.ai;
      saved.ai.providers = saved.ai.providers || {};
      if (old.apiKey) { saved.ai.providers.anthropic = { key: old.apiKey, model: old.model || 'claude-haiku-5-5' }; saved.ai.provider = 'anthropic'; }
      delete saved.ai.apiKey; delete saved.ai.model;
    }
    if (v < 8) {
      if (saved.filters) {
        saved.filters.soldByOthers = true;
        saved.filters.soldByWalmart = saved.filters.excludeWalmartSeller === false;
        delete saved.filters.excludeWalmartSeller;
      }
      saved.compliance = saved.compliance || {};
      if (!saved.compliance.brandGuard) saved.compliance.brandGuard = 'normal';
      if (saved.compliance.watchBrands === undefined) saved.compliance.watchBrands = WATCH_BRANDS;
      saved.search = saved.search || {};
      if (!saved.search.cacheHours) saved.search.cacheHours = 12;
    }
    if (v < 9) {
      saved.search = saved.search || {};
      if (saved.search.hiddenScan === undefined) saved.search.hiddenScan = true;
      if (saved.search.dualChannel === undefined) saved.search.dualChannel = false;
      if (!saved.schedule) saved.schedule = { enabled: false, time: '02:00', lastRun: '' };
    }
    if (v < 10) {
      saved.search = saved.search || {};
      saved.search.onCheck = 'auto';
      if (!saved.search.breakMin) saved.search.breakMin = 5;
      if (!saved.search.maxBreaks) saved.search.maxBreaks = 6;
    }
    if (v < 11) {
      saved.search = saved.search || {};
      saved.search.breakSec = 10;
      saved.search.maxBreaks = 10;
      delete saved.search.breakMin;
    }
    if (v < 12) {
      saved.search = saved.search || {};
      if (!saved.search.depth || saved.search.depth === 'normal') saved.search.depth = 'smart';
      if (saved.search.speed === 'turbo') saved.search.speed = 'fast';
      saved.search.poolSearch = true;
    }
    if (v < 13) {
      saved.search = saved.search || {};
      Object.assign(saved.search, { onCheck: 'auto', closeSec: 5, breakSec: 10, quickRetries: 3, afterRetries: 'ask' });
      delete saved.search.maxBreaks;
    }
    if (v < 15 && saved.store && saved.store.sources) { delete saved.store.sources.homedepot; saved.store.sources.costco = true; }
    if (saved.filters && saved.filters.strictness === 'balanced') saved.filters.strictness = 'smart';
    saved._v = SETTINGS_VERSION;
    return saved;
  }

  g.SWF = g.SWF || {};
  Object.assign(g.SWF, { VERSION, SETTINGS_VERSION, migrate, CATEGORIES, REFERRAL_RULES, CATEGORY_PATH_MAP, DEFAULT_SETTINGS, SPEEDS, WALMART_SELLER_ID, WATCH_BRANDS, deepMerge });
})(typeof window !== 'undefined' ? window : globalThis);
