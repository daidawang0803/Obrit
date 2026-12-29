@echo off
setlocal
cd /d "%~dp0"
if exist ".runtime\node_modules\node-win-x64\bin\node.exe" set "PATH=%CD%\.runtime\node_modules\node-win-x64\bin;%PATH%"
if not exist dist\cli.js (
  call npm.cmd run build
  if errorlevel 1 exit /b 1
)
node dist\cli.js %*
