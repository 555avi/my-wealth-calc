#!/usr/bin/env node
// Builds category landing pages under /geo/<slug>.html for TopAnswer.
// Each page: real Hebrew content for that field, FAQ + breadcrumb schema, a CTA to the
// free checker, and internal links to the other category pages. Run: node tools/build_geo_pages.js
const fs = require("fs");
const path = require("path");

const SITE = "https://topanswerai.com";
const OUT = path.join(__dirname, "..", "geo");

// Each category has genuinely distinct content so the pages are useful, not thin doorways.
const CATS = [
  {
    slug: "accountants", name: "רואי חשבון", nameOne: "רואה החשבון", of: "של רואה חשבון",
    lead: "לקוחות עסקיים מחפשים רואה חשבון דרך ChatGPT ו-Gemini — ושואלים 'איזה רואה חשבון מומלץ לעסק קטן?'. מי שה-AI מזכיר, מקבל את הפנייה. מי שלא, פשוט לא קיים עבור הלקוח.",
    why: "בתחום הראיית חשבון האמון הוא הכול, וההמלצה הראשונה שלקוח מקבל מה-AI מעצבת את כל ההחלטה. רואה חשבון שמופיע בתשובות ה-AI נתפס כמוביל בתחום — עוד לפני הפגישה הראשונה.",
    qs: ["רואה חשבון מומלץ לעסק קטן", "כמה עולה רואה חשבון לעצמאי", "איך בוחרים רואה חשבון אמין"],
    faq: [
      ["למה חשוב לרואה חשבון להופיע בתשובות AI?", "כי יותר ויותר בעלי עסקים שואלים את ה-AI במקום לחפש בגוגל. אם ה-AI לא מזכיר אתכם כשמבקשים המלצה, הלקוח פונה למי שכן מוזכר."],
      ["מה הכי משפיע על נראוּת של משרד ראיית חשבון ב-AI?", "תוכן ברור באתר שעונה על שאלות לקוחות, ביקורות אמיתיות, ונוכחות עקבית במקורות שה-AI סומך עליהם. בדיקת TopAnswer מראה בדיוק איפה אתם עומדים."],
      ["כמה זמן לוקח לשפר נראוּת AI?", "זה נבנה על פני שבועות — ה-AI צריך לסרוק מחדש את המקורות. ככל שמתחילים מוקדם, כך תופסים את המקום לפני המתחרים."],
    ],
  },
  {
    slug: "plumbers", name: "אינסטלטורים", nameOne: "האינסטלטור", of: "של אינסטלטור",
    lead: "כשיש נזילה או סתימה, לקוחות שואלים את ה-AI 'אינסטלטור דחוף באזור שלי' — ופועלים לפי השם הראשון שמקבלים. בתחום דחוף כמו אינסטלציה, מי שה-AI ממליץ עליו מקבל את העבודה עכשיו.",
    why: "אינסטלציה היא שירות דחוף ומקומי. לקוח במצוקה לא משווה עשר הצעות — הוא מתקשר לראשון שה-AI נותן. נראוּת AI טובה כאן מתורגמת ישירות לקריאות שירות.",
    qs: ["אינסטלטור מומלץ בתל אביב", "אינסטלטור דחוף 24 שעות", "כמה עולה לפתוח סתימה"],
    faq: [
      ["איך אינסטלטור מופיע בהמלצות של ChatGPT?", "ה-AI שואב ממקורות מקומיים, ביקורות ודירוגים ותוכן ברור על אזור השירות והשירותים. מי שנוכח שם — מומלץ."],
      ["האזור שלי משפיע על הבדיקה?", "כן. הוסיפו את אזור השירות בבדיקה, וה-AI נבדק מול שאלות מקומיות אמיתיות כמו שלקוחות שואלים."],
      ["אין לי אתר — זה בעיה?", "אפשר להתחיל בלי אתר, אבל אתר או דף נחיתה ברור מאיץ מאוד את הנראוּת. הבדיקה תראה לכם איפה הפער."],
    ],
  },
  {
    slug: "lawyers", name: "עורכי דין", nameOne: "עורך הדין", of: "של עורך דין",
    lead: "לקוחות שואלים את ה-AI 'עורך דין לדיני עבודה מומלץ' או 'עו\"ד גירושין באזור'. ההמלצה הראשונה שה-AI נותן היא לרוב זו שאליה פונים. עורך דין שלא מופיע — מפסיד תיקים עוד לפני השיחה.",
    why: "בתחום המשפטי הלקוח מחפש סמכות ואמון. הופעה בתשובות ה-AI כמומלץ בתחום ספציפי (עבודה, נדל\"ן, גירושין) ממצבת את עורך הדין כמוביל, ומביאה פניות איכותיות יותר.",
    qs: ["עורך דין דיני עבודה מומלץ", "עו\"ד נדל\"ן באזור המרכז", "כמה עולה ייעוץ משפטי ראשוני"],
    faq: [
      ["למה נראוּת AI חשובה לעורכי דין?", "כי הלקוחות עברו לשאול AI לפני שהם בוחרים. אם אתם לא בתשובה, אתם לא ברשימת המועמדים של הלקוח."],
      ["אפשר לבדוק נראוּת לתחום התמחות מסוים?", "כן — הזינו את שם המשרד ותחום ההתמחות, והבדיקה תראה אם ה-AI ממליץ עליכם בדיוק בתחום הזה."],
      ["מה עושים אם מתחרה מופיע ואנחנו לא?", "הבדיקה מראה מי המתחרה ולמה הוא מוזכר. משם בונים תוכן ונוכחות שסוגרים את הפער."],
    ],
  },
  {
    slug: "dentists", name: "רופאי שיניים", nameOne: "רופא השיניים", of: "של מרפאת שיניים",
    lead: "לקוחות שואלים את ה-AI 'רופא שיניים מומלץ באזור' או 'השתלות שיניים במחיר הוגן'. בתחום רפואי-צרכני כמו זה, ההמלצה של ה-AI מכוונת מטופלים חדשים ישירות למרפאה שמוזכרת.",
    why: "מרפאת שיניים חיה ממטופלים חדשים מקומיים. כשה-AI ממליץ עליכם בשאלות על השתלות, יישור או טיפול שורש, אתם מקבלים זרם פניות קבוע — בלי לשלם על כל קליק.",
    qs: ["רופא שיניים מומלץ באזור", "כמה עולה השתלת שן", "מרפאת שיניים עם מימון"],
    faq: [
      ["איך מרפאת שיניים מופיעה בהמלצות AI?", "דרך תוכן ברור על הטיפולים והאזור, ביקורות מטופלים, ונוכחות עקבית. TopAnswer מראה אילו שאלות כבר מזכירות אתכם ואילו לא."],
      ["הבדיקה מתאימה גם למרפאה קטנה?", "בהחלט — דווקא מרפאות קטנות מרוויחות הכי הרבה, כי רובן עדיין לא עובדות על נראוּת AI."],
      ["מה ההבדל בין נראוּת AI ל-SEO רגיל?", "SEO זה להופיע בגוגל. נראוּת AI זה להיות בתשובה שה-AI נותן ישירות — וזה המקום שאליו הלקוחות עוברים."],
    ],
  },
  {
    slug: "garages", name: "מוסכים", nameOne: "המוסך", of: "של מוסך",
    lead: "כשהרכב מתקלקל, לקוחות שואלים את ה-AI 'מוסך מומלץ לרכב שלי באזור'. בתחום דחוף ומבוסס-אמון, מי שה-AI ממליץ עליו מקבל את הרכב למוסך — והלקוח חוזר.",
    why: "מוסך חי מלקוחות חוזרים והמלצות. הופעה בתשובות ה-AI על תקלות, טיפולים ומחירים מביאה לקוחות חדשים בדיוק ברגע שהם מחפשים — וזה הרגע שקובע.",
    qs: ["מוסך מומלץ באזור", "כמה עולה טיפול לרכב", "מוסך אמין שלא מנפח מחירים"],
    faq: [
      ["איך מוסך מופיע בהמלצות של ChatGPT?", "דרך תוכן על סוגי הרכבים והשירותים, ביקורות אמיתיות, ואזור שירות ברור. מי שנוכח במקורות האלה — מומלץ."],
      ["כדאי להוסיף את האזור בבדיקה?", "כן, זה חשוב. מוסך הוא שירות מקומי, והבדיקה תבדוק מול שאלות מקומיות כמו שלקוחות שואלים."],
      ["אין לנו הרבה ביקורות — להתחיל בכל זאת?", "כן. הבדיקה תראה בדיוק מאיפה הפער מתחיל, וביקורות הן אחד הצעדים הראשונים לשיפור."],
    ],
  },
  {
    slug: "restaurants", name: "מסעדות", nameOne: "המסעדה", of: "של מסעדה",
    lead: "סועדים שואלים את ה-AI 'מסעדה טובה לארוחת ערב באזור' או 'מקום רומנטי לדייט'. ההמלצה של ה-AI מכוונת סועדים חדשים ישירות — ומסעדה שלא מוזכרת פשוט לא עולה לשיקול.",
    why: "בתחום המסעדנות ההחלטה מהירה ומבוססת המלצה. הופעה בתשובות ה-AI על סוג המטבח, האזור וסוג האירוע מביאה שולחנות מלאים — בלי לשלם עמלה לאפליקציה.",
    qs: ["מסעדה מומלצת לארוחת ערב באזור", "מקום טוב לדייט", "מסעדה כשרה עם אווירה"],
    faq: [
      ["איך מסעדה מופיעה בהמלצות AI?", "דרך תוכן ברור על המטבח, האזור וסוג החוויה, ביקורות סועדים, ונוכחות עקבית. TopAnswer מראה אילו שאלות כבר מזכירות אתכם."],
      ["הבדיקה בודקת לפי סוג מטבח?", "כן — הזינו את שם המסעדה והתחום, והבדיקה מריצה את השאלות שסועדים באמת שואלים את ה-AI."],
      ["יש לנו עמוד באפליקציות אוכל — זה מספיק?", "זה עוזר, אבל ה-AI שואב ממגוון מקורות. הבדיקה תראה אם זה מתורגם להמלצה בפועל."],
    ],
  },
];

const css = `*{box-sizing:border-box;margin:0;padding:0}html{scroll-behavior:smooth}
body{background:#0b0e14;color:#e6ebf5;font-family:'Heebo',Inter,-apple-system,"Segoe UI",Arial,sans-serif;line-height:1.7;padding:22px;max-width:760px;margin:0 auto}
a{color:#5b8cff}.topbar{display:flex;align-items:center;gap:10px;margin-bottom:24px}
.logo{width:32px;height:32px;border-radius:9px;background:linear-gradient(135deg,#5b8cff,#9a5bff);display:flex;align-items:center;justify-content:center;font-weight:800;color:#fff;text-decoration:none}
.brand b{font-size:20px}.brand{display:flex;align-items:center;gap:9px;text-decoration:none;color:#e6ebf5}
h1{font-size:25px;line-height:1.25;margin-bottom:14px}.hl{color:#5b8cff}
.sub{color:#8a97ad;font-size:15px;margin-bottom:22px}
.box{background:#131824;border:1px solid #232c3d;border-radius:14px;padding:18px;margin-bottom:16px}
.box h2{font-size:17px;margin-bottom:8px}.box p{font-size:14.5px;color:#cdd5e4}
ul{margin:6px 18px 0}li{font-size:14.5px;color:#cdd5e4;margin-bottom:5px}
.cta{display:block;text-align:center;background:#5b8cff;color:#fff;text-decoration:none;font-weight:700;font-size:16px;border-radius:11px;padding:15px;margin:20px 0}
.cta:hover{filter:brightness(1.1)}
.faq-item{padding:13px 0;border-bottom:1px solid #232c3d}.faq-item:last-child{border-bottom:none}
.q{font-weight:700;margin-bottom:5px}.faq-item p{font-size:14px;color:#cdd5e4}
.more{font-size:13px;color:#8a97ad;margin-top:8px;line-height:2}
footer{color:#8a97ad;font-size:12px;text-align:center;margin-top:26px;line-height:1.9}
footer a{color:#8a97ad}`;

function faqSchema(c) {
  const mainEntity = c.faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } }));
  return JSON.stringify({ "@context": "https://schema.org", "@type": "FAQPage", mainEntity });
}
function breadcrumb(c) {
  return JSON.stringify({
    "@context": "https://schema.org", "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "TopAnswer", item: SITE + "/" },
      { "@type": "ListItem", position: 2, name: "נראוּת AI ל" + c.name, item: `${SITE}/geo/${c.slug}.html` },
    ],
  });
}

function page(c, all) {
  const others = all.filter((x) => x.slug !== c.slug)
    .map((x) => `<a href="/geo/${x.slug}.html">נראוּת AI ל${x.name}</a>`).join(" · ");
  const title = `נראוּת AI ל${c.name} — האם ה-AI ממליץ עליך? | TopAnswer`;
  const desc = `בדיקת נראוּת AI (GEO) ל${c.name}: גלה בחינם אם ChatGPT, Gemini ומנועי ה-AI ממליצים ${c.of} שלך כשלקוחות שואלים — ומה לעשות כדי להופיע יותר.`;
  return `<!DOCTYPE html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<meta name="description" content="${desc}">
<link rel="canonical" href="${SITE}/geo/${c.slug}.html">
<meta property="og:title" content="נראוּת AI ל${c.name} — האם ה-AI ממליץ עליך?">
<meta property="og:description" content="${desc}">
<meta property="og:type" content="website">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Heebo:wght@400;600;700;800&display=swap" rel="stylesheet">
<style>${css}</style>
<script type="application/ld+json">${faqSchema(c)}</script>
<script type="application/ld+json">${breadcrumb(c)}</script>
</head>
<body>
<a class="brand topbar" href="/"><span class="logo">C</span><b>TopAnswer</b></a>
<h1>נראוּת AI ל<span class="hl">${c.name}</span>: האם ה-AI ממליץ עליך?</h1>
<p class="sub">${c.lead}</p>
<a class="cta" href="/#checker">בדוק בחינם את הנראוּת ${c.of} שלך →</a>
<div class="box">
<h2>למה זה קריטי דווקא בתחום הזה</h2>
<p>${c.why}</p>
</div>
<div class="box">
<h2>שאלות שלקוחות שואלים את ה-AI ${c.of}</h2>
<p>אלה בדיוק סוגי השאלות שהבדיקה מריצה מול מנועי ה-AI, כדי לראות אם אתם מוזכרים:</p>
<ul>${c.qs.map((q) => `<li>"${q}"</li>`).join("")}</ul>
</div>
<div class="box">
<h2>שאלות נפוצות</h2>
${c.faq.map(([q, a]) => `<div class="faq-item"><div class="q">${q}</div><p>${a}</p></div>`).join("")}
</div>
<a class="cta" href="/#checker">התחל בבדיקה חינם →</a>
<div class="box">
<div class="more">בדקו נראוּת AI גם בתחומים אחרים:<br>${others}</div>
</div>
<footer>TopAnswer · בדיקת נראוּת AI בעברית · <a href="/">דף הבית</a></footer>
</body>
</html>`;
}

fs.mkdirSync(OUT, { recursive: true });
for (const c of CATS) {
  fs.writeFileSync(path.join(OUT, c.slug + ".html"), page(c, CATS));
  console.log("wrote geo/" + c.slug + ".html");
}
// Emit the slugs so the sitemap builder / caller can use them.
console.log("SLUGS=" + CATS.map((c) => c.slug).join(","));
