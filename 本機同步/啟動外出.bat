@echo off
cd /d "%~dp0.."
set "PY=%~dp0..\backend\.venv\Scripts\python.exe"
if not exist "%PY%" set "PY=python"
set "CF=%~dp0cloudflared.exe"

netstat -ano | findstr ":5000" | findstr "LISTENING" >nul
if errorlevel 1 (
  start "點餐服務" /D "%~dp0..\backend" "%PY%" app.py
  timeout /t 2 /nobreak >nul
)

start "班級得來速同步" "%PY%" "%~dp0app.py"

if not exist "%CF%" (
  echo 找不到 cloudflared.exe
  pause
  exit /b 1
)

type nul > "%~dp0tunnel.log"
"%CF%" tunnel --url http://127.0.0.1:5000 >> "%~dp0tunnel.log" 2>&1
