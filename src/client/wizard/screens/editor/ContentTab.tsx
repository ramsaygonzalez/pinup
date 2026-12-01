// Content tab: everything the site says, in collapsible sections.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ImageRef, Project, SiteContent } from '../../../../content/schema.ts';
import type { AssetInfo } from '../../../../shared/api.ts';
import { Uploader } from '../../components/Uploader.tsx';
import { Button, Checkbox, Notice, Section, SelectField, TextField } from '../../components/ui.tsx';
import { imagesOf } from '../../site.ts';
import { cx, plural, slugify } from '../../util.ts';
import type { EditorProps } from './Editor.tsx';

type Update = EditorProps['update'];

const move = <T,>(list: T[], i: number, by: number) => {
  const j = i + by;
  if (j < 0 || j >= list.length) return;
  [list[i], list[j]] = [list[j], list[i]];
};

/** Every image id used anywhere in the content. */
function usedIds(c: SiteContent): Set<string> {
  const ids = new Set<string>();
  if (c.person.portrait) ids.add(c.person.portrait);
  if (c.person.heroImage) ids.add(c.person.heroImage);
  for (const p of c.projects) {
    p.cover.forEach((id) => ids.add(id));
    p.gallery.forEach((g) => ids.add(g.asset));
    p.process.forEach((g) => ids.add(g.asset));
  }
  return ids;
}

const newImage = (asset: string): ImageRef => ({ asset, alt: '', caption: '', kind: 'photo', width: 'full' });

export function ContentTab(props: EditorProps) {
  const { site, setSite, content, update } = props;
  const [assetsAnnounce, setAssetsAnnounce] = useState('');
  const images = site.assets.filter((a) => a.kind !== 'resume');
  const assetById = new Map(site.assets.map((a) => [a.id, a]));
  const used = usedIds(content);
  const c = content;
  const p = c.person;

  return (
    <div class="tab-content">
      <p class="sr-only" aria-live="polite">{assetsAnnounce}</p>
      <Section title="You" summary={p.headline || p.name} open>
        <TextField label="Name" path="person.name" value={p.name} onValue={(v) => update((x) => { x.person.name = v; })} maxLength={80} />
        <TextField label="Headline" path="person.headline" value={p.headline} onValue={(v) => update((x) => { x.person.headline = v; })} maxLength={140} hint="A few words, e.g. “Landscape architecture student and illustrator”." />
        <TextField label="Intro" path="person.intro" multiline={3} value={p.intro} onValue={(v) => update((x) => { x.person.intro = v; })} maxLength={600} hint="Two sentences at the top of your home page." />
        <div class="grid-2">
          <TextField label="School" path="person.school" value={p.school} onValue={(v) => update((x) => { x.person.school = v; })} maxLength={120} />
          <TextField label="Location" optional path="person.location" value={p.location} onValue={(v) => update((x) => { x.person.location = v; })} maxLength={80} hint="A city is plenty. Never your home address." />
        </div>
        <TextField label="Availability" optional path="person.availability" value={p.availability} onValue={(v) => update((x) => { x.person.availability = v; })} maxLength={240} placeholder="Open to summer 2027 internships." />
        <TextField label="Public email" optional type="email" path="person.publicEmail" value={p.publicEmail} onValue={(v) => update((x) => { x.person.publicEmail = v; })} maxLength={254} hint="Shown on your site. Leave it empty to hide it; the contact form still reaches you." />
        <LinksEditor content={c} update={update} />
        <ImageChoice label="Photo of you" hint="Some designs show it on the home or about page." value={p.portrait} assets={images} assetById={assetById} onValue={(v) => update((x) => { x.person.portrait = v; })} />
        <ImageChoice label="Featured image" hint="Big at the top of your home page, for designs that open with an image." value={p.heroImage} assets={images} assetById={assetById} onValue={(v) => update((x) => { x.person.heroImage = v; })} />
        <TextField label="Description for search results" optional path="seo.description" multiline={2} value={c.seo.description} onValue={(v) => update((x) => { x.seo.description = v; })} maxLength={300} hint="What Google shows under your name. One or two sentences." />
      </Section>

      <Section title="About page" summary={c.about.greeting}>
        <TextField label="Greeting" path="about.greeting" value={c.about.greeting} onValue={(v) => update((x) => { x.about.greeting = v; })} maxLength={160} />
        <TextField label="Short version" path="about.short" multiline={3} value={c.about.short} onValue={(v) => update((x) => { x.about.short = v; })} maxLength={800} hint="A short paragraph for your home page." />
        <Paragraphs label="Your story" pathBase="about.bio" items={c.about.bio} max={6} maxLength={2000} onChange={(fn) => update((x) => fn(x.about.bio))} />
        <ExperienceEditor content={c} update={update} />
        <EducationEditor content={c} update={update} />
        <ListField label="Skills" path="about.skills" values={c.about.skills} max={40} onValue={(v) => update((x) => { x.about.skills = v; })} hint="Separate with commas: Rhino, hand drawing, Figma" />
        <ListField label="Strengths" optional path="about.strengths" values={c.about.strengths} max={12} onValue={(v) => update((x) => { x.about.strengths = v; })} hint="Separate with commas." />
        <ListField label="Languages" optional path="about.languages" values={c.about.languages} max={10} onValue={(v) => update((x) => { x.about.languages = v; })} hint="Separate with commas: English, Spanish" />
      </Section>

      <ProjectsEditor content={c} update={update} images={imagesOf(site)} assetById={assetById} used={used} />

      {c.groups.length > 0 && (
        <Section title="Groups" summary={c.groups.map((g) => g.label).join(', ')}>
          <p class="hint">Your projects are sorted into these groups on your site.</p>
          {c.groups.map((g, i) => (
            <fieldset key={g.id} class="item">
              <legend>{g.label || `Group ${i + 1}`}</legend>
              <TextField label="Name" path={`groups.${i}.label`} value={g.label} onValue={(v) => update((x) => { x.groups[i].label = v; })} maxLength={60} />
              <TextField label="Intro" optional path={`groups.${i}.intro`} multiline={2} value={g.intro} onValue={(v) => update((x) => { x.groups[i].intro = v; })} maxLength={600} />
            </fieldset>
          ))}
        </Section>
      )}

      <Section title="Contact form" summary={c.contact.enabled ? 'On' : 'Off'}>
        <Checkbox label="Show a contact form" checked={c.contact.enabled} onChange={(v) => update((x) => { x.contact.enabled = v; })} hint="Messages go to your email. Visitors never see your address unless you add a public email." />
        {c.contact.enabled && (
          <fieldset class="item">
            <legend>What people can write about</legend>
            {c.contact.topics.map((t, i) => (
              <div class="inline-row" key={i}>
                <TextField label={`Topic ${i + 1}`} path={`contact.topics.${i}`} value={t} onValue={(v) => update((x) => { x.contact.topics[i] = v; })} maxLength={60} />
                <Button size="small" variant="ghost" disabled={c.contact.topics.length <= 1} onClick={() => update((x) => { x.contact.topics.splice(i, 1); })} aria-label={`Remove topic ${i + 1}`}>Remove</Button>
              </div>
            ))}
            {c.contact.topics.length < 6 && <Button size="small" onClick={() => update((x) => { x.contact.topics.push(''); })}>Add a topic</Button>}
          </fieldset>
        )}
      </Section>

      <Section title="Your images" summary={plural(images.filter((a) => a.kind === 'image').length, 'image')}>
        <p class="hint">Add more work here, then put it in a project above. Removing an image takes it off your site too.</p>
        <Uploader
          siteId={site.id}
          assets={imagesOf(site)}
          usedIds={used}
          onUploaded={(asset) => { setSite((s) => ({ ...s, assets: [...s.assets, asset] })); setAssetsAnnounce(`${asset.filename ?? 'Image'} added. Add it to a project to show it.`); }}
          onRemoved={(id, saved) => {
            setSite((s) => ({ ...s, assets: s.assets.filter((a) => a.id !== id) }));
            // The server also took the image out of the saved content; mirror that in the working copy.
            update((x) => {
              if (x.person.portrait === id) x.person.portrait = '';
              if (x.person.heroImage === id) x.person.heroImage = '';
              for (const pr of x.projects) {
                pr.gallery = pr.gallery.filter((g) => g.asset !== id);
                pr.process = pr.process.filter((g) => g.asset !== id);
                pr.cover = pr.cover.filter((a) => a !== id);
                if (!pr.cover.length && pr.gallery[0]) pr.cover = [pr.gallery[0].asset];
              }
              if (saved) x.projects = x.projects.filter((pr) => pr.cover.length > 0);
            });
          }}
        />
      </Section>
    </div>
  );
}

/* ---------- small editors ---------- */

function Paragraphs({ label, pathBase, items, max, maxLength, onChange, hint }: {
  label: string; pathBase: string; items: string[]; max: number; maxLength: number; hint?: string;
  onChange: (fn: (list: string[]) => void) => void;
}) {
  return (
    <fieldset class="item paragraphs">
      <legend>{label}</legend>
      {hint && <p class="hint">{hint}</p>}
      {items.map((t, i) => (
        <div key={i} class="paragraph">
          <TextField label={`Paragraph ${i + 1}`} path={`${pathBase}.${i}`} multiline={4} value={t} onValue={(v) => onChange((l) => { l[i] = v; })} maxLength={maxLength} />
          <div class="row tight">
            <Button size="small" variant="ghost" disabled={i === 0} onClick={() => onChange((l) => move(l, i, -1))} aria-label={`Move paragraph ${i + 1} up`}>↑</Button>
            <Button size="small" variant="ghost" disabled={i === items.length - 1} onClick={() => onChange((l) => move(l, i, 1))} aria-label={`Move paragraph ${i + 1} down`}>↓</Button>
            <Button size="small" variant="ghost" onClick={() => onChange((l) => { l.splice(i, 1); })} aria-label={`Remove paragraph ${i + 1}`}>Remove</Button>
          </div>
        </div>
      ))}
      {items.length < max && <Button size="small" onClick={() => onChange((l) => { l.push(''); })}>Add a paragraph</Button>}
    </fieldset>
  );
}

/** A comma-separated list that keeps what is being typed (trailing commas and all). */
function ListField({ label, values, onValue, max, hint, path, optional }: { label: string; values: string[]; onValue: (v: string[]) => void; max: number; hint?: string; path?: string; optional?: boolean }) {
  const parse = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean).slice(0, max);
  const [text, setText] = useState(values.join(', '));
  useEffect(() => {
    if (parse(text).join('\u0000') !== values.join('\u0000')) setText(values.join(', '));
  }, [values.join('\u0000')]);
  return (
    <TextField label={label} optional={optional} path={path} value={text} hint={hint} onValue={(v) => { setText(v); onValue(parse(v)); }} onBlur={() => setText(values.join(', '))} />
  );
}

function LinksEditor({ content, update }: { content: SiteContent; update: Update }) {
  const links = content.person.links;
  return (
    <fieldset class="item">
      <legend>Links</legend>
      <p class="hint">LinkedIn, Instagram, Behance, GitHub. Full addresses starting with https://</p>
      {links.map((l, i) => (
        <div class="link-row" key={i}>
          <TextField label="Label" path={`person.links.${i}.label`} value={l.label} onValue={(v) => update((x) => { x.person.links[i].label = v; })} maxLength={40} placeholder="LinkedIn" />
          <TextField
            label="Address"
            type="url"
            path={`person.links.${i}.url`}
            value={l.url}
            onValue={(v) => update((x) => { x.person.links[i].url = v; })}
            maxLength={400}
            placeholder="https://"
            error={l.url && !/^(https?:\/\/|mailto:)/i.test(l.url) ? 'Start with https://' : undefined}
          />
          <Button size="small" variant="ghost" onClick={() => update((x) => { x.person.links.splice(i, 1); })} aria-label={`Remove link ${l.label || i + 1}`}>Remove</Button>
        </div>
      ))}
      {links.length < 8 && <Button size="small" onClick={() => update((x) => { x.person.links.push({ label: '', url: '' }); })}>Add a link</Button>}
    </fieldset>
  );
}

function ExperienceEditor({ content, update }: { content: SiteContent; update: Update }) {
  const list = content.about.experience;
  return (
    <fieldset class="item">
      <legend>Experience</legend>
      {list.map((j, i) => (
        <details class="subitem" key={i} open={!j.role && !j.org}>
          <summary>{[j.role, j.org].filter(Boolean).join(', ') || 'New entry'}{j.when ? ` · ${j.when}` : ''}</summary>
          <div class="grid-2">
            <TextField label="Role" path={`about.experience.${i}.role`} value={j.role} onValue={(v) => update((x) => { x.about.experience[i].role = v; })} maxLength={120} />
            <TextField label="Where" path={`about.experience.${i}.org`} value={j.org} onValue={(v) => update((x) => { x.about.experience[i].org = v; })} maxLength={160} hint="Company, studio or lab" />
            <TextField label="When" path={`about.experience.${i}.when`} value={j.when} onValue={(v) => update((x) => { x.about.experience[i].when = v; })} maxLength={60} placeholder="Summer 2025" />
            <TextField label="Place" optional path={`about.experience.${i}.place`} value={j.place} onValue={(v) => update((x) => { x.about.experience[i].place = v; })} maxLength={120} />
          </div>
          <TextField label="What you did" optional multiline={3} path={`about.experience.${i}.text`} value={j.text} onValue={(v) => update((x) => { x.about.experience[i].text = v; })} maxLength={1500} />
          <ItemControls i={i} n={list.length} name="entry" onMove={(by) => update((x) => move(x.about.experience, i, by))} onRemove={() => update((x) => { x.about.experience.splice(i, 1); })} />
        </details>
      ))}
      {list.length < 16 && <Button size="small" onClick={() => update((x) => { x.about.experience.push({ when: '', role: '', org: '', place: '', text: '' }); })}>Add experience</Button>}
    </fieldset>
  );
}

function EducationEditor({ content, update }: { content: SiteContent; update: Update }) {
  const list = content.about.education;
  return (
    <fieldset class="item">
      <legend>Education</legend>
      {list.map((s, i) => (
        <div class="subitem" key={i}>
          <div class="grid-3">
            <TextField label="What" path={`about.education.${i}.what`} value={s.what} onValue={(v) => update((x) => { x.about.education[i].what = v; })} maxLength={200} placeholder="B.Arch" />
            <TextField label="Where" path={`about.education.${i}.where`} value={s.where} onValue={(v) => update((x) => { x.about.education[i].where = v; })} maxLength={160} />
            <TextField label="When" path={`about.education.${i}.when`} value={s.when} onValue={(v) => update((x) => { x.about.education[i].when = v; })} maxLength={60} placeholder="2023–2027" />
          </div>
          <ItemControls i={i} n={list.length} name="school" onMove={(by) => update((x) => move(x.about.education, i, by))} onRemove={() => update((x) => { x.about.education.splice(i, 1); })} />
        </div>
      ))}
      {list.length < 8 && <Button size="small" onClick={() => update((x) => { x.about.education.push({ what: '', where: '', when: '' }); })}>Add education</Button>}
    </fieldset>
  );
}

function ItemControls({ i, n, name, onMove, onRemove }: { i: number; n: number; name: string; onMove: (by: number) => void; onRemove: () => void }) {
  return (
    <div class="row tight">
      <Button size="small" variant="ghost" disabled={i === 0} onClick={() => onMove(-1)} aria-label={`Move ${name} ${i + 1} up`}>↑</Button>
      <Button size="small" variant="ghost" disabled={i === n - 1} onClick={() => onMove(1)} aria-label={`Move ${name} ${i + 1} down`}>↓</Button>
      <Button size="small" variant="ghost" onClick={onRemove} aria-label={`Remove ${name} ${i + 1}`}>Remove</Button>
    </div>
  );
}

/* ---------- picking images ---------- */

/** A modal grid of images to choose from. */
function ImagePicker({ title, assets, multiple, onPick, onClose, used }: {
  title: string; assets: AssetInfo[]; multiple: boolean; used?: Set<string>;
  onPick: (ids: string[]) => void; onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal?.();
    return () => d?.close?.();
  }, []);
  const toggle = (id: string) => {
    if (!multiple) { onPick([id]); return; }
    setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  };
  return (
    <dialog ref={ref} class="picker" aria-labelledby="picker-title" onClose={onClose} onCancel={onClose}>
      <h2 id="picker-title" class="h3">{title}</h2>
      {!assets.length ? (
        <p>No images to add. Upload more in “Your images” below.</p>
      ) : (
        <ul class="picker-grid">
          {assets.map((a) => (
            <li key={a.id}>
              <button type="button" class={cx('pick', chosen.includes(a.id) && 'is-selected')} aria-pressed={multiple ? chosen.includes(a.id) : undefined} onClick={() => toggle(a.id)}>
                {a.thumb ? <img src={a.thumb} alt="" loading="lazy" /> : <span class="thumb-placeholder" />}
                <span class="pick-name">{a.filename ?? 'Image'}{used && !used.has(a.id) ? <em> · not used yet</em> : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div class="row end">
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        {multiple && <Button variant="primary" disabled={!chosen.length} onClick={() => onPick(chosen)}>Add {chosen.length ? plural(chosen.length, 'image') : 'images'}</Button>}
      </div>
    </dialog>
  );
}

function ImageChoice({ label, hint, value, assets, assetById, onValue }: { label: string; hint: string; value: string; assets: AssetInfo[]; assetById: Map<string, AssetInfo>; onValue: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const current = value ? assetById.get(value) : undefined;
  return (
    <div class="field image-choice">
      <p class="label-text">{label}</p>
      <p class="hint">{hint}</p>
      <div class="row">
        <div class="choice-thumb">{current?.thumb ? <img src={current.thumb} alt={`${label}: ${current.filename ?? 'chosen image'}`} /> : <span class="none">None</span>}</div>
        <Button size="small" onClick={() => setOpen(true)}>{current ? 'Change' : 'Choose'}<span class="sr-only"> {label.toLowerCase()}</span></Button>
        {current && <Button size="small" variant="ghost" onClick={() => onValue('')}>Remove<span class="sr-only"> {label.toLowerCase()}</span></Button>}
      </div>
      {open && <ImagePicker title={`Choose: ${label}`} assets={assets} multiple={false} onClose={() => setOpen(false)} onPick={([id]) => { onValue(id); setOpen(false); }} />}
    </div>
  );
}

/* ---------- projects ---------- */

function ProjectsEditor({ content, update, images, assetById, used }: { content: SiteContent; update: Update; images: AssetInfo[]; assetById: Map<string, AssetInfo>; used: Set<string> }) {
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [announce, setAnnounce] = useState('');
  // Stable keys, so renaming a project's address does not rebuild its editor (and lose focus).
  const keys = useRef(new Map<string, string>());
  const keyFor = (id: string) => {
    if (!keys.current.has(id)) keys.current.set(id, id);
    return keys.current.get(id)!;
  };
  const list = content.projects;
  const visible = list.filter((p) => !p.hidden).length;

  function addProject(ids: string[]) {
    setAdding(false);
    const taken = new Set(list.map((p) => p.id));
    let id = 'new-project';
    for (let n = 2; taken.has(id); n++) id = `new-project-${n}`;
    const project: Project = {
      id, title: 'New project', group: content.groups[0]?.id ?? '', kind: '', summary: '', tags: '', description: [], facts: [], note: '',
      cover: [ids[0]], processIntro: '', process: [], gallery: ids.map(newImage), palette: [], hidden: false,
    };
    update((x) => { x.projects.unshift(project); });
    setOpenId(id);
    setAnnounce('New project added at the top. Give it a title.');
  }

  return (
    <Section title="Projects" summary={`${plural(list.length, 'project')}${visible < list.length ? `, ${list.length - visible} hidden` : ''}`} open>
      <p class="sr-only" aria-live="polite">{announce}</p>
      <div class="row">
        <Button size="small" variant="primary" onClick={() => setAdding(true)} disabled={!images.length}>Add a project</Button>
        <span class="hint">A project needs at least one image.</span>
      </div>
      {adding && (
        <ImagePicker
          title="Pick images for the new project"
          assets={[...images].sort((a, b) => Number(used.has(a.id)) - Number(used.has(b.id)))}
          used={used}
          multiple
          onClose={() => setAdding(false)}
          onPick={addProject}
        />
      )}
      {!list.length && <Notice><p>No projects yet. Add one from your images.</p></Notice>}
      <ol class="projects">
        {list.map((p, i) => (
          <ProjectItem
            key={keyFor(p.id)}
            project={p}
            index={i}
            count={list.length}
            content={content}
            update={update}
            images={images}
            assetById={assetById}
            used={used}
            open={openId === p.id}
            onRename={(from, to) => { keys.current.set(to, keyFor(from)); if (openId === from) setOpenId(to); }}
            onAnnounce={setAnnounce}
          />
        ))}
      </ol>
    </Section>
  );
}

function ProjectItem({ project: p, index: i, count, content, update, images, assetById, used, open, onRename, onAnnounce }: {
  project: Project; index: number; count: number; content: SiteContent; update: Update; images: AssetInfo[];
  assetById: Map<string, AssetInfo>; used: Set<string>; open: boolean; onRename: (from: string, to: string) => void; onAnnounce: (s: string) => void;
}) {
  const [adding, setAdding] = useState<'gallery' | 'process' | null>(null);
  const cover = assetById.get(p.cover[0]);
  const path = `projects.${i}`;
  const up = (fn: (pr: Project) => void) => update((x) => fn(x.projects[i]));
  const title = p.title || 'Untitled project';
  const inProject = new Set([...p.gallery, ...p.process].map((g) => g.asset));

  return (
    <li class={cx('project', p.hidden && 'is-hidden')}>
      <div class="project-head">
        <div class="project-thumb">{cover?.thumb ? <img src={cover.thumb} alt="" /> : <span class="thumb-placeholder" />}</div>
        <div class="project-title">
          <p class="h4">{title}</p>
          <p class="hint">{p.hidden ? 'Hidden from your site' : `${plural(p.gallery.length + p.process.length, 'image')}`}</p>
        </div>
        <div class="row tight project-tools">
          <Button size="small" variant="ghost" disabled={i === 0} onClick={() => { update((x) => move(x.projects, i, -1)); onAnnounce(`${title} moved up.`); }} aria-label={`Move ${title} up`}>↑</Button>
          <Button size="small" variant="ghost" disabled={i === count - 1} onClick={() => { update((x) => move(x.projects, i, 1)); onAnnounce(`${title} moved down.`); }} aria-label={`Move ${title} down`}>↓</Button>
          <Button size="small" variant="ghost" onClick={() => up((pr) => { pr.hidden = !pr.hidden; })} aria-label={`${p.hidden ? 'Show' : 'Hide'} ${title}`}>{p.hidden ? 'Show' : 'Hide'}</Button>
        </div>
      </div>
      <details class="project-body" open={open}>
        <summary>Edit {title}</summary>
        <TextField
          label="Title"
          path={`${path}.title`}
          value={p.title}
          onValue={(v) => up((pr) => { pr.title = v; })}
          maxLength={120}
          onBlur={() => {
            // A new project takes its page address from its first real title.
            if (!/^new-project(-\d+)?$/.test(p.id) || !p.title.trim() || p.title === 'New project') return;
            const taken = new Set(content.projects.filter((x) => x !== p).map((x) => x.id));
            const base = slugify(p.title, 'project');
            let id = base;
            for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
            onRename(p.id, id);
            up((pr) => { pr.id = id; });
          }}
        />
        <div class="grid-2">
          <TextField label="Kind of project" optional path={`${path}.kind`} value={p.kind} onValue={(v) => up((pr) => { pr.kind = v; })} maxLength={80} placeholder="Studio project" />
          <TextField label="Tags" optional path={`${path}.tags`} value={p.tags} onValue={(v) => up((pr) => { pr.tags = v; })} maxLength={200} hint="The small line under the title." />
        </div>
        {content.groups.length > 0 && (
          <SelectField label="Group" value={p.group} onValue={(v) => up((pr) => { pr.group = v; })} options={[{ value: '', label: 'No group' }, ...content.groups.map((g) => ({ value: g.id, label: g.label || g.id }))]} />
        )}
        <TextField label="Summary" path={`${path}.summary`} multiline={2} value={p.summary} onValue={(v) => up((pr) => { pr.summary = v; })} maxLength={400} hint="One sentence saying what it is." />
        <Paragraphs label="Description" pathBase={`${path}.description`} items={p.description} max={12} maxLength={3000} onChange={(fn) => up((pr) => fn(pr.description))} />
        <FactsEditor project={p} path={path} up={up} />
        <TextField label="Small print" optional path={`${path}.note`} value={p.note} onValue={(v) => up((pr) => { pr.note = v; })} maxLength={300} placeholder="Concept work for a class, not a real client." />

        <ImageList
          title="Images"
          items={p.gallery}
          pathBase={`${path}.gallery`}
          cover={p.cover}
          assetById={assetById}
          onChange={(fn) => up((pr) => fn(pr.gallery))}
          onCover={(id, on) => up((pr) => {
            pr.cover = on ? [...pr.cover.filter((x) => x !== id), id].slice(-4) : pr.cover.filter((x) => x !== id);
            if (!pr.cover.length) pr.cover = [id];
          })}
          onAdd={() => setAdding('gallery')}
        />
        {(p.process.length > 0 || p.processIntro) && (
          <>
            <TextField label="Process intro" optional path={`${path}.processIntro`} multiline={2} value={p.processIntro} onValue={(v) => up((pr) => { pr.processIntro = v; })} maxLength={1000} />
            <ImageList
              title="Process images"
              items={p.process}
              pathBase={`${path}.process`}
              cover={p.cover}
              assetById={assetById}
              onChange={(fn) => up((pr) => fn(pr.process))}
              onCover={(id, on) => up((pr) => {
                pr.cover = on ? [...pr.cover.filter((x) => x !== id), id].slice(-4) : pr.cover.filter((x) => x !== id);
                if (!pr.cover.length) pr.cover = [id];
              })}
              onAdd={() => setAdding('process')}
            />
          </>
        )}
        {adding && (
          <ImagePicker
            title={`Add images to ${title}`}
            assets={images.filter((a) => !inProject.has(a.id)).sort((a, b) => Number(used.has(a.id)) - Number(used.has(b.id)))}
            used={used}
            multiple
            onClose={() => setAdding(null)}
            onPick={(ids) => {
              const which = adding;
              setAdding(null);
              up((pr) => { pr[which].push(...ids.map(newImage)); });
              onAnnounce(`${plural(ids.length, 'image')} added to ${title}.`);
            }}
          />
        )}
        <div class="danger-row">
          <Button size="small" variant="danger" onClick={() => {
            if (!confirm(`Delete “${title}”? Its images stay in “Your images”.`)) return;
            update((x) => { x.projects.splice(i, 1); });
            onAnnounce(`${title} deleted.`);
          }}>Delete project</Button>
        </div>
      </details>
    </li>
  );
}

function FactsEditor({ project: p, path, up }: { project: Project; path: string; up: (fn: (pr: Project) => void) => void }) {
  return (
    <fieldset class="item">
      <legend>Facts</legend>
      <p class="hint">Short details like Class, Year, Team, Tools.</p>
      {p.facts.map((f, j) => (
        <div class="fact-row" key={j}>
          <TextField label="Label" path={`${path}.facts.${j}.label`} value={f.label} onValue={(v) => up((pr) => { pr.facts[j].label = v; })} maxLength={60} placeholder="Class" />
          <TextField label="Value" path={`${path}.facts.${j}.value`} value={f.value} onValue={(v) => up((pr) => { pr.facts[j].value = v; })} maxLength={300} placeholder="Studio 3" />
          <Button size="small" variant="ghost" onClick={() => up((pr) => { pr.facts.splice(j, 1); })} aria-label={`Remove fact ${f.label || j + 1}`}>Remove</Button>
        </div>
      ))}
      {p.facts.length < 12 && <Button size="small" onClick={() => up((pr) => { pr.facts.push({ label: '', value: '' }); })}>Add a fact</Button>}
    </fieldset>
  );
}

function ImageList({ title, items, pathBase, cover, assetById, onChange, onCover, onAdd }: {
  title: string; items: ImageRef[]; pathBase: string; cover: string[]; assetById: Map<string, AssetInfo>;
  onChange: (fn: (l: ImageRef[]) => void) => void; onCover: (id: string, on: boolean) => void; onAdd: () => void;
}) {
  return (
    <fieldset class="item images">
      <legend>{title}</legend>
      <ol class="image-list">
        {items.map((g, j) => {
          const a = assetById.get(g.asset);
          const name = a?.filename ?? `Image ${j + 1}`;
          return (
            <li key={`${g.asset}-${j}`} class="image-item">
              <div class="image-thumb">{a?.thumb ? <img src={a.thumb} alt="" /> : <span class="thumb-placeholder" />}</div>
              <div class="image-fields">
                <TextField
                  label="Alt text"
                  path={`${pathBase}.${j}.alt`}
                  multiline={2}
                  value={g.alt}
                  onValue={(v) => onChange((l) => { l[j].alt = v; })}
                  maxLength={400}
                  hint={g.alt ? undefined : 'Describe the image for people who can’t see it.'}
                />
                <TextField label="Caption" optional path={`${pathBase}.${j}.caption`} value={g.caption} onValue={(v) => onChange((l) => { l[j].caption = v; })} maxLength={300} />
                <div class="grid-2">
                  <SelectField label="Type" value={g.kind} onValue={(v) => onChange((l) => { l[j].kind = v; })} options={[
                    { value: 'photo', label: 'Photo or render (can be cropped)' },
                    { value: 'drawing', label: 'Drawing or diagram (shown whole)' },
                    { value: 'cutout', label: 'Object on plain background' },
                  ]} />
                  <SelectField label="Width" value={g.width} onValue={(v) => onChange((l) => { l[j].width = v; })} options={[
                    { value: 'full', label: 'Full width' },
                    { value: 'half', label: 'Half' },
                    { value: 'third', label: 'Third' },
                  ]} />
                </div>
                <div class="row tight">
                  <Checkbox label="Use on the home page tile" checked={cover.includes(g.asset)} onChange={(on) => onCover(g.asset, on)} />
                </div>
                <div class="row tight">
                  <Button size="small" variant="ghost" disabled={j === 0} onClick={() => onChange((l) => move(l, j, -1))} aria-label={`Move ${name} up`}>↑</Button>
                  <Button size="small" variant="ghost" disabled={j === items.length - 1} onClick={() => onChange((l) => move(l, j, 1))} aria-label={`Move ${name} down`}>↓</Button>
                  <Button size="small" variant="ghost" onClick={() => onChange((l) => { l.splice(j, 1); })} aria-label={`Remove ${name} from this project`}>Remove</Button>
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <Button size="small" onClick={onAdd}>Add images</Button>
    </fieldset>
  );
}
