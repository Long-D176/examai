import { PrismaClient } from '@prisma/client';
import { config } from 'dotenv';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createWorker } from './worker';

config({ path: [resolve(process.cwd(), '.env'), resolve(process.cwd(), '../../.env')], quiet: true });

const prisma = new PrismaClient();
const pollMs = Number(process.env.WORKER_POLL_MS ?? 5000);
// Vòng AI hỏi job mới thường xuyên hơn (truy vấn nhận job dùng index, rẻ): giảng viên bấm sinh câu là bắt đầu gần như ngay.
const aiPollMs = Number(process.env.WORKER_AI_POLL_MS ?? 1000);
const worker = createWorker({ prisma });
const logError = (event: string) => (error: unknown) => console.error(JSON.stringify({ event, error: String(error).slice(0, 300) }));

// Healthcheck của container đọc thời điểm sửa file này: chỉ ghi khi vòng chấm bài chạy xong không lỗi.
const heartbeatFile = process.env.WORKER_HEARTBEAT_FILE;
const gradeTick = () =>
  worker.gradeTick()
    .then(() => (heartbeatFile ? writeFile(heartbeatFile, new Date().toISOString()) : undefined))
    .catch(logError('worker_grade_tick_failed'));

// Hai vòng tách biệt: job AI kéo dài vài phút không được làm chậm việc chấm bài quá hạn.
const gradeTimer = setInterval(() => void gradeTick(), pollMs);
const aiTimer = setInterval(() => void worker.aiTick().catch(logError('worker_ai_tick_failed')), aiPollMs);
void gradeTick();
void worker.aiTick().catch(logError('worker_ai_tick_failed'));

async function shutdown() {
  clearInterval(gradeTimer);
  clearInterval(aiTimer);
  await worker.shutdown();
  await prisma.$disconnect();
  process.exit(0);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
console.info(JSON.stringify({ event: 'worker_started', pollMs, aiPollMs, aiProvider: process.env.AI_PROVIDER ?? 'mock' }));
