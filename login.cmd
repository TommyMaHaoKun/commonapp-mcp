@echo off
cd /d "%~dp0"
node dist\login.js
if errorlevel 1 pause
