# Run Codex CLI (gpt-6.1-sol) on docs/CODEX_TASK_SECURITY_HARDENING.md (assigned by Claude, 2026-11-26). Git HEAD is the full backup.
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$runs = Join-Path $root 'docs\briefs\runs'
New-Item -ItemType Directory -Force $runs | Out-Null
$log = Join-Path $runs "security-hardening-$stamp.log"
$last = Join-Path $runs "security-hardening-$stamp.last.md"
Set-Location $root
$backup = Join-Path $root "backups\pre-security-hardening-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
foreach ($p in 'apps\web\src', 'apps\api\src', 'tests') { Copy-Item -Recurse (Join-Path $root $p) (Join-Path $backup ($p -replace '\\', '_')) }
foreach ($f in 'STATUS.md', 'docs\DECISIONS.md', 'compose.yaml', 'apps\web\nginx.conf', 'prisma\seed.ts', 'scripts\backup-offsite.ps1') { Copy-Item (Join-Path $root $f) $backup }
"[$(Get-Date -Format o)] Bat dau. Sao luu: $backup" | Out-File -Encoding utf8 $log
Get-Content -Raw -Encoding utf8 (Join-Path $root 'scripts\codex-nightly\security-hardening.prompt.md') | & $codex exec -m gpt-6.1-sol -s workspace-write --skip-git-repo-check --color never -o $last - *>> $log
"[$(Get-Date -Format o)] Ket thuc, exit=$LASTEXITCODE" | Out-File -Append -Encoding utf8 $log
