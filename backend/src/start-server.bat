@echo off
REM Abhishek Dairy Store - Server Startup Script (compat wrapper)

setlocal
cd /d "%~dp0\..\.."

echo ================================================
echo   Abhishek Dairy ^& General Store - API Server
echo ================================================
echo.

if exist "start-backend.bat" (
    call "start-backend.bat"
    exit /b %errorlevel%
)

echo [WARN] start-backend.bat not found, using fallback start command...
echo.
node backend\src\server.js
echo.
echo Backend stopped. Press any key to close.
pause >nul
