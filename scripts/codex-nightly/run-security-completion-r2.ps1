# Run Codex CLI (gpt-6.1-sol) on docs/CODEX_TASK_SECURITY_COMPLETION_R2.md (assigned by Claude, 2026-11-26). Multi-round: rerun until TRANG_THAI: HOAN_TAT.
param([int]$Round = 1)
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$runs = Join-Path $root 'docs\briefs\runs'
New-Item -ItemType Directory -Force $runs | Out-Null
$log = Join-Path $runs "security-completion-r$Round-$stamp.log"
$last = Join-Path $runs "security-completion-r$Round-$stamp.last.md"
Set-Location $root
$backup = Join-Path $root "backups\pre-security-completion-r$Round-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
foreach ($p in 'apps\web\src', 'apps\api\src', 'apps\worker\src', 'tests', 'prisma', 'deploy') { if (Test-Path (Join-Path $root $p)) { Copy-Item -Recurse (Join-Path $root $p) (Join-Path $backup ($p -replace '\', '_')) } }
foreach ($f in 'STATUS.md', 'docs\DECISIONS.md', 'compose.yaml', 'compose.prod.yaml', '.github\workflows\ci.yml') { if (Test-Path (Join-Path $root $f)) { Copy-Item (Join-Path $root $f) $backup } }
"[$(Get-Date -Format o)] Bat dau vong $Round. Sao luu: $backup" | Out-File -Encoding utf8 $log
Get-Content -Raw -Encoding utf8 (Join-Path $root 'scripts\codex-nightly\security-completion-r2.prompt.md') | & $codex exec -m gpt-6.1-sol -s workspace-write -c sandbox_workspace_write.network_access=true --skip-git-repo-check --color never -o $last - *>> $log
"[$(Get-Date -Format o)] Ket thuc, exit=$LASTEXITCODE" | Out-File -Append -Encoding utf8 $log
