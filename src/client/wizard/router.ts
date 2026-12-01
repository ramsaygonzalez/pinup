// A tiny History API router: the Worker serves the same page for /start and /app/*.
import { useEffect, useState } from 'preact/hooks';

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
let navigated = false;

addEventListener('popstate', () => {
  navigated = true;
  notify();
});

/** Goes to another wizard address without reloading the page. */
export function navigate(to: string, opts: { replace?: boolean; keepScroll?: boolean } = {}) {
  const current = location.pathname + location.search;
  if (to === current) return;
  const pathChanged = new URL(to, location.href).pathname !== location.pathname;
  history[opts.replace ? 'replaceState' : 'pushState'](null, '', to);
  navigated = true;
  if (pathChanged && !opts.keepScroll) scrollTo(0, 0);
  notify();
}

/** Changes one query value (e.g. ?tab=design) without adding a history entry. */
export function setQuery(key: string, value: string | null, opts: { push?: boolean } = {}) {
  const url = new URL(location.href);
  if (value == null) url.searchParams.delete(key);
  else url.searchParams.set(key, value);
  navigate(url.pathname + url.search, { replace: !opts.push, keepScroll: true });
}

/** True once the person has moved between screens (so focus can follow them). */
export const hasNavigated = () => navigated;

export function useLocation() {
  const [, force] = useState(0);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    listeners.add(l);
    return () => { listeners.delete(l); };
  }, []);
  return { path: location.pathname, query: new URLSearchParams(location.search) };
}

/** Click handler for in-app links: lets modified clicks open a new tab as usual. */
export function linkClick(e: MouseEvent, href: string) {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(href);
}
