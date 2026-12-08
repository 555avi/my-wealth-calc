// Cited — AI visibility engine (Cloudflare Worker)
// Real check: given a business + domain + area, detect the category, generate the questions
// customers actually ask, query an AI engine (OpenAI with web search), and detect whether the
// business is mentioned vs competitors. Returns real data — every number comes from a live query.
//
// Secrets (set with `wrangler secret put NAME`, never committed):
//   OPENAI_API_KEY   — required
// Vars (optional, in wrangler.jsonc or env):
//   ENGINE_MODEL     — answer model (default below)
//   JUDGE_MODEL      — cheap model that scores each answer (default below)
//   ALLOW_ORIGIN     — CORS origin (default https://mycapitalcalc.com)
//
// MVP scope: one engine (OpenAI), 5 questions, 1 run each. Structured so more engines
// (Claude, Gemini, Perplexity, Google AI via DataForSEO) slot in as more adapters later.

const DEFAULTS = {
  ENGINE_MODEL: "gpt-5.1",      // set ENGINE_MODEL to the current model you have access to
  JUDGE_MODEL: "gpt-5-mini",    // a cheap model for the judge pass
  ALLOW_ORIGIN: "https://mycapitalcalc.com",
  N_QUESTIONS: 5,
};

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOW_ORIGIN || DEFAULTS.ALLOW_ORIGIN,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  };
}
function json(body, env, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...cors(env) },
  });
}

// --- OpenAI Responses API helpers ---------------------------------------
async function openai(env, { model, input, web = false, jsonOut = false }) {
  const payload = { model, input };
  if (web) payload.tools = [{ type: "web_search" }];
  if (jsonOut) payload.text = { format: { type: "json_object" } };
  const r = await fetch("https://api.openai.com/v1/responses", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.OPENAI_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!r.ok) throw new Error("OpenAI " + r.status + ": " + (await r.text()).slice(0, 300));
  const data = await r.json();
  // Responses API: prefer output_text; fall back to walking the output array.
  if (typeof data.output_text === "string" && data.output_text) return data.output_text;
  let txt = "";
  for (const item of data.output || []) {
    for (const c of item.content || []) if (c.type === "output_text") txt += c.text;
  }
  return txt;
}

function parseJSON(s) {
  try { return JSON.parse(s); } catch (_) {}
  const m = s && s.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (_) {} }
  return null;
}

// --- pipeline steps ------------------------------------------------------
async function detectCategory(env, { business, domain, area }) {
  const hint = `Business name: ${business}\nWebsite: ${domain || "(none)"}\nArea: ${area || "(unspecified)"}`;
  const out = await openai(env, {
    model: env.JUDGE_MODEL || DEFAULTS.JUDGE_MODEL,
    input: `You classify a business for market research. Based on the details, return JSON only: {"category":"<short category in Hebrew>","category_en":"<short category in English>"}. Details:\n${hint}`,
    jsonOut: true,
  });
  const p = parseJSON(out) || {};
  return { category: p.category || business, category_en: p.category_en || business };
}

async function genQuestions(env, { category, area, n }) {
  const out = await openai(env, {
    model: env.JUDGE_MODEL || DEFAULTS.JUDGE_MODEL,
    input: `A customer looking for a business in the category "${category}"${area ? " in " + area : ""} asks an AI assistant for a recommendation. Write ${n} natural questions they would ask, in Hebrew, varied (general, price, urgency, niche). Return JSON only: {"questions":["...","..."]}`,
    jsonOut: true,
  });
  const p = parseJSON(out);
  return (p && Array.isArray(p.questions) ? p.questions : []).slice(0, n);
}

async function askEngine(env, question) {
  // The real query: answer as the assistant would for an end user, with web search on.
  return openai(env, {
    model: env.ENGINE_MODEL || DEFAULTS.ENGINE_MODEL,
    input: question,
    web: true,
  });
}

async function judge(env, { business, question, answer }) {
  const out = await openai(env, {
    model: env.JUDGE_MODEL || DEFAULTS.JUDGE_MODEL,
    input:
      `Question asked: ${question}\n\nAI answer:\n${answer}\n\n` +
      `Is the business "${business}" mentioned in the answer? Return JSON only: ` +
      `{"mentioned":true|false,"rank":<1-based position among businesses named, or null>,` +
      `"competitors":["<other business names mentioned>"]}`,
    jsonOut: true,
  });
  const p = parseJSON(out) || {};
  return {
    mentioned: !!p.mentioned,
    rank: p.rank ?? null,
    competitors: Array.isArray(p.competitors) ? p.competitors.slice(0, 8) : [],
  };
}

async function runCheck(env, { business, domain, area, category }) {
  if (!category) {
    const det = await detectCategory(env, { business, domain, area });
    category = det.category;
  }
  const n = Number(env.N_QUESTIONS || DEFAULTS.N_QUESTIONS);
  const questions = await genQuestions(env, { category, area, n });
  if (!questions.length) throw new Error("could not generate questions");

  const results = [];
  const compCount = {};
  let mentions = 0;
  for (const q of questions) {
    const answer = await askEngine(env, q);
    const v = await judge(env, { business, question: q, answer });
    if (v.mentioned) mentions++;
    for (const c of v.competitors) compCount[c] = (compCount[c] || 0) + 1;
    results.push({ question: q, mentioned: v.mentioned, rank: v.rank, competitors: v.competitors });
  }
  const score = Math.round((mentions / questions.length) * 100);
  const competitors = Object.entries(compCount)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, hits]) => ({ name, share: Math.round((hits / questions.length) * 100) }));

  return {
    business, category, area: area || null,
    engine: "ChatGPT (OpenAI)",
    model: env.ENGINE_MODEL || DEFAULTS.ENGINE_MODEL,
    checked_at: new Date().toISOString(),
    score, mentioned: mentions, total: questions.length,
    questions: results, competitors,
    note: "Real check — each result comes from a live query. One engine, one run (MVP).",
  };
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") return new Response(null, { headers: cors(env) });
    const url = new URL(request.url);
    if (url.pathname === "/api/check" && request.method === "POST") {
      if (!env.OPENAI_API_KEY) return json({ error: "server not configured (missing OPENAI_API_KEY)" }, env, 500);
      let body;
      try { body = await request.json(); } catch (_) { return json({ error: "invalid JSON body" }, env, 400); }
      const business = (body.business || "").toString().trim();
      if (!business) return json({ error: "business is required" }, env, 400);
      try {
        const out = await runCheck(env, {
          business,
          domain: (body.domain || "").toString().trim(),
          area: (body.area || "").toString().trim(),
          category: (body.category || "").toString().trim(),
        });
        return json(out, env);
      } catch (e) {
        return json({ error: String(e && e.message || e) }, env, 502);
      }
    }
    if (url.pathname === "/api/health") return json({ ok: true, configured: !!env.OPENAI_API_KEY }, env);
    return json({ error: "not found" }, env, 404);
  },
};
