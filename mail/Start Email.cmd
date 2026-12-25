@echo off
rem Starts Email. Double-click this file.
setlocal
title Email
if not exist "%~dp0scripts\email.mjs" goto packed
set "NODE="
for %%n in (node.exe) do set "NODE=%%~$PATH:n"
if not defined NODE if exist "%ProgramFiles%\nodejs\node.exe" set "NODE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE goto missing
"%NODE%" "%~dp0scripts\email.mjs" %*
if not errorlevel 1 exit /b 0
goto wait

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
