<#
  Build "Rehab PMR.exe" (offline installer)
  ที่มา: https://github.com/tannamnaja-ui/Rehab-PMR.git
  ผลลัพธ์: ..\dist\Rehab PMR.exe
  ใช้อินเทอร์เน็ตเฉพาะตอน build (clone + npm + VC++ Runtime) — ตัวติดตั้งที่ได้ใช้งานแบบออฟไลน์
#>
$ErrorActionPreference = 'Stop'
$B    = $PSScriptRoot
$Repo = 'https://github.com/tannamnaja-ui/Rehab-PMR.git'
function Step($m) { Write-Host "`n==> $m" -ForegroundColor Cyan }

# 0) ลบตัว setup เดิมใน dist ก่อน build ใหม่
Step 'Remove old setup'
$dist = Join-Path (Split-Path $B) 'dist'
New-Item -ItemType Directory $dist -Force | Out-Null
$out = Join-Path $dist 'Rehab PMR.exe'
if (Test-Path $out) { Remove-Item $out -Force; Write-Host '    removed old Rehab PMR.exe' }

# 1) clone โค้ดล่าสุดจาก GitHub
Step 'Clone repo'
$src = Join-Path $B 'src'
if (Test-Path $src) { Remove-Item $src -Recurse -Force }
git clone --depth 1 $Repo $src
if ($LASTEXITCODE -ne 0) { throw 'git clone failed' }
git -C $src log -1 --format='%h %s (%ci)'

# 2) เตรียมไฟล์แอป (ไม่เอา config/data/logs/build/dist ของเครื่อง dev) + dependencies แบบออฟไลน์
Step 'Prepare app + production dependencies'
$app = Join-Path $B 'app'
if (Test-Path $app) { Remove-Item $app -Recurse -Force }
New-Item -ItemType Directory $app | Out-Null
$skip = @('.git', 'build', 'dist', 'config', 'data', 'exports', 'logs', 'node_modules', 'tools')
Get-ChildItem $src -Force | Where-Object { $skip -notcontains $_.Name -and $_.Name -notlike '*.txt' } |
  ForEach-Object { Copy-Item $_.FullName (Join-Path $app $_.Name) -Recurse -Force }
Push-Location $app
if (Test-Path 'package-lock.json') { npm ci --omit=dev --no-audit --no-fund } else { npm install --omit=dev --no-audit --no-fund }
if ($LASTEXITCODE -ne 0) { Pop-Location; throw 'npm install failed' }
Pop-Location
$mods = (Get-ChildItem (Join-Path $app 'node_modules') -Directory).Count
Write-Host "    node_modules: $mods packages"

# 3) Node.js runtime (ฝังในโปรแกรม — ต้อง >= 22.5 เพราะใช้ node:sqlite) + VC++ Runtime (offline)
Step 'Runtime + prerequisites'
New-Item -ItemType Directory (Join-Path $B 'runtime') -Force | Out-Null
$nodeSrc = (Get-Command node).Source
$nv = (& $nodeSrc -v)
if ([version]($nv.TrimStart('v')) -lt [version]'22.5.0') { throw "Node.js $nv เก่าเกินไป (ต้อง >= 22.5 สำหรับ node:sqlite)" }
Copy-Item $nodeSrc (Join-Path $B 'runtime\node.exe') -Force
Write-Host "    node.exe $nv from $nodeSrc"
$vc = Join-Path $B 'prereq\vc_redist.x64.exe'
if (-not (Test-Path $vc)) {
  New-Item -ItemType Directory (Join-Path $B 'prereq') -Force | Out-Null
  Invoke-WebRequest 'https://aka.ms/vs/17/release/vc_redist.x64.exe' -OutFile $vc -UseBasicParsing
}
Write-Host '    vc_redist.x64.exe ready'

# 4) icon: วงกลมสีเขียว มีตัว "Rehab PMR"
Step 'Icon'
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
& $csc /nologo /target:exe /out:"$B\icongen.exe" /r:System.Drawing.dll "$B\IconGen.cs"
if ($LASTEXITCODE -ne 0) { throw 'compile IconGen failed' }
& "$B\icongen.exe" "$B\icon.ico" "$B\icon-preview.png"

# 5) launcher (WinExe = ไม่มี command prompt)
Step 'Launcher'
$ld = Join-Path $B 'launcher'
if (Test-Path $ld) { Remove-Item $ld -Recurse -Force }
New-Item -ItemType Directory $ld | Out-Null
& $csc /nologo /target:winexe /win32icon:"$B\icon.ico" /out:"$ld\RehabPMR.exe" `
  /r:System.Windows.Forms.dll /r:System.Drawing.dll "$B\Launcher.cs"
if ($LASTEXITCODE -ne 0) { throw 'compile Launcher failed' }

# 6) installer
Step 'Inno Setup'
$iscc = @("${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe", "$env:ProgramFiles\Inno Setup 6\ISCC.exe") |
  Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'ไม่พบ Inno Setup 6 (ISCC.exe)' }
& $iscc /Q "$B\installer.iss"
if ($LASTEXITCODE -ne 0) { throw 'ISCC failed' }

Write-Host ("`nBUILD OK -> $out (" + [math]::Round((Get-Item $out).Length / 1MB, 1) + ' MB)') -ForegroundColor Green
