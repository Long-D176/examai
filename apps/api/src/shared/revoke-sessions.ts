type SessionStore = { session: { updateMany: (args: { where: { revokedAt: null }; data: { revokedAt: Date } }) => Promise<{ count: number }> } };
export function confirmSessionRevocation(args: string[]) {
  if (args.length !== 1 || args[0] !== '--confirm-revoke-all-sessions') throw new Error('Cần --confirm-revoke-all-sessions; thao tác kết thúc mọi phiên đăng nhập');
}
export async function revokeAllSessions(store: SessionStore, now = new Date()) {
  return store.session.updateMany({ where: { revokedAt: null }, data: { revokedAt: now } });
}
