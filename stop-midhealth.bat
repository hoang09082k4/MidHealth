@echo off
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-midhealth-docker.ps1"
if errorlevel 1 pause
