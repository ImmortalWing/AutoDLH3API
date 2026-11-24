@echo off
rem Build single-file exe into dist\ and create a desktop launcher shortcut.
rem Config is NOT embedded into the exe (keeps token out of the binary);
rem the exe reads <exeDir>\config.json at startup, falling back to the embedded default template.
rem
rem Delegates to build-dist.ps1, which sets up the cgo C/C++ toolchain itself:
rem   - webview_go needs a C/C++ compiler (CGO_ENABLED=0 excludes all its sources);
rem   - MSVC's cl.exe cannot be the C compiler because Go's own runtime/cgo
rem     hard-codes gcc-only flags (-Wall -Werror -std=gnu90) that cl rejects (D8021);
rem   - so gcc compiles C and g++ compiles webview.cc. No Python required.
rem Dependencies: Go, PowerShell 5+, a MinGW-w64 gcc toolchain
rem   (install with: winget install -e --id BrechtSanders.WinLibs.POSIX.UCRT).
setlocal
cd /d %~dp0
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build-dist.ps1" %*
exit /b %errorlevel%