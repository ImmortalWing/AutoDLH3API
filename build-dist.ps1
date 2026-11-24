# build-dist.ps1 - 打包发布：生成单文件 exe 到 dist\，并在桌面创建启动器快捷方式。
# 与 build-dist.bat 的区别：
#   1. 不依赖 Python（用 PowerShell 归一化 config.json 的 out_dir）；
#   2. 自动配置 cgo 编译器：webview_go 需要 C/C++ 编译器，Go 自带的 CGO_ENABLED=0
#      会直接排除 webview_go 的所有源文件，而 MSVC 的 cl.exe 无法解析 Go 的
#      runtime/cgo 里硬编码的 gcc 风格参数（-Wall -Werror -std=gnu90）。
#      因此这里用 gcc 编译 C、g++ 编译 C++（webview.cc）。
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\build-dist.ps1
#       参数：-SkipShortcut 跳过桌面快捷方式创建

param(
    [switch]$SkipShortcut
)

$ErrorActionPreference = 'Stop'
$repo = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $repo

# ---- 1) 编译器：优先使用本机已装的 MinGW-w64 gcc（g++ 同目录）；找不到则报错退出 ----
$gccBin = $null
$candidates = @(
    'C:\Users\64473\AppData\Local\Microsoft\WinGet\Packages\BrechtSanders.WinLibs.POSIX.UCRT_Microsoft.Winget.Source_8wekyb3d8bbwe\mingw64\bin',
    "$env:LOCALAPPDATA\Microsoft\WinGet\Packages\BrechtSanders.WinLibs.POSIX.UCRT_Microsoft.Winget.Source_8wekyb3d8bbwe\mingw64\bin"
)
foreach ($c in $candidates) {
    # webview_go 用 gcc 编 C、g++ 编 C++（webview.cc），两者缺一不可
    if (Test-Path "$c\x86_64-w64-mingw32-gcc.exe" -and Test-Path "$c\x86_64-w64-mingw32-g++.exe") { $gccBin = $c; break }
}
if (-not $gccBin) {
    $gcc = Get-Command gcc -ErrorAction SilentlyContinue
    $gpp = Get-Command g++ -ErrorAction SilentlyContinue
    if ($gcc -and $gpp) { $gccBin = Split-Path $gcc.Source }
}
if (-not $gccBin) {
    Write-Error '未找到 gcc 与 g++（MinGW-w64 的 C/C++ 编译器，webview_go 两者都需要）。请先安装 MinGW-w64，例如：`winget install -e --id BrechtSanders.WinLibs.POSIX.UCRT`，或确保 PATH 中同时存在 gcc 与 g++。'
    exit 1
}

$msvc = 'D:\Program Files\Microsoft Visual Studio\18\Insiders\VC\Tools\MSVC\14.52.37025'
$sdk  = 'C:\Program Files (x86)\Windows Kits\10'
$sdkv = '10.0.26100.0'

$env:PATH        = "$gccBin;$msvc\bin\Hostx64\x64;$sdk\bin\$sdkv\x64;$env:PATH"
$env:INCLUDE     = "$msvc\include;$sdk\include\$sdkv\um;$sdk\include\$sdkv\ucrt;$sdk\include\$sdkv\shared"
$env:LIB         = "$msvc\lib\x64;$sdk\lib\$sdkv\um\x64;$sdk\lib\$sdkv\ucrt\x64"
$env:CGO_ENABLED = '1'
$env:CC  = "$gccBin\x86_64-w64-mingw32-gcc.exe"
$env:CXX = "$gccBin\x86_64-w64-mingw32-g++.exe"

Write-Host "[env] gcc: $env:CC"
Write-Host "[env] g++: $env:CXX"

# ---- 2) 清理内嵌配置，确保 token 不进二进制 ----
$embedded = Join-Path $repo 'internal\app\config.embedded.json'
if (Test-Path $embedded) { Remove-Item $embedded -Force; Write-Host '[OK] 已删除 internal\app\config.embedded.json' }

# ---- 3) 归一化 dist\config.json 的 out_dir，并清空 token（防止真实 token 随发布包流出） ----
$distCfg = Join-Path $repo 'dist\config.json'
if (Test-Path $distCfg) {
    $cfg = Get-Content $distCfg -Raw -Encoding UTF8 | ConvertFrom-Json
    $changed = $false
    $od = $cfg.out_dir
    if ($od -and ([System.IO.Path]::IsPathRooted($od) -or ($od.Length -gt 1 -and $od.Substring(1,1) -eq ':'))) {
        $cfg.out_dir = 'output'
        $changed = $true
        Write-Host '[OK] dist\config.json 的 out_dir 已归一化为 output'
    }
    # 清空所有平台 token：发布包不应携带任何真实凭据，首次运行由用户在设置页填写
    $scrubbed = $false
    if ($cfg.token) { $cfg.token = ''; $scrubbed = $true }
    if ($cfg.platforms) {
        foreach ($p in $cfg.platforms.PSObject.Properties) {
            if ($p.Value -and $p.Value.token) {
                $p.Value.token = ''
                $scrubbed = $true
            }
        }
    }
    if ($changed) {
        $cfg | ConvertTo-Json -Depth 20 -Compress:$false | Set-Content $distCfg -Encoding UTF8
    }
    if ($scrubbed) {
        Write-Warning 'dist\config.json 的 token 已清空（发布包不含真实 token，首次运行需在设置页填写）。'
    }
} else {
    Write-Warning 'dist\config.json 不存在，程序将回退到内嵌默认配置（token 为空，需在设置页填写）。'
}

# ---- 4) 构建 ----
New-Item -ItemType Directory -Force -Path (Join-Path $repo 'dist') | Out-Null
go build -ldflags "-H windowsgui -s -w" -o (Join-Path $repo 'dist\h3api-gui.exe') ./cmd/h3api-gui
if ($LASTEXITCODE -ne 0) { Write-Error 'GUI 构建失败'; exit 1 }
Write-Host '[OK] dist\h3api-gui.exe'

go build -ldflags "-s -w" -o (Join-Path $repo 'dist\h3api-cli.exe') ./cmd/h3api-cli
if ($LASTEXITCODE -ne 0) { Write-Error 'CLI 构建失败'; exit 1 }
Write-Host '[OK] dist\h3api-cli.exe'

# ---- 5) 桌面启动器快捷方式 ----
if (-not $SkipShortcut) {
    $dist = Join-Path $repo 'dist'
    $launcher = Join-Path $dist '一键生图.bat'
    if (-not (Test-Path $launcher)) {
        # 用 ASCII + CRLF 写 .bat：Set-Content -Encoding UTF8 会加 BOM 且只用 LF，
        # cmd 解析 LF 的 .bat 会报莫名其妙的命令错误。
        $lines = @(
            '@echo off',
            'chcp 65001 >nul',
            'cd /d "%~dp0"',
            'start "" h3api-gui.exe'
        )
        [System.IO.File]::WriteAllLines($launcher, $lines, [System.Text.Encoding]::ASCII)
        Write-Host "[OK] 已创建启动器 $launcher"
    }
    $icon = Join-Path $repo 'app.ico'
    $link = Join-Path ([Environment]::GetFolderPath('Desktop')) 'h3api 生图.lnk'
    $shell = New-Object -ComObject WScript.Shell
    $sc = $shell.CreateShortcut($link)
    $sc.TargetPath = $launcher
    $sc.WorkingDirectory = $dist
    $sc.IconLocation = "$icon,0"
    $sc.Description = 'AutoDL快速API 桌面客户端（生图启动器）'
    $sc.Save()
    Write-Host "[OK] 桌面快捷方式已创建：$link"
}

Write-Host ''
Write-Host '打包完成。'