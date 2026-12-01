// Photographs the top of each sample site's home page for the marketing pages:
//   public/brand/samples/<id>-640.webp and <id>-1280.webp
// (Not under /samples/, where every address is read as a sample site.)
//
//   npx wrangler dev            # in another terminal
//   node tools/shoot-samples.mjs [http://localhost:8787]
//
// Needs Playwright with Chromium (preinstalled in Claude's environment; elsewhere:
// npm i -D playwright && npx playwright install chromium). Run after `npm run samples`.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '..');
const OUT = path.join(ROOT, 'public/brand/samples');
const base = (process.argv[2] ?? 'http://localhost:8787').replace(/\/$/, '');
const ids = fs.readdirSync(path.join(ROOT, 'src/content/samples')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''));

let playwright;
for (const from of [path.join(ROOT, 'package.json'), import.meta.url]) {
  try { playwright = createRequire(from)('playwright'); break; } catch { /* try the next place */ }
}
if (!playwright) { console.error('Playwright is not installed. See the note at the top of this file.'); process.exit(1); }

fs.mkdirSync(OUT, { recursive: true });
const browser = await playwright.chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1600 }, deviceScaleFactor: 1 });
  for (const id of ids) {
    const res = await page.goto(`${base}/samples/${id}/`, { waitUntil: 'networkidle' });
    if (!res || !res.ok()) throw new Error(`${id}: ${res?.status()} from ${base}/samples/${id}/`);
    await page.evaluate(async () => {
      await document.fonts.ready;
      await Promise.all([...document.images].map((i) => (i.complete ? null : new Promise((r) => { i.onload = i.onerror = r; }))));
    });
    await page.waitForTimeout(400);
    const png = await page.screenshot();
    for (const w of [640, 1280]) await sharp(png).resize(w).webp({ quality: 80, effort: 6 }).toFile(path.join(OUT, `${id}-${w}.webp`));
    console.log(`Wrote public/brand/samples/${id}-640.webp and -1280.webp`);
  }
} finally {
  await browser.close();
}
