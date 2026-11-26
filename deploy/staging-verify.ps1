param([Parameter(Mandatory=$true)][string]$EnvFile)
$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'docker-command.ps1')
$compose = @('compose','-p','examai-staging','--env-file',$EnvFile,'-f','compose.prod.yaml')
node deploy/staging-smoke.mjs
if ($LASTEXITCODE) { throw 'Smoke staging chưa đạt' }
foreach ($override in @('COOKIE_SECURE=false','DATABASE_URL=postgresql://examai:examai@db:5432/examai_staging_test')) {
  $probeName = 'examai-staging-negative-' + [Guid]::NewGuid().ToString('N')
  try {
    $probe = Invoke-DockerBounded ($compose + @('run','--rm','--name',$probeName,'--no-deps','-e',$override,'api'))
    $reason = if ($override.StartsWith('COOKIE_SECURE')) { 'COOKIE_SECURE' } else { 'PostgreSQL' }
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
