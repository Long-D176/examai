/**
 * Thay danh mục học kỳ bằng danh mục cố định (prisma/fixed-semesters.ts).
 *
 *   DATABASE_URL=... pnpm exec tsx scripts/semesters-fixed.ts                          # chạy thử, không ghi
 *   DATABASE_URL=... pnpm exec tsx scripts/semesters-fixed.ts --apply --backup-confirmed
 *
 * - Tạo các học kỳ cố định còn thiếu (giữ nguyên học kỳ cố định đã có, kể cả ngày Admin đã sửa).
 * - Mỗi học kỳ ngoài danh mục: chuyển lớp học phần và kỳ thi sang học kỳ cố định tương ứng rồi xóa.
 *   Học kỳ đích chứa ngày mở sớm nhất của kỳ thi; không có kỳ thi thì chứa ngày bắt đầu đã xác nhận;
 *   còn lại (lịch placeholder) dùng học kỳ chứa ngày chạy script.
 * - Bài làm, điểm, đăng ký học không đổi. Toàn bộ chạy trong một giao dịch và ghi một bản audit.
 */
import { PrismaClient } from '@prisma/client';
import { fixedSemesterAt, fixedSemesters } from '../prisma/fixed-semesters';

async function main() {
  const args = new Set(process.argv.slice(2));
  const apply = args.has('--apply');
  if (apply && !args.has('--backup-confirmed')) throw new Error('--apply cần kèm --backup-confirmed sau khi đã sao lưu database đích');
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL_REQUIRED');
  const database = new URL(process.env.DATABASE_URL).pathname.slice(1);
  const catalog = fixedSemesters();
  const fixedCodes = new Set(catalog.map((item) => item.code));
  const prisma = new PrismaClient();
  try {
    const existing = await prisma.semester.findMany({
      include: {
        courseSections: { select: { id: true, code: true } },
        exams: { select: { id: true, title: true, opensAt: true, closesAt: true }, orderBy: { opensAt: 'asc' } },
      },
      orderBy: { startsAt: 'asc' },
    });
    const existingCodes = new Set(existing.map((item) => item.code));
    const toCreate = catalog.filter((item) => !existingCodes.has(item.code));
    const now = new Date();
    const plan = existing
      .filter((item) => !fixedCodes.has(item.code))
      .map((item) => {
        const anchor = item.exams[0]?.opensAt ?? (item.mappingVerified ? item.startsAt : now);
        const target = fixedSemesterAt(anchor, catalog) ?? fixedSemesterAt(now, catalog);
        if (!target) throw new Error(`Không tìm được học kỳ cố định cho ${item.code}`);
        const outside = item.exams.filter((exam) => exam.opensAt < target.startsAt || exam.opensAt > new Date(target.endsAt.getTime() + 86400000));
        return { item, target, outside };
      });

    console.log(`Database: ${database}`);
    console.log(`Học kỳ cố định: ${catalog.length} (${catalog[0].code} → ${catalog[catalog.length - 1].code}); cần tạo ${toCreate.length}.`);
    for (const { item, target, outside } of plan) {
      console.log(`- ${item.code}: ${item.courseSections.length} lớp, ${item.exams.length} kỳ thi → ${target.code}${outside.length ? ` (CẢNH BÁO ${outside.length} kỳ thi mở ngoài lịch ${target.code})` : ''}`);
    }
    if (!apply) {
      console.log('Chạy thử: chưa ghi gì. Thêm --apply --backup-confirmed để thực hiện.');
      return;
    }

    await prisma.$transaction(async (tx) => {
      if (toCreate.length) await tx.semester.createMany({ data: toCreate.map((item) => ({ ...item, mappingVerified: true })) });
      const targets = new Map((await tx.semester.findMany({ where: { code: { in: [...fixedCodes] } }, select: { id: true, code: true, name: true } })).map((item) => [item.code, item]));
      const moved: Record<string, unknown>[] = [];
      for (const { item, target } of plan) {
        const destination = targets.get(target.code)!;
        // `term` (legacyTerm) là tên học kỳ hiển thị cũ; cập nhật theo học kỳ mới cho thống nhất.
        await tx.courseSection.updateMany({ where: { semesterId: item.id }, data: { semesterId: destination.id, legacyTerm: destination.name } });
        await tx.exam.updateMany({ where: { semesterId: item.id }, data: { semesterId: destination.id } });
        await tx.semester.delete({ where: { id: item.id } });
        moved.push({ from: item.code, fromId: item.id, to: destination.code, sections: item.courseSections.map((section) => section.code), exams: item.exams.map((exam) => exam.id) });
      }
      await tx.auditLog.create({
        data: {
          action: 'Thay danh mục học kỳ cố định',
          entityType: 'Học kỳ',
          diff: { created: toCreate.map((item) => item.code), moved } as object,
        },
      });
    }, { timeout: 60_000 });
    const count = await prisma.semester.count();
    console.log(`Đã áp dụng. Còn ${count} học kỳ.`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error((error as Error).message);
  process.exit(1);
});
