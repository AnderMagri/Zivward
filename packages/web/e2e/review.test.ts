/* Browser tests of the review workspace on the built-in Atlas sample. See harness.ts for the set-up.
   Run from the repository root: npm run test:e2e
   The tests share one database and run in order; each says which revision it expects. */
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { announced, assertContrast, close, focusOn, local, open, PHONES, phoneAudit, startStack, tax, text, typeAmount, type Stack } from './harness.ts';

const ATLAS = 'Atlas Auto Parts (fictional)';
let stack: Stack;
before(async () => {
  stack = await startStack();
});
after(async () => {
  await stack?.stop();
});
const snapshotUrl = () => `${stack.base}/snapshots/${stack.seed.snapshotId}`;

/** An edit made somewhere else (another tab), straight through the API. */
async function editElsewhere(expectedRevision: number, adjustmentId: string, cents: string) {
  const response = await fetch(`${stack.apiBase}/v1/snapshots/${stack.seed.snapshotId}/edits`, {
    method: 'POST',
    headers: { authorization: `Bearer ${stack.token}`, 'content-type': 'application/json', 'if-match': `"${expectedRevision}"`, 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({ adjustmentId, cents }),
  });
  assert.equal(response.status, 201);
}

test('without the local runner, the app says how to start it; the build itself serves no token', async () => {
  stack.serveIdentity = false;
  try {
    const page = await open();
    await page.goto(`${stack.base}/`);
    await page.getByText('LedgeFast is not running.').waitFor();
    await assertContrast(page, 'start screen');
    const body = await (await fetch(`${stack.base}/dev/identities`)).text();
    assert.doesNotMatch(body, /identities|dev-/, 'only the dev server hands out the local token');
    await close(page);
  } finally {
    stack.serveIdentity = true;
  }
});

test('opens without a sign-in; editing tax depreciation updates figures, recheck, audit log and focus (revision 0 → 1)', async () => {
  const page = await local(`${stack.base}/`);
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
  assert.match((await latest.textContent()) ?? '', /Revision 1: Tax depreciation deducted.*−\$1,700,000 → −\$1,900,000.*Local user/);
  assert.equal(await page.locator('#edit-form').count(), 0);
  await focusOn(page, 'edit-tax-dep'); // focus returns to the Edit button
  await close(page);
});

test('amounts that cannot be read, or that change nothing, are refused next to the field (still revision 1)', async () => {
  const page = await local(snapshotUrl());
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
  await assertContrast(page, 'review with an error message');
  await page.getByRole('button', { name: 'Cancel' }).click();
  assert.equal(await page.locator('#edit-form').count(), 0);
  await focusOn(page, 'edit-book-dep');
  assert.match(await text(page, '.hero p'), /Revision 1/);
  await close(page);
});

test('an edit made in another tab is not overwritten: the typed amount is kept and saves after loading the latest figures (1 → 2 → 3)', async () => {
  const page = await local(snapshotUrl());
  await page.locator('#edit-book-dep').click();
  await page.locator('#edit-amount').fill('1,500,000');
  await editElsewhere(1, 'non-deduct', '20000000');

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
  await close(page);
});

test('the audit replay rebuilds every revision from the books and the log (revision 3)', async () => {
  const page = await local(snapshotUrl());
  await page.getByRole('button', { name: 'Replay the audit log' }).click();
  await page.locator('.replay [role="status"]', { hasText: 'All 4 revisions reproduce exactly.' }).waitFor();
  await close(page);
});

test('if the server stops accepting the saved token, the app asks before continuing; an unknown snapshot reads as not found', async () => {
  const page = await local(`${stack.base}/`); // started: the good token is saved
  await page.evaluate(() => sessionStorage.setItem('ledgerfast.devToken', 'dev-this-token-was-never-issued'));
  await page.goto(snapshotUrl());
  await page.getByText('The local app restarted or its data was reset.').waitFor();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('heading', { level: 1, name: ATLAS }).waitFor();
  await close(page);

  const other = await local(`${stack.base}/snapshots/00000000-0000-4000-8000-000000000000`);
  await other.getByRole('heading', { level: 1, name: 'Not found' }).waitFor();
  assert.match(await text(other, '.panel-copy'), /does not exist/);
  await close(other);
});

for (const viewport of PHONES) {
  test(`phone layout at ${viewport.width} px: no sideways scroll, tax in the first screen, 12 px text, 44 px targets`, async () => {
    const options = { viewport, isMobile: true, hasTouch: true };
    const list = await local(`${stack.base}/`, options);
    assert.deepEqual(await list.evaluate(phoneAudit), { horizontalScroll: false, taxInFirstScreen: null, smallTargets: [], smallText: [] }, 'snapshot list');

    const review = await local(snapshotUrl(), options);
    assert.deepEqual(await review.evaluate(phoneAudit), { horizontalScroll: false, taxInFirstScreen: true, smallTargets: [], smallText: [] }, 'review');
    await review.locator('#edit-tax-dep').click();
    const { taxInFirstScreen: _scrolledToTheForm, ...editing } = await review.evaluate(phoneAudit);
    assert.deepEqual(editing, { horizontalScroll: false, smallTargets: [], smallText: [] }, 'review with the edit form open');
    await close(list, review);
  });
}
