# TopAnswer — נראוּת AI לעסקים בישראל

בודק אם ChatGPT, Claude, Gemini, Perplexity ו-Grok מכירים וממליצים על עסק, ונותן תיקונים ותוכן מוכן.

הכול על המוצר, המבנה, ההחלטות והצעדים הבאים: [docs/PROJECT_PROTOCOL.md](docs/PROJECT_PROTOCOL.md).

- אתר: GitHub Pages (`index.html` ועמודים נוספים), דומיין ב-`CNAME`.
- שרת: Cloudflare Worker (`worker/index.js`, הגדרות ב-`wrangler.jsonc`), נפרס אוטומטית מ-main.
- `tools/build_geo_pages.js` — בונה את עמודי התחומים תחת `geo/`.
