import { expect, test } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { login } from './helpers';

test('tên môn chuẩn hóa không trùng và nhật ký lưu mã yêu cầu của mỗi thao tác', async ({ page }) => {
  const db = new PrismaClient();
  const mark = Date.now().toString();
  const codes = [`MH-A-${mark}`, `MH-B-${mark}`, `MH-C-${mark}`];
  try {
    await login(page, 'admin@examai.local');
    const csrf = (await page.context().cookies()).find(({ name }) => name.endsWith('examai_csrf'))?.value;
    expect(csrf).toBeTruthy();
    const requests = await Promise.all(codes.slice(0, 2).map((code, index) => page.request.post('/api/v1/subjects', {
      headers: { 'x-csrf-token': csrf!, 'x-request-id': `mon-${index}-${mark}` },
      data: { code, name: index ? `  KY\u0303   THUẬT  ${mark} ` : `Kỹ thuật ${mark}` },
    })));
    expect(requests.map((response) => response.status()).sort((a, b) => a - b)).toEqual([201, 409]);
    const winner = requests.find((response) => response.status() === 201)!;
    const subject = await winner.json() as { id: string; updatedAt: string };
    const requestId = winner.headers()['x-request-id'];
    const audit = await page.request.get(`/api/v1/audit?search=${requestId}`);
    expect(await audit.json()).toMatchObject({ items: [{ requestId, entityId: subject.id, action: 'Tạo môn học' }] });
    await page.goto(`/admin/audit-logs?search=${requestId}`);
    await expect(page.getByText(requestId, { exact: true })).toBeVisible();
    const second = await page.request.post('/api/v1/subjects', { headers: { 'x-csrf-token': csrf! }, data: { code: codes[2], name: `Môn khác ${mark}` } });
    expect(second.status()).toBe(201);
    expect(second.headers()['x-request-id']).toMatch(/^[0-9a-f-]+$/u);
    const other = await second.json() as { id: string; updatedAt: string };
    expect((await page.request.patch(`/api/v1/subjects/${other.id}`, {
      headers: { 'x-csrf-token': csrf! }, data: { code: codes[2], name: `Kỹ thuật ${mark}`, expectedUpdatedAt: other.updatedAt },
    })).status()).toBe(409);
  } finally {
    const created = await db.subject.findMany({ where: { code: { in: codes } }, select: { id: true } });
    await db.auditLog.deleteMany({ where: { entityId: { in: created.map(({ id }) => id) } } });
    await db.subject.deleteMany({ where: { code: { in: codes } } });
    await db.$disconnect();
  }
});

test('phân trang báo cáo và tải Excel theo bộ lọc', async ({ page }) => {
  const db = new PrismaClient();
  const section = await db.courseSection.findUniqueOrThrow({ where: { code: 'DEMO-CS-01' } });
  const prefix = `Báo cáo phân trang ${Date.now()}`;
  try {
    await db.exam.createMany({ data: Array.from({ length: 21 }, (_, index) => ({
      title: `${prefix} ${index}`, creatorId: section.lecturerId, subjectId: section.subjectId, semesterId: section.semesterId,
      status: 'CLOSED', opensAt: new Date(Date.now() - 3_600_000), closesAt: new Date(), durationSeconds: 3600,
    })) });
    await login(page, 'admin@examai.local');
    await page.goto(`/admin/reports?search=${encodeURIComponent(prefix)}`);
    const list = page.getByRole('region', { name: 'Danh sách kỳ thi khớp bộ lọc' });
    await expect(list.getByRole('link', { name: /Xem báo cáo/u })).toHaveCount(20);
    await page.getByRole('button', { name: 'Trang sau' }).click();
    await expect(list.getByRole('link', { name: /Xem báo cáo/u })).toHaveCount(1);
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Xuất Excel' }).click();
    expect((await download).suggestedFilename()).toBe('bao-cao-ket-qua.xlsx');
    const exported = await page.request.get(`/api/v1/admin/reports/exams/export?search=${encodeURIComponent(prefix)}`);
    expect(exported.status()).toBe(200);
    expect(exported.headers()['content-type']).toContain('spreadsheetml.sheet');
    expect((await exported.body()).subarray(0, 2).toString()).toBe('PK');
  } finally {
    await db.exam.deleteMany({ where: { title: { startsWith: prefix } } });
    await db.$disconnect();
  }
});
