/**
 * HTTP transport. All requests to Screeps servers go through the Rust proxy:
 *  - in the Tauri app:
 *      * API requests (`httpRequest`) go via the `proxy_request` IPC command
 *        (avoids iOS WKWebView `WKURLSchemeHandler` POST body issues and Android
 *        custom-scheme fetch quirks while sharing the same reqwest pool & cache).
 *      * Images / WebGL textures (`proxify`) go via the `sproxy` custom URI scheme
 *        (`http://sproxy.localhost/...` on Windows & Android, `sproxy://localhost/...`
 *        on macOS, Linux & iOS).
 *  - in a regular browser (dev): the Vite dev-server middleware `/__proxy/`.
 */

import { invoke } from '@tauri-apps/api/core';

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
const isWindows = /Windows/i.test(ua);
const isAndroid = /Android/i.test(ua);

const URL_RE = /^(https?|wss?):\/\/([^/?#]+)(.*)$/i;

/** Converts an absolute http(s) URL into a URL served by the local proxy. */
export function proxify(url: string): string {
  const m = URL_RE.exec(url);
  if (!m) return url;
  const [, scheme, host, rest] = m;
  const tail = `${scheme.toLowerCase()}/${host}${rest.startsWith('/') ? rest : '/' + rest}`;
  if (isTauri) {
    return isWindows || isAndroid ? `http://sproxy.localhost/${tail}` : `sproxy://localhost/${tail}`;
  }
  return `/__proxy/${tail}`;
}

export interface HttpResponse<T = any> {
  status: number;
  headers: Headers;
  data: T;
}

interface ProxyResponseOutput {
  status: number;
  headers: Record<string, string>;
  bodyText?: string | null;
  bodyBase64?: string | null;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToArrayBuffer(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

function parseResponseText(text: string, ctype: string): any {
  if (ctype.includes('json') || /^[\[{]/.test(text.trim())) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

export async function httpRequest<T = any>(
  method: string,
  url: string,
  opts: { headers?: Record<string, string>; body?: any; signal?: AbortSignal; raw?: boolean } = {},
): Promise<HttpResponse<T>> {
  const headers: Record<string, string> = { ...(opts.headers || {}) };

  if (isTauri) {
    if (opts.signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    let bodyText: string | undefined;
    let bodyBase64: string | undefined;
    if (opts.body !== undefined) {
      if (typeof opts.body === 'string') {
        bodyText = opts.body;
      } else if (opts.body instanceof ArrayBuffer) {
        bodyBase64 = bytesToBase64(new Uint8Array(opts.body));
      } else if (opts.body instanceof Uint8Array) {
        bodyBase64 = bytesToBase64(opts.body);
      } else if (opts.body instanceof Blob) {
        bodyBase64 = bytesToBase64(new Uint8Array(await opts.body.arrayBuffer()));
      } else {
        bodyText = JSON.stringify(opts.body);
        headers['Content-Type'] = 'application/json; charset=utf-8';
      }
    }

    const reqPromise = invoke<ProxyResponseOutput>('proxy_request', {
      input: {
        method,
        url,
        headers,
        bodyText: bodyText ?? null,
        bodyBase64: bodyBase64 ?? null,
        raw: Boolean(opts.raw),
      },
    });

    const out = opts.signal
      ? await new Promise<ProxyResponseOutput>((resolve, reject) => {
          const onAbort = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
          if (opts.signal!.aborted) return onAbort();
          opts.signal!.addEventListener('abort', onAbort, { once: true });
          reqPromise.then(
            (v) => {
              opts.signal!.removeEventListener('abort', onAbort);
              resolve(v);
            },
            (err) => {
              opts.signal!.removeEventListener('abort', onAbort);
              reject(err);
            },
          );
        })
      : await reqPromise;

    const respHeaders = new Headers();
    for (const [k, v] of Object.entries(out.headers || {})) {
      try {
        respHeaders.set(k, v);
      } catch {
        /* ignore invalid header */
      }
    }
    const data: any = opts.raw
      ? base64ToArrayBuffer(out.bodyBase64 || '')
      : parseResponseText(out.bodyText || '', respHeaders.get('content-type') || '');
    return { status: out.status, headers: respHeaders, data };
  }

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
  const data: any = opts.raw
    ? await res.arrayBuffer()
    : parseResponseText(await res.text(), res.headers.get('content-type') || '');
  return { status: res.status, headers: res.headers, data };
}

/** Loads an image through the proxy and returns a CORS-clean proxied URL. */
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
