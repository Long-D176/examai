param([switch]$Down, [switch]$KeepRunning, [string]$VerifyScript = 'deploy/staging-verify.ps1')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
. (Join-Path $PSScriptRoot 'docker-command.ps1')
$project = 'examai-staging'
if ($Down) {
  Invoke-DockerChecked @('compose','-p',$project,'-f','compose.prod.yaml','down','-v')
  exit 0
}
# Tệp bí mật chỉ ở temp ngoài repository; không in hoặc redirect nội dung.
$temp = Join-Path ([IO.Path]::GetTempPath()) ('examai-staging-' + [Guid]::NewGuid() + '.env')
$bytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($bytes)
$password = [Convert]::ToBase64String($bytes).Replace('+','-').Replace('/','_').TrimEnd('=')
# Khóa TOTP riêng cho staging (32 byte base64 chuẩn, giữ '=' và '+/').
$ownerBytes = New-Object byte[] 32
$rng.GetBytes($ownerBytes)
$ownerKey = [Convert]::ToBase64String($ownerBytes)
$rng.Dispose()
try {
  [IO.File]::WriteAllLines($temp, @('DOMAIN=localhost','PUBLIC_ORIGIN=https://localhost:8443','BIND_IP=127.0.0.1','HTTP_PORT=8080','HTTPS_PORT=8443','POSTGRES_DB=examai_staging_test',"POSTGRES_PASSWORD=$password",'AI_PROVIDER=disabled','OWNER_DOMAIN=admin.localhost',"OWNER_TOTP_KEY=$ownerKey"))
  $compose = @('compose','-p',$project,'--env-file',$temp,'-f','compose.prod.yaml')
  Invoke-DockerChecked ($compose + @('config','--quiet'))
  Invoke-DockerChecked ($compose + @('up','-d','--build','--wait','--wait-timeout','240'))
  # Chỉ staging được seed demo. tools không nằm trong runtime production.
  Invoke-DockerChecked ($compose + @('run','--rm','--build','-e','ALLOW_DEMO_SEED=true','tools','pnpm','db:seed'))
  & (Join-Path (Get-Location) $VerifyScript) -EnvFile $temp
} finally {
  if ($KeepRunning) { Write-Host "Giữ staging; env ngoài repo: $temp. Dọn bằng --env-file này và -p examai-staging down -v, rồi xóa tệp env." }
  # Luôn dọn đúng project staging, cả khi up thất bại giữa chừng.
  try {
    $ErrorActionPreference = 'Continue'
    if (!$KeepRunning) { Invoke-DockerChecked @('compose','-p',$project,'--env-file',$temp,'-f','compose.prod.yaml','down','-v') }
  } finally {
    if (!$KeepRunning) { Remove-Item -LiteralPath $temp -Force -ErrorAction SilentlyContinue }
  }
}
