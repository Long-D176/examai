import { afterEach, describe, expect, it } from 'vitest';
import { completion, startFakeOpenAi, type FakeResponder } from './fake-openai';
import { createProvider, readProviderConfig, resetProviderCooldowns } from './provider';
import { buildUserPrompt, isNearDuplicate, isSameFactInJob } from './spec';

// Câu thật từ production 2026-11-28 (tài liệu "học máy cơ bản" chỉ có 1 chunk, 5 câu mỗi job).
const JOB_728F: [string, string][] = [
  ['Trong học có giám sát, bài toán nào được sử dụng khi đầu ra là các giá trị liên tục?', 'Bài toán hồi quy'],
  ['Trong học có giám sát, bài toán nào sau đây liên quan đến việc dự đoán giá trị đầu ra liên tục?', 'Bài toán hồi quy'],
  ['Trong học có giám sát, bài toán hồi quy được đặc trưng bởi đặc điểm nào sau đây?', 'Đầu ra của mô hình là các giá trị liên tục'],
  ['Trong học có giám sát, bài toán nào thường được sử dụng để dự đoán đầu ra dưới dạng các giá trị liên tục?', 'Hồi quy'],
  ['Trong học có giám sát, bài toán nào sau đây tập trung vào việc dự đoán đầu ra liên tục?', 'Hồi quy'],
];
const JOB_A333: [string, string][] = [
  ['Trong học có giám sát, bài toán nào sau đây liên quan đến đầu ra có giá trị liên tục?', 'Hồi quy'],
  ['Trong học có giám sát, bài toán nào sau đây yêu cầu đầu ra là các giá trị liên tục?', 'Hồi quy tuyến tính'],
  ['Trong học có giám sát, bài toán nào thường được sử dụng để dự đoán giá trị đầu ra liên tục?', 'Bài toán hồi quy'],
  ['Trong học có giám sát, bài toán hồi quy có đặc điểm đầu ra như thế nào?', 'Đầu ra là các giá trị liên tục'],
];
const DISTINCT: [string, string][] = [
  ['Trong học có giám sát, bài toán có đầu ra rời rạc được gọi là gì?', 'Phân loại'],
  ['Trong học máy, độ đo F1 được tính theo công thức nào?', 'Trung bình điều hòa của precision và recall'],
];

/** Mô phỏng job: nhận lần lượt, bỏ câu bị coi là trùng với các câu đã nhận. */
function accepted(rows: [string, string][]) {
  const kept: [string, string][] = [];
  for (const [q, a] of rows) if (!isNearDuplicate(q, a, kept) && !isSameFactInJob(q, a, kept)) kept.push([q, a]);
  return kept;
}

describe('isSameFactInJob trên câu trùng thật ở production', () => {
  it('trigram cũ để lọt gần hết các câu cùng ý', () => {
    const kept: [string, string][] = [];
    for (const [q, a] of JOB_728F) if (!isNearDuplicate(q, a, kept)) kept.push([q, a]);
    expect(kept.length).toBeGreaterThanOrEqual(4);
  });
  it('chỉ giữ một câu cho điểm kiến thức "đầu ra liên tục → hồi quy"', () => {
    expect(accepted(JOB_728F)).toHaveLength(1);
    expect(accepted(JOB_A333)).toHaveLength(1);
  });
  it('không gộp các câu hỏi điểm kiến thức khác', () => {
    expect(accepted([JOB_728F[0], ...DISTINCT])).toHaveLength(3);
    expect(accepted([...DISTINCT, JOB_A333[3]])).toHaveLength(3);
  });
});

describe('prompt có ký ức', () => {
  it('không đổi prompt khi chưa có câu nào (giống gói Python)', () => {
    const base = { context: 'Tài liệu.', subject: 'Học máy' };
    expect(buildUserPrompt({ ...base, avoid: [] })).toBe(buildUserPrompt(base));
  });
  it('liệt kê các câu đã có, tối đa 12 câu gần nhất', () => {
    const avoid = Array.from({ length: 15 }, (_, i): [string, string] => [`Câu số ${i}?`, `Đáp án ${i}`]);
    const prompt = buildUserPrompt({ context: 'Tài liệu.', avoid });
    expect(prompt).toContain('- Câu số 14? (đáp án: Đáp án 14)');
    expect(prompt).toContain('- Câu số 3?');
    expect(prompt).not.toContain('- Câu số 2?');
    expect(prompt.indexOf('CÁC CÂU ĐÃ CÓ')).toBeLessThan(prompt.indexOf('Dựa trên TÀI LIỆU, hãy tạo'));
  });
});

describe('thử lại khi API ngoài treo', () => {
  let close: (() => Promise<void>) | undefined;
  afterEach(async () => { await close?.(); close = undefined; resetProviderCooldowns(); });
  async function setup(responder: FakeResponder, extra: Record<string, string>) {
    const server = await startFakeOpenAi(responder);
    close = server.close;
    return { provider: createProvider(readProviderConfig({ AI_PROVIDER: 'openai_compatible', AI_BASE_URL: server.baseUrl, AI_MODEL: 'main', AI_REQUEST_TIMEOUT_MS: '300', AI_RATE_LIMIT_RETRIES: '0', ...extra })), requests: server.requests };
  }
  const msg = [{ role: 'user' as const, content: 'x' }];

  it('API ngoài mặc định chờ 25 s và thử lại 2 vòng; máy cục bộ giữ 240 s, không thử lại', () => {
    const remote = readProviderConfig({ AI_BASE_URL: 'https://generativelanguage.googleapis.com/v1beta/openai' });
    expect(remote).toMatchObject({ timeoutMs: 25_000, timeoutRetries: 2 });
    expect(readProviderConfig({ AI_BASE_URL: 'http://127.0.0.1:11434/v1' })).toMatchObject({ timeoutMs: 240_000, timeoutRetries: 0 });
    expect(readProviderConfig({ AI_BASE_URL: 'https://x.example/v1', AI_REQUEST_TIMEOUT_MS: '45000', AI_TIMEOUT_RETRIES: '1' })).toMatchObject({ timeoutMs: 45_000, timeoutRetries: 1 });
  });
  it('một model: treo một lần thì gọi lại và trả kết quả, đếm cả lần gọi hỏng', async () => {
    let calls = 0;
    const { provider, requests } = await setup(() => (calls++ === 0 ? 'hang' : { body: completion('ok') }), { AI_TIMEOUT_RETRIES: '2' });
    await expect(provider.chat(msg)).resolves.toMatchObject({ content: 'ok', modelCalls: 2 });
    expect(requests).toHaveLength(2);
  });
  it('có model dự phòng: thử dự phòng trước, hết vòng mới báo lỗi', async () => {
    const { provider, requests } = await setup(() => 'hang', { AI_FALLBACK_MODELS: 'backup', AI_TIMEOUT_RETRIES: '1' });
    await expect(provider.chat(msg)).rejects.toMatchObject({ code: 'PROVIDER_TIMEOUT' });
    expect(requests.map((r) => r.model)).toEqual(['main', 'backup', 'main', 'backup']);
  });
  it('lỗi không tạm thời (401) không bị thử lại', async () => {
    const { provider, requests } = await setup(() => ({ status: 401, body: {} }), { AI_TIMEOUT_RETRIES: '2' });
    await expect(provider.chat(msg)).rejects.toMatchObject({ code: 'PROVIDER_HTTP_401' });
    expect(requests).toHaveLength(1);
  });
});
