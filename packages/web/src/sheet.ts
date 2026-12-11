/* Turns an uploaded file into the cell grid the engine's trial-balance reader takes. CSV is split by the engine;
   Excel workbooks are opened with SheetJS (vendored at ledgerfast/vendor, loaded only when an .xlsx is chosen).
   Nothing leaves the browser until the user creates the snapshot. */
import { LIMITS, parseCsv, readTrialBalance, type Grid, type SheetCell } from '@zivward/engine';

export const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_UNPACKED_BYTES = 48 * 1024 * 1024;
const MAX_COLUMNS = 100;

/** The part of the SheetJS API used here. */
export interface XlsxCell {
  readonly t: 'n' | 's' | 'b' | 'e' | 'z' | 'd';
  readonly v?: unknown;
  readonly w?: string;
  readonly f?: string;
}
export interface XlsxSheet {
  readonly [address: string]: unknown;
}
export interface XlsxLib {
  read(data: Uint8Array, options: Record<string, unknown>): {
    SheetNames: string[];
    Sheets: Record<string, XlsxSheet>;
    Workbook?: { Sheets?: { Hidden?: number }[] };
  };
  utils: {
    decode_range(ref: string): { s: { r: number; c: number }; e: { r: number; c: number } };
    encode_cell(cell: { r: number; c: number }): string;
    aoa_to_sheet(rows: unknown[][]): Record<string, unknown>;
    book_new(): { Workbook?: unknown };
    book_append_sheet(book: unknown, sheet: unknown, name: string): void;
  };
  write(book: unknown, options: Record<string, unknown>): ArrayBuffer;
}

export class FileProblem extends Error {}

/**
 * Checks the zip container before SheetJS parses it: a plain .xlsx with a workbook part, no macros, no encryption,
 * no path tricks, and limited size once unpacked. Ported from the prototype (ledgerfast/workbook.js).
 */
export function checkXlsxContainer(data: Uint8Array): void {
  if (data.length < 22 || data.length > MAX_FILE_BYTES) throw new FileProblem('Choose an unencrypted .xlsx workbook no larger than 8 MB.');
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (i: number) => view.getUint16(i, true);
  const u32 = (i: number) => view.getUint32(i, true);
  let e = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 65_557); i -= 1) {
    if (u32(i) === 0x06054b50 && i + 22 + u16(i + 20) === data.length) {
      e = i;
      break;
    }
  }
  if (e < 0 || u32(0) !== 0x04034b50 || u16(e + 4) || u16(e + 6) || u16(e + 8) !== u16(e + 10)) {
    throw new FileProblem('This is not an .xlsx workbook Excel can open. In Excel, use Save As and choose Excel Workbook (.xlsx).');
  }
  const count = u16(e + 10);
  const end = u32(e + 12) + u32(e + 16);
  if (!count || count > 4000 || end !== e) throw new FileProblem('This workbook is too complex to read. Save a copy with only the trial balance sheet.');
  let pos = u32(e + 16);
  let unpacked = 0;
  let workbook = false;
  const seen = new Set<string>();
  for (let i = 0; i < count; i += 1) {
    if (pos + 46 > end || u32(pos) !== 0x02014b50) throw new FileProblem('The workbook file is damaged.');
    const size = u32(pos + 24);
    const packed = u32(pos + 20);
    const method = u16(pos + 10);
    const start = u32(pos + 42);
    const nameLength = u16(pos + 28);
    const next = pos + 46 + nameLength + u16(pos + 30) + u16(pos + 32);
    if (u16(pos + 8) & 1 || ![0, 8].includes(method) || next > end || start + 30 > u32(e + 16) || u32(start) !== 0x04034b50) {
      throw new FileProblem('The workbook is encrypted or uses an unsupported format. Save an unprotected .xlsx copy.');
    }
    if (start + 30 + u16(start + 26) + u16(start + 28) + packed > u32(e + 16)) throw new FileProblem('The workbook file is damaged.');
    unpacked += size;
    if (unpacked > MAX_UNPACKED_BYTES) throw new FileProblem('The workbook is too large once opened. Save a copy with only the trial balance sheet.');
    const name = new TextDecoder().decode(data.subarray(pos + 46, pos + 46 + nameLength));
    if (seen.has(name) || name.split('/').includes('..')) throw new FileProblem('The workbook file is damaged.');
    seen.add(name);
    if (name === 'xl/workbook.xml') workbook = true;
    if (/vbaProject|macrosheets/i.test(name)) throw new FileProblem('Workbooks with macros are not read. Save a copy as .xlsx without macros.');
    pos = next;
  }
  if (!workbook || pos !== end) throw new FileProblem('No Excel workbook data was found in this file.');
}

export interface Workbook {
  /** Visible sheets, in workbook order. */
  readonly sheetNames: readonly string[];
  readonly grid: (sheet: string) => Grid;
}

/** Opens an .xlsx file. Hidden sheets are left out. */
export function openWorkbook(X: XlsxLib, data: Uint8Array): Workbook {
  checkXlsxContainer(data);
  const book = X.read(data, {
    type: 'array', cellFormula: true, cellText: true, cellDates: false, cellHTML: false, cellStyles: false,
    bookVBA: false, sheetStubs: true, sheetRows: LIMITS.rows + LIMITS.headerSearchRows + 1,
  });
  const hidden = book.Workbook?.Sheets ?? [];
  const sheetNames = book.SheetNames.filter((_, i) => !hidden[i]?.Hidden);
  if (sheetNames.length === 0) throw new FileProblem('The workbook has no visible sheets.');
  return {
    sheetNames,
    grid(name) {
      const sheet = book.Sheets[name];
      const ref = sheet === undefined ? undefined : ((sheet['!fullref'] ?? sheet['!ref']) as string | undefined);
      if (sheet === undefined || ref === undefined) return [];
      const range = X.utils.decode_range(ref);
      if (range.e.c >= MAX_COLUMNS) throw new FileProblem(`Sheet ${name} uses more than ${MAX_COLUMNS} columns. Keep the trial balance in the first ${MAX_COLUMNS}.`);
      const grid: (SheetCell | null)[][] = [];
      for (let r = 0; r <= Math.min(range.e.r, LIMITS.rows + LIMITS.headerSearchRows); r += 1) {
        const row: (SheetCell | null)[] = [];
        for (let c = 0; c <= range.e.c; c += 1) row.push(toCell(sheet[X.utils.encode_cell({ r, c })] as XlsxCell | undefined));
        grid.push(row);
      }
      return grid;
    },
  };
}

/** One SheetJS cell in the reader's terms: display text for names and codes, the stored number for amounts. */
export function toCell(cell: XlsxCell | undefined): SheetCell | null {
  if (cell === undefined) return null;
  const formula = typeof cell.f === 'string' && cell.f !== '';
  if (cell.t === 'e') return { text: cell.w ?? '#ERROR', error: cell.w ?? '#ERROR', formula };
  if (formula && (cell.v === undefined || cell.v === null || cell.t === 'z')) return { text: '', error: 'no-value', formula };
  if (cell.t === 'z' || cell.v === undefined || cell.v === null) return null;
  if (cell.t === 'n' && typeof cell.v === 'number') return { text: cell.w ?? String(cell.v), number: cell.v, formula };
  if (cell.t === 'b') return { text: cell.v ? 'TRUE' : 'FALSE', formula };
  return { text: typeof cell.v === 'string' ? cell.v : (cell.w ?? String(cell.v)), formula };
}

export interface LoadedFile {
  readonly fileName: string;
  readonly kind: 'csv' | 'xlsx';
  readonly sheetNames: readonly string[];
  readonly sheet: string | null;
  readonly grid: Grid;
}

let sheetJs: Promise<XlsxLib> | null = null;
/** Loads the vendored SheetJS build once, as a classic script, only when an Excel file is chosen. */
export function loadSheetJs(url: string): Promise<XlsxLib> {
  sheetJs ??= new Promise<XlsxLib>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = url;
    script.onload = () => {
      const lib = (window as unknown as { XLSX?: XlsxLib }).XLSX;
      if (lib) resolve(lib);
      else reject(new FileProblem('The Excel reader did not load. Reload the page and try again.'));
    };
    script.onerror = () => {
      sheetJs = null;
      reject(new FileProblem('The Excel reader did not load. Reload the page and try again.'));
    };
    document.head.append(script);
  });
  return sheetJs;
}

/** Reads a chosen file into a grid. For a workbook, picks the first visible sheet with a trial-balance header. */
export async function loadFile(file: File, sheetJsUrl: string): Promise<LoadedFile & { readonly workbook: Workbook | null }> {
  if (file.size > MAX_FILE_BYTES) throw new FileProblem('Choose a file no larger than 8 MB.');
  const name = file.name.toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) {
    const bytes = await file.arrayBuffer();
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      // Excel's plain "CSV (Comma delimited)" is saved in the Windows code page. Amounts are ASCII either way.
      text = new TextDecoder('windows-1252').decode(bytes);
    }
    return { fileName: file.name, kind: 'csv', sheetNames: [], sheet: null, grid: parseCsv(text), workbook: null };
  }
  if (name.endsWith('.xlsx')) {
    const X = await loadSheetJs(sheetJsUrl);
    const workbook = openWorkbook(X, new Uint8Array(await file.arrayBuffer()));
    const sheet = workbook.sheetNames.find((s) => {
      const read = readTrialBalance(workbook.grid(s));
      return read.ok || !/No header row found/.test(read.problems[0]?.message ?? '');
    }) ?? workbook.sheetNames[0]!;
    return { fileName: file.name, kind: 'xlsx', sheetNames: workbook.sheetNames, sheet, grid: workbook.grid(sheet), workbook };
  }
  if (name.endsWith('.xls') || name.endsWith('.xlsm') || name.endsWith('.numbers') || name.endsWith('.ods')) {
    throw new FileProblem('Save the file from Excel as .xlsx (Excel Workbook) or .csv, then choose it again.');
  }
  throw new FileProblem('Choose a .csv or .xlsx file.');
}
