import { execFileSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { assertTestDatabase } from './safety';

export function stopWorker() {
  const record = JSON.parse(readFileSync('docs/qa100/evidence/pid-worker.json', 'utf8'));
  if (record.runId !== process.env.QA100_RUN_ID) throw new Error('Worker belongs to another run');
  for (const pid of [record.pid, record.wrapper]) {
    try { execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); }
    catch { /* Wrapper may have exited with child. */ }
  }
  const file = 'docs/qa100/evidence/pids.json';
  const history = JSON.parse(readFileSync(file, 'utf8'));
  history.processes.push({ ...record, stoppedAt: new Date().toISOString() });
  writeFileSync(file, JSON.stringify(history, null, 2));
}

export async function startWorker() {
  assertTestDatabase();
  const log = openSync('test-results/qa100/worker.log', 'a');
  const child = spawn(process.execPath, ['tests/qa100/server.mjs', 'worker'], {
    env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
    stdio: ['ignore', log, log], windowsHide: true,
  });
  closeSync(log); child.unref();
  await new Promise(resolve => setTimeout(resolve, 1500));
  const record = JSON.parse(readFileSync('docs/qa100/evidence/pid-worker.json', 'utf8'));
  if (record.wrapper !== child.pid) throw new Error('Worker restart did not register PID');
  const file = 'docs/qa100/evidence/pids.json';
  const history = JSON.parse(readFileSync(file, 'utf8'));
  history.processes.push(record);
  writeFileSync(file, JSON.stringify(history, null, 2));
}
