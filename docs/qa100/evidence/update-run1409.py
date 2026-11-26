"""Update this round's documentation from the actual Playwright report (no DB access)."""
import json
import re
from pathlib import Path
from datetime import datetime, timezone

root = Path.cwd()
base = root / 'docs/qa100'
def read(path):
    return Path(path).read_text(encoding='utf-8-sig')
def write(path, text):
    Path(path).write_text(text, encoding='utf-8')

result = json.loads(read(root / 'test-results/qa100/results.json'))
assert result['stats']['unexpected'] == 0 and result['stats']['expected'] == 21
assert not result.get('errors')
write(base / 'evidence/run1409-final.json', json.dumps(result, ensure_ascii=False, indent=2))
tests = {}
def walk(suite):
    for spec in suite.get('specs', []):
        code = spec['title'].split()[0]
        assert spec['ok']
        tests.setdefault(code, []).append(spec['title'])
    for child in suite.get('suites', []):
        walk(child)
for suite in result['suites']:
    walk(suite)
score = json.loads(read(base / 'SCORE.json'))
score.update(round=1, updatedAt=datetime.now(timezone.utc).isoformat(), runId='20261118-1409')
for item in score['items']:
    code = item['id']
    if code in tests:
        item.update(status='PASS', tests=tests[code], evidence=['docs/qa100/evidence/run1409-final.json'],
                    note='Chạy thật từ DB sạch, run 20261118-1409; không mock phần được kiểm.')
    if code in ['S04', 'S05', 'S07', 'S08']:
        item['defects'] = ['QA-005'] + (['QA-004'] if code == 'S04' else [])
    if code == 'R02': item['defects'] = ['QA-006']
    if code in ['G01', 'G02']:
        item['evidence'] = [f'docs/qa100/evidence/run1409-{"lint" if code == "G01" else "typecheck"}-final.log']
    if code == 'X06':
        item.update(status='FAIL', evidence=['docs/qa100/evidence/run1409-audit.json', 'docs/qa100/evidence/run1409-picomatch-version.log'])
    if code == 'O04':
        item.update(status='PASS', tests=['Đối chiếu tài liệu với JSON 21/21 và phản hồi runner 21/100'],
                    evidence=['docs/qa100/REPORT.md', 'README.md', 'STATUS.md', 'docs/TEST_REPORT.md'],
                    note='Đồng bộ tài liệu run 20261118-1409; không tuyên bố 100/100.')
rubric = json.loads(read(root / 'scripts/codex-qa100/rubric.json'))
assert {i['id'] for i in score['items']} == {i['id'] for i in rubric['items']}
write(base / 'SCORE.json', json.dumps(score, ensure_ascii=False, indent=2) + '\n')

summary = ('Vòng 1/12, run 20261118-1409: runner trước báo **21/100**; chưa có điểm runner mới. '
           'QA100 hiện **21/21 đạt từ DB sạch**, lint/typecheck đạt, unit web **46/46**. '
           'Sửa thao tác test radio ẩn (QA-005), sửa scanner phân biệt cờ quyền với điểm (QA-006); '
           'kiểm lại nút bỏ chọn đã có (QA-004). Bổ sung Q01/Q04/Q05, R02 và S11. '
           'Audit production vẫn **1 high**, picomatch mới nhất 4.0.7. Chưa đủ bằng chứng tổ chức thi thật hoặc đạt 100/100. '
           'Chi tiết tại [REPORT.md](docs/qa100/REPORT.md).')
for name in ['README.md', 'STATUS.md', 'docs/TEST_REPORT.md']:
    target = root / name
    text = read(target)
    text = re.sub(r'^## 2026-11-18 — QA 100 \(Codex\)\n.*?(?=\n#)', '', text, count=1, flags=re.S).lstrip()
    write(target, '## 2026-11-18 — QA 100 (Codex)\n\n' + summary.replace('(docs/qa100/REPORT.md)', '(qa100/REPORT.md)' if name.startswith('docs/') else '(docs/qa100/REPORT.md)') + '\n\n' + text)

table = '''| Nhóm | Trạng thái | Việc dở |
|---|---|---|
| G | Cổng cũ đạt; lint/typecheck chạy lại đạt | Runner xác minh lại toàn bộ; unit web 46/46 |
| A | A01/A02/A04/A05/A06 PASS | A03 giới hạn mặc định, A07 hồ sơ |
| D | D04 PASS | D01–D03/D05–D08: câu chuyện admin, audit |
| Q | Q01/Q04/Q05 PASS qua HTTP | Import ba định dạng, Q06/Q07 và UI review |
| I | UNVERIFIED | PDF, mock đến accept, Ollama thật, fault/restart |
| E | UNVERIFIED | Helper đã tạo/công bố thật; chưa đủ từng mục E |
| S | S02–S08/S11/S12 PASS | S01, S09 giữ khóa qua hạn, S10 worker restart |
| R | R01/R02/R03 PASS | Thống kê, giám sát, CSV/admin, lịch sử R04–R06 |
| X | X06 FAIL | Ma trận 106 endpoint × 5, XSS/CORS/giới hạn/log |
| O | O04 PASS | Load, restore, mọi viewport/theme O01–O03 |
'''
old_progress = read(base / '00-PROGRESS.md')
history = old_progress[old_progress.index('## Nhật ký'):old_progress.index('## Vòng sau')]
write(base / '00-PROGRESS.md', '# QA100 — tiến độ\n\n' + summary + '\n\n' + table + '\n' + history + '''
## Nhật ký vòng 1/12 — run 20261118-1409

- 14:10–14:21 ngày 18/11/2026: đọc tiến độ, đặc tả và runner; giữ thay đổi người dùng.
- Tái hiện 12/16 đạt, bốn test S04/S05/S07/S08 trượt do nhấp radio ẩn. Sửa QA-005, vẫn giữ assert checked, Space/Enter, offline thật và DB revision.
- Thêm Q01/Q04/Q05, R02, S11; lượt kế 20/21, R02 scanner nhầm permissions.score=false. QA-006 sửa scanner với assert quyền false tường minh.
- Lượt cuối 21/21, 0 skip/retry; lint/typecheck 0 lỗi; web unit 46/46. Không sửa mã sản phẩm trong run này.
- Chuyển PASS: A06, Q01/Q04/Q05, S03–S08/S11, R01–R03, O04. X06 vẫn FAIL, các mục chưa chạy giữ UNVERIFIED.
- Kết thúc theo PID trong evidence/pids.json; kiểm sáu cổng và bốn container ở evidence/run1409-cleanup.json.

## Vòng sau bắt đầu từ đâu

1. Đọc phản hồi runner mới; ưu tiên test trượt nếu có. Không làm lại các mục đã PASS khi mã liên quan không đổi.
2. S09/S10: HTTP giữ khóa qua hạn, worker-off finalize và restart với thời gian thật; thêm script quản lý PID có ghi bằng chứng.
3. Câu chuyện Admin 2 lớp hành chính + GV + 4 SV → lớp học phần → Q import → E wizard/snapshot → S → R báo cáo.
4. Thêm A03 với API giới hạn mặc định có quản lý PID an toàn; A07 hồ sơ. Không đổi server chính từ giới hạn 1000 gây nhiễu test khác.
5. X01 ma trận 106 endpoint × 5 danh tính; I03/O01/O02 @slow và O03 chưa viết. Không có BLOCKED_USER/ENV được dùng để thay việc chưa làm.
''')

write(base / '02-scenarios.md', '''# Kịch bản QA100 — run 20261118-1409

21 test chạy thật, HTTP/PostgreSQL/Chrome, worker mock chỉ dành cho harness; chưa kiểm AI. Không skip, retry hoặc mock phần đang kiểm.

| Mã | Bước / kỳ vọng | File |
|---|---|---|
| A01/A02/A04/A05 | UI ba vai trò, lỗi đồng nhất; cookie/thu hồi/hết hạn; khóa và đổi mật khẩu | a-auth.spec.ts |
| A06 | Thiếu/sai CSRF trên auth/users/academics/questions/imports/knowledge/ai/exams/results/attempts/events → 403 | a-auth.spec.ts |
| D04 | 33 học kỳ; UI không tạo/xóa, API POST/DELETE → 403 | d-admin.spec.ts |
| Q01 | 3/5 phương án, trống, trùng NFC/trim/case, 0/2 đáp án → 400; hợp lệ → DRAFT | q-questions.spec.ts |
| Q04 | UNKNOWN không duyệt; phân loại EASY rồi duyệt được | q-questions.spec.ts |
| Q05 | Lý do rỗng bị chặn; từ chối lưu lý do; đọc v1 → sửa v2 → duyệt v1 409, v2 vẫn PENDING, duyệt v2 thành công | q-questions.spec.ts |
| S02/S03/S12 | Double-start một lượt; 3 câu giữ thứ tự khi reload/relogin; IDOR đọc/ghi/nộp 404 | s-attempt.spec.ts |
| S04 | Click label, Space đổi, bỏ chọn, đánh dấu, Enter và điều hướng; đọc lại giá trị lưu | s-room.spec.ts |
| S05 | Offline trình duyệt → lỗi; online tự gửi lựa chọn cuối; DB đúng, save revision cũ 409 | s-room.spec.ts |
| S06 | Phương án câu khác/UUID giả 400, revision không đổi | s-room.spec.ts |
| S07 | Listener JSON từ login qua làm bài/nộp và GET trực tiếp; cấm khóa bí mật và marker context/explanation | s-room.spec.ts |
| S08 | Hộp xác nhận, hủy, nộp; nộp lần hai không đổi điểm/thời điểm DB | s-room.spec.ts |
| S11 | Hai lượt khác ID và đúng số thứ tự, lượt ba 403; không đủ thời lượng trước đóng 403 | s-attempt.spec.ts |
| R01 | Trọng số 1/2/3 và 1/1/1998; tính tay 1.67 và .005 → .01 | r-results.spec.ts |
| R02 | Submit, my/exams/detail/course-sections, attempt/result không điểm/đáp án; permissions đóng; UI chờ công bố | r-results.spec.ts |
| R03 | 4 tổ hợp quyền công bố, API trường vắng/hiện, UI điểm/đáp án/lời giải đúng quyền | r-results.spec.ts |

Helper story.ts thực hiện tạo câu → gửi duyệt → duyệt → tạo đề → scope → preview → publish qua API; mỗi bài có 3 câu khác nội dung. Dùng lớp seed chung, chưa thay thế câu chuyện Admin mới. Các mục không có trong bảng chưa được phủ đủ; chưa có @slow.
''')

with (base / '01-inventory.md').open('a', encoding='utf-8') as f:
    f.write('''
## Đối chiếu run 20261118-1409

Đã chạy lại AST trên controller hiện tại: vẫn 106 method/path (evidence/endpoints.json). Bảng gốc là inventory, cột coverage gốc chỉ là mốc ban đầu; bảng dưới cập nhật phần đã thêm, không suy quyền runtime từ decorator.

| Endpoint / màn hình | Rubric | Kiểm thử cập nhật |
|---|---|---|
| POST/PATCH/GET questions; submit-review/approve/reject | Q01/Q04/Q05 | q-questions.spec.ts, HTTP thật |
| Endpoint ghi mỗi module | A06 | a-auth.spec.ts thiếu/sai CSRF |
| start/view/save/submit; phòng thi | S02–S08/S11/S12 | s-attempt.spec.ts + s-room.spec.ts |
| result/my-exams/my-course-sections; trang kết quả | R01–R03 | r-results.spec.ts, API/UI/DB |
| publish-results/lifecycle FORCE | R03 | Thiết lập tổ hợp công bố; chưa đủ E07 |
| worker | I/S10 | Chỉ khởi động; chưa test hành vi recovery |
| script inventory | X01 | Đã chạy lại; chưa ma trận quyền |
''')

with (base / '03-run-log.md').open('a', encoding='utf-8') as f:
    f.write('''
## Vòng 1/12 — run 20261118-1409, 14:10–14:21

Mọi lệnh dùng DATABASE_URL tường minh examai_qa100_test. Trước Playwright có in tên/guard DB; config guard lại trước reset, migrate, seed. Chrome cài sẵn, không tải trình duyệt.

| Lệnh | Kết quả / thời lượng | Bằng chứng |
|---|---|---|
| pnpm.cmd exec playwright test --config playwright.qa100.config.ts (trước) | 12/16, 3.6 phút; label intercepts pointer events | run1409-before.log/json |
| Cùng lệnh sau QA-005 + 5 test mới | 20/21, 42.5s; scanner permissions.score | run1409-r02-red.log/json |
| Cùng lệnh sau QA-006 | 21/21, 43.0s; JSON không errors | run1409-final.log |
| Xác nhận exit native qua cmd redirect | Xem exitCode, 21/21; xác minh vì PowerShell ghi NativeCommandError từ warning stderr ở lần trước | run1409-confirm.log, run1409-exit.json, run1409-final.json |
| pnpm.cmd lint / typecheck | exit 0/0; không đo riêng; 15 warning any cũ, 0 lỗi | run1409-lint-final.log, run1409-typecheck-final.log |
| pnpm.cmd --filter @examai/web test | 46/46, 1.00s | run1409-web-unit.log |
| pnpm.cmd audit --prod --json | exit 1, 1 high / 0 critical | run1409-audit.json |
| pnpm.cmd view picomatch version | 4.0.7, chưa có phiên bản vá | run1409-picomatch-version.log |
| node tests/qa100/scripts/inventory.mjs | 106 endpoint, <1s | endpoints.json |

Đường dẫn bằng chứng trong bảng tính từ docs/qa100/evidence. Không chạy lại integration/build/pytest/E2E/academic vì không đổi sản phẩm; bằng chứng vòng trước giữ nguyên, runner tự chạy lại các cổng này. Không ghi mật khẩu/cookie/JWT hay nội dung học liệu.
''')

defects = read(base / '04-defects.md')
defects = defects.replace('| Trung bình | 0 | 2 | 0 |', '| Trung bình | 0 | 4 | 0 |').replace('| Thấp | 0 | 0 | 0 |', '| Thấp | 0 | 1 | 0 |')
for code in ['QA-004', 'QA-005', 'QA-006']:
    start = defects.index('### ' + code)
    end = defects.find('\n### ', start + 1)
    if end < 0: end = len(defects)
    segment = defects[start:end].replace('Trạng thái: MỞ', 'Trạng thái: ĐÃ SỬA (run 20261118-1409)')
    segment += '\n- Kiểm lại: bộ QA100 cuối 21/21 đạt; evidence/run1409-final.json. Lint/typecheck đạt; unit web 46/46.\n'
    defects = defects[:start] + segment + defects[end:]
defects += '\nQA-002 kiểm lại run 1409: audit vẫn 1 high, registry vẫn 4.0.7; giữ MỞ. Không thay dependency hoặc che advisory.\n'
write(base / '04-defects.md', defects)

report = '''# Đánh giá ExamAI QA100 — vòng 1/12, run 20261118-1409

## Tóm tắt điều hành

Runner gần nhất báo **21/100** ở đầu vòng; chưa có điểm runner cho mã cuối vòng này. Bộ QA100 hiện **21/21 đạt từ DB sạch**. Không coi 21 test là 21 điểm hoặc tự cộng điểm. **Chưa đủ bằng chứng xác nhận sẵn sàng tổ chức thi thật.** Lint/typecheck đạt; unit web 46/46; audit còn 1 high. Mã sản phẩm không đổi trong run này; đã sửa hai lỗi test và kiểm lại thay đổi bỏ chọn có sẵn.

Năm rủi ro còn lại: (1) chưa ma trận mọi endpoint × 5 danh tính; (2) S09/S10 deadline sau khóa và worker restart chưa có HTTP/UI QA100; (3) import ba định dạng và snapshot/roster chưa đủ kiểm; (4) Ollama thật, AI chết trong lúc thi, tải và khôi phục chưa chạy; (5) picomatch 4.0.7 còn advisory high, registry chưa có bản mới.

## Mười nhóm

Điểm từng nhóm không được runner cung cấp ở đầu vòng; chỉ có tổng 21/100. Cột điểm không suy từ tự khai PASS.

| Nhóm | Điểm runner / tối đa | Nhận xét |
|---|---|---|
| G | Chưa cung cấp / 12 | Lint/typecheck chạy lại; unit web 46/46. Cổng khác giữ bằng chứng cũ, runner sẽ kiểm lại |
| A | Chưa cung cấp / 8 | 5 mục PASS; còn throttle mặc định và hồ sơ |
| D | Chưa cung cấp / 10 | 33 học kỳ và API khóa đạt; chưa đủ luồng admin mới |
| Q | Chưa cung cấp / 10 | Validation, UNKNOWN và stale review đạt qua HTTP; chưa import/UI đầy đủ |
| I | Chưa cung cấp / 8 | Chưa test sinh/accept hoặc model thật |
| E | Chưa cung cấp / 12 | Helper tạo/publish thật; chưa đủ kiểm quyền/snapshot/wizard |
| S | Chưa cung cấp / 18 | Đồng thời, thứ tự, UI, offline, revision, IDOR, nộp lặp, ASYNC đạt; thiếu S01/S09/S10 |
| R | Chưa cung cấp / 10 | Trọng số/half-up, chờ công bố, 4 tổ hợp quyền đạt; còn báo cáo/CSV/lịch sử |
| X | Chưa cung cấp / 8 | Audit FAIL; inventory 106 endpoint chưa phải ma trận quyền |
| O | Chưa cung cấp / 4 | Tài liệu đã đồng bộ; chưa load/restore/responsive đầy đủ |

## Theo vai trò và trải nghiệm

**Admin.** Đăng nhập Chrome thật, khóa phiên SV đang mở và mở khóa đã kiểm. Danh mục có 33 học kỳ, không nút tạo/xóa; API cũng chặn. Các trạng thái thành công/lỗi xác thực dùng tiếng Việt. Chưa kiểm câu chuyện 4 SV/2 lớp hành chính, phân công và audit đủ D01–D08; chưa kết luận mobile/bàn phím Admin. [Ảnh Admin](../../test-results/qa100/screenshots/a01-admin.png).

**Giảng viên.** Fixture qua HTTP tạo 3 câu khác nội dung, gửi/duyệt, tạo đề có trọng số, gán scope, preview và publish. Q01 từ chối số lượng sai, trống, trùng NFC/trim/case, sai số đáp án; Q04 UNKNOWN bị chặn; Q05 lý do rỗng bị chặn, lý do hợp lệ được lưu, duyệt phiên bản cũ 409 và bản mới vẫn chờ duyệt. Đây là bằng chứng nghiệp vụ API, chưa chứng minh thao tác UI ngân hàng/import/review/wizard. Chưa đánh giá đủ loading/rỗng/lỗi và gợi ý tương tự ở các trang đó. [Ảnh giảng viên](../../test-results/qa100/screenshots/a01-lecturer.png).

**Thí sinh.** UI thật chọn qua nhãn phương án, Space đổi radio, bỏ chọn, đánh dấu, Enter sang câu, bảng số câu hoạt động và dữ liệu lưu đúng. Refresh/relogin giữ thứ tự 3 câu và phương án. Offline thật hiện lỗi chưa lưu; online tự gửi lựa chọn cuối, DB xác nhận; revision cũ 409. Nộp có thể hủy trong hộp xác nhận, nộp lặp giữ điểm/thời điểm. ASYNC cho hai lượt đúng số thứ tự, chặn lượt ba và bắt đầu thiếu thời lượng. Chưa đo mọi viewport/theme, phím tắt chuyên biệt hoặc accessibility đầy đủ. [Ảnh thí sinh](../../test-results/qa100/screenshots/a01-student.png). Ảnh hiện là shell sau đăng nhập; chưa có bộ ảnh toàn bộ màn hình để kết luận O03.

**Worker/AI.** Harness khởi động worker mock cùng DB, có heartbeat và dừng PID. Chưa sinh PDF/job/accept trong QA100, chưa đánh giá chất lượng Ollama thật. Không dùng kết quả mock để nói model thật đạt; chưa gửi học liệu ra ngoài.

## Chất lượng hệ thống thi online

| Tiêu chí | Bằng chứng đã kiểm | Giới hạn |
|---|---|---|
| Toàn vẹn đề | Scanner S07 bắt JSON từ login qua thi/nộp, cấm khóa bí mật và marker riêng; IDOR 404, double-start một lượt | Chỉ luồng đã chạy; chưa mọi endpoint/snapshot/roster, chưa chứng minh chống gian lận tổng quát |
| Độ tin cậy | Offline thật → lỗi → tự gửi lại, giá trị cuối DB; nộp lặp ổn định | Chưa deadline sau khóa, worker chết hoặc AI chết đồng thời |
| Công bằng chấm | Tính tay 10×1/6=1.67; 10×1/2000=.005 làm tròn .01 | Chưa thống kê theo ID gốc và CSV toàn lớp |
| Công bố | Trước công bố không điểm/đáp án trên các endpoint SV và UI; permissions đều false; bốn tổ hợp sau công bố đúng | Chưa mọi màn hình lịch sử và toàn bộ tổ hợp Boolean |
| Bảo mật | Cookie/thu hồi/CSRF từng module, IDOR, validation đã chạy | XSS, CORS, limits, lỗi/log và ma trận quyền còn thiếu; audit high |
| Hiệu năng | Thời lượng test không phải đo tải | Chưa 100 SV × 40 câu, p95 save/submit |
| Vận hành | DB guard trước reset/migrate/seed, PID teardown; sáu cổng trống, bốn container giữ chạy | Chưa restore số dòng/quan hệ hoặc upload durability |
| Bảo trì | 21 test có mã rubric, no skip/retry; lint/typecheck và 46 web unit đạt | 15 warning any cũ; 106 endpoint còn thiếu test quyền; test API không thay UI walkthrough |

## Lỗi và kiểm toán cũ

QA-001/QA-003 giữ lịch sử sửa trước; QA-002 còn mở. QA-004 nút bỏ chọn đã có ở đầu vòng, được S04 xác minh; không nhận là sửa mới trong run này. QA-005 sửa thao tác test radio ẩn, giữ kiểm UI/DB/bàn phím. QA-006 sửa scanner nhầm permissions.score=false, thêm assert quyền đóng tường minh; không có bằng chứng điểm bị rò ở ca này. Chi tiết red/green trong [04-defects.md](04-defects.md).

| K | Tình trạng xác minh |
|---|---|
| K-001/K-002 | Integration vòng trước đạt; chưa HTTP QA100 giữ khóa/worker-off, không kết luận hoàn tất |
| K-003 | Đọc lại type/mode và cập nhật tài liệu vòng này; mô tả lịch sử giữ làm lịch sử |
| K-004 | Unit vòng trước; chưa import ba định dạng HTTP QA100 |
| K-005 | Bộ cũ từng xanh; phát hiện thêm selector radio lỗi thời QA-005, đã sửa và chạy đạt |
| K-006 | Chưa recreate/upload durability; Docker lifecycle bị cấm |
| K-007 | Không chạy CI từ xa; không suy local xanh là CI xanh |
| K-008 | Đã đối chiếu controller hiện hành, lint xanh; chưa đánh giá contract/refactor toàn bộ |
| K-009 | Chưa restore độc lập trong chuỗi này |
| K-010 | Q05 HTTP đọc v1 → sửa v2 → duyệt v1 trả 409, vẫn PENDING; bản hiện tại duyệt được |
| K-011 | Audit hiện tại high=1, critical=0; registry 4.0.7 chưa có bản mới |
| K-012 | Không rebuild image; chỉ xác nhận bốn container vẫn chạy |

## Chưa đạt và quyết định

SCORE.json đủ mọi ID rubric, không có tổng tự cộng. Mục chưa chạy đủ giữ UNVERIFIED; X06 FAIL. Chưa có BLOCKED_USER/ENV: công việc khó/chưa làm không phải môi trường chặn. [DECISIONS_NEEDED.md](DECISIONS_NEEDED.md) hiện không có quyết định nghiệp vụ mới. Còn thiếu câu chuyện liền mạch Admin tự tạo dữ liệu → GV → SV → báo cáo, dù helper hiện đi qua tạo/duyệt/publish/thi/chấm/công bố thật trên lớp seed.

## Tự chạy lại

PowerShell, tại repository root; không chạy hai bộ Playwright cùng lúc. Mỗi lần mở shell mới phải đặt lại URL tường minh và guard trước lệnh ghi:

```powershell
$env:DATABASE_URL='postgresql://examai:examai@localhost:5432/examai_qa100_test?schema=public'
$dbName=([uri]$env:DATABASE_URL).AbsolutePath.Trim('/')
Write-Output "DB=$dbName"
if ($dbName -ne 'examai_qa100_test' -or !$dbName.EndsWith('_test')) { throw 'Unsafe DB' }
$env:PLAYWRIGHT_CHANNEL='chrome'
pnpm.cmd lint
pnpm.cmd typecheck
pnpm.cmd test
pnpm.cmd test:integration
pnpm.cmd build
ml\\.venv\\Scripts\\python.exe -m pytest ml
pnpm.cmd test:e2e
pnpm.cmd test:academic
pnpm.cmd exec playwright test --config playwright.qa100.config.ts
pnpm.cmd audit --prod
```

Config QA tự reset schema → migrate → seed, bật API 3007/web 5180/worker mock, reuseExistingServer=false, workers=1, retries=0; dừng đúng PID. JSON chuẩn tại test-results/qa100/results.json, bản lưu evidence/run1409-final.json. Chưa có nhóm @slow nên lệnh trên chưa xác minh đủ 100 điểm. Lệnh audit hiện dự kiến exit 1. Các cổng ngoài QA không chạy lại trong vòng này vì không sửa sản phẩm; runner sẽ tự xác minh.
'''
write(base / 'REPORT.md', report)
print('Updated SCORE (all rubric IDs), progress, inventory, scenarios, run log, defects, REPORT, README/STATUS/TEST_REPORT.')
