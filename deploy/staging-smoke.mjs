import https from 'node:https';
import { createRequire } from 'node:module';
const req = createRequire(new URL('../apps/api/package.json', import.meta.url));
function call(path, { method = 'GET', body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification -- chỉ localhost:8443, chứng chỉ Caddy internal của staging.
    const request = https.request({ hostname: 'localhost', port: 8443, path, method, rejectUnauthorized: false, headers }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, rawHeaders: response.rawHeaders, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.setTimeout(45000, () => request.destroy(new Error('Staging timeout')));
    request.on('error', reject); request.end(body);
  });
}
function assert(condition, message) { if (!condition) throw new Error(message); }
assert((await call('/api/docs')).status === 404, 'Swagger chưa tắt');
const ready = await call('/api/v1/health/ready');
assert(ready.status === 200 && ready.headers['strict-transport-security'], 'Ready/HSTS chưa đạt');
assert(ready.rawHeaders.filter((name, i) => i % 2 === 0 && name.toLowerCase() === 'strict-transport-security').length === 1, 'HSTS phải có đúng một header từ Caddy');
const login = await call('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'lecturer@examai.local', password: 'Demo123!' }) });
assert(login.status === 201, 'Đăng nhập demo staging thất bại');
const cookies = login.headers['set-cookie'] ?? [];
assert(cookies.some(c => /^__Host-examai_session=/.test(c) && /; Secure/i.test(c) && /; HttpOnly/i.test(c) && /; Path=\//i.test(c) && !/; Domain=/i.test(c)), 'Cookie session chưa đạt');
const token = JSON.parse(login.body).csrfToken;
const cookie = cookies.map(c => c.split(';')[0]).join('; ');
const PDF = req('pdfkit'); const doc = new PDF(); const chunks = [];
const data = new Promise(resolve => { doc.on('data', c => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); });
doc.text('Synthetic staging upload test'); doc.end();
const pdf = await data;
const padded = Buffer.concat([pdf, Buffer.alloc(5 * 1024 * 1024 - pdf.length, 32)]);
const boundary = 'ExamAIStagingBoundary';
const upload = Buffer.concat([Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="synthetic-5mb.pdf"\r\nContent-Type: application/pdf\r\n\r\n`), padded, Buffer.from(`\r\n--${boundary}--\r\n`)]);
const result = await call('/api/v1/knowledge/documents', { method: 'POST', headers: { cookie, 'x-csrf-token': token, 'content-type': `multipart/form-data; boundary=${boundary}`, 'content-length': String(upload.length) }, body: upload });
assert(result.status === 201, 'Upload PDF 5 MiB qua proxy chưa đạt');
console.log('Staging: ready/HSTS/Swagger/cookie/upload 5 MiB đạt; chứng chỉ internal chỉ dùng local.');
