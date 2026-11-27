/**
 * Tách 2 môn gom chung từ bộ dữ liệu thu thập thành các môn đúng nội dung (D114).
 *
 *   Computer Science (COLLECTED-COMPUTER-SCIENCE)  → đổi thành "Cơ sở dữ liệu" (CSDL)
 *                                                   + môn mới "Hệ điều hành" (HDH)
 *   AI / ML / DS (COLLECTED-AI-MACHINE-LEARNING-…)  → đổi thành "Học sâu & Thị giác máy tính" (DL-CV)
 *                                                   + môn mới "Học máy cơ bản" (ML-CB), "Xử lý ngôn ngữ tự nhiên" (NLP)
 *
 * Môn cũ được đổi tên (không xóa) để lớp học phần, kỳ thi và phân công giảng viên giữ nguyên.
 * Câu đã nằm trong đề (ExamSelection/ExamQuestion) không chuyển. Giảng viên của môn cũ được phân công thêm môn mới.
 *
 * Chạy thử:  pnpm --dir apps/api exec tsx ../../scripts/split-collected-subjects.ts
 * Ghi thật:  … --apply   (sao lưu DB trước)
 */
import { PrismaClient } from '@prisma/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const apply = process.argv.includes('--apply');
const prisma = new PrismaClient();

const OLD_CS = 'COLLECTED-COMPUTER-SCIENCE';
const OLD_AI = 'COLLECTED-AI-MACHINE-LEARNING-DATA-SCIENCE';
const SUBJECTS = {
  CSDL: 'Cơ sở dữ liệu',
  HDH: 'Hệ điều hành',
  'DL-CV': 'Học sâu & Thị giác máy tính',
  'ML-CB': 'Học máy cơ bản',
  NLP: 'Xử lý ngôn ngữ tự nhiên',
} as const;
type Code = keyof typeof SUBJECTS;

const score = (text: string, patterns: RegExp[]) =>
  patterns.reduce((n, p) => n + (text.match(p)?.length ?? 0), 0);
const g = (s: string) => new RegExp(s, 'giu');

const OS = [
  'hệ điều hành', 'tiến trình', 'tiểu trình', 'luồng', 'thread', 'deadlock', 'bế tắc', 'điều phối',
  'lập lịch', 'phân trang', 'phân đoạn', 'bộ nhớ ảo', 'đổi trang', 'thay trang', 'trang nhớ', 'khung trang',
  '(?<![\\p{L}])trang(?![\\p{L}])', 'semaphore', 'đoạn găng', 'miền găng', 'hệ thống (tệp|file)',
  'thư mục', 'cấp phát', 'đĩa', 'điều độ', 'lời gọi hệ thống', 'system call', 'ngắt', '\\bdma\\b',
  'kernel', 'mutex', 'đồng bộ', '\\bcpu\\b', 'thanh ghi', 'bộ nhớ đệm', '\\bcache\\b', '\\balu\\b',
  '\\bram\\b', '\\brom\\b', '\\bssd\\b', 'bộ nhớ chính', 'phần cứng', 'vào ra', 'nhập xuất', '\\bi/o\\b',
  '\\blru\\b', '\\bfifo\\b', 'clock', 'đa chương', 'chia sẻ thời gian', 'máy ảo', 'điện toán đám mây', 'kiến trúc máy tính',
  '\bbytes?\b', 'bộ nhớ', 'hệ thống máy tính', 'vi nhân', 'spooling', 'bộ xử lý', 'đa xử lý', 'đa nhiệm',
].map(g);
const DB = [
  'cơ sở dữ liệu', '\\bcsdl\\b', '\\bsql\\b', '\\bselect\\b', 'truy vấn', 'khóa (chính|ngoại|dự tuyển)',
  'siêu khóa', 'chuẩn hóa', 'dạng chuẩn', '\\b[1-5]nf\\b', '\\bbcnf\\b', 'phụ thuộc hàm', 'bao đóng',
  'phủ tối thiểu', 'phép tách', 'phân rã', 'lược đồ', 'quan hệ', 'thực thể', '\\berd?\\b', '\\bdbms\\b',
  'hệ quản trị', 'bản ghi', 'thuộc tính', 'giao tác', 'giao dịch', '\\bacid\\b', 'dị thường',
  'mô hình dữ liệu', 'Ω', 'phép (hợp|giao|chiếu|chọn|kết nối|trừ)', 'nosql', 'toàn vẹn', 'dư thừa',
].map(g);

const NLP = [
  'token', 'ngôn ngữ', 'văn bản', 'từ vựng', 'seq2seq', 'language model', 'dịch máy', '\\bgpt', 'nanogpt',
  '\\bbert', 'word', 'sentiment', 'cảm xúc', '\\bate\\b', '\\batsc\\b', 'temperature', 'top-[pk]',
  'sampling', 'sinh văn bản', 'n-gram', '\\bllm', 'prompt', '\\bgru\\b', 'logits', 'vocab',
].map(g);
const CV = [
  'ảnh', 'yolo', 'u-?net', 'tích chập', 'convolution', 'conv2d', 'depthwise', 'feature map', 'pixel',
  'detect', 'phát hiện', 'bounding', 'segmentation', '\\bcnn\\b', 'resnet', '\\bvgg', 'pooling',
  'transvg', 'grounding', 'anchor', 'khung hình', 'kernel',
].map(g);
const ML = [
  'hồi quy', 'regression', 'logistic', 'gradient descent', 'dataframe', 'pandas', 'k-means', 'cây quyết định',
  'phân cụm', '\\bmse\\b', 'nội suy', 'interpolation', '\\brfm\\b', 'join', 'statistical', 'thống kê',
  'nơ-ron đơn giản', 'epoch', 'bias', 'đạo hàm',
].map(g);
const MODULE: Record<string, Code> = {
  Module_3A: 'ML-CB', Module_3B: 'ML-CB', Module_5: 'ML-CB', Module_6: 'ML-CB', Module_11: 'ML-CB',
  Module_4: 'DL-CV', Module_7: 'DL-CV', Module_8: 'DL-CV', Module_9: 'DL-CV', Module_12: 'DL-CV', Module_14: 'DL-CV',
  Module_10: 'NLP', Module_13: 'NLP', Quizzes: 'NLP',
};

function classifyCs(text: string): Code {
  return score(text, OS) > score(text, DB) ? 'HDH' : 'CSDL';
}
function classifyAi(text: string, module: string | undefined): Code {
  const s: [Code, number][] = [['NLP', score(text, NLP)], ['DL-CV', score(text, CV)], ['ML-CB', score(text, ML)]];
  s.sort((a, b) => b[1] - a[1]);
  if (s[0][1] > 0 && s[0][1] > s[1][1]) return s[0][0];
  return (module && MODULE[module]) || 'DL-CV';
}

async function main() {
  const url = process.env.DATABASE_URL ?? '';
  console.log(`DB: ${new URL(url).pathname.slice(1)} · ${apply ? 'GHI THẬT' : 'chạy thử'}`);
  const topics = new Map<string, string>();
  for (const line of readFileSync(resolve(__dirname, '../data/mcq_unified.jsonl'), 'utf8').split('\n'))
    if (line.trim()) {
      const r = JSON.parse(line) as { id: string; topic?: string };
      topics.set(r.id, r.topic ?? '');
    }
  const old = await prisma.subject.findMany({ where: { code: { in: [OLD_CS, OLD_AI] } } });
  const cs = old.find((s) => s.code === OLD_CS);
  const ai = old.find((s) => s.code === OLD_AI);
  if (!cs || !ai) throw new Error('Không thấy môn gốc (đã tách rồi?)');
  const taken = await prisma.subject.findMany({ where: { code: { in: Object.keys(SUBJECTS) } } });
  if (taken.length) throw new Error(`Mã đã tồn tại: ${taken.map((s) => s.code).join(', ')}`);

  const questions = await prisma.question.findMany({
    where: { subjectId: { in: [cs.id, ai.id] } },
    select: {
      id: true, subjectId: true, content: true, context: true, source: true, externalId: true,
      options: { select: { content: true } },
      _count: { select: { examSelections: true } },
    },
  });
  const snapshotted = new Set(
    (await prisma.examQuestion.findMany({
      where: { originalQuestionId: { in: questions.map((q) => q.id) } },
      select: { originalQuestionId: true },
    })).map((r) => r.originalQuestionId),
  );
  const plan = new Map<Code, string[]>();
  const kept: string[] = [];
  const samples = new Map<Code, string[]>();
  for (const q of questions) {
    const text = `${q.content} ${q.options.map((o) => o.content).join(' ')} ${q.context ?? ''}`.toLowerCase();
    const fromCs = q.subjectId === cs.id;
    const target = fromCs ? classifyCs(text) : classifyAi(text, q.externalId ? topics.get(q.externalId) : undefined);
    const stays = target === (fromCs ? 'CSDL' : 'DL-CV');
    if (!stays && (q._count.examSelections || snapshotted.has(q.id))) { kept.push(q.id); continue; }
    if (!stays && !q.source.includes('/')) { kept.push(q.id); continue; } // câu tự soạn/AI sinh: để giảng viên tự chuyển
    plan.set(target, [...(plan.get(target) ?? []), q.id]);
    const list = samples.get(target) ?? [];
    if (list.length < 6 && Math.random() < 0.08) list.push(q.content.slice(0, 95));
    samples.set(target, list);
  }
  for (const code of Object.keys(SUBJECTS) as Code[])
    console.log(`${code.padEnd(6)} ${String(plan.get(code)?.length ?? 0).padStart(4)}  ${SUBJECTS[code]}`);
  console.log(`Giữ ở môn cũ vì đã nằm trong đề hoặc không phải câu thu thập: ${kept.length}`);
  for (const [code, list] of samples) console.log(`\n[${code}]\n  ` + list.join('\n  '));
  if (!apply) return;

  const admin = await prisma.user.findFirst({ where: { role: 'TECHNICIAN' }, orderBy: { createdAt: 'asc' } });
  await prisma.$transaction(async (tx) => {
    await tx.subject.update({ where: { id: cs.id }, data: { code: 'CSDL', name: SUBJECTS.CSDL } });
    await tx.subject.update({ where: { id: ai.id }, data: { code: 'DL-CV', name: SUBJECTS['DL-CV'] } });
    const lecturers = await tx.lecturerSubject.findMany({ where: { subjectId: { in: [cs.id, ai.id] } } });
    const moved: Record<string, number> = {};
    for (const code of ['HDH', 'ML-CB', 'NLP'] as const) {
      const parent = code === 'HDH' ? cs.id : ai.id;
      const created = await tx.subject.create({ data: { code, name: SUBJECTS[code] } });
      const ids = plan.get(code) ?? [];
      moved[code] = (await tx.question.updateMany({ where: { id: { in: ids }, subjectId: parent }, data: { subjectId: created.id } })).count;
      if (moved[code] !== ids.length) throw new Error(`${code}: chuyển ${moved[code]}/${ids.length}, hủy`);
      const assign = lecturers.filter((l) => l.subjectId === parent).map((l) => ({ lecturerId: l.lecturerId, subjectId: created.id }));
      if (assign.length) await tx.lecturerSubject.createMany({ data: assign, skipDuplicates: true });
    }
    await tx.auditLog.create({
      data: {
        actorId: admin?.id ?? null,
        action: 'Tách môn học theo nội dung',
        entityType: 'Subject',
        entityId: cs.id,
        diff: { renamed: { [OLD_CS]: 'CSDL', [OLD_AI]: 'DL-CV' }, moved, kept: kept.length, decision: 'D114' },
      },
    });
    console.log('\nĐã ghi:', moved);
  }, { timeout: 60000 });
}

main().finally(() => prisma.$disconnect());
