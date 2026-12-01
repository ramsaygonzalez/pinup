// The page that hosts the student wizard (a Preact app in src/client/wizard).
import { raw } from 'hono/html';
import { assetVersion } from '../env.ts';
import type { Ctx } from '../lib/auth.ts';

export function wizardShell(c: Ctx) {
  const brand = c.env.BRAND_NAME;
  const v = assetVersion(c.env);
  const page = (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <meta name="robots" content="noindex" />
        <meta name="theme-color" content="#f4f1ea" />
        <title>{`Build your portfolio · ${brand}`}</title>
        <link rel="stylesheet" href={`/fonts/brand.css?v=${v}`} />
        <link rel="stylesheet" href={`/brand/tokens.css?v=${v}`} />
        <link rel="stylesheet" href={`/app/wizard.css?v=${v}`} />
        <link rel="icon" href="/brand/favicon.svg" type="image/svg+xml" />
      </head>
      <body>
        <div id="app"><noscript>The {brand} builder needs JavaScript. Please turn it on and reload.</noscript></div>
        <script type="module" src={`/app/wizard.js?v=${v}`}></script>
      </body>
    </html>
  );
  return c.html(raw(`<!doctype html>${page.toString()}`), 200, { 'Cache-Control': 'no-store' });
}
