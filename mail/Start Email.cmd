@echo off
rem Starts Email. Double-click this file.
setlocal
title Email
rem The program ends with 10 when all went well and there is something to read.
set "DEFT_EMAIL_WINDOW=1"
if not exist "%~dp0scripts\email.mjs" goto packed
set "NODE="
for %%n in (node.exe) do set "NODE=%%~$PATH:n"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE goto missing
"%NODE%" "%~dp0scripts\email.mjs" %*
if "%errorlevel%"=="0" exit /b 0
if not "%errorlevel%"=="10" goto wait
echo.
pause
exit /b 0

:packed
echo.
echo   Email is still packed in its ZIP file.
echo   Right-click the ZIP file, choose "Extract All", open the new folder, and double-click Start Email there.
goto wait

:missing
echo.
echo   Email needs Node.js, and this computer does not have it.
echo   Get the newest one marked LTS from https://nodejs.org/en/download, install it, then start Email again.

:wait
echo.
pause
exit /b 1
