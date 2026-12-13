// Cited — AI visibility engine (Cloudflare Worker)
// Multi-engine REAL check: read the business's site, generate the questions customers
// actually ask, query every AI engine we have access to LIVE, and detect whether the
// business is mentioned vs competitors. Each engine shows its own real score.
//
// Engines light up automatically when their key is present:
//   workersai  — Llama, via the AI binding (FREE, always on, no key)
//   gemini     — Google AI, secret GEMINI_API_KEY   (free tier)
//   openai     — ChatGPT, secret OPENAI_API_KEY     (paid)
//   openrouter — fallback only, secret OPENROUTER_API_KEY
// Engines without access (Claude, Perplexity, Grok, or any of the above with no key)
// are shown honestly as "בקרוב" — never a made-up score.
//
// Leads: POST /api/lead saves the person + emails the full report, IF BREVO_API_KEY is set.

const D = {
  GEMINI_ENGINE_MODEL: "gemini-3.5-flash-lite",
  GEMINI_JUDGE_MODEL: "gemini-3.5-flash-lite",
  OPENAI_ENGINE_MODEL: "gpt-5.5",
  OPENAI_JUDGE_MODEL: "gpt-5.5",
  WORKERSAI_ENGINE_MODEL: "@cf/meta/llama-3.2-3b-instruct",
  WORKERSAI_JUDGE_MODEL: "@cf/meta/llama-3.2-3b-instruct",
  OPENROUTER_ENGINE_MODEL: "meta-llama/llama-3.1-8b-instruct",
  ALLOW_ORIGIN: "https://mycapitalcalc.com",
  N_QUESTIONS: 3,
  RUNS: 2,          // each question is asked this many times per engine (answers vary run to run)
  DAILY_LIMIT: 3,   // free checks per IP per day (protects the API budget)
};

// Display grid — every engine the product reports on, in order. Real score if we queried it, else "בקרוב".
const META = {
  openai:     { name: "ChatGPT",       sub: "OpenAI" },
  claude:     { name: "Claude",        sub: "Anthropic" },
  gemini:     { name: "Gemini",        sub: "Google AI" },
  perplexity: { name: "Perplexity",    sub: "Perplexity" },
  grok:       { name: "Grok",          sub: "xAI" },
  workersai:  { name: "מודלים פתוחים", sub: "Llama 3" },
};
const GRID_ORDER = ["openai", "claude", "gemini", "perplexity", "grok", "workersai"];

// The assistants customers actually use, each queried WITH live web search through OpenRouter
// (one key, native search for OpenAI / Anthropic / Google / xAI; Perplexity always searches).
// Cheap tier of each family; override per engine with OR_MODEL_OPENAI etc.
const OR_MODELS = {
  openai: "openai/gpt-5.6-luna",
  claude: "anthropic/claude-haiku-5.5",
  gemini: "google/gemini-3.5-flash-lite",
  perplexity: "perplexity/sonar",
  grok: "x-ai/grok-4.7",
};
const OR_JUDGE_MODEL = "anthropic/claude-haiku-5.5";
function viaOpenRouter(env, id) {
  if (!env.OPENROUTER_API_KEY || env.OR_ENGINES === "0" || !OR_MODELS[id]) return false;
  if (id === "gemini" && env.GEMINI_API_KEY && env.GEMINI_DIRECT === "1") return false;   // direct only if its free tier allows search
  if (id === "openai" && env.OPENAI_API_KEY) return false;
  return true;
}

// Engines customers actually use, queried with live web search. Only these produce a public score.
// Workers AI (open model, no web search) does not reflect what customers see: ALLOW_PREVIEW="1" only.
function liveEngineIds(env) {
  const ids = [];
  if (env.GEMINI_API_KEY && env.GEMINI_DIRECT === "1") ids.push("gemini");
  for (const id of ["openai", "claude", "gemini", "perplexity", "grok"]) {
    if (ids.includes(id)) continue;
    if (id === "gemini" && env.GEMINI_API_KEY && env.GEMINI_DIRECT === "1") ids.push(id);
    else if (id === "openai" && env.OPENAI_API_KEY) ids.push(id);
    else if (viaOpenRouter(env, id)) ids.push(id);
  }
  if (!ids.length && env.ALLOW_PREVIEW === "1") {
    if (env.AI) ids.push("workersai");
    else if (env.OPENROUTER_API_KEY) ids.push("openrouter");
  }
  return ids;
}

// Simple per-IP daily limit on the edge cache (no extra setup). Per data-center, so it is a
// deterrent against abuse, not a hard global quota.
async function overLimit(request, env) {
  const limit = Number(env.DAILY_LIMIT || D.DAILY_LIMIT);
  if (!limit || typeof caches === "undefined") return false;
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  const key = new Request(`https://cited-rate.internal/${encodeURIComponent(ip)}/${day}`);
  const cache = caches.default;
  const hit = await cache.match(key);
  const count = hit ? Number(await hit.text()) || 0 : 0;
  if (count >= limit) return true;
  await cache.put(key, new Response(String(count + 1), { headers: { "Cache-Control": "max-age=86400" } }));
  return false;
}

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || D.ALLOW_ORIGIN,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}
const json = (body, env, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(env) } });

// fetch with a hard timeout so a slow upstream can never hang the whole check.
function tFetch(url, opts, ms = 12000) {
  const c = new AbortController();
  const id = setTimeout(() => c.abort(), ms);
  return fetch(url, { ...opts, signal: c.signal }).finally(() => clearTimeout(id));
}
function withTimeout(promise, ms, label) {
  return Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error((label || "op") + " timeout")), ms))]);
}

function parseJSON(s) {
  if (s && typeof s === "object") return s;
  if (typeof s !== "string") return null;
  try { return JSON.parse(s); } catch (_) {}
  const m = s.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
  return null;
}
// strip Hebrew niqqud + lowercase for robust name matching
const norm = (s) => (s || "").toString().toLowerCase().replace(/[֑-ׇ]/g, "").trim();

function mentionsBiz(answer, business, domain) {
  const a = norm(answer);
  if (!a) return false;
  const b = norm(business);
  if (b && b.length >= 2 && a.includes(b)) return true;
  if (domain) {
    const host = domain.replace(/^https?:\/\//i, "").replace(/^www\./i, "").split("/")[0].split(".")[0].toLowerCase();
    if (host && host.length >= 3 && a.includes(host)) return true;
  }
  return false;
}

// --- provider adapters ---------------------------------------------------
async function callOpenAI(env, { model, input, web, jsonOut }) {
  const payload = { model, input };
  if (web) payload.tools = [{ type: "web_search" }];
  if (jsonOut) payload.text = { format: { type: "json_object" } };
  for (let i = 0; i < 2; i++) {
    const r = await tFetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.OPENAI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if ((r.status === 503 || r.status === 429) && i < 1) { await new Promise((s) => setTimeout(s, 800)); continue; }
    if (!r.ok) throw new Error("OpenAI " + r.status);
    const data = await r.json();
    if (data.output_text) return data.output_text;
    let t = "";
    for (const it of data.output || []) for (const c of it.content || []) if (c.type === "output_text") t += c.text;
    return t;
  }
  throw new Error("OpenAI busy");
}

async function callGemini(env, { model, input, web, jsonOut }) {
  const body = { contents: [{ parts: [{ text: input }] }] };
  if (web) body.tools = [{ google_search: {} }];
  if (jsonOut) body.generationConfig = { responseMimeType: "application/json" };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  for (let i = 0; i < 2; i++) {
    const r = await tFetch(url, { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": String(env.GEMINI_API_KEY).trim() }, body: JSON.stringify(body) });
    if ((r.status === 503 || r.status === 429) && i < 1) { await new Promise((s) => setTimeout(s, 800)); continue; }
    if (!r.ok) throw new Error("Gemini " + r.status + " " + (await r.text().catch(() => "")).slice(0, 300));
    const data = await r.json();
    const parts = data.candidates?.[0]?.content?.parts || [];
    return parts.map((p) => p.text || "").join("");
  }
  throw new Error("Gemini busy");
}

// Cloudflare Workers AI — on the account's AI binding, no external key, free daily allocation.
const WAI_FALLBACK = "@cf/meta/llama-3.2-3b-instruct"; // small but always-available safety net
function runWAI(env, model, content) {
  return withTimeout(env.AI.run(model, { messages: [{ role: "user", content }] }), 15000, "WorkersAI");
}
async function callWorkersAI(env, { model, input, jsonOut }) {
  if (!env.AI) throw new Error("Workers AI binding missing");
  const content = input + (jsonOut ? "\nReturn ONLY valid JSON, nothing else." : "");
  let out;
  try { out = await runWAI(env, model, content); }
  catch (_) { out = await runWAI(env, WAI_FALLBACK, content); } // if the big model is unavailable, never fail the check
  const resp = out && (out.response ?? out.result ?? out.output_text);
  if (typeof resp === "string") return resp;
  if (resp != null) return JSON.stringify(resp);
  return typeof out === "string" ? out : JSON.stringify(out || "");
}

// Collect the web pages an engine relied on (OpenRouter url_citation annotations, Perplexity citations).
function extractSources(data) {
  const out = [];
  const add = (url, title) => { if (typeof url === "string" && /^https?:\/\//i.test(url) && !out.some((x) => x.url === url)) out.push({ url, title: (title || "").toString().slice(0, 120) }); };
  const msg = data.choices?.[0]?.message || {};
  for (const a of msg.annotations || []) if (a && a.type === "url_citation") add(a.url_citation?.url || a.url, a.url_citation?.title || a.title);
  for (const c of data.citations || []) add(typeof c === "string" ? c : c?.url, c?.title);
  for (const r of data.search_results || []) add(r?.url, r?.title);
  return out.slice(0, 10);
}

async function callOpenRouter(env, { model, input, jsonOut, web = false, withSources = false }) {
  const body = { model, messages: [{ role: "user", content: input }], max_tokens: jsonOut ? 400 : 900 };
  if (jsonOut) body.response_format = { type: "json_object" };
  if (web && !model.startsWith("perplexity/")) body.plugins = [{ id: "web", max_results: Number(env.WEB_RESULTS || 3) }]; // web results are billed per result
  for (let i = 0; i < 2; i++) {
    const r = await tFetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.OPENROUTER_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }, jsonOut ? 20000 : 35000);
    if ((r.status === 503 || r.status === 429) && i < 1) { await new Promise((s) => setTimeout(s, 800)); continue; }
    if (!r.ok) throw new Error("OpenRouter " + r.status + " " + (await r.text().catch(() => "")).slice(0, 300));
    const data = await r.json();
    const text = data.choices?.[0]?.message?.content || "";
    return withSources ? { text, sources: extractSources(data) } : text;
  }
  throw new Error("OpenRouter busy");
}

function modelOf(env, id, role) {
  const e = role === "engine";
  switch (id) {
    case "openai": return e ? (env.OPENAI_ENGINE_MODEL || D.OPENAI_ENGINE_MODEL) : (env.OPENAI_JUDGE_MODEL || D.OPENAI_JUDGE_MODEL);
    case "gemini": return e ? (env.GEMINI_ENGINE_MODEL || D.GEMINI_ENGINE_MODEL) : (env.GEMINI_JUDGE_MODEL || D.GEMINI_JUDGE_MODEL);
    case "openrouter": return env.OPENROUTER_ENGINE_MODEL || D.OPENROUTER_ENGINE_MODEL;
    default: return e ? (env.WORKERSAI_ENGINE_MODEL || D.WORKERSAI_ENGINE_MODEL) : (env.WORKERSAI_JUDGE_MODEL || D.WORKERSAI_JUDGE_MODEL);
  }
}
async function ask(env, id, { input, web = false, jsonOut = false }) {
  // Free first: the judge and the question writer need no web search, so they run on the
  // Gemini free tier (no cost to us). Paid OpenRouter is only the fallback.
  if (jsonOut && env.GEMINI_API_KEY && env.FREE_JUDGE !== "0") {
    try { return await callGemini(env, { model: env.GEMINI_JUDGE_MODEL || D.GEMINI_JUDGE_MODEL, input, web: false, jsonOut: true }); }
    catch (e) { if (!env.OPENROUTER_API_KEY) throw e; }
  }
  // One cheap, consistent judge for every engine when OpenRouter is available.
  if (jsonOut && env.OPENROUTER_API_KEY && env.OR_ENGINES !== "0") {
    try { return await callOpenRouter(env, { model: env.OR_JUDGE_MODEL || OR_JUDGE_MODEL, input, jsonOut: true }); }
    catch (e) { if (env.GEMINI_API_KEY) return callGemini(env, { model: env.GEMINI_JUDGE_MODEL || D.GEMINI_JUDGE_MODEL, input, web: false, jsonOut: true }); throw e; }
  }
  if (viaOpenRouter(env, id))
    return callOpenRouter(env, { model: env["OR_MODEL_" + id.toUpperCase()] || OR_MODELS[id], input, jsonOut, web });
  const model = modelOf(env, id, jsonOut ? "judge" : "engine");
  switch (id) {
    case "openai": return callOpenAI(env, { model, input, web, jsonOut });
    case "gemini": return callGemini(env, { model, input, web, jsonOut });
    case "openrouter": return callOpenRouter(env, { model, input, jsonOut });
    default: return callWorkersAI(env, { model, input, jsonOut });
  }
}

// An engine's answer plus the pages it cited (sources only available via OpenRouter).
async function askEngine(env, id, input) {
  if (viaOpenRouter(env, id))
    return callOpenRouter(env, { model: env["OR_MODEL_" + id.toUpperCase()] || OR_MODELS[id], input, web: true, withSources: true });
  return { text: await ask(env, id, { input, web: true }), sources: [] };
}

// --- pipeline ------------------------------------------------------------
async function fetchSite(domain) {
  if (!domain) return "";
  let url = domain.trim();
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  try {
    const r = await tFetch(url, { headers: { "User-Agent": "CitedBot/1.0 (+https://mycapitalcalc.com)" } }, 8000);
    if (!r.ok) return "";
    let html = await r.text();
    html = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/gi, " ").replace(/\s+/g, " ").trim();
    return html.slice(0, 1800);
  } catch (_) { return ""; }
}

async function planCheck(env, id, { business, domain, area, n, siteText }) {
  let qs = [], category = business;
  try {
    const out = await ask(env, id, {
      jsonOut: true,
      input: `A business: name "${business}", website ${domain || "(none)"}, area ${area || "(unspecified)"}.${siteText ? ` Website content: """${siteText}"""` : ""} 1) Identify the real SERVICE/PRODUCT category a customer would hire or buy (short, Hebrew) — based on the website content if given, NOT the brand name itself. 2) Write ${n} natural questions a real customer would ask an AI assistant to get a recommendation in that category${area ? " in " + area : ""}, in Hebrew, varied (general, price, urgency). Do NOT put the brand name in the questions. Return JSON only: {"category":"...","questions":["...","..."]}`,
    });
    const p = parseJSON(out) || {};
    category = p.category || business;
    qs = Array.isArray(p.questions) ? p.questions.filter((x) => typeof x === "string" && x.trim()) : [];
  } catch (_) {}
  if (!qs.length) {
    const loc = area ? " " + area : "";
    qs = [`${category} מומלץ${loc}`, `הכי טוב ${category}${loc}`, `איך בוחרים ${category}`, `${category} אמין${loc}`];
  }
  return { category, questions: qs.slice(0, n) };
}

// Smart judge: does the answer mention/recommend the business? Understands cross-language
// brand names (Amazon = אמזון) and transliteration — a plain substring match cannot.
async function judgeAnswer(env, id, { business, domain, question, answer }) {
  if (!answer) return { mentioned: false, competitors: [] };
  try {
    const out = await ask(env, id, {
      jsonOut: true,
      input: `A customer asked an AI assistant: "${question}"\nThe AI answered:\n"""${answer.slice(0, 2500)}"""\n\nThe business we track is "${business}". It may appear in Hebrew, English or transliterated — treat e.g. "Amazon" and "אמזון" as the SAME business. 1) Is this business mentioned or recommended anywhere in the answer? 2) List other REAL businesses/brands named in the answer that a customer could buy from or hire (exclude "${business}"; exclude movies, TV shows, people, place names and generic words), in the order they appear. 3) If mentioned: "position" = its place among all businesses named in the answer (1 = first named), "sentiment" = how the answer presents it: "positive", "neutral" or "negative", and "quote" = the single sentence from the answer that mentions it, copied EXACTLY character for character. If not mentioned use null for all three. Return JSON only: {"mentioned":true|false,"competitors":["..."],"position":1|null,"sentiment":"positive"|"neutral"|"negative"|null,"quote":"..."|null}`,
    });
    const p = parseJSON(out);
    if (p && typeof p.mentioned === "boolean") {
      const competitors = Array.isArray(p.competitors)
        ? p.competitors.filter((c) => typeof c === "string" && c.trim() && norm(c) !== norm(business)).slice(0, 6)
        : [];
      const flat = (t) => String(t || "").replace(/[*_`#]/g, "").replace(/\s+/g, " ").trim();
      const quote = p.mentioned && typeof p.quote === "string" && p.quote.trim().length >= 4 && flat(answer).includes(flat(p.quote)) ? flat(p.quote).slice(0, 400) : null; // only a verbatim quote
      const position = p.mentioned && Number.isInteger(p.position) && p.position >= 1 && p.position <= 30 ? p.position : null;
      const sentiment = p.mentioned && ["positive", "neutral", "negative"].includes(p.sentiment) ? p.sentiment : null;
      return { mentioned: p.mentioned, competitors, position, sentiment, quote };
    }
  } catch (_) {}
  // fallback: substring (also checks the domain root, e.g. "amazon")
  return { mentioned: mentionsBiz(answer, business, domain), competitors: [] };
}

// One engine answers every question RUNS times (in parallel), each answer judged by the same engine.
// Score = share of all answers that mention the business. Answers with no text are not counted.
async function runEngine(env, id, { business, domain, questions }) {
  const runs = Math.max(1, Number(env.RUNS || D.RUNS));
  const per = await Promise.all(questions.map(async (q) => {
    const answers = await Promise.all(Array.from({ length: runs }, () =>
      askEngine(env, id, q).catch(() => ({ text: "", sources: [] }))));
    const valid = answers.filter((a) => a && a.text && a.text.trim());
    const verdicts = await Promise.all(valid.map((a) => judgeAnswer(env, id, { business, domain, question: q, answer: a.text })));
    const hits = verdicts.filter((v) => v.mentioned).length;
    const competitors = verdicts.flatMap((v) => v.competitors || []);
    const items = valid.map((a, i) => ({
      text: a.text.replace(/\r/g, "").slice(0, 1800), sources: a.sources || [],
      mentioned: !!verdicts[i].mentioned, position: verdicts[i].position ?? null,
      sentiment: verdicts[i].sentiment ?? null, quote: verdicts[i].quote ?? null,
    }));
    return { question: q, mentioned: hits > 0, hits, answers: valid.length, competitors, items };
  }));
  const mentions = per.reduce((s, x) => s + x.hits, 0);
  const total = per.reduce((s, x) => s + x.answers, 0);
  return { per, mentions, total, score: Math.round((mentions / Math.max(total, 1)) * 100) };
}

// Tailored advice built from THIS check's real results (deterministic, clean Hebrew — no model text).
function buildAdvice({ score, questions, competitors, engines, site_read }) {
  const tips = [];
  const missed = (questions || []).filter((q) => !q.mentioned);
  const topComp = (competitors && competitors[0]) || null;
  const blind = (engines || []).filter((e) => e.status === "live" && !e.knows);

  if (!site_read) {
    tips.push("לא הצלחנו לקרוא את תוכן האתר שלכם — ודאו שהאתר נגיש, נטען מהר, ושיש בעמוד הבית טקסט ברור על מה אתם עושים. אם ה-AI לא קורא אתכם, הוא לא ילמד להמליץ עליכם.");
  }
  if (missed.length) {
    tips.push(`בשאלה "${missed[0].question}" ה-AI עדיין לא מזכיר אתכם. צרו באתר עמוד או פסקה שעונים בדיוק על השאלה הזו, בשפה של הלקוח — זה מה שה-AI יצטט.`);
    if (missed.length > 1) {
      tips.push(`יש עוד ${missed.length - 1} שאלות לקוחות שבהן אתם חסרים. דף שאלות-ותשובות (FAQ) שמכסה את כולן הוא הדרך המהירה לסגור את הפער.`);
    }
  }
  if (topComp) {
    tips.push(`המתחרה "${topComp.name}" מופיע ב-${topComp.share}% מהתשובות כי הוא נוכח יותר במקורות שה-AI סומך עליהם (ביקורות, אתרי תחום, אזכורים). בדקו איפה הוא מוזכר — ודאגו להופיע שם גם אתם.`);
  }
  if (blind.length) {
    tips.push(`${blind.map((e) => e.name).join(", ")} עדיין לא מכיר/ים אתכם בכלל. התחילו מתוכן ברור באתר ומנוכחות עקבית — אותו שם, כתובת וטלפון בכל מקום ברשת — כדי שתיקלטו.`);
  }
  if (score < 40) {
    tips.push("הציון נמוך, וזו דווקא הזדמנות: רוב המתחרים עדיין לא עובדים על נראוּת AI. מי שמתחיל עכשיו תופס את המקום. פתחו ב-3 עמודי תוכן שעונים על השאלות הנפוצות בתחום.");
  } else if (score < 70) {
    tips.push("אתם על המפה אבל יש לאן לצמוח — חזקו ביקורות ודירוגים ועדכנו תוכן ישן, כדי לעלות מעל המתחרים בתשובות ה-AI.");
  } else {
    tips.push("אתם בולטים ב-AI — שמרו על היתרון: עדכנו תוכן באופן שוטף ועקבו שהמתחרים לא סוגרים את הפער.");
  }
  if (tips.length < 3) {
    tips.push("פרסמו באתר דף שאלות-ותשובות ברור על התחום שלכם — זה מה שמנועי ה-AI הכי אוהבים לצטט.");
  }
  return tips.slice(0, 5);
}

async function runCheck(env, { business, domain, area }) {
  const n = Number(env.N_QUESTIONS || D.N_QUESTIONS);
  const ids = liveEngineIds(env);
  if (!ids.length) throw new Error("no engine available");
  const baseline = ids[0];

  const siteText = await fetchSite(domain);
  const plan = await planCheck(env, baseline, { business, domain, area, n, siteText });
  const { category, questions } = plan;

  const settled = await Promise.all(ids.map((id) =>
    runEngine(env, id, { business, domain, questions }).then((r) => ({ id, ...r })).catch((e) => ({ id, error: String((e && e.message) || e) }))
  ));
  // An engine counts only if it answered at least 2 of every 3 questions; a score from a
  // handful of answers would mislead the customer.
  const minAnswers = Math.ceil((questions.length * Math.max(1, Number(env.RUNS || D.RUNS)) * 2) / 3);
  const live = settled.filter((r) => !r.error && r.total >= minAnswers);
  if (!live.length) throw new Error("all engines failed: " + settled.map((s) => s.error).join(" | "));

  const allPer = live.flatMap((r) => r.per);
  const answerCount = allPer.reduce((s, x) => s + (x.answers || 0), 0);
  const tally = {};
  for (const x of allPer) {
    for (const name of x.competitors || []) {   // one entry per answer that named it
      const key = norm(name);
      if (!key) continue;
      if (!tally[key]) tally[key] = { name, count: 0 };
      tally[key].count++;
    }
  }
  const competitors = Object.values(tally)
    .map((t) => ({ name: t.name, share: Math.round((Math.min(t.count, answerCount) / Math.max(answerCount, 1)) * 100) }))
    .filter((x) => x.share > 0)
    .sort((a, b) => b.share - a.share)
    .slice(0, 5);

  const liveScore = Math.round(live.reduce((s, r) => s + r.score, 0) / live.length);
  const knows = live.filter((r) => r.mentions > 0).length;
  const mentioned = live.reduce((s, r) => s + r.mentions, 0);
  const total = live.reduce((s, r) => s + r.total, 0);
  const merged = questions.map((q, i) => ({ question: q, mentioned: live.some((r) => r.per[i] && r.per[i].mentioned) }));

  const byId = Object.fromEntries(live.map((r) => [r.id, r]));
  const engines = GRID_ORDER.filter((id) => byId[id]).map((id) => {
    const m = META[id], r = byId[id];
    return { id, name: m.name, sub: m.sub, status: "live", score: r.score, mentioned: r.mentions, total: r.total, knows: r.mentions > 0 };
  });

  const advice = buildAdvice({ score: liveScore, questions: merged, competitors, engines, site_read: !!siteText });

  // Transparency: every real answer, the pages engines relied on, position and tone.
  const answers = [];
  for (const id of GRID_ORDER) {
    const r = byId[id]; if (!r) continue;
    r.per.forEach((x) => (x.items || []).forEach((it) => answers.push({ engine: META[id].name, engine_id: id, question: x.question, ...it })));
  }
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (_) { return ""; } };
  const srcTally = {};
  for (const a of answers) {
    const seen = new Set();
    for (const s of a.sources) { const h = host(s.url); if (!h || seen.has(h)) continue; seen.add(h); (srcTally[h] = srcTally[h] || { domain: h, count: 0, url: s.url }).count++; }
  }
  const withSources = answers.filter((a) => a.sources.length).length;
  const sources = Object.values(srcTally).sort((a, b) => b.count - a.count).slice(0, 8)
    .map((s) => ({ ...s, share: Math.round((s.count / Math.max(withSources, 1)) * 100) }));
  const pos = answers.filter((a) => a.mentioned && a.position).map((a) => a.position);
  const sentiment = { positive: 0, neutral: 0, negative: 0 };
  for (const a of answers) if (a.mentioned && a.sentiment) sentiment[a.sentiment]++;
  const myDomain = host(/^https?:/i.test(domain || "") ? domain : "https://" + (domain || "x.invalid"));
  const ownSiteCited = !!myDomain && answers.some((a) => a.sources.some((s) => host(s.url) === myDomain));

  return {
    business, category, area: area || null,
    score: liveScore, knows, live: live.length,
    mentioned, total,
    questions: merged, competitors, advice, engines,
    answers, sources, sources_answers: withSources, own_site_cited: ownSiteCited,
    avg_position: pos.length ? Math.round((pos.reduce((s, x) => s + x, 0) / pos.length) * 10) / 10 : null,
    first_place: pos.filter((x) => x === 1).length, sentiment,
    runs: Math.max(1, Number(env.RUNS || D.RUNS)),
    preview: live.every((r) => r.id === "workersai" || r.id === "openrouter"),
    site_read: !!siteText,
    checked_at: new Date().toISOString(),
    note: "Real check — each score comes from live queries to that engine.",
  };
}

// --- leads: save contact + email the full report (best effort; needs BREVO_API_KEY) ----
function reportHtml(d) {
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const eng = (d.engines || []).map((e) =>
    `<tr><td style="padding:6px 10px">${esc(e.name)} <span style="color:#888">(${esc(e.sub)})</span></td><td style="padding:6px 10px;text-align:left">${e.status === "live" ? e.score + "%" : "בקרוב"}</td></tr>`
  ).join("");
  const qs = (d.questions || []).map((q) =>
    `<li>${q.mentioned ? "✓ מוזכר" : "✗ לא מוזכר"} — ${esc(q.question)}</li>`
  ).join("");
  const comp = (d.competitors || []).map((c) => `<li>${esc(c.name)} — ${c.share}%</li>`).join("");
  const adv = (d.advice || []).map((a) => `<li>${esc(a)}</li>`).join("");
  return `<div dir="rtl" style="font-family:Arial,sans-serif;max-width:620px;margin:auto;color:#111">
    <h2>דוח נראוּת ה-AI המלא שלך — ${esc(d.business || "")}</h2>
    <p>תחום: <b>${esc(d.category || "")}</b> · ציון כולל: <b>${d.score || 0}%</b> · ${d.knows || 0} מתוך ${d.live || 0} מנועים שנבדקו כבר מכירים אותך.</p>
    <h3>הציון שלך בכל מנוע</h3>
    <table style="border-collapse:collapse;width:100%;border:1px solid #eee">${eng}</table>
    <h3>שאלות לקוחות</h3><ul>${qs}</ul>
    ${comp ? `<h3>מתחרים שה-AI מזכיר</h3><ul>${comp}</ul>` : ""}
    <h3>מה לעשות כדי לשפר</h3><ul>${adv}</ul>
    <p style="color:#888;font-size:12px">נבדק ב-${esc((d.checked_at || "").slice(0, 10))} · Cited · mycapitalcalc.com</p>
  </div>`;
}

async function saveLead(env, { email, business, score, consent, plan, data }) {
  if (!env.BREVO_API_KEY) return { saved: false, sent: false, reason: "provider not connected" };
  let saved = false, sent = false;
  try {
    const rc = await tFetch("https://api.brevo.com/v3/contacts", {
      method: "POST",
      headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ email, attributes: { BUSINESS: business || "", AI_SCORE: score || 0, CONSENT: !!consent, PLAN: plan || "report" }, updateEnabled: true }),
    }, 12000);
    saved = rc.ok || rc.status === 204;
  } catch (_) {}
  if (data) { // full report email only when there's a real check; waitlist signups just save the contact
    try {
      const rs = await tFetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": env.BREVO_API_KEY, "Content-Type": "application/json" },
        body: JSON.stringify({
          sender: { name: "Cited", email: env.SENDER_EMAIL || "report@mycapitalcalc.com" },
          to: [{ email }],
          subject: "דוח נראוּת ה-AI המלא שלך — Cited",
          htmlContent: reportHtml(data),
        }),
      }, 12000);
      sent = rs.ok;
    } catch (_) {}
  }
  return { saved, sent };
}

// --- database (Cloudflare D1, binding DB): every check and every lead is kept -------------
let dbReady = false;
async function db(env) {
  if (!env.DB) return null;
  if (!dbReady) {
    await env.DB.batch([
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS leads (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT DEFAULT (datetime('now')),
        email TEXT, business TEXT, plan TEXT, consent INTEGER, score INTEGER, emailed INTEGER, source TEXT)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS checks (id INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT DEFAULT (datetime('now')),
        day TEXT, ip_hash TEXT, business TEXT, domain TEXT, area TEXT, category TEXT, score INTEGER, engines TEXT, ok INTEGER, error TEXT)`),
      env.DB.prepare(`CREATE INDEX IF NOT EXISTS checks_day ON checks(day)`),
      env.DB.prepare(`CREATE TABLE IF NOT EXISTS results (id TEXT PRIMARY KEY, ts TEXT DEFAULT (datetime('now')), rkey TEXT, data TEXT)`),
      env.DB.prepare(`CREATE INDEX IF NOT EXISTS results_key ON results(rkey, ts)`),
    ]);
    dbReady = true;
  }
  return env.DB;
}
// Saved results: a shareable link per check, and a 24h cache so the same business is not
// re-checked (and re-paid) again and again. Same inputs within 24h = the same result.
const resultKey = (i) => [i.business, i.domain.replace(/^https?:\/\//i, "").replace(/^www\./i, "").replace(/\/+$/, ""), i.area].map(norm).join("|");
function newId() {
  const a = "abcdefghijkmnpqrstuvwxyz23456789", b = crypto.getRandomValues(new Uint8Array(10));
  return [...b].map((x) => a[x % a.length]).join("");
}
async function cachedResult(env, input) {
  try {
    const d = await db(env); if (!d) return null;
    const row = await d.prepare("SELECT id, data FROM results WHERE rkey = ? AND ts > datetime('now','-24 hours') ORDER BY ts DESC LIMIT 1").bind(resultKey(input)).first();
    return row ? { ...JSON.parse(row.data), id: row.id, cached: true } : null;
  } catch (_) { return null; }
}
async function saveResult(env, input, result) {
  try {
    const d = await db(env); if (!d) return null;
    const id = newId();
    await d.prepare("INSERT INTO results (id, rkey, data) VALUES (?,?,?)").bind(id, resultKey(input), JSON.stringify(result)).run();
    return id;
  } catch (e) { console.log("DB result save failed", String(e)); return null; }
}
// Telegram alerts to the founder (free). Active only once TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID are set.
async function notify(env, text) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return;
  try {
    await tFetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text: text.slice(0, 3500), disable_web_page_preview: true }),
    }, 8000);
  } catch (_) {}
}

// Cloudflare Turnstile (free bot protection). Active only once TURNSTILE_SECRET is set.
async function turnstileOk(env, request, token) {
  if (!token || typeof token !== "string") return false;
  try {
    const fd = new FormData();
    fd.append("secret", env.TURNSTILE_SECRET); fd.append("response", token);
    fd.append("remoteip", request.headers.get("CF-Connecting-IP") || "");
    const r = await tFetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: fd }, 8000);
    const d = await r.json();
    return !!d.success;
  } catch (_) { return false; }
}

async function ipHash(request) {
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("cited:" + ip));
  return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}
// Hard cap on paid checks per day across everyone (protects the AI budget). GLOBAL_DAILY_CAP, default 40.
async function overGlobalCap(env) {
  const d = await db(env).catch(() => null);
  if (!d) return false;
  const cap = Number(env.GLOBAL_DAILY_CAP || 40);
  const row = await d.prepare("SELECT COUNT(*) AS n FROM checks WHERE day = ? AND ok = 1").bind(new Date().toISOString().slice(0, 10)).first().catch(() => null);
  return !!row && row.n >= cap;
}
async function logCheck(env, request, input, result, error) {
  try {
    const d = await db(env); if (!d) return;
    await d.prepare("INSERT INTO checks (day, ip_hash, business, domain, area, category, score, engines, ok, error) VALUES (?,?,?,?,?,?,?,?,?,?)")
      .bind(new Date().toISOString().slice(0, 10), await ipHash(request), input.business, input.domain, input.area,
        result ? result.category || "" : "", result ? result.score || 0 : null,
        result ? JSON.stringify((result.engines || []).map((e) => [e.id, e.score])) : "", result ? 1 : 0, error ? String(error).slice(0, 300) : null).run();
  } catch (e) { console.log("DB check log failed", String(e)); }
}

export default {
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    const url = new URL(request.url);

    if (url.pathname === "/api/selftest") {   // one tiny call per engine; shows errors, never keys
      const ids = liveEngineIds(env);
      const out = await Promise.all(ids.map(async (id) => {
        const t = Date.now();
        try { const a = await ask(env, id, { input: "Reply with the word OK.", web: id !== "workersai" }); return { id, ok: true, ms: Date.now() - t, sample: String(a).slice(0, 40) }; }
        catch (e) { return { id, ok: false, ms: Date.now() - t, error: String((e && e.message) || e).replace(/key=[^&\s"]+/gi, "key=***").slice(0, 400) }; }
      }));
      let freeJudge = null;   // is the no-cost judge (Gemini free tier, no web) working?
      if (env.GEMINI_API_KEY) {
        const t = Date.now();
        try { const a = await callGemini(env, { model: env.GEMINI_JUDGE_MODEL || D.GEMINI_JUDGE_MODEL, input: 'Return JSON {"ok":true}', web: false, jsonOut: true }); freeJudge = { ok: true, ms: Date.now() - t, sample: String(a).slice(0, 40) }; }
        catch (e) { freeJudge = { ok: false, error: String((e && e.message) || e).replace(/key=[^&\s"]+/gi, "key=***").slice(0, 300) }; }
      }
      return json({ keyPrefix: env.GEMINI_API_KEY ? String(env.GEMINI_API_KEY).trim().slice(0, 3) + "…" : null, free_judge: freeJudge, engines: out }, env, 200);
    }
    if (url.pathname === "/api/result" && request.method === "GET") {
      const id = (url.searchParams.get("id") || "").replace(/[^a-z0-9]/g, "").slice(0, 16);
      const d = id && (await db(env).catch(() => null));
      const row = d ? await d.prepare("SELECT data, ts FROM results WHERE id = ? AND ts > datetime('now','-90 days')").bind(id).first().catch(() => null) : null;
      if (!row) return json({ error: "הקישור לא נמצא או שפג תוקפו." }, env, 404);
      return json({ ...JSON.parse(row.data), id, shared: true }, env);
    }
    if (url.pathname === "/api/health") {
      const ids = liveEngineIds(env);
      return json({ ok: true, version: "v10", live_engines: ids, provider_count: ids.length, email: !!env.BREVO_API_KEY, database: !!env.DB, turnstile: !!env.TURNSTILE_SECRET, telegram: !!(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) }, env);
    }

    if (url.pathname === "/api/check" && request.method === "POST") {
      if (!liveEngineIds(env).length) return json({ error: "הבדיקה לא זמינה כרגע. נסו שוב מאוחר יותר." }, env, 503);
      let b;
      try { b = await request.json(); } catch (_) { return json({ error: "invalid JSON body" }, env, 400); }
      const business = (b.business || "").toString().trim();
      if (!business) return json({ error: "business is required" }, env, 400);
      const input = { business, domain: (b.domain || "").toString().trim(), area: (b.area || "").toString().trim() };
      if (env.TURNSTILE_SECRET && !(await turnstileOk(env, request, b.ts)))
        return json({ error: "אימות האבטחה נכשל. רעננו את הדף ונסו שוב." }, env, 403);
      const hit = await cachedResult(env, input);   // free: no new AI calls
      if (hit) return json(hit, env);
      if (await overGlobalCap(env)) return json({ error: "הבדיקות החינמיות להיום נגמרו. השאירו מייל ונשלח לכם את הבדיקה מחר." }, env, 429);
      if (await overLimit(request, env)) return json({ error: "הגעתם למספר הבדיקות החינמיות להיום. רוצים בדיקה מלאה? השאירו מייל למטה." }, env, 429);
      try {
        const result = await runCheck(env, input);
        await logCheck(env, request, input, result, null);
        result.id = await saveResult(env, input, result);
        const job = notify(env, `🔎 בדיקה חדשה: ${input.business}${input.area ? " · " + input.area : ""}\nציון ${result.score}% · ${result.knows}/${result.live} מנועים מכירים`);
        if (ctx && ctx.waitUntil) ctx.waitUntil(job);
        return json(result, env);
      } catch (e) {
        await logCheck(env, request, input, null, (e && e.message) || e);
        return json({ error: "הבדיקה לא הצליחה כרגע. נסו שוב בעוד כמה דקות." }, env, 502);
      }
    }

    if (url.pathname === "/api/lead" && request.method === "POST") {
      let b;
      try { b = await request.json(); } catch (_) { return json({ error: "invalid JSON body" }, env, 400); }
      const email = (b.email || "").toString().trim();
      if (!email || !email.includes("@")) return json({ error: "valid email required" }, env, 400);
      const data = b.data || null;
      const plan = (b.plan || "").toString().trim();
      const result = await saveLead(env, {
        email,
        business: (b.business || (data && data.business) || "").toString().trim(),
        score: (data && data.score) || 0,
        consent: !!b.consent,
        plan,
        data,
      });
      // Always kept in our own database, whether or not an email provider is connected.
      try {
        const d = await db(env);
        if (d) await d.prepare("INSERT INTO leads (email, business, plan, consent, score, emailed, source) VALUES (?,?,?,?,?,?,?)")
          .bind(email, (b.business || (data && data.business) || "").toString().trim(), plan, b.consent ? 1 : 0, (data && data.score) || 0, result.sent ? 1 : 0, data ? "check" : "waitlist").run();
        result.stored = !!d;
      } catch (e) { result.stored = false; console.log("DB lead failed", String(e)); }
      console.log("LEAD", JSON.stringify({ email, business: b.business, plan, consent: !!b.consent, ...result }));
      const job = notify(env, `📩 ליד חדש (${data ? "אחרי בדיקה" : "רשימת המתנה · " + (plan || "")})\n${email}\n${(b.business || (data && data.business) || "").toString().slice(0, 80)}${data ? " · ציון " + (data.score || 0) + "%" : ""}`);
      if (ctx && ctx.waitUntil) ctx.waitUntil(job);
      return json({ ok: true, ...result }, env);
    }

    return json({ error: "not found" }, env, 404);
  },
};
