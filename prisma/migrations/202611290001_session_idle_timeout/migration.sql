-- Mốc request gần nhất của phiên, dùng để đăng xuất khi không hoạt động. Phiên đang có được tính từ lúc migrate.
ALTER TABLE "Session" ADD COLUMN "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
