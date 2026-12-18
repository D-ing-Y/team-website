@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "GEO_WINDOWS_ROOT=%CD%"
if not exist "data\device.json" exit /b 1
if not exist "data\worker.key" exit /b 1
if exist "data\geo-public.crt" set "NODE_EXTRA_CA_CERTS=%CD%\data\geo-public.crt"
cd worker || exit /b 1
"%GEO_WINDOWS_ROOT%\node-runtime\node.exe" connection\link.mjs
