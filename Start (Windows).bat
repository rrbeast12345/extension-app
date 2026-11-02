@echo off
REM Double-click to run Claude Extension Uploader from source (needs Node.js 18+ from https://nodejs.org).
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Install it from https://nodejs.org, or download the ready-made app from this project's Releases page. & pause & exit /b 1)
node src\main.js
pause
