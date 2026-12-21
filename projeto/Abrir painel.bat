@echo off
cd /d "%~dp0painel"
powershell -NoProfile -Command "if (-not (Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue)) { Start-Process python -ArgumentList '-m','http.server','8765','--bind','127.0.0.1' -WindowStyle Hidden }"
timeout /t 2 >nul
start "" http://localhost:8765/index.html
