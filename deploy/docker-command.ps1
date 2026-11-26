# PowerShell 5.1 xem stderr tiến độ docker là NativeCommandError nếu Stop.
function Invoke-DockerChecked([string[]]$DockerArgs) {
  $previous = $ErrorActionPreference
  try {
    $ErrorActionPreference = 'Continue'
    $result = & docker @DockerArgs
    $code = $LASTEXITCODE
  } finally { $ErrorActionPreference = $previous }
  if ($code -ne 0) { throw "Docker thất bại (exit $code)" }
  return $result
}

function Invoke-DockerBounded([string[]]$DockerArgs, [int]$TimeoutSeconds = 45) {
  $info = New-Object System.Diagnostics.ProcessStartInfo
  $info.FileName = 'docker'
  $info.Arguments = ($DockerArgs | ForEach-Object { '"' + $_.Replace('"','\"') + '"' }) -join ' '
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.RedirectStandardOutput = $true
  $info.RedirectStandardError = $true
  $info.StandardOutputEncoding = [Text.Encoding]::UTF8
  $info.StandardErrorEncoding = [Text.Encoding]::UTF8
  $process = New-Object System.Diagnostics.Process
  $process.StartInfo = $info
  [void]$process.Start()
  $stdout = $process.StandardOutput.ReadToEndAsync()
  $stderr = $process.StandardError.ReadToEndAsync()
  if (!$process.WaitForExit($TimeoutSeconds * 1000)) {
    $process.Kill()
    $process.WaitForExit()
    throw "Docker vượt timeout $TimeoutSeconds giây; không được tính là fail-fast đạt"
  }
  return @{ Code = $process.ExitCode; Output = $stdout.Result + $stderr.Result }
}
