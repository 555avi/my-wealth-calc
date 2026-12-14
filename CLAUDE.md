# CLAUDE.md — TopAnswer

Read `docs/PROJECT_PROTOCOL.md` first: it is the single source of truth (product, tiers, architecture,
API, secrets, decisions log, pending founder actions, planned ideas).

Standing rules:
- After every change to code, pricing, decisions or plans, update `docs/PROJECT_PROTOCOL.md`
  (decisions log + the relevant section) in the same commit.
- Answer the founder in simple Hebrew, one clear action at a time, with a completion condition.
- No spending, sign-ups or publishing without the founder's explicit approval. Prefer free tools.
- Never put keys in code or chat. Secrets live in Cloudflare (worker cited-engine) or GitHub secrets.
- The free check must never call a paid API (it runs in freeEnv). Paid work only via /api/report.
- Monthly monitoring can only start from a full report (enforced in monitor_add).
- Honesty: no promised results, never present demo data as real, never bypass a site's bot protection.
- Test locally with mocked fetch + SQLite D1 before pushing; check /api/health after deploy.
