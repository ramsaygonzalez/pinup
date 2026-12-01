// The editor at /app/sites/:id: controls on the left, the live preview on the
// right (stacked with a Preview toggle on phones). Content autosaves.
import { useEffect, useRef, useState } from 'preact/hooks';
import type { SiteContent } from '../../../../content/schema.ts';
import type { ConfigResponse, JobInfo, SiteDetail } from '../../../../shared/api.ts';
import { api, errorText } from '../../api.ts';
import { Button, FieldErrorsProvider, Link, LoadingPage, Logo, Notice, TopBar, useScreen } from '../../components/ui.tsx';
import { setQuery, useLocation } from '../../router.ts';
import { isDrafting } from '../../site.ts';
import { configStore, loadConfig, loadShareIntent, refreshMe, saveShareIntent, type ShareIntent } from '../../state.ts';
import { cx, sleep, store } from '../../util.ts';
import { Building } from '../Building.tsx';
import { AccountMenu } from '../Home.tsx';
import { ContentTab } from './ContentTab.tsx';
import { DesignTab } from './DesignTab.tsx';
import { Preview } from './Preview.tsx';
import { PublishTab } from './PublishTab.tsx';

export type SaveState =
  | { state: 'idle' | 'pending' | 'saving' | 'saved' }
  | { state: 'error'; error: string; errors?: Record<string, string> };

export interface EditorProps {
  site: SiteDetail;
  setSite: (fn: (s: SiteDetail) => SiteDetail) => void;
  content: SiteContent;
  update: (change: (c: SiteContent) => void) => void;
  /** Saves now if anything is waiting. Resolves false if the save failed. */
  flush: () => Promise<boolean>;
  config: ConfigResponse;
  /** A draft or redesign started: show the building screen. */
  startJob: (job: JobInfo | null) => void;
  reload: () => Promise<void>;
}

const TABS = [
  { id: 'design', label: 'Design' },
  { id: 'content', label: 'Content' },
  { id: 'publish', label: 'Publish' },
] as const;
type Tab = (typeof TABS)[number]['id'];

const stashKey = (siteId: string) => `wallspace.unsaved.${siteId}`;

const nonDesign = (c: SiteContent) => JSON.stringify({ ...c, design: null });

export function Editor({ siteId }: { siteId: string }) {
  const config = configStore.use();
  const { query } = useLocation();
  const [site, setSiteState] = useState<SiteDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [content, setContent] = useState<SiteContent | null>(null);
  const [saved, setSaved] = useState<SiteContent | null>(null);
  const [saveCount, setSaveCount] = useState(0);
  const [save, setSave] = useState<SaveState>({ state: 'idle' });
  const [mobileView, setMobileView] = useState<'edit' | 'preview'>('edit');
  const [paid, setPaid] = useState<'checking' | 'live' | 'slow' | null>(query.get('paid') ? 'checking' : null);
  const [shareIntent, setShareIntent] = useState<ShareIntent>(() => loadShareIntent(siteId));

  const contentRef = useRef<SiteContent | null>(null);
  const version = useRef(0);
  const savedVersion = useRef(0);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const timer = useRef(0);
  /** JSON of the last content the server confirmed, so a stashed draft can be checked against it. */
  const savedJson = useRef('');
  const [restored, setRestored] = useState(false);

  const tabParam = query.get('tab');
  const tab: Tab = TABS.some((t) => t.id === tabParam) ? (tabParam as Tab) : 'design';

  async function load() {
    try {
      await loadConfig();
      const { site: s } = await api.site(siteId);
      setSiteState(s);
      savedJson.current = JSON.stringify(s.content);
      // Edits that had not saved when the page closed or the session ended come back,
      // but only if nothing else changed the site since (another tab or device).
      const stash = store.get<{ base: string; content: SiteContent } | null>(stashKey(siteId), null);
      store.del(stashKey(siteId));
      const restore = !!stash && stash.base === savedJson.current && JSON.stringify(stash.content) !== savedJson.current;
      contentRef.current = restore ? stash!.content : s.content;
      setContent(contentRef.current);
      setSaved(s.content);
      version.current = restore ? 1 : 0;
      savedVersion.current = 0;
      setRestored(restore);
      setLoadError(null);
      if (restore) schedule();
    } catch (e) {
      setLoadError(errorText(e));
    }
  }
  useEffect(() => { void load(); }, [siteId]);

  /* ---------- after Stripe Checkout: wait for the webhook ---------- */
  useEffect(() => {
    if (!query.get('paid')) return;
    let live = true;
    (async () => {
      for (let i = 0; i < 10 && live; i++) {
        try {
          const { site: s } = await api.site(siteId);
          if (s.status === 'published') {
            if (!live) return;
            setSiteState(s);
            setPaid('live');
            void refreshMe().catch(() => {});
            setQuery('paid', null);
            setQuery('session', null);
            return;
          }
        } catch { /* keep trying */ }
        await sleep(2500);
      }
      if (live) setPaid('slow');
    })();
    return () => { live = false; };
  }, []);

  /* ---------- autosave ---------- */

  async function doSave(): Promise<boolean> {
    if (inFlight.current) {
      await inFlight.current;
      if (version.current === savedVersion.current) return true;
    }
    if (version.current === savedVersion.current || !contentRef.current) return true;
    const v = version.current;
    const body = contentRef.current;
    setSave({ state: 'saving' });
    const p = (async () => {
      try {
        const res = await api.saveContent(siteId, body);
        savedVersion.current = v;
        savedJson.current = JSON.stringify(res.content);
        if (version.current === v) store.del(stashKey(siteId));
        setSaved(res.content);
        setSaveCount((n) => n + 1);
        if (version.current === v) {
          // Nothing changed while saving: take the cleaned copy from the server.
          contentRef.current = res.content;
          setContent(res.content);
          setSave({ state: 'saved' });
        } else {
          setSave({ state: 'pending' });
        }
        setSiteState((s) => (s ? { ...s, content: res.content, unpublishedChanges: s.status === 'published' ? true : s.unpublishedChanges } : s));
        return true;
      } catch (e) {
        const err = e as { errors?: Record<string, string>; status?: number };
        setSave({ state: 'error', error: errorText(e), errors: err.errors });
        return false;
      }
    })();
    inFlight.current = p;
    const ok = await p;
    inFlight.current = null;
    if (ok && version.current !== savedVersion.current) schedule();
    return ok;
  }

  function schedule() {
    clearTimeout(timer.current);
    setSave((s) => (s.state === 'saving' ? s : { state: 'pending' }));
    timer.current = window.setTimeout(() => void doSave(), 800);
  }

  function update(change: (c: SiteContent) => void) {
    if (!contentRef.current) return;
    const next = structuredClone(contentRef.current);
    change(next);
    contentRef.current = next;
    version.current++;
    setContent(next);
    schedule();
  }

  async function flush(): Promise<boolean> {
    clearTimeout(timer.current);
    return doSave();
  }

  // Save what is waiting when the tab is hidden or closed.
  useEffect(() => {
    const away = () => {
      if (version.current !== savedVersion.current && contentRef.current) {
        store.set(stashKey(siteId), { base: savedJson.current, content: contentRef.current });
      }
      if (version.current !== savedVersion.current && contentRef.current && !inFlight.current) {
        clearTimeout(timer.current);
        savedVersion.current = version.current;
        api.saveContent(siteId, contentRef.current, true).catch(() => {});
      }
    };
    const hidden = () => { if (document.visibilityState === 'hidden') away(); };
    addEventListener('pagehide', away);
    document.addEventListener('visibilitychange', hidden);
    const warn = (e: BeforeUnloadEvent) => { if (inFlight.current) e.preventDefault(); };
    addEventListener('beforeunload', warn);
    return () => {
      removeEventListener('pagehide', away);
      document.removeEventListener('visibilitychange', hidden);
      removeEventListener('beforeunload', warn);
      away();
    };
  }, [siteId]);

  const h1 = useScreen(site ? `Edit ${site.content.person.name || 'your site'}` : 'Editor');

  if (loadError) {
    return (
      <div class="page">
        <TopBar><AccountMenu /></TopBar>
        <main class="main narrow" id="main">
          <h1 ref={h1} tabIndex={-1}>We couldn’t open this site</h1>
          <Notice tone="error"><p>{loadError}</p></Notice>
          <div class="row">
            <Button variant="primary" onClick={() => void load()}>Try again</Button>
            <Link class="btn btn-secondary" href="/app">Your sites</Link>
          </div>
        </main>
      </div>
    );
  }
  if (!site || !content || !saved || !config) return <LoadingPage label="Opening the editor" />;

  const firstDraft = saved.projects.length === 0;
  // Drafting is decided by the job (a live site keeps status 'published' while it is redesigned).
  if (isDrafting(site.job)) {
    return <Building siteId={site.id} job={site.job} firstDraft={firstDraft} onDone={() => void load()} />;
  }
  if (site.job?.status === 'error' && firstDraft) {
    return <Building siteId={site.id} job={site.job} firstDraft onDone={() => void load()} />;
  }

  const props: EditorProps = {
    site,
    setSite: (fn) => setSiteState((s) => (s ? fn(s) : s)),
    content,
    update,
    flush,
    config,
    startJob: (job) => setSiteState((s) => (s ? { ...s, job } : s)),
    reload: load,
  };

  const errors = save.state === 'error' ? save.errors : undefined;

  return (
    <div class={cx('editor', `show-${mobileView}`)}>
      <header class="editor-bar">
        <Logo href="/app" />
        <div class="editor-title">
          <h1 ref={h1} tabIndex={-1} class="editor-name">{content.person.name || 'Your site'}</h1>
          <SaveStatus save={save} onRetry={() => void flush()} />
        </div>
        <div class="editor-bar-end">
          <a class="btn btn-ghost btn-small hide-sm" href={site.previewUrl} target="_blank" rel="noopener">Open preview<span class="sr-only"> (new tab)</span></a>
          <AccountMenu />
        </div>
      </header>

      {paid && (
        <div class="paid-banner" role="status" aria-live="polite">
          {paid === 'checking' && <p><span class="spinner" aria-hidden="true" /> Payment received. Putting your site live…</p>}
          {paid === 'live' && (
            <p>
              <strong>You’re live!</strong>{' '}
              {site.liveUrl && <a href={site.liveUrl} target="_blank" rel="noopener">{site.liveUrl.replace(/^https?:\/\//, '')}</a>}
              <button type="button" class="btn-link" onClick={() => setPaid(null)}>Close</button>
            </p>
          )}
          {paid === 'slow' && (
            <p>
              Your payment went through. Your site goes live in a minute or two, and we’ll email you when it does.{' '}
              <button type="button" class="btn-link" onClick={() => { setPaid(null); setQuery('paid', null); setQuery('session', null); void load(); }}>Refresh</button>
            </p>
          )}
        </div>
      )}

      {shareIntent !== 'later' && site.sharing.visibility === 'private' && site.sharing.drafted && tab !== 'publish' && (
        <div class="share-banner" role="status">
          <p>
            <strong>Your draft is ready.</strong> You said you’d like feedback from {shareIntent === 'school' ? 'your school' : 'other students'}. Look it over, then share it.{' '}
            <button type="button" class="btn-link" onClick={() => setQuery('tab', 'publish', { push: true })}>Share my portfolio</button>
            <button type="button" class="btn-link" onClick={() => { saveShareIntent(site.id, 'later'); setShareIntent('later'); }}>Not now</button>
          </p>
        </div>
      )}

      <div class="mobile-toggle" role="group" aria-label="Show">
        <button type="button" aria-pressed={mobileView === 'edit'} onClick={() => setMobileView('edit')}>Edit</button>
        <button type="button" aria-pressed={mobileView === 'preview'} onClick={() => setMobileView('preview')}>Preview</button>
      </div>

      <div class="editor-panes">
        <section class="controls" aria-label="Edit your site">
          <div class="tabs" role="tablist" aria-label="Editor sections">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                tabIndex={tab === t.id ? 0 : -1}
                onClick={() => setQuery('tab', t.id)}
                onKeyDown={(e) => {
                  const i = TABS.findIndex((x) => x.id === tab);
                  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
                  if (!step) return;
                  e.preventDefault();
                  const next = TABS[(i + step + TABS.length) % TABS.length].id;
                  setQuery('tab', next);
                  setTimeout(() => document.getElementById(`tab-${next}`)?.focus(), 0);
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
          <div class="panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
            {restored && (
              <Notice tone="info">
                <p>We brought back changes that hadn’t saved last time.</p>
                <button type="button" class="btn-link" onClick={() => setRestored(false)}>OK</button>
              </Notice>
            )}
            {save.state === 'error' && (
              <Notice tone="error" title="Not saved">
                <p>{save.error}</p>
                {errors && (
                  <ul class="error-list">
                    {Object.entries(errors).map(([k, v]) => <li key={k}><code>{k}</code>: {v}</li>)}
                  </ul>
                )}
                <Button size="small" onClick={() => void flush()}>Try saving again</Button>
              </Notice>
            )}
            <FieldErrorsProvider value={errors}>
              {tab === 'design' && <DesignTab {...props} />}
              {tab === 'content' && <ContentTab {...props} />}
              {tab === 'publish' && <PublishTab {...props} />}
            </FieldErrorsProvider>
          </div>
        </section>
        <Preview
          previewUrl={site.previewUrl}
          saved={saved}
          design={content.design}
          saveCount={saveCount}
          nonDesignKey={nonDesign(saved)}
        />
      </div>
    </div>
  );
}

function SaveStatus({ save, onRetry }: { save: SaveState; onRetry: () => void }) {
  const text =
    save.state === 'saving' ? 'Saving…'
      : save.state === 'pending' ? 'Unsaved changes'
        : save.state === 'saved' ? 'All changes saved'
          : save.state === 'error' ? 'Not saved'
            : 'Changes save on their own';
  return (
    <p class={cx('save-status', `is-${save.state}`)} role="status" aria-live="polite">
      <span class="save-dot" aria-hidden="true" />
      {text}
      {save.state === 'error' && <button type="button" class="btn-link" onClick={onRetry}>Retry</button>}
    </p>
  );
}
