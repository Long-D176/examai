param([Parameter(Mandatory=$true)][string]$EnvFile)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'docker-command.ps1')
$compose = @('compose','-p','examai-staging','--env-file',$EnvFile,'-f','compose.prod.yaml')
node deploy/staging-smoke.mjs
if ($LASTEXITCODE) { throw 'Smoke staging chưa đạt' }
# Site Admin: tạo một Admin thử nghiệm bằng thông tin ngẫu nhiên (chỉ trong biến môi trường tiến trình, không in),
# rồi smoke toàn bộ luồng qua Caddy → nginx owner → API.
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$buffer = New-Object byte[] 20
$rng.GetBytes($buffer)
$alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
$bits = ''; foreach ($b in $buffer) { $bits += [Convert]::ToString($b, 2).PadLeft(8, '0') }
$secret = -join (0..31 | ForEach-Object { $alphabet[[Convert]::ToInt32($bits.Substring($_ * 5, 5), 2)] })
$rng.GetBytes($buffer)
$env:STAGING_OWNER_PASSWORD = 'Own-' + [Convert]::ToBase64String($buffer).Replace('+','-').Replace('/','_').TrimEnd('=')
$rng.Dispose()
$env:STAGING_OWNER_SECRET = $secret
$env:STAGING_OWNER_EMAIL = 'owner-' + [Guid]::NewGuid().ToString('N').Substring(0, 8) + '@staging.local'
$seedOwner = @'
const { PrismaClient } = require('@prisma/client');
const { hash } = require('argon2');
const { createCipheriv, randomBytes } = require('node:crypto');
(async () => {
  const db = new PrismaClient();
  const key = Buffer.from(process.env.OWNER_TOTP_KEY, 'base64');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from('ExamAI:OwnerTotp:v1'));
  const data = Buffer.concat([cipher.update(process.env.STAGING_OWNER_SECRET, 'utf8'), cipher.final()]);
  const secretEnc = ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), data.toString('base64')].join('.');
  const user = await db.user.create({ data: { email: process.env.STAGING_OWNER_EMAIL, displayName: 'Admin staging', role: 'OWNER', passwordHash: await hash(process.env.STAGING_OWNER_PASSWORD) } });
  await db.ownerTotp.create({ data: { userId: user.id, secretEnc } });
  await db.$disconnect();
})().catch((error) => { console.error('Không tạo được Admin staging:', error.code ?? error.name); process.exit(1); });
'@
Invoke-DockerChecked ($compose + @('run','--rm','-T','--no-deps','-w','/app/apps/api','-e','STAGING_OWNER_EMAIL','-e','STAGING_OWNER_PASSWORD','-e','STAGING_OWNER_SECRET','tools','node','-e',$seedOwner)) | Out-Null
node deploy/staging-owner-smoke.mjs
$ownerSmoke = $LASTEXITCODE
Remove-Item Env:STAGING_OWNER_PASSWORD, Env:STAGING_OWNER_SECRET, Env:STAGING_OWNER_EMAIL -ErrorAction SilentlyContinue
if ($ownerSmoke) { throw 'Smoke site Admin staging chưa đạt' }
foreach ($override in @('COOKIE_SECURE=false','DATABASE_URL=postgresql://examai:examai@db:5432/examai_staging_test','OWNER_TOTP_KEY=')) {
  $probeName = 'examai-staging-negative-' + [Guid]::NewGuid().ToString('N')
  try {
    $probe = Invoke-DockerBounded ($compose + @('run','--rm','--name',$probeName,'--no-deps','-e',$override,'api'))
    $reason = if ($override.StartsWith('COOKIE_SECURE')) { 'COOKIE_SECURE' } elseif ($override.StartsWith('OWNER_TOTP_KEY')) { 'OWNER_TOTP_KEY' } else { 'PostgreSQL' }
    if ($probe.Code -ne 1 -or $probe.Output -notmatch $reason -or $probe.Output -notmatch 'production|Production') { throw 'API chưa chứng minh fail-fast đúng nguyên nhân' }
  } finally {
    # Tên vừa tạo thuộc staging; timeout cũng phải xóa container probe còn chạy.
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    & docker rm -f $probeName *> $null
    $ErrorActionPreference = $previous
  }
}
$id = Invoke-DockerChecked ($compose + @('ps','-q','api'))
if (!$id) { throw 'Thiếu API staging' }
$details = (Invoke-DockerChecked @('inspect',$id) | Out-String | ConvertFrom-Json)[0]
if ($details.Config.Labels.'com.docker.compose.project' -ne 'examai-staging' -or $details.Config.Labels.'com.docker.compose.service' -ne 'api') { throw 'Chỉ được crash API staging' }
$before = [int]$details.RestartCount
$containerPid = [int]$details.State.Pid
if ($containerPid -le 1) { throw 'PID staging không hợp lệ' }
# SIGKILL từ namespace VM; docker kill đánh dấu dừng thủ công nên không kiểm được restart policy.
Invoke-DockerChecked @('run','--rm','--privileged','--pid=host','alpine:3.22.2','kill','-9',"$containerPid")
$healthy = $false
foreach ($i in 1..40) {
  Start-Sleep -Seconds 1
  $after = [int](Invoke-DockerChecked @('inspect','--format','{{.RestartCount}}',$id))
  $health = Invoke-DockerChecked @('inspect','--format','{{.State.Health.Status}}',$id)
  if ($after -gt $before -and $health -eq 'healthy') { $healthy=$true; break }
}
if (!$healthy) { throw 'API không tự restart khỏe lại' }
Invoke-DockerChecked ($compose + @('ps','--format','json'))
