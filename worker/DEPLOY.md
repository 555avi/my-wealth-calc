# Cited engine — deploy (Cloudflare Worker)

Real AI-visibility check. Free stack (Cloudflare Workers), same as NEWS-IQ.
Two providers — start FREE with Gemini, flip to OpenAI later by changing one setting.

## Provider A — Gemini (FREE, default)
1. Get a free API key at Google AI Studio: https://aistudio.google.com/apikey
2. Install wrangler + log in: `npm i -g wrangler` then `wrangler login`
3. Set the key as a secret (never in the repo): `wrangler secret put GEMINI_API_KEY`
4. `wrangler deploy`  → URL like https://cited-engine.<you>.workers.dev
5. Test: `curl https://cited-engine.<you>.workers.dev/api/health`

## Provider B — OpenAI (paid, ready)
Already wired. To switch:
1. `wrangler secret put OPENAI_API_KEY`
2. In `wrangler.jsonc` set `"PROVIDER": "openai"` (and OPENAI_*_MODEL to models your key has)
3. `wrangler deploy`

## Check (either provider)
`curl -X POST https://cited-engine.<you>.workers.dev/api/check -H "Content-Type: application/json" --data '{"business":"מרפאת שיניים אורתופ","domain":"example.co.il","area":"חיפה"}'`

## Honest notes
- Not executed in the build sandbox (no external network there). Validate on first deploy;
  adjust model names to whatever your account actually has.
- Gemini grounding is free up to a daily quota — plenty for first tests. MVP: 1 engine, 5 questions, 1 run.

## Providers (switch with PROVIDER)
- `gemini`     — Google AI Studio, free. Secret: GEMINI_API_KEY. (Currently 503-prone on flash-lite.)
- `workersai`  — Cloudflare Workers AI. NO external key — uses the `ai` binding, free 10k neurons/day. Recommended default once deploy works (avoids the Gemini 503).
- `openrouter` — one key, 200+ models incl. free open ones. Secret: OPENROUTER_API_KEY. Model e.g. `meta-llama/llama-3.3-70b-instruct:free`.
- `openai`     — paid. Secret: OPENAI_API_KEY.

To use Workers AI: set `"PROVIDER": "workersai"` in wrangler.jsonc (the `ai` binding is already declared) and deploy. No secret needed.
To use OpenRouter: `wrangler secret put OPENROUTER_API_KEY`, set `"PROVIDER": "openrouter"`, deploy.

## Next: store searches (sellable dataset) — Cloudflare D1
Plan (free, native): `wrangler d1 create cited-db`, add a `d1_databases` binding, create a `checks` table,
and INSERT each result in runCheck. Expose an aggregate /api/stats. Not yet wired — needs the deploy path working.
