# Smoke-tests the Windows installer, as scripts/package/smoke.sh does the Linux packages (its
# steps 1 and 3). The release workflow runs it on windows-latest before it publishes the draft.
#
# Usage: scripts/package/smoke-windows.ps1 -Dir <folder with one *-windows-x64-setup.exe>
#
# 1. Installs it silently for the current user (/S; the installer's default, "Only for me"), into
#    %LOCALAPPDATA%\Programs\Kinetic.
# 2. Starts Kinetic.exe with KINETIC_SMOKE=1 and a fresh profile (KINETIC_USER_DATA). Exactly one
#    stdout line must parse as JSON with a "smoke" key, and it must be {"smoke":"ok","sandbox":true,
#    "userData":<this run's profile>,"settingsWindow":"opened"}: the app started, kept Chromium's
#    sandbox, opened Settings in its own window and saw it drawn (#120). Exit 0 alone proves
#    nothing: a second instance also exits 0, silently.
# 3. Starts `kinetic mcp` as an AI app does, from the setup block `--config` prints, and reads and
#    changes a project through it (smoke-mcp.mjs): once as installed, and once from a copy in a
#    folder with spaces and letters beyond ASCII. Only this shows that the go-between works where it
#    was packed: it needs Electron's Node mode (the RunAsNode fuse) and its own place in app.asar.
# A launch that outlives 120 s is ended and fails. A failure prints the launch's stdout and
# stderr and the end of every session log and crash report in the profile.
param([Parameter(Mandatory = $true)][string]$Dir)
$ErrorActionPreference = 'Stop'

$work = Join-Path ([IO.Path]::GetTempPath()) ("kinetic-smoke-" + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
$profileDir = Join-Path $work 'profile\Kinetic'
$out = Join-Path $work 'window.out'
$err = Join-Path $work 'window.err'

function Show-Output {
  foreach ($f in @($out, $err)) {
    if ((Test-Path $f) -and (Get-Item $f).Length -gt 0) {
      Write-Host "--- last lines of $(Split-Path $f -Leaf)"
      Get-Content $f -Tail 20 | Write-Host
    }
  }
  foreach ($f in Get-ChildItem -Path (Join-Path $work 'profile') -Recurse -File -ErrorAction SilentlyContinue |
      Where-Object { $_.FullName -match '\\diagnostics\\(logs|crashes)\\' }) {
    Write-Host "--- last lines of $($f.FullName.Substring($work.Length + 1))"
    Get-Content $f.FullName -Tail 40 | Write-Host
  }
}

function Fail([string]$why) {
  Write-Host "smoke FAIL (Windows installer): $why"
  Show-Output
  exit 1
}

$setups = @(Get-ChildItem -Path $Dir -Filter '*-windows-x64-setup.exe' -File)
if ($setups.Count -ne 1) { Fail "expected one *-windows-x64-setup.exe in $Dir, found $($setups.Count)" }

# 1. A silent install for this user only (no administrator rights).
$install = Start-Process -FilePath $setups[0].FullName -ArgumentList '/S' -Wait -PassThru
if ($install.ExitCode -ne 0) { Fail "the installer exited $($install.ExitCode)" }
$exe = Join-Path $env:LOCALAPPDATA 'Programs\Kinetic\Kinetic.exe'
if (-not (Test-Path $exe)) { Fail "no $exe after the install" }
Write-Host "installed: $exe"

# 2. The window starts, keeps its sandbox and opens Settings' window.
$env:KINETIC_SMOKE = '1'
$env:KINETIC_USER_DATA = $profileDir
$p = Start-Process -FilePath $exe -RedirectStandardOutput $out -RedirectStandardError $err -PassThru
$null = $p.Handle # held now, so ExitCode is still readable after WaitForExit
if (-not $p.WaitForExit(120000)) {
  Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
  Fail 'the app did not exit within 120 s'
}
$code = $p.ExitCode
Remove-Item Env:KINETIC_SMOKE, Env:KINETIC_USER_DATA

$lines = @()
foreach ($line in Get-Content $out -ErrorAction SilentlyContinue) {
  try { $j = $line | ConvertFrom-Json -ErrorAction Stop } catch { continue }
  if ($j -is [psobject] -and $j.PSObject.Properties.Name -contains 'smoke') { $lines += , $j }
}
if ($lines.Count -ne 1) { Fail "expected one smoke line, got $($lines.Count) (exit $code)" }
$s = $lines[0]
Write-Host "smoke line: $($s | ConvertTo-Json -Compress -Depth 4)"
if ($s.smoke -ne 'ok') { Fail 'smoke did not report ok' }
if ($s.sandbox -ne $true) { Fail 'expected "sandbox":true' }
if (-not ([string]$s.userData).StartsWith($profileDir, [StringComparison]::OrdinalIgnoreCase)) {
  Fail "userData is not this run's profile (another instance answered?)"
}
if ($code -ne 0) { Fail "the app reported ok but exited $code" }
$settings = if ($null -ne $s.settingsWindow) { [string]$s.settingsWindow } else { 'not reported' }
if ($settings -ne 'opened') { Fail "Settings' window did not open: $settings" }
Write-Host 'settings window: opened'

# 3. The MCP server, as an AI app starts it.
$parent = New-Item -ItemType Directory -Path (Join-Path $work 'Prögrams 日本')
$odd = Join-Path $parent.FullName 'Kinetic app'
Copy-Item -Recurse (Split-Path $exe) $odd
$n = 0
foreach ($program in @($exe, (Join-Path $odd 'Kinetic.exe'))) {
  $n++
  $env:KINETIC_USER_DATA = Join-Path $work "profile\mcp $n"
  node (Join-Path $PSScriptRoot 'smoke-mcp.mjs') (Join-Path $work "mcp $n") $program
  if ($LASTEXITCODE -ne 0) { Fail "the mcp check exited $LASTEXITCODE for $program" }
}
Remove-Item Env:KINETIC_USER_DATA

Write-Host 'smoke ok (Windows installer): sandbox true, Settings opened, mcp server used'
Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
