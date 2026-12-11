import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element.');
// The demo build starts its in-page database first (demo/DemoBoot.tsx); the normal build leaves that code out.
// The condition is written out here, not imported, so the bundler can see it is constant and drop the demo chunk.
const app = import.meta.env.MODE === 'demo' ? await import('./demo/DemoBoot.tsx').then(({ DemoBoot }) => <DemoBoot />) : <App />;
createRoot(root).render(<StrictMode>{app}</StrictMode>);
