@echo off
cd /d "%~dp0"
if exist "dist\ResearchPilot\ResearchPilot.exe" (
  start "" "%~dp0dist\ResearchPilot\ResearchPilot.exe"
) else (
  call npm.cmd start
)

