// Makes Pinup's brand files in public/brand/:
//   favicon.svg   the tab icon: a "P" with a red pushpin, drawn as paths (no fonts needed)
//   og.png        the 1200 × 630 picture shown when a Pinup link is shared
//
//   node tools/make-brand.mjs
//
// og.png is drawn as a small HTML page with the real brand fonts and the
// sample artwork, then photographed with Playwright's Chromium (preinstalled in
// Claude's environment; elsewhere: npm i -D playwright && npx playwright install chromium).
// Run `npm run build` (fonts) and `npm run samples` (artwork) first.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'public/brand');
fs.mkdirSync(OUT, { recursive: true });

const PAPER = '#f4f1ea', INK = '#141414', RED = '#ff4a1c';

/* ---------- favicon.svg ---------- */
const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<rect width="64" height="64" rx="14" fill="${INK}"/>
<path fill="${PAPER}" fill-rule="evenodd" d="M15 54V12h17.5C42 12 48 17.6 48 26s-6 14-15.5 14H25v14zM25 20.5v11h7c4 0 6.2-2.1 6.2-5.5S36 20.5 32 20.5z"/>
<circle cx="50" cy="13" r="8.5" fill="${RED}"/>
<circle cx="47.2" cy="10.2" r="2.6" fill="#fff" opacity="0.6"/>
</svg>
`;
fs.writeFileSync(path.join(OUT, 'favicon.svg'), favicon);
console.log('Wrote public/brand/favicon.svg');

/* ---------- og.png ---------- */
let playwright;
for (const from of [path.join(ROOT, 'package.json'), path.join(process.cwd(), 'noop.js')]) {
  try { playwright = createRequire(from)('playwright'); break; } catch { /* try the next place */ }
}
if (!playwright) {
  try { playwright = createRequire(import.meta.url)('playwright'); } catch { /* not installed */ }
}
if (!playwright) {
  console.log('Playwright is not installed, so og.png was not redrawn. See the note at the top of this file.');
  process.exit(0);
}

const file = (p) => pathToFileURL(path.join(ROOT, p)).href;
const samples = ['maya-torres', 'felix-osei', 'priya-nair'].map((id) => JSON.parse(fs.readFileSync(path.join(ROOT, `src/content/samples/${id}.json`), 'utf8')));
const shot = (s) => file(`public/samples/media/${s.content.person.heroImage}/960.webp`);
const pin = `<svg class="pin" viewBox="0 0 24 24"><ellipse cx="13.5" cy="15" rx="8" ry="6.5" fill="#141414" opacity="0.18"/><circle cx="12" cy="11" r="8" fill="${RED}"/><circle cx="9.2" cy="8.2" r="2.6" fill="#fff" opacity="0.55"/></svg>`;
const html = `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:'Bricolage Grotesque';font-weight:200 800;src:url(${file('public/fonts/bricolage-grotesque-latin-wght-normal.woff2')})}
@font-face{font-family:'Inter Tight';font-weight:100 900;src:url(${file('public/fonts/inter-tight-latin-wght-normal.woff2')})}
@font-face{font-family:'JetBrains Mono';font-weight:100 800;src:url(${file('public/fonts/jetbrains-mono-latin-wght-normal.woff2')})}
*{box-sizing:border-box;margin:0}
body{width:1200px;height:630px;background:${PAPER};color:${INK};font-family:'Inter Tight';position:relative;overflow:hidden}
.text{position:absolute;left:72px;top:84px;width:560px}
.logo{font:800 120px/1 'Bricolage Grotesque';letter-spacing:-0.045em;display:inline-flex}
.i{position:relative;display:inline-block}
.i .pin{position:absolute;left:50%;top:-0.06em;width:0.44em;height:0.44em;transform:translateX(-50%)}
h1{font:700 46px/1.06 'Bricolage Grotesque';letter-spacing:-0.025em;margin-top:34px}
p{font-size:24px;line-height:1.4;margin-top:22px;color:#4a4740}
.lbl{position:absolute;left:72px;bottom:56px;font:500 17px/1 'JetBrains Mono';letter-spacing:.1em;text-transform:uppercase;color:#4a4740}
.card{position:absolute;background:#fff;padding:12px 12px 14px;border-radius:6px;box-shadow:0 1px 1px rgb(20 20 20/.06),0 14px 30px -14px rgb(20 20 20/.4)}
.card .pin{position:absolute;top:-10px;left:50%;width:26px;height:26px;transform:translateX(-50%)}
.card img{display:block;width:100%;height:100%;object-fit:cover;object-position:top;border-radius:3px}
.c1{left:690px;top:58px;width:330px;height:250px;transform:rotate(-3deg)}
.c2{left:860px;top:230px;width:290px;height:230px;transform:rotate(2.5deg)}
.c3{left:700px;top:350px;width:280px;height:220px;transform:rotate(-1.5deg)}
</style></head><body>
<div class="text">
<div class="logo">P<span class="i">ı${pin}</span>nup</div>
<h1>Your résumé and your work, turned into a portfolio site.</h1>
<p>Written by Claude. Designed just for you.</p>
</div>
<div class="lbl">Portfolio sites for college students</div>
${samples.map((s, i) => `<div class="card c${i + 1}">${pin}<img src="${shot(s)}"></div>`).join('')}
</body></html>`;
const tmp = path.join(OUT, '.og.html');
fs.writeFileSync(tmp, html);
const browser = await playwright.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
  await page.goto(pathToFileURL(tmp).href);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: path.join(OUT, 'og.png') });
  console.log('Wrote public/brand/og.png');
} finally {
  await browser.close();
  fs.rmSync(tmp, { force: true });
}
