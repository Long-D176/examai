# Run Codex CLI (gpt-6.1-sol) on docs/CODEX_TASK_QI_BORDERS.md (assigned by Claude, 2026-11-20).
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$runs = Join-Path $root 'docs\briefs\runs'
New-Item -ItemType Directory -Force $runs | Out-Null
$log = Join-Path $runs "qi-borders-$stamp.log"
$last = Join-Path $runs "qi-borders-$stamp.last.md"
Set-Location $root
$backup = Join-Path $root "backups\pre-qi-borders-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
Copy-Item (Join-Path $root 'apps\web\src\question-import.css') $backup
Copy-Item (Join-Path $root 'apps\web\src\pages\lecturer\QuestionImport.tsx') $backup
Copy-Item (Join-Path $root 'STATUS.md') $backup
"[$(Get-Date -Format o)] Bat dau. Sao luu: $backup" | Out-File -Encoding utf8 $log
Get-Content -Raw -Encoding utf8 (Join-Path $root 'scripts\codex-nightly\qi-borders.prompt.md') | & $codex exec -m gpt-6.1-sol -s workspace-write --skip-git-repo-check --color never -o $last - *>> $log
"[$(Get-Date -Format o)] Ket thuc, exit=$LASTEXITCODE" | Out-File -Append -Encoding utf8 $log
