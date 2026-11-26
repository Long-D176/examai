// Chỉ lấy schema từ API test riêng hoặc tệp local, tuyệt đối không truy cập API dev cổng 3000.
import fs from 'node:fs';
const source = process.env.ZAP_OPENAPI_SOURCE;
if (!source) throw new Error('Cần ZAP_OPENAPI_SOURCE: tệp schema hoặc URL API *_test riêng');
let schema;
if (/^https?:/.test(source)) {
  const url = new URL(source);
  if (!['127.0.0.1', 'localhost'].includes(url.hostname) || ['3000', '5173'].includes(url.port) || url.pathname !== '/api/docs-json') throw new Error('Chỉ dùng API test riêng tại localhost /api/docs-json');
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!response.ok) throw new Error(`OpenAPI: ${response.status}`);
  schema = await response.json();
} else schema = JSON.parse(fs.readFileSync(source, 'utf8').replace(/^\uFEFF/, ''));
if (!schema.openapi || !schema.paths || !Object.keys(schema.paths).every(path => path.startsWith('/api/v1/'))) throw new Error('Schema API không hợp lệ');
for (const path of Object.keys(schema.paths)) {
  if (/\/auth\/(login|logout|change-password)\/?$/.test(path)) delete schema.paths[path];
}
schema.servers = [{ url: 'https://localhost:8443' }];
// Không cho operation/path riêng ghi đè server local đã khóa.
for (const path of Object.values(schema.paths)) {
  delete path.servers;
  for (const operation of Object.values(path)) if (operation && typeof operation === 'object') delete operation.servers;
}
fs.mkdirSync('output/security-scan-r2', { recursive: true });
fs.writeFileSync('output/security-scan-r2/openapi-staging.json', JSON.stringify(schema));
console.log(`OpenAPI staging: ${Object.keys(schema.paths).length} path, đã bỏ auth mutation`);
