import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('Chỉ nginx của site Admin đặt X-Robots-Tag', async () => {
  const files = ['deploy/Caddyfile', 'deploy/Caddyfile.local', 'apps/owner/nginx.conf'];
  const [production, staging, owner] = await Promise.all(files.map((file) => readFile(file, 'utf8')));
  assert.doesNotMatch(production, /x-robots-tag/i);
  assert.doesNotMatch(staging, /x-robots-tag/i);
  assert.deepEqual(owner.match(/add_header X-Robots-Tag[^;]+;/gi), ['add_header X-Robots-Tag "noindex, nofollow" always;']);
});

for (const [config, app, policy] of [
  ['deploy/nginx.prod.conf', 'web', ['User-agent: *', 'Disallow: /api/', 'Disallow: /admin/', 'Disallow: /lecturer/', 'Disallow: /student/']],
  ['apps/web/nginx.conf', 'web', ['User-agent: *', 'Disallow: /api/', 'Disallow: /admin/', 'Disallow: /lecturer/', 'Disallow: /student/']],
  ['apps/owner/nginx.conf', 'owner', ['User-agent: *', 'Disallow: /']],
]) {
  test(`${config} phục vụ robots.txt dưới dạng văn bản`, async () => {
    const nginx = await readFile(config, 'utf8');
    assert.match(nginx, /location\s*=\s*\/robots\.txt\s*\{\s*types\s*\{\s*\}\s*default_type\s+text\/plain;\s*try_files\s+\$uri\s+=404;\s*\}/);
    const robots = await readFile(`apps/${app}/public/robots.txt`, 'utf8');
    assert.deepEqual(robots.trim().split(/\r?\n/), policy);
  });
}
