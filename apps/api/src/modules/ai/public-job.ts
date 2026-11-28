/**
 * Dữ liệu tác vụ AI trả cho giảng viên: không kèm tên nhà cung cấp hay model (người dùng yêu cầu không lộ model đang
 * dùng, 2026-11-29). DB vẫn lưu đủ để kỹ thuật viên tra cứu. `isMock` giữ lại vì giao diện bắt buộc ghi nhãn demo.
 */
type Row = Record<string, unknown>;

function hideModel(meta: unknown): unknown {
  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) return meta;
  const rest = { ...(meta as Row) };
  delete rest.provider;
  delete rest.model;
  return rest;
}

export function publicCandidate<T extends { generationMeta?: unknown }>(candidate: T) {
  return { ...candidate, generationMeta: hideModel(candidate.generationMeta) };
}

export function publicJob<T extends { provider: string; model?: unknown; candidates?: { generationMeta?: unknown }[] }>(job: T) {
  const rest: Row = { ...job, isMock: job.provider === 'mock' };
  delete rest.provider;
  delete rest.model;
  if (job.candidates) rest.candidates = job.candidates.map(publicCandidate);
  return rest as Omit<T, 'provider' | 'model'> & { isMock: boolean };
}
