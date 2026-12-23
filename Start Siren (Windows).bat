@echo off
rem Double-click this file to start Siren on Windows.
rem It checks that Node is installed, then bin\siren.js does the rest.
setlocal
title Siren

rem The window must never close before the message can be read, so every path ends at "pause".

if not exist "%~dp0bin\siren.js" goto notunzipped
pushd "%~dp0"
if errorlevel 1 goto notunzipped

where node >nul 2>nul
if not errorlevel 1 goto run
rem Node was installed a moment ago and Windows hasn't noticed yet? Look in its usual folder.
if not exist "%ProgramFiles%\nodejs\node.exe" goto nonode
set "PATH=%ProgramFiles%\nodejs;%PATH%"

:run
set "SIREN_DOUBLE_CLICK=1"
node bin\siren.js %*
echo.
echo   You can close this window now.
goto end

:nonode
echo.
echo   Siren needs Node first
echo.
echo   Node is a free program that runs Siren. This computer doesn't have it yet.
echo.
echo   What to do:
echo     1. Open https://nodejs.org
echo     2. Click the button to get Node, then open the file it downloads
echo     3. Keep clicking Next until it is done
echo     4. Double-click Start Siren again
echo.
echo   Press any key and I'll open nodejs.org for you.
pause >nul
start "" "https://nodejs.org"
exit /b 1

:notunzipped
echo.
echo   Siren is still inside the ZIP file
echo.
echo   What to do:
echo     1. Close this window
echo     2. Right-click the ZIP file you downloaded and choose Extract All
echo     3. Open the new folder and double-click Start Siren there
echo.

:end
echo.
pause
