# Run Codex CLI with page-drop.prompt.md (assigned by Claude, 2026-11-29): drop files anywhere on import screens.
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$runs = Join-Path $root 'docs\briefs\runs'
New-Item -ItemType Directory -Force $runs | Out-Null
$log = Join-Path $runs "page-drop-$stamp.log"
$last = Join-Path $runs "page-drop-$stamp.last.md"
Set-Location $root
$backup = Join-Path $root "backups\pre-page-drop-$stamp"
New-Item -ItemType Directory -Force $backup | Out-Null
foreach ($p in 'apps\web\src', 'apps\owner\src', 'tests', 'docs\DECISIONS.md', 'STATUS.md') { Copy-Item -Recurse (Join-Path $root $p) (Join-Path $backup ($p -replace '\', '_')) }
git diff HEAD | Out-File -Encoding utf8 (Join-Path $backup 'uncommitted.diff')
"[$(Get-Date -Format o)] start, backup=$backup" | Out-File -Encoding utf8 $log
Get-Content -Raw -Encoding utf8 (Join-Path $root 'scripts\codex-nightly\page-drop.prompt.md') | & $codex exec -m gpt-6.1-sol -s workspace-write -c sandbox_workspace_write.network_access=true --skip-git-repo-check --color never -o $last - *>> $log
"[$(Get-Date -Format o)] end, exit=$LASTEXITCODE" | Out-File -Append -Encoding utf8 $log
