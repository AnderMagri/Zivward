/* The Harbor Lane Supply Co. (test) sample for the demo's import screen: the file from test-files/, and the details its
   answer key (test-files/README.md, sections 2 and 3) gives, so a visitor can import it in one click and check the result.
   The demo build serves test-files/ at the site root (vite.config.ts), so the files can be downloaded too. */
import type { BridgeLineId } from '@zivward/engine';
import harborCsv from '../../../../test-files/Harbor-Lane-Supply-TB-2025.csv?raw';

/** Details to fill in on the import form. */
export interface Preset {
  readonly company: string;
  readonly periodEnd: string;
  readonly bridge: Readonly<Record<BridgeLineId, string>>;
}

export const HARBOR_LANE = {
  fileName: 'Harbor-Lane-Supply-TB-2025.csv',
  csv: harborCsv,
  /** Downloads, served from test-files/ by the demo build. */
  files: {
    csv: '/Harbor-Lane-Supply-TB-2025.csv',
    xlsx: '/Harbor-Lane-Supply-TB-2025.xlsx',
    refused: [
      { href: '/refuse-1-unbalanced.csv', label: 'unbalanced' },
      { href: '/refuse-2-three-decimals.csv', label: 'three decimals' },
      { href: '/refuse-3-wrong-total.csv', label: 'wrong total' },
    ],
  },
  preset: {
    company: 'Harbor Lane Supply Co. (test)',
    periodEnd: '2025-12-31',
    bridge: { 'book-dep': '152,182.33', 'tax-dep': '219,806.37', 'non-deduct': '11,771.19' },
  } satisfies Preset,
  /** From the answer key, worked out separately from LedgeFast's code. */
  expected: { taxableIncome: '$698,569.50', tax: '$146,699.60' },
} as const;
