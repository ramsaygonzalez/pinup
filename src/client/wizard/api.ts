// The wizard's side of the JSON API (contract: src/shared/api.ts).
// Every change sends X-Wallspace: 1; errors become ApiFail with a message a student can read.
import type {
  AuthStartResponse, AuthVerifyResponse, ConfigResponse, DomainResponse, DraftRequest, JobResponse, MeResponse,
  PublishRequest, PublishResponse, RedesignRequest, SaveContentResponse, SchoolResponse, SchoolStartRequest, SchoolStartResponse,
  SharingRequest, SharingResponse, ShuffleResponse, SiteResponse, SlugResponse, UploadResponse,
} from '../../shared/api.ts';
import type { SiteContent } from '../../content/schema.ts';

export class ApiFail extends Error {
  status: number;
  errors?: Record<string, string>;
  constructor(message: string, status: number, errors?: Record<string, string>) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

export const OFFLINE = 'We could not reach Wallspace. Check your internet connection and try again.';

function statusMessage(status: number): string {
  if (status === 401) return 'Please sign in again to keep going.';
  if (status === 403) return 'That is not allowed from this account.';
  if (status === 404) return 'We could not find that. It may have been deleted.';
  if (status === 413) return 'That file is too large.';
  if (status === 429) return 'That was a lot of requests in a short time. Please wait a minute and try again.';
  if (status >= 500) return 'Something went wrong on our side. Please try again in a moment.';
  return 'Something went wrong. Please try again.';
}

let onUnauthorized: (() => void) | null = null;
/** Called when the session has ended (any 401), so the app can go back to sign-in. */
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };

export async function request<T>(method: string, path: string, body?: unknown, opts: { keepalive?: boolean; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (method !== 'GET') headers['X-Wallspace'] = '1';
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
      keepalive: opts.keepalive,
      signal: opts.signal,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiFail(OFFLINE, 0);
  }
  let data: unknown = null;
  try { data = await res.json(); } catch { /* not JSON */ }
  const d = data as { ok?: boolean; error?: string; errors?: Record<string, string> } | null;
  if (!res.ok || !d || d.ok === false) {
    if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized?.();
    throw new ApiFail(d?.error || statusMessage(res.status), res.status, d?.errors);
  }
  return data as T;
}

/** The message to show for anything a request threw. */
export const errorText = (e: unknown) => (e instanceof ApiFail ? e.message : e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.');

/**
 * Sends one upload (multipart) with progress. fetch() cannot report upload
 * progress, so this uses XMLHttpRequest with the same headers and errors.
 */
export function upload(siteId: string, form: FormData, opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {}): Promise<UploadResponse> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/sites/${encodeURIComponent(siteId)}/assets`);
    xhr.setRequestHeader('X-Wallspace', '1');
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) opts.onProgress?.(e.loaded / e.total); };
    xhr.onerror = () => reject(new ApiFail(OFFLINE, 0));
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'));
    xhr.onload = () => {
      let d: { ok?: boolean; error?: string; errors?: Record<string, string> } | null = null;
      try { d = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status < 200 || xhr.status >= 300 || !d || d.ok === false) {
        if (xhr.status === 401) onUnauthorized?.();
        reject(new ApiFail(d?.error || statusMessage(xhr.status), xhr.status, d?.errors));
        return;
      }
      resolve(d as UploadResponse);
    };
    opts.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(form);
  });
}

const site = (id: string) => `/api/sites/${encodeURIComponent(id)}`;

export const api = {
  config: () => request<ConfigResponse>('GET', '/api/config'),
  me: () => request<MeResponse>('GET', '/api/me'),
  authStart: (email: string) => request<AuthStartResponse>('POST', '/api/auth/start', { email }),
  authVerify: (email: string, code: string, name?: string) => request<AuthVerifyResponse>('POST', '/api/auth/verify', { email, code, name }),
  logout: () => request<{ ok: true }>('POST', '/api/auth/logout', {}),
  deleteAccount: (confirm: string) => request<{ ok: true }>('DELETE', '/api/me', { confirm }),

  schoolStart: (body: SchoolStartRequest) => request<SchoolStartResponse>('POST', '/api/school/start', body),
  schoolVerify: (code: string) => request<SchoolResponse>('POST', '/api/school/verify', { code }),
  schoolRemove: () => request<SchoolResponse>('DELETE', '/api/school'),
  setDigest: (on: boolean) => request<SchoolResponse>('PUT', '/api/me/digest', { on }),

  createSite: (name: string) => request<SiteResponse>('POST', '/api/sites', { name }),
  site: (id: string) => request<SiteResponse>('GET', site(id)),
  saveContent: (id: string, content: SiteContent, keepalive = false) =>
    request<SaveContentResponse>('PUT', `${site(id)}/content`, { content }, { keepalive }),
  deleteAsset: (id: string, assetId: string) => request<{ ok: true; content: SiteContent }>('DELETE', `${site(id)}/assets/${encodeURIComponent(assetId)}`),
  draft: (id: string, about: DraftRequest['about']) => request<JobResponse>('POST', `${site(id)}/draft`, { about }),
  job: (id: string) => request<JobResponse>('GET', `${site(id)}/job`),
  redesign: (id: string, body: RedesignRequest) => request<JobResponse>('POST', `${site(id)}/redesign`, body),
  shuffle: (id: string) => request<ShuffleResponse>('POST', `${site(id)}/shuffle`, {}),

  setSharing: (id: string, body: SharingRequest) => request<SharingResponse>('PUT', `${site(id)}/sharing`, body),

  slug: (slug: string, siteId: string, signal?: AbortSignal) =>
    request<SlugResponse>('GET', `/api/slug?slug=${encodeURIComponent(slug)}&site=${encodeURIComponent(siteId)}`, undefined, { signal }),
  publish: (id: string, body: PublishRequest) => request<PublishResponse>('POST', `${site(id)}/publish`, body),
  updateLive: (id: string) => request<{ ok: true; liveUrl: string }>('POST', `${site(id)}/update-live`, {}),
  unpublish: (id: string) => request<{ ok: true }>('POST', `${site(id)}/unpublish`, {}),
  domain: (id: string) => request<DomainResponse>('GET', `${site(id)}/domain`),
  setDomain: (id: string, domain: string, mode: 'connect' | 'register') => request<DomainResponse>('POST', `${site(id)}/domain`, { domain, mode }),
  removeDomain: (id: string) => request<DomainResponse | { ok: true }>('DELETE', `${site(id)}/domain`),
  billing: (id: string) => request<{ ok: true; url: string }>('POST', `${site(id)}/billing`, {}),
  deleteSite: (id: string) => request<{ ok: true }>('DELETE', site(id)),
};
