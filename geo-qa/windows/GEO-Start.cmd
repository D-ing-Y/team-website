@echo off
setlocal
cd /d "%~dp0worker" || exit /b 1
"..\node-runtime\node.exe" windows\desktop.mjs
if errorlevel 1 pause
