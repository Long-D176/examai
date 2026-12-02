// Smoke site Admin trên staging local (Caddy → nginx → API, cấu hình production).
// Thông tin Admin thử nghiệm đến qua biến môi trường do staging-verify.ps1 sinh ngẫu nhiên; không in ra.
import https from 'node:https';
import { createHmac } from 'node:crypto';

const email = process.env.STAGING_OWNER_EMAIL;
const password = process.env.STAGING_OWNER_PASSWORD;
const secret = process.env.STAGING_OWNER_SECRET;
if (!email || !password || !secret) throw new Error('Thiếu STAGING_OWNER_* (chạy qua deploy/staging-verify.ps1)');

function call(host, path, { method = 'GET', body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification -- chỉ localhost:8443, chứng chỉ Caddy internal của staging.
    const request = https.request({ hostname: 'localhost', servername: host, port: 8443, path, method, rejectUnauthorized: false, headers: { host: `${host}:8443`, ...headers } }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, robotsTags: response.headersDistinct['x-robots-tag'], body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.setTimeout(45000, () => request.destroy(new Error('Staging timeout')));
    request.on('error', reject);
    request.end(body === undefined ? undefined : JSON.stringify(body));
  });
}
const json = { 'content-type': 'application/json' };
function assert(condition, message) { if (!condition) throw new Error(message); }

function base32Decode(text) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = 0, value = 0; const out = [];
  for (const char of text) { value = (value << 5) | alphabet.indexOf(char); bits += 5; if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 255); } }
  return Buffer.from(out);
}
function totpAt(step) {
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = digest[19] & 15;
  return ((digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).toString().padStart(6, '0');
}
let lastStep = -1;
/** Mã của bước 30 giây chưa dùng; API chặn dùng lại cùng bước nên có thể phải chờ sang bước kế. */
async function freshCode() {
  let step = Math.floor(Date.now() / 30_000);
  if (step <= lastStep) {
    await new Promise((resolve) => setTimeout(resolve, (lastStep + 1) * 30_000 - Date.now() + 500));
    step = Math.floor(Date.now() / 30_000);
  }
  lastStep = step;
  return totpAt(step);
}

const ADMIN = 'admin.localhost';
const APP = 'localhost';

// 1. SPA và header bảo mật của site Admin.
const page = await call(ADMIN, '/');
assert(page.status === 200 && page.body.includes('ExamAI Admin'), 'Site Admin không phục vụ SPA');
assert(page.headers['strict-transport-security'], 'Site Admin thiếu HSTS');
assert(page.robotsTags?.length === 1 && page.robotsTags[0] === 'noindex, nofollow', 'Site Admin phải gửi đúng một X-Robots-Tag: noindex, nofollow');
for (const [host, lines] of [
  [ADMIN, ['User-agent: *', 'Disallow: /']],
  [APP, ['User-agent: *', 'Disallow: /api/', 'Disallow: /admin/', 'Disallow: /lecturer/', 'Disallow: /student/']],
]) {
  const robots = await call(host, '/robots.txt');
  assert(robots.status === 200 && /^text\/plain(?:;|$)/i.test(robots.headers['content-type'] ?? ''), `robots.txt của ${host} phải trả 200 và text/plain`);
  assert(robots.body.trim().split(/\r?\n/).join('\n') === lines.join('\n'), `Nội dung robots.txt của ${host} không đúng`);
}
const csp = String(page.headers['content-security-policy'] ?? '');
assert(csp.includes("script-src 'self'") && !csp.includes('unsafe-inline') && csp.includes("frame-ancestors 'none'"), 'CSP site Admin chưa đạt');

// 2. Ranh giới domain: mỗi site chỉ mở API của mình.
assert((await call(ADMIN, '/api/v1/auth/me')).status === 404, 'Site Admin không được mở API app');
assert((await call(ADMIN, '/api/v1/health/ready')).status === 404, 'Site Admin không được mở API ngoài /owner');
assert((await call(APP, '/api/v1/owner/auth/me')).status === 404, 'Domain chính không được mở API owner');
for (const path of ['/api/v1/OWNER/auth/me', '/api/v1/Owner/auth/me'])
  assert((await call(APP, path)).status === 404, `Domain chính không được mở API owner qua ${path}`);
assert((await call(ADMIN, '/api/v1/owner/auth/me')).status === 401, 'API owner phải đòi đăng nhập');

// 3. Sai endpoint theo vai trò → thông báo chung.
const wrongOwner = await call(ADMIN, '/api/v1/owner/auth/login', { method: 'POST', headers: json, body: { email: 'admin@examai.local', password: 'Demo123!' } });
assert(wrongOwner.status === 401, 'Kỹ thuật viên không được đăng nhập site Admin');
const wrongApp = await call(APP, '/api/v1/auth/login', { method: 'POST', headers: json, body: { email, password } });
assert(wrongApp.status === 401, 'Admin không được đăng nhập app chính');

// 4. Đăng nhập 2 bước, cookie __Host- SameSite=Strict.
const login = await call(ADMIN, '/api/v1/owner/auth/login', { method: 'POST', headers: json, body: { email, password } });
assert(login.status === 201 && !login.headers['set-cookie'], 'Bước mật khẩu phải chỉ trả challenge');
const { challenge } = JSON.parse(login.body);
const verify = await call(ADMIN, '/api/v1/owner/auth/verify', { method: 'POST', headers: json, body: { challenge, code: await freshCode() } });
assert(verify.status === 201, `Xác thực TOTP thất bại (${verify.status})`);
const setCookies = verify.headers['set-cookie'] ?? [];
const session = setCookies.find((c) => c.startsWith('__Host-examai_owner_session='));
const csrfCookie = setCookies.find((c) => c.startsWith('__Host-examai_owner_csrf='));
assert(session && /; Secure/i.test(session) && /; HttpOnly/i.test(session) && /; SameSite=Strict/i.test(session) && /; Path=\//i.test(session) && !/; Domain=/i.test(session), 'Cookie phiên owner chưa đạt');
assert(csrfCookie && !/; HttpOnly/i.test(csrfCookie) && /; SameSite=Strict/i.test(csrfCookie), 'Cookie CSRF owner chưa đạt');
const cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
const csrf = JSON.parse(verify.body).csrfToken;
const auth = { ...json, cookie, 'x-csrf-token': csrf };
assert((await call(ADMIN, '/api/v1/owner/auth/me', { headers: { cookie } })).status === 200, 'Phiên owner không dùng được');

// 5. Cookie owner không mở được API app (kể cả đổi tên cookie).
const ownerToken = session.split(';')[0].split('=')[1];
assert((await call(APP, '/api/v1/auth/me', { headers: { cookie: `__Host-examai_session=${ownerToken}` } })).status === 401, 'Phiên owner không được dùng ở app');

// 6. Tạo giảng viên, xem trước và đổi thành kỹ thuật viên.
const target = `staging-lecturer-${Date.now()}@test.local`;
const created = await call(ADMIN, '/api/v1/owner/users', { method: 'POST', headers: auth, body: { email: target, displayName: 'Giảng viên staging', role: 'LECTURER', password: 'Staging-Temp-123' } });
assert(created.status === 201, `Tạo tài khoản thất bại (${created.status})`);
const user = JSON.parse(created.body);
assert((await call(ADMIN, '/api/v1/owner/users', { method: 'POST', headers: { ...json, cookie }, body: { email: `x-${target}`, displayName: 'x x', role: 'STUDENT', password: 'Staging-Temp-123' } })).status === 403, 'Thiếu CSRF phải bị từ chối');
const preview = await call(ADMIN, `/api/v1/owner/users/${user.id}/role-change/preview`, { method: 'POST', headers: auth, body: { targetRole: 'TECHNICIAN' } });
assert(preview.status === 201 && JSON.parse(preview.body).canProceed === true, 'Xem trước đổi vai trò chưa đạt');
const changed = await call(ADMIN, `/api/v1/owner/users/${user.id}/role-change`, { method: 'POST', headers: auth, body: { targetRole: 'TECHNICIAN', reason: 'Smoke staging', expectedUpdatedAt: JSON.parse(preview.body).user.updatedAt, totpCode: await freshCode() } });
assert(changed.status === 201 && JSON.parse(changed.body).user.role === 'TECHNICIAN', `Đổi vai trò thất bại (${changed.status})`);

console.log('Staging site Admin: SPA/CSP/HSTS, ranh giới domain, đăng nhập TOTP, cookie __Host- Strict, tạo tài khoản, CSRF, đổi vai trò đạt.');
