import { PrismaClient } from '@prisma/client';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, openSync, closeSync } from 'node:fs';
import { assertTestDatabase, database } from './safety';

export default async function setup() {
  assertTestDatabase();
  mkdirSync('docs/qa100/evidence', { recursive: true });
  mkdirSync('test-results/qa100', { recursive: true });
  const prisma = new PrismaClient({ datasourceUrl: database });
  try { await prisma.$executeRawUnsafe('DROP SCHEMA public CASCADE'); await prisma.$executeRawUnsafe('CREATE SCHEMA public'); }
  finally { await prisma.$disconnect(); }
  for (const command of ['db:migrate', 'db:seed']) {
    assertTestDatabase();
    // Seed stdout is deliberately not retained: it contains demo credentials.
    const started = Date.now();
    execFileSync(process.platform === 'win32' ? 'cmd.exe' : 'pnpm', process.platform === 'win32' ? ['/d', '/s', '/c', `pnpm.cmd ${command}`] : [command], { env: { ...process.env, DATABASE_URL: database }, stdio: 'pipe', windowsHide: true });
    writeFileSync(`docs/qa100/evidence/${command.replace(':', '-')}.json`, JSON.stringify({ command, exitCode: 0, durationMs: Date.now() - started }));
  }
  const log = openSync('test-results/qa100/worker.log', 'w');
  const worker = spawn(process.execPath, ['tests/qa100/server.mjs', 'worker'], { env: { ...process.env, DATABASE_URL: database }, stdio: ['ignore', log, log], windowsHide: true });
  closeSync(log);
  worker.unref();
  await new Promise(resolve => setTimeout(resolve, 1500));
  const processes = ['api', 'web', 'worker'].map(kind => JSON.parse(readFileSync(`docs/qa100/evidence/pid-${kind}.json`, 'utf8')));
  writeFileSync('docs/qa100/evidence/pids.json', JSON.stringify({ processes }, null, 2));
}
