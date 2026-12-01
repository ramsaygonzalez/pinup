import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { describe, expect, it } from 'vitest';
import { applyProfile, applyWork, clip, finish, fitDesign, safeLink } from '../src/ai/assemble.ts';
import { SCHEMAS, type DesignDraft, type WorkDraft } from '../src/ai/draft.ts';
import { fileStem, offlineDesign, offlineProfile, offlineWork } from '../src/ai/offline.ts';
import { contrast } from '../src/content/design.ts';
import { emptyContent, siteContentSchema } from '../src/content/schema.ts';
import type { AssetRow } from '../src/lib/db.ts';

const asset = (id: string, filename: string, kind: AssetRow['kind'] = 'image'): AssetRow => ({
  id, site_id: 'st_x', kind, filename, width: 1600, height: 1200, variants: '[480,960,1600]', colors: '["#cc3311"]', bytes: 1, created_at: 0,
});
const assets = [asset('as_aaaaaaaa', 'Bridge_01.jpg'), asset('as_bbbbbbbb', 'Bridge_02.jpg'), asset('as_cccccccc', 'poster final.png'), asset('as_dddddddd', 'blurry.jpg'), asset('as_pppppppp', 'me.jpg', 'portrait')];
const about = { school: 'State University', major: 'Architecture', gradYear: '2027', goal: 'Summer internships at small firms', notes: '' };

const shot = (asset: string) => ({ asset, alt: 'Alt', caption: '', kind: 'photo' as const, width: 'full' as const });

describe('answer schemas', () => {
  it('convert to JSON schemas Claude accepts', () => {
    for (const schema of Object.values(SCHEMAS)) {
      const format = betaZodOutputFormat(schema) as unknown as { type: string; schema: Record<string, unknown> };
      expect(format.type).toBe('json_schema');
      expect(JSON.stringify(format.schema)).not.toMatch(/maxLength|minLength|"maximum"|"minimum"/);
    }
  });
});

describe('fitting answers into content', () => {
  it('clips at a word boundary', () => {
    expect(clip('one two three four five', 12)).toBe('one two');
    expect(clip('  short  ', 40)).toBe('short');
  });

  it('only keeps http(s) links and drops phone numbers and addresses', () => {
    expect(safeLink('javascript:alert(1)')).toBe('');
    expect(safeLink('https://linkedin.com/in/x')).toBe('https://linkedin.com/in/x');
    const profile = { ...offlineProfile('Ana Diaz', about), links: [{ label: 'LinkedIn', url: 'https://linkedin.com/in/ana' }, { label: 'Phone', url: 'tel:5551234567' }], bio: ['I draw.', 'Call me at (555) 123-4567.'], location: '12 Main Street' };
    const c = applyProfile(emptyContent('Ana Diaz'), profile, 'as_pppppppp');
    expect(c.person.links).toEqual([{ label: 'LinkedIn', url: 'https://linkedin.com/in/ana' }]);
    expect(c.about.bio).toEqual(['I draw.']);
    expect(c.person.location).toBe('');
    expect(c.person.portrait).toBe('as_pppppppp');
  });

  it('checks image references, uses each image once, keeps what Claude left out', () => {
    const work: WorkDraft = {
      groups: [{ id: 'Architecture', label: 'Architecture', intro: '' }],
      projects: [
        { title: 'The Bridge', group: 'architecture', kind: 'Studio', summary: 'A bridge.', tags: '', description: ['Para'], facts: [{ label: 'Course', value: 'ARCH 201' }], note: '', cover: ['as_bbbbbbbb'], processIntro: 'Sketches', process: [shot('as_aaaaaaaa')], gallery: [shot('as_bbbbbbbb'), shot('as_nope0000'), shot('as_dddddddd')] },
        { title: 'The Bridge', group: '', kind: '', summary: '', tags: '', description: [], facts: [], note: '', cover: [], processIntro: '', process: [], gallery: [shot('as_aaaaaaaa')] },
      ],
      heroImage: 'as_dddddddd',
      setAside: [{ asset: 'as_dddddddd', reason: 'blurry' }],
      review: { flag: false, reason: '' },
    };
    const c = finish(applyWork(emptyContent('Ana'), work, assets), assets);
    expect(c.groups).toEqual([]); // one group is no group
    expect(c.projects.map((p) => p.id)).toEqual(['the-bridge', 'more-work']);
    expect(c.projects[0].gallery.map((s) => s.asset)).toEqual(['as_bbbbbbbb']);
    expect(c.projects[0].process.map((s) => s.asset)).toEqual(['as_aaaaaaaa']);
    expect(c.projects[1]).toMatchObject({ hidden: true, cover: ['as_cccccccc'] });
    expect(c.person.heroImage).toBe('');
    expect(siteContentSchema.safeParse(c).success).toBe(true);
  });

  it('trims answers that run long', () => {
    const long = 'word '.repeat(400);
    const work = offlineWork(assets.slice(0, 2));
    work.projects[0].title = long;
    work.projects[0].summary = long;
    const c = finish(applyWork(emptyContent('Ana'), work, assets), assets);
    expect(c.projects[0].title.length).toBeLessThanOrEqual(120);
    expect(c.projects[0].id.length).toBeLessThanOrEqual(80);
  });

  it('guards the design', () => {
    const draft: DesignDraft = {
      fonts: { display: 'fraunces', body: 'work-sans', label: 'ibm-plex-mono' },
      type: { weight: 'bold', italic: false, case: 'as-typed', tracking: 'tight', scale: 'large' },
      colors: { background: '#ffffff', surface: 'not a colour', text: '#eeeeee', accent: '#ff5500' },
      layout: { hero: 'name', work: 'grid', project: 'classic', nav: 'bar', density: 'balanced', corners: 'sharp', frame: 'none', motif: 'rules' },
      rationale: 'Because.',
    };
    const d = fitDesign(draft, ['#ff5500'], 42);
    expect(d.colors.surface).toMatch(/^#[0-9a-f]{6}$/);
    expect(contrast(d.colors.text, d.colors.background)).toBeGreaterThanOrEqual(7);
    expect(d.seed).toBe(42);
  });
});

describe('offline stand-in', () => {
  it('groups images by file name', () => {
    expect(fileStem('Bridge_Final-02.jpg')).toBe('Bridge');
    expect(fileStem('portfolio.pdf p3')).toBe('portfolio');
    const work = offlineWork(assets.filter((a) => a.kind === 'image'));
    expect(work.projects.map((p) => p.title)).toEqual(['Bridge', 'Poster', 'Blurry']);
  });

  it('makes a complete, valid site', () => {
    let c = applyProfile(emptyContent('Ana Diaz'), offlineProfile('Ana Diaz', about), 'as_pppppppp');
    c = applyWork(c, offlineWork(assets.filter((a) => a.kind === 'image')), assets);
    c.design = offlineDesign(7, ['#cc3311'], true, c.projects.length);
    c = finish(c, assets);
    expect(siteContentSchema.safeParse(c).success).toBe(true);
    expect(c.person.intro).toContain('State University');
    expect(c.design.rationale).toMatch(/offline/);
  });
});
