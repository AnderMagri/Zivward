/* Starts the local API (PGlite, http://127.0.0.1:8787, or LEDGERFAST_API_PORT) and the review interface
   (http://127.0.0.1:5173, or PORT) together. Ctrl+C stops both. Local development only. */
import { spawn, type ChildProcess } from 'node:child_process';

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const children: ChildProcess[] = [];

function start(name: string, script: string): void {
  const child = spawn(npm, ['run', script], { stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = (chunk: Buffer) => chunk.toString().replace(/^(?=.)/gm, `[${name}] `);
  child.stdout?.on('data', (chunk: Buffer) => process.stdout.write(prefix(chunk)));
  child.stderr?.on('data', (chunk: Buffer) => process.stderr.write(prefix(chunk)));
  child.on('exit', (code) => {
    if (code !== 0 && code !== null) console.error(`[${name}] stopped with exit code ${code}`);
    stop();
  });
  children.push(child);
}

let stopping = false;
function stop(): void {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill('SIGTERM');
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
start('api', 'dev:api');
start('web', 'dev:web');
console.log(`Open http://127.0.0.1:${process.env.PORT ?? 5173} once both servers are up. Ctrl+C stops both.`);
