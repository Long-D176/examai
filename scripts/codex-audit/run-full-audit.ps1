# Run Codex CLI for the full ExamAI audit (prompt: full-audit.prompt.md).
# Re-running continues from docs/audit/20261114/00-PROGRESS.md.
#
# -Sandbox danger-full-access (default): Codex can reach localhost PostgreSQL/Ollama, start dev servers and use pnpm.
#   The 13/11 and 14/11 runs showed workspace-write blocks all of these, so the runtime phases need it.
#   In this mode nothing but the prompt's rules stops Codex from writing outside the allowed folders.
# -Sandbox workspace-write: safe, but only phase A (inventory) and D (code review) can be completed.
param(
  [ValidateSet('danger-full-access', 'workspace-write', 'read-only')]
  [string]$Sandbox = 'danger-full-access',
  [string]$Model = ''
)
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$root = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$here = Join-Path $root 'scripts\codex-audit'
$codex = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$log = Join-Path $here "full-audit-$stamp.log"
$last = Join-Path $here "full-audit-$stamp.last.md"
$auditDir = Join-Path $root 'docs\audit\20261114'
$auditDb = 'examai_audit_test'

Set-Location $root
New-Item -ItemType Directory -Force $auditDir | Out-Null
"[$(Get-Date -Format o)] Start. sandbox=$Sandbox" | Out-File -Encoding utf8 $log

function Invoke-Psql([string]$Database, [string]$Sql) {
  docker compose exec -T db psql -U examai -d $Database -Atc $Sql
}

# 1. PostgreSQL must be up; create the audit database if missing. The real database is never written.
$exists = Invoke-Psql 'postgres' "select 1 from pg_database where datname = '$auditDb'"
if ($LASTEXITCODE -ne 0) { 'PostgreSQL container is not reachable. Start Docker Desktop first.' | Tee-Object -Append $log; exit 1 }
if ($exists -ne '1') { Invoke-Psql 'postgres' "create database $auditDb" | Out-File -Append -Encoding utf8 $log }

# 2. Baseline of the working tree and of write counters on the real database, to verify afterwards.
git status --short | Out-File -Encoding utf8 (Join-Path $here "git-status-before-$stamp.txt")
$statSql = "select tup_inserted, tup_updated, tup_deleted from pg_stat_database where datname = 'examai'"
$before = Invoke-Psql 'postgres' $statSql
"examai write counters before (ins|upd|del): $before" | Out-File -Append -Encoding utf8 $log

# 3. Run Codex.
$codexArgs = @('exec', '-s', $Sandbox, '-C', $root, '--color', 'never', '-o', $last)
if ($Model) { $codexArgs += @('-m', $Model) }
$codexArgs += '-'
Get-Content -Raw -Encoding utf8 (Join-Path $here 'full-audit.prompt.md') | & $codex @codexArgs *>> $log
$exit = $LASTEXITCODE

# 4. Post-checks.
$after = Invoke-Psql 'postgres' $statSql
"examai write counters after  (ins|upd|del): $after" | Out-File -Append -Encoding utf8 $log
git status --short | Out-File -Encoding utf8 (Join-Path $here "git-status-after-$stamp.txt")
"[$(Get-Date -Format o)] End, exit=$exit" | Out-File -Append -Encoding utf8 $log

"Codex exit code : $exit"
"Final message   : $last"
"Reports         : $auditDir"
"examai counters : before $before / after $after (the running Docker app also writes here: sessions, audit log)"
'Changed outside the allowed folders (should be empty apart from STATUS.md):'
Compare-Object (Get-Content (Join-Path $here "git-status-before-$stamp.txt")) (Get-Content (Join-Path $here "git-status-after-$stamp.txt")) |
  Where-Object { $_.SideIndicator -eq '=>' -and $_.InputObject -notmatch 'docs/audit/|tests/audit/|playwright\.audit\.config\.ts|scripts/codex-audit/|test-results/|STATUS\.md' } |
  ForEach-Object { $_.InputObject }
