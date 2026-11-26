# Khôi phục thử một bản backup vào database tạm (tên phải kết thúc bằng _test) và kiểm tra dữ liệu.
# Không bao giờ ghi vào database đang dùng. Bất kỳ bước nào lỗi đều dừng với exit khác 0.
#   scripts/restore-test.ps1 -BackupFile backups/examai.dump
#   scripts/restore-test.ps1 -BackupFile backups/examai.dump -SourceDatabase examai   # so số dòng với database gốc
param(
  [Parameter(Mandatory = $true)][string]$BackupFile,
  [ValidatePattern('^[A-Za-z0-9_]+_test$')][string]$Database = 'examai_restore_test',
  [ValidatePattern('^[A-Za-z0-9_]+$')][string]$SourceDatabase = ''
)
$ErrorActionPreference = 'Stop'

function Invoke-Native([string]$Step, [scriptblock]$Command) {
  $output = & $Command
  if ($LASTEXITCODE -ne 0) { throw "Khôi phục thất bại ở bước '$Step' (exit $LASTEXITCODE)" }
  $output
}

$source = (Resolve-Path -LiteralPath $BackupFile).Path
$checksum = "$source.sha256"
if (Test-Path -LiteralPath $checksum) {
  $expected = ((Get-Content -LiteralPath $checksum -TotalCount 1) -split '\s+')[0]
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $source).Hash -ne $expected) { throw 'SHA256 của file backup không khớp' }
}

Invoke-Native 'dropdb' { docker compose exec -T db dropdb -U examai --if-exists $Database } | Out-Null
Invoke-Native 'createdb' { docker compose exec -T db createdb -U examai $Database } | Out-Null
Invoke-Native 'copy dump' { docker compose cp $source db:/tmp/examai-restore.dump } | Out-Null
try {
  Invoke-Native 'pg_restore' { docker compose exec -T db pg_restore -U examai -d $Database --no-owner --no-acl --exit-on-error /tmp/examai-restore.dump } | Out-Null
} finally {
  docker compose exec -T db rm -f /tmp/examai-restore.dump | Out-Null
}

# Số dòng các bảng chính, cùng kiểm tra quan hệ bài thi/điểm mà khóa ngoại không tự bảo đảm.
$counts = @'
SELECT 'User', COUNT(*) FROM "User" UNION ALL
SELECT 'Question', COUNT(*) FROM "Question" UNION ALL
SELECT 'Exam', COUNT(*) FROM "Exam" UNION ALL
SELECT 'ExamQuestion', COUNT(*) FROM "ExamQuestion" UNION ALL
SELECT 'ExamCandidate', COUNT(*) FROM "ExamCandidate" UNION ALL
SELECT 'Attempt', COUNT(*) FROM "Attempt" UNION ALL
SELECT 'AttemptQuestion', COUNT(*) FROM "AttemptQuestion" UNION ALL
SELECT 'AttemptAnswer', COUNT(*) FROM "AttemptAnswer" UNION ALL
SELECT 'KnowledgeDocument', COUNT(*) FROM "KnowledgeDocument"
ORDER BY 1;
'@
$checks = @'
SELECT 'finished attempt without score', COUNT(*) FROM "Attempt" WHERE "status" <> 'IN_PROGRESS' AND "score" IS NULL UNION ALL
SELECT 'attempt question without answer', COUNT(*) FROM "AttemptQuestion" q LEFT JOIN "AttemptAnswer" a ON a."attemptQuestionId" = q."id" WHERE a."attemptQuestionId" IS NULL UNION ALL
SELECT 'published exam without snapshot', COUNT(*) FROM "Exam" e WHERE e."status" IN ('PUBLISHED', 'CLOSED') AND NOT EXISTS (SELECT 1 FROM "ExamQuestion" q WHERE q."examId" = e."id") UNION ALL
SELECT 'score differs from stored weights', COUNT(*) FROM "Attempt" WHERE "score" IS NOT NULL AND "totalWeight" > 0 AND ROUND(10 * "rawEarnedWeight" / "totalWeight", 2) <> "score";
'@
function Get-Table([string]$Db, [string]$Sql) {
  $rows = Invoke-Native "query $Db" { $Sql | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U examai -d $Db -At -F '|' }
  $table = [ordered]@{}
  foreach ($row in $rows) { $name, $value = $row -split '\|'; $table[$name] = [int64]$value }
  $table
}

$restored = Get-Table $Database $counts
$restored.GetEnumerator() | ForEach-Object { '{0,-20} {1}' -f $_.Key, $_.Value }
$problems = @()
(Get-Table $Database $checks).GetEnumerator() | Where-Object { $_.Value -ne 0 } | ForEach-Object { $problems += "$($_.Key): $($_.Value)" }
if ($SourceDatabase) {
  $original = Get-Table $SourceDatabase $counts
  foreach ($name in $original.Keys) {
    if ($original[$name] -ne $restored[$name]) { $problems += "${name}: nguồn $($original[$name]), bản khôi phục $($restored[$name])" }
  }
}
if ($problems) { throw "Kiểm tra dữ liệu restore thất bại:`n  $($problems -join "`n  ")" }
Write-Output "Restore verified in temporary database: $Database"
