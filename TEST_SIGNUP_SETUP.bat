@echo off
REM XAMPP PHP Signup + phpMyAdmin Complete Setup Script
REM Double-click to run (save as .bat)

echo ========================================
echo XAMPP PHP Signup Setup - Abhishek Dairy
echo ========================================
echo.

REM Step 1: Check XAMPP status (manual: ensure Apache/MySQL ON)
echo Step 1/6: Ensure XAMPP Apache + MySQL are ON
echo Open XAMPP Control Panel if needed
pause

REM Step 2: Copy signup.php to htdocs
echo Step 2/6: Copying signup.php to C:\xampp\htdocs\
copy "%~dp0signup.php" "C:\xampp\htdocs\signup.php"
if %errorlevel% equ 0 (
    echo ✅ signup.php copied to htdocs
) else (
    echo ❌ Copy failed - check path
)
echo.

REM Step 3: Create enhanced signup.php with error logging
echo Step 3/6: Creating C:\xampp\htdocs\signup-debug.php...
copy "%~dp0signup.php" "C:\xampp\htdocs\signup-debug.php"
REM Note: Enhanced version created next by BLACKBOXAI

REM Step 4: Database setup instructions
echo Step 4/6: === DATABASE SETUP ===
echo 1. Open: http://localhost/phpmyadmin
echo 2. Import: database/setup_mywebsite_db.sql
echo 3. Or copy-paste SQL from file
echo.
pause

REM Step 5: Test endpoints
echo Step 5/6: Testing endpoints...
echo Test 1: Open http://localhost/signup.php (should show JSON error - normal, needs POST)
start http://localhost/signup.php
timeout /t 3 /nobreak >nul
echo Test 2: Open phpMyAdmin
start http://localhost/phpmyadmin
echo Test 3: Open signup form
start http://localhost/signup.html
echo.

REM Step 6: Final verification
echo Step 6/6: VERIFICATION CHECKLIST
echo [ ] Database mywebsite_db exists in phpMyAdmin
echo [ ] users table exists with test admin user
echo [ ] http://localhost/signup.php loads (no 404/PHP error)
echo [ ] Fill signup.html form → Submit → Check phpMyAdmin users table
echo.
echo ========================================
echo ✅ Setup complete! Test signup.html form.
echo Report any console errors here.
echo ========================================
pause
