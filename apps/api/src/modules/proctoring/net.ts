import { BlockList, isIP } from 'node:net';

export type RequestMeta = { ip: string | null; userAgent: string | null; deviceHash?: string | null; tabId?: string };

type MetaRequest = { ip?: string; headers?: Record<string, string | string[] | undefined> };

/** IP do Express tính (đã áp TRUST_PROXY); bỏ tiền tố IPv4-mapped để so với dải IPv4. */
export function requestMeta(request: MetaRequest): RequestMeta {
  const raw = request.ip ?? null;
  const ip = raw?.startsWith('::ffff:') && isIP(raw.slice(7)) === 4 ? raw.slice(7) : raw;
  const ua = request.headers?.['user-agent'];
  return { ip, userAgent: (Array.isArray(ua) ? ua[0] : ua)?.slice(0, 300) ?? null };
}

/** Chuẩn hóa và kiểm tra danh sách CIDR (IPv4/IPv6). Trả lỗi đầu tiên nếu có. */
export function parseCidrs(values: string[]): { cidrs: string[]; error?: string } {
  const cidrs: string[] = [];
  for (const value of values.map((item) => item.trim()).filter(Boolean)) {
    const [address, prefixText] = value.includes('/') ? value.split('/') : [value, undefined];
    const family = isIP(address);
    const max = family === 4 ? 32 : 128;
    const prefix = prefixText === undefined ? max : Number(prefixText);
    if (!family || !Number.isInteger(prefix) || prefix < 0 || prefix > max) return { cidrs, error: `Dải IP không hợp lệ: ${value}` };
    cidrs.push(`${address}/${prefix}`);
  }
  return { cidrs };
}

export function ipAllowed(ip: string | null, cidrs: string[]) {
  if (!cidrs?.length) return true;
  if (!ip || !isIP(ip)) return false;
  const list = new BlockList();
  for (const cidr of cidrs) {
    const [address, prefix] = cidr.split('/');
    list.addSubnet(address, Number(prefix), isIP(address) === 4 ? 'ipv4' : 'ipv6');
  }
  return list.check(ip, isIP(ip) === 4 ? 'ipv4' : 'ipv6');
}

/** Rút gọn User-Agent về họ trình duyệt + hệ điều hành để không báo đổi thiết bị chỉ vì trình duyệt tự cập nhật. */
export function deviceFamily(userAgent: string | null) {
  if (!userAgent) return 'unknown';
  const browser = /Edg\//.test(userAgent) ? 'edge' : /OPR\//.test(userAgent) ? 'opera' : /Firefox\//.test(userAgent) ? 'firefox' : /Chrome\//.test(userAgent) ? 'chrome' : /Safari\//.test(userAgent) ? 'safari' : 'other';
  const os = /Windows/.test(userAgent) ? 'windows' : /Android/.test(userAgent) ? 'android' : /iPhone|iPad|iOS/.test(userAgent) ? 'ios' : /Mac OS X|Macintosh/.test(userAgent) ? 'mac' : /Linux/.test(userAgent) ? 'linux' : 'other';
  const mobile = /Mobile|Android|iPhone|iPad/.test(userAgent) ? 'mobile' : 'desktop';
  return `${browser}/${os}/${mobile}`;
}
