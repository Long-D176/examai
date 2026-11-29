# Chạy Codex CLI với scripts/codex-nightly/lecturer-subjects.prompt.md (Claude giao, 2026-11-28): gán môn cho giảng viên khi tạo tay và khi nhập danh sách.
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$runs = Join-Path $root 'docs\briefs\runs'
New-Item -ItemType Directory -Force $runs | Out-Null
$log = Join-Path $runs "lecturer-subjects-$stamp.log"
$last = Join-Path $runs "lecturer-subjects-$stamp.last.md"
Set-Location $root
$backup = Join-Path $root "backups\pre-lecturer-subjects-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
foreach ($p in 'apps\web\src', 'apps\api\src', 'apps\owner\src', 'tests', 'docs\DECISIONS.md', 'docs\API.md') { if (Test-Path (Join-Path $root $p)) { Copy-Item -Recurse (Join-Path $root $p) (Join-Path $backup ($p -replace '\\', '_')) } }
git diff HEAD | Out-File -Encoding utf8 (Join-Path $backup 'uncommitted.diff')
"[$(Get-Date -Format o)] Bat dau. Sao luu: $backup" | Out-File -Encoding utf8 $log
Get-Content -Raw -Encoding utf8 (Join-Path $root 'scripts\codex-nightly\lecturer-subjects.prompt.md') | & $codex exec -m gpt-6.1-sol -s workspace-write -c sandbox_workspace_write.network_access=true --skip-git-repo-check --color never -o $last - *>> $log
"[$(Get-Date -Format o)] Ket thuc, exit=$LASTEXITCODE" | Out-File -Append -Encoding utf8 $log
