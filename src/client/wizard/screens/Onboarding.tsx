// The onboarding steps after sign-in: about you, résumé, your work.
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { SiteContent } from '../../../content/schema.ts';
import type { AssetInfo, SiteDetail } from '../../../shared/api.ts';
import { api, errorText, upload } from '../api.ts';
import { Uploader, uploadImage } from '../components/Uploader.tsx';
import { Button, Card, Link, LoadingPage, Notice, Steps, TextField, TopBar, useScreen } from '../components/ui.tsx';
import { decode } from '../images.ts';
import { navigate } from '../router.ts';
import { imagesOf, isDrafting, useSite } from '../site.ts';
import { configStore, emptyAbout, loadAbout, loadShareIntent, refreshMe, saveAbout, saveShareIntent, sessionStore, type AboutAnswers, type ShareIntent } from '../state.ts';
import { cx, formatBytes } from '../util.ts';
import { AccountMenu } from './Home.tsx';

function Frame({ step, children }: { step: number; children: ComponentChildren }) {
  return (
    <div class="page">
      <TopBar><AccountMenu /></TopBar>
      <main class="main narrow" id="main">
        <Steps current={step} />
        {children}
      </main>
    </div>
  );
}

/** Saves a change to the working copy of the content. */
async function patchContent(site: SiteDetail, change: (c: SiteContent) => void): Promise<SiteContent> {
  const next = structuredClone(site.content);
  change(next);
  const res = await api.saveContent(site.id, next);
  return res.content;
}

/* ---------- step 2: about you ---------- */

export function About() {
  const session = sessionStore.use();
  const siteId = session.sites[0]?.id ?? null;
  const { site } = useSite(siteId);
  const [a, setA] = useState<AboutAnswers | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const h1 = useScreen('About you');

  useEffect(() => {
    if (a) return;
    if (!siteId) setA(emptyAbout(session.user?.name ?? ''));
    else if (site) {
      const saved = loadAbout(siteId);
      setA(saved ?? { ...emptyAbout(site.content.person.name || session.user?.name || ''), school: site.content.person.school });
    }
  }, [siteId, site]);

  if (!a) return <LoadingPage />;
  // Functional update: fields changed in quick succession (browser autofill) must not overwrite each other.
  const set = (k: keyof AboutAnswers) => (v: string) => setA((prev) => (prev ? { ...prev, [k]: v } : prev));

  async function submit(e: Event) {
    e.preventDefault();
    if (!a) return;
    setError(null);
    if (!a.name.trim()) {
      setNameError('Add your name. It goes at the top of your site.');
      return;
    }
    setNameError(null);
    setBusy(true);
    try {
      let s = site;
      if (!s) s = (await api.createSite(a.name.trim())).site;
      saveAbout(s.id, a);
      if (s.content.person.name !== a.name.trim() || (!s.content.person.school && a.school.trim())) {
        await patchContent(s, (c) => {
          c.person.name = a.name.trim();
          if (!c.person.school) c.person.school = a.school.trim();
        });
      }
      await refreshMe();
      navigate('/start/resume');
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  return (
    <Frame step={1}>
      <div class="intro">
        <h1 ref={h1} tabIndex={-1}>Tell us about you.</h1>
        <p class="lead">A few answers help Wallspace AI write in your words and point your site at what you want next.</p>
      </div>
      <Card tilt="right" class="form-card">
        <form onSubmit={submit} noValidate>
          <TextField label="Your name" autoComplete="name" value={a.name} onValue={set('name')} error={nameError ?? undefined} maxLength={80} required />
          <div class="grid-2">
            <TextField label="School" optional autoComplete="organization" value={a.school} onValue={set('school')} placeholder="State University" maxLength={120} />
            <TextField label="Major" optional value={a.major} onValue={set('major')} placeholder="Architecture" maxLength={120} />
          </div>
          <TextField label="Graduation year" optional inputMode="numeric" value={a.gradYear} onValue={set('gradYear')} placeholder="2027" maxLength={20} class="short" />
          <TextField
            label="What is the site for?"
            optional
            value={a.goal}
            onValue={set('goal')}
            placeholder="Summer internships at landscape firms"
            hint="A job, an internship, grad school, freelance work. One line is plenty."
            maxLength={300}
          />
          <TextField
            label="Anything else we should know?"
            optional
            multiline={5}
            value={a.notes}
            onValue={set('notes')}
            placeholder={'Class names for your projects, what you did in group work, the feel you want. For example: "The library project was for Studio 3. I led the model building. I want it calm and minimal."'}
            hint="Wallspace AI only writes what you tell it or what it can see in your files. It won’t make things up."
            maxLength={3000}
          />
          {error && <Notice tone="error"><p>{error}</p></Notice>}
          <div class="row end">
            <Button type="submit" variant="primary" size="large" busy={busy}>Continue</Button>
          </div>
        </form>
      </Card>
    </Frame>
  );
}

/* ---------- step 3: résumé and portrait ---------- */

export function Resume() {
  const session = sessionStore.use();
  const config = configStore.use();
  const siteId = session.sites[0]?.id ?? null;
  const { site, setSite, error: loadError } = useSite(siteId);
  const h1 = useScreen('Your résumé');
  const [pdfState, setPdfState] = useState<{ busy: boolean; progress: number; error: string | null }>({ busy: false, progress: 0, error: null });
  const [photoState, setPhotoState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const pdfInput = useRef<HTMLInputElement>(null);
  const photoInput = useRef<HTMLInputElement>(null);

  useEffect(() => { if (!siteId) navigate('/start/about', { replace: true }); }, [siteId]);
  if (loadError) return <Frame step={2}><Notice tone="error"><p>{loadError}</p></Notice></Frame>;
  if (!site) return <LoadingPage />;
  const s = site;

  const resume = s.assets.find((x) => x.kind === 'resume');
  const portrait = s.assets.find((x) => x.id === s.content.person.portrait) ?? s.assets.find((x) => x.kind === 'portrait');
  const maxBytes = config?.limits.maxResumeBytes ?? 12 * 1024 * 1024;

  async function addPdf(file: File) {
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
      setPdfState({ busy: false, progress: 0, error: 'Please choose a PDF. In Word or Google Docs, use File → Download → PDF.' });
      return;
    }
    if (file.size > maxBytes) {
      setPdfState({ busy: false, progress: 0, error: `That PDF is ${formatBytes(file.size)}. The limit is ${formatBytes(maxBytes)}.` });
      return;
    }
    setPdfState({ busy: true, progress: 0, error: null });
    try {
      const form = new FormData();
      form.append('meta', JSON.stringify({ kind: 'resume', filename: file.name }));
      form.append('pdf', file, file.name);
      const { asset } = await upload(s.id, form, { onProgress: (p) => setPdfState((st) => ({ ...st, progress: p })) });
      const assets = [...s.assets.filter((x) => x.kind !== 'resume'), asset];
      const content = await patchContent({ ...s, assets }, (c) => { c.about.resume = asset.id; }).catch(() => s.content);
      setSite({ ...s, assets, content });
      setPdfState({ busy: false, progress: 1, error: null });
    } catch (e) {
      setPdfState({ busy: false, progress: 0, error: errorText(e) });
    }
  }

  async function addPhoto(file: File) {
    setPhotoState({ busy: true, error: null });
    try {
      const asset = await uploadImage(s.id, 'portrait', file.name, () => decode(file));
      const assets = [...s.assets, asset];
      const content = await patchContent({ ...s, assets }, (c) => { c.person.portrait = asset.id; }).catch(() => s.content);
      setSite({ ...s, assets, content });
      setPhotoState({ busy: false, error: null });
    } catch (e) {
      setPhotoState({ busy: false, error: errorText(e) });
    }
  }

  async function removePhoto(asset: AssetInfo) {
    setPhotoState({ busy: true, error: null });
    try {
      const res = await api.deleteAsset(s.id, asset.id);
      setSite({ ...s, assets: s.assets.filter((x) => x.id !== asset.id), content: res.content });
      setPhotoState({ busy: false, error: null });
    } catch (e) {
      setPhotoState({ busy: false, error: errorText(e) });
    }
  }

  return (
    <Frame step={2}>
      <div class="intro">
        <h1 ref={h1} tabIndex={-1}>Add your résumé.</h1>
        <p class="lead">Wallspace AI reads it for your experience, education and skills, so you don’t have to type them. Optional, but it makes a big difference.</p>
      </div>

      <div class="stack">
        <Card tilt="left" class="form-card">
          <h2 class="h3">Résumé (PDF)</h2>
          {resume ? (
            <div class="file-row">
              <span class="file-icon" aria-hidden="true">PDF</span>
              <span class="file-name">{resume.filename ?? 'resume.pdf'}</span>
              <Button size="small" onClick={() => pdfInput.current?.click()} busy={pdfState.busy}>Replace</Button>
            </div>
          ) : (
            <div
              class="dropzone small"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer?.files[0]; if (f) void addPdf(f); }}
            >
              <p class="dropzone-title">Drop your résumé here</p>
              <p class="hint">PDF, up to {formatBytes(maxBytes)}.</p>
              <Button variant="primary" onClick={() => pdfInput.current?.click()} busy={pdfState.busy}>Choose a PDF</Button>
            </div>
          )}
          <input ref={pdfInput} class="sr-only" type="file" accept="application/pdf,.pdf" tabIndex={-1} aria-hidden="true"
            onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void addPdf(f); e.currentTarget.value = ''; }} />
          <div aria-live="polite">
            {pdfState.busy && <p class="hint">Uploading… {Math.round(pdfState.progress * 100)}%</p>}
            {pdfState.error && <Notice tone="error"><p>{pdfState.error}</p></Notice>}
            {!pdfState.busy && !pdfState.error && pdfState.progress === 1 && <p class="ok">Résumé added.</p>}
          </div>
        </Card>

        <Card tilt="right" pin="blue" class="form-card">
          <h2 class="h3">A photo of you <span class="optional">(optional)</span></h2>
          <p class="hint">Some designs show a portrait on the home or about page. A clear, friendly photo works best.</p>
          <div class="portrait-row">
            <div class="portrait-frame">{portrait?.thumb ? <img src={portrait.thumb} alt="Your photo" /> : <span aria-hidden="true">☺</span>}</div>
            <div class="row">
              <Button onClick={() => photoInput.current?.click()} busy={photoState.busy}>{portrait ? 'Change photo' : 'Add a photo'}</Button>
              {portrait && <Button variant="ghost" onClick={() => removePhoto(portrait)} disabled={photoState.busy}>Remove</Button>}
            </div>
          </div>
          <input ref={photoInput} class="sr-only" type="file" accept="image/*,.heic,.heif" tabIndex={-1} aria-hidden="true"
            onChange={(e) => { const f = e.currentTarget.files?.[0]; if (f) void addPhoto(f); e.currentTarget.value = ''; }} />
          <div aria-live="polite">{photoState.error && <Notice tone="error"><p>{photoState.error}</p></Notice>}</div>
        </Card>
      </div>

      <div class="row between nav-row">
        <Link class="btn btn-ghost" href="/start/about">Back</Link>
        <Button variant="primary" size="large" onClick={() => navigate('/start/work')} disabled={pdfState.busy || photoState.busy}>
          {resume ? 'Continue' : 'Skip for now'}
        </Button>
      </div>
    </Frame>
  );
}

/* ---------- step 4: your work ---------- */

export function Work() {
  const session = sessionStore.use();
  const siteId = session.sites[0]?.id ?? null;
  const { site, setSite, error: loadError } = useSite(siteId);
  const h1 = useScreen('Your work');
  const [busy, setBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [intent, setIntent] = useState<ShareIntent>(() => (siteId ? loadShareIntent(siteId) : 'later'));

  useEffect(() => { if (!siteId) navigate('/start/about', { replace: true }); }, [siteId]);
  useEffect(() => { if (site && isDrafting(site.job)) navigate(`/app/sites/${site.id}`, { replace: true }); }, [site]);
  if (loadError) return <Frame step={3}><Notice tone="error"><p>{loadError}</p></Notice></Frame>;
  if (!site) return <LoadingPage />;
  const s = site;
  const images = imagesOf(s);

  async function build() {
    setError(null);
    setStarting(true);
    const saved = loadAbout(s.id);
    const about = saved
      ? { school: saved.school, major: saved.major, gradYear: saved.gradYear, goal: saved.goal, notes: saved.notes }
      : { school: s.content.person.school, major: '', gradYear: '', goal: '', notes: '' };
    try {
      await api.draft(s.id, about);
      navigate(`/app/sites/${s.id}`);
    } catch (e) {
      setError(errorText(e));
      setStarting(false);
    }
  }

  return (
    <Frame step={3}>
      <div class="intro">
        <h1 ref={h1} tabIndex={-1}>Put your work up.</h1>
        <p class="lead">Add images of your projects: photos, renders, drawings, screenshots. Add everything you might want. Wallspace AI sorts them into projects, and you can change anything later.</p>
      </div>
      <Card class="form-card wide-card" pin="ink">
        <Uploader
          siteId={s.id}
          assets={images}
          onBusy={setBusy}
          onUploaded={(asset) => setSite((cur) => (cur ? { ...cur, assets: [...cur.assets, asset] } : cur))}
          onRemoved={(id, content) => setSite((cur) => (cur ? { ...cur, assets: cur.assets.filter((x) => x.id !== id), content: content ?? cur.content } : cur))}
        />
      </Card>
      <fieldset class="share-intent">
        <legend class="label-text">Want feedback from other students once it’s drafted?</legend>
        <p class="hint">Wallspace Community is where students share portfolios and trade feedback. It’s free. Nothing is shared until you’ve seen your draft and said yes.</p>
        <div class="intent-row">
          {([['later', 'Decide later'], ['school', 'Yes, my school'], ['everyone', 'Yes, everyone']] as [ShareIntent, string][]).map(([value, label]) => (
            <label key={value} class={cx('intent', intent === value && 'is-selected')}>
              <input type="radio" name="share-intent" value={value} checked={intent === value} onChange={() => { setIntent(value); saveShareIntent(s.id, value); }} />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </fieldset>
      {error && <Notice tone="error"><p>{error}</p></Notice>}
      <div class="row between nav-row">
        <Link class="btn btn-ghost" href="/start/resume">Back</Link>
        <div class="row end">
          {!images.length && <span class="hint">Add at least one image to continue.</span>}
          {busy && images.length > 0 && <span class="hint">Waiting for uploads to finish…</span>}
          <Button variant="primary" size="large" onClick={build} busy={starting} disabled={!images.length || busy}>Build my site</Button>
        </div>
      </div>
      <p class="small-print">Building uses one of your {configStore.get()?.limits.freeDrafts ?? 2} free drafts. It takes a minute or two.</p>
    </Frame>
  );
}
