import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

/**
 * Dev-only middleware that reads the local Tauri desktop client's WebKitGTK
 * localStorage SQLite DB (`io.github.screeps-client`) on `127.0.0.1` so browser
 * dev sessions (e.g. mobile preview at `http://127.0.0.1:1420/?mobile=1`)
 * inherit all saved server configs & settings automatically.
 */
function devLocalConfigSync(): Plugin {
  return {
    name: 'screeps-dev-local-config',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/__dev_local_config')) return next();
        try {
          const dir = path.join(os.homedir(), '.local/share/io.github.screeps-client/localstorage');
          const candidates = [
            path.join(dir, 'http_localhost_1420.localstorage'),
            path.join(dir, 'tauri_localhost_0.localstorage'),
          ].filter((p) => fs.existsSync(p));
          if (candidates.length === 0) {
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ mtime: 0, entries: {} }));
            return;
          }
          // Prefer the most recently updated local Tauri DB
          candidates.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
          const dbPath = candidates[0];
          const mtime = Math.floor(fs.statSync(dbPath).mtimeMs);
          const { DatabaseSync } = await import('node:sqlite');
          const db = new DatabaseSync(dbPath, { readOnly: true });
          const rows = db.prepare('SELECT key, value FROM ItemTable').all() as Array<{
            key: string;
            value: Uint8Array | string;
          }>;
          db.close();
          const entries: Record<string, string> = {};
          for (const row of rows) {
            if (!row.key || !row.key.startsWith('screeps-client.')) continue;
            entries[row.key] =
              typeof row.value === 'string'
                ? row.value
                : Buffer.from(row.value.buffer, row.value.byteOffset, row.value.byteLength).toString('utf16le');
          }
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify({ mtime, entries }));
        } catch (e) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: String(e) }));
        }
      });
    },
  };
}

/**
 * Dev-only HTTP proxy that mirrors the Tauri `sproxy` URI scheme so the client
 * can also be developed / tested in a regular browser:
 *   /__proxy/<scheme>/<host[:port]>/<path>?<query>  ->  <scheme>://<host>/<path>?<query>
 */
function devProxy(): Plugin {
  return {
    name: 'screeps-dev-proxy',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (!req.url || !req.url.startsWith('/__proxy/')) return next();
        try {
          const rest = req.url.slice('/__proxy/'.length);
          const [scheme, host, ...pathParts] = rest.split('/');
          const target = `${scheme}://${host}/${pathParts.join('/')}`;
          const headers: Record<string, string> = {};
          for (const h of ['x-token', 'x-username', 'x-server-password', 'content-type', 'accept', 'authorization']) {
            const v = req.headers[h];
            if (typeof v === 'string') headers[h] = v;
          }
          let body: Buffer | undefined;
          if (req.method !== 'GET' && req.method !== 'HEAD') {
            const chunks: Buffer[] = [];
            for await (const c of req) chunks.push(c as Buffer);
            body = Buffer.concat(chunks);
          }
          const r = await fetch(target, { method: req.method, headers, body });
          res.statusCode = r.status;
          for (const h of [
            'content-type',
            'x-token',
            'x-ratelimit-limit',
            'x-ratelimit-remaining',
            'x-ratelimit-reset',
            'retry-after',
          ]) {
            const v = r.headers.get(h);
            if (v) res.setHeader(h, v);
          }
          res.setHeader(
            'Access-Control-Expose-Headers',
            'X-Token, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After, X-Proxy-Cache',
          );
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          res.end(Buffer.from(await r.arrayBuffer()));
        } catch (e) {
          res.statusCode = 502;
          res.end(String(e));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [svelte(), devProxy(), devLocalConfigSync()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: '127.0.0.1',
    watch: { ignored: ['**/src-tauri/**'] },
  },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  build: {
    target: ['es2021', 'chrome100', 'safari15'],
    sourcemap: false,
    chunkSizeWarningLimit: 2500,
  },
});
