/* Test helpers for Excel files: the vendored SheetJS build loaded in Node, and a small evaluator that computes the
   reconciliation workbook's formulas the way Excel does (floating-point numbers, ROUND half away from zero). */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import type { XlsxLib } from '../src/sheet.ts';

const VENDOR = new URL('../../../ledgerfast/vendor/xlsx.mini.min.js', import.meta.url);
const context: { XLSX?: XlsxLib } = {};
createContext(context);
runInContext(readFileSync(VENDOR, 'utf8'), context);
export const X = context.XLSX!;

export type Value = number | string | boolean | Value[];
export type Sheet = Record<string, { f?: string; v?: unknown } | undefined>;

/** Evaluates the formulas this workbook uses: + − * /, comparisons, IF, ROUND, SUM, SUMIF, AND, cell references, ranges. */
export function evaluator(sheet: Sheet) {
  const memo = new Map<string, Value>();
  const cell = (ref: string): Value => {
    if (memo.has(ref)) return memo.get(ref)!;
    const c = sheet[ref];
    const value: Value = c === undefined ? 0 : c.f !== undefined ? run(c.f) : (c.v as Value);
    memo.set(ref, value);
    return value;
  };
  const range = (from: string, to: string): Value[] => {
    const a = X.utils.decode_range(`${from}:${to}`);
    const out: Value[] = [];
    for (let r = a.s.r; r <= a.e.r; r += 1) for (let c = a.s.c; c <= a.e.c; c += 1) out.push(cell(X.utils.encode_cell({ r, c })));
    return out;
  };
  function run(source: string): Value {
    const tokens = source.match(/"[^"]*"|[A-Z]+\d+(?::[A-Z]+\d+)?|[A-Z]+(?=\()|\d+(?:\.\d+)?|<=|>=|<>|[-+*/(),=<>]/g)!;
    let i = 0;
    const peek = () => tokens[i];
    const take = (want?: string) => {
      const t = tokens[i++]!;
      if (want !== undefined) assert.equal(t, want, `formula ${source}`);
      return t;
    };
    const comparison = (): Value => {
      const left = additive();
      const op = peek();
      if (op === '=' || op === '<=' || op === '>=' || op === '<' || op === '>' || op === '<>') {
        take();
        const right = additive();
        if (op === '=') return left === right;
        if (op === '<>') return left !== right;
        const [l, r] = [left as number, right as number];
        return op === '<=' ? l <= r : op === '>=' ? l >= r : op === '<' ? l < r : l > r;
      }
      return left;
    };
    const additive = (): Value => {
      let value = term();
      while (peek() === '+' || peek() === '-') value = take() === '+' ? (value as number) + (term() as number) : (value as number) - (term() as number);
      return value;
    };
    const term = (): Value => {
      let value = unary();
      while (peek() === '*' || peek() === '/') value = take() === '*' ? (value as number) * (unary() as number) : (value as number) / (unary() as number);
      return value;
    };
    const unary = (): Value => (peek() === '-' ? (take(), -(unary() as number)) : primary());
    const primary = (): Value => {
      const t = take();
      if (t === '(') {
        const v = comparison();
        take(')');
        return v;
      }
      if (t.startsWith('"')) return t.slice(1, -1);
      if (/^\d/.test(t)) return Number(t);
      if (peek() === '(' && /^[A-Z]+$/.test(t)) {
        take('(');
        const args: Value[] = [];
        if (peek() !== ')') {
          args.push(comparison());
          while (peek() === ',') {
            take();
            args.push(comparison());
          }
        }
        take(')');
        const flat = (vs: Value[]): number[] => vs.flatMap((v) => (Array.isArray(v) ? flat(v) : typeof v === 'number' ? [v] : []));
        if (t === 'IF') return args[0] ? args[1]! : args[2]!;
        if (t === 'SUM') return flat(args).reduce((a, b) => a + b, 0);
        if (t === 'AND') return args.every(Boolean);
        if (t === 'SUMIF') {
          // Text criteria only, matched as Excel does: whole cell, ignoring case. Wildcards and leading comparison
          // operators would change the meaning in Excel, so the workbook must not produce them.
          const [keys, criteria, values] = args as [Value[], Value, Value[]];
          assert.equal(typeof criteria, 'string', `SUMIF criteria in ${source}`);
          assert.doesNotMatch(criteria as string, /[*?~]|^[<>=]/, `SUMIF criteria ${String(criteria)} would be read as a pattern`);
          assert.equal(keys.length, values.length, `SUMIF ranges in ${source}`);
          const want = (criteria as string).toLowerCase();
          return keys.reduce<number>((total, key, i) => (typeof key === 'string' && key.toLowerCase() === want ? total + (values[i] as number) : total), 0);
        }
        if (t === 'ROUND') {
          const [x, digits] = args as [number, number];
          const f = 10 ** digits;
          return (Math.sign(x) * Math.round(Math.abs(x) * f)) / f;
        }
        throw new Error(`unknown function ${t}`);
      }
      const [from, to] = t.split(':');
      return to === undefined ? cell(from!) : range(from!, to);
    };
    const value = comparison();
    assert.equal(i, tokens.length, `formula ${source} fully read`);
    return value;
  }
  return cell;
}

/** Reads a workbook back as a spreadsheet app would receive it. */
export function openInExcel(bytes: ArrayBuffer) {
  const book = X.read(new Uint8Array(bytes), { type: 'array', cellFormula: true });
  return book.Sheets.Reconciliation as unknown as Sheet;
}
