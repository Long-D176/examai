# Sao lưu database (pg_dump -Fc) và thư mục tải lên của API vào backups/.
#   scripts/backup.ps1                                  # database examai -> backups/examai.dump (+ examai.uploads.tar)
#   scripts/backup.ps1 -Database examai_migration_test -Output backups/migration.dump -SkipUploads
# Mỗi lệnh ngoài được kiểm tra mã thoát ngay; lỗi giữa chừng không để lại file backup trông như hợp lệ.
param(
  [string]$Output = 'backups/examai.dump',
  [ValidatePattern('^[A-Za-z0-9_]+$')][string]$Database = 'examai',
  [switch]$SkipUploads
)
$ErrorActionPreference = 'Stop'

function Invoke-Native([string]$Step, [scriptblock]$Command) {
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "Sao lưu thất bại ở bước '$Step' (exit $LASTEXITCODE)" }
}

$target = [System.IO.Path]::GetFullPath((Join-Path (Get-Location) $Output))
$root = [System.IO.Path]::GetFullPath((Join-Path (Get-Location) 'backups'))
if (-not $target.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)) { throw 'Backup phải nằm trong thư mục backups/' }
New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
$partial = "$target.partial"
Remove-Item -LiteralPath $partial -ErrorAction SilentlyContinue

Invoke-Native 'pg_dump' { docker compose exec -T db pg_dump -U examai -d $Database -Fc -f /tmp/examai-backup.dump }
try {
  Invoke-Native 'copy dump' { docker compose cp db:/tmp/examai-backup.dump $partial }
  # pg_restore --list đọc mục lục: dump hỏng hoặc cụt sẽ trả lỗi ở đây.
  Invoke-Native 'verify dump' { docker compose exec -T db pg_restore --list /tmp/examai-backup.dump | Out-Null }
} finally {
  docker compose exec -T db rm -f /tmp/examai-backup.dump | Out-Null
}
Move-Item -Force -LiteralPath $partial -Destination $target
$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $target).Hash
"$hash  $(Split-Path -Leaf $target)" | Out-File -Encoding ascii "$target.sha256"
Write-Output "Database backup: $target (SHA256 $hash)"

if (-not $SkipUploads) {
  $uploads = [System.IO.Path]::ChangeExtension($target, '.uploads.tar')
  Invoke-Native 'archive uploads' { docker compose exec -T api tar -cf /tmp/examai-uploads.tar -C /app uploads }
  try {
    Invoke-Native 'copy uploads' { docker compose cp api:/tmp/examai-uploads.tar $uploads }
  } finally {
    docker compose exec -T api rm -f /tmp/examai-uploads.tar | Out-Null
  }
  Write-Output "Uploads backup:  $uploads"
}
