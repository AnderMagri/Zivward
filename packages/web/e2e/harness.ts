/* Shared set-up for the browser tests: the production build (vite build, then vite preview) in front of an in-process
   API on an in-memory database (PGlite) seeded with the local test firm, and headless Chromium.
   Needs Chromium: `npx playwright install chromium`, or CHROMIUM_PATH set to an installed Chrome.
   Headless Chromium only: not a real phone, screen reader or network. */
import assert from 'node:assert/strict';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { createApi } from '@zivward/api';
import { bootstrapRoles, migrate } from '@zivward/db';
import { fromPGlite } from '@zivward/db/pglite';
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright';
import { build, preview, type Plugin, type PreviewServer } from 'vite';
import { demoAuthenticate, seedDemo, type DemoSeed } from '../../api/demo-seed.ts';

process.env.LEDGERFAST_DEV_AUTH = '1';
const ROOT = fileURLToPath(new URL('..', import.meta.url));

export interface Stack {
  readonly base: string;
  readonly apiBase: string;
  readonly seed: DemoSeed;
  /** The local user's token, as the dev runner would hand it to the app. */
  readonly token: string;
  /** Whether the preview answers /dev/identities like the dev server does. Off: the plain production build. */
  serveIdentity: boolean;
  stop(): Promise<void>;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createNetServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

let browser: Browser | undefined;

export async function startStack(): Promise<Stack> {
  const db = new PGlite();
  const sql = fromPGlite(db);
  await bootstrapRoles(sql);
  await migrate(sql, { role: 'ledgerfast_owner' });
  const seed = await seedDemo(sql);
  const token = Object.keys(seed.tokens)[0]!;
  const api = createApi({ sql, authenticate: demoAuthenticate(seed), dbRole: 'ledgerfast_app' });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  const apiBase = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;

  const stack = { serveIdentity: true } as Stack;
  // Stands in for the dev server's /dev/identities, which the production build never serves.
  const localIdentity: Plugin = {
    name: 'e2e-local-identity',
    configurePreviewServer(server) {
      server.middlewares.use('/dev/identities', (_request, response, next) => {
        if (!stack.serveIdentity) return next();
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ identities: [{ token, role: 'admin', agentName: null }] }));
      });
    },
  };
  await build({ root: ROOT, logLevel: 'warn' });
  const web: PreviewServer = await preview({
    root: ROOT,
    logLevel: 'warn',
    plugins: [localIdentity],
    preview: { port: await freePort(), strictPort: true, proxy: { '/v1': apiBase } },
  });
  const executablePath = process.env.CHROMIUM_PATH;
  browser ??= await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });

  return Object.assign(stack, {
    base: web.resolvedUrls!.local[0]!.replace(/\/$/, ''),
    apiBase,
    seed,
    token,
    async stop() {
      await browser?.close();
      browser = undefined;
      await web.close();
      await new Promise((resolve) => api.close(resolve));
      await db.close();
    },
  });
}

export interface DemoSite {
  readonly base: string;
  stop(): Promise<void>;
}

/** The in-browser demo build (vite build --mode demo, served by vite preview): no API process, no database outside the page. */
export async function startDemoSite(): Promise<DemoSite> {
  await build({ root: ROOT, mode: 'demo', logLevel: 'error' });
  const web = await preview({ root: ROOT, mode: 'demo', logLevel: 'warn', preview: { port: await freePort(), strictPort: true } });
  const executablePath = process.env.CHROMIUM_PATH;
  browser ??= await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
  return {
    base: web.resolvedUrls!.local[0]!.replace(/\/$/, ''),
    async stop() {
      await browser?.close();
      browser = undefined;
      await web.close();
    },
  };
}

const problems = new WeakMap<Page, string[]>();

/** A fresh tab with its own sessionStorage. Close it with `close`, which fails the test on any script error. */
export async function open(options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser!.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...options });
  return watch(await context.newPage());
}

/** Records the page's script errors for `close`. For a second tab in the same browser profile: watch(await context.newPage()). */
export function watch(page: Page): Page {
  page.setDefaultTimeout(10_000);
  const seen: string[] = [];
  problems.set(page, seen);
  page.on('pageerror', (error) => seen.push(error.message));
  // Refused requests (401, 404, 409) are logged by the browser as resource errors; those are expected here.
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().startsWith('Failed to load resource')) seen.push(message.text());
  });
  return page;
}

export async function close(...pages: Page[]) {
  for (const page of pages) {
    await page.context().close();
    assert.deepEqual(problems.get(page), [], `no script errors on ${page.url()}`);
  }
}

/** Opens `url` the way a tester does: no sign-in, the app starts as the local user. Waits for the page heading. */
export async function local(url: string, options?: BrowserContextOptions): Promise<Page> {
  const page = await open(options);
  await page.goto(url);
  await page.getByRole('heading', { level: 1 }).and(page.locator(':not(#start-title)')).waitFor();
  return page;
}

/** Waits until the element with this id has focus (focus moves after React renders, sometimes a frame later). */
export const focusOn = (page: Page, id: string) => page.waitForFunction((want) => document.activeElement?.id === want, id);
export const text = async (page: Page, selector: string) => ((await page.locator(selector).first().textContent()) ?? '').trim();
export const tax = (page: Page) => text(page, '.metric.focal strong');
export const announced = (page: Page, message: string) => page.locator('[role="status"][aria-live]', { hasText: message }).waitFor({ state: 'attached' });

export async function typeAmount(page: Page, value: string) {
  await page.locator('#edit-amount').fill(value);
  await page.getByRole('button', { name: 'Apply change' }).click();
}

/** WCAG 2.x contrast of every visible text element against its effective background. Runs in the page. */
export function contrastFailures(): string[] {
  const rgba = (s: string) => (s.match(/[\d.]+/g) ?? []).map(Number);
  const lum = ([r, g, b]: number[]) => {
    const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
    return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
  };
  const background = (start: Element | null) => {
    for (let e = start; e; e = e.parentElement) {
      const c = rgba(getComputedStyle(e).backgroundColor);
      if (c.length === 3 || (c.length === 4 && c[3]! > 0)) return c.slice(0, 3);
    }
    return rgba(getComputedStyle(document.documentElement).backgroundColor).slice(0, 3);
  };
  const ratio = (a: number[], b: number[]) => {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
    return (x + 0.05) / (y + 0.05);
  };
  const out: string[] = [];
  for (const e of document.querySelectorAll('body *')) {
    if (!e.getClientRects().length || ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())) continue;
    if (e.closest('.sr') || e.classList.contains('skip')) continue;
    const cs = getComputedStyle(e);
    if (cs.visibility === 'hidden') continue;
    const size = parseFloat(cs.fontSize);
    const bold = parseInt(cs.fontWeight, 10) >= 700;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    const r = ratio(rgba(cs.color).slice(0, 3), background(e));
    if (r < need) out.push(`${e.className || e.tagName} ${r.toFixed(2)}:1 "${e.textContent!.trim().slice(0, 30)}"`);
  }
  return out;
}

/** Checks contrast in light and dark, leaving the page in the theme it started in. */
export async function assertContrast(page: Page, what: string) {
  for (let i = 0; i < 2; i += 1) {
    const theme = await page.locator('html').getAttribute('data-theme');
    assert.deepEqual(await page.evaluate(contrastFailures), [], `${what} in ${theme}`);
    await page.getByRole('button', { name: 'Dark mode' }).click();
  }
}

/** Phone checks. Runs in the page. */
export function phoneAudit() {
  const visible = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.sr') && !e.classList.contains('skip');
  const texts = [...document.querySelectorAll('body *')].filter((e) => visible(e) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()));
  const tax = document.querySelector('.metric.focal strong');
  return {
    horizontalScroll: document.documentElement.scrollWidth > innerWidth,
    taxInFirstScreen: tax === null ? null : tax.getBoundingClientRect().bottom <= innerHeight,
    smallTargets: [...document.querySelectorAll('a, button, input, select')].filter((e) => visible(e) && e.getBoundingClientRect().height < 44).map((e) => e.textContent!.trim().slice(0, 24) || e.id),
    smallText: [...new Set(texts.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => `${e.className || e.tagName}:${getComputedStyle(e).fontSize}`))],
  };
}

export const PHONES = [{ width: 375, height: 812 }, { width: 320, height: 640 }] as const;
