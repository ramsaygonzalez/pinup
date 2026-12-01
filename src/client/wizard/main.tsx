// The student wizard: sign in, tell us about you, upload work, let Claude
// draft the site, then edit and publish it. Routes (all served the same page):
//   /start            new visitor flow (sign in, then the onboarding steps)
//   /start/about      /start/resume      /start/work
//   /app              signed-in home
//   /app/sites/:id    the editor (?tab=design|content|publish)
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { ComponentType } from 'preact';
import { setUnauthorizedHandler } from './api.ts';
import { Link, LoadingPage, Notice, TopBar, useScreen } from './components/ui.tsx';
import { navigate, useLocation } from './router.ts';
import { About, Resume, Work } from './screens/Onboarding.tsx';
import { Home } from './screens/Home.tsx';
import { SignIn } from './screens/SignIn.tsx';
import { StartRouter } from './screens/Start.tsx';
import { loadConfig, refreshMe, rememberReturn, sessionStore, signedOut } from './state.ts';

setUnauthorizedHandler(() => {
  // The session ended: remember where they were, then show sign-in.
  if (sessionStore.get().user) rememberReturn(location.pathname + location.search);
  signedOut();
});

/** Loads the editor (and the design library it needs) only when it is opened. */
function useLazy<P>(load: () => Promise<ComponentType<P>>): ComponentType<P> | null | Error {
  const [comp, setComp] = useState<ComponentType<P> | null | Error>(null);
  useEffect(() => {
    load().then((c) => setComp(() => c)).catch((e) => setComp(e instanceof Error ? e : new Error(String(e))));
  }, []);
  return comp;
}

function EditorRoute({ siteId }: { siteId: string }) {
  const Editor = useLazy(() => import('./screens/editor/Editor.tsx').then((m) => m.Editor));
  if (Editor instanceof Error) {
    return (
      <div class="page">
        <TopBar />
        <main class="main narrow" id="main">
          <Notice tone="error" title="The editor did not load">
            <p>Check your connection, then <a href={location.href}>reload the page</a>.</p>
          </Notice>
        </main>
      </div>
    );
  }
  if (!Editor) return <LoadingPage label="Opening the editor" />;
  return <Editor siteId={siteId} />;
}

function NotFound() {
  const h1 = useScreen('Not found');
  return (
    <div class="page">
      <TopBar />
      <main class="main narrow" id="main">
        <h1 ref={h1} tabIndex={-1}>Nothing here</h1>
        <p class="lead">This page does not exist. It may have moved.</p>
        <p><Link class="btn btn-primary" href="/app">Go to your sites</Link></p>
      </main>
    </div>
  );
}

function App() {
  const { path } = useLocation();
  const session = sessionStore.use();
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([loadConfig(), refreshMe()]).catch(() => setBootError('We could not reach Wallspace. Check your internet connection and reload the page.'));
  }, []);

  if (bootError) {
    return (
      <div class="page">
        <TopBar />
        <main class="main narrow" id="main">
          <Notice tone="error" title="Could not load"><p>{bootError}</p></Notice>
          <p><button type="button" class="btn btn-primary" onClick={() => location.reload()}>Reload</button></p>
        </main>
      </div>
    );
  }
  if (session.user === undefined) return <LoadingPage />;

  const clean = path.replace(/\/+$/, '') || '/';
  const onboarding = clean === '/start' || clean.startsWith('/start/');

  if (!session.user) return <SignIn onboarding={onboarding} />;

  if (clean === '/start') return <StartRouter />;
  if (clean === '/start/about') return <About />;
  if (clean === '/start/resume') return <Resume />;
  if (clean === '/start/work') return <Work />;
  if (clean === '/app') return <Home />;
  const m = clean.match(/^\/app\/sites\/([A-Za-z0-9_-]+)$/);
  if (m) return <EditorRoute key={m[1]} siteId={m[1]} />;
  if (onboarding) {
    navigate('/start', { replace: true });
    return <LoadingPage />;
  }
  return <NotFound />;
}

const root = document.getElementById('app')!;
root.textContent = '';
render(<App />, root);
