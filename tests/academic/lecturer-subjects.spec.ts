import { test, expect } from '@playwright/test';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { login, openAccount } from '../e2e/helpers';
import { createLecturerWithSubjects, importLecturerSubjects } from '../e2e/lecturer-subjects';

const db = new PrismaClient();
const tag = `ls-web-${Date.now().toString(36)}`;
const password = 'SubjectAdmin123!';
let technicianId = '';
const subjects: { id: string; code: string; name: string }[] = [];
test.beforeAll(async () => {
  if (!new URL(process.env.DATABASE_URL ?? '').pathname.endsWith('_test')) throw new Error('Only *_test databases');
  const technician = await db.user.create({ data: { email: `${tag}@test.local`, displayName: tag, role: 'TECHNICIAN', passwordHash: await hash(password) } });
  technicianId = technician.id;
  for (let i = 0; i < 3; i++) subjects.push(await db.subject.create({ data: { code: `${tag}-${i}`, name: i ? `Tên môn trùng ${tag}` : `Cơ sở dữ liệu ${tag}` } }));
});
test.afterAll(async () => {
  const users = await db.user.findMany({ where: { email: { contains: tag } }, select: { id: true } });
  const ids = users.map(user => user.id);
  await db.auditLog.deleteMany({ where: { OR: [{ actorId: { in: ids } }, { entityId: { in: ids } }] } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.subject.deleteMany({ where: { id: { in: subjects.map(s => s.id) } } });
  await db.$disconnect();
});
for (const reduced of [false, true]) test(`môn phụ trách: tạo tay và nhập Excel${reduced ? ' với reduced motion' : ''}`, async ({ page }) => {
  await page.emulateMedia({ reducedMotion: reduced ? 'reduce' : 'no-preference' });
  await login(page, `${tag}@test.local`, password);
  await page.goto('/admin/users');
  const manualEmail = `manual-${reduced}-${tag}@test.local`;
  await createLecturerWithSubjects(page, false, manualEmail, subjects, !reduced);
  await openAccount(page, manualEmail);
  await page.getByRole('button', { name: 'Phân công môn', exact: true }).click();
  const assignment = page.getByRole('dialog');
  await expect(assignment.getByRole('checkbox', { checked: true })).toHaveCount(2);
  for (const subject of subjects.slice(0, 2)) await expect(assignment.locator(`input[value="${subject.id}"]`)).toBeChecked();
  await assignment.getByRole('button', { name: 'Hủy', exact: true }).click();
  await importLecturerSubjects(page, false, `import-${reduced}-${tag}@test.local`, subjects, !reduced);
  const lecturer = await db.user.findUniqueOrThrow({ where: { email: `import-${reduced}-${tag}@test.local` } });
  expect(await db.lecturerSubject.findMany({ where: { lecturerId: lecturer.id }, select: { subjectId: true } })).toEqual([{ subjectId: subjects[1].id }]);
  expect(technicianId).toBeTruthy();
});
