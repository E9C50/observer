/**
 * HTTP transport. All requests to Screeps servers go through a proxy:
 *  - in the Tauri app: the `sproxy` custom URI scheme implemented in Rust
 *    (no CORS restrictions, disk cache for tiles/terrain),
 *  - in a regular browser (dev): the Vite dev-server middleware `/__proxy/`.
 */

import { invoke } from '@tauri-apps/api/core';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const isWindows = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);

const URL_RE = /^(https?|wss?):\/\/([^/?#]+)(.*)$/i;

/** Converts an absolute http(s) URL into a URL served by the local proxy. */
export function proxify(url: string): string {
  const m = URL_RE.exec(url);
  if (!m) return url;
  const [, scheme, host, rest] = m;
  let tail = `${scheme.toLowerCase()}/${host}${rest.startsWith('/') ? rest : '/' + rest}`;
  if (isTauri) {
    return isWindows ? `http://sproxy.localhost/${tail}` : `sproxy://localhost/${tail}`;
  }
  return `/__proxy/${tail}`;
}

export interface HttpResponse<T = any> {
  status: number;
  headers: Headers;
  data: T;
}

export async function httpRequest<T = any>(
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: any; signal?: AbortSignal; raw?: boolean } = {},
): Promise<HttpResponse<T>> {
  const headers: Record<string, string> = { ...(opts.headers || {}) };
  let body: BodyInit | undefined;
  if (opts.body !== undefined) {
    if (typeof opts.body === 'string' || opts.body instanceof ArrayBuffer || opts.body instanceof Blob) {
      body = opts.body as BodyInit;
    } else {
      body = JSON.stringify(opts.body);
      headers['Content-Type'] = 'application/json; charset=utf-8';
    }
  }
  const res = await fetch(proxify(url), { method, headers, body, signal: opts.signal, cache: 'no-store' });
  let data: any;
  if (opts.raw) {
    data = await res.arrayBuffer();
  } else {
    const text = await res.text();
    const ctype = res.headers.get('content-type') || '';
    if (ctype.includes('json') || /^[\[{]/.test(text.trim())) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    } else {
      data = text;
    }
  }
  return { status: res.status, headers: res.headers, data };
}

/** Loads an image through the proxy and returns a CORS-clean blob/object URL. */
export function proxiedImageUrl(url: string): string {
  return proxify(url);
}

/** Opens an http(s) URL in the user's default external browser. */
export async function openExternalUrl(url: string): Promise<boolean> {
  if (!/^https?:\/\//i.test(url)) return false;
  if (isTauri) {
    try {
      await invoke('open_external_url', { url });
      return true;
    } catch (e) {
      console.warn('[http] open_external_url failed, falling back to window.open', e);
    }
  }
  const win = window.open(url, '_blank', 'noopener,noreferrer');
  return Boolean(win);
}
