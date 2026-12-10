/* AI assistant — optional second opinion on product matches.
   Providers: Claude (Anthropic), ChatGPT (OpenAI), Gemini (Google), Grok (xAI), and free options:
   Gemini free tier, Groq free tier, OpenRouter free models, or a local model (Ollama).
   Keys are stored only in this browser (chrome.storage.local) and never exported in backups. */
(function (g) {
  'use strict';
  const SWF = g.SWF;

  // kind: 'anthropic' | 'openai' (OpenAI-compatible chat/completions) | 'gemini'
  const PROVIDERS = {
    anthropic:  { label: 'Claude (Anthropic)', kind: 'anthropic', base: 'https://api.anthropic.com/v1', keyHint: 'sk-ant-…', keyUrl: 'console.anthropic.com', free: false,
      models: ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'], rpm: 50,
      prices: { 'claude-haiku-5-5': [0.10, 0.50], 'claude-sonnet-5-5': [2, 10], 'claude-opus-5-5': [4, 20] } },
    openai:     { label: 'ChatGPT (OpenAI)', kind: 'openai', base: 'https://api.openai.com/v1', keyHint: 'sk-…', keyUrl: 'platform.openai.com/api-keys', free: false,
      models: ['gpt-6-luna', 'gpt-6-sol', 'gpt-4o-mini'], rpm: 60, newTokenParam: true },
    gemini:     { label: 'Gemini (Google) — has a free tier', kind: 'gemini', base: 'https://generativelanguage.googleapis.com/v1beta', keyHint: 'AIza…', keyUrl: 'aistudio.google.com/apikey', free: true,
      models: ['gemini-3.5-flash-lite', 'gemini-3.8-flash'], rpm: 10 },
    xai:        { label: 'Grok (xAI)', kind: 'openai', base: 'https://api.x.ai/v1', keyHint: 'xai-…', keyUrl: 'console.x.ai', free: false,
      models: ['grok-4.7', 'grok-4.6'], rpm: 60 },
    groq:       { label: 'Groq — free tier, very fast', kind: 'openai', base: 'https://api.groq.com/openai/v1', keyHint: 'gsk_…', keyUrl: 'console.groq.com/keys', free: true,
      models: ['qwen/qwen3.6-27b', 'openai/gpt-oss-120b'], rpm: 25, textOnly: ['openai/gpt-oss-120b', 'openai/gpt-oss-20b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'] },
    openrouter: { label: 'OpenRouter — free models', kind: 'openai', base: 'https://openrouter.ai/api/v1', keyHint: 'sk-or-…', keyUrl: 'openrouter.ai/keys', free: true,
      models: ['openrouter/free'], rpm: 15 },
    ollama:     { label: 'Local model (Ollama) — free, runs on your PC', kind: 'openai', base: 'http://localhost:11434/v1', keyHint: 'no key needed', keyUrl: 'ollama.com', free: true, noKey: true,
      models: ['llava', 'qwen2.5vl', 'gemma3'], rpm: 60 },
    custom:     { label: 'Other OpenAI-compatible API', kind: 'openai', base: '', keyHint: 'API key', keyUrl: '', free: false, models: [], rpm: 30 }
  };

  const state = { calls: 0, inTok: 0, outTok: 0, errors: 0, cost: 0, disabled: {}, running: 0, queue: [], last: {}, anthropicVersion: '2023-06-01', lastProvider: '' };

  function slot() {
    return new Promise((resolve) => {
      const go = () => { state.running++; resolve(() => { state.running--; const n = state.queue.shift(); if (n) n(); }); };
      if (state.running < 2) go(); else state.queue.push(go);
    });
  }
  // Respect free-tier requests-per-minute limits.
  async function pace(pid, rpm) {
    const gap = 60000 / Math.max(1, rpm || 30);
    const wait = (state.last[pid] || 0) + gap - Date.now();
    state.last[pid] = Math.max(Date.now(), (state.last[pid] || 0) + gap);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  }

  async function imageB64(url) {
    if (!url) return null;
    try {
      const u = String(url).split('?')[0] + (/walmartimages/.test(url) ? '?odnHeight=320&odnWidth=320&odnBg=FFFFFF' : /scene7\.samsclub/.test(url) ? '?wid=320&hei=320' : '');
      const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 8000);
      const res = await SWF.net.fetch(u, { credentials: 'omit', signal: ctl.signal, timeout: 8000 }).finally(() => clearTimeout(t));
      if (!res.ok) return null;
      const bmp = await createImageBitmap(await res.blob());
      const scale = Math.min(1, 320 / Math.max(bmp.width, bmp.height));
      const cv = new OffscreenCanvas(Math.max(1, Math.round(bmp.width * scale)), Math.max(1, Math.round(bmp.height * scale)));
      const ctx = cv.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height); ctx.drawImage(bmp, 0, 0, cv.width, cv.height);
      const blob = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      return btoa(bin);
    } catch (e) { return null; }
  }

  function cfgOf(A, pid) {
    const P = PROVIDERS[pid] || PROVIDERS.custom;
    const c = (A.providers && A.providers[pid]) || {};
    return { pid, P, key: (c.key || '').trim(), model: (c.model || P.models[0] || '').trim(), base: ((c.base || P.base) || '').replace(/\/+$/, ''), rpm: Number(c.rpm) || P.rpm };
  }

  async function fetchJson(url, opts, ms) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), ms || 45000);
    try {
      const res = await SWF.net.fetch(url, { ...opts, signal: ctl.signal, timeout: ms || 45000 });
      const body = await res.json().catch(() => ({}));
      return { res, body };
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('No answer within 45 s');
      throw new Error('Cannot reach the API (' + e.message + ')');
    } finally { clearTimeout(t); }
  }

  // One request to one provider. parts: { system, text: [..], images: [b64..], maxTokens }
  async function request(c, parts) {
    const { P } = c;
    if (!c.key && !P.noKey) throw Object.assign(new Error(`No API key for ${P.label}`), { fatal: true });
    if (!c.base) throw Object.assign(new Error('No base URL set'), { fatal: true });
    const imgs = (P.textOnly || []).includes(c.model) ? [] : parts.images;
    let url, opts, read;
    if (P.kind === 'anthropic') {
      const content = [];
      parts.text.forEach((t, i) => { content.push({ type: 'text', text: t }); if (i === 0) imgs.forEach((d) => content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: d } })); });
      url = c.base + '/messages';
      opts = { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': c.key, 'anthropic-version': state.anthropicVersion, 'anthropic-dangerous-direct-browser-access': 'true' },
        body: JSON.stringify({ model: c.model, max_tokens: parts.maxTokens, system: parts.system, messages: [{ role: 'user', content }] }) };
      read = (b) => ({ text: (b.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n'), inT: b.usage ? b.usage.input_tokens : 0, outT: b.usage ? b.usage.output_tokens : 0 });
    } else if (P.kind === 'gemini') {
      const ps = [];
      parts.text.forEach((t, i) => { ps.push({ text: t }); if (i === 0) imgs.forEach((d) => ps.push({ inline_data: { mime_type: 'image/jpeg', data: d } })); });
      url = `${c.base}/models/${encodeURIComponent(c.model)}:generateContent`;
      opts = { method: 'POST', headers: { 'content-type': 'application/json', 'x-goog-api-key': c.key },
        body: JSON.stringify({ system_instruction: { parts: [{ text: parts.system }] }, contents: [{ role: 'user', parts: ps }], generationConfig: { maxOutputTokens: Math.max(1024, parts.maxTokens), responseMimeType: 'application/json' } }) };
      read = (b) => {
        const cand = (b.candidates || [])[0];
        const text = cand && cand.content && cand.content.parts ? cand.content.parts.filter((x) => x.text && !x.thought).map((x) => x.text).join('\n') : '';
        const u = b.usageMetadata || {};
        return { text, inT: u.promptTokenCount || 0, outT: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) };
      };
    } else {
      const content = [];
      parts.text.forEach((t, i) => { content.push({ type: 'text', text: t }); if (i === 0) imgs.forEach((d) => content.push({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + d } })); });
      const body = { model: c.model, messages: [{ role: 'system', content: parts.system }, { role: 'user', content: content.length === 1 ? content[0].text : content }] };
      if (P.newTokenParam) body.max_completion_tokens = Math.max(2000, parts.maxTokens); else body.max_tokens = Math.max(600, parts.maxTokens);
      url = c.base + '/chat/completions';
      const headers = { 'content-type': 'application/json' };
      if (c.key) headers.authorization = 'Bearer ' + c.key;
      if (c.pid === 'openrouter') { headers['X-Title'] = "Sam's Club to Walmart Product Finder"; }
      opts = { method: 'POST', headers, body: JSON.stringify(body) };
      read = (b) => {
        const m = b.choices && b.choices[0] && b.choices[0].message;
        let text = m ? (typeof m.content === 'string' ? m.content : Array.isArray(m.content) ? m.content.map((x) => x.text || '').join('\n') : '') : '';
        const u = b.usage || {};
        return { text, inT: u.prompt_tokens || 0, outT: u.completion_tokens || 0 };
      };
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      await pace(c.pid, c.rpm);
      const { res, body } = await fetchJson(url, opts);
      const msg = (body && body.error && (body.error.message || body.error)) || '';
      const m = String(msg);
      if (res.ok) {
        const r = read(body);
        state.calls++; state.inTok += r.inT; state.outTok += r.outT; state.lastProvider = c.pid;
        const pr = P.prices && P.prices[c.model];
        if (pr) state.cost += (r.inT * pr[0] + r.outT * pr[1]) / 1e6;
        if (!r.text) throw new Error('Empty answer from the model');
        return r.text;
      }
      state.errors++;
      if (P.kind === 'anthropic' && res.status === 400 && /anthropic-version/i.test(m) && state.anthropicVersion !== '2026-10-21') {
        state.anthropicVersion = '2026-10-21';
        opts.headers['anthropic-version'] = state.anthropicVersion; continue;
      }
      if (res.status === 401 || res.status === 403) throw Object.assign(new Error(`${P.label}: API key was rejected`), { fatal: true });
      if (/credit|billing|quota|insufficient|exceeded your current/i.test(m) && res.status !== 429) throw Object.assign(new Error(`${P.label}: no credit / quota left`), { fatal: true });
      if (res.status === 404 || (res.status === 400 && /model/i.test(m))) throw Object.assign(new Error(`${P.label}: model "${c.model}" not available — press "Load models"`), { fatal: true });
      if (res.status === 429) {
        if (/per day|daily|RPD|requests per day/i.test(m) || attempt === 2) throw Object.assign(new Error(`${P.label}: free daily limit reached`), { fatal: true });
        await new Promise((r) => setTimeout(r, 6000 * (attempt + 1))); continue;
      }
      if (res.status >= 500 || res.status === 529) { await new Promise((r) => setTimeout(r, 4000 * (attempt + 1))); continue; }
      throw new Error(`${P.label} error ${res.status}: ${m.slice(0, 160)}`);
    }
    throw new Error(`${P.label} is busy — try again later`);
  }

  // Primary provider, then the backup provider if the primary is off or fails.
  async function call(A, parts) {
    if (!A || !A.enabled) throw new Error('AI is off');
    const order = [A.provider, A.backup].filter((p, i, arr) => p && PROVIDERS[p] && arr.indexOf(p) === i);
    let lastErr = new Error('No AI provider set');
    const release = await slot();
    try {
      for (const pid of order) {
        if (state.disabled[pid]) { lastErr = new Error(state.disabled[pid]); continue; }
        const c = cfgOf(A, pid);
        try { return await request(c, parts); }
        catch (e) { lastErr = e; if (e.fatal) state.disabled[pid] = e.message; }
      }
      throw lastErr;
    } finally { release(); }
  }

  function parseJSON(text) {
    const s = String(text || '').replace(/```json|```/g, '');
    const m = s.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { return JSON.parse(m[0]); } catch (e) { return null; }
  }

  const SYSTEM = 'You compare retail product listings for an online arbitrage seller (buy at Sam\'s Club, resell on Walmart Marketplace). ' +
    'Decide strictly from the titles, prices and pictures given. Same product means: same brand, same product line, same flavor/scent/variant, and the same size and piece count ' +
    '(or, in bulk-split mode, ONE unit of the Sam\'s Club pack, or a smaller pack that divides into it). Be conservative: if a flavor, size or count clearly differs, it is not the same. ' +
    'Answer with one JSON object only, no other text.';

  async function verify(ctx, A) {
    const { sams, wm } = ctx;
    const [imgS, imgW] = A.useImages === false ? [null, null] : await Promise.all([imageB64(sams.image), imageB64(wm.image)]);
    const task = ctx.split
      ? `MODE: bulk split. The Sam's Club item is a pack of ${ctx.N}. Is the Walmart listing ONE unit of that pack (or a smaller pack of the same unit)?`
      : 'MODE: same pack. Is the Walmart listing exactly the same item and the same pack as the Sam\'s Club item?';
    const text1 = `${task}\n\nSAM'S CLUB: "${sams.name}" — $${Number(sams.price).toFixed(2)}${imgS ? ' (first picture)' : ' (no picture)'}\nWALMART: "${wm.name}" — $${Number(wm.price).toFixed(2)}${imgW ? (imgS ? ' (second picture)' : ' (picture)') : ' (no picture)'}`;
    const text2 = 'Reply as JSON: {"same": true|false, "confidence": 0-100, "units_per_listing": number|null, ' +
      '"individual_sale": "yes"|"no"|"unknown" (bulk split only: does each unit look like a complete retail package with its own label/barcode?), ' +
      '"category": "food"|"supplement"|"beauty"|"topical"|"otc_drug"|"medical"|"fragrance"|"pet"|"household"|"other", "reason": "max 20 words"}';
    const out = await call(A, { system: SYSTEM, text: [text1, text2], images: [imgS, imgW].filter(Boolean), maxTokens: 300 });
    const j = parseJSON(out);
    if (!j) throw new Error('AI reply could not be read');
    return {
      same: j.same === true || j.same === 'true', confidence: Math.max(0, Math.min(100, Number(j.confidence) || 0)),
      unitsPerListing: Number(j.units_per_listing) || null, individualSale: j.individual_sale || 'unknown',
      category: j.category || 'other', reason: String(j.reason || '').slice(0, 200), provider: state.lastProvider
    };
  }

  async function rewriteQuery(samsTitle, split, A) {
    const out = await call(A, { system: 'You write short product search queries for Walmart.com. Reply with one JSON object only.', images: [], maxTokens: 80, text: [
      `Write the best Walmart.com search query (max 8 words: brand, product, flavor, size) to find ${split ? 'ONE unit of this multi-pack' : 'exactly this item'}:\n"${samsTitle}"\nReply as JSON: {"query": "..."}`] });
    const j = parseJSON(out);
    return j && j.query ? String(j.query).slice(0, 120) : null;
  }

  // Keyword ideas for the next scan, based on products that were profitable before.
  async function keywordIdeas(winners, A) {
    const list = winners.slice(0, 40).map((w) => `- ${w}`).join('\n');
    const out = await call(A, { system: 'You help an online arbitrage seller choose Sam\'s Club search keywords. Reply with one JSON object only.', images: [], maxTokens: 600, text: [
      `These products were profitable to buy at Sam's Club and resell on Walmart:\n${list || '- (none yet)'}\n\n` +
      'Suggest 25 short Sam\'s Club search keywords (2-4 words each) for SIMILAR shelf-stable, light, branded products likely to sell for more on Walmart. ' +
      'Avoid refrigerated/frozen food, alcohol, tobacco, baby formula, medicine and luxury brands. Reply as JSON: {"keywords": ["...", "..."]}'] });
    const j = parseJSON(out);
    return j && Array.isArray(j.keywords) ? j.keywords.map((k) => String(k).trim()).filter(Boolean).slice(0, 40) : [];
  }

  async function test(A, pid) {
    const c = cfgOf(A, pid || A.provider);
    const t0 = Date.now();
    delete state.disabled[c.pid];
    const out = await request(c, { system: 'Reply with one JSON object only.', text: ['Reply exactly: {"ok": true}'], images: [], maxTokens: 40 });
    const j = parseJSON(out);
    if (!j || !j.ok) throw new Error('Unexpected reply: ' + String(out).slice(0, 80));
    return Date.now() - t0;
  }

  // List the models this key can use (helps when model names change).
  async function listModels(A, pid) {
    const c = cfgOf(A, pid);
    const P = c.P;
    let url, headers = {};
    if (P.kind === 'anthropic') { url = c.base + '/models?limit=100'; headers = { 'x-api-key': c.key, 'anthropic-version': state.anthropicVersion, 'anthropic-dangerous-direct-browser-access': 'true' }; }
    else if (P.kind === 'gemini') { url = c.base + '/models?pageSize=200'; headers = { 'x-goog-api-key': c.key }; }
    else { url = c.base + '/models'; if (c.key) headers.authorization = 'Bearer ' + c.key; }
    const { res, body } = await fetchJson(url, { headers }, 20000);
    if (!res.ok) throw new Error(`Could not list models (${res.status})`);
    let ids = [];
    if (P.kind === 'gemini') ids = (body.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('generateContent')).map((m) => String(m.name).replace(/^models\//, ''));
    else ids = (body.data || body.models || []).map((m) => m.id || m.name).filter(Boolean);
    if (c.pid === 'openrouter') ids = ids.filter((id) => /:free$|^openrouter\/free$/.test(id));
    return [...new Set(ids)].sort();
  }

  function reset() { state.disabled = {}; }
  function usage() { return { calls: state.calls, inTok: state.inTok, outTok: state.outTok, errors: state.errors, cost: state.cost, disabled: Object.values(state.disabled).join(' · ') }; }
  function ready(A) {
    if (!A || !A.enabled) return false;
    return [A.provider, A.backup].some((pid) => pid && PROVIDERS[pid] && !state.disabled[pid] && (PROVIDERS[pid].noKey || cfgOf(A, pid).key));
  }

  SWF.AI = { PROVIDERS, verify, rewriteQuery, keywordIdeas, test, listModels, reset, usage, ready, state, cfgOf };
})(typeof window !== 'undefined' ? window : globalThis);
