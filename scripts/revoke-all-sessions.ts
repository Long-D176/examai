import { config } from 'dotenv';
import { PrismaClient } from '@prisma/client';
import { confirmSessionRevocation, revokeAllSessions } from '../apps/api/src/shared/revoke-sessions';

async function main() {
  // Không đọc .env hoặc kết nối khi thiếu cờ xác nhận.
  confirmSessionRevocation(process.argv.slice(2));
  config({ quiet: true });
  const db = new PrismaClient();
  try {
    const result = await revokeAllSessions(db);
    console.info(`Đã thu hồi ${result.count} phiên. Người dùng cần đăng nhập lại.`);
  } finally { await db.$disconnect(); }
}
main().catch(() => { console.error('Thu hồi thất bại. Kiểm tra cờ --confirm-revoke-all-sessions và kết nối DB; không ghi credential vào log.'); process.exitCode = 1; });
