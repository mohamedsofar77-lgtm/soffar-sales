# Soffar Group - attendance agent setup (Hikvision -> Soffar app)
# Run from PowerShell:
#   powershell -ExecutionPolicy Bypass -c "irm https://mohamedsofar77-lgtm.github.io/soffar-sales/agent/setup.ps1 | iex"
$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$base = 'https://mohamedsofar77-lgtm.github.io/soffar-sales/agent/'
$dir  = 'C:\SoffarAgent'
function Say($t, $c = 'Cyan') { Write-Host $t -ForegroundColor $c }

Say "== Soffar attendance agent setup ==" 'Green'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Set-Location $dir

# 1) Node.js
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Say "Node.js not found. Installing Node.js LTS with winget (from nodejs.org)..."
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { Say "winget is not available. Install Node.js LTS from https://nodejs.org then run this again." 'Red'; return }
  winget install -e --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
  $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (-not $node) { Say "Node.js installed but not found yet. Close this window, open a new PowerShell and run the same command again." 'Yellow'; return }
}
Say ("Node.js: " + (& node -v))

# 2) Program files
$mirrors = @($base, 'https://raw.githubusercontent.com/mohamedsofar77-lgtm/soffar-sales/main/agent/')
foreach ($f in 'soffar-att-agent.js','config.example.json','run-windows.bat','README.md') {
  $out = Join-Path $dir $f; $done = $false
  for ($try = 1; $try -le 3 -and -not $done; $try++) {
    foreach ($m in $mirrors) {
      if ($done) { break }
      try { Invoke-WebRequest -UseBasicParsing -TimeoutSec 60 -Uri ($m + $f) -OutFile $out; $done = $true }
      catch {
        try { & curl.exe -fsSL --retry 2 -o $out ($m + $f); if ($LASTEXITCODE -eq 0) { $done = $true } } catch {}
      }
    }
    if (-not $done) { Say "Download of $f failed (try $try of 3), retrying..." 'Yellow'; Start-Sleep -Seconds 5 }
  }
  if (-not $done) { Say "Could not download $f. Check the internet on this computer, then run the same command again." 'Red'; return }
}
Say "Program files downloaded to $dir"

# 3) Settings (key and device passwords are typed here and stay on this computer only)
$cfgPath = Join-Path $dir 'config.json'
$make = $true
if (Test-Path $cfgPath) { $make = ((Read-Host "config.json already exists. Replace it? (y/N)") -match '^[yY]') }
if ($make) {
  function ReadSecret($prompt) { $s = Read-Host $prompt -AsSecureString; $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s); try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) } }
  $key = (ReadSecret "Paste the connection key from the Soffar app (starts with att_)").Trim()
  if ($key -notmatch '^att_[0-9a-f]{56}$') { Say "That key does not look right. Make a new one from the Soffar app and run again." 'Red'; return }
  $user = Read-Host "Device user name (Enter = admin)"; if (-not $user) { $user = 'admin' }
  $p1 = ReadSecret "Password of the IN device 10.0.4.40"
  $p2 = ReadSecret "Password of the OUT device 10.0.4.41 (Enter = same)"; if (-not $p2) { $p2 = $p1 }
  $cfg = [ordered]@{
    agent_key = $key; sim = $true; interval_sec = 60; backfill_days = 3
    devices = @(
      [ordered]@{ id='gate-in';  name='IN';  dir='in';  ip='10.0.4.40'; https=$true; user=$user; pass=$p1 },
      [ordered]@{ id='gate-out'; name='OUT'; dir='out'; ip='10.0.4.41'; https=$true; user=$user; pass=$p2 }
    )
  }
  [IO.File]::WriteAllText($cfgPath, ($cfg | ConvertTo-Json -Depth 5), (New-Object Text.UTF8Encoding($false)))
  $p1 = $null; $p2 = $null; $key = $null
  # only this Windows user (and admins/system) can read the settings file
  icacls $cfgPath /inheritance:r /grant:r "$($env:USERNAME):(R,W)" "SYSTEM:(F)" "Administrators:(F)" | Out-Null
  Say "Settings saved (readable by this user only)."
}

# 4) Test
Say "Testing the connection to the devices and the Soffar app..."
& node --use-system-ca --dns-result-order=ipv4first soffar-att-agent.js --test
Say "If you see a check mark next to each device, it works. Errors are also in $dir\agent.log" 'Yellow'

# 5) Run now and on every start-up
if ((Read-Host "Start the agent now and on every Windows start-up? (Y/n)") -notmatch '^[nN]') {
  $startup = [Environment]::GetFolderPath('Startup')
  $ws = New-Object -ComObject WScript.Shell
  $lnk = $ws.CreateShortcut((Join-Path $startup 'Soffar Attendance Agent.lnk'))
  $lnk.TargetPath = Join-Path $dir 'run-windows.bat'; $lnk.WorkingDirectory = $dir; $lnk.WindowStyle = 7; $lnk.Save()
  Start-Process -FilePath (Join-Path $dir 'run-windows.bat') -WorkingDirectory $dir -WindowStyle Minimized
  Say "Agent is running (minimized window 'Soffar Attendance Agent'). Do not close it." 'Green'
}
