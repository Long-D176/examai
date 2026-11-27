import { useEffect, useState } from 'react';
import { api, errorText, formatTime, ROLE_LABEL, type AuditEntry, type Role } from './api';

function describe(diff: unknown) {
  if (!diff || typeof diff !== 'object') return '';
  const d = diff as { role?: { from?: Role; to?: Role }; reason?: string };
  const parts: string[] = [];
  if (d.role?.from && d.role.to) parts.push(`${ROLE_LABEL[d.role.from] ?? d.role.from} → ${ROLE_LABEL[d.role.to] ?? d.role.to}`);
  if (d.reason) parts.push(`Lý do: ${d.reason}`);
  return parts.join(' · ');
}

export function Audit() {
  const [items, setItems] = useState<AuditEntry[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => {
      setLoading(true);
      api<{ items: AuditEntry[] }>(`/audit?${new URLSearchParams({ search })}`)
        .then((r) => { setItems(r.items); setError(''); })
        .catch((err) => setError(errorText(err)))
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(t);
  }, [search]);
  return (
    <section className="stack">
      <div className="page-head"><div><h1>Nhật ký tài khoản</h1><p className="muted">200 thao tác gần nhất trên tài khoản, của mọi người dùng.</p></div></div>
      <div className="filters card"><label>Lọc theo thao tác<input type="search" placeholder="Ví dụ: Đổi vai trò" value={search} onChange={(e) => setSearch(e.target.value)} /></label></div>
      {error && <p className="alert error" role="alert">{error}</p>}
      <div className="card table-wrap">
        <table>
          <thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Thao tác</th><th>Chi tiết</th></tr></thead>
          <tbody>
            {loading && !items.length && <tr><td colSpan={4} className="muted center">Đang tải…</td></tr>}
            {!loading && !items.length && <tr><td colSpan={4} className="muted center">Chưa có bản ghi</td></tr>}
            {items.map((item) => (
              <tr key={item.id}>
                <td className="nowrap">{formatTime(item.createdAt)}</td>
                <td>{item.actor ? <><div>{item.actor.displayName}</div><div className="muted small">{item.actor.email}</div></> : <span className="muted">Hệ thống</span>}</td>
                <td>{item.action}<div className="muted small">{item.entityType}</div></td>
                <td className="small">{describe(item.diff)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
