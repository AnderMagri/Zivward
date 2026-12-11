/* Browser tests of the review interface, run against what ships: the production build (vite build, then vite preview)
   in front of an in-process API on an in-memory database (PGlite) seeded with the demo firm.
   Needs Chromium: `npx playwright install chromium`, or CHROMIUM_PATH set to an installed Chrome.
   Run from the repository root: npm run test:e2e
   The tests share one database and run in order; each says which revision it expects. Headless Chromium only:
   not a real phone, screen reader or network. */
import assert from 'node:assert/strict';
import { createServer as createNetServer, type AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { createApi } from '@zivward/api';
import { bootstrapRoles, migrate } from '@zivward/db';
import { fromPGlite } from '@zivward/db/pglite';
import { chromium, type Browser, type BrowserContextOptions, type Page } from 'playwright';
import { build, preview, type PreviewServer } from 'vite';
import { demoAuthenticate, seedDemo, type DemoRole, type DemoSeed } from '../../api/demo-seed.ts';

process.env.LEDGERFAST_DEV_AUTH = '1';
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const ATLAS = 'Atlas Auto Parts (fictional)';

let db: PGlite;
let api: ReturnType<typeof createApi>;
let apiBase = '';
let web: PreviewServer;
let base = '';
let browser: Browser;
let seed: DemoSeed;

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createNetServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo;
      probe.close(() => resolve(port));
    });
  });

before(async () => {
  db = new PGlite();
  const sql = fromPGlite(db);
  await bootstrapRoles(sql);
  await migrate(sql, { role: 'ledgerfast_owner' });
  seed = await seedDemo(sql);
  api = createApi({ sql, authenticate: demoAuthenticate(seed), dbRole: 'ledgerfast_app' });
  await new Promise<void>((resolve) => api.listen(0, '127.0.0.1', resolve));
  apiBase = `http://127.0.0.1:${(api.address() as AddressInfo).port}`;

  await build({ root: ROOT, logLevel: 'warn' });
  web = await preview({ root: ROOT, logLevel: 'warn', preview: { port: await freePort(), strictPort: true, proxy: { '/v1': apiBase } } });
  base = web.resolvedUrls!.local[0]!.replace(/\/$/, '');
  const executablePath = process.env.CHROMIUM_PATH;
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
});

after(async () => {
  await browser?.close();
  await web?.close();
  await new Promise((resolve) => api?.close(resolve));
  await db?.close();
});

const tokenFor = (role: DemoRole) => Object.entries(seed.tokens).find(([, identity]) => identity.role === role)![0];
const snapshotUrl = () => `${base}/snapshots/${seed.snapshotId}`;

const problems = new WeakMap<Page, string[]>();

/** A fresh tab with its own sessionStorage. Close it with `close`, which fails the test on any script error. */
async function open(options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...options });
  const page = await context.newPage();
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

async function close(...pages: Page[]) {
  for (const page of pages) {
    await page.context().close();
    assert.deepEqual(problems.get(page), [], `no script errors on ${page.url()}`);
  }
}

/** Signs in the way the sign-in screen does (the token goes into sessionStorage), then opens `url`. */
async function signedIn(role: DemoRole, url = `${base}/`, options?: BrowserContextOptions): Promise<Page> {
  const page = await open(options);
  await page.goto(`${base}/`);
  await page.evaluate((token) => sessionStorage.setItem('ledgerfast.devToken', token), tokenFor(role));
  await page.goto(url);
  await page.getByRole('heading', { level: 1 }).waitFor();
  return page;
}

/** Waits until the element with this id has focus (focus moves after React renders, sometimes a frame later). */
const focusOn = (page: Page, id: string) => page.waitForFunction((want) => document.activeElement?.id === want, id);
const text = async (page: Page, selector: string) => ((await page.locator(selector).first().textContent()) ?? '').trim();
const tax = (page: Page) => text(page, '.metric.focal strong');
const announced = (page: Page, message: string) => page.locator('[role="status"][aria-live]', { hasText: message }).waitFor({ state: 'attached' });

async function typeAmount(page: Page, value: string) {
  await page.locator('#edit-amount').fill(value);
  await page.getByRole('button', { name: 'Apply change' }).click();
}

/** An edit made by someone else, straight through the API. */
async function adminEdit(expectedRevision: number, adjustmentId: string, cents: string) {
  const response = await fetch(`${apiBase}/v1/snapshots/${seed.snapshotId}/edits`, {
    method: 'POST',
    headers: { authorization: `Bearer ${tokenFor('admin')}`, 'content-type': 'application/json', 'if-match': `"${expectedRevision}"`, 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({ adjustmentId, cents }),
  });
  assert.equal(response.status, 201);
}

test('the production build offers no demo logins', async () => {
  const page = await open();
  await page.goto(`${base}/`);
  await page.getByText('No demo logins found').waitFor();
  const body = await (await fetch(`${base}/dev/identities`)).text();
  assert.doesNotMatch(body, /identities|dev-/, 'the token list exists only on the dev server');
  await close(page);
});

test('a preparer opens Atlas and edits tax depreciation: figures, recheck, audit log and focus follow (revision 0 → 1)', async () => {
  const page = await signedIn('preparer');
  assert.equal(await page.title(), 'Snapshots · LedgeFast');
  await page.getByRole('link', { name: ATLAS }).click();
  await page.getByRole('heading', { level: 1, name: ATLAS }).waitFor();
  await page.waitForFunction(() => document.activeElement?.tagName === 'H1'); // focus moves to the new page heading
  assert.equal(await tax(page), '$2,362,500');
  assert.match(await text(page, '.trail .check'), /Independent recheck matched/);

  await page.locator('#edit-tax-dep').click();
  const field = page.locator('#edit-amount');
  assert.equal(await field.inputValue(), '−$1,700,000');
  await focusOn(page, 'edit-amount');
  await field.fill('-1,900,000');
  await field.press('Enter');
  await announced(page, 'Saved as revision 1. Illustrative federal tax $2,320,500.');

  assert.equal(await tax(page), '$2,320,500');
  assert.match(await text(page, '.hero p'), /Revision 1/);
  assert.match(await text(page, '.trail .check'), /Independent recheck matched\s*Revision 1/);
  const latest = page.locator('.events li').first();
  await latest.waitFor();
  assert.match((await latest.textContent()) ?? '', /Revision 1: Assumed tax depreciation deducted.*−\$1,700,000 → −\$1,900,000.*Demo preparer/);
  assert.equal(await page.locator('#edit-form').count(), 0);
  await focusOn(page, 'edit-tax-dep'); // focus returns to the Edit button
  await close(page);
});

test('amounts that cannot be read, or that change nothing, are refused next to the field (still revision 1)', async () => {
  const page = await signedIn('preparer', snapshotUrl());
  await page.locator('#edit-book-dep').click();
  const cases: [string, RegExp][] = [
    ['', /Enter an amount in U\.S\. dollars/],
    ['1.999', /at most two decimal places/],
    ['abc', /at most two decimal places/],
    ['$1,400,000', /That is already the amount/],
  ];
  for (const [value, message] of cases) {
    await typeAmount(page, value);
    assert.match(await text(page, '#edit-error'), message, `input ${JSON.stringify(value)}`);
    assert.equal(await page.locator('#edit-amount').getAttribute('aria-invalid'), 'true');
  }
  await page.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await page.locator('#edit-form').count(), 0);
  await focusOn(page, 'edit-book-dep');
  assert.match(await text(page, '.hero p'), /Revision 1/);
  await close(page);
});

test('a conflicting edit is refused, keeps the typed amount, and saves after loading the latest figures (1 → 2 → 3)', async () => {
  const page = await signedIn('preparer', snapshotUrl());
  await page.locator('#edit-book-dep').click();
  await page.locator('#edit-amount').fill('1,500,000');
  await adminEdit(1, 'non-deduct', '20000000');

  await page.getByRole('button', { name: 'Apply change' }).click();
  const conflict = page.locator('.conflict[role="alert"]');
  await conflict.waitFor();
  assert.match((await conflict.textContent()) ?? '', /It is now at revision 2; you were looking at revision 1\. Your change was not saved\./);
  assert.equal(await page.locator('#edit-amount').inputValue(), '1,500,000');
  assert.equal(await tax(page), '$2,320,500', 'nothing changes on screen until the latest figures are loaded');

  await page.getByRole('button', { name: 'Load the latest figures' }).click();
  await conflict.waitFor({ state: 'detached' });
  assert.match(await text(page, '.hero p'), /Revision 2/);
  assert.equal(await tax(page), '$2,331,000');
  assert.equal(await page.locator('#edit-amount').inputValue(), '1,500,000');

  await page.getByRole('button', { name: 'Apply change' }).click();
  await announced(page, 'Saved as revision 3. Illustrative federal tax $2,352,000.');
  await page.locator('.events li', { hasText: 'Revision 3: Book depreciation added back' }).waitFor();
  assert.equal(await page.locator('.events li').count(), 3);
  assert.match(await text(page, '.events li'), /Revision 3: Book depreciation added back.*Demo preparer/);
  await close(page);
});

test('a reviewer reads without Edit buttons and replays the audit log (revision 3)', async () => {
  const page = await signedIn('reviewer', snapshotUrl());
  assert.match(await text(page, '.who-am-i'), /Demo reviewer\s*Reviewer/);
  assert.equal(await page.locator('button[id^="edit-"]').count(), 0);
  await page.getByText('Your role can read this bridge but not change it.').waitFor();
  await page.getByRole('button', { name: 'Replay the audit log' }).click();
  await page.locator('.replay [role="status"]', { hasText: 'All 4 revisions reproduce exactly.' }).waitFor();
  await close(page);
});

test('the AI agent is named in the header and in the audit log (3 → 4)', async () => {
  const page = await signedIn('preparer (agent)', snapshotUrl());
  assert.match(await text(page, '.who-am-i'), /Agent · ledgerfast-mcp/);
  await page.locator('#edit-tax-dep').click();
  await typeAmount(page, '-2,000,000');
  await announced(page, 'Saved as revision 4.');
  await page.locator('.events li', { hasText: 'Revision 4' }).waitFor();
  assert.match(await text(page, '.events li'), /Revision 4: .*Demo preparer via agent ledgerfast-mcp/);
  await close(page);
});

test('an expired session returns to sign-in, and an unknown snapshot reads as not found', async () => {
  const page = await open();
  await page.goto(`${base}/`);
  await page.evaluate(() => sessionStorage.setItem('ledgerfast.devToken', 'dev-this-token-was-never-issued'));
  await page.goto(snapshotUrl());
  await page.locator('.notice', { hasText: 'Your session ended. Sign in again.' }).waitFor();
  assert.equal(await page.evaluate(() => sessionStorage.getItem('ledgerfast.devToken')), null);
  await close(page);

  const other = await signedIn('preparer', `${base}/snapshots/00000000-0000-4000-8000-000000000000`);
  await other.getByRole('heading', { level: 1, name: 'Not found' }).waitFor();
  assert.match(await text(other, '.panel-copy'), /does not exist, or it belongs to another firm/);
  await close(other);
});

/** WCAG 2.x contrast of every visible text element against its effective background. Runs in the page. */
function contrastFailures(): string[] {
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

test('text contrast meets WCAG AA in light and dark, on sign-in and review screens', async () => {
  const signIn = await open();
  await signIn.goto(`${base}/`);
  await signIn.getByText('No demo logins found').waitFor();
  const review = await signedIn('preparer', snapshotUrl());
  await review.locator('#edit-book-dep').click();
  await typeAmount(review, 'abc'); // includes the error message's colours
  for (const page of [signIn, review]) {
    for (const theme of ['light', 'dark']) {
      if ((await page.locator('html').getAttribute('data-theme')) !== theme) await page.getByRole('button', { name: 'Dark mode' }).click();
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      assert.deepEqual(await page.evaluate(contrastFailures), [], `${await page.title()} in ${theme}`);
    }
  }
  await close(signIn, review);
});

/** Phone checks. Runs in the page. */
function phoneAudit() {
  const visible = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden' && !e.closest('.sr') && !e.classList.contains('skip');
  const texts = [...document.querySelectorAll('body *')].filter((e) => visible(e) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()));
  const tax = document.querySelector('.metric.focal strong');
  return {
    horizontalScroll: document.documentElement.scrollWidth > innerWidth,
    taxInFirstScreen: tax === null ? null : tax.getBoundingClientRect().bottom <= innerHeight,
    smallTargets: [...document.querySelectorAll('a, button, input')].filter((e) => visible(e) && e.getBoundingClientRect().height < 44).map((e) => e.textContent!.trim().slice(0, 24) || e.id),
    smallText: [...new Set(texts.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12).map((e) => `${e.className || e.tagName}:${getComputedStyle(e).fontSize}`))],
  };
}

for (const viewport of [{ width: 375, height: 812 }, { width: 320, height: 640 }]) {
  test(`phone layout at ${viewport.width} px: no sideways scroll, tax in the first screen, 12 px text, 44 px targets`, async () => {
    const options = { viewport, isMobile: true, hasTouch: true };
    const signIn = await open(options);
    await signIn.goto(`${base}/`);
    await signIn.getByText('No demo logins found').waitFor();
    assert.deepEqual(await signIn.evaluate(phoneAudit), { horizontalScroll: false, taxInFirstScreen: null, smallTargets: [], smallText: [] }, 'sign-in');

    const list = await signedIn('preparer', `${base}/`, options);
    assert.deepEqual(await list.evaluate(phoneAudit), { horizontalScroll: false, taxInFirstScreen: null, smallTargets: [], smallText: [] }, 'snapshot list');

    const review = await signedIn('preparer', snapshotUrl(), options);
    assert.deepEqual(await review.evaluate(phoneAudit), { horizontalScroll: false, taxInFirstScreen: true, smallTargets: [], smallText: [] }, 'review');
    await review.locator('#edit-tax-dep').click();
    const { taxInFirstScreen: _scrolledToTheForm, ...editing } = await review.evaluate(phoneAudit);
    assert.deepEqual(editing, { horizontalScroll: false, smallTargets: [], smallText: [] }, 'review with the edit form open');
    await close(signIn, list, review);
  });
}
