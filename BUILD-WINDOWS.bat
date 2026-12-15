@echo off
title eBaytoAWS Product Finder - build Windows app
cd /d "%~dp0"
where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and run this file again.
  start "" https://nodejs.org
  pause
  exit /b 1
)
echo Step 1 of 2: downloading the build tools (first time only, needs internet)...
call npm install
if errorlevel 1 goto fail
echo Step 2 of 2: building the installer and the portable app...
call npm run build-win
if errorlevel 1 goto fail
echo.
echo Done! Your app is in the "dist" folder.
start "" "%~dp0dist"
pause
exit /b 0
:fail
echo.
echo Something went wrong. Take a screenshot of this window and send it.
pause
exit /b 1
