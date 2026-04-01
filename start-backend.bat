@echo off
setlocal
cd /d "%~dp0"
set "MYSQLD_EXE=C:\xampp\mysql\bin\mysqld.exe"
set "MYSQLADMIN_EXE=C:\xampp\mysql\bin\mysqladmin.exe"
set "MYSQL_EXE=C:\xampp\mysql\bin\mysql.exe"
echo.
echo Checking MySQL (XAMPP)...
call :is_mysql_ready
if errorlevel 1 (
  echo MySQL is not reachable. Attempting to start XAMPP MySQL...
  if exist "%MYSQLD_EXE%" (
    start "" "%MYSQLD_EXE%" --defaults-file="C:\xampp\mysql\bin\my.ini" --standalone --console
    timeout /t 4 >nul
  ) else (
    echo XAMPP MySQL binary not found at %MYSQLD_EXE%
  )
)

call :is_mysql_ready
if errorlevel 1 (
  echo.
  echo ERROR: MySQL is still not reachable on localhost:3306.
  echo Please start MySQL from XAMPP Control Panel, then rerun this file.
  echo.
  pause
  exit /b 1
)

echo MySQL is running.
echo.
echo Starting backend server on http://localhost:5000 ...
echo Keep this window open while using signup/login pages.
echo.
node backend\src\server.js
echo.
echo Backend stopped. Press any key to close.
pause >nul
exit /b 0

:is_mysql_ready
if exist "%MYSQLADMIN_EXE%" (
  "%MYSQLADMIN_EXE%" --host=127.0.0.1 --port=3306 --user=root ping >nul 2>&1
  if not errorlevel 1 exit /b 0
)

if exist "%MYSQL_EXE%" (
  "%MYSQL_EXE%" -u root -e "SELECT 1" >nul 2>&1
  if not errorlevel 1 exit /b 0
)

exit /b 1
