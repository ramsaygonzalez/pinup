// The live preview: the student's draft in an iframe. Unsaved design tweaks
// show at once through ?design=<base64 JSON>; text changes show after they save.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { Design } from '../../../../content/design.ts';
import type { SiteContent } from '../../../../content/schema.ts';
import { base64Json, cx } from '../../util.ts';

const DESKTOP = 1280;
const PHONE = 390;

export function Preview({ previewUrl, saved, design, saveCount, nonDesignKey }: {
  previewUrl: string;
  saved: SiteContent;
  /** The working copy's design (may be unsaved). */
  design: Design;
  saveCount: number;
  /** The saved content without its design, to tell whether text changed. */
  nonDesignKey: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // On a phone, show the site at phone width; a scaled-down desktop is too small to read.
  const [device, setDevice] = useState<'desktop' | 'phone'>(() => (typeof matchMedia === 'function' && matchMedia('(max-width: 600px)').matches ? 'phone' : 'desktop'));
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [loading, setLoading] = useState(true);
  const path = useRef(previewUrl);
  const shown = useRef({ design: JSON.stringify(saved.design), text: nonDesignKey });
  const [initialSrc] = useState(previewUrl);

  const urlFor = (d: string | null) => `${path.current}${d && d !== JSON.stringify(saved.design) ? `?design=${encodeURIComponent(base64Json(JSON.parse(d)))}` : ''}`;

  function go(url: string) {
    const f = frame.current;
    if (!f) return;
    setLoading(true);
    try {
      f.contentWindow?.location.replace(url);
    } catch {
      f.src = url;
    }
  }

  // Watch the pane size, to scale the desktop view down to fit.
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(([entry]) => setSize({ w: entry.contentRect.width, h: entry.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Design tweaks: show them straight away (debounced a little for colour dragging).
  const designKey = JSON.stringify(design);
  useEffect(() => {
    if (designKey === shown.current.design) return;
    const t = setTimeout(() => {
      shown.current.design = designKey;
      go(urlFor(designKey));
    }, 220);
    return () => clearTimeout(t);
  }, [designKey]);

  // After a save: reload if the text changed (the design is already showing).
  useEffect(() => {
    if (!saveCount) return;
    if (nonDesignKey !== shown.current.text) {
      shown.current = { design: designKey, text: nonDesignKey };
      go(urlFor(designKey));
    }
  }, [saveCount]);

  function onLoad() {
    setLoading(false);
    try {
      const p = frame.current?.contentWindow?.location.pathname;
      if (p && p.startsWith(previewUrl.replace(/\/$/, ''))) path.current = p;
    } catch { /* not readable */ }
  }

  const scale = device === 'desktop' ? Math.min(1, size.w / DESKTOP) : 1;
  const width = device === 'desktop' ? (scale < 1 ? DESKTOP : size.w) : Math.min(PHONE, size.w);
  const height = device === 'desktop' ? size.h / scale : size.h - 24;

  return (
    <section class="preview" aria-label="Preview of your site">
      <div class="preview-bar">
        <div class="seg" role="group" aria-label="Preview size">
          <button type="button" aria-pressed={device === 'desktop'} onClick={() => setDevice('desktop')}>Desktop</button>
          <button type="button" aria-pressed={device === 'phone'} onClick={() => setDevice('phone')}>Phone</button>
        </div>
        <span class="preview-note" aria-live="polite">{loading ? 'Updating preview…' : ''}</span>
        <button type="button" class="btn btn-ghost btn-small" onClick={() => { path.current = previewUrl; go(urlFor(designKey)); }}>Home page</button>
      </div>
      <div class={cx('preview-stage', `is-${device}`)} ref={box}>
        <iframe
          ref={frame}
          title="Your site preview"
          src={initialSrc}
          onLoad={onLoad}
          style={{
            width: `${width}px`,
            height: `${Math.max(200, height)}px`,
            transform: scale < 1 ? `scale(${scale})` : undefined,
          }}
        />
      </div>
    </section>
  );
}
