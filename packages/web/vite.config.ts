/* Vite config for the LedgeFast review interface.
   Development: /v1 is proxied to the local API (npm run dev at the repository root starts both).
   /dev/identities hands the app the local user's development token, written by the API's dev runner; it exists only
   in `vite` (dev server), never in a production build. Single sign-on comes after the accuracy test. */
import { readFile } from 'node:fs/promises';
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

export default defineConfig({
  plugins: [react(), devIdentities()],
  server: { host: '127.0.0.1', port: PORT, strictPort: true, proxy: { '/v1': API } },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy: { '/v1': API } },
  build: { target: 'es2022', sourcemap: true },
});
