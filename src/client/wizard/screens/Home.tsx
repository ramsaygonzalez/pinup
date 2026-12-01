// /app: the signed-in home with the student's site card(s).
import { useEffect, useState } from 'preact/hooks';
import type { SiteSummary } from '../../../shared/api.ts';
import { api, errorText } from '../api.ts';
import { Button, Card, Link, Notice, Section, TextField, TopBar, useScreen } from '../components/ui.tsx';
import { navigate } from '../router.ts';
import { refreshMe, sessionStore, signedOut } from '../state.ts';
import { firstName, formatDate, store } from '../util.ts';

export function AccountMenu({ showSites = true }: { showSites?: boolean }) {
  const { user } = sessionStore.use();
  const [busy, setBusy] = useState(false);
  if (!user) return null;
  async function out() {
    setBusy(true);
    try { await api.logout(); } catch { /* signed out locally either way */ }
    signedOut();
    navigate('/start');
  }
  return (
    <div class="account">
      {showSites && <Link class="btn btn-ghost btn-small" href="/app">Your sites</Link>}
      <span class="account-email" title={user.email}>{user.email}</span>
      <Button variant="ghost" size="small" onClick={out} busy={busy}>Sign out</Button>
    </div>
  );
}

const STATUS: Record<SiteSummary['status'], string> = {
  draft: 'Not drafted yet',
  building: 'Being drafted',
  ready: 'Draft ready',
  published: 'Live',
  suspended: 'On hold',
};

export function Home() {
  const { user, sites } = sessionStore.use();
  const h1 = useScreen('Your sites');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { refreshMe().catch((e) => setError(errorText(e))); }, []);
  const name = firstName(user?.name);
  const [deleted, setDeleted] = useState<string | null>(null);

  if (deleted) {
    return (
      <div class="page">
        <TopBar />
        <main class="main" id="main">
          <div class="intro"><h1 ref={h1} tabIndex={-1}>Your account is deleted.</h1></div>
          <Notice tone="success" role="status">
            <p>Your sites, your files and your account are gone. We sent a confirmation to {deleted}.</p>
            <p><a href="/">Back to the home page</a></p>
          </Notice>
        </main>
      </div>
    );
  }

  return (
    <div class="page">
      <TopBar><AccountMenu showSites={false} /></TopBar>
      <main class="main" id="main">
        <div class="intro">
          <h1 ref={h1} tabIndex={-1}>{name ? `Hi, ${name}.` : 'Your sites'}</h1>
          <p class="lead">{sites.length ? 'Pick up where you left off.' : 'You don’t have a site yet. It takes about ten minutes to start one.'}</p>
        </div>
        {error && <Notice tone="error"><p>{error}</p></Notice>}
        <ul class="site-cards">
          {sites.map((s, i) => (
            <Card as="li" key={s.id} tilt={i % 2 ? 'right' : 'left'} class="site-card">
              <p class={`status status-${s.status}`}>{STATUS[s.status]}</p>
              <h2 class="h2">{s.name || 'Your portfolio'}</h2>
              {s.liveUrl && <p><a href={s.liveUrl} target="_blank" rel="noopener">{s.liveUrl.replace(/^https?:\/\//, '')}</a></p>}
              <p class="hint">Last changed {formatDate(s.updatedAt)}</p>
              <div class="row">
                <Link class="btn btn-primary" href={s.status === 'draft' ? '/start' : `/app/sites/${s.id}`}>{s.status === 'draft' ? 'Continue setting up' : 'Open the editor'}</Link>
                {s.status !== 'draft' && <Link class="btn btn-secondary" href={`/app/sites/${s.id}?tab=publish`}>{s.status === 'published' ? 'Address and plan' : 'Publish'}</Link>}
              </div>
            </Card>
          ))}
          {!sites.length && (
            <Card as="li" tilt="left" class="site-card empty">
              <h2 class="h2">Start your portfolio</h2>
              <p>Upload your résumé and work. Wallspace AI drafts the writing and a design made for you.</p>
              <Link class="btn btn-primary" href="/start/about">Start my site</Link>
            </Card>
          )}
        </ul>
        {user && <DeleteAccount email={user.email} paid={sites.some((s) => !!s.plan)} onDeleted={() => setDeleted(user.email)} />}
      </main>
    </div>
  );
}

/** Deletes the account and everything in it. The student types their email to confirm. */
function DeleteAccount({ email, paid, onDeleted }: { email: string; paid: boolean; onDeleted: () => void }) {
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function del() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount(typed.trim());
      store.clearAll();
      // Show the confirmation in place; the session is already gone, so any further request returns to sign-in.
      onDeleted();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }
  return (
    <div class="danger-zone">
      <Section title="Delete my account">
        <p>This deletes your account, every site you made and every file you uploaded. It can’t be undone.{paid ? ' Your plan won’t renew, and your live site goes offline right away.' : ''}</p>
        <TextField label={`Type your email (${email}) to confirm`} type="email" value={typed} onValue={setTyped} autoComplete="off" />
        {error && <Notice tone="error"><p>{error}</p></Notice>}
        <Button variant="danger" onClick={del} busy={busy} disabled={typed.trim().toLowerCase() !== email.toLowerCase()}>Delete my account</Button>
      </Section>
    </div>
  );
}
