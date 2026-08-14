@echo off
title Start TekhAccounts
cd /d "%~dp0"

if exist "C:\Program Files\nodejs\node.exe" set "PATH=C:\Program Files\nodejs;%PATH%"

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js not found. Install from https://nodejs.org
  pause
  exit /b 1
)

echo ========================================
echo   TekhAccounts — Accounting ^& Finance
echo   http://localhost:5240
echo ========================================
echo.
echo Login: admin@tekhaccounts.com / admin123
echo API:   http://localhost:5080
echo.
echo Keep this window open while using TekhAccounts.
echo.

if not exist "node_modules\" (
  echo Installing root dependencies...
  call npm install
)
if not exist "backend\node_modules\" (
  echo Installing backend dependencies...
  call npm install --prefix backend
)
if not exist "frontend\node_modules\" (
  echo Installing frontend dependencies...
  call npm install --prefix frontend
)

start "" cmd /c "timeout /t 12 /nobreak >nul && start http://localhost:5240"

npm run dev
