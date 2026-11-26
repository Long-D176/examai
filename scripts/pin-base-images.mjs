import { readFileSync, writeFileSync } from 'node:fs';
// Chỉ metadata từ registry Docker chính thức; token registry chỉ tồn tại trong bộ nhớ.
for (const [name, tag, files] of [
  ['node', '22-alpine', ['apps/api/Dockerfile', 'apps/worker/Dockerfile', 'apps/web/Dockerfile']],
  ['nginx', 'stable-alpine', ['apps/web/Dockerfile']],
]) {
  const tokenResponse = await fetch(`https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/${name}:pull`);
  if (!tokenResponse.ok) throw new Error(`Không lấy được metadata ${name}`);
  const { token } = await tokenResponse.json();
  const response = await fetch(`https://registry-1.docker.io/v2/library/${name}/manifests/${tag}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.oci.image.index.v1+json, application/vnd.docker.distribution.manifest.list.v2+json' },
  });
  const digest = response.headers.get('docker-content-digest');
  if (!response.ok || !/^sha256:[0-9a-f]{64}$/.test(digest ?? '')) throw new Error(`Không xác minh được digest ${name}`);
  for (const file of files) {
    const value = readFileSync(file, 'utf8').replace(new RegExp(`FROM ${name}:[^\\s]+`, 'g'), `FROM ${name}:${tag}@${digest}`);
    writeFileSync(file, value);
  }
  console.log(`${name}:${tag}@${digest}`);
}
