// Prepares images in the browser before upload: decode (respecting EXIF
// orientation), resize to WebP at each stored width, and sample a few colours
// so Claude can build a palette from the student's own work. Portfolio PDFs are
// split into one image per page with pdf.js.

export class ImageProblem extends Error {}

type Drawable = ImageBitmap | HTMLCanvasElement | HTMLImageElement | OffscreenCanvas;
type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

export interface PreparedImage {
  width: number;
  height: number;
  colors: string[];
  /** One WebP per stored width, smallest first. */
  files: { width: number; blob: Blob }[];
  /** A small object URL for the thumbnail while uploading. */
  preview: Blob;
}

const HEIC = /\.(heic|heif)$/i;
export const isHeic = (file: File) => /image\/hei[cf]/i.test(file.type) || HEIC.test(file.name);
export const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
export const isImageFile = (file: File) => file.type.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif|tiff?)$/i.test(file.name);

function makeCanvas(w: number, h: number): AnyCanvas {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function context(c: AnyCanvas): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D {
  const ctx = c.getContext('2d', { alpha: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new ImageProblem('Your browser could not prepare this image. Try a different browser.');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return ctx;
}

function sizeOf(src: Drawable): { w: number; h: number } {
  if (src instanceof HTMLImageElement) return { w: src.naturalWidth, h: src.naturalHeight };
  return { w: src.width, h: src.height };
}

/** Decodes an image file, turned the right way up. */
export async function decode(file: File): Promise<Drawable> {
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(file, { imageOrientation: 'from-image' });
    } catch { /* try an <img> instead */ }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    if (!img.naturalWidth) throw new Error('empty');
    return img;
  } catch {
    if (isHeic(file)) {
      throw new ImageProblem('This browser cannot open HEIC photos. On your phone or Mac, export it as a JPG (or set the camera to "Most Compatible"), then add it again.');
    }
    throw new ImageProblem('We could not open this image. Try saving it as a JPG or PNG and add it again.');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function toWebp(c: AnyCanvas, quality: number): Promise<Blob> {
  let blob: Blob | null;
  if ('convertToBlob' in c) blob = await c.convertToBlob({ type: 'image/webp', quality });
  else blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/webp', quality));
  if (!blob) throw new ImageProblem('Your browser could not prepare this image. Try again, or use a different browser.');
  if (blob.type === 'image/webp') return blob;
  // Safari cannot encode WebP: send JPEG, on white so transparent areas do not turn black.
  const w = c.width;
  const h = c.height;
  const flat: AnyCanvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  const ctx = flat.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) throw new ImageProblem('Your browser could not prepare this image. Try again, or use a different browser.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(c as CanvasImageSource, 0, 0);
  const jpeg = 'convertToBlob' in flat
    ? await flat.convertToBlob({ type: 'image/jpeg', quality: Math.max(quality, 0.85) })
    : await new Promise<Blob | null>((r) => (flat as HTMLCanvasElement).toBlob(r, 'image/jpeg', Math.max(quality, 0.85)));
  if (!jpeg || jpeg.type !== 'image/jpeg') throw new ImageProblem('This browser could not prepare this image. Please try a recent Chrome, Edge, Firefox or Safari.');
  return jpeg;
}

/** Which widths to store: every configured width up to the original, and always the smallest. */
export function widthsFor(original: number, widths: number[]): number[] {
  const sorted = [...widths].sort((a, b) => a - b);
  const fit = sorted.filter((w) => w <= original);
  return fit.length ? fit : [sorted[0]];
}

/* ---------- colours ---------- */

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');

/**
 * Up to `max` representative colours: pixels are grouped into coarse buckets
 * (4 bits a channel), the biggest buckets win, and near-duplicates are skipped.
 */
export function sampleColors(data: Uint8ClampedArray, max = 6): string[] {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const k = buckets.get(key);
    if (k) { k.n++; k.r += r; k.g += g; k.b += b; } else buckets.set(key, { n: 1, r, g, b });
  }
  const ranked = [...buckets.values()].map((k) => ({ n: k.n, rgb: [k.r / k.n, k.g / k.n, k.b / k.n] as const })).sort((a, b) => b.n - a.n);
  const out: (readonly [number, number, number])[] = [];
  const far = (p: readonly number[], q: readonly number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 48;
  for (const c of ranked) {
    if (out.every((o) => far(o, c.rgb))) out.push(c.rgb);
    if (out.length >= max) break;
  }
  return out.map(([r, g, b]) => `#${hex2(r)}${hex2(g)}${hex2(b)}`);
}

function colorsOf(src: Drawable): string[] {
  const { w, h } = sizeOf(src);
  const scale = Math.min(1, 64 / Math.max(w, h));
  const cw = Math.max(1, Math.round(w * scale));
  const ch = Math.max(1, Math.round(h * scale));
  const c = makeCanvas(cw, ch);
  const ctx = context(c);
  ctx.drawImage(src as CanvasImageSource, 0, 0, cw, ch);
  try {
    return sampleColors(ctx.getImageData(0, 0, cw, ch).data);
  } catch {
    return [];
  }
}

/* ---------- the pipeline ---------- */

/** Resizes a decoded image (or a rendered PDF page) to WebP at each stored width and samples its colours. */
export async function prepare(src: Drawable, widths: number[]): Promise<PreparedImage> {
  const { w, h } = sizeOf(src);
  if (!w || !h) throw new ImageProblem('This image looks empty. Try exporting it again.');
  const targets = widthsFor(w, widths);
  const files: { width: number; blob: Blob }[] = [];
  // Largest first, each smaller size drawn from the one before: sharper than one big jump.
  let from: Drawable = src;
  let smallest: AnyCanvas | null = null;
  for (const tw of [...targets].reverse()) {
    const th = Math.max(1, Math.round((h * tw) / w));
    const c = makeCanvas(tw, th);
    context(c).drawImage(from as CanvasImageSource, 0, 0, tw, th);
    const quality = tw >= 1600 ? 0.82 : 0.85;
    files.unshift({ width: tw, blob: await toWebp(c, quality) });
    from = c;
    smallest = c;
  }
  const colors = colorsOf(smallest ?? src);
  if ('close' in src && typeof src.close === 'function' && !(src instanceof HTMLImageElement)) (src as ImageBitmap).close();
  return { width: w, height: h, colors, files, preview: files[0].blob };
}

/* ---------- PDFs ---------- */

type PdfDoc = { numPages: number; getPage(n: number): Promise<PdfPage>; destroy(): Promise<void> };
type PdfPage = {
  getViewport(o: { scale: number }): { width: number; height: number };
  render(o: { canvas: HTMLCanvasElement; canvasContext: CanvasRenderingContext2D; viewport: unknown; background?: string }): { promise: Promise<void> };
  cleanup(): void;
};

/** Opens a PDF with pdf.js (loaded only when someone adds a PDF). */
export async function openPdf(file: File): Promise<PdfDoc> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/app/pdf.worker.min.mjs';
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    const task = pdfjs.getDocument({ data });
    const doc = (await task.promise) as unknown as Omit<PdfDoc, 'destroy'>;
    return { numPages: doc.numPages, getPage: (n) => doc.getPage(n), destroy: () => task.destroy() };
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === 'PasswordException') throw new ImageProblem('This PDF is password protected. Save a copy without a password and add it again.');
    throw new ImageProblem('We could not open this PDF. Try exporting it again, or export the pages as JPGs.');
  }
}

/** Renders one PDF page about 2400px wide (capped so huge pages do not run out of memory). */
export async function renderPdfPage(doc: PdfDoc, n: number, targetWidth = 2400): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(n);
  const base = page.getViewport({ scale: 1 });
  let scale = targetWidth / base.width;
  const maxPixels = 16_000_000;
  if (base.width * scale * base.height * scale > maxPixels) scale = Math.sqrt(maxPixels / (base.width * base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new ImageProblem('Your browser could not draw this PDF page.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  page.cleanup();
  return canvas;
}

/** Builds the multipart body the server expects. */
export function uploadForm(kind: 'image' | 'portrait', filename: string, img: PreparedImage): FormData {
  const form = new FormData();
  form.append('meta', JSON.stringify({ kind, filename, width: img.width, height: img.height, colors: img.colors }));
  for (const f of img.files) form.append(`w${f.width}`, f.blob, `w${f.width}.${f.blob.type === 'image/jpeg' ? 'jpg' : 'webp'}`);
  return form;
}
