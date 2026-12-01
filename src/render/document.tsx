// The HTML page around every student-site page: <head>, the student's fonts
// and design tokens, the stylesheet, plus two small scripts (image viewer,
// contact form).
import { raw } from 'hono/html';
import { designTokens, fontFaceCss, normalizeDesign } from '../content/design.ts';
import { SiteBody } from './site.tsx';
import { link, pageDescription, pageTitle, projectPath, type Page, type SiteView } from './types.ts';

function socialImage(view: SiteView, page: Page): string | null {
  const id =
    page.kind === 'project' ? page.project.cover[0]
    : view.content.person.heroImage || view.projects[0]?.cover[0] || view.content.person.portrait;
  if (!id) return null;
  const src = view.media.src(id, 1600);
  return src ? new URL(src, view.origin).href : null;
}

function canonicalPath(page: Page): string {
  switch (page.kind) {
    case 'project': return projectPath(page.project);
    case 'about': return '/about/';
    case 'home': return page.group ? `/g/${page.group.id}/` : '/';
    default: return '/';
  }
}

export function SiteDocument({ view, page }: { view: SiteView; page: Page }) {
  const design = normalizeDesign(view.content.design);
  const tokens = designTokens(design);
  const title = pageTitle(view, page);
  const description = pageDescription(view, page);
  const image = socialImage(view, page);
  const canonical = new URL(canonicalPath(page), view.origin).href;
  const accent = tokens['--accent'];
  const css = `:root{${Object.entries(tokens).map(([k, v]) => `${k}:${v}`).join(';')}}${fontFaceCss(design)}`;
  const l = design.layout;
  const noindex = view.preview || page.kind === 'thanks' || page.kind === 'notFound';
  return (
    <>
      {raw('<!doctype html>')}
      <html lang="en" class="preload">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title}</title>
          <meta name="description" content={description} />
          {!view.preview && <link rel="canonical" href={canonical} />}
          {noindex && <meta name="robots" content="noindex" />}
          <meta name="theme-color" content={tokens['--bg']} />
          <meta property="og:type" content="website" />
          <meta property="og:site_name" content={view.content.person.name} />
          <meta property="og:title" content={title} />
          <meta property="og:description" content={description} />
          <meta property="og:url" content={canonical} />
          {image && <meta property="og:image" content={image} />}
          <meta name="twitter:card" content={image ? 'summary_large_image' : 'summary'} />
          <link rel="icon" href={`data:image/svg+xml,${encodeURIComponent(favicon(view.content.person.name, accent))}`} />
          <link rel="stylesheet" href="/site/base.css" />
          <link rel="stylesheet" href="/site/site.css" />
          <style>{raw(css)}</style>
        </head>
        <body
          data-ground={tokens['color-scheme']}
          data-hero={l.hero}
          data-work={l.work}
          data-project={l.project}
          data-nav={l.nav}
          data-density={l.density}
          data-corners={l.corners}
          data-frame={l.frame}
          data-motif={l.motif}
          data-case={design.type.case}
        >
          <a class="skip" href="#main">Skip to content</a>
          <SiteBody view={view} page={page} design={design} />
          {view.preview && view.base.startsWith('/preview/') && (
            <p class="preview-flag">Draft preview · only you can see this · <a href={link(view, '/')}>home</a></p>
          )}
          {view.base.startsWith('/samples/') && !view.embed && (
            <nav class="preview-flag sample-bar" aria-label={view.brand.name}>
              <a href="/samples"><span aria-hidden="true">← </span>All samples</a>
              <span aria-hidden="true"> · </span>
              <span>A sample {view.brand.name} site</span>
              <span aria-hidden="true"> · </span>
              <a href="/start">Make yours, free</a>
            </nav>
          )}
          <script>{raw(SCRIPT)}</script>
        </body>
      </html>
    </>
  );
}

function favicon(name: string, accent: string): string {
  const letter = (name.trim()[0] ?? 'P').toUpperCase().replace(/[<>&"']/g, '');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#141414"/><text x="32" y="45" font-family="Arial Black,Arial,sans-serif" font-weight="900" font-style="italic" font-size="38" text-anchor="middle" fill="${accent}">${letter}</text></svg>`;
}

// Image viewer (any <a data-lightbox>) and contact form (any <form data-contact>).
// Without JavaScript, image links open the larger image and the form posts normally.
export const SCRIPT = `
addEventListener('load',()=>requestAnimationFrame(()=>document.documentElement.classList.remove('preload')));
(()=>{const links=[...document.querySelectorAll('a[data-lightbox]')];if(!links.length)return;
const d=document.createElement('dialog');d.className='lb';d.setAttribute('aria-label','Image viewer');
d.innerHTML='<div class="lb-top"><span class="lb-count" aria-live="polite"></span><button class="lb-close" type="button">Close</button></div><figure><img alt=""><figcaption></figcaption></figure><button class="lb-nav lb-prev" type="button" aria-label="Previous image">\\u2190</button><button class="lb-nav lb-next" type="button" aria-label="Next image">\\u2192</button>';
document.body.append(d);if(typeof d.showModal!=='function')return;
const img=d.querySelector('img'),cap=d.querySelector('figcaption'),count=d.querySelector('.lb-count'),prev=d.querySelector('.lb-prev'),next=d.querySelector('.lb-next');let at=0;
const show=i=>{at=(i+links.length)%links.length;const l=links[at];img.src=l.href;img.alt=l.querySelector('img')?.alt||'';cap.textContent=l.dataset.caption||'';count.textContent=(at+1)+' / '+links.length;prev.hidden=next.hidden=links.length<2;};
links.forEach((l,i)=>l.addEventListener('click',e=>{if(e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;e.preventDefault();show(i);d.showModal();}));
prev.onclick=()=>show(at-1);next.onclick=()=>show(at+1);d.querySelector('.lb-close').onclick=()=>d.close();
d.addEventListener('click',e=>{if(e.target===d)d.close();});d.addEventListener('keydown',e=>{if(e.key==='ArrowLeft')show(at-1);if(e.key==='ArrowRight')show(at+1);});
d.addEventListener('close',()=>links[at]?.focus());})();
for(const form of document.querySelectorAll('form[data-contact]')){const started=Date.now();const status=form.querySelector('.status');const btn=form.querySelector('button[type=submit]');
const say=(t,s)=>{status.textContent=t;status.dataset.state=s;};
form.addEventListener('submit',async e=>{e.preventDefault();if(!form.reportValidity())return;const data={};new FormData(form).forEach((v,k)=>{data[k]=String(v);});data.t=String(Date.now()-started);btn.disabled=true;say('Sending\\u2026','');
try{const r=await fetch(form.action,{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify(data)});const b=await r.json().catch(()=>({}));
if(r.ok&&b.ok){form.reset();say(form.dataset.thanks,'ok');}else{const f=b.errors?Object.values(b.errors)[0]:undefined;say(String(f||b.error||'Your message could not be sent. Please try again.'),'error');}}
catch{say('Could not reach the server. Check your connection and try again.','error');}finally{btn.disabled=false;}});}
`;
