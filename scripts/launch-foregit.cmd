@echo off
setlocal
set "SCRIPT_DIR=%~dp0"

if not defined CHYMERAL_BIN set "CHYMERAL_BIN=chymeral.exe"
set "CHYMERAL_SHELL=%SCRIPT_DIR%foregit-session.cmd"

"%CHYMERAL_BIN%" %*
set "EXIT_CODE=%ERRORLEVEL%"
endlocal & exit /b %EXIT_CODE%
