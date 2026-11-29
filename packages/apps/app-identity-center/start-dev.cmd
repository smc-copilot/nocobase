@echo off
setlocal
cd /d "%~dp0"
title Identity Center dev
echo [identity-center] one-click start
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-dev.ps1"
set EXIT_CODE=%ERRORLEVEL%
if not "%EXIT_CODE%"=="0" (
  echo.
  echo [identity-center] exited with code %EXIT_CODE%
  pause
)
exit /b %EXIT_CODE%
