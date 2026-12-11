/*
 * @zivward/engine: deterministic integer-cent calculations with an independent recheck.
 * Pure TypeScript with no I/O and no Node or browser APIs, so the API server and the browser run the same code.
 * The tax model is still the prototype's placeholder (three adjustments, one flat rate): not for filing.
 */
export const ENGINE_VERSION = '0.1.0';
/** Identifies the tax rules a result was computed with. Today: the prototype's placeholder flat-rate bridge. */
export const RULES_VERSION = 'demo-flat-rate-1';

export {
  createBook,
  isVerified,
  FIGURE_NAMES,
  type Account,
  type AccountKind,
  type Adjustment,
  type Book,
  type BookInput,
  type FigureName,
  type Figures,
  type LedgerRow,
  type Result,
  type Verification,
} from './book.ts';
export { EngineError, type EngineErrorCode } from './errors.ts';
export { formatUSD, parseUSD, assertCents, MAX_INPUT_CENTS, MAX_STORABLE_CENTS, type Cents } from './money.ts';
export { recheck, type Recomputed, type SourceRow } from './recheck.ts';
export { taxAtRate } from './tax.ts';
export {
  BRIDGE_LINES,
  columnLetter,
  CsvError,
  depreciationAccounts,
  kindFromText,
  LIMITS,
  netCents,
  parseCsv,
  readTrialBalance,
  toBook,
  type BridgeLineId,
  type Cell,
  type Grid,
  type ImportedBook,
  type Layout,
  type Problem,
  type ReadResult,
  type SheetCell,
  type TrialBalance,
  type TrialBalanceAccount,
  type TrialBalanceLine,
} from './trial-balance.ts';
export {
  ADJUSTMENT_LINES,
  adjustmentLine,
  buildForm,
  FORM_1120_2025,
  FORM_LINES,
  formLine,
  linesFor,
  mappingProblem,
  suggestLine,
  type FormAccount,
  type FormAdjustment,
  type FormCatalogId,
  type FormCheck,
  type FormInput,
  type FormLine,
  type FormPart,
  type FormResult,
  type FormSchedule,
  type LineSource,
  type LineValue,
  type MappableAccount,
} from './form1120.ts';
