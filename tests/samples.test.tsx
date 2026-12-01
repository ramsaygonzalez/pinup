import { LAYOUT } from '../src/content/design.ts';
import fs from 'node:fs';
import path from 'node:path';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { PLANS, usd } from '../src/config.ts';
import { getSample, SAMPLES } from '../src/content/samples.ts';
import { referencedAssets, siteContentSchema } from '../src/content/schema.ts';
import type { Env } from '../src/env.ts';
import type { AppEnv } from '../src/lib/auth.ts';
import { assetVariants, type UserRow } from '../src/lib/db.ts';
import { admin, aiCost } from '../src/routes/admin.tsx';
import { marketing } from '../src/routes/marketing.tsx';
import { sampleResponse } from '../src/routes/sites.tsx';
import { app } from '../src/app.ts';
import { makeEnv, makeUser } from './helpers.ts';

const env = (over: Partial<Env> = {}) => ({
  BRAND_NAME: 'Wallspace', COMPANY_NAME: 'Colabra Labs LLC', APP_HOST: 'wallspace.example', SITES_DOMAIN: 'wallspace.example', SUPPORT_EMAIL: 'hello@wallspace.example',
  EMAIL_FROM: 'hello@wallspace.example', ADMIN_EMAILS: 'boss@example.com', DEV_MODE: 'false', ...over,
}) as unknown as Env;

describe('sample sites', () => {
  it('there are four, with the ids the marketing pages link to', () => {
    expect(SAMPLES.map((s) => s.id)).toEqual(['maya-torres', 'felix-osei', 'priya-nair', 'daniel-okafor']);
    expect(getSample('felix-osei')?.content.person.name).toBe('Felix Osei');
  });

  for (const sample of SAMPLES) {
    describe(sample.id, () => {
      it('is valid content', () => {
        expect(siteContentSchema.safeParse(sample.content).success).toBe(true);
        expect(sample.content.design.rationale.length).toBeGreaterThan(40);
      });

      it('points only at images it has, and every image file exists', () => {
        const ids = new Set(sample.assets.map((a) => a.id));
        for (const id of referencedAssets(sample.content)) expect(ids.has(id), id).toBe(true);
        for (const a of sample.assets) {
          const widths = assetVariants(a);
          expect(widths.length).toBeGreaterThan(0);
          for (const w of widths) {
            const url = sample.mediaUrl(a.id, w);
            expect(url).toBe(`/samples/media/${a.id}/${w}.webp`);
            expect(fs.existsSync(path.join('public', url)), url).toBe(true);
          }
        }
      });

      it('renders every page', async () => {
        const paths = ['/', '/about/', ...sample.content.projects.map((p) => `/work/${p.id}/`), ...sample.content.groups.map((g) => `/g/${g.id}/`)];
        for (const p of paths) {
          const res = sampleResponse(env(), sample, sample.id, p, 'https://wallspace.example');
          expect(res.status, p).toBe(200);
          const html = await res.text();
          expect(html).toContain(sample.content.person.name);
          expect(html).toContain(`/samples/media/`);
          expect(html).toContain('noindex');
        }
        expect(sampleResponse(env(), sample, sample.id, '/work/nope/', 'https://wallspace.example').status).toBe(404);
      });
    });
  }

  it('each sample has a clearly different design', () => {
    const designs = SAMPLES.map((s) => s.content.design);
    // As different as the options allow (there are only three project layouts and three navs).
    for (const key of ['hero', 'work', 'project', 'nav', 'frame', 'motif'] as const) {
      expect(new Set(designs.map((d) => d.layout[key])).size, key).toBe(Math.min(designs.length, LAYOUT[key].length));
    }
    expect(new Set(designs.map((d) => d.fonts.display)).size).toBe(designs.length);
    expect(new Set(designs.map((d) => d.fonts.body)).size).toBe(designs.length);
    expect(new Set(designs.map((d) => d.colors.background)).size).toBe(designs.length);
    expect(new Set(designs.map((d) => d.colors.accent)).size).toBe(designs.length);
  });

  it('never uses the fonts reserved for someone else’s portfolio', () => {
    const json = JSON.stringify(SAMPLES.map((s) => s.content));
    expect(json).not.toMatch(/poppins|dm sans|dm mono|dm-sans|dm-mono/i);
  });
});

describe('marketing pages', () => {
  const pages = ['/', '/samples', '/pricing', '/faq', '/terms', '/privacy'];

  it('render with the right head tags', async () => {
    for (const p of pages) {
      const res = await marketing.request(p, {}, env());
      expect(res.status, p).toBe(200);
      const html = await res.text();
      expect(html.startsWith('<!doctype html>'), p).toBe(true);
      expect(html).toContain(`<link rel="canonical" href="https://wallspace.example${p}"/>`);
      expect(html).toContain('https://wallspace.example/brand/og.png');
      expect(html).toContain('/brand/favicon.svg');
      expect(html).toContain('/fonts/brand.css');
      expect(html).toContain('href="/start"');
      expect(html).toContain('href="/app"');
      expect(html).toContain('mailto:hello@wallspace.example');
      expect(html).not.toContain('/examples/');
      expect(html).not.toMatch(/revolutionary|seamless|unlock|elevate/i);
    }
  });

  it('shows prices from the config', async () => {
    const home = await (await marketing.request('/', {}, env())).text();
    const pricing = await (await marketing.request('/pricing', {}, env())).text();
    for (const plan of Object.values(PLANS)) {
      expect(home).toContain(usd(plan.yearly));
      expect(pricing).toContain(plan.name);
      if (plan.setup) expect(pricing).toContain(usd(plan.setup));
    }
  });

  it('links every sample site', async () => {
    const html = await (await marketing.request('/samples', {}, env())).text();
    for (const s of SAMPLES) expect(html).toContain(`href="/samples/${s.id}/"`);
  });

  it('marks the legal pages as drafts (visible note only in development)', async () => {
    const prod = await (await marketing.request('/terms', {}, env())).text();
    expect(prod).toContain('<!-- Draft: to be reviewed by a lawyer before launch. -->');
    expect(prod).not.toContain('class="draft-note"');
    const dev = await (await marketing.request('/privacy', {}, env({ DEV_MODE: 'true', APP_HOST: 'localhost:8787' }))).text();
    expect(dev).toContain('class="draft-note"');
    expect(dev).toContain('http://localhost:8787/privacy');
  });

  it('serves robots.txt and sitemap.xml for the app address', async () => {
    const robots = await (await marketing.request('/robots.txt', {}, env())).text();
    expect(robots).toContain('Sitemap: https://wallspace.example/sitemap.xml');
    expect(robots).toContain('Disallow: /admin');
    const sitemap = await (await marketing.request('/sitemap.xml', {}, env())).text();
    expect(sitemap).toContain('<loc>https://wallspace.example/pricing</loc>');
  });
});

describe('admin', () => {
  const asUser = (user: UserRow | null) => {
    const app = new Hono<AppEnv>();
    app.use('*', async (c, next) => { c.set('user', user); await next(); });
    app.route('/admin', admin);
    return app;
  };
  const boss = makeUser({ id: 'us_boss', email: 'boss@example.com', name: 'Boss' });
  const student = makeUser({ id: 'us_kid', email: 'kid@example.com', name: 'Kid' });

  it('is a 404 for anyone who is not an admin', async () => {
    expect((await asUser(null).request('/admin', {}, env())).status).toBe(404);
    expect((await asUser(student).request('/admin/sites', {}, env())).status).toBe(404);
    expect((await asUser(student).request('/admin/sites/st_x/delete', { method: 'POST' }, env())).status).toBe(404);
  });

  it('refuses posts without our Origin or without the form token', async () => {
    const app = asUser(boss);
    const e = env({ SESSION_SECRET: 'test-secret' });
    const body = new URLSearchParams({ _csrf: 'wrong' });
    const noOrigin = await app.request('/admin/sites/st_x/suspend', { method: 'POST', body }, e);
    expect(noOrigin.status).toBe(303);
    expect(noOrigin.headers.get('Location')).toContain('err=refused');
    const otherOrigin = await app.request('/admin/sites/st_x/suspend', { method: 'POST', body: new URLSearchParams({ _csrf: 'wrong' }), headers: { Origin: 'https://evil.example' } }, e);
    expect(otherOrigin.headers.get('Location')).toContain('err=refused');
    const badToken = await app.request('http://localhost/admin/sites/st_x/suspend', { method: 'POST', body: new URLSearchParams({ _csrf: 'wrong' }), headers: { Origin: 'http://localhost' } }, e);
    expect(badToken.headers.get('Location')).toContain('err=refused');
  });

  it('estimates AI cost from token counts', () => {
    expect(aiCost([{ model: 'claude-opus-5-5', input: 1_000_000, output: 1_000_000 }])).toBeCloseTo(24);
    expect(aiCost([{ model: 'claude-opus-5-5', input: 200_000, output: 40_000 }])).toBeCloseTo(1.6);
  });
});

describe('sample screenshots', () => {
  it('exist for every sample (run tools/shoot-samples.mjs after changing a sample)', () => {
    for (const s of SAMPLES) for (const w of [640, 1280]) expect(fs.existsSync(`public/brand/samples/${s.id}-${w}.webp`), `${s.id}-${w}`).toBe(true);
  });
});

describe('the home page’s live demo', () => {
  const at = (path: string) => app.request(`https://wallspace.example${path}`, {}, makeEnv());

  it('shows a sample under another sample’s design, a freshly made one, or with the visitor’s name', async () => {
    const own = await (await at('/samples/maya-torres/')).text();
    const asFelix = await (await at('/samples/maya-torres/?as=felix-osei&embed=1')).text();
    expect(asFelix).toContain('Maya Torres');
    expect(asFelix).toContain("'Dela Gothic One'"); // Felix's display face
    expect(own).not.toContain("'Dela Gothic One'");
    expect(own).toContain('All samples');
    expect(asFelix).not.toContain('All samples'); // no bar inside the home page's frame

    const a = await (await at('/samples/maya-torres/?d=1234')).text();
    const b = await (await at('/samples/maya-torres/?d=98765')).text();
    expect(a).not.toBe(b);
    expect(await (await at('/samples/maya-torres/?d=1234')).text()).toBe(a); // the same number gives the same design

    const named = await (await at('/samples/felix-osei/?name=Ada%20Lovelace')).text();
    expect(named).toContain('Ada Lovelace');
    expect(named).not.toContain('Felix Osei');
  });

  it('ignores anything that is not a plain name or a known design', async () => {
    const own = await (await at('/samples/maya-torres/')).text();
    for (const q of ['?name=%3Cscript%3Ealert(1)%3C/script%3E', '?name=http://evil.example', '?name=' + 'a'.repeat(60), '?as=nobody', '?as=maya-torres', '?d=abc', '?d=-5', '?d=1e99']) {
      const html = await (await at(`/samples/maya-torres/${q}`)).text();
      expect(html, q).toBe(own);
    }
  });

  it('puts the demo on the home page with a still image for when scripts are off', async () => {
    const html = await (await at('/')).text();
    expect(html).toContain('data-demo');
    expect(html).toContain('/brand/samples/maya-torres-640.webp');
    expect(html).toMatch(/src="\/app\/home\.js\?v=\w+"/);
    expect(html).toContain('/brand/tokens.css');
  });
});
