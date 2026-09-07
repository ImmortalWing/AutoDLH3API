@echo off
rem Build single-file exe into dist\ with external config at dist\config\config.json.
rem Config is NOT embedded into the exe (keeps token out of the binary);
rem the exe reads <exeDir>\config\config.json at startup, falling back to embedded default template.
rem Dependencies: Go, Python (used to normalize out_dir to relative path).
rem NOTE: keep this file ASCII-only; UTF-8/GBK comments break cmd parsing.
setlocal
cd /d %~dp0

rem 1) Clean previously generated embedded config so the exe never carries a real token.
if exist internal\app\config.embedded.json del /q internal\app\config.embedded.json
echo [OK] removed internal\app\config.embedded.json (token not embedded).

rem 2) Generate external config at dist\config\config.json from root config.json.
rem    If out_dir is an absolute path, normalize it to "output" so the exe
rem    works on any machine (output dir lands next to the exe).
if not exist config.json (
  echo [WARN] config.json not found in root, dist\config\config.json will NOT be created.
) else (
  if not exist dist\config mkdir dist\config
  python -c "import json,os;c=json.load(open('config.json',encoding='utf-8'));o=c.get('out_dir','');c['out_dir']='output' if (os.path.isabs(o) or (len(o)>1 and o[1:2]==':')) else o;json.dump(c,open('dist/config/config.json','w',encoding='utf-8'),ensure_ascii=False,indent=2)"
  if errorlevel 1 (
    echo [ERROR] Failed to generate dist\config\config.json.
    exit /b 1
  )
  echo [OK] dist\config\config.json generated.
)

rem 3) Build GUI single exe (-H windowsgui: no console window; -s -w: strip debug info).
if not exist dist mkdir dist
go build -ldflags "-H windowsgui -s -w" -o dist\h3api-gui.exe ./cmd/h3api-gui
if errorlevel 1 (
  echo [ERROR] Build failed.
  exit /b 1
)
echo [OK] dist\h3api-gui.exe generated.
