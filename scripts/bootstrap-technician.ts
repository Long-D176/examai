import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { hash } from 'argon2';
import { randomBytes } from 'node:crypto';
config({ quiet: true });
async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || process.argv.length !== 3)
    throw new Error('Cách dùng: pnpm exec tsx scripts/bootstrap-technician.ts email');
  const prisma = new PrismaClient();
  try {
    const password = randomBytes(24).toString('base64url');
    await prisma.user.create({ data: { email, displayName: 'Kỹ thuật viên', role: 'TECHNICIAN', passwordHash: await hash(password), mustChangePassword: true } });
    // Chỉ xuất trực tiếp một lần ra terminal; không gửi vào logger hay tệp.
    process.stdout.write('Đã tạo kỹ thuật viên. Lưu mật khẩu trong trình quản lý mật khẩu: ' + password + '\n');
  } finally { await prisma.$disconnect(); }
}
main().catch(() => { process.stderr.write('Không tạo được kỹ thuật viên: kiểm tra tham số, email trùng và kết nối DB.\n'); process.exitCode = 1; });
