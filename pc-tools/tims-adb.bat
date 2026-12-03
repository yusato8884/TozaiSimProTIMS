@echo off
rem pipo TIMS - adb で PC の localhost:8765 をタブレットの pipo TIMS につなぐ
rem このファイルを adb.exe と同じフォルダ (platform-tools) に置いてダブルクリック
cd /d "%~dp0"
title pipo TIMS adb接続
where adb >nul 2>&1
if errorlevel 1 (
  echo adb が見つかりません。このファイルを platform-tools フォルダに入れてください。
  pause
  exit /b 1
)
echo タブレットをUSBでつないでください (USBデバッグ ON)
:loop
adb wait-for-device
adb forward tcp:8765 tcp:8765 >nul 2>&1
if errorlevel 1 (
  echo 転送の設定に失敗しました。タブレットで「USBデバッグを許可」してください。
  timeout /t 3 /nobreak >nul
  goto loop
)
echo [%time:~0,8%] 接続しました。シミュレーターの接続先: ws://localhost:8765/ws
echo このウィンドウは開いたままにしてください。
:watch
timeout /t 3 /nobreak >nul
adb get-state >nul 2>&1
if errorlevel 1 (
  echo [%time:~0,8%] 切断されました。再接続を待っています...
  goto loop
)
goto watch
