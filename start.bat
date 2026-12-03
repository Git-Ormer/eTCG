@echo off
rem 启动本地静态服务并打开浏览器（Windows）
cd /d "%~dp0"

where python >nul 2>nul
if %errorlevel%==0 (
  start "" http://127.0.0.1:8123/
  python -m http.server 8123
  goto :eof
)

where py >nul 2>nul
if %errorlevel%==0 (
  start "" http://127.0.0.1:8123/
  py -m http.server 8123
  goto :eof
)

echo Python not found. Install Python 3, or open this folder with any static server.
pause
