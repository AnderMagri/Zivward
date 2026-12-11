/* Pure display helpers (no React), tested in test/format.test.ts. Formatting only: figures come from the API. */
import { formatUSD, parseUSD } from '@zivward/engine/money';
import type { Role, Snapshot } from './api.ts';

export type AmountInput = { readonly ok: true; readonly cents: bigint } | { readonly ok: false; readonly message: string };

/** Reads an amount typed by a person, exactly to the cent. Accepts $, commas and a leading minus sign (- or −). */
export function readAmount(text: string): AmountInput {
  if (text.trim() === '') return { ok: false, message: 'Enter an amount in U.S. dollars, for example −1,900,000.' };
  try {
    return { ok: true, cents: parseUSD(text) };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'Enter a U.S. dollar amount.' };
  }
}

/** Display text for integer cents sent as a string. */
export const usd = (cents: string): string => formatUSD(BigInt(cents));

export const isNegative = (cents: string): boolean => cents.startsWith('-');

/** 2100 → "21%", 2150 → "21.5%", 2125 → "21.25%". Integer arithmetic only. */
export function rateLabel(rateBps: number): string {
  const whole = Math.trunc(rateBps / 100);
  const fraction = rateBps % 100;
  if (fraction === 0) return `${whole}%`;
  return `${whole}.${String(fraction).padStart(2, '0').replace(/0$/, '')}%`;
}

const PERIOD = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
/** "2025-12-31" → "Dec 31, 2025". The period end is a calendar date, so it is read as UTC and never shifts. */
export const formatPeriod = (isoDate: string): string => PERIOD.format(new Date(`${isoDate}T00:00:00Z`));

const STAMP = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });
/** A recorded time in the reader's own time zone. */
export const formatStamp = (isoTime: string): string => STAMP.format(new Date(isoTime));

export const ROLE_LABEL: Readonly<Record<Role, string>> = { admin: 'Admin', reviewer: 'Reviewer', preparer: 'Preparer', viewer: 'Viewer' };
export const BASIS_LABEL: Readonly<Record<Snapshot['basis'], string>> = { accrual: 'Accrual basis', cash: 'Cash basis', tax: 'Tax basis' };

export const canEdit = (role: Role): boolean => role === 'admin' || role === 'preparer';
export const canAudit = (role: Role): boolean => role === 'admin' || role === 'reviewer';

const FIELD_LABEL: Readonly<Record<string, string>> = {
  revenue: 'revenue', expenses: 'expenses', bookIncome: 'book income', netAdjustments: 'net adjustments',
  taxableIncome: 'taxable income', illustrativeTax: 'illustrative tax',
};

export interface CheckState {
  readonly tone: 'matched' | 'failed' | 'pending';
  readonly label: string;
  readonly detail: string;
}

/** What to say about the independent recheck for the figures on screen. */
export function checkState(snapshot: Pick<Snapshot, 'revision' | 'check' | 'verified'>): CheckState {
  const { check, revision } = snapshot;
  if (snapshot.verified) return { tone: 'matched', label: 'Independent recheck matched', detail: `Revision ${revision}` };
  if (check === null || check.revision !== revision) {
    return { tone: 'pending', label: 'Recheck pending', detail: `Revision ${revision}. Figures are withheld until it matches.` };
  }
  if (check.status === 'invalid-source') {
    return { tone: 'failed', label: 'Recheck could not run', detail: 'The source books are not valid. Figures are withheld.' };
  }
  const fields = check.fields.map((field) => FIELD_LABEL[field] ?? field).join(', ');
  return { tone: 'failed', label: 'Recheck did not match', detail: `Different ${fields || 'figures'}. Figures are withheld.` };
}

const DEV_ROLE: Readonly<Record<string, { readonly title: string; readonly detail: string }>> = {
  admin: { title: 'Demo admin', detail: 'Edits adjustments and runs the audit replay.' },
  preparer: { title: 'Demo preparer', detail: 'Edits adjustments.' },
  reviewer: { title: 'Demo reviewer', detail: 'Reads everything and runs the audit replay. Cannot edit.' },
  viewer: { title: 'Demo viewer', detail: 'Reads only.' },
};

/** Labels for the local development logins. */
export function devIdentityLabel(role: string, agentName: string | null): { readonly title: string; readonly detail: string } {
  if (agentName !== null) {
    return { title: `Agent: ${agentName}`, detail: 'Acts for the demo preparer. Its edits are recorded as the agent’s.' };
  }
  return DEV_ROLE[role] ?? { title: `Demo ${role}`, detail: '' };
}
