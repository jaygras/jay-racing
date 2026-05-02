@echo off
:: Kill any leftover server on 8765
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":8765"') do taskkill /F /PID %%a >nul 2>&1
:: Start Python HTTP server silently
start "" /B python -m http.server 8765 --directory "C:\Users\jcerc\OneDrive\Documents\GitHub\race-game"
timeout /t 1 /nobreak >nul
:: Launch Chrome in true fullscreen (no URL bar, no browser controls)
start "" "chrome.exe" --start-fullscreen --kiosk "http://localhost:8765/index.html"
