"""Vẽ sơ đồ use case UML của ExamAI ra SVG (docs/diagrams/usecase-*.svg).

Nguồn nghiệp vụ: docs/PRODUCT.md, docs/API.md. Chạy: python scripts/usecase-diagrams.py
rồi node scripts/render-diagrams.cjs để xuất PNG.
"""
from pathlib import Path
from html import escape
import textwrap

OUT = Path(__file__).resolve().parent.parent / "docs" / "diagrams"
OUT.mkdir(parents=True, exist_ok=True)

FONT = "Segoe UI, Arial, sans-serif"
INK, UC_FILL, UC_LINE, BOX, MUTED = "#1d2733", "#eaf3f7", "#1f6f8b", "#f9fafb", "#5a6575"
RX, RY = 128, 28
ROW = 78
LEFT_ACTOR_X = 90
BOX_X = 200
PRI_X = BOX_X + 40 + RX
SEC_X = PRI_X + RX + 120 + RX


def wrap(text, width=24):
    return textwrap.wrap(text, width) or [text]


def ellipse(cx, cy, text, out):
    out.append(f'<ellipse cx="{cx}" cy="{cy}" rx="{RX}" ry="{RY}" fill="{UC_FILL}" stroke="{UC_LINE}" stroke-width="1.5"/>')
    lines = wrap(text)
    for i, ln in enumerate(lines):
        y = cy + (i - (len(lines) - 1) / 2) * 16 + 5
        out.append(f'<text x="{cx}" y="{y:.1f}" text-anchor="middle" font-size="13.5" fill="{INK}">{escape(ln)}</text>')


def actor(x, y, name, out):
    out.append(f'<g stroke="{INK}" stroke-width="1.8" fill="none">'
               f'<circle cx="{x}" cy="{y-30}" r="11" fill="#fff"/>'
               f'<line x1="{x}" y1="{y-19}" x2="{x}" y2="{y+10}"/>'
               f'<line x1="{x-18}" y1="{y-8}" x2="{x+18}" y2="{y-8}"/>'
               f'<line x1="{x}" y1="{y+10}" x2="{x-15}" y2="{y+34}"/>'
               f'<line x1="{x}" y1="{y+10}" x2="{x+15}" y2="{y+34}"/></g>')
    for i, ln in enumerate(wrap(name, 16)):
        out.append(f'<text x="{x}" y="{y+54+i*16}" text-anchor="middle" font-size="14" font-weight="600" fill="{INK}">{escape(ln)}</text>')


def edge_point(cx, cy, tx, ty):
    """Điểm trên viền ellipse theo hướng tới (tx, ty)."""
    dx, dy = tx - cx, ty - cy
    if dx == 0 and dy == 0:
        return cx, cy
    k = 1 / ((dx / RX) ** 2 + (dy / RY) ** 2) ** 0.5
    return cx + dx * k, cy + dy * k


def spread(ys, gap=150):
    """Đẩy các actor cách nhau tối thiểu `gap` để không chồng lên nhau."""
    # giữ đúng thứ tự khai báo để mũi tên tổng quát hóa không cắt qua actor khác
    res = ys[:]
    for i in range(1, len(res)):
        if res[i] - res[i - 1] < gap:
            res[i] = res[i - 1] + gap
    return res


def diagram(name, title, system, rows, left, right=(), generalize=()):
    """rows: (use case, [actor trái], [(kiểu, use case phụ)])
    right: [(actor phải, [use case])]  generalize: [(con, cha)]"""
    out, pos = [], {}
    has_sec = any(r[2] for r in rows)
    box_w = (SEC_X + RX + 40 if has_sec else PRI_X + RX + 40) - BOX_X
    right_x = BOX_X + box_w + 100
    y = 120
    for uc, _, secs in rows:
        h = max(1, len(secs)) * ROW
        cy = y + h / 2
        pos[uc] = (PRI_X, cy)
        for i, (_, s) in enumerate(secs):
            pos[s] = (SEC_X, y + ROW / 2 + i * ROW)
        y += h
    box_h = y - 120 + 40
    height = y + 70
    width = right_x + (110 if right else 30)

    out.append(f'<rect x="{BOX_X}" y="80" width="{box_w}" height="{box_h}" rx="6" fill="{BOX}" stroke="{INK}" stroke-width="1.5"/>')
    out.append(f'<text x="{BOX_X + box_w/2}" y="104" text-anchor="middle" font-size="15" font-weight="700" fill="{INK}">{escape(system)}</text>')

    # vị trí actor trái = trung bình các use case nối tới
    ys = []
    for a in left:
        linked = [pos[uc][1] for uc, acts, _ in rows if a in acts]
        ys.append(sum(linked) / len(linked) if linked else 200)
    ys = spread(ys)
    apos = {a: (LEFT_ACTOR_X, yy) for a, yy in zip(left, ys)}
    rys = spread([sum(pos[u][1] for u in us) / len(us) for _, us in right]) if right else []
    for (a, _), yy in zip(right, rys):
        apos[a] = (right_x, yy)

    lines = []
    for uc, acts, secs in rows:
        cx, cy = pos[uc]
        for a in acts:
            ax, ay = apos[a]
            ex, ey = edge_point(cx, cy, ax, ay)
            lines.append(f'<line x1="{ax+22}" y1="{ay-4}" x2="{ex:.1f}" y2="{ey:.1f}" stroke="{INK}" stroke-width="1.2"/>')
        for kind, s in secs:
            sx, sy = pos[s]
            a0, a1 = ((cx, cy), (sx, sy)) if kind == "include" else ((sx, sy), (cx, cy))
            p0 = edge_point(*a0, *a1)
            p1 = edge_point(*a1, *a0)
            lines.append(f'<line x1="{p0[0]:.1f}" y1="{p0[1]:.1f}" x2="{p1[0]:.1f}" y2="{p1[1]:.1f}" stroke="{MUTED}" stroke-width="1.2" stroke-dasharray="6 4" marker-end="url(#open)"/>')
            mx, my = (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2
            lines.append(f'<text x="{mx:.1f}" y="{my-6:.1f}" text-anchor="middle" font-size="12" font-style="italic" fill="{MUTED}">«{kind}»</text>')
    for a, us in right:
        ax, ay = apos[a]
        for u in us:
            cx, cy = pos[u]
            ex, ey = edge_point(cx, cy, ax, ay)
            lines.append(f'<line x1="{ax-22}" y1="{ay-4}" x2="{ex:.1f}" y2="{ey:.1f}" stroke="{INK}" stroke-width="1.2"/>')
    for child, parent in generalize:
        (x0, y0), (x1, y1) = apos[child], apos[parent]
        lines.append(f'<line x1="{x0}" y1="{y0-44}" x2="{x1}" y2="{y1+76}" stroke="{INK}" stroke-width="1.4" marker-end="url(#tri)"/>')

    svg = [f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" font-family="{FONT}">',
           '<defs><marker id="open" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path d="M0,0 L10,5 L0,10" fill="none" stroke="#5a6575" stroke-width="1.4"/></marker>'
           '<marker id="tri" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="14" markerHeight="14" orient="auto"><path d="M0,0 L12,6 L0,12 Z" fill="#fff" stroke="#1d2733" stroke-width="1.2"/></marker></defs>',
           f'<rect width="{width}" height="{height}" fill="#fff"/>',
           f'<text x="24" y="40" font-size="22" font-weight="700" fill="{INK}">{escape(title)}</text>']
    svg += out + lines  # khung hệ thống, rồi các đường nối, rồi use case và actor ở trên cùng
    for uc, (cx, cy) in pos.items():
        ellipse(cx, cy, uc, svg)
    for a, (ax, ay) in apos.items():
        actor(ax, ay, a, svg)
    svg.append("</svg>")
    (OUT / f"{name}.svg").write_text("\n".join(svg), encoding="utf-8")
    print("wrote", name)


SYS = "Hệ thống ExamAI"
AD, GV, ND, SV, AI, WK = "Quản trị viên", "Giảng viên", "Người duyệt câu hỏi", "Sinh viên", "Mô hình AI (LLM)", "Worker hệ thống"

diagram("usecase-00-tong-quan", "Use case tổng quan – ExamAI", SYS, [
    ("Quản lý tài khoản & phân quyền", [AD], []),
    ("Quản lý dữ liệu đào tạo", [AD], []),
    ("Tổ chức kỳ thi tập trung", [AD], []),
    ("Xem nhật ký kiểm toán", [AD], []),
    ("Đăng nhập / đăng xuất", [AD, GV], []),
    ("Quản lý ngân hàng câu hỏi", [GV], []),
    ("Sinh câu hỏi bằng AI", [GV], []),
    ("Tạo & công bố kỳ thi theo lớp", [GV], []),
    ("Xem điểm & thống kê", [GV], []),
    ("Duyệt câu hỏi", [ND], []),
    ("Làm bài thi trực tuyến", [], []),
    ("Xem kết quả & lịch sử bài làm", [], []),
], left=[AD, GV, ND],
   right=[(AI, ["Sinh câu hỏi bằng AI"]),
          (SV, ["Đăng nhập / đăng xuất", "Làm bài thi trực tuyến", "Xem kết quả & lịch sử bài làm"]),
          (WK, ["Làm bài thi trực tuyến"])],
   generalize=[(ND, GV)])

diagram("usecase-01-quan-tri-vien", "Use case – Quản trị viên", SYS, [
    ("Đăng nhập", [AD], []),
    ("Quản lý tài khoản người dùng", [AD], [("extend", "Khóa / mở khóa tài khoản"), ("extend", "Cấp quyền duyệt câu hỏi")]),
    ("Quản lý môn học & chủ đề", [AD], []),
    ("Quản lý học kỳ", [AD], []),
    ("Quản lý lớp hành chính", [AD], [("extend", "Gán mã SV & lớp hành chính")]),
    ("Quản lý lớp học phần", [AD], [("extend", "Cập nhật đăng ký học")]),
    ("Phân công giảng viên – môn học", [AD], []),
    ("Tổ chức kỳ thi tập trung", [AD], [("include", "Chốt phạm vi & danh sách thí sinh")]),
    ("Đóng / xóa kỳ thi", [AD], []),
    ("Xem nhật ký kiểm toán", [AD], []),
], left=[AD])

diagram("usecase-02-giang-vien", "Use case – Giảng viên & Người duyệt câu hỏi", SYS, [
    ("Quản lý câu hỏi", [GV], [("include", "Gửi câu hỏi chờ duyệt"), ("extend", "Lưu trữ câu hỏi")]),
    ("Import câu hỏi từ file", [GV], [("include", "Xem trước & kiểm lỗi import")]),
    ("Tải lên tài liệu học liệu", [GV], []),
    ("Sinh câu hỏi bằng AI", [GV], [("include", "Chọn tài liệu nguồn"), ("include", "Gọi mô hình sinh câu nháp")]),
    ("Duyệt câu nháp do AI sinh", [GV], [("extend", "Xem câu hỏi tương tự")]),
    ("Tạo kỳ thi theo lớp học phần", [GV], [("include", "Chọn câu theo ma trận độ khó")]),
    ("Công bố kỳ thi", [GV], [("include", "Tạo snapshot đề & chốt thí sinh")]),
    ("Đóng kỳ thi bất đồng bộ", [GV], []),
    ("Công bố kết quả", [GV], []),
    ("Xem điểm & thống kê", [GV], []),
    ("Duyệt / từ chối câu hỏi", [ND], []),
], left=[GV, ND], right=[(AI, ["Gọi mô hình sinh câu nháp"])], generalize=[(ND, GV)])

diagram("usecase-03-sinh-vien", "Use case – Sinh viên", SYS, [
    ("Đăng nhập", [SV], []),
    ("Xem hồ sơ học tập", [SV], []),
    ("Xem danh sách kỳ thi", [SV], []),
    ("Bắt đầu / tiếp tục làm bài", [SV], [("include", "Xem hướng dẫn kỳ thi")]),
    ("Làm bài", [SV], [("include", "Lưu đáp án"), ("extend", "Đánh dấu xem lại")]),
    ("Nộp bài", [SV], [("extend", "Tự động nộp khi hết giờ")]),
    ("Xem kết quả", [SV], [("extend", "Xem đáp án & giải thích")]),
    ("Xem lịch sử bài làm", [SV], []),
], left=[SV], right=[(WK, ["Tự động nộp khi hết giờ"])])
