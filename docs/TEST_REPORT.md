## 2026-11-18 — QA 100: tiếp quản sau Codex (Claude)

Codex hết quota sau vòng 3 (runner 63/100); Claude tiếp quản, viết phần còn thiếu của bộ `tests/qa100` và sửa lỗi gốc. Lượt runner `-VerifyOnly` run 20261118-2141: **mọi gate xanh** (lint 0 lỗi, typecheck, unit API 118/worker 145/web 46, integration, build, pytest, `pnpm audit --prod` 0 high/critical, e2e, academic) và **QA100 59/59 test nhanh đạt từ DB sạch**; I03 (@slow, Ollama `qwen3:4b-instruct-2507-q4_K_M`) 5/5 câu hợp lệ trong 41 s, tự kiểm khớp 5/5. Tải 100 SV × 40 câu: save p95 27 ms, submit p95 72 ms, 0% lỗi. Ma trận quyền 106 route × 4 vai trò: 0 sai lệch.

Lỗi mới đã sửa: QA-012 kỳ thi đóng sớm biến mất khỏi danh sách thí sinh; QA-013 tác giả không thấy lý do bị từ chối; QA-014 không giới hạn độ dài trường chữ; QA-015 thông báo "File too large" tiếng Anh; QA-016 trang Kỳ thi GV tràn ngang ở 375px. X06: `vite`/`@vitejs/plugin-react` chuyển sang devDependencies (chỉ dùng lúc build; image web là nginx tĩnh) — advisory picomatch vẫn còn trong công cụ build, chưa có bản vá. Lượt chấm cuối `run-20261118-2153`: **runner 100/100 kể cả @slow** (QA100 60/60, `docs/qa100/RUNNER-SCORE.json`); chi tiết [REPORT.md](qa100/REPORT.md).

## 2026-11-18 — QA 100 (Codex)

Vòng 2/12, run 20261118-1654: runner đầu vòng báo **53/100**; chưa có điểm runner sau sửa. QA100 **33/33 đạt từ DB sạch (127.2s)**; lint/typecheck đạt, API unit **118/118**. Q02/Q03 import UI và chống trùng, E01 quyền, E07 vòng đời, S09/S10 hạn nộp/worker được xác minh. QA-010 sửa HTTP 403 cho lớp ngoài quyền; QA-011 sửa kỳ vọng mã lỗi test. Audit còn **1 high, 0 critical** (picomatch 4.0.7). Chưa đủ bằng chứng tổ chức thi thật hoặc đạt 100/100. Chi tiết tại [REPORT.md](qa100/REPORT.md).

## 2026-09-19 - Kỳ thi bất đồng bộ

| Nhóm           | Lệnh                                                               | Kết quả                                          |
| -------------- | ------------------------------------------------------------------ | ------------------------------------------------ |
| Migration      | `pnpm db:migrate`                                                  | PASS - áp dụng `202609190004_asynchronous_exams` |
| Typecheck      | `pnpm typecheck`                                                   | PASS                                             |
| Unit và schema | `pnpm test`                                                        | PASS - API 15, web 5, worker 3                   |
| Build          | `pnpm build`                                                       | PASS - API, worker, web, contracts               |
| E2E vòng đời   | `pnpm exec playwright test tests/e2e/assessment-lifecycle.spec.ts` | PASS - 2/2                                       |

Đã kiểm tra deadline chung cho kỳ thi đồng bộ, deadline theo thời điểm bắt đầu cho kỳ thi bất đồng bộ, hạn bắt đầu muộn nhất, validation cửa sổ thi và cột `Exam.mode` trong PostgreSQL.

## 2026-09-19 - Hạn nộp và nhiều lượt làm bài

| Nhóm                    | Lệnh                                                            | Kết quả                                                            |
| ----------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------ |
| Migration               | `pnpm db:migrate`                                               | PASS - áp dụng `202609190005_exam_attempt_limits`                  |
| Unit và schema          | `pnpm --filter @examai/api test`                                | PASS - 19 tests                                                    |
| Typecheck/build         | `pnpm typecheck`, `pnpm build`                                  | PASS                                                               |
| E2E tạo bài bất đồng bộ | `pnpm exec playwright test tests/e2e/asynchronous-exam.spec.ts` | PASS - lưu đúng hai mốc mở/đóng cách nhau 30 giờ và tối đa 25 lượt |

Đã kiểm tra tạo lượt kế tiếp với `attemptNumber` tăng tuần tự, chặn lượt vượt giới hạn, kỳ thi đồng bộ chỉ nhận một lượt và form bất đồng bộ không còn trường “Khoảng thời gian hoàn thành” hoặc “Hạn nộp sau (ngày)”.

## 2026-09-21 - Phân quyền kỳ thi tập trung

| Hạng mục       | Lệnh                                                                        | Kết quả         |
| -------------- | --------------------------------------------------------------------------- | --------------- |
| Unit API       | `pnpm --filter @examai/api test`                                            | PASS - 23 tests |
| Typecheck API  | `pnpm --filter @examai/api typecheck`                                       | PASS            |
| Typecheck Web  | `pnpm --filter @examai/web typecheck`                                       | PASS            |
| Unit Web       | `pnpm --filter @examai/web test`                                            | PASS - 5 tests  |
| E2E phân quyền | `pnpm exec playwright test tests/e2e/asynchronous-exam.spec.ts --workers=1` | PASS - 2 tests  |

Đã kiểm tra backend từ chối giảng viên tạo `SYNCHRONOUS`, cho phép giảng viên tạo `ASYNCHRONOUS`, và cho phép Admin tạo cả hai chế độ. E2E xác nhận giao diện Giảng viên không có lựa chọn “Tập trung”, tạo đúng kỳ thi bất đồng bộ; giao diện Admin có cả hai lựa chọn và tạo đúng kỳ thi tập trung trong PostgreSQL.

## 2026-11-14 - Sau kiểm toán độc lập và sửa lỗi

Windows 11, Node 22.23.5, pnpm 10.17.1, PostgreSQL 17 (Docker), Chrome cài sẵn (`PLAYWRIGHT_CHANNEL=chrome`), database `examai_audit_test` dựng lại từ schema rỗng.

| Nhóm | Lệnh | Kết quả |
| --- | --- | --- |
| Migration/seed | `pnpm db:migrate`, `pnpm db:seed` | PASS - 14 migration trên DB rỗng |
| Lint/typecheck/build | `pnpm lint`, `pnpm typecheck`, `pnpm build` | PASS - 0 lỗi lint, 30 cảnh báo `exhaustive-deps` |
| Unit | `pnpm test` | PASS - API 86, worker 133, web 26 |
| Integration | `pnpm test:integration` | PASS - API 27, worker 15 |
| Python | `ml\.venv\Scripts\python -m pytest` | PASS - 124 |
| E2E | `pnpm test:e2e`, `pnpm test:academic`, `pnpm test:ai` | PASS - 20, 9, 2 |
| Dependency | `pnpm audit --prod` | PASS - 0 advisory |
| Backup/restore | `scripts/backup.ps1 -Database examai_audit_test`, `scripts/restore-test.ps1 -SourceDatabase examai_audit_test` | PASS - và từ chối đúng dump hỏng, checksum sai, đích không `_test` |
| Docker | `docker compose build` | PASS - chưa tạo lại container |

Tải 100 thí sinh (đo trước khi sửa, `docs/audit/20261114/02-gates.md`): save p95 24 ms, submit p95 75 ms, 0% lỗi. Chưa đo lại sau khi đổi `clock_timestamp()` và khóa dòng khi duyệt câu.
