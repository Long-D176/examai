import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

export default async function teardown() {
  const processes = [];
  for (const kind of ['worker', 'api', 'web']) {
    const file = `docs/qa100/evidence/pid-${kind}.json`;
    if (!existsSync(file)) continue;
    const record = JSON.parse(readFileSync(file, 'utf8'));
    if (record.runId !== process.env.QA100_RUN_ID) continue;
    for (const pid of [record.pid, record.wrapper]) {
      try {
        if (process.platform === 'win32') execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        else process.kill(pid, 'SIGTERM');
      } catch { /* Already exited. Final port verification is recorded separately. */ }
    }
    processes.push({ ...record, stoppedAt: new Date().toISOString() });
  }
  writeFileSync('docs/qa100/evidence/pids.json', JSON.stringify({ processes }, null, 2));
}
