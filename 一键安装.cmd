@echo off
rem ============================================================
rem  Qwen Daxiaojie Desktop Pet - One-Click Green Installer
rem  Green install: everything stays in this folder.
rem  Steps: check Node.js LTS -> npm install (if needed)
rem         -> optional autostart + desktop shortcut -> launch
rem ============================================================
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title Qwen Daxiaojie Pet Installer

echo.
echo  ==============================================
echo    Qwen Daxiaojie Desktop Pet - Green Installer
echo  ==============================================
echo.

rem ---- 1. Check Node.js ----
where node >nul 2>nul
if errorlevel 1 (
  echo  [!] Node.js not found.
  echo      Please install Node.js LTS from https://nodejs.org/
  echo      Then run this installer again.
  echo.
  pause
  exit /b 1
)
for /f "delims=" %%v in ('node --version') do set NODEVER=%%v
echo  [OK] Node.js %NODEVER%

rem ---- 2. Install dependencies (skip if electron already present) ----
if exist "node_modules\electron\dist\electron.exe" (
  echo  [OK] Dependencies already installed, skipping npm install.
) else (
  echo  [..] Installing dependencies, please wait...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo  [!] npm install failed. Check your network and retry.
    pause
    exit /b 1
  )
  if not exist "node_modules\electron\dist\electron.exe" (
    echo  [!] Electron binary missing after install.
    echo      Try: set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
    echo      then run this installer again.
    pause
    exit /b 1
  )
  echo  [OK] Dependencies installed.
)

rem ---- 3. Optional: desktop shortcut ----
echo.
set /p MKSHORT="  Create a desktop shortcut? (Y/N, default Y): "
if /i "%MKSHORT%"=="N" goto :autostart
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ws=New-Object -ComObject WScript.Shell;" ^
  "$lnk=$ws.CreateShortcut([Environment]::GetFolderPath('Desktop')+'\Qwen Daxiaojie Pet.lnk');" ^
  "$lnk.TargetPath='%~dp0node_modules\electron\dist\electron.exe';" ^
  "$lnk.Arguments='.';" ^
  "$lnk.WorkingDirectory='%~dp0';" ^
  "$lnk.IconLocation='%~dp0node_modules\electron\dist\electron.exe,0';" ^
  "$lnk.Save()" >nul 2>nul
if exist "%USERPROFILE%\Desktop\Qwen Daxiaojie Pet.lnk" echo  [OK] Desktop shortcut created.

:autostart
rem ---- 4. Optional: start with Windows ----
echo.
set /p AUTOST="  Start automatically when Windows boots? (Y/N, default N): "
if /i not "%AUTOST%"=="Y" goto :launch
reg add "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "QwenDaxiaojiePet" /t REG_SZ /d "\"%~dp0node_modules\electron\dist\electron.exe\" \"%~dp0.\"" /f >nul
if errorlevel 1 (
  echo  [!] Could not register autostart, you can enable it later in pet settings.
) else (
  echo  [OK] Autostart registered.
)

:launch
rem ---- 5. Launch the pet (hidden window, no black console) ----
echo.
echo  [..] Launching Qwen Daxiaojie...
if exist "%~dp0start-pet.vbs" (
  wscript "%~dp0start-pet.vbs"
) else (
  start "" "%~dp0node_modules\electron\dist\electron.exe" .
)
timeout /t 4 /nobreak >nul
node tools\pet-ctl.cjs status 2>nul
echo.
echo  ==============================================
echo   Done! The pet should be on your desktop now.
echo   - Right-click her for menu / settings.
echo   - Fill your API key in settings to enable chat and voice.
echo   - To remove everything: run the uninstaller cmd in this folder.
echo  ==============================================
echo.
pause
endlocal