# Cited — Backlog (prioritized)

> Not 1,000 tasks. A padded list is noise. This is the real, prioritized backlog across all
> systems. P0 = do before launch / blocks revenue. P1 = soon after first customers. P2 = later.
> Items marked ✅ were implemented in the "improve-systems" PR. Items marked 🔒 need a decision
> from the owner (payment, domain, niche) before they can be done.

---

## A. Public site (mycapitalcalc.com)

### P0
- ✅ Replace wealth-calc landing with Cited (checker, lead capture, GEO content).
- ✅ FAQ schema (JSON-LD), broadened keywords, HE/EN toggle, accessibility, privacy/terms.
- ✅ robots.txt welcoming AI crawlers (GPTBot, ClaudeBot, PerplexityBot, Google-Extended).
- ✅ sitemap.xml + hreflang.
- ✅ llms.txt describing the product for AI engines.
- 🔒 Wire the email capture to a real backend (needs a choice: Formspree / Google Form / Mailchimp / own endpoint).
- 🔒 Decide final domain — mycapitalcalc.com reads as a wealth calculator, not an AI tool.
- Add a real OG share image (1200×630) so links preview well in WhatsApp/FB.
- Add favicon + apple-touch-icon.
- Add a 404.html.

### P1
- Replace the demo score with a real check (calls the backend engine — see section C).
- Add social proof section (first testimonials once there are customers).
- Add a clear pricing section once payment is decided.
- Cookie-consent banner for EU visitors (if targeting EU).
- Lighthouse pass: performance, SEO, best-practices, a11y ≥ 95.
- Self-host fonts to remove third-party font request (privacy + speed).
- Add Plausible/GA4 analytics to measure checker→email conversion.

### P2
- Per-industry landing pages (dentists, lawyers, restaurants) — each ranks for its niche.
- Blog with "we tested X Israeli brands in AI" data posts (earns backlinks + AI citations).
- English (US) variant as its own page for the US market.

---

## B. Cited dashboard (paid product)

### P1
- Turn the prototype dashboard into the authenticated customer view.
- Onboarding: business name, category, alias list, 10–20 prompts.
- Scheduled weekly re-check per customer.
- Drill-down: show the actual AI answer with brand + competitors highlighted and cited sources.
- Share-of-voice over time (real data).
- 🔒 Billing integration (Paddle/Freemius) — needs payment decision.

### P2
- White-label mode for agencies (their logo on client reports).
- PDF export of the report (client-ready).
- Email digest / alerts when visibility drops.
- Multi-client view for agencies.

---

## C. GEO engine (the backend that queries AI)

### P1
- Adapter per engine: ChatGPT (Responses API + web_search), Perplexity (Sonar), Gemini (grounding, free quota), Claude (web search), Google AI Overviews (DataForSEO).
- Normalizer → common {answer, citations[]} shape.
- Mention detection: fuzzy match + LLM-as-judge (brand mentioned? cited vs mention-only? rank? competitors?).
- Run each prompt 3× → report rates, not booleans.
- Store runs in Postgres (Supabase) with model + timestamp on every run.
- Queue + retries (Inngest/Trigger.dev) with per-provider concurrency caps.

### P2
- Cost controls: cheap model tiers, configurable frequency/engine-count per plan.
- Prompt auto-generation from a business category (one LLM call).
- Real-UI ChatGPT scrape (DataForSEO) as a premium accuracy tier.

---

## D. Automation (toward low-touch acquisition)

### P1
- Free-checker → auto-email the full report (no manual step).
- Auto-generate the per-business report from the engine output.
- AI chat widget on the site to answer prospect questions 24/7.
- Auto-schedule a call/booking link for interested leads.

### P2
- Drip email sequence for leads who didn't convert.
- Auto-publish a weekly "AI visibility index" data post (self-marketing).
- Note: full "zero-touch" sales is unrealistic for the first customers; automate after proof.

---

## E. Growth / go-to-market

### P0
- 🔒 Pick the first niche (lawyers / clinics / SMBs) — shapes all copy.
- 🔒 Open עוסק פטור + a payment method (PayBox/Bit; Paddle for subscriptions).

### P1
- Facebook-group post + WhatsApp message templates (per niche).
- Run 5 free manual audits in the niche → convert to paid.
- Outreach list of 20 prospects with the free-audit hook.
- LinkedIn presence + direct outreach for agencies.

### P2
- Original data report for press/backlinks.
- Referral incentive for happy customers.

---

## F. Other assets (reuse / tidy)

- NEWS-IQ repo — decide: fold into Cited (news verification could feed GEO data) or keep separate.
- market-research repo — becomes the research knowledge base.
- wealth-advisor repo — decide keep or archive.
- Consolidate under one brand + one domain once chosen.

---

## G. Compliance / security (as the product grows)

### P1
- When a backend exists: store emails encrypted, add a privacy/data-deletion flow.
- Terms + privacy reviewed for Israeli Privacy Protection Law + (if US/EU) CCPA/GDPR.
- Rate-limit the public checker to prevent abuse of paid API calls.
- Secrets in environment variables, never in the repo (currently clean — keep it that way).

### P2
- Accessibility audit to WCAG 2.2 AA.
- Uptime monitoring + error logging.
