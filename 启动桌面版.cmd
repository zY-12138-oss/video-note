@echo off
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" goto install
start "" "node_modules\electron\dist\electron.exe" .
exit /b
:install
if not exist "node_modules\electron\package.json" (
  call npm.cmd install
  if errorlevel 1 goto failed
)
call npm.cmd run desktop
if not errorlevel 1 exit /b
:failed
pause
