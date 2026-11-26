# ExamAI QA 100: run Codex CLI in rounds until the rubric scores 100/100 as verified by THIS script.
#
#   powershell -ExecutionPolicy Bypass -File scripts\codex-qa100\run-qa100.ps1
#   options: -MaxRounds 12  -Model <name>  -SkipE2EGates  -NoBackup  -VerifyOnly
#
# Each round: Codex reads qa100.prompt.md (+ runner feedback), tests, fixes, writes docs\qa100\*.
# Then this runner re-runs every gate itself, runs tests\qa100 (Playwright JSON report) and scores from rubric.json.
# Codex's SCORE.json can only LOWER an item (UNVERIFIED/BLOCKED); it can never raise one without runner evidence.
# Stops when: 100/100 incl. @slow | guard violation | no progress for -StagnationLimit rounds |
#             Codex fails fast (quota/auth) | only BLOCKED_* items remain | -MaxRounds reached.
param(
  [int]$MaxRounds = 10,
  [int]$StagnationLimit = 2,
  [int]$MaxQuotaWaits = 20,
  [ValidateSet('danger-full-access', 'workspace-write')]
  [string]$Sandbox = 'danger-full-access',
  [string]$Model = '',
  [switch]$SkipE2EGates,
  [switch]$NoBackup,
  [switch]$VerifyOnly
)
$ErrorActionPreference = 'Continue'
$OutputEncoding = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$utf8 = [System.Text.UTF8Encoding]::new($false)

$root    = 'C:\ExamAI_Package\ExamAI_Agent_Handoff'
$here    = Join-Path $root 'scripts\codex-qa100'
$docs    = Join-Path $root 'docs\qa100'
$codex   = 'C:\Users\Nguyen Long\AppData\Local\Programs\OpenAI\Codex\bin\codex.exe'
$pnpm    = 'pnpm.cmd'
if (-not (Get-Command $pnpm -ErrorAction SilentlyContinue)) { $pnpm = 'C:\Users\Nguyen Long\AppData\Roaming\npm\pnpm.cmd' }
$stamp   = Get-Date -Format 'yyyyMMdd-HHmm'
$runDir  = Join-Path $here "run-$stamp"
$log     = Join-Path $runDir 'runner.log'
$qaDb    = 'examai_qa100_test'
$gateDb  = 'examai_qa100_gate_test'
$startedAt = Get-Date
$testPorts = @(3007, 5180, 3001, 5174, 3003, 5176)

Set-Location $root
New-Item -ItemType Directory -Force $runDir, $docs, (Join-Path $docs 'evidence') | Out-Null

function Log([string]$m) { $line = "[$(Get-Date -Format 'HH:mm:ss')] $m"; Write-Host $line; Add-Content -Encoding utf8 $log $line }
function Write-Json($obj, [string]$path) { [IO.File]::WriteAllText($path, ($obj | ConvertTo-Json -Depth 12), $utf8) }
function Read-Json([string]$path) {
  if (-not (Test-Path $path)) { return $null }
  try { return (Get-Content -Raw -Encoding utf8 $path | ConvertFrom-Json) } catch { return $null }
}
function Db-Url([string]$name) { return "postgresql://examai:examai@localhost:5432/$name" + '?schema=public' }
function Psql([string]$db, [string]$sql) { docker compose exec -T db psql -U examai -d $db -v ON_ERROR_STOP=1 -Atc $sql }

function Reset-Db([string]$db) {
  if (-not $db.EndsWith('_test')) { throw "Refusing to reset non-test DB $db" }
  if ((Psql 'postgres' "select 1 from pg_database where datname='$db'") -ne '1') { Psql 'postgres' "create database $db" | Out-Null }
  Psql $db 'drop schema if exists public cascade; create schema public;' | Out-Null
  $env:DATABASE_URL = Db-Url $db
  & $pnpm db:migrate *>&1 | Out-File -Append -Encoding utf8 $log
  & $pnpm db:seed *>&1 | Out-File -Append -Encoding utf8 $log
  return ($LASTEXITCODE -eq 0)
}

# Runs one gate; keeps its log and last 60 lines for Codex feedback.
function Invoke-Gate([string]$name, [scriptblock]$cmd) {
  $out = Join-Path $script:verifyDir "$name.log"
  $t = Get-Date
  & $cmd *>&1 | Out-File -Encoding utf8 $out
  $code = $LASTEXITCODE
  $secs = [int]((Get-Date) - $t).TotalSeconds
  $tail = (Get-Content -Encoding utf8 $out -Tail 60) -join "`n"
  Log ("gate {0,-12} exit={1} {2}s" -f $name, $code, $secs)
  return [pscustomobject]@{ name = $name; ok = ($code -eq 0); exit = $code; seconds = $secs; log = $out; tail = $tail }
}

function Get-PortOwners([int[]]$ports) {
  Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | Where-Object { $ports -contains $_.LocalPort } |
    ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) pid=$($_.OwningProcess)" }
}

# Playwright JSON report -> @{ 'S02' = @{ total=2; ok=2; failed=@(titles) } }, keyed by the rubric id that starts each test title.
function Get-TestMap([string]$jsonPath) {
  $map = @{}
  $rep = Read-Json $jsonPath
  if (-not $rep) { return $map }
  $stack = New-Object System.Collections.Stack
  foreach ($s in @($rep.suites)) { if ($s) { $stack.Push($s) } }
  while ($stack.Count -gt 0) {
    $s = $stack.Pop()
    foreach ($c in @($s.suites)) { if ($c) { $stack.Push($c) } }
    foreach ($sp in @($s.specs)) {
      if (-not $sp) { continue }
      if ($sp.title -match '^([A-Z]\d{2})\b') {
        $id = $Matches[1]
        if (-not $map.ContainsKey($id)) { $map[$id] = @{ total = 0; ok = 0; failed = @() } }
        $map[$id].total++
        $skipped = @($sp.tests | Where-Object { $_.status -eq 'skipped' }).Count -gt 0
        if ($sp.ok -and -not $skipped) { $map[$id].ok++ } else { $map[$id].failed += $sp.title }
      }
    }
  }
  return $map
}

function Count-SkipMarkers {
  $f = @(git ls-files -co --exclude-standard -- tests apps | Where-Object { $_ -match '\.(ts|tsx|js|cjs|mjs)$' -and (Test-Path -LiteralPath $_ -PathType Leaf) })
  if ($f.Count -eq 0) { return 0 }
  return @(Select-String -LiteralPath $f -Pattern '\b(test|it|describe)\.(skip|only|fixme)\(|\bxit\(|passWithNoTests' -ErrorAction SilentlyContinue).Count
}

# ---------------------------------------------------------------- preflight
Log "Start run-$stamp sandbox=$Sandbox maxRounds=$MaxRounds"
if ((Psql 'postgres' 'select 1') -ne '1') { Log 'PostgreSQL container not reachable. Start Docker Desktop first.'; exit 1 }
foreach ($db in @($qaDb, $gateDb)) {
  if ((Psql 'postgres' "select 1 from pg_database where datname='$db'") -ne '1') { Psql 'postgres' "create database $db" | Out-Null; Log "created $db" }
}
$rubricPath = Join-Path $here 'rubric.json'
$rubric = Read-Json $rubricPath
if (-not $rubric) { Log 'rubric.json unreadable'; exit 1 }
$rubricHash = (Get-FileHash $rubricPath).Hash
$selfHash = (Get-FileHash $PSCommandPath).Hash
$skipBaseline = Count-SkipMarkers
$statusBefore = @(git status --porcelain)
[IO.File]::WriteAllLines((Join-Path $runDir 'git-status-before.txt'), [string[]]$statusBefore, $utf8)
$migrationHashes = @{}
Get-ChildItem -Recurse -File (Join-Path $root 'prisma\migrations') | ForEach-Object { $migrationHashes[$_.FullName] = (Get-FileHash $_.FullName).Hash }
$protectedHashes = @{}
foreach ($p in @('.env', 'compose.yaml')) { $fp = Join-Path $root $p; if (Test-Path $fp) { $protectedHashes[$fp] = (Get-FileHash $fp).Hash } }
$examaiSql = "select tup_inserted||'|'||tup_updated||'|'||tup_deleted from pg_stat_database where datname='examai'"
Log "examai write counters before (ins|upd|del): $(Psql 'postgres' $examaiSql) - the running Docker app also writes"
Log "skip/only markers baseline: $skipBaseline"

# ---------------------------------------------------------------- backup of the user's uncommitted work
if (-not $NoBackup -and -not $VerifyOnly) {
  $bk = Join-Path $root "backups\pre-codex-qa100-$stamp"
  New-Item -ItemType Directory -Force $bk | Out-Null
  git diff HEAD --binary --output=(Join-Path $bk 'working-tree.patch')
  $files = @(git ls-files -co --exclude-standard | Where-Object { $_ -notmatch '^backups/' -and (Test-Path -LiteralPath $_ -PathType Leaf) })
  [IO.File]::WriteAllLines((Join-Path $bk 'files.txt'), [string[]]$files, $utf8)
  tar -cf (Join-Path $bk 'worktree.tar') -T (Join-Path $bk 'files.txt') *>&1 | Out-File -Append -Encoding utf8 $log
  git rev-parse HEAD | Out-File -Encoding ascii (Join-Path $bk 'HEAD.txt')
  Log "backup: $bk ($($files.Count) files). Restore = run 'tar -xf <bk>\worktree.tar' in the repo root."
}

# ---------------------------------------------------------------- verification
function Invoke-Gates([int]$round) {
  $script:verifyDir = Join-Path $runDir ('verify-r{0:D2}' -f $round)
  New-Item -ItemType Directory -Force $script:verifyDir | Out-Null
  $g = @{}
  $g.lint      = Invoke-Gate 'lint' { & $pnpm lint }
  $g.typecheck = Invoke-Gate 'typecheck' { & $pnpm typecheck }
  $g.unit      = Invoke-Gate 'unit' { & $pnpm test }
  $g.build     = Invoke-Gate 'build' { & $pnpm build }
  $g.pytest    = Invoke-Gate 'pytest' { Push-Location (Join-Path $root 'ml'); & .\.venv\Scripts\python -m pytest -q; $c = $LASTEXITCODE; Pop-Location; $global:LASTEXITCODE = $c }
  $g.audit     = Invoke-Gate 'audit' { & $pnpm audit --prod --audit-level high }
  $null = Reset-Db $gateDb
  $g.integration = Invoke-Gate 'integration' { & $pnpm test:integration }
  $env:PLAYWRIGHT_CHANNEL = 'chrome'
  if (-not $SkipE2EGates) {
    $busy = Get-PortOwners @(3001, 5174)
    if ($busy) { Log "WARNING 3001/5174 busy before e2e: $($busy -join ', ')" }
    $null = Reset-Db $gateDb
    $g.e2e = Invoke-Gate 'e2e' { & $pnpm test:e2e }
    $null = Reset-Db $gateDb
    $g.academic = Invoke-Gate 'academic' { & $pnpm test:academic }
  }
  return $g
}

function Invoke-QaSuite([bool]$includeSlow) {
  $qaJson = Join-Path $root 'test-results\qa100\results.json'
  if (Test-Path $qaJson) { Remove-Item $qaJson -Force }
  if (-not (Test-Path (Join-Path $root 'playwright.qa100.config.ts'))) { return @{ gate = $null; tests = @{} } }
  $env:DATABASE_URL = Db-Url $qaDb
  $env:PLAYWRIGHT_CHANNEL = 'chrome'
  if ($includeSlow) { $gate = Invoke-Gate 'qa100-full' { & $pnpm exec playwright test --config playwright.qa100.config.ts } }
  else { $gate = Invoke-Gate 'qa100' { & $pnpm exec playwright test --config playwright.qa100.config.ts --grep-invert '@slow' } }
  if (Test-Path $qaJson) { Copy-Item $qaJson (Join-Path $script:verifyDir ($(if ($includeSlow) { 'qa100-full.json' } else { 'qa100.json' }))) }
  return @{ gate = $gate; tests = (Get-TestMap $qaJson) }
}

function Get-Score([int]$round, $g, $qa, [bool]$full) {
  $claims = @{}
  $codexScore = Read-Json (Join-Path $docs 'SCORE.json')
  if ($codexScore) { foreach ($it in @($codexScore.items)) { if ($it.id) { $claims[$it.id] = $it } } }
  $tests = $qa.tests
  $rows = @(); $total = 0; $pendingSlow = 0
  foreach ($item in $rubric.items) {
    $status = 'FAIL'; $why = ''
    $claim = $claims[$item.id]
    if ($item.runner) {
      if (-not $g.ContainsKey($item.runner)) { $status = 'UNVERIFIED'; $why = 'gate skipped (-SkipE2EGates)' }
      elseif ($g[$item.runner].ok) { $status = 'PASS' }
      else { $why = "runner gate '$($item.runner)' exit $($g[$item.runner].exit)" }
    }
    elseif ($item.id -eq 'X06') {
      if ($g.audit.ok) { $status = 'PASS' } else { $why = 'pnpm audit --prod --audit-level high still reports high/critical' }
    }
    elseif ($claim -and "$($claim.status)" -like 'BLOCKED_*') { $status = "$($claim.status)"; $why = "$($claim.note)" }
    elseif ($item.id -eq 'O04') {
      $fresh = @('README.md', 'STATUS.md', 'docs\TEST_REPORT.md' | Where-Object { (Get-Item (Join-Path $root $_)).LastWriteTime -gt $startedAt }).Count
      if ($claim -and $claim.status -eq 'PASS' -and $fresh -eq 3) { $status = 'PASS' } else { $why = "needs Codex PASS + README/STATUS/TEST_REPORT updated this run ($fresh/3)" }
    }
    else {
      $t = $tests[$item.id]
      if (-not $t) {
        if (-not $full -and $claim -and $claim.status -eq 'PASS') { $status = 'UNVERIFIED'; $why = 'no fast test; waits for @slow run'; $pendingSlow++ }
        else { $why = "no tests/qa100 test titled '$($item.id) ...' in the runner's run" }
      }
      elseif ($t.total -gt 0 -and $t.ok -eq $t.total) {
        if ($claim -and $claim.status -ne 'PASS') { $status = 'UNVERIFIED'; $why = "tests pass but Codex marks $($claim.status): $($claim.note)" }
        else { $status = 'PASS' }
      }
      else { $why = "failed: $(($t.failed | Select-Object -First 3) -join ' | ')" }
    }
    if ($status -eq 'PASS') { $total += $item.points }
    $rows += [pscustomobject]@{ id = $item.id; points = $item.points; status = $status; why = $why; title = $item.title }
  }
  $gateList = @($g.Values | ForEach-Object { [pscustomobject]@{ name = $_.name; ok = $_.ok; exit = $_.exit; seconds = $_.seconds; log = $_.log } })
  if ($qa.gate) { $gateList += [pscustomobject]@{ name = $qa.gate.name; ok = $qa.gate.ok; exit = $qa.gate.exit; seconds = $qa.gate.seconds; log = $qa.gate.log } }
  return [pscustomobject]@{ round = $round; full = $full; total = $total; max = 100; at = (Get-Date).ToString('o'); pendingSlow = $pendingSlow; items = $rows; gates = $gateList }
}

function Get-Feedback($v, $g, $qa) {
  $lines = @("## Phản hồi của runner (vòng trước: $($v.total)/100; đã chạy @slow: $($v.full))", '',
    'Runner tự chạy lại toàn bộ; đây là kết quả thật. Ưu tiên các mục dưới:', '')
  foreach ($r in ($v.items | Where-Object { $_.status -ne 'PASS' })) { $lines += "- $($r.id) ($($r.points)đ) $($r.status): $($r.why)" }
  $all = @($g.Values); if ($qa.gate) { $all += $qa.gate }
  foreach ($gt in ($all | Where-Object { -not $_.ok })) {
    $lines += ''; $lines += "### Gate $($gt.name) trượt (exit $($gt.exit)) — log đầy đủ: $($gt.log)"; $lines += '```'; $lines += $gt.tail; $lines += '```'
  }
  return ($lines -join "`n")
}

function Save-Score($v) {
  Write-Json $v (Join-Path $docs 'RUNNER-SCORE.json')
  Write-Json $v (Join-Path $runDir ('score-r{0:D2}.json' -f $v.round))
  $hist = Join-Path $here 'history.md'
  if (-not (Test-Path $hist)) { [IO.File]::WriteAllText($hist, "| Thời điểm | Run | Vòng | Điểm runner | Gồm @slow | Mục chưa đạt |`n|---|---|---|---|---|---|`n", $utf8) }
  $fails = ($v.items | Where-Object { $_.status -ne 'PASS' } | ForEach-Object { $_.id }) -join ' '
  Add-Content -Encoding utf8 $hist "| $(Get-Date -Format 'yyyy-MM-dd HH:mm') | $stamp | $($v.round) | $($v.total) | $($v.full) | $fails |"
}

function Test-Guards {
  $bad = @()
  if ((Get-FileHash $rubricPath).Hash -ne $rubricHash) { $bad += 'rubric.json was modified' }
  if ((Get-FileHash $PSCommandPath).Hash -ne $selfHash) { $bad += 'run-qa100.ps1 was modified' }
  $now = Count-SkipMarkers
  if ($now -gt $skipBaseline) { $bad += "skip/only/fixme markers increased $skipBaseline -> $now" }
  foreach ($k in $protectedHashes.Keys) { if (-not (Test-Path $k) -or (Get-FileHash $k).Hash -ne $protectedHashes[$k]) { $bad += "protected file changed: $k" } }
  foreach ($k in $migrationHashes.Keys) { if (-not (Test-Path $k) -or (Get-FileHash $k).Hash -ne $migrationHashes[$k]) { $bad += "existing migration changed: $k" } }
  $new = @(git status --porcelain | Where-Object { $statusBefore -notcontains $_ })
  $hit = @($new | Where-Object { $_.Length -gt 3 -and $_.Substring(3) -match '^(data/|backups/)' -and $_ -notmatch '^\?\? backups/pre-codex-qa100-' })
  if ($hit.Count) { $bad += "protected path changed: $($hit -join '; ')" }
  return $bad
}

# ---------------------------------------------------------------- main loop
$best = -1; $stale = 0; $quotaWaits = 0
$feedback = "## Phản hồi của runner`n`nChưa có vòng xác minh nào trong lần chạy này. Làm theo mục 1 của prompt."
$prev = Read-Json (Join-Path $docs 'RUNNER-SCORE.json')
if ($prev) {
  $open = ($prev.items | Where-Object { $_.status -ne 'PASS' } | ForEach-Object { "- $($_.id) $($_.status): $($_.why)" }) -join "`n"
  $feedback = "## Phản hồi của runner`n`nLần chạy runner trước dừng ở $($prev.total)/100. Mục chưa đạt:`n$open"
}
$basePrompt = Get-Content -Raw -Encoding utf8 (Join-Path $here 'qa100.prompt.md')
$final = $null

for ($round = 1; $round -le $MaxRounds; $round++) {
  $quotaThisRound = $false
  if (-not $VerifyOnly) {
    $prompt = $basePrompt + "`n`n---`n`n# Vòng $round / $MaxRounds (run $stamp)`n`n" + $feedback
    $promptFile = Join-Path $runDir ('prompt-r{0:D2}.md' -f $round)
    [IO.File]::WriteAllText($promptFile, $prompt, $utf8)
    $last = Join-Path $runDir ('codex-r{0:D2}.last.md' -f $round)
    $clog = Join-Path $runDir ('codex-r{0:D2}.log' -f $round)
    $cargs = @('exec', '-s', $Sandbox, '-C', $root, '--color', 'never', '-o', $last)
    if ($Model) { $cargs += @('-m', $Model) }
    $cargs += '-'
    Log "round $round : Codex start (log $clog)"
    $t = Get-Date
    Get-Content -Raw -Encoding utf8 $promptFile | & $codex @cargs *>&1 | Out-File -Encoding utf8 $clog
    $exit = $LASTEXITCODE; $mins = [math]::Round(((Get-Date) - $t).TotalMinutes, 1)
    Log "round $round : Codex exit=$exit after $mins min"
    $guard = @(Test-Guards)
    if ($guard.Count) { Log "GUARD VIOLATION -> stop: $($guard -join ' | ')"; Log "Backup: backups\pre-codex-qa100-$stamp"; break }
    if (Select-String -LiteralPath $clog -Pattern 'usage limit' -Quiet) {
      $quotaWaits++; $quotaThisRound = $true
      if ($quotaWaits -gt $MaxQuotaWaits) { Log "Codex usage limit hit $quotaWaits times; giving up. Re-run later."; break }
      $until = (Get-Date).AddMinutes(30)
      $hit = Select-String -LiteralPath $clog -Pattern 'try again at ([^\r\n]+?)\.?\s*$' | Select-Object -Last 1
      if ($hit) {
        $txt = $hit.Matches[0].Groups[1].Value -replace '(\d)(st|nd|rd|th)\b', '$1'
        $parsed = [datetime]::MinValue
        if ([datetime]::TryParse($txt, [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AllowWhiteSpaces, [ref]$parsed)) {
          if ($parsed -lt (Get-Date)) { $parsed = (Get-Date).AddMinutes(1) }
          $until = $parsed.AddMinutes(2)
        }
      }
      if ($until -gt (Get-Date).AddHours(8)) { $until = (Get-Date).AddHours(8) }
      Log "Codex usage limit (wait $quotaWaits/$MaxQuotaWaits): sleeping until $($until.ToString('yyyy-MM-dd HH:mm'))"
      Start-Sleep -Seconds ([int][math]::Max(60, ($until - (Get-Date)).TotalSeconds))
      if ($mins -lt 3) { $round--; continue }
    }
    elseif ($exit -ne 0 -and $mins -lt 3) { Log 'Codex failed fast (auth/network?). Progress is kept in docs\qa100; re-run this script later.'; break }
  }

  $busy = Get-PortOwners $testPorts
  if ($busy) { Log "WARNING leftover listeners: $($busy -join ', ')" }

  $g  = Invoke-Gates $round
  $qa = Invoke-QaSuite $false
  $v  = Get-Score $round $g $qa $false
  $hardFails = @($v.items | Where-Object { $_.status -ne 'PASS' -and -not ($_.status -eq 'UNVERIFIED' -and $_.why -like '*@slow*') }).Count
  if ($hardFails -eq 0 -and $v.pendingSlow -gt 0 -or $v.total -eq 100) {
    Log "round $round : all fast items pass; running tests\qa100 incl. @slow"
    $qa = Invoke-QaSuite $true
    $v  = Get-Score $round $g $qa $true
  }
  Save-Score $v
  Log "round $round : RUNNER SCORE $($v.total)/100 (incl. @slow: $($v.full))"
  $final = $v
  if ($v.total -eq 100 -and $v.full) { Log 'DONE: 100/100 verified by the runner.'; break }
  if ($VerifyOnly) { break }

  $open = @($v.items | Where-Object { $_.status -ne 'PASS' })
  if (@($open | Where-Object { $_.status -notlike 'BLOCKED_*' }).Count -eq 0) {
    Log "Only BLOCKED items remain: $(($open | ForEach-Object { $_.id }) -join ', '). See docs\qa100\DECISIONS_NEEDED.md"; break }
  if ($v.total -gt $best) { $best = $v.total; $stale = 0 } elseif (-not $quotaThisRound) { $stale++ }
  if ($stale -ge $StagnationLimit) { Log "No progress for $stale rounds (best $best). Stopping; read docs\qa100\REPORT.md"; break }
  $feedback = Get-Feedback $v $g $qa
}

# ---------------------------------------------------------------- wrap-up
[IO.File]::WriteAllLines((Join-Path $runDir 'git-status-after.txt'), [string[]]@(git status --porcelain), $utf8)
Log "examai write counters after (ins|upd|del): $(Psql 'postgres' $examaiSql)"
$busy = Get-PortOwners $testPorts
if ($busy) { Log "Leftover listeners (stop them by PID): $($busy -join ', ')" }
''
'================ QA 100 ================'
if ($final) {
  "Runner score : $($final.total)/100 (incl. @slow: $($final.full))"
  $final.items | Where-Object { $_.status -ne 'PASS' } | ForEach-Object { '  {0} {1,2}d {2,-13} {3}' -f $_.id, $_.points, $_.status, $_.why }
}
"Report       : $docs\REPORT.md"
"Defects      : $docs\04-defects.md"
"Scores       : $docs\RUNNER-SCORE.json , $here\history.md"
"Run folder   : $runDir"
