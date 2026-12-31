@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node first: https://nodejs.org & pause & exit /b)
start "" /b cmd /c "timeout /t 4 >nul & start http://localhost:6600/"
set PORT=6600
node scatter66.mjs start
pause
