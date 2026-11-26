# Daily off-project backup (2026-11-26). Runs scripts/backup.ps1, then copies the DB dump, uploads,
# a git bundle (full history) to a folder outside the project, so a disk cleanup of the
# project folder cannot remove both the data and its backups. Keeps the last $KeepDays days.
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts\backup-offsite.ps1
#   ... -Destination E:\ExamAI_Backups -KeepDays 30
param(
  [string]$Destination = 'D:\ExamAI_Backups',
  [int]$KeepDays = 14
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$day = Join-Path $Destination "daily\$stamp"
$log = Join-Path $Destination 'backup.log'
New-Item -ItemType Directory -Force -Path $day | Out-Null

function Write-Log([string]$Message) { "$(Get-Date -Format o) $Message" | Out-File -Append -Encoding utf8 $log }

try {
  Write-Log "start $stamp"
  $dump = "backups/daily/examai_$stamp.dump"
  & (Join-Path $PSScriptRoot 'backup.ps1') -Output $dump | Out-Null
  foreach ($f in @($dump, "$dump.sha256", [System.IO.Path]::ChangeExtension($dump, '.uploads.tar'))) {
    if (Test-Path $f) { Copy-Item -LiteralPath $f -Destination $day }
  }
  # Verify the copied dump against its checksum.
  $copied = Join-Path $day (Split-Path -Leaf $dump)
  $expected = (Get-Content "$dump.sha256").Split(' ')[0]
  if ((Get-FileHash -Algorithm SHA256 -LiteralPath $copied).Hash -ne $expected) { throw 'Copied dump checksum mismatch' }

  # Bí mật .env phải lưu riêng trong trình quản lý mật khẩu, không chép rõ vào backup.
  if (Test-Path '.git') {
    & git bundle create (Join-Path $day 'examai.bundle') --all 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "git bundle failed (exit $LASTEXITCODE)" }
  }

  # Keep project-local daily dumps short too; the off-project copy is the real archive.
  Get-ChildItem 'backups/daily' -File -ErrorAction SilentlyContinue |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-3) } | Remove-Item -Force
  Get-ChildItem (Join-Path $Destination 'daily') -Directory |
    Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } | Remove-Item -Recurse -Force
  Write-Log "ok $day"
  Write-Output "Backup OK: $day"
} catch {
  Write-Log "FAILED: $($_.Exception.Message)"
  throw
}
