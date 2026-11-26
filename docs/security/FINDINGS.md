# Phát hiện bảo mật — lượt hoàn tất 2026-11-26

| Mã | Mức | Tái hiện / nguyên nhân | Sửa và hồi quy |
|---|---|---|---|
| SEC-001 | Chấp nhận rủi ro theo quyết định người dùng, có audit | Vòng 2 người dùng chọn “Cho tự duyệt, có ghi log”. | Bỏ chặn chủ sở hữu ở approve/reviewable/bulk. Audit trong transaction ghi `diff.metadata.selfApproval` cho từng câu thực sự duyệt; Admin lọc true/false qua API và màn Nhật ký. SEC-007 kiểm đơn/bulk được phép và có cờ; vẫn kiểm quyền môn/reviewer, trạng thái/version/chất lượng. D125 thay D119. |
| SEC-002 | Cao (dependency) | `pnpm audit --prod --audit-level high`: GHSA-7589-6fvf-x4pw, Effect <=3.22.0 qua Prisma CLI. | Override chính xác 3.22.1, lockfile mới; audit 0 High/Critical, 1 Moderate. Không sửa policy audit. |
| SEC-003 | Thấp | LoginDto không chuẩn hóa khoảng trắng trước IsEmail; thông báo 400 khác với sai mật khẩu mặc dù tracker đã chuẩn hóa đúng. | Transform trim/lowercase trước validate; test SEC-009 thử đổi chữ hoa/khoảng trắng và giả XFF, 429 vẫn cùng bucket. |
| SEC-004 | Thấp (hợp đồng API) | Câu không có trong snapshot trả 404 sau khi đã xác minh chủ bài, khác yêu cầu 400 của brief. | `AttemptsService.save` trả 400 ở nhánh câu ngoài snapshot; nhánh bài người khác vẫn 404. SEC-001/003 kiểm hai ranh giới riêng. |

## Phân loại bằng chứng Claude và xử lý vòng 2

Claude đã chạy ngoài sandbox; nguồn `CLAUDE_RUN_20261126.md`, báo cáo gốc `output/security-scan/` giữ nguyên. Kết quả mới dùng `output/security-scan-r2/`; Docker bị sandbox chặn nên chưa xác nhận sạch sau sửa. Không viết lại lịch sử git; chưa thấy secret thật trong 40 finding mà Claude đã phân loại.

| Finding | Phân loại | Xử lý vòng 2 / nghiệm thu |
|---|---|---|
| Gitleaks 39 SHA-256 manifest + 1 ID hash audit CSV | Dương tính giả, bằng chứng Claude | `.gitleaks.toml` extends default, AND đường dẫn manifest + dòng chỉ chứa hash; CSV chỉ allowlist đúng Secret ID hash đã xác minh (không cả dòng/tệp). CI và script dùng config này. Cần quét lại toàn lịch sử. Không allowlist secret khác trong cùng tệp. |
| Semgrep 17 action tag mutable | Thật, supply chain | Ghim mọi uses SHA từ GitHub API chính chủ, comment tag; `output/security-completion-r2/action-pins.json`. Cần actionlint/Semgrep mới. |
| workflow-run-target-code-checkout | Gia cố ranh giới tin cậy | Guard push + main + head_repository==github.repository + success; checkout đúng SHA, đòi cả CI/Security cùng SHA thành công; quyền packages chỉ build. Suppression riêng checkout do rule không hiểu job guard, có lý do ngay dòng code. PR/fork không được build deploy. |
| pnpm missing minimumReleaseAge | Thật, gia cố | 1440 phút, pnpm 10.17.1 install frozen đạt; giữ phiên bản package manager. |
| pnpm trustPolicy/blockExoticSubdeps | Hạn chế phiên bản được ghi nhận | Chỉ có từ 10.21/10.26; không hỗ trợ ở 10.17.1. D128 và suppression đúng hai rule ở packages, không tắt ruleset hay bịa tùy chọn hoạt động. |
| nginx `$host` ở deploy và apps/web | Thật, hardening | Host upstream cố định examai-api; không dựng URL từ Host client. Cần Semgrep/nginx runtime mới. |
| SHA1 nhóm context trong ml | Không dùng bảo mật | Chỉ ID gom nhóm chia tập dữ liệu, thêm usedforsecurity=False và comment; không thay thuật toán gây đổi split. |
| TLS verify=False staging | Chấp nhận giới hạn local | Đích cố định localhost:8443, chứng chỉ internal; nosemgrep có lý do tại request. Không tắt xác minh production. |
| Trivy api/worker mỗi image 10 High trong npm global | Thật, dependency image | Runtime bỏ npm/corepack/yarn và symlink; CMD/health/migrate dùng node, tools dùng build stage. Cần build/inspect/Trivy lại. Web cũ 0 theo Claude, không suy ra image mới sạch. |
| OSV 9 advisory dev (vitest/@vitest/mocker/tinypool/playwright/minimatch/uuid) | Thật | Vitest 4.1.12 không còn tinypool cũ; Playwright 1.55.1; overrides chính xác minimatch 9.0.9→11.0.1 và uuid 8.3.2→11.1.1. Audit cả dev và test lại; OSV cần chạy lại. |
| Hadolint | Không finding trong 3 Dockerfile cũ (Claude) | Runtime Dockerfile đã đổi nên phải chạy lại. |
| ZAP HSTS lặp | Thật | Helmet production tắt HSTS, Caddy duy nhất. Smoke đếm rawHeaders đúng 1; cần quét lại. |
| ZAP Private IP Disclosure | Dương tính giả (Claude) | Placeholder 192.168.10.0/24 ở IntegrityPanel, không là IP hạ tầng. |
| ZAP Unexpected Content-Type | SPA fallback cần phân loại theo route | Chưa có 500 trong ~325 URL API scan cũ; không tắt finding chung. Giữ báo cáo, chạy lại script full/API sau sửa. |

Semgrep báo nhiều fixpoint timeout trong báo cáo gốc: đây là giới hạn phân tích, không phải chứng minh các đường đó sạch. Giữ warning và chạy lại; không bỏ test/ruleset để lấy kết quả xanh.

Base image Node 22 và nginx đã ghim digest (`output/security-completion/t06-digests.log`). Claude đã build/quét vòng 1; vòng 2 cần build/quét lại runtime đã thay đổi. Không đưa nguyên văn học liệu, session hoặc mật khẩu vào bằng chứng.
