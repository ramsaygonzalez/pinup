// Crit notes: the comments and feedback on a shared portfolio, for the
// project (or whole portfolio) being looked at, with the box to write one.
import { useState } from 'preact/hooks';
import type { CommentPostResponse, CommentView, CritResponse, CritState } from '../../shared/api.ts';
import { errorText, request } from '../wizard/api.ts';

const TOPICS: [NonNullable<CommentView['topic']>, string][] = [['layout', 'Layout'], ['writing', 'Writing'], ['images', 'Images'], ['overall', 'Overall']];
const REASONS: [string, string][] = [['harassment', 'It bullies or harasses someone'], ['offensive', 'It is offensive or inappropriate'], ['personal', 'It shares personal information'], ['other', 'Something else']];
const MAX = 1200;

function ago(at: number): string {
  const m = Math.round((Date.now() - at) / 60_000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  if (m < 60 * 24) return `${Math.round(m / 60)} h ago`;
  if (m < 60 * 24 * 30) return `${Math.round(m / 1440)} d ago`;
  return new Date(at).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export const notesWord = (n: number) => `${n} ${n === 1 ? 'note' : 'notes'}`;
/** Notes everyone can see on one target. */
export const visibleNotes = (crit: CritState, target: string) => crit.comments.filter((c) => c.project === target && c.status === 'visible').length;

interface Props {
  siteId: string;
  ownerName: string;
  target: string;
  /** What the target is called in a sentence: "this project" or "this portfolio". */
  where: string;
  crit: CritState;
  setCrit: (c: CritState) => void;
}

export function Notes({ siteId, ownerName, target, where, crit, setCrit }: Props) {
  const here = crit.comments.filter((c) => c.project === target);
  const top = here.filter((c) => !c.parent);
  const repliesTo = (id: string) => here.filter((c) => c.parent === id);
  const [error, setError] = useState<string | null>(null);

  async function act(method: string, path: string, body?: unknown) {
    setError(null);
    try {
      const res = await request<CritResponse>(method, path, body);
      if (res.crit) setCrit(res.crit);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }

  return (
    <section class="notes">
      <div class="notes-head">
        <p class="label">Crit notes{top.length ? ` · ${top.length}` : ''}</p>
        {crit.isOwner && (
          <label class="notes-mode">
            <span class="sr">Who can comment</span>
            <select value={crit.commentsMode} onChange={(e) => void act('PUT', `/api/community/sites/${siteId}/comments-mode`, { mode: e.currentTarget.value })}>
              <option value="open">Comments on</option>
              <option value="approval">I approve each one first</option>
              <option value="off">Comments off</option>
            </select>
          </label>
        )}
      </div>
      {crit.isOwner && crit.beingChecked > 0 && (
        <p class="notes-checking">{crit.beingChecked === 1 ? 'One comment is' : `${crit.beingChecked} comments are`} being checked by Wallspace AI before you see {crit.beingChecked === 1 ? 'it' : 'them'}.</p>
      )}
      {error && <p class="crit-error" role="alert">{error}</p>}

      {top.length === 0 ? (
        <p class="notes-empty">{crit.isOwner ? `No notes on ${where} yet.` : crit.canComment ? `No notes on ${where} yet. Say what works, or what you would try.` : `No notes on ${where} yet.`}</p>
      ) : (
        <ul class="thread">
          {top.map((c) => <Note key={c.id} c={c} replies={repliesTo(c.id)} siteId={siteId} ownerName={ownerName} crit={crit} setCrit={setCrit} act={act} />)}
        </ul>
      )}

      {crit.canComment
        ? <Composer siteId={siteId} target={target} ownerName={ownerName} setCrit={setCrit} />
        : !crit.isOwner && crit.whyNoComment && <p class="notes-off">{crit.whyNoComment}</p>}
    </section>
  );
}

type Act = (method: string, path: string, body?: unknown) => Promise<boolean>;

function Note({ c, replies, siteId, ownerName, crit, setCrit, act }: { c: CommentView; replies: CommentView[]; siteId: string; ownerName: string; crit: CritState; setCrit: (c: CritState) => void; act: Act }) {
  const [replying, setReplying] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reported, setReported] = useState(false);
  const gone = c.status === 'deleted';
  const path = `/api/community/comments/${encodeURIComponent(c.id)}`;
  const topic = TOPICS.find(([id]) => id === c.topic)?.[1];
  // Replies need something everyone can see; the owner can always answer a visible note.
  const canReply = !c.parent && c.status === 'visible' && (crit.isOwner || crit.canComment);

  const waiting =
    c.status === 'pending' || c.status === 'review' ? 'Being checked. Nobody else sees it until it is cleared.'
    : c.status === 'approval' ? (crit.isOwner ? 'Waiting for you. Nobody else sees it until you approve it.' : `Waiting for ${ownerName} to approve it.`)
    : c.status === 'hidden' ? (crit.isOwner ? 'Hidden. Only you and its author can see it.' : `${ownerName} has hidden this.`)
    : null;

  async function block() {
    if (!c.authorId || !c.author) return;
    if (!confirm(`Block ${c.author.name}? Their notes and stickers come off your portfolio and they can no longer see it. They are not told.`)) return;
    if (await act('POST', '/api/community/blocks', { userId: c.authorId })) await act('GET', `/api/community/sites/${siteId}/crit`);
  }

  return (
    <li class={`note${c.kind === 'feedback' ? ` note-feedback topic-${c.topic}` : ''}${waiting ? ' is-waiting' : ''}${gone ? ' is-gone' : ''}`}>
      {gone ? <p class="note-gone">This note was removed.</p> : (
        <>
          {topic && <span class="note-tab">{topic}</span>}
          {c.mark && <span class={`note-stamp stamp-${c.mark}`}>{c.mark === 'done' ? 'Done' : 'Helpful'}</span>}
          <p class="note-who">
            <b>{c.mine ? 'You' : c.author?.name ?? 'A student'}</b>
            {c.author?.isOwner && !c.mine && <span class="note-owner">Owner</span>}
            {c.author?.school && !c.author.isOwner && <span class="note-school">{c.author.school}</span>}
            <span class="note-when">{ago(c.at)}</span>
          </p>
          <p class="note-body">{c.body}</p>
          {waiting && <p class="note-state">{waiting}</p>}
          <p class="note-actions">
            {canReply && <button type="button" class="link-btn" aria-expanded={replying} onClick={() => setReplying(!replying)}>Reply</button>}
            {crit.isOwner && c.kind === 'feedback' && c.status === 'visible' && (
              <>
                <button type="button" class="link-btn" aria-pressed={c.mark === 'helpful'} onClick={() => void act('POST', `${path}/mark`, { mark: c.mark === 'helpful' ? null : 'helpful' })}>Helpful</button>
                <button type="button" class="link-btn" aria-pressed={c.mark === 'done'} onClick={() => void act('POST', `${path}/mark`, { mark: c.mark === 'done' ? null : 'done' })}>Done</button>
              </>
            )}
            {crit.isOwner && c.status === 'approval' && <button type="button" class="link-btn" onClick={() => void act('POST', `${path}/approve`)}>Approve</button>}
            {crit.isOwner && !c.mine && (c.status === 'visible' || c.status === 'approval') && <button type="button" class="link-btn" onClick={() => void act('POST', `${path}/hide`)}>Hide</button>}
            {crit.isOwner && c.status === 'hidden' && <button type="button" class="link-btn" onClick={() => void act('POST', `${path}/show`)}>Show again</button>}
            {(c.mine || (crit.isOwner && ['visible', 'approval', 'hidden'].includes(c.status))) && (
              <button type="button" class="link-btn danger" onClick={() => { if (confirm('Delete this note for good?')) void act('DELETE', path); }}>Delete</button>
            )}
            {crit.isOwner && c.authorId && <button type="button" class="link-btn danger" onClick={() => void block()}>Block</button>}
            {!c.mine && !crit.isOwner && c.status === 'visible' && !reported && <button type="button" class="link-btn" aria-expanded={reporting} onClick={() => setReporting(!reporting)}>Report</button>}
            {reported && <span class="note-reported">Reported. Thank you.</span>}
          </p>
          {reporting && <Report path={path} onDone={() => { setReporting(false); setReported(true); }} onCancel={() => setReporting(false)} />}
        </>
      )}
      {replies.length > 0 && (
        <ul class="thread replies">
          {replies.map((r) => <Note key={r.id} c={r} replies={[]} siteId={siteId} ownerName={ownerName} crit={crit} setCrit={setCrit} act={act} />)}
        </ul>
      )}
      {replying && <Composer siteId={siteId} target={c.project} ownerName={ownerName} setCrit={setCrit} parent={c.id} onDone={() => setReplying(false)} />}
    </li>
  );
}

function Report({ path, onDone, onCancel }: { path: string; onDone: () => void; onCancel: () => void }) {
  const [reason, setReason] = useState(REASONS[0][0]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function send(e: Event) {
    e.preventDefault();
    setBusy(true);
    try {
      await request('POST', `${path}/report`, { reason, note });
      onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }
  return (
    <form class="note-report" onSubmit={send}>
      <label>What is wrong with it?
        <select value={reason} onChange={(e) => setReason(e.currentTarget.value)}>{REASONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select>
      </label>
      <label>Anything we should know? <span class="optional">(optional)</span>
        <textarea rows={2} maxLength={500} value={note} onInput={(e) => setNote(e.currentTarget.value)} />
      </label>
      {error && <p class="crit-error" role="alert">{error}</p>}
      <p class="composer-row"><button type="button" class="link-btn" onClick={onCancel}>Cancel</button><button class="btn btn-small" type="submit" disabled={busy}>Send report</button></p>
      <p class="composer-note">Only our team sees this. The author is not told who reported.</p>
    </form>
  );
}

function Composer({ siteId, target, ownerName, setCrit, parent, onDone }: { siteId: string; target: string; ownerName: string; setCrit: (c: CritState) => void; parent?: string; onDone?: () => void }) {
  const [kind, setKind] = useState<'comment' | 'feedback'>('comment');
  const [topic, setTopic] = useState<string>('overall');
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [said, setSaid] = useState('');

  async function send(e: Event) {
    e.preventDefault();
    if (body.trim().length < 2) {
      setError('Write something first.');
      return;
    }
    setBusy(true);
    setError(null);
    setSaid('');
    try {
      const res = await request<CommentPostResponse>('POST', `/api/community/sites/${encodeURIComponent(siteId)}/comments`, parent ? { body, parent } : { project: target, kind, topic: kind === 'feedback' ? topic : undefined, body });
      setCrit(res.crit);
      setBody('');
      setSaid(res.status === 'visible' ? 'Posted.' : res.status === 'approval' ? `Posted. It shows once ${ownerName} approves it.` : 'Thanks. Your note is being checked before anyone else sees it.');
      if (res.status === 'visible') onDone?.();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form class={parent ? 'composer is-reply' : 'composer'} onSubmit={send}>
      {!parent && (
        <div class="seg" role="radiogroup" aria-label="Kind of note">
          <button type="button" role="radio" aria-checked={kind === 'comment'} onClick={() => setKind('comment')}>Comment</button>
          <button type="button" role="radio" aria-checked={kind === 'feedback'} onClick={() => setKind('feedback')}>Feedback</button>
        </div>
      )}
      {!parent && kind === 'feedback' && (
        <div class="topics" role="radiogroup" aria-label="What it is about">
          {TOPICS.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={topic === id} class={`topic-chip topic-${id}`} onClick={() => setTopic(id)}>{label}</button>)}
        </div>
      )}
      <label class="sr" for={`note-${parent ?? 'new'}`}>{parent ? 'Your reply' : kind === 'feedback' ? 'Your feedback' : 'Your comment'}</label>
      <textarea
        id={`note-${parent ?? 'new'}`}
        rows={parent ? 2 : 3}
        maxLength={MAX}
        value={body}
        placeholder={parent ? 'Write a reply' : kind === 'feedback' ? 'What would you try? Be specific about the work.' : 'Say what works, or ask a question.'}
        onInput={(e) => setBody(e.currentTarget.value)}
      />
      {error && <p class="crit-error" role="alert">{error}</p>}
      <p class="composer-row">
        <span class="composer-count" aria-hidden="true">{body.length > MAX - 200 ? `${MAX - body.length} left` : ''}</span>
        {parent && <button type="button" class="link-btn" onClick={onDone}>Cancel</button>}
        <button class="btn btn-small" type="submit" disabled={busy}>{busy ? 'Checking…' : parent ? 'Reply' : 'Post'}</button>
      </p>
      <p class="composer-note" role="status" aria-live="polite">{said || (parent ? '' : 'Wallspace AI checks every note before it shows. Talk about the work, not the person.')}</p>
    </form>
  );
}
