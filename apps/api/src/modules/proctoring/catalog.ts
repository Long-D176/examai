/**
 * Danh mục hành vi chống gian lận (docs/ANTI_CHEAT_PLAN.md).
 * Mức độ do server quyết định theo mã, không tin giá trị client gửi lên.
 * INFO: chỉ để dựng dòng thời gian, không cộng vào điểm rủi ro.
 */
export type Severity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH';
export type SignalSource = 'client' | 'server' | 'analysis';

type Entry = { label: string; severity: Severity; source: SignalSource; group: string };

const client = (group: string, severity: Severity, label: string): Entry => ({ group, severity, label, source: 'client' });
const server = (group: string, severity: Severity, label: string): Entry => ({ group, severity, label, source: 'server' });
const analysis = (group: string, severity: Severity, label: string): Entry => ({ group, severity, label, source: 'analysis' });

export const SIGNALS = {
  // A. Rời khỏi phòng thi
  TAB_HIDDEN: client('A', 'MEDIUM', 'Chuyển tab / thu nhỏ cửa sổ'),
  TAB_VISIBLE: client('A', 'INFO', 'Quay lại tab bài thi'),
  WINDOW_BLUR: client('A', 'MEDIUM', 'Cửa sổ bài thi mất focus (sang ứng dụng khác)'),
  WINDOW_FOCUS: client('A', 'INFO', 'Cửa sổ bài thi có focus lại'),
  LONG_AWAY: client('A', 'HIGH', 'Rời bài thi quá lâu'),
  FULLSCREEN_EXIT: client('A', 'MEDIUM', 'Thoát chế độ toàn màn hình'),
  FULLSCREEN_DENIED: client('A', 'MEDIUM', 'Không vào được / từ chối toàn màn hình'),
  FULLSCREEN_ENTER: client('A', 'INFO', 'Vào lại chế độ toàn màn hình'),
  MOUSE_LEAVE: client('A', 'LOW', 'Chuột rời khỏi trang bài thi'),
  PAGE_UNLOAD: client('A', 'MEDIUM', 'Đóng hoặc tải lại trang khi đang thi'),
  PAGE_RELOAD: client('A', 'LOW', 'Mở lại bài thi đang làm'),
  // A2. Không tương tác lâu (nghi tra cứu bằng điện thoại)
  INPUT_IDLE: client('A2', 'MEDIUM', 'Không thao tác chuột/bàn phím lâu khi đang xem đề'),
  MOUSE_STILL: client('A2', 'LOW', 'Chuột đứng yên lâu'),
  IDLE_THEN_ANSWER: client('A2', 'HIGH', 'Vừa hết đứng yên đã chọn/đổi đáp án'),
  IDLE_NUDGE_SHOWN: client('A2', 'INFO', 'Hiện nhắc "Bạn còn đang làm bài?"'),
  // B. Sao chép / trích xuất đề
  COPY: client('B', 'HIGH', 'Sao chép nội dung'),
  CUT: client('B', 'HIGH', 'Cắt nội dung'),
  PASTE: client('B', 'MEDIUM', 'Dán nội dung'),
  CONTEXT_MENU: client('B', 'LOW', 'Mở menu chuột phải'),
  TEXT_SELECT: client('B', 'LOW', 'Bôi đen nội dung câu hỏi'),
  DRAG_TEXT: client('B', 'MEDIUM', 'Kéo nội dung ra ngoài'),
  PRINT_ATTEMPT: client('B', 'HIGH', 'Thử in trang bài thi'),
  SAVE_ATTEMPT: client('B', 'MEDIUM', 'Thử lưu trang bài thi'),
  SCREENSHOT_KEY: client('B', 'MEDIUM', 'Nhấn phím chụp màn hình'),
  // C. Công cụ & môi trường trình duyệt
  DEVTOOLS_KEY: client('C', 'HIGH', 'Phím tắt mở công cụ nhà phát triển / xem mã nguồn'),
  DEVTOOLS_OPEN: client('C', 'MEDIUM', 'Nghi công cụ nhà phát triển đang mở'),
  SHORTCUT: client('C', 'LOW', 'Phím tắt chuyển/mở cửa sổ'),
  RESIZE_SMALL: client('C', 'MEDIUM', 'Thu nhỏ cửa sổ / chia đôi màn hình'),
  MULTI_MONITOR: client('C', 'INFO', 'Trình duyệt báo có màn hình mở rộng'),
  ZOOM_CHANGE: client('C', 'LOW', 'Đổi mức thu phóng trang'),
  AUTOMATION: client('C', 'HIGH', 'Trình duyệt bị điều khiển tự động'),
  EXTENSION_DOM: client('C', 'MEDIUM', 'Tiện ích trình duyệt chèn nội dung vào đề'),
  TRANSLATE_USED: client('C', 'MEDIUM', 'Dùng dịch trang tự động'),
  IFRAME_EMBED: client('C', 'HIGH', 'Bài thi bị nhúng trong trang khác'),
  CLIENT_FINGERPRINT: client('C', 'INFO', 'Thông tin thiết bị lúc vào thi'),
  CONSENT_ACCEPTED: client('C', 'INFO', 'Đồng ý quy chế giám sát'),
  // D. Mạng & phiên
  NETWORK_OFFLINE: client('D', 'MEDIUM', 'Mất kết nối mạng'),
  NETWORK_ONLINE: client('D', 'INFO', 'Có kết nối mạng lại'),
  IP_CHANGE: server('D', 'MEDIUM', 'Địa chỉ IP thay đổi giữa bài'),
  UA_CHANGE: server('D', 'HIGH', 'Trình duyệt / thiết bị thay đổi giữa bài'),
  CONCURRENT_CLIENT: server('D', 'HIGH', 'Bài thi mở đồng thời ở tab/thiết bị khác'),
  RESUMED_SESSION: server('D', 'LOW', 'Tiếp tục bài từ phiên trình duyệt mới'),
  QUESTIONS_DELIVERED: server('D', 'INFO', 'Máy chủ đã gửi đề thi'),
  IP_OUTSIDE_ALLOWLIST: server('D', 'HIGH', 'IP ngoài dải mạng cho phép'),
  HEARTBEAT_GAP: server('D', 'MEDIUM', 'Mất tín hiệu từ trình duyệt quá lâu'),
  NO_TELEMETRY: server('D', 'HIGH', 'Lưu đáp án nhưng trình duyệt không gửi tín hiệu giám sát'),
  CLOCK_SKEW: server('D', 'LOW', 'Đồng hồ máy lệch nhiều so với máy chủ'),
  LEAVE_LIMIT_EXCEEDED: server('D', 'HIGH', 'Vượt số lần rời bài thi cho phép'),
  AUTO_SUBMIT_LIMIT: server('D', 'HIGH', 'Bị thu bài tự động do vượt giới hạn rời bài'),
  CONCURRENT_LOGIN: analysis('D', 'MEDIUM', 'Có nhiều phiên đăng nhập cùng lúc khi thi'),
  SHARED_IP: analysis('D', 'LOW', 'Dùng chung IP với ít thí sinh khác'),
  // E. Hành vi làm bài
  FAST_ANSWER: analysis('E', 'MEDIUM', 'Trả lời nhanh hơn thời gian đọc đề'),
  FAST_SUBMIT: analysis('E', 'HIGH', 'Nộp rất sớm nhưng điểm cao'),
  ANSWER_BURST: analysis('E', 'HIGH', 'Lưu hàng loạt đáp án trong thời gian rất ngắn'),
  ANSWER_AFTER_AWAY: analysis('E', 'HIGH', 'Quay lại bài thi rồi sửa sai thành đúng ngay'),
  LEAVE_BURST: analysis('A', 'HIGH', 'Rời bài liên tục nhiều lần trong thời gian ngắn (nghi liếc tài liệu)'),
  WRONG_TO_RIGHT_RATE: analysis('E', 'MEDIUM', 'Tỷ lệ sửa sai thành đúng cao bất thường'),
  HARD_RIGHT_EASY_WRONG: analysis('E', 'MEDIUM', 'Đúng câu khó nhưng sai câu dễ'),
  LINEAR_ORDER: analysis('E', 'HIGH', 'Làm theo thứ tự đề gốc dù đề đã xáo trộn'),
  IDLE_THEN_ALL: analysis('E', 'MEDIUM', 'Ngồi yên lâu rồi trả lời dồn dập'),
  LAST_SECOND_CHANGES: analysis('E', 'LOW', 'Sửa nhiều đáp án trong phút cuối'),
  IDLE_WRONG_TO_RIGHT: analysis('A2', 'HIGH', 'Hết đứng yên là sửa sai thành đúng'),
  REPEATED_IDLE: analysis('A2', 'HIGH', 'Lặp lại nhiều lần "đứng yên rồi trả lời"'),
  IDLE_OUTLIER: analysis('A2', 'MEDIUM', 'Đứng yên trên câu lâu hơn hẳn cả lớp'),
  SCORE_JUMP: analysis('F', 'LOW', 'Điểm vượt xa các bài trước của thí sinh'),
  // F. Thông đồng
  SAME_WRONG_ANSWERS: analysis('F', 'HIGH', 'Trùng nhiều đáp án sai với thí sinh khác'),
  IDENTICAL_SEQUENCE: analysis('F', 'HIGH', 'Chuỗi đáp án gần như giống hệt thí sinh khác'),
  SYNCED_TIMING: analysis('F', 'HIGH', 'Lưu cùng đáp án gần như cùng lúc với thí sinh khác'),
  SYNCED_AWAY: analysis('F', 'MEDIUM', 'Rời bài thi cùng lúc với thí sinh khác'),
  SAME_IP_PAIR: analysis('F', 'HIGH', 'Cặp nghi thông đồng dùng cùng IP'),
} as const satisfies Record<string, Entry>;

export type SignalCode = keyof typeof SIGNALS;

export const CLIENT_EVENT_TYPES = (Object.keys(SIGNALS) as SignalCode[]).filter((code) => SIGNALS[code].source === 'client');
export const LEAVE_TYPES: ReadonlySet<string> = new Set(['TAB_HIDDEN', 'WINDOW_BLUR']);

export function signal(code: string): Entry {
  return (SIGNALS as Record<string, Entry>)[code] ?? { label: code, severity: 'LOW', source: 'client', group: '?' };
}

export const SEVERITY_WEIGHT: Record<Severity, number> = { INFO: 0, LOW: 2, MEDIUM: 10, HIGH: 25 };
