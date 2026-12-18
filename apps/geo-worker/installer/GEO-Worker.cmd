@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist "worker\quark\start.mjs" goto :missing
if not exist "worker\dist\packages\shared\quark\server.js" goto :missing
if not exist "node-runtime\node.exe" goto :missing
set "GEO_WINDOWS_ROOT=%CD%"
set "TEMP=%CD%\temp"
set "TMP=%TEMP%"
if not exist "%TEMP%\" mkdir "%TEMP%"
if not exist "%TEMP%\" goto :error
cd worker || goto :error
"%GEO_WINDOWS_ROOT%\node-runtime\node.exe" windows\start.mjs
if errorlevel 1 goto :error
exit /b 0

:missing
echo Start GEO-Worker.cmd next to node-runtime and the built worker folder.
:error
pause
exit /b 1
