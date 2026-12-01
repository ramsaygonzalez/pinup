// Helpers for working with one site.
import { useEffect, useState } from 'preact/hooks';
import type { JobInfo, SiteDetail } from '../../shared/api.ts';
import { api, errorText } from './api.ts';

/** Claude is drafting or redesigning (a live site keeps its status while this happens). */
export const isDrafting = (job: JobInfo | null | undefined) => !!job && (job.status === 'queued' || job.status === 'running');

/** The site has been drafted at least once (so the editor is the right place). */
export const hasDraft = (site: SiteDetail) => site.content.projects.length > 0 || site.status === 'ready' || site.status === 'published' || site.status === 'suspended';

export const imagesOf = (site: SiteDetail) => site.assets.filter((a) => a.kind === 'image');

/** Loads a site and keeps it in state. */
export function useSite(id: string | null | undefined) {
  const [site, setSite] = useState<SiteDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!id) return;
    let live = true;
    setError(null);
    api.site(id).then((r) => { if (live) setSite(r.site); }).catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [id, n]);
  return { site, setSite, error, reload: () => setN((x) => x + 1) };
}
