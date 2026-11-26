# Run Codex CLI (gpt-6.1-sol) on docs/CODEX_TASK_QI_DOCX.md (assigned by Claude, 2026-11-26).
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$runs = Join-Path $root 'docs\briefs\runs'
New-Item -ItemType Directory -Force $runs | Out-Null
$log = Join-Path $runs "qi-docx-$stamp.log"
$last = Join-Path $runs "qi-docx-$stamp.last.md"
Set-Location $root
$backup = Join-Path $root "backups\pre-qi-docx-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
foreach ($p in 'apps\web\src', 'apps\api\src', 'tests') { Copy-Item -Recurse (Join-Path $root $p) (Join-Path $backup ($p -replace '\\', '_')) }
foreach ($f in 'STATUS.md', 'docs\DECISIONS.md') { Copy-Item (Join-Path $root $f) $backup }
"[$(Get-Date -Format o)] Bat dau. Sao luu: $backup" | Out-File -Encoding utf8 $log
Get-Content -Raw -Encoding utf8 (Join-Path $root 'scripts\codex-nightly\qi-docx.prompt.md') | & $codex exec -m gpt-6.1-sol -s workspace-write --skip-git-repo-check --color never -o $last - *>> $log
"[$(Get-Date -Format o)] Ket thuc, exit=$LASTEXITCODE" | Out-File -Append -Encoding utf8 $log
