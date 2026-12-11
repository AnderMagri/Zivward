/* Deterministic synthetic scenario model. This is not tax or filing software. */
(function expose(root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TaxEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function buildAPI() {
  'use strict';

  const FIELDS = ['revenue', 'expenses', 'bookIncome', 'netAdjustments', 'taxableIncome', 'illustrativeTax'];

  function checkedInt(value) {
    if (!Number.isSafeInteger(value)) throw new RangeError('Amount must be an integer number of cents within the supported range.');
    return value;
  }

  function add(a, b) {
    return checkedInt(a + b);
  }

  // Parse dollars as text, never as a floating point monetary amount.
  function normalizeCents(input) {
    if (typeof input !== 'string') throw new TypeError('Enter a USD amount as text.');
    const match = /^([+-]?)\$?(?:(\d+|\d{1,3}(?:,\d{3})+)(?:\.(\d{1,2}))?|\.(\d{1,2}))$/.exec(input.trim());
    if (!match) throw new RangeError('Enter a USD amount with at most two decimal places.');
    const dollars = (match[2] || '0').replace(/,/g, '');
    const minor = (match[3] || match[4] || '').padEnd(2, '0');
    const cents = (BigInt(dollars) * 100n + BigInt(minor)) * (match[1] === '-' ? -1n : 1n);
    return checkedInt(Number(cents)) || 0; // never return -0
  }

  // One display format for every screen: whole dollars when there are no cents, otherwise exactly two decimals.
  // Negative amounts use a true minus sign (U+2212). Works on integer cents only, never on floating dollars.
  function formatUSD(cents) {
    checkedInt(cents);
    const negative = cents < 0;
    const abs = BigInt(negative ? -cents : cents);
    const dollars = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    const minor = abs % 100n;
    return (negative ? '−' : '') + '$' + dollars + (minor ? '.' + minor.toString().padStart(2, '0') : '');
  }

  function taxAtRate(taxableIncome,rateBps){
    checkedInt(taxableIncome);
    if(!Number.isInteger(rateBps)||rateBps<0||rateBps>10000)
      throw new RangeError('Provide a demo rate in basis points between 0 and 10000.');
    return Number((BigInt(Math.max(0,taxableIncome))*BigInt(rateBps)+5000n)/10000n);
  }

  function scenario(revenue, expenses, netAdjustments, rateBps) {
    const bookIncome = add(revenue, -expenses);
    const taxableIncome = add(bookIncome, netAdjustments);
    // Round half up to cents after a zero floor. The input rate is a demo assumption.
    const illustrativeTax = taxAtRate(taxableIncome,rateBps);
    return { revenue, expenses, bookIncome, netAdjustments, taxableIncome, illustrativeTax };
  }

  // Independent recheck. Deliberately written apart from scenario() and taxAtRate(): it resolves account
  // kinds from its own lookup, totals each account before classifying it, works in BigInt throughout, and
  // rounds with an explicit quotient/remainder. It shares no arithmetic helper with the fast path, so a
  // defect in the fast path's formula shows up as a mismatch. It does not prove the rules themselves are
  // right; hand-computed fixtures in the tests do that.
  function recheck(sourceRows, kindOf, adjustmentCents, rateBps) {
    const perAccount = new Map();
    for (const row of sourceRows) {
      const next = (perAccount.get(row.account) || 0) + row.cents;
      if (!Number.isSafeInteger(next)) return null;
      perAccount.set(row.account, next);
    }
    let revenue = 0n;
    let expenses = 0n;
    for (const [account, total] of perAccount) {
      const kind = kindOf[account];
      if (kind === 'revenue') revenue += BigInt(total);
      else if (kind === 'expense') expenses += BigInt(total);
      else if (kind !== 'balance') return null;
    }
    let netAdjustments = 0n;
    for (const cents of adjustmentCents) netAdjustments += BigInt(cents);
    const bookIncome = revenue - expenses;
    const taxableIncome = bookIncome + netAdjustments;
    const scaled = (taxableIncome > 0n ? taxableIncome : 0n) * BigInt(rateBps);
    const whole = scaled / 10000n;
    const illustrativeTax = scaled % 10000n >= 5000n ? whole + 1n : whole;
    return { revenue, expenses, bookIncome, netAdjustments, taxableIncome, illustrativeTax };
  }

  function createBook({ accounts, rows, adjustments, rateBps }) {
    if (!Number.isInteger(rateBps) || rateBps < 0 || rateBps > 10000) {
      throw new RangeError('Provide a demo rate in basis points between 0 and 10000.');
    }
    const accountKinds = new Map();
    for (const { id, kind } of accounts) {
      if (accountKinds.has(id) || !['revenue', 'expense', 'balance'].includes(kind)) {
        throw new RangeError('Each account must have a unique ID and a recognized kind.');
      }
      accountKinds.set(id, kind);
    }
    // Keep the normalized source ledger separate from mutable inputs used by the fast path.
    const ledger = rows.map(({ account, cents }) => {
      const kind = accountKinds.get(account);
      if (!kind) throw new RangeError('Ledger row points to an unknown account.');
      return { kind, cents: checkedInt(cents) };
    });
    // The recheck keeps its own frozen copy of the source rows, its own kind lookup and its own record of inputs.
    const source = Object.freeze(rows.map(({ account, cents }) => Object.freeze({ account, cents })));
    const kindOf = Object.create(null);
    for (const { id, kind } of accounts) kindOf[id] = kind;
    const liveAmounts = new Map();
    const requested = new Map();
    for (const { id, cents } of adjustments) {
      if (liveAmounts.has(id)) throw new RangeError('Adjustment IDs must be unique.');
      liveAmounts.set(id, checkedInt(cents));
      requested.set(id, cents);
    }

    function initialSummary() {
      let revenue = 0;
      let expenses = 0;
      let total = 0;
      for (const { kind, cents } of ledger) {
        if (kind === 'revenue') revenue = add(revenue, cents);
        if (kind === 'expense') expenses = add(expenses, cents);
      }
      for (const cents of liveAmounts.values()) total = add(total, cents);
      return scenario(revenue, expenses, total, rateBps);
    }

    let cached = initialSummary();
    return {
      rowCount: ledger.length,
      summary() {
        return { ...cached };
      },
      setAdjustment(id, cents) {
        if (!liveAmounts.has(id)) throw new RangeError('Unknown adjustment.');
        checkedInt(cents);
        const nextNet = checkedInt(Number(BigInt(cached.netAdjustments) - BigInt(liveAmounts.get(id)) + BigInt(cents)));
        const next = scenario(cached.revenue, cached.expenses, nextNet, rateBps);
        liveAmounts.set(id, cents);
        requested.set(id, cents);
        cached = next;
        return { ...cached };
      },
      // True only when the separately written recheck reproduces every displayed figure exactly.
      verify() {
        const expected = recheck(source, kindOf, requested.values(), rateBps);
        if (!expected) return false;
        return FIELDS.every(key => Number.isSafeInteger(cached[key]) && BigInt(cached[key]) === expected[key]);
      }
    };
  }

  return { createBook, normalizeCents, taxAtRate, formatUSD };
});
