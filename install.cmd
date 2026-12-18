@echo off
setlocal
cd /d "%~dp0"
call npm ci --include=dev --no-audit --no-fund
if errorlevel 1 exit /b 1
call npm run build
if errorlevel 1 exit /b 1
for %%i in (node.exe) do set "NODE=%%~$PATH:i"
call codex mcp add commonapp -- "%NODE%" "%CD%\dist\index.js"
if errorlevel 1 exit /b 1
call login.cmd
