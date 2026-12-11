/* The demo's notice under the header: where the data is kept, and a reset that asks first. */
import { useState } from 'react';
import { resetDemo } from './store.ts';

export function DemoNote() {
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  return (
    <div className="demo-note" role="note" aria-label="Demo">
      <div className="wrap demo-note-inner">
        <p>
          <b>Demo.</b> LedgeFast runs entirely in this browser. Your files and snapshots are kept here only, never sent to a server, and other
          people cannot see them. Clearing this site's data deletes them. <a className="text-link" href="/guide/">What this test does</a>
        </p>
        {confirming ? (
          <div className="demo-confirm" role="group" aria-label="Reset demo data">
            <span>Delete every snapshot in this browser and start again?</span>
            <button
              className="quiet small"
              type="button"
              disabled={resetting}
              onClick={() => {
                setResetting(true);
                void resetDemo();
              }}
            >
              {resetting ? 'Deleting…' : 'Delete and start again'}
            </button>
            <button className="quiet small" type="button" disabled={resetting} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        ) : (
          <button className="quiet small" type="button" onClick={() => setConfirming(true)}>
            Reset demo data
          </button>
        )}
      </div>
    </div>
  );
}
