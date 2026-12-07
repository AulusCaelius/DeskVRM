$ErrorActionPreference = "Stop"

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectDir = Split-Path -Parent $ScriptDir
$BuildDir = Join-Path $ProjectDir "build_win"
$WebView2Dir = Join-Path $BuildDir "webview2"
$CMakeBuildDir = Join-Path $BuildDir "cmake"
$DistWinDir = Join-Path $ProjectDir "dist\win64\DeskVRM"
$DistZip = Join-Path $ProjectDir "dist\DeskVRM-win64.zip"

New-Item -ItemType Directory -Force -Path $BuildDir | Out-Null

# 1. Fetch official Microsoft.Web.WebView2 NuGet package if missing
if (-not (Test-Path (Join-Path $WebView2Dir "build\native\include\WebView2.h"))) {
    Write-Host "==> 1/4 下载 Microsoft.Web.WebView2 SDK..."
    $Nupkg = Join-Path $BuildDir "webview2.nupkg.zip"
    Invoke-WebRequest -Uri "https://www.nuget.org/api/v2/package/Microsoft.Web.WebView2/1.0.2903.40" -OutFile $Nupkg
    Expand-Archive -Path $Nupkg -DestinationPath $WebView2Dir -Force
    Remove-Item $Nupkg -Force
}

# 2. Configure & Build with CMake (Visual Studio / Ninja)
Write-Host "==> 2/4 编译 Windows 原生可执行文件 (Win32 + WebView2)..."
cmake -S (Join-Path $ProjectDir "Sources\DeskVRM_Win") -B $CMakeBuildDir -A x64 "-DWEBVIEW2_DIR=$WebView2Dir"
if ($LASTEXITCODE -ne 0) { throw "CMake configure failed with exit code $LASTEXITCODE" }
cmake --build $CMakeBuildDir --config Release
if ($LASTEXITCODE -ne 0) { throw "CMake build failed with exit code $LASTEXITCODE" }

# 3. Assemble portable folder
Write-Host "==> 3/4 组装绿色便携版目录..."
if (Test-Path $DistWinDir) { Remove-Item $DistWinDir -Recurse -Force }
New-Item -ItemType Directory -Force -Path (Join-Path $DistWinDir "web"), (Join-Path $DistWinDir "assets") | Out-Null

Copy-Item (Join-Path $CMakeBuildDir "Release\DeskVRM.exe") $DistWinDir -Force
Copy-Item (Join-Path $WebView2Dir "build\native\x64\WebView2Loader.dll") $DistWinDir -Force
Copy-Item (Join-Path $ProjectDir "Web\*") (Join-Path $DistWinDir "web") -Recurse -Force

$EmptyCatalog = @'
{
  "schema_version": 2,
  "default_char": "",
  "default_outfit": "",
  "characters": [],
  "character_styles": {},
  "outfit_groups": [
    {"id": "all", "label": "All"},
    {"id": "schl", "label": "Uniform"},
    {"id": "casl", "label": "Casual"},
    {"id": "trng", "label": "Training"},
    {"id": "cstm_exclusive", "label": "Signature Stage"},
    {"id": "cstm_unit", "label": "Unit Stage"},
    {"id": "cstm_common", "label": "Stage"},
    {"id": "spcs", "label": "Special"},
    {"id": "othr", "label": "Other"}
  ],
  "idle_loops": [],
  "motions": []
}
'@
Set-Content -Path (Join-Path $DistWinDir "assets\stage_catalog.json") -Value $EmptyCatalog -Encoding UTF8

# 4. Zip portable release
Write-Host "==> 4/4 打包 DeskVRM-win64.zip..."
if (Test-Path $DistZip) { Remove-Item $DistZip -Force }
Compress-Archive -Path $DistWinDir -DestinationPath $DistZip -Force
Write-Host "构建完成！产物：$DistZip"
