// The "Claude is drafting your site" screen. Polls the job every 2 seconds and
// survives a reload (the editor shows it again while a job is queued or running).
import { useEffect, useRef, useState } from 'preact/hooks';
import type { JobInfo } from '../../../shared/api.ts';
import { api, errorText } from '../api.ts';
import { Button, Card, Notice, Steps, TopBar, useScreen } from '../components/ui.tsx';
import { loadAbout, loadDirection } from '../state.ts';
import { cx } from '../util.ts';
import { AccountMenu } from './Home.tsx';

const FIRST_STEPS = ['Reading your résumé', 'Looking at your work', 'Sorting images into projects', 'Writing about each project', 'Designing your site'];

export function Building({ siteId, job: initialJob, firstDraft, onDone, onBack }: {
  siteId: string;
  job: JobInfo | null;
  /** The first draft (shows the onboarding steps) rather than a redesign. */
  firstDraft: boolean;
  onDone: () => void;
  /** Go back to the editor without waiting (only when there is something to edit). */
  onBack?: () => void;
}) {
  const [job, setJob] = useState<JobInfo | null>(initialJob);
  const [seen, setSeen] = useState<string[]>(initialJob?.step ? [initialJob.step] : []);
  const [offline, setOffline] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(Date.now());
  const done = useRef(false);
  const h1 = useScreen(firstDraft ? 'Building your site' : 'A new direction');

  const failed = job?.status === 'error';

  useEffect(() => {
    if (failed) return;
    let live = true;
    let misses = 0;
    let timer = 0;
    const tick = async () => {
      try {
        const res = await api.job(siteId);
        if (!live) return;
        misses = 0;
        setOffline(false);
        const j = res.job;
        setJob(j);
        if (j?.step) setSeen((s) => (s[s.length - 1] === j.step ? s : [...s, j.step!]));
        if (!j || j.status === 'done') {
          if (!done.current) { done.current = true; onDone(); }
          return;
        }
        if (j.status === 'error') return;
      } catch {
        if (!live) return;
        if (++misses >= 3) setOffline(true);
      }
      setNow(Date.now());
      timer = window.setTimeout(tick, 2000);
    };
    timer = window.setTimeout(tick, initialJob ? 1200 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [siteId, failed]);

  async function retry() {
    setRetrying(true);
    setRetryError(null);
    try {
      let res;
      if (firstDraft) {
        const a = loadAbout(siteId);
        res = await api.draft(siteId, { school: a?.school ?? '', major: a?.major ?? '', gradYear: a?.gradYear ?? '', goal: a?.goal ?? '', notes: a?.notes ?? '' });
      } else {
        const d = loadDirection(siteId);
        res = await api.redesign(siteId, d ? { direction: d } : {});
      }
      setSeen([]);
      setJob(res.job);
    } catch (e) {
      setRetryError(errorText(e));
    } finally {
      setRetrying(false);
    }
  }

  const waitingLong = job?.status === 'queued' && now - startedAt > 45_000;
  const step = job?.step || (job?.status === 'queued' ? 'Getting ready' : firstDraft ? 'Starting' : 'Starting a new direction');
  const pinned = Math.min(FIRST_STEPS.length, Math.max(1, seen.length));

  return (
    <div class="page">
      <TopBar><AccountMenu /></TopBar>
      <main class="main narrow" id="main">
        {firstDraft && <Steps current={4} />}
        <div class="intro">
          <h1 ref={h1} tabIndex={-1}>
            {failed ? 'That draft didn’t finish.' : firstDraft ? 'Wallspace AI is building your site.' : 'Trying a new direction.'}
          </h1>
          {!failed && <p class="lead">This usually takes a minute or two. You can leave this page; we’ll keep going.</p>}
        </div>

        {failed ? (
          <Card tilt="left" class="form-card">
            <Notice tone="error" title="Something went wrong">
              <p>{job?.error || 'The draft stopped before it finished.'}</p>
            </Notice>
            {retryError && <Notice tone="error"><p>{retryError}</p></Notice>}
            <div class="row">
              <Button variant="primary" onClick={retry} busy={retrying}>Try again</Button>
              {onBack && <Button onClick={onBack}>Back to the editor</Button>}
            </div>
          </Card>
        ) : (
          <>
            <div class="wall" aria-hidden="true">
              {FIRST_STEPS.map((_, i) => (
                <div key={i} class={cx('wall-card', `wall-${i + 1}`, i < pinned && 'is-pinned')}>
                  <span class="pin pin-red" />
                  <span class="wall-lines"><span /><span /><span /></span>
                </div>
              ))}
            </div>
            <Card class="progress-card" pin={false}>
              <p class="label">Now</p>
              <p class="now" aria-live="polite" role="status">{step}…</p>
              {seen.length > 1 && (
                <ul class="done-steps" aria-label="Done so far">
                  {seen.slice(0, -1).map((s) => <li key={s}>✓ {s}</li>)}
                </ul>
              )}
              {waitingLong && <p class="hint">Still waiting for a free spot. It will start on its own; there is no need to stay.</p>}
              {offline && <p class="hint" role="status">We lost the connection for a moment. Trying again…</p>}
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
