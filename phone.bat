@echo off
rem Opens Vidzzora to phones on the same Wi-Fi. Run start.bat first. Close this window to stop sharing.
rem Serves a built copy, so the source files are not shared.
cd /d "%~dp0frontend"
echo Preparing the phone copy...
call node_modules\.bin\vite.cmd build --outDir node_modules\.phone --emptyOutDir --logLevel warn
if errorlevel 1 goto end
echo.
echo On your phone, open the "Network" address below (same Wi-Fi):
call node_modules\.bin\vite.cmd preview --outDir node_modules\.phone --host 0.0.0.0 --port 5180 --strictPort
:end
pause
