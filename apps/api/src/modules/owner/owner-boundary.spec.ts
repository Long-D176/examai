import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cookieNames, cookieOptions } from '../../shared/cookies';

it('never grants OWNER through app @Roles metadata', () => {
  const files = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(directory, entry.name)) : entry.name.endsWith('.ts') ? [join(directory, entry.name)] : []);
  for (const file of files(join(__dirname, '..'))) {
    if (file.endsWith('.spec.ts')) continue;
    const decorators = readFileSync(file, 'utf8').match(/@Roles\([^)]*\)/gs) ?? [];
    for (const decorator of decorators) expect(decorator, file).not.toContain('OWNER');
  }
});
it('separates owner cookies with strict SameSite', () => {
  expect(cookieNames('OWNER').session).not.toBe(cookieNames().session);
  expect(cookieNames('OWNER').csrf).not.toBe(cookieNames().csrf);
  expect(cookieOptions('OWNER')).toMatchObject({ sameSite: 'strict', path: '/' });
  expect(cookieOptions('OWNER')).not.toHaveProperty('domain');
});
