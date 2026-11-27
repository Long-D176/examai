import { test, expect } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { fixedSemesterAt, fixedSemesters } from '../../prisma/fixed-semesters';

test('admin: pagination, restricted exams, safe password reset and audit', async ({ request }) => {
  const login = await request.post('/api/v1/auth/login', {
    data: { email: 'admin@examai.local', password: 'Demo123!' },
  });
  expect(login.ok()).toBeTruthy();
  const auth = await login.json();
  const headers = { 'x-csrf-token': auth.csrfToken };
  // Admin tổ chức kỳ thi tập trung: /exams chỉ trả kỳ thi do chính Admin tạo, không lộ kỳ thi của giảng viên.
  const ownExams = await request.get('/api/v1/exams');
  expect(ownExams.ok()).toBeTruthy();
  for (const exam of (await ownExams.json()).items) expect(exam.creator.id).toBe(auth.user.id);
  expect((await request.get('/api/v1/admin/dashboard')).ok()).toBeTruthy();
  const live = await request.get('/api/v1/admin/live-exams');
  expect(live.ok()).toBeTruthy();
  expect(await live.text()).not.toMatch(/isCorrect|explanation|passwordHash|selections/);
  const page = await (await request.get('/api/v1/users?pageSize=1')).json();
  expect(page.items).toHaveLength(1);
  expect(page.pagination.total).toBeGreaterThan(1);
  expect(JSON.stringify(page)).not.toMatch(/passwordHash|tokenHash/);
  const prisma = new PrismaClient();
  let id = '';
  try {
    // Sau tách vai trò, kỹ thuật viên không sửa được tài khoản kỹ thuật viên/Admin nào, kể cả tự khóa mình (403).
    const denied = await request.patch(`/api/v1/users/${auth.user.id}`, {
      headers,
      data: { status: 'LOCKED' },
    });
    expect(denied.status()).toBe(403);
    const email = `admin-ui-test-${Date.now()}@examai.test`;
    const created = await request.post('/api/v1/users', {
      headers,
      data: { email, displayName: 'Admin UI fixture', role: 'STUDENT', password: 'Fixture123!' },
    });
    expect(created.ok()).toBeTruthy();
    id = (await created.json()).id;
    const wrong = await request.post(`/api/v1/users/${id}/reset-password`, {
      headers,
      data: { currentPassword: 'Incorrect!', newPassword: 'Changed123!' },
    });
    expect(wrong.status()).toBe(401);
    const reset = await request.post(`/api/v1/users/${id}/reset-password`, {
      headers,
      data: { currentPassword: 'Demo123!', newPassword: 'Changed123!' },
    });
    expect(reset.ok()).toBeTruthy();
    expect(await reset.json()).toEqual({ success: true });
    const locked = await request.patch(`/api/v1/users/${id}`, {
      headers,
      data: { status: 'LOCKED' },
    });
    expect(locked.ok()).toBeTruthy();
    const audit = await prisma.auditLog.findMany({ where: { entityId: id } });
    expect(audit.map((item) => item.action)).toContain('Đặt lại mật khẩu');
    expect(audit.map((item) => item.action)).toContain('Khóa tài khoản');
    expect(JSON.stringify(audit)).not.toMatch(/Fixture123|Changed123|Demo123|passwordHash/);
  } finally {
    if (id) {
      await prisma.auditLog.deleteMany({ where: { entityId: id } });
      await prisma.user.delete({ where: { id } });
    }
    await prisma.$disconnect();
  }
});

test('admin: subject topics are stored independently of question authoring', async ({
  request,
}) => {
  const auth = await (
    await request.post('/api/v1/auth/login', {
      data: { email: 'admin@examai.local', password: 'Demo123!' },
    })
  ).json();
  const headers = { 'x-csrf-token': auth.csrfToken };
  const prisma = new PrismaClient();
  let id = '';
  let topicId = '';
  try {
    const created = await request.post('/api/v1/subjects', {
      headers,
      data: { code: `TECHNICIAN-${Date.now()}`, name: 'Admin topics fixture' },
    });
    expect(created.ok()).toBeTruthy();
    id = (await created.json()).id;
    const topic = await request.post(`/api/v1/subjects/${id}/topics`, {
      headers,
      data: { name: 'Chủ đề kiểm thử' },
    });
    expect(topic.ok()).toBeTruthy();
    topicId = (await topic.json()).id;
    const subjects = await (await request.get('/api/v1/subjects')).json();
    expect(subjects.items.find((item: { id: string }) => item.id === id).topics).toHaveLength(1);
    expect(await prisma.question.count({ where: { subjectId: id } })).toBe(0);
  } finally {
    if (id) {
      await prisma.auditLog.deleteMany({ where: { entityId: { in: [id, topicId] } } });
      await prisma.subject.delete({ where: { id } });
    }
    await prisma.$disconnect();
  }
});

test('admin: restructured catalog, account profile, exam paging and audit filters', async ({ request }) => {
  const auth = await (
    await request.post('/api/v1/auth/login', { data: { email: 'admin@examai.local', password: 'Demo123!' } })
  ).json();
  const headers = { 'x-csrf-token': auth.csrfToken };
  const prisma = new PrismaClient();
  const stamp = Date.now().toString();
  let subjectId = '';
  let groupId = '';
  let studentId = '';
  let topicId = '';
  try {
    // Chủ đề: sửa và xóa.
    subjectId = (await (await request.post('/api/v1/subjects', { headers, data: { code: `RS-${stamp}`, name: 'Restructure fixture' } })).json()).id;
    const topic = await (await request.post(`/api/v1/subjects/${subjectId}/topics`, { headers, data: { name: 'Chủ đề A' } })).json();
    topicId = topic.id;
    const renamed = await request.patch(`/api/v1/subjects/${subjectId}/topics/${topic.id}`, { headers, data: { name: 'Chủ đề B' } });
    expect(renamed.ok()).toBeTruthy();
    expect((await renamed.json()).name).toBe('Chủ đề B');
    expect((await request.delete(`/api/v1/subjects/${subjectId}/topics/${topic.id}`, { headers })).ok()).toBeTruthy();
    expect(await prisma.subjectTopic.count({ where: { subjectId } })).toBe(0);
    expect((await request.delete(`/api/v1/subjects/${subjectId}/topics/${topic.id}`, { headers })).status()).toBe(404);

    // Tạo sinh viên kèm hồ sơ; danh sách sinh viên theo lớp hành chính.
    groupId = (await (await request.post('/api/v1/admin/administrative-classes', { headers, data: { code: `RSG-${stamp}`, name: 'Lớp kiểm thử' } })).json()).id;
    const renamedGroup = await request.patch(`/api/v1/admin/administrative-classes/${groupId}`, { headers, data: { code: `RSG-${stamp}`, name: 'Lớp kiểm thử đã sửa' } });
    expect(renamedGroup.ok()).toBeTruthy();
    const lecturerWithCode = await request.post('/api/v1/users', { headers, data: { email: `rs-lecturer-${stamp}@examai.test`, displayName: 'Không hợp lệ', role: 'LECTURER', password: 'Fixture123!', studentCode: `X${stamp}` } });
    expect(lecturerWithCode.status()).toBe(400);
    const created = await request.post('/api/v1/users', { headers, data: { email: `rs-student-${stamp}@examai.test`, displayName: 'SV tái cấu trúc', role: 'STUDENT', password: 'Fixture123!', studentCode: `rs${stamp}`, administrativeClassId: groupId } });
    expect(created.ok()).toBeTruthy();
    studentId = (await created.json()).id;
    const roster = await (await request.get(`/api/v1/admin/administrative-classes/${groupId}/students?search=rs-student`)).json();
    expect(roster.class.name).toBe('Lớp kiểm thử đã sửa');
    expect(roster.items).toEqual([expect.objectContaining({ id: studentId, studentCode: `RS${stamp}` })]);
    expect(JSON.stringify(roster)).not.toMatch(/passwordHash/);

    // Kỳ thi: phân trang và lọc trạng thái phía server.
    const examPage = await (await request.get('/api/v1/admin/exam-management?pageSize=2&status=DRAFT')).json();
    expect(examPage.items.length).toBeLessThanOrEqual(2);
    expect(examPage.pagination).toMatchObject({ page: 1, pageSize: 2 });
    for (const exam of examPage.items) expect(exam.status).toBe('DRAFT');
    expect((await request.get('/api/v1/admin/exam-management?status=BOGUS')).status()).toBe(400);

    // Nhật ký: phân trang, lọc hoạt động và ngày, danh sách hoạt động.
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    const logs = await (await request.get(`/api/v1/audit?action=${encodeURIComponent('Xóa chủ đề')}&from=${today}&to=${today}&pageSize=5`)).json();
    expect(logs.pagination.pageSize).toBe(5);
    expect(logs.actions).toContain('Xóa chủ đề');
    expect(logs.items.some((item: { entityId: string }) => item.entityId === topic.id)).toBe(true);
    for (const item of logs.items) expect(item.action).toBe('Xóa chủ đề');
    expect((await request.get('/api/v1/audit?from=2026-13-40')).status()).toBe(400);
  } finally {
    if (studentId) {
      await prisma.auditLog.deleteMany({ where: { entityId: studentId } });
      await prisma.studentProfile.deleteMany({ where: { userId: studentId } });
      await prisma.user.delete({ where: { id: studentId } });
    }
    if (groupId) {
      await prisma.auditLog.deleteMany({ where: { entityId: groupId } });
      await prisma.administrativeClass.delete({ where: { id: groupId } });
    }
    if (subjectId) {
      await prisma.auditLog.deleteMany({ where: { entityId: { in: [subjectId, topicId].filter(Boolean) } } });
      await prisma.subject.delete({ where: { id: subjectId } });
    }
    await prisma.$disconnect();
  }
});

test('fixed semester catalog: HK1, HK2 and summer for 2026-2027 through 2036-2037 without gaps', async () => {
  const items = fixedSemesters();
  expect(items).toHaveLength(33);
  expect(new Set(items.map((item) => item.code)).size).toBe(33);
  expect(items[0]).toMatchObject({ code: 'HK1-2026-2027', academicYear: '2026-2027', startsAt: new Date('2026-09-01T00:00:00Z'), endsAt: new Date('2027-01-15T00:00:00Z') });
  expect(items[1]).toMatchObject({ code: 'HK2-2026-2027', startsAt: new Date('2027-01-16T00:00:00Z'), endsAt: new Date('2027-05-31T00:00:00Z') });
  expect(items[2]).toMatchObject({ code: 'HE-2026-2027', name: 'Học kỳ hè - 2026-2027', startsAt: new Date('2027-06-01T00:00:00Z'), endsAt: new Date('2027-08-31T00:00:00Z') });
  expect(items.at(-1)).toMatchObject({ code: 'HE-2036-2037', endsAt: new Date('2037-08-31T00:00:00Z') });
  // Liên tục: học kỳ sau bắt đầu đúng ngày kế tiếp ngày kết thúc học kỳ trước.
  for (let index = 1; index < items.length; index++) expect(items[index].startsAt.getTime() - items[index - 1].endsAt.getTime()).toBe(86400000);
  expect(fixedSemesterAt(new Date('2026-11-17T16:17:38Z'))?.code).toBe('HK1-2026-2027');
  expect(fixedSemesterAt(new Date('2027-01-15T12:00:00Z'))?.code).toBe('HK1-2026-2027');
  expect(fixedSemesterAt(new Date('2026-08-31T00:00:00Z'))).toBeUndefined();
});
