/* eBay profit engine — one source of truth for the scanner AND the calculator.
   eBay final value fee is charged on the whole amount the buyer pays: item + shipping + sales tax.
   Created by Engr Ataur Rahman · WhatsApp +88 01741 282813 */
(function (g) {
  'use strict';
  const SWF = g.SWF;
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };

  // Shipping weight in ounces → eBay Labels (USPS Ground Advantage) estimate.
  function labelCost(shipLb, F) {
    const t = F.ship || {};
    const oz = shipLb * 16;
    if (oz <= 4) return { cost: num(t.oz4), tier: 'up to 4 oz' };
    if (oz <= 8) return { cost: num(t.oz8), tier: 'up to 8 oz' };
    if (oz <= 12) return { cost: num(t.oz12), tier: 'up to 12 oz' };
    if (oz < 16) return { cost: num(t.oz16), tier: 'up to 15.99 oz' };
    const lb = Math.ceil(shipLb - 1e-9);
    if (lb <= 1) return { cost: num(t.oz16), tier: '1 lb' };
    if (lb <= 2) return { cost: num(t.lb2), tier: '2 lb' };
    if (lb <= 3) return { cost: num(t.lb3), tier: '3 lb' };
    if (lb <= 4) return { cost: num(t.lb4), tier: '4 lb' };
    if (lb <= 5) return { cost: num(t.lb5), tier: '5 lb' };
    return { cost: r2(num(t.lb5) + num(t.perLbOver5) * (lb - 5)), tier: lb + ' lb' };
  }

  function fvfRate(F) { return (num(F.fvfPct, 13.6) / 100) * (F.topRated ? 0.9 : 1); }
  function perOrder(sell, F) { return sell > num(F.perOrderThreshold, 10) ? num(F.perOrderHigh, 0.4) : num(F.perOrderLow, 0.3); }

  /**
   * calc({ buy, sell, weightLb, weightSource }, F)
   * sell = what the buyer pays you (item price + any shipping you charge); you buy the label.
   */
  function calc(o, F) {
    const buy = num(o.buy), sell = num(o.sell);
    const tax = num(F.taxPct) / 100;
    const base = sell * (1 + tax);                       // fee base includes sales tax
    const fvf = r2(base * fvfRate(F));
    const order = perOrder(sell, F);
    const ads = r2(base * num(F.promotedPct) / 100);
    const weightKnown = num(o.weightLb) > 0;
    const unitLb = weightKnown ? num(o.weightLb) : num(F.fallbackWeightLb, 1);
    const shipLb = unitLb + num(F.packWeightLb);
    const label = labelCost(shipLb, F);
    const buyTax = r2(buy * num(F.buyTaxPct) / 100);
    const landed = r2(buy + buyTax + num(F.sourceShip) + num(F.otherPerUnit));
    const returns = r2(sell * num(F.returnPct) / 100);
    const ebayFees = r2(fvf + order + ads);
    const shipping = r2(label.cost + num(F.packaging));
    const profit = r2(sell - ebayFees - shipping - returns - landed);
    const roi = landed > 0 ? r2((profit / landed) * 100) : 0;
    const margin = sell > 0 ? r2((profit / sell) * 100) : 0;
    return {
      buy, sell, buyTax, landed, fvf, perOrder: order, ads, ebayFees, label: label.cost, labelTier: label.tier, packaging: num(F.packaging),
      shipping, returns, profit, roi, margin, unitLb: r2(unitLb), shipLb: r2(shipLb), weightKnown, weightSource: weightKnown ? (o.weightSource || 'product') : 'estimate',
      feePct: sell > 0 ? r2((ebayFees / sell) * 100) : 0
    };
  }

  // eBay price needed to keep `target` profit (solved, then checked against the per-order step at $10).
  function priceFor(target, o, F) {
    const tax = num(F.taxPct) / 100;
    const k = 1 - (fvfRate(F) + num(F.promotedPct) / 100) * (1 + tax) - num(F.returnPct) / 100;
    if (k <= 0) return null;
    const c0 = calc({ ...o, sell: 0 }, F);
    const fixed = c0.landed + c0.shipping;
    let p = (fixed + target + num(F.perOrderHigh, 0.4)) / k;
    if (p <= num(F.perOrderThreshold, 10)) p = (fixed + target + num(F.perOrderLow, 0.3)) / k;
    return Math.ceil(p * 100) / 100;
  }

  SWF.EbayFees = { calc, priceFor, labelCost, fvfRate, perOrder };
})(typeof window !== 'undefined' ? window : globalThis);
