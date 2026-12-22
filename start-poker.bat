@echo off
cd /d "%~dp0"
start "Parlor poker server" cmd /k "node server.js"
timeout /t 1 >nul
start "" "http://localhost:3000"
