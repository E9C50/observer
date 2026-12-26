import { mount } from 'svelte';
import './styles/theme.css';

async function syncBrowserDevLocalConfig() {
  if (!import.meta.env.DEV || typeof window === 'undefined' || '__TAURI_INTERNALS__' in window) return;
  try {
    const force = new URLSearchParams(window.location.search).get('sync') === '1';
    const res = await fetch('/__dev_local_config', { cache: 'no-store' });
    if (!res.ok) return;
    const payload = (await res.json()) as { mtime?: number; entries?: Record<string, string> };
    const mtime = Number(payload?.mtime) || 0;
    const entries = payload?.entries || {};
    if (!mtime || Object.keys(entries).length === 0) return;

    const markerKey = 'screeps-client.devSyncedMtime';
    const prevMtime = Number(localStorage.getItem(markerKey) || 0);
    if (!force && prevMtime >= mtime && localStorage.getItem('screeps-client.servers.v1')) {
      return;
    }
    for (const [k, v] of Object.entries(entries)) {
      if (typeof v === 'string') localStorage.setItem(k, v);
    }
    localStorage.setItem(markerKey, String(mtime));
  } catch {
    /* ignore when desktop DB is unavailable */
  }
}

async function bootstrap() {
  await syncBrowserDevLocalConfig();
  const [{ default: App }, { session }, { ui }] = await Promise.all([
    import('./App.svelte'),
    import('./lib/state/session.svelte'),
    import('./lib/state/ui.svelte'),
  ]);

  const app = mount(App, { target: document.getElementById('app')! });

  if (import.meta.env.DEV) {
    (window as any).__app = { session, ui };
  }

  return app;
}

export default bootstrap();
