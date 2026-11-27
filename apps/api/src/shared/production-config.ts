import { ownerTotpKey } from '../modules/owner/totp';

/** Dừng trước khi mở cổng nếu production không an toàn. */
export function validateProductionConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.NODE_ENV !== 'production') return;
  if (env.COOKIE_SECURE !== 'true') throw new Error('Production yêu cầu COOKIE_SECURE=true');
  let origin: URL;
  try { origin = new URL(env.APP_ORIGIN ?? ''); } catch { throw new Error('Production yêu cầu APP_ORIGIN HTTPS hợp lệ'); }
  if (origin.protocol !== 'https:') throw new Error('Production yêu cầu APP_ORIGIN HTTPS');
  let database: URL;
  try { database = new URL(env.DATABASE_URL ?? ''); } catch { throw new Error('Production yêu cầu DATABASE_URL hợp lệ'); }
  if (!database.password || decodeURIComponent(database.password) === 'examai') throw new Error('Production yêu cầu mật khẩu PostgreSQL riêng');
  if (!env.TRUST_PROXY?.trim()) throw new Error('Production yêu cầu TRUST_PROXY');
  // Site Admin giải mã secret TOTP bằng khóa này; thiếu hoặc sai định dạng thì dừng trước khi nhận request.
  try { ownerTotpKey(env.OWNER_TOTP_KEY); } catch { throw new Error('Production yêu cầu OWNER_TOTP_KEY là 32 byte base64'); }
  if (env.AI_ALLOW_REMOTE === 'true' && env.AI_PROVIDER !== 'disabled') {
    // Học liệu và khóa API đi qua Internet: bắt buộc HTTPS và có khóa.
    let ai: URL;
    try { ai = new URL(env.AI_BASE_URL ?? ''); } catch { throw new Error('Production yêu cầu AI_BASE_URL hợp lệ khi gọi AI ngoài'); }
    if (ai.protocol !== 'https:') throw new Error('Production yêu cầu AI_BASE_URL HTTPS khi gọi AI ngoài');
    if (!env.AI_API_KEY?.trim()) throw new Error('Production yêu cầu AI_API_KEY khi gọi AI ngoài');
  }
}
export function swaggerEnabled(env: NodeJS.ProcessEnv = process.env) {
  return env.NODE_ENV !== 'production' || env.SWAGGER_ENABLED === 'true';
}
