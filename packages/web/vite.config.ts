/* Vite config for the LedgeFast review interface.
   Development: /v1 is proxied to the local API (npm run dev at the repository root starts both).
   /dev/identities hands the app the local user's development token, written by the API's dev runner; it exists only
   in `vite` (dev server), never in a production build. Single sign-on comes after the accuracy test.
   Demo (--mode demo): the API and the database run in the page itself (src/demo/), so there is no proxy and no
   /dev/identities; the build goes to dist-demo/, a static site, with the files of test-files/ at its root to download. */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const API = `http://127.0.0.1:${process.env.LEDGERFAST_API_PORT ?? 8787}`;
const PORT = Number(process.env.PORT ?? 5173);
const TOKENS_FILE = new URL('../../.data/dev-tokens.json', import.meta.url);

interface SavedTokens { readonly tokens: Record<string, { readonly role: string; readonly agentName?: string }> }

function devIdentities(): Plugin {
  return {
    name: 'ledgerfast-dev-identities',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/dev/identities', (_request, response) => {
        response.setHeader('content-type', 'application/json; charset=utf-8');
        response.setHeader('cache-control', 'no-store');
        readFile(TOKENS_FILE, 'utf8').then(
          (text) => {
            const saved = JSON.parse(text) as SavedTokens;
            const identities = Object.entries(saved.tokens).map(([token, { role, agentName }]) => ({ token, role, agentName: agentName ?? null }));
            response.end(JSON.stringify({ identities }));
          },
          () => {
            response.statusCode = 503;
            response.end(JSON.stringify({ identities: [] }));
          },
        );
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const demo = mode === 'demo';
  const proxy = demo ? {} : { proxy: { '/v1': API } };
  return {
    plugins: demo ? [react()] : [react(), devIdentities()],
    publicDir: demo ? fileURLToPath(new URL('../../test-files', import.meta.url)) : false,
    // PGlite (demo only) loads its WebAssembly and data files by URL; pre-bundling it would break those URLs.
    optimizeDeps: { exclude: ['@electric-sql/pglite'] },
    server: { host: '127.0.0.1', port: PORT, strictPort: true, ...proxy },
    preview: { host: '127.0.0.1', port: 4173, strictPort: true, ...proxy },
    build: {
      target: 'es2022',
      sourcemap: true,
      outDir: demo ? 'dist-demo' : 'dist',
      // The demo site has a second page, the guide (guide/index.html, at /guide). The normal build has only the app.
      ...(demo
        ? { rolldownOptions: { input: { index: fileURLToPath(new URL('./index.html', import.meta.url)), guide: fileURLToPath(new URL('./guide/index.html', import.meta.url)) } } }
        : {}),
    },
  };
});
