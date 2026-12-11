/* Form-mapping helpers, kept free of React so they can be tested in Node. A draft holds the lines the preparer chose
   on screen and has not saved; null means "no line". */
import type { FormLineInfo, MappedAccount } from './api.ts';

export type Draft = ReadonlyMap<string, string | null>;

/** The line shown for an account: the unsaved choice if there is one, otherwise the saved line. */
export const shownLine = (account: MappedAccount, draft: Draft): string | null =>
  draft.has(account.id) ? (draft.get(account.id) ?? null) : account.line;

/** The unsaved changes as the API takes them: only accounts whose shown line differs from the saved one. */
export function pendingChanges(accounts: readonly MappedAccount[], draft: Draft): { account: string; line: string | null }[] {
  return accounts.filter((a) => draft.has(a.id) && (draft.get(a.id) ?? null) !== a.line).map((a) => ({ account: a.id, line: draft.get(a.id) ?? null }));
}

/** Gives every account that has no line its suggestion. Lines already chosen or saved are kept. */
export function withSuggestions(accounts: readonly MappedAccount[], draft: Draft): Draft {
  const next = new Map(draft);
  for (const a of accounts) if (shownLine(a, next) === null && a.suggestion !== null) next.set(a.id, a.suggestion);
  return next;
}

/** "Line 16", "Sch. L line 10b", "Sch. M-2 line 5a". */
export function lineName(line: Pick<FormLineInfo, 'schedule' | 'line'>): string {
  if (line.schedule === 'Page 1') return `Line ${line.line}`;
  return `${line.schedule === 'Schedule L' ? 'Sch. L' : 'Sch. M-2'} line ${line.line}`;
}

const GROUP_LABEL: Readonly<Record<FormLineInfo['part'], string>> = {
  income: 'Page 1 · Income',
  deductions: 'Page 1 · Deductions',
  assets: 'Schedule L · Assets',
  liabilities: 'Schedule L · Liabilities and equity',
  retained: 'Schedule M-2 · Retained earnings',
};

/** The lines an account of this kind can go to, grouped as the form groups them, in form order. */
export function optionGroups(lines: readonly FormLineInfo[], kind: MappedAccount['kind']): { label: string; options: FormLineInfo[] }[] {
  const groups: { label: string; options: FormLineInfo[] }[] = [];
  for (const line of lines) {
    if (line.accepts !== kind) continue;
    const label = GROUP_LABEL[line.part];
    const group = groups.at(-1)?.label === label ? groups.at(-1)! : (groups.push({ label, options: [] }), groups.at(-1)!);
    group.options.push(line);
  }
  return groups;
}
