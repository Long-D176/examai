# Run Codex CLI on scripts/codex-nightly/ship-three-tests-r2.prompt.md (assigned by Claude, 2026-11-28): push daf2a74, login redesign, administrative-class removal to main in order.
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$runs = Join-Path $root 'docs\briefs\runs'
New-Item -ItemType Directory -Force $runs | Out-Null
$log = Join-Path $runs "ship-three-tests-r2-$stamp.log"
$last = Join-Path $runs "ship-three-tests-r2-$stamp.last.md"
Set-Location $root
$backup = Join-Path $root "backups\pre-ship-three-tests-r2-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
foreach ($p in 'apps\web\src', 'apps\api\src', 'apps\owner\src', 'apps\worker\src', 'tests', 'prisma', 'scripts\codex-qa100') { if (Test-Path (Join-Path $root $p)) { Copy-Item -Recurse (Join-Path $root $p) (Join-Path $backup ($p -replace '\\', '_')) } }
foreach ($f in 'AGENTS.md', 'scripts\usecase-diagrams.py') { if (Test-Path (Join-Path $root $f)) { Copy-Item (Join-Path $root $f) $backup } }
git diff HEAD | Out-File -Encoding utf8 (Join-Path $backup 'uncommitted.diff')
"[$(Get-Date -Format o)] Bat dau. Sao luu: $backup" | Out-File -Encoding utf8 $log
Get-Content -Raw -Encoding utf8 (Join-Path $root 'scripts\codex-nightly\ship-three-tests-r2.prompt.md') | & $codex exec -m gpt-6.1-sol -s workspace-write -c sandbox_workspace_write.network_access=true --skip-git-repo-check --color never -o $last - *>> $log
"[$(Get-Date -Format o)] Ket thuc, exit=$LASTEXITCODE" | Out-File -Append -Encoding utf8 $log


