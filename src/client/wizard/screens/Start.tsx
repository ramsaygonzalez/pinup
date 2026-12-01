// /start once signed in: sends the student to the right place.
import { useEffect, useState } from 'preact/hooks';
import { api, errorText } from '../api.ts';
import { Notice, LoadingPage, TopBar } from '../components/ui.tsx';
import { navigate } from '../router.ts';
import { hasDraft, isDrafting } from '../site.ts';
import { sessionStore } from '../state.ts';

export function StartRouter() {
  const { sites } = sessionStore.use();
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const first = sites[0];
    if (!first) {
      navigate('/start/about', { replace: true });
      return;
    }
    if (first.status !== 'draft') {
      navigate(`/app/sites/${first.id}`, { replace: true });
      return;
    }
    api.site(first.id).then(({ site }) => {
      if (hasDraft(site) || isDrafting(site.job)) navigate(`/app/sites/${site.id}`, { replace: true });
      else navigate(site.assets.some((a) => a.kind === 'image') ? '/start/work' : '/start/about', { replace: true });
    }).catch((e) => setError(errorText(e)));
  }, []);
  if (error) {
    return (
      <div class="page">
        <TopBar />
        <main class="main narrow" id="main"><Notice tone="error"><p>{error}</p></Notice></main>
      </div>
    );
  }
  return <LoadingPage />;
}
