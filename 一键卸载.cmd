@echo off
rem ============================================================
rem  Qwen Daxiaojie Desktop Pet - Quick Full Uninstaller
rem  Steps: confirm -> stop pet process -> remove autostart
rem         -> remove desktop shortcut -> remove program folder
rem  Safety: program folder goes to RECYCLE BIN by default.
rem          Nothing is permanently deleted unless you choose P.
rem ============================================================
setlocal EnableExtensions
chcp 65001 >nul
cd /d "%~dp0"
title Qwen Daxiaojie Pet Uninstaller

echo.
echo  ==============================================
echo    Qwen Daxiaojie Desktop Pet - Uninstaller
echo  ==============================================
echo.
echo  This will:
echo    1. Stop the running pet
echo    2. Remove autostart entry and desktop shortcut
echo    3. Remove this whole program folder (incl. data)
echo.
set /p GO="  Continue? (Y/N): "
if /i not "%GO%"=="Y" exit /b 0
echo.
set /p MODE="  Delete mode - R: Recycle Bin (recoverable, default) / P: Permanent: "
if /i "%MODE%"=="P" (set DELMODE=permanent) else (set DELMODE=recycle)

rem ---- 1. Stop the pet (only electron.exe started from THIS folder) ----
echo  [..] Stopping pet process...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$root=(Get-Location).Path;" ^
  "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'electron.exe' -and $_.CommandLine -and $_.CommandLine.IndexOf($root,[StringComparison]::OrdinalIgnoreCase) -ge 0 } |" ^
  "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }" >nul 2>nul
timeout /t 2 /nobreak >nul
echo  [OK] Pet stopped.

rem ---- 2. Remove autostart entries (installer key + Electron login item of this folder) ----
reg delete "HKCU\Software\Microsoft\Windows\CurrentVersion\Run" /v "QwenDaxiaojiePet" /f >nul 2>nul
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$k='HKCU:\Software\Microsoft\Windows\CurrentVersion\Run';" ^
  "$root=(Get-Location).Path;" ^
  "$p=Get-ItemProperty $k;" ^
  "$p.PSObject.Properties | Where-Object { $_.Name -like 'electron.app.*' -and $_.Value -like ('*'+$root+'*') } |" ^
  "ForEach-Object { Remove-ItemProperty -Path $k -Name $_.Name -ErrorAction SilentlyContinue }" >nul 2>nul
echo  [OK] Autostart entries cleaned.

rem ---- 3. Remove desktop shortcut ----
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$lnk=[Environment]::GetFolderPath('Desktop')+'\Qwen Daxiaojie Pet.lnk';" ^
  "if(Test-Path $lnk){Remove-Item $lnk -Force}" >nul 2>nul
echo  [OK] Desktop shortcut removed.

rem ---- 4. Remove program folder via bundled helper (runs after this script exits) ----
echo  [..] Removing program folder (%DELMODE%)...
set "QWPET_TARGET=%~dp0"
if "%QWPET_TARGET:~-1%"=="\" set "QWPET_TARGET=%QWPET_TARGET:~0,-1%"
set "QWPET_MODE=%DELMODE%"
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\uninstall-helper.ps1"
echo.
echo  ==============================================
echo   Uninstall finished.
if /i "%DELMODE%"=="recycle" (
  echo   Program folder was sent to RECYCLE BIN.
  echo   You can restore it from there if needed.
) else (
  echo   Program folder was permanently removed.
)
echo   Autostart and shortcut are cleaned.
echo  ==============================================
echo.
pause
endlocal
exit /b 0