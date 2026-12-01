// Wallspace's own look for its public and admin pages: the page shell (<head>,
// header, footer), the logo and the pinned card. Student sites never use this;
// each of them has its own design (see src/render/*).
//
// Styles live in public/brand/marketing.css. Fonts come from /fonts/brand.css.
import type { Child } from 'hono/jsx';
import { raw } from 'hono/html';
import { appOrigin, assetVersion, isDev, type Env } from '../env.ts';
import type { Sample } from '../content/samples.ts';
import { sampleCover } from '../content/samples.ts';
import { assetVariants } from '../lib/db.ts';

export interface PageMeta {
  /** The page's own title; the brand name is added after it. Leave empty on the home page. */
  title: string;
  description: string;
  /** Address of the page on the app host, e.g. "/pricing". */
  path: string;
  /** Hide from search engines (admin pages). */
  noindex?: boolean;
}

/** The pushpin: a red head with a highlight and a small shadow. Decorative. */
export function Pin({ class: cls = 'pin', color = '#ff4a1c' }: { class?: string; color?: string }) {
  return (
    <svg class={cls} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <ellipse cx="13.5" cy="15" rx="8" ry="6.5" fill="#141414" opacity="0.18" />
      <circle cx="12" cy="11" r="8" fill={color} />
      <circle cx="9.2" cy="8.2" r="2.6" fill="#ffffff" opacity="0.55" />
    </svg>
  );
}

/** The wordmark: a red pushpin, then the name. */
export function Logo({ env, href = '/' }: { env: Env; href?: string }) {
  const name = env.BRAND_NAME || 'Wallspace';
  return (
    <a class="logo" href={href} aria-label={`${name} home`}>
      <Pin class="logo-pin" />
      <span aria-hidden="true">{name}</span>
    </a>
  );
}

/** A white card pinned to the wall. `tilt` is in degrees; keep it small. */
export function PinCard({ children, tilt = 0, class: cls = '', tag = 'div' }: { children: Child; tilt?: number; class?: string; tag?: 'div' | 'li' | 'article' }) {
  const style = tilt ? `--tilt:${tilt}deg` : undefined;
  const inner = <><Pin />{children}</>;
  if (tag === 'li') return <li class={`card ${cls}`} style={style}>{inner}</li>;
  if (tag === 'article') return <article class={`card ${cls}`} style={style}>{inner}</article>;
  return <div class={`card ${cls}`} style={style}>{inner}</div>;
}

/** A responsive image of a sample site's artwork. */
export function SampleImage({ sample, asset, sizes, eager, alt = '' }: { sample: Sample; asset?: string; sizes: string; eager?: boolean; alt?: string }) {
  const id = asset ?? sampleCover(sample);
  const row = sample.assets.find((a) => a.id === id);
  if (!row) return null;
  const widths = assetVariants(row);
  const mid = widths.find((w) => w >= 960) ?? widths[widths.length - 1];
  return (
    <img
      src={sample.mediaUrl(id, mid)}
      srcset={widths.map((w) => `${sample.mediaUrl(id, w)} ${w}w`).join(', ')}
      sizes={sizes}
      width={row.width ?? undefined}
      height={row.height ?? undefined}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
    />
  );
}

/** A screenshot of a sample site's home page (made by tools/shoot-samples.mjs). */
export const sampleShot = (id: string, width: 640 | 1280) => `/brand/samples/${id}-${width}.webp`;

export function SampleShot({ sample, sizes, eager }: { sample: Sample; sizes: string; eager?: boolean }) {
  return (
    <img
      src={sampleShot(sample.id, 640)}
      srcset={`${sampleShot(sample.id, 640)} 640w, ${sampleShot(sample.id, 1280)} 1280w`}
      sizes={sizes}
      width={1280}
      height={1600}
      alt={`The home page of ${sample.content.person.name}’s sample site`}
      loading={eager ? 'eager' : 'lazy'}
      fetchpriority={eager ? 'high' : undefined}
      decoding="async"
    />
  );
}

function Header({ env, current }: { env: Env; current?: string }) {
  const links: [string, string][] = [['/samples', 'Samples'], ['/community', 'Community'], ['/pricing', 'Pricing'], ['/faq', 'FAQ']];
  return (
    <header class="top">
      <div class="wrap top-in">
        <Logo env={env} />
        <nav class="top-nav" aria-label="Main">
          {links.map(([href, label]) => <a href={href} aria-current={current === href ? 'page' : undefined}>{label}</a>)}
        </nav>
        <div class="top-cta">
          <a class="signin" href="/app">Sign in</a>
          <a class="btn btn-small" href="/start">Start free</a>
        </div>
      </div>
    </header>
  );
}

function Footer({ env }: { env: Env }) {
  const year = new Date().getFullYear();
  return (
    <footer class="foot">
      <div class="wrap foot-in">
        <div class="foot-brand">
          <Logo env={env} />
          <p>Portfolio sites for college students, written and designed from your own résumé and work.</p>
        </div>
        <nav class="foot-links" aria-label="Footer">
          <a href="/samples">Sample sites</a>
          <a href="/community">Community</a>
          <a href="/pricing">Pricing</a>
          <a href="/faq">FAQ</a>
          <a href="/terms">Terms</a>
          <a href="/privacy">Privacy</a>
          <a href={`mailto:${env.SUPPORT_EMAIL}`}>{env.SUPPORT_EMAIL}</a>
        </nav>
        <p class="foot-small">© {year} {env.COMPANY_NAME}. {env.BRAND_NAME} is a product of {env.COMPANY_NAME}.</p>
      </div>
    </footer>
  );
}

/** A whole Wallspace page. */
export function Page({ env, meta, children, current, bare = false, styles = [], scripts = [], inlineCss, bodyClass }: {
  env: Env; meta: PageMeta; children: Child; current?: string;
  /** No marketing header or footer: the page brings its own. */
  bare?: boolean;
  /** Extra stylesheets after the brand ones, e.g. '/brand/community.css'. */
  styles?: string[];
  /** Module scripts to load, e.g. '/app/home.js'. Pages must work without them. */
  scripts?: string[];
  /** CSS written into the page (font faces for the portfolios on the Wall). Must not contain student text. */
  inlineCss?: string;
  bodyClass?: string;
}) {
  const origin = appOrigin(env);
  const brand = env.BRAND_NAME;
  const title = meta.title ? `${meta.title} · ${brand}` : `${brand}: portfolio sites for college students`;
  const url = `${origin}${meta.path}`;
  return (
    <>
      {raw('<!doctype html>')}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title}</title>
          <meta name="description" content={meta.description} />
          {meta.noindex ? <meta name="robots" content="noindex" /> : <link rel="canonical" href={url} />}
          <meta name="theme-color" content="#f4f1ea" />
          <meta property="og:type" content="website" />
          <meta property="og:site_name" content={brand} />
          <meta property="og:title" content={title} />
          <meta property="og:description" content={meta.description} />
          <meta property="og:url" content={url} />
          <meta property="og:image" content={`${origin}/brand/og.png`} />
          <meta property="og:image:width" content="1200" />
          <meta property="og:image:height" content="630" />
          <meta property="og:image:alt" content={`${brand}: portfolio sites for college students`} />
          <meta name="twitter:card" content="summary_large_image" />
          <link rel="icon" href="/brand/favicon.svg" type="image/svg+xml" />
          <link rel="preload" href="/fonts/bricolage-grotesque-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin="" />
          <link rel="preload" href="/fonts/inter-tight-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin="" />
          <link rel="stylesheet" href={`/fonts/brand.css?v=${assetVersion(env)}`} />
          <link rel="stylesheet" href={`/brand/tokens.css?v=${assetVersion(env)}`} />
          <link rel="stylesheet" href={`/brand/marketing.css?v=${assetVersion(env)}`} />
          {styles.map((href) => <link rel="stylesheet" href={`${href}?v=${assetVersion(env)}`} />)}
          {inlineCss && <style>{raw(inlineCss)}</style>}
        </head>
        <body class={[bare ? 'bare' : '', bodyClass ?? ''].filter(Boolean).join(' ') || undefined}>
          <a class="skip" href="#main">Skip to content</a>
          {!bare && <Header env={env} current={current} />}
          <main id="main">{children}</main>
          {!bare && <Footer env={env} />}
          {scripts.map((src) => <script type="module" src={`${src}?v=${assetVersion(env)}`}></script>)}
        </body>
      </html>
    </>
  );
}

/** Renders a page to a Response. */
export function pageResponse(node: Child, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(String(node), {
    status,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', ...headers },
  });
}

/** Legal pages are drafts until a lawyer has read them. Shown only while developing. */
export function DraftNote({ env }: { env: Env }) {
  return (
    <>
      {raw('<!-- Draft: to be reviewed by a lawyer before launch. -->')}
      {isDev(env) && <p class="draft-note">Draft: to be reviewed by a lawyer before launch. (This note shows only in development.)</p>}
    </>
  );
}
