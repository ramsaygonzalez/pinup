// A small made-up site for tests.
import { emptyContent, type SiteContent } from '../src/content/schema.ts';
import type { AssetRow } from '../src/lib/db.ts';

export const assets: AssetRow[] = ['a_1111aaaa', 'a_2222bbbb', 'a_3333cccc', 'a_4444dddd', 'a_5555eeee'].map((id, i) => ({
  id, site_id: 'st_test', kind: i === 4 ? 'portrait' : 'image', filename: `${id}.jpg`, width: 1600, height: i % 2 ? 1200 : 900,
  variants: '[480,960,1600]', colors: null, bytes: 1000, created_at: 0,
}));

export function sampleContent(): SiteContent {
  const c = emptyContent('Sam Rivera');
  c.person = { ...c.person, headline: 'Industrial design student', location: 'Austin, TX', school: 'UT Austin', intro: 'I design everyday objects that are easier to repair. Currently looking for a summer 2027 internship.', availability: 'Open to internships.', publicEmail: 'sam@example.com', links: [{ label: 'LinkedIn', url: 'https://linkedin.com/in/example' }], portrait: 'a_5555eeee' };
  c.about = { ...c.about, short: 'Industrial design student who likes taking things apart.', bio: ['Industrial design student at UT Austin.', 'I build prototypes in the shop most nights.'], experience: [{ when: 'Jun 2026 – Present', role: 'Design intern', org: 'Acme', place: 'Austin, TX', text: 'Prototyped a modular lamp.' }], education: [{ what: 'BS Industrial Design', where: 'UT Austin', when: '2027' }], skills: ['Rhino', 'KeyShot'], strengths: [], languages: ['English', 'Spanish'] };
  c.groups = [{ id: 'objects', label: 'Objects', intro: 'Things you can hold.' }, { id: 'research', label: 'Research', intro: 'How people use things.' }];
  const shot = (asset: string, kind: 'photo' | 'drawing' | 'cutout', width: 'full' | 'half' | 'third' = 'full') => ({ asset, alt: `Image ${asset}`, caption: `Caption ${asset}`, kind, width });
  c.projects = [
    { id: 'repairable-kettle', title: 'Repairable Kettle', group: 'objects', kind: 'Product design', summary: 'A kettle that comes apart with one screwdriver.', tags: 'Product · prototype', description: ['First paragraph about the *kettle*.', 'Second paragraph.'], facts: [{ label: 'Course', value: 'ID 301' }], note: 'Class project.', cover: ['a_1111aaaa'], process: [shot('a_2222bbbb', 'drawing', 'half')], processIntro: 'Sketches first.', gallery: [shot('a_1111aaaa', 'photo'), shot('a_3333cccc', 'cutout', 'half')], palette: [{ hex: '#ff6600', name: 'Orange' }], hidden: false },
    { id: 'chair-study', title: 'A Very Long Project Title For A Chair Study That Wraps', group: 'objects', kind: 'Furniture', summary: 'Chairs.', tags: '', description: [], facts: [], note: '', cover: ['a_2222bbbb', 'a_3333cccc'], process: [], processIntro: '', gallery: [shot('a_2222bbbb', 'drawing', 'third'), shot('a_3333cccc', 'photo', 'third')], palette: [], hidden: false },
    { id: 'user-interviews', title: 'User Interviews', group: 'research', kind: 'Research', summary: 'Talking to people.', tags: 'Research', description: ['We talked to 20 people.'], facts: [], note: '', cover: ['a_4444dddd'], process: [], processIntro: '', gallery: [shot('a_4444dddd', 'photo')], palette: [], hidden: false },
    { id: 'hidden-one', title: 'Hidden', group: 'research', kind: '', summary: '', tags: '', description: [], facts: [], note: '', cover: ['a_4444dddd'], process: [], processIntro: '', gallery: [], palette: [], hidden: true },
  ];
  return c;
}
