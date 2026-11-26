param([string]$OutputDirectory = 'output/security-scan-r2')
$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot)
$root = (Get-Location).Path
New-Item -ItemType Directory -Force $OutputDirectory | Out-Null
$out = (Resolve-Path $OutputDirectory).Path
$failed = @()
function Scan([string]$Name, [string[]]$Arguments, [string]$JsonFile = '') {
  # PS 5.1 redirect *> tạo UTF-16; tách stderr để JSON không lẫn tiến độ.
  $start = New-Object System.Diagnostics.ProcessStartInfo
  $start.FileName = 'docker'
  $start.Arguments = ($Arguments | ForEach-Object { '"' + $_.Replace('"','\"') + '"' }) -join ' '
  $start.UseShellExecute = $false
  $start.CreateNoWindow = $true
  $start.RedirectStandardOutput = $true
  $start.RedirectStandardError = $true
  $start.StandardOutputEncoding = [Text.Encoding]::UTF8
  $start.StandardErrorEncoding = [Text.Encoding]::UTF8
  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $start
  [void]$process.Start()
  $stdout = $process.StandardOutput.ReadToEndAsync()
  $stderr = $process.StandardError.ReadToEndAsync()
  $process.WaitForExit()
  $utf8 = New-Object System.Text.UTF8Encoding($false)
  [IO.File]::WriteAllText((Join-Path $out "$Name.log"), $stdout.Result, $utf8)
  [IO.File]::WriteAllText((Join-Path $out "$Name.err"), $stderr.Result, $utf8)
  if ($JsonFile) {
    try {
      if (!$stdout.Result.TrimStart().StartsWith('{') -and !$stdout.Result.TrimStart().StartsWith('[')) { throw 'Thiếu JSON stdout' }
      $null = ConvertFrom-Json $stdout.Result
      [IO.File]::WriteAllText((Join-Path $out $JsonFile), $stdout.Result, $utf8)
    } catch { $script:failed += "$Name=JSON không hợp lệ" }
  }
  if ($process.ExitCode -ne 0) { $script:failed += "$Name=$($process.ExitCode)" }
}
# Không ghi đè bằng chứng Claude vòng 1; báo cáo secret luôn redact.
Scan 'gitleaks' @('run','--rm','-v',"${root}:/src:ro",'-v',"${out}:/out",'zricethezav/gitleaks:v8.30.0','git','/src','--config=/src/.gitleaks.toml','--gitleaks-ignore-path=/src/.gitleaksignore','--log-opts=--all','--redact','--report-format=json','--report-path=/out/gitleaks.json')
Scan 'semgrep' @('run','--rm','-v',"${root}:/src:ro",'-v',"${out}:/out",'semgrep/semgrep:1.186.0','semgrep','scan','--error','--exclude=output','--config=p/nodejs','--config=p/typescript','--config=p/react','--config=p/owasp-top-ten','--metrics=off','--disable-version-check','--json-output=/out/semgrep.json','/src')
Scan 'osv' @('run','--rm','-v',"${root}:/src:ro",'ghcr.io/google/osv-scanner:v2.2.4','scan','source','--lockfile=/src/pnpm-lock.yaml','--format=json') 'osv.json'
foreach ($service in @('api','worker','web')) {
  if ($service -ne 'web') {
    Scan "runtime-tools-$service" @('run','--rm','--entrypoint','sh',"examai-staging-$service",'-ec','for tool in npm npx corepack yarn yarnpkg pnpm pnpx; do if command -v "$tool"; then exit 1; fi; done; test ! -e /usr/local/lib/node_modules/npm; test ! -e /usr/local/lib/node_modules/corepack; node --version')
  }
  Scan "trivy-$service" @('run','--rm','-v','/var/run/docker.sock:/var/run/docker.sock:ro','aquasec/trivy:0.67.2','image','--exit-code','1','--severity','HIGH,CRITICAL','--format','json',"examai-staging-$service") "trivy-$service.json"
  Scan "hadolint-$service" @('run','--rm','-v',"${root}:/src:ro",'hadolint/hadolint:v2.12.0','hadolint','--format','json',"/src/apps/$service/Dockerfile") "hadolint-$service.json"
}
if ($failed.Count) { throw ('Các cổng chưa đạt: ' + ($failed -join ', ')) }
