#!/bin/sh
# pipo TIMS - adb で PC の localhost:8765 をタブレットの pipo TIMS につなぐ
# (Linux / macOS / Raspberry Pi 用)  使い方: sh tims-adb.sh
command -v adb >/dev/null 2>&1 || { echo "adb が見つかりません (sudo apt install adb など)"; exit 1; }
echo "タブレットをUSBでつないでください (USBデバッグ ON)"
while true; do
  adb wait-for-device
  if adb forward tcp:8765 tcp:8765 >/dev/null 2>&1; then
    echo "[$(date +%H:%M:%S)] 接続しました。シミュレーターの接続先: ws://localhost:8765/ws"
    while [ "$(adb get-state 2>/dev/null)" = "device" ]; do sleep 3; done
    echo "[$(date +%H:%M:%S)] 切断されました。再接続を待っています..."
  else
    sleep 3
  fi
done
