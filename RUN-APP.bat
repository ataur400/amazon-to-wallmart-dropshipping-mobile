@echo off
title eBaytoAWS Product Finder - quick start
cd /d "%~dp0"
where npm >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and run this file again.
  start "" https://nodejs.org
  pause
  exit /b 1
)
if not exist node_modules (
  echo Downloading the app engine (first time only)...
  call npm install
)
call npm start
