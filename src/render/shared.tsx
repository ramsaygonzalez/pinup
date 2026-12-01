// Building blocks for the renderer: responsive images, the image-viewer link,
// paragraphs with *italics*, and the contact form fields.
import type { Child } from 'hono/jsx';
import type { ImageRef } from '../content/schema.ts';
import type { SiteView } from './types.ts';

interface ImgProps {
  view: SiteView;
  asset: string;
  alt: string;
  sizes: string;
  eager?: boolean;
  class?: string;
}

/** A responsive image from the student's uploads. */
export function Img({ view, asset, alt, sizes, eager, class: cls }: ImgProps) {
  const size = view.media.size(asset);
  return (
    <img
      class={cls}
      src={view.media.src(asset, 960)}
      srcset={view.media.srcset(asset)}
      sizes={sizes}
      alt={alt}
      width={size?.width}
      height={size?.height}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      fetchpriority={eager ? 'high' : undefined}
    />
  );
}

/** Sizes hint for an image that spans part of a 12-column grid. */
export function sizesFor(width: ImageRef['width'] | 'tile-wide' | 'tile' | 'tile-small'): string {
  switch (width) {
    case 'full':
    case 'tile-wide':
      return '(min-width: 1760px) 1650px, 94vw';
    case 'half':
    case 'tile':
      return '(min-width: 640px) 47vw, 94vw';
    case 'third':
    case 'tile-small':
      return '(min-width: 640px) 31vw, 94vw';
  }
}

/** Opens the image larger in the viewer (see the script in document.tsx). */
export function ViewerLink({ view, shot, children, label }: { view: SiteView; shot: ImageRef; children: Child; label?: string }) {
  return (
    <a href={view.media.large(shot.asset)} data-lightbox data-caption={shot.caption} aria-label={label ?? `Enlarge: ${shot.caption || shot.alt}`}>
      {children}
    </a>
  );
}

/** Text with *italic* spans, used for project descriptions and bios. */
export function Rich({ text }: { text: string }) {
  const parts = text.split(/(\*[^*\n]+\*)/g).filter(Boolean);
  return <>{parts.map((p) => (p.startsWith('*') && p.endsWith('*') && p.length > 2 ? <em>{p.slice(1, -1)}</em> : p))}</>;
}

export function Paragraphs({ items, class: cls }: { items: string[]; class?: string }) {
  return <>{items.filter((p) => p.trim()).map((p) => <p class={cls}><Rich text={p} /></p>)}</>;
}

/**
 * The contact form's fields. site.css styles them.
 * The script in document.tsx sends it without leaving the page.
 */
export function ContactForm({ view, class: cls, button = 'Send message' }: { view: SiteView; class?: string; button?: string }) {
  if (!view.content.contact.enabled) return null;
  if (!view.contactAction) {
    const text = view.base.startsWith('/samples/')
      ? 'This is a sample site, so the contact form is switched off.'
      : 'The contact form switches on when your site is published.';
    return <p class={`${cls ?? ''} contact-off`}>{text}</p>;
  }
  const first = view.content.person.name.split(' ')[0] || 'me';
  return (
    <form class={cls} action={view.contactAction} method="post" data-contact data-thanks={`Thank you. Your message is on its way to ${first}.`}>
      <label>Name
        <input name="name" type="text" autocomplete="name" required maxlength={120} />
      </label>
      <label>Email
        <input name="email" type="email" autocomplete="email" required maxlength={254} />
      </label>
      {view.content.contact.topics.length > 1 && (
        <label>About
          <select name="topic">
            {view.content.contact.topics.map((t) => <option>{t}</option>)}
          </select>
        </label>
      )}
      <label>Message
        <textarea name="message" required minlength={10} maxlength={5000} rows={5}></textarea>
      </label>
      {/* Left empty by people; filled in by spam bots. */}
      <div class="hp" aria-hidden="true">
        <label>Company <input name="company" type="text" tabindex={-1} autocomplete="off" /></label>
      </div>
      <input type="hidden" name="t" value="" />
      <button class="send" type="submit">{button}</button>
      <p class="status" role="status" aria-live="polite"></p>
    </form>
  );
}

/** "Made with Wallspace" — shown on Starter sites. */
export function Badge({ view }: { view: SiteView }) {
  if (!view.badge) return null;
  return <a class="made-with" href={view.brand.url} rel="noopener">Made with {view.brand.name}</a>;
}

/** Turns a URL into short link text: "https://www.instagram.com/x/" -> "instagram.com/x". */
export function linkText(url: string): string {
  return url.replace(/^mailto:/, '').replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
}

/** Only http(s) and mailto links are ever written into a student site. */
export function safeHref(url: string): string | undefined {
  const u = url.trim();
  if (/^mailto:[^\s]+$/i.test(u)) return u;
  if (/^https?:\/\/[^\s]+$/i.test(u)) return u;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/[^\s]*)?$/i.test(u)) return `https://${u}`;
  return undefined;
}
