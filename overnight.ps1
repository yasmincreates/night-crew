# Night Crew overnight launcher: one live pass (MAX_FIXES=1) every -SleepSeconds until -Hours elapse.
# Every pass start/finish line and all shift output go to runs/overnight-master.log.
param(
  [double]$Hours = 6.5,
  [int]$SleepSeconds = 900
)

$ErrorActionPreference = 'Continue'
Set-Location -LiteralPath $PSScriptRoot
New-Item -ItemType Directory -Force -Path 'runs' | Out-Null
$masterLog = Join-Path $PSScriptRoot 'runs/overnight-master.log'

# Decode node's UTF-8 output (banner dash, summary box) correctly when piped.
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

# Keep colour on the console even though node's output is piped; the master log gets
# the same lines with ANSI codes stripped so it stays readable. NO_COLOR still wins.
# (Node warns when both are set, so FORCE_COLOR is only set without NO_COLOR.)
if (-not $env:NO_COLOR) { $env:FORCE_COLOR = '1' }

$env:DRY_RUN = '0'
$env:MAX_FIXES = '1'

function Write-Master([string]$line) {
  Add-Content -LiteralPath $masterLog -Value ($line -replace '\x1b\[[0-9;]*m', '') -Encoding utf8
  Write-Host $line
}
function Stamp { (Get-Date).ToString('yyyy-MM-ddTHH:mm:ssK') }

$deadline = (Get-Date).AddHours($Hours)
Write-Master "$(Stamp) overnight start: Hours=$Hours SleepSeconds=$SleepSeconds deadline=$($deadline.ToString('yyyy-MM-ddTHH:mm:ssK'))"

$pass = 0
while ((Get-Date) -lt $deadline) {
  $pass++
  $runId = 'night-{0}-{1}' -f (Get-Date).ToString('yyyyMMdd-HHmm'), $pass
  Write-Master "$(Stamp) pass $pass start: run $runId"
  $exitCode = $null
  try {
    # 2>&1 merges node's stderr; each record is stringified so PowerShell 5.1 does not treat it as an error.
    & node shift.mjs start $runId 2>&1 | ForEach-Object { Write-Master "$_" }
    $exitCode = $LASTEXITCODE
  } catch {
    Write-Master "$(Stamp) pass $pass error: $($_.Exception.Message)"
    $exitCode = -1
  }
  if ($exitCode -eq 0) {
    Write-Master "$(Stamp) pass $pass finish: run $runId ok (report runs/$runId.md)"
  } else {
    Write-Master "$(Stamp) pass $pass FAILED: run $runId exit code $exitCode; continuing"
  }
  if ((Get-Date).AddSeconds($SleepSeconds) -ge $deadline) { break }
  Write-Master "$(Stamp) sleeping $SleepSeconds s"
  Start-Sleep -Seconds $SleepSeconds
}
Write-Master "$(Stamp) overnight end: $pass pass(es)"
