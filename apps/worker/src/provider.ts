import { isIP } from 'node:net';
import type { ChatMessage } from './spec';
import { sharedBucket } from './rate-bucket';

/**
 * Provider tương thích OpenAI (/v1/chat/completions): Ollama, llama.cpp server, vLLM...
 * Mặc định chỉ chấp nhận máy cục bộ để học liệu không rời máy.
 */
export class ProviderError extends Error {
  constructor(public readonly code: string, public readonly retryAfterSeconds?: number) {
    super(code);
  }
}

const DEFAULT_LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', 'host.docker.internal', 'ollama', 'llm'];

export function localHosts(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const extra = (env.AI_LOCAL_HOSTS ?? '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  return new Set([...DEFAULT_LOCAL_HOSTS, ...extra]);
}

export function isLocalUrl(url: string, hosts = localHosts()): boolean {
  let host: string;
  try {
    const parsed = new URL(url);
    if (!['http:', 'https:'].includes(parsed.protocol)) return false;
    host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return false;
  }
  if (hosts.has(host)) return true;
  if (isIP(host) === 4) return host.startsWith('127.');
  return host === '::1';
}

export type ChatResult = { modelCalls?: number; content: string; latencyMs: number; promptTokens: number; completionTokens: number; usedSchema: boolean };

export type ChatOptions = { schema?: Record<string, unknown>; schemaName?: string; temperature?: number; maxTokens?: number; signal?: AbortSignal };

export type ChatProvider = { name: string; model: string; chat(messages: ChatMessage[], options?: ChatOptions): Promise<ChatResult> };

export class OpenAiCompatibleProvider implements ChatProvider {
  readonly name = 'openai_compatible';
  /** undefined = chưa biết; false = endpoint đã từ chối response_format kiểu json_schema */
  private schemaSupported: boolean | undefined;
  constructor(
    private readonly baseUrl: string,
    readonly model: string,
    private readonly apiKey: string,
    private readonly timeoutMs: number,
    private readonly tuning: ProviderTuning = {},
  ) {}

  /** 429/503 (giới hạn tốc độ gói free của API ngoài): chờ Retry-After hoặc lùi dần, tối đa `rateLimitRetries` lần. */
  private async postWithRetry(body: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const retries = this.tuning.rateLimitRetries ?? 0;
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.post(body, signal);
      } catch (error) {
        const retryable = error instanceof RateLimitError;
        if (!retryable || attempt >= retries) throw retryable ? new ProviderError(error.code) : error;
        const wait = Math.min(60_000, error.retryAfterMs ?? (this.tuning.retryBaseMs ?? 2000) * 2 ** attempt);
        await sleep(wait, signal);
      }
    }
  }

  private async post(body: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const bucket = sharedBucket(this.baseUrl, this.tuning.rpmLimit ?? (isLocalUrl(this.baseUrl) ? 0 : 15));
    try { await bucket.acquire(signal); } catch { throw new ProviderError('WORKER_SHUTDOWN'); }
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
        body: JSON.stringify(body),
        signal: combined,
        // Không theo chuyển hướng: 307/308 giữ nguyên body POST (có học liệu) và có thể trỏ ra ngoài
        // danh sách địa chỉ được phép đã kiểm ở readProviderConfig.
        redirect: 'manual',
      });
    } catch {
      if (signal?.aborted) throw new ProviderError('WORKER_SHUTDOWN');
      if (timeout.aborted) throw new ProviderError('PROVIDER_TIMEOUT');
      throw new ProviderError('PROVIDER_UNREACHABLE');
    }
    if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
      await response.body?.cancel().catch(() => undefined);
      throw new ProviderError('PROVIDER_REDIRECT_REFUSED');
    }
    let text: string;
    try {
      text = await response.text();
    } catch {
      throw new ProviderError(timeout.aborted ? 'PROVIDER_TIMEOUT' : 'PROVIDER_BAD_RESPONSE');
    }
    if (response.status === 429 || response.status === 503) {
      const delay = retryAfterMs(response.headers.get('retry-after'));
      if (response.status === 429) {
        let message = '';
        // Gemini (endpoint OpenAI) trả lỗi dạng mảng `[{"error": {...}}]`; API khác trả object `{"error": {...}}`.
        try { const parsed = JSON.parse(text); message = String((Array.isArray(parsed) ? parsed[0] : parsed)?.error?.message ?? ''); } catch { /* Không ghi body vào lỗi/log. */ }
        const duration = /Please retry in\s+((?:\d+(?:\.\d+)?[hms])+)/i.exec(message)?.[1];
        const bodyDelay = duration ? [...duration.matchAll(/(\d+(?:\.\d+)?)([hms])/g)].reduce((sum, part) => sum + Number(part[1]) * ({ h: 3600, m: 60, s: 1 }[part[2]] ?? 0), 0) * 1000 : undefined;
        const quotaDelay = delay === undefined ? bodyDelay : bodyDelay === undefined ? delay : Math.max(delay, bodyDelay);
        if (/per day/i.test(message) || (quotaDelay !== undefined && quotaDelay > 600_000)) {
          throw new ProviderError('PROVIDER_QUOTA_EXHAUSTED', quotaDelay === undefined ? undefined : Math.ceil(quotaDelay / 1000));
        }
      }
      if (response.status === 429 && delay !== undefined) bucket.pause(delay);
      throw new RateLimitError(`PROVIDER_HTTP_${response.status}`, delay);
    }
    if (!response.ok) throw new ProviderError(`PROVIDER_HTTP_${response.status}`);
    try {
      return JSON.parse(text) as Record<string, unknown>;
    } catch {
      throw new ProviderError('PROVIDER_BAD_RESPONSE');
    }
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<ChatResult> {
    const body: Record<string, unknown> = {
      model: this.model,
      messages,
      temperature: options.temperature ?? 0.7,
      max_tokens: options.maxTokens ?? 1024,
    };
    // Tắt chế độ suy nghĩ: Ollama và Gemini (endpoint OpenAI) đọc reasoning_effort; với Gemini, token suy nghĩ
    // còn bị trừ vào max_tokens. AI_REASONING_EFFORT=omit để không gửi trường này.
    const effort = this.tuning.reasoningEffort ?? 'none';
    if (effort !== 'omit') body.reasoning_effort = effort;
    // vLLM/llama.cpp đọc chat_template_kwargs; API ngoài (Gemini) từ chối trường lạ nên chỉ gửi cho máy cục bộ.
    if (this.tuning.localExtras ?? true) body.chat_template_kwargs = { enable_thinking: false };
    let usedSchema = Boolean(options.schema) && this.schemaSupported !== false;
    if (usedSchema) body.response_format = { type: 'json_schema', json_schema: { name: options.schemaName ?? 'mcq', strict: true, schema: options.schema } };
    let modelCalls = 1;
    const started = Date.now();
    let data: Record<string, unknown>;
    try {
      data = await this.postWithRetry(body, options.signal);
    } catch (error) {
      if (usedSchema && error instanceof ProviderError && ['PROVIDER_HTTP_400', 'PROVIDER_HTTP_422'].includes(error.code)) {
        this.schemaSupported = false;
        delete body.response_format;
        usedSchema = false;
        modelCalls++;
        data = await this.postWithRetry(body, options.signal);
      } else throw error;
    }
    if (usedSchema) this.schemaSupported = true;
    const choices = data.choices as { message?: { content?: unknown } }[] | undefined;
    const content = choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new ProviderError('PROVIDER_BAD_RESPONSE');
    const usage = (data.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number };
    return {
      content,
      modelCalls,
      latencyMs: Date.now() - started,
      promptTokens: Number(usage.prompt_tokens) || 0,
      completionTokens: Number(usage.completion_tokens) || 0,
      usedSchema,
    };
  }
}

/** Lỗi do model quá tải/treo, không phải do request: đáng thử sang model khác cùng endpoint. */
const TRANSIENT_CODES = new Set(['PROVIDER_TIMEOUT', 'PROVIDER_HTTP_429', 'PROVIDER_HTTP_500', 'PROVIDER_HTTP_502', 'PROVIDER_HTTP_503', 'PROVIDER_HTTP_504']);
const COOLDOWN_MS = 10 * 60_000;
/** Lỗi provider chỉ làm hỏng một câu (slot), không làm hỏng cả job: job vẫn lưu các câu khác. */
export function isSlotRecoverable(error: unknown): error is ProviderError {
  return error instanceof ProviderError && (TRANSIENT_CODES.has(error.code) || error.code === 'PROVIDER_UNREACHABLE' || error.code === 'PROVIDER_BAD_RESPONSE');
}
/** Model vừa lỗi tạm thời → tạm xếp sau các model khác trong 10 phút (dùng chung giữa các job của worker). */
const cooldownUntil = new Map<string, number>();

/**
 * Model chính quá tải (Gemini trả 503 hoặc treo tới hết thời gian chờ) → chuyển sang model dự phòng
 * trong AI_FALLBACK_MODELS thay vì làm hỏng cả job.
 * Treo/5xx ở mọi model → thử lại cả vòng tối đa `timeoutRetries` lần (đo 2026-11-28: Gemini flash-lite treo
 * ngẫu nhiên ~6% lần gọi, lần gọi lại ngay thường trả lời trong 1–2 s). 429 đã được chờ ở từng model nên không lặp vòng.
 */
export class FallbackProvider implements ChatProvider {
  readonly name: string;
  private current: ChatProvider;
  constructor(
    private readonly providers: ChatProvider[],
    private readonly key: (p: ChatProvider) => string = (p) => p.model,
    private readonly timeoutRetries = 0,
  ) {
    this.name = providers[0].name;
    this.current = providers[0];
  }

  /** Model đã trả lời gần nhất, để generationMeta ghi đúng model thật. */
  get model(): string {
    return this.current.model;
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<ChatResult> {
    let firstError: ProviderError | undefined;
    let extraCalls = 0;
    const exhausted = new Map<ChatProvider, ProviderError>();
    for (let round = 0; round <= this.timeoutRetries; round++) {
      const now = Date.now();
      const ready = this.providers.filter((p) => (cooldownUntil.get(this.key(p)) ?? 0) <= now);
      const cooling = this.providers.filter((p) => !ready.includes(p));
      let retryable = false;
      for (const provider of [...ready, ...cooling]) {
        if (exhausted.has(provider)) continue;
        try {
          const result = await provider.chat(messages, options);
          cooldownUntil.delete(this.key(provider));
          this.current = provider;
          return extraCalls ? { ...result, modelCalls: (result.modelCalls ?? 1) + extraCalls } : result;
        } catch (error) {
          if (error instanceof ProviderError && error.code === 'PROVIDER_QUOTA_EXHAUSTED' && !options.signal?.aborted) {
            exhausted.set(provider, error);
            extraCalls++;
            continue;
          }
          if (!(error instanceof ProviderError) || !TRANSIENT_CODES.has(error.code) || options.signal?.aborted) throw error;
          if (this.providers.length > 1) cooldownUntil.set(this.key(provider), Date.now() + COOLDOWN_MS);
          firstError ??= error;
          extraCalls++;
          if (error.code !== 'PROVIDER_HTTP_429') retryable = true;
        }
      }
      if (!retryable) break;
    }
    if (exhausted.size === this.providers.length) {
      const waits = [...exhausted.values()].flatMap(error => error.retryAfterSeconds === undefined ? [] : [error.retryAfterSeconds]);
      throw new ProviderError('PROVIDER_QUOTA_EXHAUSTED', waits.length ? Math.min(...waits) : undefined);
    }
    throw firstError ?? new ProviderError('PROVIDER_UNREACHABLE');
  }
}

export function resetProviderCooldowns(): void {
  cooldownUntil.clear();
}

export type ProviderConfig = { provider: string; baseUrl: string; model: string; apiKey: string; timeoutMs: number; allowRemote: boolean; localHosts: Set<string>; reasoningEffort?: string; rateLimitRetries?: number; fallbackModels?: string[]; timeoutRetries?: number; rpmLimit?: number };
export type ProviderTuning = { localExtras?: boolean; reasoningEffort?: string; rateLimitRetries?: number; retryBaseMs?: number; rpmLimit?: number };

class RateLimitError extends ProviderError {
  constructor(code: string, readonly retryAfterMs?: number) {
    super(code);
  }
}

function retryAfterMs(header: string | null): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : undefined;
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ProviderError('WORKER_SHUTDOWN'));
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    const onAbort = () => { clearTimeout(timer); reject(new ProviderError('WORKER_SHUTDOWN')); };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function readProviderConfig(env: NodeJS.ProcessEnv = process.env): ProviderConfig {
  return {
    provider: (env.AI_PROVIDER ?? 'mock').trim().toLowerCase(),
    rpmLimit: rpmLimit(env),
    baseUrl: (env.AI_BASE_URL ?? '').trim(),
    model: (env.AI_MODEL ?? '').trim(),
    apiKey: env.AI_API_KEY ?? '',
    // Máy cục bộ (GPU nhỏ) có thể cần vài phút; API ngoài bình thường trả lời trong vài giây nên treo lâu là treo thật.
    timeoutMs: Number(env.AI_REQUEST_TIMEOUT_MS?.trim() || (isLocalUrl((env.AI_BASE_URL ?? '').trim(), localHosts(env)) ? 240_000 : 25_000)),
    allowRemote: env.AI_ALLOW_REMOTE === 'true',
    localHosts: localHosts(env),
    reasoningEffort: (env.AI_REASONING_EFFORT ?? 'none').trim().toLowerCase() || 'none',
    rateLimitRetries: Math.max(0, Math.min(6, Number(env.AI_RATE_LIMIT_RETRIES ?? 3) || 0)),
    fallbackModels: (env.AI_FALLBACK_MODELS ?? '').split(',').map((m) => m.trim()).filter(Boolean),
    // Mặc định thử lại 2 vòng khi gọi API ngoài, 0 với máy cục bộ (treo ở đó thường là quá tải thật).
    timeoutRetries: Math.max(0, Math.min(5, Number(env.AI_TIMEOUT_RETRIES?.trim() || (isLocalUrl((env.AI_BASE_URL ?? '').trim(), localHosts(env)) ? 0 : 2)) || 0)),
  };
}

export const REAL_PROVIDER_NAMES = new Set(['openai_compatible', 'openai-compatible', 'ollama', 'openai']);

/** Ném ProviderError với mã rõ ràng nếu cấu hình không dùng được; không bao giờ trả về provider gọi ra ngoài trái phép. */
export function createProvider(config: ProviderConfig, jobModel?: string | null): ChatProvider {
  if (!REAL_PROVIDER_NAMES.has(config.provider)) throw new ProviderError('UNKNOWN_PROVIDER');
  if (!config.baseUrl) throw new ProviderError('AI_BASE_URL_NOT_CONFIGURED');
  const model = jobModel || config.model;
  if (!model) throw new ProviderError('AI_MODEL_NOT_CONFIGURED');
  if (!isLocalUrl(config.baseUrl, config.localHosts) && !config.allowRemote) throw new ProviderError('REMOTE_ENDPOINT_NOT_ALLOWED');
  if (!Number.isFinite(config.timeoutMs) || config.timeoutMs <= 0) throw new ProviderError('AI_TIMEOUT_INVALID');
  const tuning: ProviderTuning = {
    localExtras: isLocalUrl(config.baseUrl, config.localHosts),
    reasoningEffort: config.reasoningEffort,
    rateLimitRetries: config.rateLimitRetries,
    rpmLimit: config.rpmLimit,
  };
  const models = [...new Set([model, ...(config.fallbackModels ?? [])])];
  const providers = models.map((m) => new OpenAiCompatibleProvider(config.baseUrl, m, config.apiKey, config.timeoutMs, tuning));
  const timeoutRetries = config.timeoutRetries ?? 0;
  return providers.length === 1 && !timeoutRetries ? providers[0] : new FallbackProvider(providers, (p) => `${config.baseUrl}|${p.model}`, timeoutRetries);
}

function rpmLimit(env: NodeJS.ProcessEnv) {
  const fallback = isLocalUrl((env.AI_BASE_URL ?? '').trim(), localHosts(env)) ? 0 : 15;
  const n = Number(env.AI_RPM_LIMIT?.trim() || fallback);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}
