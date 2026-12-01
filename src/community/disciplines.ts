// The fields of study a shared portfolio can be filed under on the Wall.
// Free of other imports so the wizard bundle can use it too.

export const DISCIPLINES = [
  { id: 'architecture', label: 'Architecture', words: ['architect', 'urban', 'landscape'] },
  { id: 'graphic-design', label: 'Graphic design', words: ['graphic', 'brand', 'identity', 'typograph', 'poster', 'print', 'visual design'] },
  { id: 'ux', label: 'UX & product', words: ['ux', 'ui', 'product design', 'interaction', 'user experience', 'user research', 'app'] },
  { id: 'illustration', label: 'Illustration', words: ['illustrat', 'comic', 'drawing'] },
  { id: 'industrial-design', label: 'Industrial design', words: ['industrial design', 'product development', 'furniture'] },
  { id: 'interior-design', label: 'Interior design', words: ['interior'] },
  { id: 'fashion', label: 'Fashion', words: ['fashion', 'textile', 'apparel', 'costume'] },
  { id: 'photography', label: 'Photography', words: ['photo'] },
  { id: 'film-animation', label: 'Film & animation', words: ['film', 'animation', 'animator', 'motion', 'video', 'cinema'] },
  { id: 'games', label: 'Game design', words: ['game'] },
  { id: 'fine-art', label: 'Fine art', words: ['fine art', 'painting', 'painter', 'sculpt', 'ceramic', 'printmak', 'studio art'] },
  { id: 'engineering', label: 'Engineering', words: ['engineer', 'mechanical', 'electrical', 'robotic', 'computer science', 'software', 'cad'] },
  { id: 'writing', label: 'Writing & journalism', words: ['writ', 'journalis', 'editor', 'copy'] },
  { id: 'marketing', label: 'Marketing & business', words: ['marketing', 'business', 'advertis', 'communications', 'public relations'] },
  { id: 'other', label: 'Something else', words: [] },
] as const;

export type DisciplineId = (typeof DISCIPLINES)[number]['id'];

const byId = new Map<string, (typeof DISCIPLINES)[number]>(DISCIPLINES.map((d) => [d.id, d]));
export const isDiscipline = (id: unknown): id is DisciplineId => typeof id === 'string' && byId.has(id);
export const disciplineLabel = (id: string | null | undefined) => (id ? byId.get(id)?.label ?? '' : '');

/** A first guess from what the student calls themselves, e.g. "Architecture student" -> architecture. */
export function guessDiscipline(...texts: string[]): DisciplineId {
  const text = ` ${texts.join(' ').toLowerCase()} `;
  // Longer phrases first, so "industrial design" wins over "design" words elsewhere.
  const hits = DISCIPLINES.flatMap((d) => d.words.map((w) => ({ id: d.id, w }))).sort((a, b) => b.w.length - a.w.length);
  return hits.find((h) => (h.w.length <= 3 ? new RegExp(`\\b${h.w}\\b`).test(text) : text.includes(h.w)))?.id ?? 'other';
}
