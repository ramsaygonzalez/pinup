// The crit panel beside a shared portfolio (/community/p/<siteId>): stickers
// and notes on the whole portfolio or on the project you are looking at.
//
// The page is drawn on the server and works without this script (it shows the
// counts). This takes over the panel, follows which project is open in the
// frame, and talks to /api/community/*.
import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { STICKER_KINDS, STICKERS, stickerSvg, stickerWord, type StickerKind } from '../../community/stickers.ts';
import type { CritPeople, CritPeopleResponse, CritResponse, CritState } from '../../shared/api.ts';
import { errorText, request } from '../wizard/api.ts';
import { Notes, notesWord, visibleNotes } from './notes.tsx';

interface PageData {
  siteId: string;
  /** Where the portfolio's own pages live inside the frame, e.g. /community/site/st_x */
  base: string;
  ownerName: string;
  crit: CritState;
  projects: { id: string; title: string }[];
}

const api = (siteId: string) => `/api/community/sites/${encodeURIComponent(siteId)}`;
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function Sticker({ kind, size = 44 }: { kind: StickerKind; size?: number }) {
  // Fixed drawings from our own code (src/community/stickers.ts), never anyone's text.
  return <span class="stk-wrap" dangerouslySetInnerHTML={{ __html: stickerSvg(kind, size) }} />;
}

/** Which project the frame is showing: its id, or '' for any other page. */
function useFrameTarget(base: string, projects: PageData['projects']): [string, (id: string) => void] {
  const [target, setTarget] = useState('');
  const frame = () => document.getElementById('portfolio') as HTMLIFrameElement | null;
  useEffect(() => {
    const el = frame();
    if (!el) return;
    const read = () => {
      let path = '';
      try { path = el.contentWindow?.location.pathname ?? ''; } catch { /* not ours to read */ }
      const id = path.startsWith(`${base}/work/`) ? path.slice(`${base}/work/`.length).replace(/\/$/, '') : '';
      setTarget(projects.some((p) => p.id === id) ? id : '');
    };
    el.addEventListener('load', read);
    read();
    return () => el.removeEventListener('load', read);
  }, []);
  const go = (id: string) => {
    const el = frame();
    if (el) el.src = id ? `${base}/work/${id}/` : `${base}/`;
    setTarget(id);
  };
  return [target, go];
}

function Panel({ data }: { data: PageData }) {
  const [crit, setCrit] = useState(data.crit);
  const [target, go] = useFrameTarget(data.base, data.projects);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [said, setSaid] = useState('');
  const justStuck = useRef<string | null>(null);

  const counts = (id: string) => crit.stickers.byTarget[id] ?? { clap: 0, fire: 0, idea: 0, pin: 0 };
  const here = counts(target);
  const mine = (kind: StickerKind, id = target) => crit.stickers.mine.includes(`${id}:${kind}`);
  const project = data.projects.find((p) => p.id === target);
  const title = project ? project.title : 'The whole portfolio';

  async function toggle(kind: StickerKind) {
    if (!crit.canReact) return;
    setError(null);
    const had = mine(kind);
    const key = `${target}:${kind}`;
    // Show it at once; the server's answer replaces it (and puts it back if it failed).
    const before = crit;
    const next = structuredClone(crit);
    const c = (next.stickers.byTarget[target] ??= { clap: 0, fire: 0, idea: 0, pin: 0 });
    c[kind] = Math.max(0, c[kind] + (had ? -1 : 1));
    next.stickers.total += had ? -1 : 1;
    next.stickers.mine = had ? next.stickers.mine.filter((m) => m !== key) : [...next.stickers.mine, key];
    justStuck.current = had ? null : key;
    setCrit(next);
    setSaid(had ? `${STICKERS[kind].label} sticker taken off.` : `${STICKERS[kind].label} sticker stuck on ${project ? project.title : 'the portfolio'}.`);
    try {
      const res = await request<CritResponse>(had ? 'DELETE' : 'PUT', `${api(data.siteId)}/stickers`, { project: target, kind });
      setCrit(res.crit);
    } catch (e) {
      setCrit(before);
      setSaid('');
      setError(errorText(e));
    }
  }

  const totalHere = STICKER_KINDS.reduce((n, k) => n + here[k], 0);
  const stuckOn = (id: string) => STICKER_KINDS.reduce((sum, k) => sum + counts(id)[k], 0);
  // Every place with a sticker or a note, busiest first, so people can jump to it.
  const places = [{ id: '', title: 'The whole portfolio' }, ...data.projects]
    .map((p) => ({ ...p, stickers: stuckOn(p.id), notes: visibleNotes(crit, p.id) }))
    .filter((p) => p.stickers + p.notes > 0);
  const notesTotal = crit.comments.filter((c) => c.status === 'visible').length;
  const summary = [crit.stickers.total ? stickerWord(crit.stickers.total) : '', notesTotal ? notesWord(notesTotal) : ''].filter(Boolean).join(' · ') || 'Stickers and notes';

  return (
    <div class={open ? 'crit-in is-open' : 'crit-in'}>
      <button type="button" class="crit-handle" aria-expanded={open} aria-controls="crit-body" onClick={() => setOpen(!open)}>
        <span class="crit-handle-pile" aria-hidden="true">{STICKER_KINDS.map((k) => <Sticker key={k} kind={k} size={26} />)}</span>
        <span>{summary}</span>
        <span class="crit-chevron" aria-hidden="true" />
      </button>
      <div class="crit-body" id="crit-body">
        <p class="label">You are looking at</p>
        <h2 class="crit-target">{title}</h2>
        {project && <p class="crit-switch"><button type="button" class="link-btn" onClick={() => go('')}>Back to the whole portfolio</button></p>}

        <ul class="tray">
          {STICKER_KINDS.map((k) => {
            const on = mine(k);
            return (
              <li key={k}>
                <button
                  type="button"
                  class={`tray-item${on ? ' is-on' : ''}${justStuck.current === `${target}:${k}` && !reduced() ? ' just-stuck' : ''}`}
                  aria-pressed={crit.canReact ? on : undefined}
                  disabled={!crit.canReact}
                  title={STICKERS[k].means}
                  onClick={() => void toggle(k)}
                >
                  <Sticker kind={k} />
                  <span class="tray-label">{STICKERS[k].label}</span>
                  <span class="tray-count">{here[k]}<span class="sr"> so far</span></span>
                </button>
              </li>
            );
          })}
        </ul>
        <p class="crit-hint">
          {crit.isOwner
            ? totalHere ? `${stickerWord(totalHere)} from other students here.` : 'No stickers here yet. They show up as classmates look around.'
            : crit.canReact ? 'Tap one to stick it. Tap it again to peel it off.' : crit.why}
        </p>
        {error && <p class="crit-error" role="alert">{error}</p>}
        <p class="sr" role="status" aria-live="polite">{said}</p>

        <Notes siteId={data.siteId} ownerName={data.ownerName} target={target} where={project ? 'this project' : 'the whole portfolio'} crit={crit} setCrit={setCrit} />

        {places.length > 0 && (places.length > 1 || places[0].id !== target) && (
          <div class="crit-where">
            <p class="label">Where the stickers and notes are</p>
            <ul>
              {places.sort((a, b) => b.stickers + b.notes - (a.stickers + a.notes)).map((p) => (
                <li key={p.id}>
                  <button type="button" class="link-btn" aria-current={target === p.id ? 'true' : undefined} onClick={() => go(p.id)}>{p.title}</button>
                  <span class="where-n">{[p.stickers ? stickerWord(p.stickers) : '', p.notes ? notesWord(p.notes) : ''].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {crit.isOwner && <People siteId={data.siteId} total={crit.stickers.total} onChange={async () => setCrit((await request<CritResponse>('GET', `${api(data.siteId)}/crit`)).crit)} />}
      </div>
    </div>
  );
}

/** For the owner: who stuck what, with a way to block someone, and the people already blocked. */
function People({ siteId, total, onChange }: { siteId: string; total: number; onChange: () => Promise<void> }) {
  const [people, setPeople] = useState<CritPeople | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = () => request<CritPeopleResponse>('GET', `${api(siteId)}/people`).then((r) => setPeople(r.people)).catch((e) => setError(errorText(e)));
  useEffect(() => { void load(); }, [total]);

  async function act(id: string, block: boolean, name: string) {
    if (block && !confirm(`Block ${name}? Their stickers come off your portfolio and they can no longer see it. They are not told.`)) return;
    setBusy(id);
    setError(null);
    try {
      if (block) await request('POST', '/api/community/blocks', { userId: id });
      else await request('DELETE', `/api/community/blocks/${encodeURIComponent(id)}`);
      await Promise.all([load(), onChange()]);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }

  if (!people || (!people.stuck.length && !people.blocked.length)) return error ? <p class="crit-error" role="alert">{error}</p> : null;
  return (
    <details class="crit-people">
      <summary>Who stuck them{people.blocked.length ? `, and ${people.blocked.length} blocked` : ''}</summary>
      {error && <p class="crit-error" role="alert">{error}</p>}
      <ul>
        {people.stuck.map((p) => (
          <li key={p.id}>
            <span class="who"><b>{p.name}</b><span class="who-school">{p.school}</span></span>
            <span class="who-kinds" aria-label={p.kinds.map((k) => STICKERS[k].label).join(', ')}>{p.kinds.map((k) => <Sticker key={k} kind={k} size={22} />)}</span>
            <button type="button" class="link-btn danger" disabled={busy === p.id} onClick={() => void act(p.id, true, p.name)}>Block</button>
          </li>
        ))}
        {people.blocked.map((p) => (
          <li key={p.id} class="is-blocked">
            <span class="who"><b>{p.name}</b><span class="who-school">Blocked</span></span>
            <button type="button" class="link-btn" disabled={busy === p.id} onClick={() => void act(p.id, false, p.name)}>Unblock</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

const mount = document.getElementById('crit');
const raw = document.getElementById('crit-data')?.textContent;
if (mount && raw) {
  let data: PageData | null = null;
  try { data = JSON.parse(raw) as PageData; } catch { /* leave the server's panel in place */ }
  if (data) {
    mount.textContent = '';
    render(<Panel data={data} />, mount);
  }
}
