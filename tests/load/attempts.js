import http from 'k6/http';
import { check, sleep } from 'k6';
export const options = { scenarios: { autosave: { executor: 'constant-vus', vus: 100, duration: '2m' } }, thresholds: { http_req_failed: ['rate<0.01'], 'http_req_duration{operation:save}': ['p(95)<1000'], 'http_req_duration{operation:submit}': ['p(95)<2000'] } };
const base = __ENV.API_ORIGIN || 'http://localhost:3000/api/v1';
export default function () {
  if (!__ENV.SESSION_COOKIE || !__ENV.CSRF_TOKEN || !__ENV.ATTEMPT_ID || !__ENV.ATTEMPT_QUESTION_ID || !__ENV.OPTION_ID) throw new Error('Cần cấu hình fixture load test riêng');
  const headers = { Cookie: `examai_session=${__ENV.SESSION_COOKIE}; examai_csrf=${__ENV.CSRF_TOKEN}`, 'x-csrf-token': __ENV.CSRF_TOKEN, 'content-type': 'application/json' };
  const response = http.put(`${base}/attempts/${__ENV.ATTEMPT_ID}/answers/${__ENV.ATTEMPT_QUESTION_ID}`, JSON.stringify({ selected_option_id: __ENV.OPTION_ID, revision: Number(__ENV.REVISION || 1), flagged: false }), { headers, tags: { operation: 'save' } });
  check(response, { 'save accepted or revision conflict': (r) => r.status === 200 || r.status === 409 }); sleep(10);
}
