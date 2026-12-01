// Draws a student's site from their personal design. One renderer, many
// arrangements: the design picks the hero, how work is listed, how a project
// page is laid out, the navigation, framing, density and motif. site.css reads
// the same choices from data attributes on <body>, and the student's fonts and
// colours arrive as CSS custom properties (see content/design.ts).
import type { Child } from 'hono/jsx';
import { getFont, type Design } from '../content/design.ts';
import type { Group, ImageRef, Project } from '../content/schema.ts';
import { Badge, ContactForm, Img, linkText, Paragraphs, safeHref, sizesFor, ViewerLink } from './shared.tsx';
import { groupPath, initials, link, projectPath, type Page, type SiteView } from './types.ts';

interface P { view: SiteView; design: Design }

const two = (n: number) => String(n + 1).padStart(2, '0');

/** Largest font size (in cqw) at which `text` still fits on one line in the display font. */
function fitCap(text: string, design: Design, room = 92): number {
  const font = getFont(design.fonts.display);
  let em = font?.width ?? 0.56;
  if (design.type.case === 'upper') em *= 1.17;
  if (design.type.weight === 'black' || design.type.weight === 'bold') em *= 1.06;
  if (design.type.tracking === 'wide') em += 0.06;
  if (design.type.tracking === 'tight') em -= 0.02;
  const longestWord = Math.max(...text.split(/\s+/).map((w) => w.length), 1);
  // Whole text on one line where it can be; never let a single word overflow.
  return Math.min(room / (Math.max(text.length, 4) * em), (room - 2) / (longestWord * em));
}

const fitStyle = (text: string, design: Design, room?: number) => `--fit:${fitCap(text, design, room).toFixed(2)}cqw`;

/** The kind of an image wherever it appears in a project, so covers are framed correctly. */
function kindOf(project: Project, asset: string): ImageRef['kind'] {
  return [...project.gallery, ...project.process].find((s) => s.asset === asset)?.kind ?? 'photo';
}
function altOf(project: Project, asset: string): string {
  return [...project.gallery, ...project.process].find((s) => s.asset === asset)?.alt ?? project.title;
}

function Links({ view, about = true }: { view: SiteView; about?: boolean }) {
  return (
    <p class="links">
      {view.content.person.links.map((l) => {
        const href = safeHref(l.url);
        return href ? <a href={href} rel="me noopener" target={view.newTabLinks ? '_blank' : undefined}>{l.label || linkText(l.url)}</a> : null;
      })}
      {about && <a href={link(view, '/about/')}>About</a>}
    </p>
  );
}

/* ---------------- Navigation ---------------- */

function Nav({ view, design, current }: P & { current?: 'work' | 'about' }) {
  const p = view.content.person;
  return (
    <header class="nav">
      <a class="nav-name" href={link(view, '/')}>
        <span class="nav-mark" aria-hidden="true">{initials(p.name)}</span>
        <span class="nav-text">{p.name || 'Portfolio'}</span>
      </a>
      {design.layout.nav === 'side' && p.headline && <p class="nav-headline">{p.headline}</p>}
      <nav aria-label="Main">
        <a href={`${link(view, '/')}#work`} aria-current={current === 'work' ? 'page' : undefined}>Work</a>
        <a href={link(view, '/about/')} aria-current={current === 'about' ? 'page' : undefined}>About</a>
        {view.content.contact.enabled && <a href="#contact">Contact</a>}
      </nav>
    </header>
  );
}

/* ---------------- Home ---------------- */

function Hero({ view, design, group }: P & { group?: Group }) {
  const p = view.content.person;
  const name = p.name || 'Portfolio';
  const label = [p.headline, p.location].filter(Boolean).join(' · ');
  const feature = p.heroImage || p.portrait || view.projects[0]?.cover[0] || '';
  const featureAlt = feature === p.portrait ? name : `Work by ${name}`;

  if (group) {
    return (
      <section class="hero hero-group">
        <p class="lbl">{name}</p>
        <h1 class="d hero-title" style={fitStyle(group.label, design)}>{group.label}</h1>
        {group.intro && <p class="hero-intro">{group.intro}</p>}
      </section>
    );
  }

  switch (design.layout.hero) {
    case 'statement':
      return (
        <section class="hero hero-statement">
          <p class="lbl">{[name, label].filter(Boolean).join(' — ')}</p>
          <h1 class="d hero-title"><span class="sr">{name}: </span>{p.intro || p.headline || name}</h1>
          <Links view={view} />
        </section>
      );
    case 'feature':
      return (
        <section class="hero hero-feature">
          {feature && <div class="hero-media"><Img view={view} asset={feature} alt={featureAlt} sizes="100vw" eager /></div>}
          <div class="hero-over">
            <h1 class="d hero-title" style={fitStyle(name, design)}>{name}</h1>
            {label && <p class="lbl">{label}</p>}
          </div>
          <div class="hero-below">
            {p.intro && <p class="hero-intro">{p.intro}</p>}
            <Links view={view} />
          </div>
        </section>
      );
    case 'split':
      return (
        <section class="hero hero-split">
          <div class="hero-text">
            {label && <p class="lbl">{label}</p>}
            <h1 class="d hero-title" style={fitStyle(name, design, 44)}>{name}</h1>
            {p.intro && <p class="hero-intro">{p.intro}</p>}
            <Links view={view} />
          </div>
          {feature && <div class="hero-media"><Img view={view} asset={feature} alt={featureAlt} sizes="(min-width: 760px) 45vw, 94vw" eager /></div>}
        </section>
      );
    case 'minimal':
      return (
        <section class="hero hero-minimal">
          <h1 class="d hero-title">{name}</h1>
          <p class="hero-intro">{[p.headline, p.intro].filter(Boolean).join('. ').replace(/\.\./g, '.')}</p>
        </section>
      );
    case 'name':
    default:
      return (
        <section class="hero hero-name">
          {label && <p class="lbl">{label}</p>}
          <h1 class="d hero-title" style={fitStyle(name, design)}>{name}</h1>
          <div class="hero-sub">
            {p.intro && <p class="hero-intro">{p.intro}</p>}
            <Links view={view} />
          </div>
        </section>
      );
  }
}

function Cover({ view, project, sizes, eager, crop }: { view: SiteView; project: Project; sizes: string; eager?: boolean; crop: boolean }) {
  if (project.cover.length > 1) {
    return (
      <div class="cover strip">
        {project.cover.map((id) => <Img view={view} asset={id} alt={altOf(project, id)} sizes="(min-width: 640px) 18vw, 30vw" eager={eager} />)}
      </div>
    );
  }
  const id = project.cover[0];
  const kind = kindOf(project, id);
  return (
    <div class={`cover k-${kind}${crop && kind === 'photo' ? ' crop' : ''}`}>
      <Img view={view} asset={id} alt={altOf(project, id)} sizes={sizes} eager={eager} />
    </div>
  );
}

function Num({ design, i }: { design: Design; i: number }) {
  return design.layout.motif === 'numbers' || design.layout.work === 'index' ? <span class="num">{two(i)}</span> : null;
}

function WorkList({ view, design, filter }: P & { filter?: Group }) {
  const items = filter ? view.projects.filter((p) => p.group === filter.id) : view.projects;
  const chips = view.groups.length >= 2
    ? [
        { label: 'All', href: `${link(view, '/')}#work`, on: !filter, count: view.projects.length },
        ...view.groups.map((g) => ({ label: g.label, href: `${link(view, groupPath(g))}#work`, on: filter?.id === g.id, count: view.projects.filter((p) => p.group === g.id).length })),
      ]
    : [];
  const layout = design.layout.work;
  const href = (p: Project) => link(view, projectPath(p));

  let list: Child;
  if (layout === 'index') {
    list = (
      <ol class="w-index">
        {items.map((p, i) => (
          <li>
            <a href={href(p)}>
              <span class="num">{two(i)}</span>
              <span class="d w-title">{p.title}</span>
              <span class="w-kind lbl">{p.kind}</span>
              <span class="w-thumb"><Cover view={view} project={p} sizes="200px" crop /></span>
            </a>
          </li>
        ))}
      </ol>
    );
  } else if (layout === 'rows') {
    list = (
      <ul class="w-rows">
        {items.map((p, i) => (
          <li>
            <a href={href(p)}>
              <Cover view={view} project={p} sizes={sizesFor('tile')} eager={i < 1} crop />
              <div class="w-text">
                <Num design={design} i={i} />
                <h2 class="d w-title">{p.title}</h2>
                <p class="w-summary">{p.summary}</p>
                {p.tags && <p class="lbl">{p.tags}</p>}
                <span class="w-more">View project <span aria-hidden="true">→</span></span>
              </div>
            </a>
          </li>
        ))}
      </ul>
    );
  } else if (layout === 'stack') {
    list = (
      <ul class="w-stack">
        {items.map((p, i) => (
          <li>
            <a href={href(p)}>
              <Cover view={view} project={p} sizes={sizesFor('full')} eager={i < 1} crop />
              <div class="w-cap">
                <Num design={design} i={i} />
                <h2 class="d w-title">{p.title}</h2>
                <p class="w-summary">{p.summary}</p>
              </div>
            </a>
          </li>
        ))}
      </ul>
    );
  } else {
    // grid (cropped, even) and masonry (natural shapes, in columns)
    list = (
      <ul class={layout === 'masonry' ? 'w-masonry' : 'w-grid'}>
        {items.map((p, i) => (
          <li>
            <a href={href(p)}>
              <Cover view={view} project={p} sizes={sizesFor(layout === 'masonry' ? 'tile-small' : 'tile')} eager={i < 2} crop={layout === 'grid'} />
              <div class="w-cap">
                <Num design={design} i={i} />
                <h2 class="d w-title">{p.title}</h2>
                {p.tags && <p class="lbl">{p.tags}</p>}
              </div>
            </a>
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section id="work" class="work" aria-label="Work">
      <div class="section-head">
        <h2 class="lbl">{filter ? filter.label : 'Selected work'}</h2>
        {chips.length > 0 && (
          <nav class="chips" aria-label="Filter work">
            {chips.map((c) => <a href={c.href} aria-current={c.on ? 'page' : undefined}>{c.label}<span>{c.count}</span></a>)}
          </nav>
        )}
      </div>
      {list}
    </section>
  );
}

function AboutTeaser({ view }: P) {
  const { person: p, about: a } = view.content;
  if (!a.short && !a.education.length && !p.portrait) return null;
  const now = a.experience.filter((e) => /present|now|current/i.test(e.when));
  return (
    <section class={`teaser${p.portrait ? ' has-photo' : ''}`} aria-labelledby="about-h">
      {p.portrait && (
        <figure class="teaser-photo">
          <Img view={view} asset={p.portrait} alt={p.name} sizes="(min-width: 760px) 28vw, 70vw" />
        </figure>
      )}
      <div class="teaser-text">
        <h2 id="about-h" class="lbl">About</h2>
        {a.short && <p class="teaser-bio">{a.short}</p>}
        <dl class="facts-inline">
          {a.education[0] && <div><dt class="lbl">Studying</dt><dd>{[a.education[0].what, a.education[0].where].filter(Boolean).join(', ')}</dd></div>}
          {now[0] && <div><dt class="lbl">Now</dt><dd>{[now[0].role, now[0].org].filter(Boolean).join(', ')}</dd></div>}
          {a.skills.length > 0 && <div><dt class="lbl">Tools</dt><dd>{a.skills.slice(0, 6).join(', ')}</dd></div>}
        </dl>
        <a class="btn" href={link(view, '/about/')}>More about {p.name.split(' ')[0] || 'me'}</a>
      </div>
    </section>
  );
}

/* ---------------- Project ---------------- */

function Shot({ view, shot, eager, force }: { view: SiteView; shot: ImageRef; eager?: boolean; force?: ImageRef['width'] }) {
  const width = force ?? shot.width;
  return (
    <figure class={`shot w-${width} k-${shot.kind}`}>
      <ViewerLink view={view} shot={shot}>
        <Img view={view} asset={shot.asset} alt={shot.alt} sizes={sizesFor(width)} eager={eager} />
      </ViewerLink>
      {shot.caption && <figcaption>{shot.caption}</figcaption>}
    </figure>
  );
}

function Facts({ project }: { project: Project }) {
  const facts = project.facts.filter((f) => f.label && f.value);
  if (!facts.length && !project.kind) return null;
  return (
    <dl class="facts">
      {project.kind && <div><dt class="lbl">Type</dt><dd>{project.kind}</dd></div>}
      {facts.map((f) => <div><dt class="lbl">{f.label}</dt><dd>{f.value}</dd></div>)}
    </dl>
  );
}

function Palette({ project }: { project: Project }) {
  if (!project.palette.length) return null;
  return (
    <ul class="palette" aria-label="Colour palette">
      {project.palette.map((c) => <li><span class="swatch" style={`background:${c.hex}`}></span><span class="lbl">{c.name ? `${c.name} ` : ''}{c.hex}</span></li>)}
    </ul>
  );
}

function Process({ view, project }: { view: SiteView; project: Project }) {
  if (!project.process.length) return null;
  return (
    <section class="process" aria-labelledby="process-h">
      <div class="section-head"><h2 id="process-h" class="lbl">Process</h2></div>
      {project.processIntro && <p class="process-intro">{project.processIntro}</p>}
      <div class="shots">{project.process.map((s) => <Shot view={view} shot={s} />)}</div>
    </section>
  );
}

function Crumbs({ view, project }: { view: SiteView; project: Project }) {
  const group = view.groups.find((g) => g.id === project.group);
  return (
    <p class="crumbs lbl">
      <a href={`${link(view, '/')}#work`}>Work</a>
      {group && view.groups.length >= 2 && <><span aria-hidden="true"> / </span><a href={`${link(view, groupPath(group))}#work`}>{group.label}</a></>}
    </p>
  );
}

function NextProject({ view, design, project, next, index }: P & { project: Project; next: Project; index: number }) {
  if (next.id === project.id) return null;
  return (
    <nav class="next" aria-label="More work">
      <a href={link(view, projectPath(next))}>
        <span class="lbl">Next project{design.layout.motif === 'numbers' ? ` · ${two((index + 1) % view.projects.length)}` : ''}</span>
        <span class="d next-title">{next.title}</span>
      </a>
      <a class="lbl all" href={`${link(view, '/')}#work`}>All work</a>
    </nav>
  );
}

function ProjectPage({ view, design, project, next, index }: P & { project: Project; next: Project; index: number }) {
  const layout = design.layout.project;
  const [lead, ...rest] = project.gallery;
  const num = design.layout.motif === 'numbers' ? <span class="num">{two(index)}</span> : null;

  if (layout === 'sidebar') {
    return (
      <article class="project p-sidebar">
        <div class="p-side">
          <Crumbs view={view} project={project} />
          {num}
          <h1 class="d p-title">{project.title}</h1>
          <p class="p-summary">{project.summary}</p>
          {project.description.length > 0 && <div class="prose"><Paragraphs items={project.description} /></div>}
          {project.note && <p class="p-note">{project.note}</p>}
          <Facts project={project} />
          <Palette project={project} />
        </div>
        <div class="p-images">
          <div class="shots">{project.gallery.map((s, i) => <Shot view={view} shot={s} eager={i === 0} />)}</div>
          <Process view={view} project={project} />
        </div>
        <NextProject view={view} design={design} project={project} next={next} index={index} />
      </article>
    );
  }

  if (layout === 'magazine') {
    // Paragraphs and images take turns.
    const paras = project.description;
    const blocks: Child[] = [];
    const n = Math.max(paras.length, rest.length);
    for (let i = 0; i < n; i++) {
      if (paras[i]) blocks.push(<div class="prose m-para"><Paragraphs items={[paras[i]]} /></div>);
      if (rest[i]) blocks.push(<Shot view={view} shot={rest[i]} />);
    }
    return (
      <article class="project p-magazine">
        <header class="p-head">
          <Crumbs view={view} project={project} />
          {num}
          <h1 class="d p-title" style={fitStyle(project.title, design)}>{project.title}</h1>
          <p class="p-summary">{project.summary}</p>
          <Facts project={project} />
        </header>
        {lead && <div class="m-lead"><Shot view={view} shot={lead} force="full" eager /></div>}
        <div class="m-flow">{blocks}</div>
        {project.note && <p class="p-note">{project.note}</p>}
        <Palette project={project} />
        <Process view={view} project={project} />
        <NextProject view={view} design={design} project={project} next={next} index={index} />
      </article>
    );
  }

  // classic
  return (
    <article class="project p-classic">
      <header class="p-head">
        <Crumbs view={view} project={project} />
        {num}
        <h1 class="d p-title" style={fitStyle(project.title, design)}>{project.title}</h1>
        <div class="p-intro">
          <div>
            <p class="p-summary">{project.summary}</p>
            {project.description.length > 0 && <div class="prose"><Paragraphs items={project.description} /></div>}
            {project.note && <p class="p-note">{project.note}</p>}
          </div>
          <Facts project={project} />
        </div>
      </header>
      {lead && <div class="c-lead"><Shot view={view} shot={lead} force="full" eager /></div>}
      {rest.length > 0 && <div class="shots">{rest.map((s) => <Shot view={view} shot={s} />)}</div>}
      <Palette project={project} />
      <Process view={view} project={project} />
      <NextProject view={view} design={design} project={project} next={next} index={index} />
    </article>
  );
}

/* ---------------- About ---------------- */

function AboutPage({ view }: P) {
  const { person: p, about: a } = view.content;
  const skills = [...a.skills, ...a.strengths];
  const bio = (a.bio.length ? a.bio : [a.short]).filter(Boolean);
  return (
    <article class="about">
      <header class={`about-head${p.portrait ? ' has-photo' : ''}`}>
        <div>
          <p class="lbl">About</p>
          <h1 class="d about-title">{a.greeting || p.name}</h1>
          {bio[0] && <p class="about-lede">{bio[0]}</p>}
          {bio.slice(1).map((t) => <p class="about-p">{t}</p>)}
          <Links view={view} about={false} />
        </div>
        {p.portrait && <figure class="about-photo"><Img view={view} asset={p.portrait} alt={p.name} sizes="(min-width: 760px) 34vw, 80vw" eager /></figure>}
      </header>

      {a.experience.length > 0 && (
        <section class="cv-block">
          <div class="section-head"><h2 class="lbl">Experience</h2></div>
          <ol class="jobs">
            {a.experience.map((j) => (
              <li>
                <p class="lbl when">{j.when}</p>
                <div>
                  <p class="role">{j.role}{j.org && <span> · {j.org}</span>}</p>
                  {j.place && <p class="place">{j.place}</p>}
                  {j.text && <p class="job-text">{j.text}</p>}
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}

      <section class="cv-cols">
        {a.education.length > 0 && (
          <div>
            <div class="section-head"><h2 class="lbl">Education</h2></div>
            <ul class="plain">{a.education.map((e) => <li><strong>{e.what}</strong><span>{[e.where, e.when].filter(Boolean).join(' · ')}</span></li>)}</ul>
          </div>
        )}
        {skills.length > 0 && (
          <div>
            <div class="section-head"><h2 class="lbl">Skills</h2></div>
            <ul class="tags">{skills.map((s) => <li>{s}</li>)}</ul>
          </div>
        )}
        {a.languages.length > 0 && (
          <div>
            <div class="section-head"><h2 class="lbl">Languages</h2></div>
            <ul class="plain">{a.languages.map((l) => <li>{l}</li>)}</ul>
          </div>
        )}
      </section>
      {view.resumeUrl && <p class="resume"><a class="btn" href={view.resumeUrl}>Download résumé (PDF)</a></p>}
    </article>
  );
}

/* ---------------- Shared sections ---------------- */

function Contact({ view }: P) {
  const p = view.content.person;
  if (!view.content.contact.enabled && !p.publicEmail && !p.links.length) return null;
  return (
    <section id="contact" class="contact">
      <div class="contact-side">
        <h2 class="d contact-title">Get in touch</h2>
        {p.availability && <p class="contact-avail">{p.availability}</p>}
        <ul class="contact-links">
          {p.publicEmail && <li><a href={`mailto:${p.publicEmail}`}>{p.publicEmail}</a></li>}
          {p.links.map((l) => {
            const href = safeHref(l.url);
            return href ? <li><a href={href} rel="me noopener" target={view.newTabLinks ? '_blank' : undefined}>{l.label || linkText(l.url)}</a></li> : null;
          })}
          {view.resumeUrl && <li><a href={view.resumeUrl}>Résumé (PDF)</a></li>}
        </ul>
      </div>
      <ContactForm view={view} class="form" />
    </section>
  );
}

function Footer({ view }: P) {
  return (
    <footer class="foot">
      <span>© {view.year} {view.content.person.name}</span>
      <Badge view={view} />
    </footer>
  );
}

function Message({ view, title, text }: P & { title: string; text: string }) {
  return (
    <section class="message">
      <h1 class="d hero-title">{title}</h1>
      <p class="hero-intro">{text}</p>
      <a class="btn" href={link(view, '/')}>Back to the work</a>
    </section>
  );
}

export function SiteBody({ view, page, design }: P & { page: Page }) {
  const current = page.kind === 'about' ? 'about' : page.kind === 'home' || page.kind === 'project' ? 'work' : undefined;
  const first = view.content.person.name.split(' ')[0] || 'me';
  return (
    <div class="site">
      <Nav view={view} design={design} current={current} />
      <div class="page">
        <main id="main">
          {page.kind === 'home' && (
            <>
              <Hero view={view} design={design} group={page.group} />
              <WorkList view={view} design={design} filter={page.group} />
              {!page.group && <AboutTeaser view={view} design={design} />}
            </>
          )}
          {page.kind === 'project' && <ProjectPage view={view} design={design} project={page.project} next={page.next} index={page.index} />}
          {page.kind === 'about' && <AboutPage view={view} design={design} />}
          {page.kind === 'thanks' && <Message view={view} design={design} title="Thank you" text={`Your message is on its way to ${first}.`} />}
          {page.kind === 'notFound' && <Message view={view} design={design} title="Not found" text="That page is not here. It may have moved." />}
        </main>
        {page.kind !== 'thanks' && <Contact view={view} design={design} />}
        <Footer view={view} design={design} />
      </div>
    </div>
  );
}
