// A stand-in for Claude, used only in local development when no
// ANTHROPIC_API_KEY is set, so the whole wizard can be tried without a key.
// It invents nothing: projects come from file names, the text from the
// student's own answers, and the design from generateDesign().
import { describeDesign, generateDesign, type Design } from '../content/design.ts';
import type { AssetRow } from '../lib/db.ts';
import type { About, ProfileDraft, WorkDraft } from './draft.ts';

export function offlineProfile(name: string, about: About | undefined): ProfileDraft {
  const a = about ?? { school: '', major: '', gradYear: '', goal: '', notes: '' };
  const role = a.major ? `${a.major} student` : 'Student';
  return {
    name,
    headline: role,
    location: '',
    school: a.school,
    intro: [`I'm ${name || 'a student'}${a.major ? `, ${/^[aeiou]/i.test(a.major) ? 'an' : 'a'} ${a.major.toLowerCase()} student` : ''}${a.school ? ` at ${a.school}` : ''}.`, a.goal ? `I'm looking for ${a.goal.charAt(0).toLowerCase()}${a.goal.slice(1).replace(/\.$/, '')}.` : ''].filter(Boolean).join(' '),
    availability: a.goal ? `Open to ${a.goal.charAt(0).toLowerCase()}${a.goal.slice(1).replace(/\.$/, '')}.` : '',
    links: [],
    greeting: name ? `Hi, I'm ${name.split(' ')[0]}.` : 'Hi there.',
    bio: a.notes ? [a.notes] : [],
    short: '',
    experience: [],
    education: a.school ? [{ what: a.major, where: a.school, when: a.gradYear }] : [],
    skills: [],
    strengths: [],
    languages: [],
    seoDescription: `Portfolio of ${name || 'a student'}${a.major ? `, ${a.major.toLowerCase()} student` : ''}${a.school ? ` at ${a.school}` : ''}.`,
  };
}

/** "Bridge_Final-02.jpg" and "portfolio.pdf p3" -> a project key and title. */
export function fileStem(filename: string | null): string {
  return (filename ?? 'untitled')
    .replace(/\.[a-z0-9]{2,5}( p\d+)?$/i, '')
    .replace(/[_\-\s]*(final|draft|edit|copy|v\d+|\(\d+\)|\d+)$/gi, '')
    .replace(/[_\-\s]*(final|draft|edit|copy|v\d+|\(\d+\)|\d+)$/gi, '')
    .replace(/[_-]+/g, ' ')
    .trim() || 'Untitled';
}

const titleCase = (s: string) => s.replace(/\b[a-z]/g, (ch) => ch.toUpperCase());

export function offlineWork(images: AssetRow[]): WorkDraft {
  const byStem = new Map<string, AssetRow[]>();
  for (const image of images) {
    const key = fileStem(image.filename).toLowerCase();
    byStem.set(key, [...(byStem.get(key) ?? []), image]);
  }
  const projects = [...byStem.entries()].map(([stem, list]) => ({
    title: titleCase(stem),
    group: '',
    kind: '',
    summary: '',
    tags: '',
    description: [],
    facts: [],
    note: '',
    cover: [list[0].id],
    processIntro: '',
    process: [],
    gallery: list.map((a, i) => ({ asset: a.id, alt: '', caption: '', kind: 'drawing' as const, width: (i === 0 ? 'full' : 'half') as 'full' | 'half' })),
  }));
  return { groups: [], projects, heroImage: images[0]?.id ?? '', setAside: [], review: { flag: false, reason: '' } };
}

export function offlineDesign(seed: number, colors: string[], hasFeatureImage: boolean, projectCount: number): Design {
  const design = generateDesign(seed, { colors, hasFeatureImage, projectCount });
  design.rationale = `Drafted offline (no Claude key is set up), so this is a starting point rather than a design made for you. ${describeDesign(design).replace(/^A quick shuffle: /, 'It uses ')}`;
  return design;
}
