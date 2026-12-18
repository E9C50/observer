import { defineConfig, type Plugin } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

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
  plugins: [svelte(), devProxy()],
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
