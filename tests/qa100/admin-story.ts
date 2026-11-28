import { expect, type APIRequestContext } from '@playwright/test';
import { authenticate, prefix, password, userPassword } from './helpers';
import { activateCreatedUser } from '../first-password';

// All fixtures are created through the protected HTTP API, never by inserting DB rows.
export async function adminStory(request: APIRequestContext, tag: string) {
  const actor = await authenticate(request);
  const headers = actor.headers;
  const stamp = `${tag}-${Date.now()}`;
  async function post(path: string, data: object) {
    const response = await request.post(`${prefix}/${path}`, { headers, data });
    expect(response.status(), path).toBe(201);
    const result = await response.json();
    if (path === 'users') {
      const account = data as { email: string; password: string };
      await activateCreatedUser(request, account.email, account.password, userPassword);
      Object.assign(headers, (await authenticate(request)).headers);
    }
    return result;
  }
  const groups = [];
  for (let n = 0; n < 2; n++) groups.push(await post('admin/administrative-classes', { code: `${stamp}-HC${n}`, name: `Lớp hành chính QA ${n}` }));
  const lecturer = await post('users', { email: `${stamp}-gv@test.local`, displayName: `Giảng viên ${stamp}`, role: 'LECTURER', password: `${password}Initial` });
  const students = [];
  for (let n = 0; n < 4; n++) students.push(await post('users', { email: `${stamp}-sv${n}@test.local`, displayName: `Sinh viên ${stamp} ${n}`, role: 'STUDENT', password: `${password}Initial`, studentCode: `${stamp}-SV${n}`, administrativeClassId: groups[n % 2].id }));
  const subject = await post('subjects', { code: `${stamp}-MON`, name: `Môn học ${stamp}` });
  const semesters = await (await request.get(`${prefix}/semesters`)).json();
  const semester = semesters.items.find((s: { code: string }) => s.code === 'HK1-2026-2027');
  return { headers, stamp, post, groups, lecturer, students, subject, semester };
}
