# Chạy Codex CLI để làm nốt việc sửa UI trang Admin (lên lịch 03:00 ngày 14/11/2026).
$ErrorActionPreference = 'Continue'
# PowerShell 5.1 mặc định gửi ASCII cho chương trình ngoài: ép UTF-8 để giữ tiếng Việt.
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$here = Join-Path $root 'scripts\codex-nightly'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$log = Join-Path $here "admin-ui-followup-$stamp.log"
$last = Join-Path $here "admin-ui-followup-$stamp.last.md"

Set-Location $root

# Sao lưu mã web trước khi Codex sửa.
$backup = Join-Path $root "backups\ui-before-codex-followup-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
Copy-Item -Recurse (Join-Path $root 'apps\web\src') $backup
Copy-Item (Join-Path $root 'apps\web\index.html') $backup
Copy-Item -Recurse (Join-Path $root 'tests') $backup

"[$(Get-Date -Format o)] Bat dau. Sao luu: $backup" | Out-File -Encoding utf8 $log

Get-Content -Raw -Encoding utf8 (Join-Path $here 'admin-ui-followup.prompt.md') |
  & $codex exec -s workspace-write --skip-git-repo-check --color never -o $last - *>> $log

"[$(Get-Date -Format o)] Ket thuc, exit=$LASTEXITCODE" | Out-File -Append -Encoding utf8 $log
