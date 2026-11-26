# Run Codex CLI on docs/CODEX_TASK_QUESTION_IMPORT.md (assigned by Claude, 2026-11-19).
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$runs = Join-Path $root 'docs\briefs\runs'
$log = Join-Path $runs "question-import-$stamp.log"
$last = Join-Path $runs "question-import-$stamp.last.md"
Set-Location $root

# Back up code before Codex edits.
$backup = Join-Path $root "backups\pre-question-import-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
foreach ($p in 'apps\web\src', 'apps\api\src', 'prisma', 'tests') { Copy-Item -Recurse (Join-Path $root $p) (Join-Path $backup ($p -replace '\\', '_')) }
"[$(Get-Date -Format o)] Bat dau. Sao luu: $backup" | Out-File -Encoding utf8 $log

Get-Content -Raw -Encoding utf8 (Join-Path $root 'scripts\codex-nightly\question-import.prompt.md') | & $codex exec -s workspace-write --skip-git-repo-check --color never -o $last - *>> $log
"[$(Get-Date -Format o)] Ket thuc, exit=$LASTEXITCODE" | Out-File -Append -Encoding utf8 $log
