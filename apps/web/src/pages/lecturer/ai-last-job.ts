/**
 * Nhớ tác vụ AI gần nhất của tab trình duyệt: chuyển sang mục khác rồi quay lại thì trang Sinh câu hỏi mở lại đúng tác vụ
 * (trước đây mã tác vụ chỉ nằm ở `?job=` nên mất khi bấm menu). Chỉ lưu mã; quyền xem vẫn do server kiểm (job của người
 * khác trả 404 và bị bỏ). sessionStorage có thể bị chặn (cửa sổ riêng tư) nên mọi truy cập đều bọc try/catch.
 */
const KEY = 'examai.ai.lastJob';

export function rememberedJobId(): string {
  try { return sessionStorage.getItem(KEY) ?? ''; } catch { return ''; }
}
export function rememberJobId(id: string): void {
  try { sessionStorage.setItem(KEY, id); } catch { /* Không lưu được thì chỉ mất tiện ích khôi phục. */ }
}
export function forgetJobId(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* như trên */ }
}
