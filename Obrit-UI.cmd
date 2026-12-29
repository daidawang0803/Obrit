@echo off
setlocal
cd /d "%~dp0"
if exist ".runtime\node_modules\node-win-x64\bin\node.exe" set "PATH=%CD%\.runtime\node_modules\node-win-x64\bin;%PATH%"
node node_modules\typescript\bin\tsc
if errorlevel 1 goto fail
powershell.exe -NoProfile -Command "$ErrorActionPreference='Stop'; $url='http://127.0.0.1:43821'; Start-Process node.exe -ArgumentList 'dist/server.js','--desktop' -WindowStyle Hidden; for($i=0;$i -lt 20;$i++){try{$r=Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 1; if($r.Content -match '<title>Obrit</title>'){break}}catch{};Start-Sleep -Milliseconds 300};if(!$r -or $r.Content -notmatch '<title>Obrit</title>'){throw 'Obrit startup failed'}; $edge='C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'; if(Test-Path $edge){Start-Process $edge -ArgumentList ('--app='+$url)}else{Start-Process $url}"
if not errorlevel 1 exit /b 0
:fail
pause
