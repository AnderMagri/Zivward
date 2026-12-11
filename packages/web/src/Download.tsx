/* The reconciliation workbook download, built in the browser for the revision on screen. With a ready Form 1120 it
   includes every form line, recomputed by Excel. */
import { useState, useTransition } from 'react';
import sheetJsUrl from '../../../ledgerfast/vendor/xlsx.mini.min.js?url';
import type { AccountTotal, FormView, Snapshot } from './api.ts';
import { reconciliation, reconciliationFileName, reconciliationWorkbook } from './reconcile.ts';
import { loadSheetJs } from './sheet.ts';

interface DownloadProps {
  readonly snapshot: Snapshot;
  readonly accounts: readonly AccountTotal[];
  /** The Form 1120 for this snapshot, if loaded. It is included only when ready and of the same revision. */
  readonly form: FormView | null;
}

export function DownloadReconciliation({ snapshot, accounts, form }: DownloadProps) {
  const [error, setError] = useState<string | null>(null);
  const [working, startWorking] = useTransition();
  function download() {
    setError(null);
    startWorking(async () => {
      try {
        const X = await loadSheetJs(sheetJsUrl);
        const rec = reconciliation(snapshot, accounts, new Date().toISOString(), form);
        const bytes = reconciliationWorkbook(X, rec);
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = reconciliationFileName(snapshot, rec);
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 10_000);
      } catch (caught) {
        startWorking(() => setError(caught instanceof Error ? caught.message : 'The workbook could not be built.'));
      }
    });
  }
  return (
    <div className="download">
      <button className="quiet small" type="button" onClick={download} disabled={working}>
        {working ? 'Building…' : 'Download reconciliation (Excel)'}
      </button>
      {error === null ? null : (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
