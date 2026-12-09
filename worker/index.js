// Cited — AI visibility engine (Cloudflare Worker)
// Real check: given a business + domain + area, detect the category, generate the questions
// customers actually ask, query an AI engine LIVE, and detect whether the business is mentioned
// vs competitors. Every number comes from a real query.
//
// Two providers, switch with PROVIDER:
//   PROVIDER=gemini  (default, FREE tier) — secret: GEMINI_API_KEY
//   PROVIDER=openai  (paid, ready)        — secret: OPENAI_API_KEY
//
// Optional vars (wrangler.jsonc): ALLOW_ORIGIN, N_QUESTIONS,
//   GEMINI_ENGINE_MODEL, GEMINI_JUDGE_MODEL, OPENAI_ENGINE_MODEL, OPENAI_JUDGE_MODEL.
//
// MVP: one engine, 5 questions, 1 run. More engines slot in as adapters later.

const D = {
  PROVIDER: "gemini",
  GEMINI_ENGINE_MODEL: "gemini-3.5-flash-lite",
  GEMINI_JUDGE_MODEL: "gemini-3.5-flash-lite",
  OPENAI_ENGINE_MODEL: "gpt-5.1",
  OPENAI_JUDGE_MODEL: "gpt-5-mini",
  WORKERSAI_ENGINE_MODEL: "@cf/meta/llama-3.2-3b-instruct",
  WORKERSAI_JUDGE_MODEL: "@cf/meta/llama-3.2-3b-instruct",
  OPENROUTER_ENGINE_MODEL: "meta-llama/llama-3.3-70b-instruct:free",
  OPENROUTER_JUDGE_MODEL: "meta-llama/llama-3.3-70b-instruct:free",
  ALLOW_ORIGIN: "https://mycapitalcalc.com",
  N_QUESTIONS: 5,
};
const provider = (env) => (env.PROVIDER || D.PROVIDER).toLowerCase();
const modelFor = (env, role) => {
  const pick = (a, b) => (role === "engine" ? a : b);
  switch (provider(env)) {
    case "openai": return pick(env.OPENAI_ENGINE_MODEL || D.OPENAI_ENGINE_MODEL, env.OPENAI_JUDGE_MODEL || D.OPENAI_JUDGE_MODEL);
    case "workersai": return pick(env.WORKERSAI_ENGINE_MODEL || D.WORKERSAI_ENGINE_MODEL, env.WORKERSAI_JUDGE_MODEL || D.WORKERSAI_JUDGE_MODEL);
    case "openrouter": return pick(env.OPENROUTER_ENGINE_MODEL || D.OPENROUTER_ENGINE_MODEL, env.OPENROUTER_JUDGE_MODEL || D.OPENROUTER_JUDGE_MODEL);
    default: return pick(env.GEMINI_ENGINE_MODEL || D.GEMINI_ENGINE_MODEL, env.GEMINI_JUDGE_MODEL || D.GEMINI_JUDGE_MODEL);
  }
};

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || D.ALLOW_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}
const json = (body, env, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...cors(env) } });

function parseJSON(s) {
  if (s && typeof s === "object") return s;        // already parsed by the provider
  if (typeof s !== "string") return null;
  try { return JSON.parse(s); } catch (_) {}
  const m = s.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
  return null;
}

// --- provider adapters ---------------------------------------------------
async function callOpenAI(env, { model, input, web, jsonOut }) {
  const payload = { model, input };
  if (web) payload.tools = [{ type: "web_search" }];
  if (jsonOut) payload.text = { format: { type: "json_object" } };
  let last = "";
  for (let i = 0; i < 4; i++) {
    const r = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.OPENAI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if ((r.status === 503 || r.status === 429) && i < 3) { last = "OpenAI " + r.status; await new Promise((s) => setTimeout(s, 1200 * (i + 1))); continue; }
    if (!r.ok) throw new Error("OpenAI " + r.status + ": " + (await r.text()).slice(0, 300));
    const data = await r.json();
    if (data.output_text) return data.output_text;
    let t = "";
    for (const it of data.output || []) for (const c of it.content || []) if (c.type === "output_text") t += c.text;
    return t;
  }
  throw new Error(last + " (busy, retried)");
}

async function callGemini(env, { model, input, web, jsonOut }) {
  const body = { contents: [{ parts: [{ text: input }] }] };
  if (web) body.tools = [{ google_search: {} }];
  if (jsonOut) body.generationConfig = { responseMimeType: "application/json" };
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`;
  let last = "";
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if ((r.status === 503 || r.status === 429) && i < 3) { last = "Gemini " + r.status; await new Promise((s) => setTimeout(s, 1200 * (i + 1))); continue; }
    if (!r.ok) throw new Error("Gemini " + r.status + ": " + (await r.text()).slice(0, 300));
    const data = await r.json();
    const parts = data.candidates?.[0]?.content?.parts || [];
    return parts.map((p) => p.text || "").join("");
  }
  throw new Error(last + " (busy, retried)");
}

// Cloudflare Workers AI — runs on the account's AI binding, no external key, free daily allocation.
async function callWorkersAI(env, { model, input, jsonOut }) {
  if (!env.AI) throw new Error("Workers AI binding missing");
  const content = input + (jsonOut ? "\nReturn ONLY valid JSON, nothing else." : "");
  const out = await env.AI.run(model, { messages: [{ role: "user", content }] });
  const resp = out && (out.response ?? out.result ?? out.output_text);
  if (typeof resp === "string") return resp;
  if (resp != null) return JSON.stringify(resp);
  return typeof out === "string" ? out : JSON.stringify(out || "");
}

// OpenRouter — one key, 200+ models (OpenAI-compatible).
async function callOpenRouter(env, { model, input, jsonOut }) {
  const body = { model, messages: [{ role: "user", content: input }] };
  if (jsonOut) body.response_format = { type: "json_object" };
  let last = "";
  for (let i = 0; i < 4; i++) {
    const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: "Bearer " + env.OPENROUTER_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if ((r.status === 503 || r.status === 429) && i < 3) { last = "OpenRouter " + r.status; await new Promise((s) => setTimeout(s, 1200 * (i + 1))); continue; }
    if (!r.ok) throw new Error("OpenRouter " + r.status + ": " + (await r.text()).slice(0, 300));
    const data = await r.json();
    return data.choices?.[0]?.message?.content || "";
  }
  throw new Error(last + " (busy, retried)");
}

async function gen(env, { role, input, web = false, jsonOut = false }) {
  const model = modelFor(env, role);
  switch (provider(env)) {
    case "openai": return callOpenAI(env, { model, input, web, jsonOut });
    case "workersai": return callWorkersAI(env, { model, input, jsonOut });
    case "openrouter": return callOpenRouter(env, { model, input, jsonOut });
    default: return callGemini(env, { model, input, web, jsonOut });
  }
}

// --- pipeline ------------------------------------------------------------
// Actually read the business's website so the check reflects what it really does.
async function fetchSite(domain) {
  if (!domain) return "";
  let url = domain.trim();
  if (!/^https?:\/\//i.test(url)) url = "https://" + url;
  try {
    const r = await fetch(url, { headers: { "User-Agent": "CitedBot/1.0 (+https://mycapitalcalc.com)" } });
    if (!r.ok) return "";
    let html = await r.text();
    html = html.replace(/<script[\s\S]*?<\/script>/gi, " ").replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/gi, " ").replace(/\s+/g, " ").trim();
    return html.slice(0, 1800);
  } catch (_) { return ""; }
}

async function planCheck(env, { business, domain, area, n, siteText }) {
  const out = await gen(env, {
    role: "judge", jsonOut: true,
    input: `A business: name "${business}", website ${domain || "(none)"}, area ${area || "(unspecified)"}.${siteText ? ` Website content: """${siteText}"""` : ""} 1) Identify its category (short, Hebrew), based on the website content if given. 2) Write ${n} natural questions a customer would ask an AI assistant to get a recommendation in that category${area ? " in " + area : ""}, in Hebrew, varied (general, price, urgency, niche). Return JSON only: {"category":"...","questions":["...","..."]}`,
  });
  const p = parseJSON(out) || {};
  const category = p.category || business;
  let qs = Array.isArray(p.questions) ? p.questions.filter((x) => typeof x === "string" && x.trim()) : [];
  if (!qs.length) {
    const loc = area ? " " + area : "";
    qs = [`${category} מומלץ${loc}`, `הכי טוב ${category}${loc}`, `${category} מומלץ לעסק`, `איך בוחרים ${category}`, `${category} אמין${loc}`];
  }
  return { category, questions: qs.slice(0, n) };
}

// Ask the engine as an end user would. Try with web search; if that fails, fall back without it.
async function askEngine(env, question) {
  try { return await gen(env, { role: "engine", input: question, web: true }); }
  catch (_) { return await gen(env, { role: "engine", input: question, web: false }); }
}

async function judge(env, { business, question, answer }) {
  const out = await gen(env, {
    role: "judge", jsonOut: true,
    input: `Question: ${question}\n\nAI answer:\n${answer}\n\nIs the business "${business}" mentioned? Return JSON only: {"mentioned":true|false,"rank":<1-based position among businesses named, or null>,"competitors":["<other business names>"]}`,
  });
  const p = parseJSON(out);
  if (p && typeof p.mentioned === "boolean") {
    return { mentioned: p.mentioned, rank: p.rank ?? null, competitors: Array.isArray(p.competitors) ? p.competitors.slice(0, 8) : [] };
  }
  // fallback when the model didn't return clean JSON: substring check on the answer
  const mentioned = typeof answer === "string" && business && answer.toLowerCase().includes(business.toLowerCase());
  return { mentioned: !!mentioned, rank: null, competitors: [] };
}

async function genAdvice(env, { business, category, results, competitors }) {
  const missed = results.filter((x) => !x.mentioned).map((x) => x.question);
  const comps = competitors.map((c) => c.name).join(", ");
  const out = await gen(env, {
    role: "judge", jsonOut: true,
    input: `You are a GEO (AI-visibility) consultant. The business "${business}" (category: ${category}) was NOT mentioned by the AI in these customer questions: ${JSON.stringify(missed)}. Competitors that WERE mentioned: ${comps || "(none)"}. Give 3-4 concrete, practical, specific recommendations IN HEBREW for how this business can get recommended by AI engines. Avoid generic fluff. Return JSON only: {"advice":["...","..."]}`,
  });
  const p = parseJSON(out);
  return p && Array.isArray(p.advice) ? p.advice.slice(0, 4) : [];
}

async function runCheck(env, { business, domain, area, category }) {
  const n = Number(env.N_QUESTIONS || D.N_QUESTIONS);
  const siteText = await fetchSite(domain);
  const plan = await planCheck(env, { business, domain, area, n, siteText });
  if (!category) category = plan.category;
  const questions = plan.questions;
  if (!questions.length) throw new Error("could not generate questions");

  const results = [];
  const comp = {};
  let mentions = 0, answered = 0, lastErr = "";
  for (const q of questions) {
    try {
      const answer = await askEngine(env, q);
      const v = await judge(env, { business, question: q, answer });
      answered++;
      if (v.mentioned) mentions++;
      for (const c of v.competitors) comp[c] = (comp[c] || 0) + 1;
      results.push({ question: q, mentioned: v.mentioned, rank: v.rank, competitors: v.competitors });
    } catch (e) { lastErr = String((e && e.message) || e); }
  }
  if (!answered) throw new Error("all queries failed: " + lastErr);
  const competitors = Object.entries(comp).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([name, hits]) => ({ name, share: Math.round((hits / answered) * 100) }));
  // Curated, reliable Hebrew advice (the small free model's Hebrew is weak, so we don't use its text).
  const advice = [
    "פרסמו באתר דף שאלות-תשובות ברור על התחום שלכם — זה מה שמנועי ה-AI הכי אוהבים לצטט.",
    "חזקו נוכחות בביקורות ובדירוגים (גוגל, אתרי תחום מובילים) — ה-AI שואב משם את ההמלצות.",
    competitors.length
      ? `המתחרה ${competitors[0].name} מופיע כי הוא נוכח יותר במקורות האלה — סגרו את הפער.`
      : "ודאו ששם, כתובת וטלפון עקביים בכל הרשת — כך ה-AI מזהה אתכם כישות אחת.",
    "עדכנו את עמוד הבית בשפה ברורה שעונה בדיוק על מה שלקוחות שואלים בתחום שלכם.",
  ];
  return {
    business, category, area: area || null,
    engine: provider(env) === "openai" ? "ChatGPT (OpenAI)" : provider(env) === "workersai" ? "Cloudflare AI (Llama)" : provider(env) === "openrouter" ? "OpenRouter" : "Gemini (Google)",
    model: modelFor(env, "engine"),
    checked_at: new Date().toISOString(),
    score: Math.round((mentions / answered) * 100),
    mentioned: mentions, total: answered,
    questions: results, competitors, advice,
    site_read: !!siteText,
    note: "Real check — each result comes from a live query.",
  };
}

function keyMissing(env) {
  switch (provider(env)) {
    case "openai": return !env.OPENAI_API_KEY;
    case "openrouter": return !env.OPENROUTER_API_KEY;
    case "workersai": return !env.AI; // a binding, not a key
    default: return !env.GEMINI_API_KEY;
  }
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return json({ ok: true, version: "v3", provider: provider(env), model: modelFor(env, "engine"), configured: !keyMissing(env) }, env);
    if (url.pathname === "/api/models") {
      if (keyMissing(env)) return json({ error: "no key" }, env, 500);
      try {
        const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${env.GEMINI_API_KEY}`);
        const d = await r.json();
        const models = (d.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent")).map((m) => (m.name || "").replace("models/", ""));
        return json({ count: models.length, models }, env);
      } catch (e) { return json({ error: String((e && e.message) || e) }, env, 502); }
    }
    if (url.pathname === "/api/check" && request.method === "POST") {
      if (keyMissing(env)) return json({ error: `server not configured (missing key for provider '${provider(env)}')` }, env, 500);
      let b;
      try { b = await request.json(); } catch (_) { return json({ error: "invalid JSON body" }, env, 400); }
      const business = (b.business || "").toString().trim();
      if (!business) return json({ error: "business is required" }, env, 400);
      try {
        return json(await runCheck(env, {
          business,
          domain: (b.domain || "").toString().trim(),
          area: (b.area || "").toString().trim(),
          category: (b.category || "").toString().trim(),
        }), env);
      } catch (e) {
        return json({ error: String((e && e.message) || e) }, env, 502);
      }
    }
    return json({ error: "not found" }, env, 404);
  },
};
