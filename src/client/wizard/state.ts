// App-wide state: the public config and who is signed in. Kept in tiny stores
// that screens subscribe to with hooks (no state library needed).
import { useEffect, useState } from 'preact/hooks';
import type { ConfigResponse, MeResponse, SiteSummary, UserInfo } from '../../shared/api.ts';
import { api } from './api.ts';
import { store } from './util.ts';

type Listener = () => void;

/** A value that components can read and subscribe to. */
export function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      listeners.forEach((l) => l());
    },
    use(): T {
      const [, force] = useState(0);
      useEffect(() => {
        const l = () => force((n) => n + 1);
        listeners.add(l);
        return () => { listeners.delete(l); };
      }, []);
      return value;
    },
  };
}

export const configStore = createStore<ConfigResponse | null>(null);

export interface Session {
  /** undefined while loading the first time. */
  user: UserInfo | null | undefined;
  sites: SiteSummary[];
}
export const sessionStore = createStore<Session>({ user: undefined, sites: [] });

let configPromise: Promise<ConfigResponse> | null = null;
export function loadConfig(): Promise<ConfigResponse> {
  configPromise ??= api.config().then((c) => {
    configStore.set(c);
    return c;
  }).catch((e) => {
    configPromise = null;
    throw e;
  });
  return configPromise;
}

export async function refreshMe(): Promise<MeResponse> {
  const me = await api.me();
  sessionStore.set({ user: me.user, sites: me.sites });
  return me;
}

export const signedOut = () => sessionStore.set({ user: null, sites: [] });

/* ---------- things remembered in this browser ---------- */

export interface AboutAnswers {
  name: string;
  school: string;
  major: string;
  gradYear: string;
  goal: string;
  notes: string;
}

export const emptyAbout = (name = ''): AboutAnswers => ({ name, school: '', major: '', gradYear: '', goal: '', notes: '' });

const aboutKey = (siteId: string) => `wallspace.about.${siteId}`;
export const loadAbout = (siteId: string | null | undefined): AboutAnswers | null => (siteId ? store.get<AboutAnswers | null>(aboutKey(siteId), null) : null);
export const saveAbout = (siteId: string, a: AboutAnswers) => store.set(aboutKey(siteId), a);

/** Where to go back to after signing in again. */
const RETURN_KEY = 'wallspace.returnTo';
export const rememberReturn = (path: string) => store.set(RETURN_KEY, path);
export function takeReturn(): string | null {
  const v = store.get<string | null>(RETURN_KEY, null);
  store.del(RETURN_KEY);
  return v && v.startsWith('/') && !v.startsWith('//') ? v : null;
}

/** The words a student gave for "New direction", so a failed redesign can be retried. */
const directionKey = (siteId: string) => `wallspace.direction.${siteId}`;
export const loadDirection = (siteId: string) => store.get<string>(directionKey(siteId), '');
export const saveDirection = (siteId: string, d: string) => store.set(directionKey(siteId), d);

/** What the student said about sharing while setting up: asked for again once they have seen their draft. */
export type ShareIntent = 'later' | 'school' | 'everyone';
const shareKey = (siteId: string) => `wallspace.shareIntent.${siteId}`;
export const loadShareIntent = (siteId: string) => store.get<ShareIntent>(shareKey(siteId), 'later');
export const saveShareIntent = (siteId: string, intent: ShareIntent) => (intent === 'later' ? store.del(shareKey(siteId)) : store.set(shareKey(siteId), intent));
