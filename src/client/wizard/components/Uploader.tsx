// Drag-and-drop uploader for portfolio images and PDFs. Each image is resized
// to WebP in the browser, then sent three at a time with progress and retry.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { AssetInfo } from '../../../shared/api.ts';
import { api, errorText, upload } from '../api.ts';
import { decode, ImageProblem, isImageFile, isPdf, openPdf, prepare, renderPdfPage, uploadForm } from '../images.ts';
import { configStore } from '../state.ts';
import { cx, plural } from '../util.ts';
import { Button, Notice } from './ui.tsx';

type Drawable = Awaited<ReturnType<typeof decode>> | HTMLCanvasElement;

interface Item {
  key: string;
  name: string;
  status: 'waiting' | 'preparing' | 'uploading' | 'error';
  progress: number;
  error?: string;
  /** Problems a retry cannot fix (e.g. a HEIC the browser cannot read). */
  fatal?: boolean;
  thumb?: string;
  source: () => Promise<Drawable>;
  done?: () => void;
}

const CONCURRENCY = 3;
let keySeq = 0;

/** Prepares and uploads one image. Used by the uploader and the portrait picker. */
export async function uploadImage(siteId: string, kind: 'image' | 'portrait', name: string, source: () => Promise<Drawable>, onProgress?: (f: number) => void, onThumb?: (url: string) => void): Promise<AssetInfo> {
  const widths = configStore.get()?.limits.imageWidths ?? [480, 960, 1600, 2400];
  const src = await source();
  const img = await prepare(src, widths);
  // Free a rendered PDF page right away; big pages use a lot of memory.
  if (src instanceof HTMLCanvasElement) { src.width = 0; src.height = 0; }
  onThumb?.(URL.createObjectURL(img.preview));
  const res = await upload(siteId, uploadForm(kind, name, img), { onProgress });
  return res.asset;
}

export function Uploader({ siteId, assets, onUploaded, onRemoved, onBusy, usedIds }: {
  siteId: string;
  /** Images already uploaded (kind 'image'). */
  assets: AssetInfo[];
  onUploaded: (asset: AssetInfo) => void;
  onRemoved: (assetId: string, content?: import('../../../content/schema.ts').SiteContent) => void;
  onBusy?: (busy: boolean) => void;
  /** Images used on the site, so removing one asks first. */
  usedIds?: Set<string>;
}) {
  const config = configStore.use();
  const maxImages = config?.limits.maxImages ?? 80;
  const items = useRef<Item[]>([]);
  const [, setVersion] = useState(0);
  const [message, setMessage] = useState<{ tone: 'error' | 'info'; text: string } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const active = useRef(0);
  const mounted = useRef(true);
  const counts = useRef({ done: 0 });
  const assetCount = useRef(assets.length);
  assetCount.current = assets.length;
  const callbacks = useRef({ onUploaded, onBusy });
  callbacks.current = { onUploaded, onBusy };

  const rerender = () => { if (mounted.current) setVersion((v) => v + 1); };
  const pending = () => items.current.filter((i) => !(i.status === 'error' && i.fatal)).length;

  useEffect(() => {
    mounted.current = true;
    // Dropping a file outside the drop area should not open it in the tab.
    const stop = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    addEventListener('dragover', stop);
    addEventListener('drop', stop);
    return () => {
      mounted.current = false;
      removeEventListener('dragover', stop);
      removeEventListener('drop', stop);
    };
  }, []);

  useEffect(() => {
    callbacks.current.onBusy?.(items.current.some((i) => i.status !== 'error'));
  });

  function pump() {
    while (active.current < CONCURRENCY) {
      const next = items.current.find((i) => i.status === 'waiting');
      if (!next) break;
      active.current++;
      run(next).finally(() => {
        active.current--;
        pump();
        if (!items.current.some((i) => i.status !== 'error')) {
          if (counts.current.done) setAnnounce(`${plural(counts.current.done, 'image')} uploaded.`);
          counts.current.done = 0;
        }
        rerender();
      });
    }
    rerender();
  }

  async function run(item: Item) {
    item.status = 'preparing';
    item.progress = 0;
    item.error = undefined;
    rerender();
    try {
      const asset = await uploadImage(siteId, 'image', item.name, item.source, (f) => {
        item.status = 'uploading';
        item.progress = f;
        rerender();
      }, (thumb) => {
        if (!item.thumb) item.thumb = thumb;
        item.status = 'uploading';
        rerender();
      });
      items.current = items.current.filter((i) => i !== item);
      counts.current.done++;
      callbacks.current.onUploaded(asset);
      if (item.thumb) URL.revokeObjectURL(item.thumb);
      try { item.done?.(); } catch { /* cleanup only */ }
    } catch (e) {
      item.status = 'error';
      item.fatal = e instanceof ImageProblem;
      item.error = errorText(e);
      // The site is full: stop the rest so they do not all fail one by one.
      if ((e as { status?: number }).status === 413 && /limit/i.test(item.error)) {
        for (const other of items.current) if (other.status === 'waiting') { other.status = 'error'; other.fatal = true; other.error = item.error; }
      }
    }
  }

  async function addFiles(list: FileList | File[]) {
    setMessage(null);
    const files = [...list];
    let room = maxImages - assetCount.current - pending();
    let skipped = 0;
    const unsupported: string[] = [];
    for (const file of files) {
      if (isPdf(file)) {
        if (room <= 0) { skipped++; continue; }
        const placeholder: Item = { key: `k${++keySeq}`, name: `${file.name} (reading pages…)`, status: 'preparing', progress: 0, source: async () => { throw new Error('placeholder'); } };
        items.current = [...items.current, placeholder];
        rerender();
        try {
          const doc = await openPdf(file);
          const pages = Math.min(doc.numPages, Math.max(0, maxImages - assetCount.current - pending() + 1));
          let left = pages;
          const release = () => { if (--left <= 0) void doc.destroy(); };
          const pageItems: Item[] = [];
          for (let n = 1; n <= pages; n++) {
            pageItems.push({ key: `k${++keySeq}`, name: `${file.name} p${n}`, status: 'waiting', progress: 0, source: () => renderPdfPage(doc, n), done: release });
          }
          if (doc.numPages > pages) skipped += doc.numPages - pages;
          items.current = items.current.flatMap((i) => (i === placeholder ? pageItems : [i]));
          room = maxImages - assetCount.current - pending();
          if (!pages) void doc.destroy();
        } catch (e) {
          placeholder.status = 'error';
          placeholder.fatal = true;
          placeholder.name = file.name;
          placeholder.error = errorText(e);
        }
        continue;
      }
      if (!isImageFile(file)) { unsupported.push(file.name); continue; }
      if (room <= 0) { skipped++; continue; }
      room--;
      items.current = [...items.current, {
        key: `k${++keySeq}`,
        name: file.name,
        status: 'waiting',
        progress: 0,
        source: () => decode(file),
        error: undefined,
        fatal: false,
      }];
    }
    const notes: string[] = [];
    if (skipped) notes.push(`You can upload up to ${maxImages} images, so ${plural(skipped, 'file was', 'files were')} left out. Remove some to make room.`);
    if (unsupported.length) notes.push(`${unsupported.slice(0, 3).join(', ')}${unsupported.length > 3 ? ' and others' : ''}: Wallspace takes images (JPG, PNG, WebP) and PDFs.`);
    if (notes.length) setMessage({ tone: 'error', text: notes.join(' ') });
    pump();
  }

  function retry(item: Item) {
    item.status = 'waiting';
    item.error = undefined;
    pump();
  }

  function dismiss(item: Item) {
    items.current = items.current.filter((i) => i !== item);
    if (item.thumb) URL.revokeObjectURL(item.thumb);
    item.done?.();
    rerender();
  }

  async function remove(asset: AssetInfo) {
    if (usedIds?.has(asset.id) && !confirm(`${asset.filename ?? 'This image'} is used on your site. Remove it from your site and delete it?`)) return;
    setRemoving(asset.id);
    setMessage(null);
    try {
      const res = await api.deleteAsset(siteId, asset.id);
      onRemoved(asset.id, res.content);
      setAnnounce(`${asset.filename ?? 'Image'} removed.`);
    } catch (e) {
      setMessage({ tone: 'error', text: errorText(e) });
    } finally {
      setRemoving(null);
    }
  }

  const list = items.current;
  const failed = list.filter((i) => i.status === 'error');
  const working = list.length - failed.length;
  const full = assets.length >= maxImages;

  return (
    <div class="uploader">
      <div
        class={cx('dropzone', dragging && 'is-dragging', full && 'is-full')}
        onDragEnter={(e) => { e.preventDefault(); setDragging(true); }}
        onDragOver={(e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; }}
        onDragLeave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) setDragging(false); }}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer?.files.length) void addFiles(e.dataTransfer.files);
        }}
      >
        <div class="dropzone-art" aria-hidden="true">
          <span class="mini-card mini-1" /><span class="mini-card mini-2" /><span class="mini-card mini-3" />
        </div>
        <p class="dropzone-title">Drop images or PDFs here</p>
        <p class="hint">JPG, PNG, WebP, or a portfolio PDF (we split it into pages). Up to {maxImages} images.</p>
        <Button variant="primary" onClick={() => input.current?.click()} disabled={full}>Choose files</Button>
        <input
          ref={input}
          class="sr-only"
          type="file"
          multiple
          accept="image/*,.heic,.heif,application/pdf,.pdf"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const files = e.currentTarget.files;
            if (files?.length) void addFiles(files);
            e.currentTarget.value = '';
          }}
        />
      </div>

      {message && <Notice tone={message.tone}><p>{message.text}</p></Notice>}

      <p class="sr-only" aria-live="polite">{announce}</p>
      {(working > 0 || assets.length > 0) && (
        <p class="upload-count" aria-live="polite">
          {plural(assets.length, 'image')} uploaded{working > 0 ? `, ${working} on the way` : ''}.
        </p>
      )}

      <ul class="thumbs" aria-label="Your images">
        {list.map((item) => (
          <li key={item.key} class={cx('thumb', `is-${item.status}`)}>
            <div class="thumb-img">
              {item.thumb ? <img src={item.thumb} alt="" /> : <span class="thumb-placeholder" aria-hidden="true" />}
              {item.status !== 'error' && (
                <div class="thumb-progress" role="progressbar" aria-label={`Uploading ${item.name}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(item.progress * 100)}>
                  <span style={{ width: `${item.status === 'uploading' ? Math.max(6, item.progress * 100) : item.status === 'preparing' ? 4 : 0}%` }} />
                </div>
              )}
            </div>
            <p class="thumb-name" title={item.name}>{item.name}</p>
            <p class="thumb-status">
              {item.status === 'waiting' && 'Waiting'}
              {item.status === 'preparing' && 'Preparing'}
              {item.status === 'uploading' && `${Math.round(item.progress * 100)}%`}
            </p>
            {item.status === 'error' && (
              <div class="thumb-error" role="alert">
                <p>{item.error}</p>
                <div class="thumb-actions">
                  {!item.fatal && <Button size="small" onClick={() => retry(item)}>Retry</Button>}
                  <Button size="small" variant="ghost" onClick={() => dismiss(item)}>Dismiss</Button>
                </div>
              </div>
            )}
          </li>
        ))}
        {[...assets].reverse().map((a) => (
          <li key={a.id} class="thumb is-done">
            <div class="thumb-img">{a.thumb ? <img src={a.thumb} alt="" loading="lazy" /> : <span class="thumb-placeholder" aria-hidden="true" />}</div>
            <p class="thumb-name" title={a.filename ?? ''}>{a.filename ?? 'Image'}</p>
            <button type="button" class="thumb-remove" onClick={() => remove(a)} disabled={removing === a.id} aria-label={`Remove ${a.filename ?? 'image'}`}>
              {removing === a.id ? '…' : '×'}
            </button>
          </li>
        ))}
      </ul>
      {failed.length > 1 && (
        <div class="row">
          {failed.some((i) => !i.fatal) && <Button size="small" onClick={() => failed.filter((i) => !i.fatal).forEach(retry)}>Retry all</Button>}
          <Button size="small" variant="ghost" onClick={() => failed.forEach(dismiss)}>Dismiss all</Button>
        </div>
      )}
    </div>
  );
}
