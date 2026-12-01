import { describe, expect, it } from 'vitest';
import { generateDesign, LAYOUT, normalizeDesign } from '../src/content/design.ts';
import { siteContentSchema } from '../src/content/schema.ts';
import { makeMedia } from '../src/render/media.ts';
import { renderSitePage, resolvePage } from '../src/render/pages.tsx';
import { buildView } from '../src/render/view.ts';
import { assets, sampleContent } from './fixtures.ts';

function view(design = generateDesign(7)) {
  const content = { ...sampleContent(), design };
  return buildView({ content, media: makeMedia(assets), base: '', origin: 'https://sam.wallspace.site', badge: true, brand: { name: 'Wallspace', url: 'https://wallspace.example' }, resumeUrl: null, contactAction: '/api/contact', preview: false });
}

describe('renderer', () => {
  it('the fixture is valid content', () => {
    expect(siteContentSchema.safeParse(sampleContent()).success).toBe(true);
  });

  it('renders every page in every layout without throwing', () => {
    const paths = ['/', '/about/', '/work/repairable-kettle/', '/work/chair-study/', '/g/objects/', '/contact/thanks/', '/nope/'];
    let n = 0;
    for (const hero of LAYOUT.hero) for (const work of LAYOUT.work) for (const project of LAYOUT.project) {
      const d = generateDesign(n++);
      d.layout = { ...d.layout, hero, work, project };
      const v = view(d);
      for (const p of paths) {
        const html = renderSitePage(v, resolvePage(v, p));
        expect(html).toContain('<!doctype html>');
        expect(html).toContain(`data-hero="${hero}"`);
      }
    }
  });

  it('hides hidden projects and finds pages', () => {
    const v = view();
    expect(v.projects.map((p) => p.id)).not.toContain('hidden-one');
    expect(resolvePage(v, '/work/hidden-one/').kind).toBe('notFound');
    expect(resolvePage(v, '/work/user-interviews/').kind).toBe('project');
    expect(resolvePage(v, '/g/research/').kind).toBe('home');
  });

  it('escapes student text', () => {
    const v = view();
    v.content.person.intro = '<script>alert(1)</script>';
    const html = renderSitePage(v, { kind: 'home' });
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
  });

  it('only writes http, https and mailto links', () => {
    const v = view();
    v.content.person.links = [{ label: 'Bad', url: 'javascript:alert(1)' }, { label: 'Good', url: 'example.com/me' }];
    const html = renderSitePage(v, { kind: 'home' });
    expect(html).not.toContain('javascript:');
    expect(html).toContain('https://example.com/me');
  });
});

describe('design guard', () => {
  it('fixes unreadable colours', () => {
    const d = normalizeDesign({ ...generateDesign(3), colors: { background: '#ffffff', surface: '#ffffff', text: '#eeeeee', accent: '#ffff00' } });
    expect(d.colors.text).not.toBe('#eeeeee');
  });
  it('falls back for unknown fonts and garbage input', () => {
    expect(normalizeDesign({ nonsense: true }).fonts.display).toBeTruthy();
    const d = normalizeDesign({ ...generateDesign(3), fonts: { display: 'comic-sans', body: 'x', label: 'y' } });
    expect(d.fonts.display).toBe('inter-tight');
  });
  it('the generator is deterministic and varied', () => {
    expect(generateDesign(42)).toEqual(generateDesign(42));
    const heroes = new Set(Array.from({ length: 40 }, (_, i) => generateDesign(i, { hasFeatureImage: true }).layout.hero));
    expect(heroes.size).toBeGreaterThan(3);
  });
});
