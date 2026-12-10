/* Profit engine — one source of truth for the scanner AND the calculator */
(function (g) {
  'use strict';
  const SWF = g.SWF;
  const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
  const num = (v, d = 0) => { const n = parseFloat(v); return Number.isFinite(n) ? n : d; };

  function referralGroupFromPath(pathText, fallback) {
    if (pathText) for (const [re, key] of SWF.CATEGORY_PATH_MAP) if (re.test(pathText)) return key;
    return fallback || 'default';
  }

  function referralPct(price, group, costs) {
    if (costs.referralMode === 'manual') return num(costs.manualReferralPct, 15);
    const rules = costs.referralRules || SWF.REFERRAL_RULES;
    const r = rules[group] || rules.default;
    const thr = num(r.threshold);
    if (thr > 0 && price <= thr) return num(r.lowPct);
    return thr > 0 ? num(r.highPct) : num(r.lowPct);
  }

  // Walmart WFS: shipping weight = unit weight (+ packaging allowance) rounded UP to the next pound.
  function shippingWeight(unitLb, costs) {
    const w = num(unitLb) + num(costs.packagingLb);
    return Math.max(1, Math.ceil(w - 1e-9));
  }

  function wfsFee(shipLb, costs) {
    const f = costs.wfs;
    if (shipLb <= 1) return num(f.lb1);
    if (shipLb <= 2) return num(f.lb2);
    if (shipLb <= 3) return num(f.lb3);
    if (shipLb <= 20) return r2(num(f.lb4) + num(f.perLbOver4) * (shipLb - 4));
    if (shipLb <= 30) return r2(num(f.lb21) + num(f.perLbHeavy) * (shipLb - 21));
    if (shipLb <= 50) return r2(num(f.lb31) + num(f.perLbHeavy) * (shipLb - 31));
    return null; // over 50 lb — not supported for this model
  }

  /**
   * calc({ buy, sell, weightLb, weightSource, group }, costs)
   * Returns a full, itemised breakdown.
   */
  function calc(input, costs) {
    const buy = num(input.buy), sell = num(input.sell);
    const weightKnown = Number.isFinite(parseFloat(input.weightLb)) && parseFloat(input.weightLb) > 0;
    const unitLb = weightKnown ? num(input.weightLb) : num(costs.fallbackWeightLb, 2);
    const shipLb = shippingWeight(unitLb, costs);
    const group = input.group || 'default';

    // Sam's Club side (landed buy cost)
    const samsTax = buy * num(costs.samsTaxPct) / 100;
    const samsShip = num(costs.samsShipPerUnit);
    const membership = num(costs.membershipPerUnit);
    const samsOther = num(costs.samsOtherPerUnit);
    const landed = buy + samsTax + samsShip + membership + samsOther;

    // Walmart side
    // 'sheet' = the NBK Trade order sheet: Profit = Sale − Source − WFS − Prep − Sale × 8%
    const sheet = costs.method === 'sheet';
    const pctFor = (p) => (sheet ? num(costs.sheetFeePct, 8) : referralPct(p, group, costs));
    const refPct = pctFor(sell);
    const referral = sell * refPct / 100;
    const wfs = wfsFee(shipLb, costs);
    const surcharge = !sheet && costs.lowPriceSurcharge && sell < num(costs.lowPriceThreshold, 10) ? num(costs.lowPriceSurchargeAmt, 1) : 0;
    const inbound = sheet ? 0 : Math.max(num(costs.inboundMin), num(costs.inboundPerLb) * shipLb);
    const prep = sheet ? num(costs.sheetPrep, 0.5) : num(costs.prepPerUnit);
    const storage = sheet ? 0 : num(costs.storagePerUnit);
    const retPct = sheet ? 0 : num(costs.returnPct);
    const returns = sell * retPct / 100;
    const other = sheet ? 0 : num(costs.otherPerUnit);

    const walmartFees = referral + (wfs || 0) + surcharge + inbound + prep + storage + returns + other;
    const profit = sell - landed - walmartFees;
    const roi = landed > 0 ? profit / landed * 100 : 0;
    const margin = sell > 0 ? profit / sell * 100 : 0;

    // Fixed (price-independent) costs, used for break-even and target pricing.
    const fixed = landed + (wfs || 0) + inbound + prep + storage + other;
    const priceFor = (target) => {
      // Solve sell = fixed + target + sell*(ref%+ret%) + surcharge(sell), re-checking the referral tier.
      let p = (fixed + target) / Math.max(0.01, 1 - (refPct + retPct) / 100);
      for (let i = 0; i < 4; i++) {
        const pct = pctFor(p) + retPct;
        const sc = !sheet && costs.lowPriceSurcharge && p < num(costs.lowPriceThreshold, 10) ? num(costs.lowPriceSurchargeAmt, 1) : 0;
        p = (fixed + target + sc) / Math.max(0.01, 1 - pct / 100);
      }
      return r2(p);
    };
    const maxBuyFor = (target) => {
      const room = sell - (referral + (wfs || 0) + surcharge + inbound + prep + storage + returns + other) - samsShip - membership - samsOther - target;
      return r2(room / (1 + num(costs.samsTaxPct) / 100));
    };

    return {
      buy: r2(buy), sell: r2(sell), group, method: sheet ? 'sheet' : 'full',
      unitLb: r2(unitLb), shipLb, weightKnown, weightSource: weightKnown ? (input.weightSource || 'entered') : 'fallback',
      samsTax: r2(samsTax), samsShip: r2(samsShip), membership: r2(membership), samsOther: r2(samsOther), landed: r2(landed),
      refPct, referral: r2(referral), wfs: wfs === null ? null : r2(wfs), surcharge: r2(surcharge), inbound: r2(inbound),
      prep: r2(prep), storage: r2(storage), returns: r2(returns), other: r2(other),
      walmartFees: r2(walmartFees), totalCost: r2(landed + walmartFees),
      profit: r2(profit), roi: Math.round(roi * 100) / 100, margin: Math.round(margin * 10) / 10,
      breakEven: priceFor(0), priceFor, maxBuyFor,
      tooHeavy: wfs === null
    };
  }

  SWF.Fees = { calc, referralPct, referralGroupFromPath, shippingWeight, wfsFee, r2, num };
})(typeof window !== 'undefined' ? window : globalThis);
