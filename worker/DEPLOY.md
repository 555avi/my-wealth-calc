# Cited engine — deploy (Cloudflare Worker)

Real AI-visibility check. Runs on Cloudflare Workers (free tier), same stack as NEWS-IQ.

## One-time
1. Install wrangler: `npm i -g wrangler` and `wrangler login`.
2. Set your OpenAI key as a secret (NOT in the repo):
   `wrangler secret put OPENAI_API_KEY`
3. In `wrangler.jsonc`, set `ENGINE_MODEL` / `JUDGE_MODEL` to models your key can access.

## Deploy
`wrangler deploy`  → gives a URL like https://cited-engine.<you>.workers.dev

## Test
- Health: `curl https://cited-engine.<you>.workers.dev/api/health`
- Check:
  `curl -X POST https://cited-engine.<you>.workers.dev/api/check -H "Content-Type: application/json" --data '{"business":"מרפאת שיניים אורתופ","domain":"example.co.il","area":"חיפה"}'`

## Wire the site to it
In the site's checker, POST to `/api/check` and render the returned `score`, `competitors`, `questions`.

## Honest notes
- This code was written but NOT executed in the build sandbox (it can't reach external APIs).
  Validate it on your first `wrangler deploy` — the logic is complete; expect to adjust the
  model names to whatever your account actually has.
- MVP = one engine (OpenAI), 5 questions, 1 run. Add Claude/Gemini/Perplexity as more adapters.
- Cost is per query — keep N_QUESTIONS modest while testing.
