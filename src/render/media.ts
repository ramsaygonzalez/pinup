// Turns asset ids into image addresses for the renderer.
import { assetVariants, type AssetRow } from '../lib/db.ts';
import type { Media } from './types.ts';

/** Images are stored in R2 at assets/<site>/<asset>/<width>.webp and served at /media/<asset>/<width>.webp */
export const mediaUrl = (assetId: string, width: number) => `/media/${assetId}/${width}.webp`;

export function makeMedia(assets: AssetRow[], urlFor: (assetId: string, width: number) => string = mediaUrl): Media {
  const byId = new Map(assets.filter((a) => a.kind !== 'resume').map((a) => [a.id, { row: a, widths: assetVariants(a) }]));
  const widthsOf = (id: string) => byId.get(id)?.widths ?? [];
  return {
    src(id, width) {
      const w = widthsOf(id);
      if (!w.length) return '';
      const pick = w.find((n) => n >= width) ?? w[w.length - 1];
      return urlFor(id, pick);
    },
    srcset(id) {
      return widthsOf(id).map((n) => `${urlFor(id, n)} ${n}w`).join(', ');
    },
    large(id) {
      const w = widthsOf(id);
      return w.length ? urlFor(id, w[w.length - 1]) : '';
    },
    size(id) {
      const a = byId.get(id)?.row;
      return a && a.width && a.height ? { width: a.width, height: a.height } : null;
    },
    has(id) {
      return widthsOf(id).length > 0;
    },
  };
}
