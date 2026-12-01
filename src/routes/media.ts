// Serves uploaded images from R2. Addresses are /media/<asset>/<width>.webp.
// Asset ids are long and random, so an address cannot be guessed.
import type { Env } from '../env.ts';

export const imageKey = (assetId: string, width: number) => `a/${assetId}/${width}.webp`;
export const resumeKey = (assetId: string) => `a/${assetId}/resume.pdf`;

export async function serveMedia(env: Env, assetId: string, file: string, request: Request): Promise<Response> {
  const m = file.match(/^(\d{2,4})\.webp$/);
  if (!/^[a-z]{2}_[a-z0-9]{8,32}$/.test(assetId) || !m) return new Response('Not found', { status: 404 });
  const key = imageKey(assetId, Number(m[1]));
  const etag = request.headers.get('If-None-Match');
  const object = await env.FILES.get(key, etag ? { onlyIf: { etagDoesNotMatch: etag.replace(/"/g, '') } } : undefined);
  if (!object) return new Response('Not found', { status: 404 });
  const headers = new Headers({
    // Stored as WebP, or JPEG from browsers that cannot make WebP (Safari).
    'Content-Type': object.httpMetadata?.contentType ?? 'image/webp',
    'Cache-Control': 'public, max-age=31536000, immutable',
    'X-Content-Type-Options': 'nosniff',
    ETag: object.httpEtag,
  });
  if (!('body' in object) || !object.body) return new Response(null, { status: 304, headers });
  return new Response(object.body, { headers });
}

export async function serveResume(env: Env, assetId: string, downloadName: string): Promise<Response> {
  const object = await env.FILES.get(resumeKey(assetId));
  if (!object) return new Response('Not found', { status: 404 });
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${downloadName.replace(/[^\w.-]+/g, '-')}"`,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
