# pipo TIMS
[![FOSSA Status](https://app.fossa.com/api/projects/git%2Bgithub.com%2Fyusato8884%2FTozaiSimProTIMS.svg?type=shield)](https://app.fossa.com/projects/git%2Bgithub.com%2Fyusato8884%2FTozaiSimProTIMS?ref=badge_shield)


Tozai Sim Pro と連携する、Android タブレット用の TIMS 端末アプリです。
PCとは **USB MIDI** でつなぎます。IPアドレス・adb・ドライバ・Node.js は不要です。

```
[PC: Chrome] Tozai Sim Pro ──Web MIDI (SysEx)──USBケーブル──┐
                                                         ├── [タブレット: pipo TIMS]
                       アプリ内のTIMS画面 ──ws://127.0.0.1──┘     内蔵サーバーが中継・記録
```

- 対応: Android 6.0 以上で、USB MIDI (ペリフェラルモード) に対応した端末
  - 「USBの用途」の選択肢に **MIDI** があれば使えます。無い端末では下の「WebSocket で接続する場合」を使ってください。
- PC: Chrome または Edge (Web MIDI API が必要)
- 外部ライブラリなし (Kotlin + WebView)。インターネット接続は不要

## 使い方 (USB MIDI)

1. `pipoTIMS-x.y.z.apk` をタブレットにインストールして起動します。
2. USBケーブルでPCにつなぎ、通知の「USB の用途」(または 設定 → 接続済みのデバイス → USB) で **MIDI** を選びます。
   - 毎回選ぶのが面倒なら、開発者向けオプションの **「デフォルトのUSB設定」を「MIDI」** にしておくと、挿すだけでMIDIになります。
3. PCのChromeで Tozai Sim Pro を開き、右上の **TIMS** → 接続方法 **USB MIDI** → 「連携を有効にする」をON。
   - 初回だけ「MIDI デバイスの制御と再プログラム」の許可を聞かれるので **許可** します。
   - タブレットは自動で見つかります (pipo TIMS が 0.2秒ごとに送る合図が届いたポートを使います)。

ヘッダー右の「通信」がマゼンタになれば接続完了です。タブレットの待機画面にも USB MIDI の状態が出ます。

### 注意
- Windows の MIDI ポートは基本的に1つのアプリしか同時に使えません。DAW などMIDIソフトを開いていると、つながらないことがあります。
- 自動で見つからないときは、TIMS設定の「MIDIポートを手動で選ぶ」でタブレットの名前のポートを入力・出力とも選んでください。
- 通信量は圧縮して 7KB/秒程度です。

### WebSocket で接続する場合 (MIDI非対応の端末)
タブレットの「USBデバッグ」をONにしてUSBでつなぎ、PCで `adb forward tcp:8765 tcp:8765` を実行します (`pc-tools/tims-adb.bat` は抜き差ししても自動でつなぎ直します)。
シミュレーターの TIMS 設定で接続方法を **WebSocket (adb)**、接続先を `ws://localhost:8765/ws` にします。
USBテザリングで直接つなぐ場合は `ws://(タブレットのIP):8765/ws` ですが、IPはつなぎ直すたびに変わり、Chrome の「安全でないコンテンツ」の許可も必要です。

### 通信の仕組み (USB MIDI)
TIMS プロトコル v1 の JSON を MIDI の SysEx (`F0 7D 54 … F7`) に入れて送ります。
SysEx は 7bit しか使えないので 7バイト→8バイトに詰め直し、256バイトごとに分割、長いものは deflate で圧縮します。
仕様は `app/src/main/java/jp/pipocorp/tims/midi/MidiCodec.kt` と Tozai Sim Pro の `src/lib/tims/midiCodec.js` (同じ内容) の先頭コメントにあります。

### 操作
- 下部のタブで画面を切り替えます: 運転 / 車両 / 故障 / 乗車率 / 空調 / 照明 / 行先 / 検修 / 記録
- ヘッダー: 「音入/音切」で操作音と故障ブザーのON/OFF、「輝度」で画面の明るさ、「設定」で接続情報
- 故障が起きるとポップアップとブザーで知らせます。「処置案内」で手順と処置ボタンを表示します。
- 戻るボタンを2回押すとアプリを終了します。

### 運転記録
`Android/data/jp.pipocorp.tims/files/logs/` に、起動ごとに `YYYY-MM-DD_hh-mm-ss.jsonl` として保存されます。

### うまくつながらないとき
- タブレットの待機画面 (または「設定」) の USB MIDI 欄を確認してください。
  - 「未接続」: USBの用途が MIDI になっていません。
  - 「待機中」: タブレット側はOK。PCのChromeでMIDIの許可・ポートを確認してください。
  - 「対応していません」: その端末は USB MIDI 非対応です。WebSocket (adb) を使ってください。
- WebSocket の場合: `adb devices` でタブレットが `device` と表示されるか確認します (`unauthorized` ならタブレット側で許可)。
- タブレット側の画面は PC の Chrome で `chrome://inspect` から確認できます。

## ビルド (Android Studio)

このフォルダを Android Studio で開き、Build → Build APK(s) でビルドできます。
- compileSdk 34 / minSdk 21 / targetSdk 28、AGP 8.7.3、Kotlin 2.0.21、Gradle 8.14.3
- release も debug 鍵で署名する設定なので、そのままインストールできます

| ファイル | 内容 |
|---|---|
| `app/src/main/java/jp/pipocorp/tims/server/TimsServer.kt` | HTTP + WebSocket サーバー (ポート8765) |
| `app/src/main/java/jp/pipocorp/tims/server/WsConnection.kt` | WebSocket 1接続 (RFC 6455) |
| `app/src/main/java/jp/pipocorp/tims/server/Relay.kt` | プロトコル v1 の中継 (シミュレーター ⇔ TIMS画面) |
| `app/src/main/java/jp/pipocorp/tims/server/RecordLogger.kt` | 運転記録の保存 |
| `app/src/main/java/jp/pipocorp/tims/MainActivity.kt` | 全画面 WebView |
| `app/src/main/assets/web/` | TIMS画面 (ビルド済み) |

## 画面を改造したいとき (任意)

TIMS画面は `tims-web/` の React ソースからビルドしたものです。改造する場合だけ Node.js が必要です。

```sh
cd tims-web
npm install
npm run build      # → app/src/main/assets/web に出力
```

その後 Android Studio で APK をビルドし直してください。

- 見た目の部品: `tims-web/src/components/tims/timsUi.jsx` (色・ボタン・表示灯)
- 画面: `tims-web/src/components/tims/*.jsx`、全体: `tims-web/src/pages/Tims.jsx`
- 画面は 1024×640 の仮想解像度で作り、端末の画面サイズに合わせて拡大縮小しています
- フォント: DotGothic16 (SIL Open Font License 1.1、`assets/web/fonts/OFL.txt`)

`tims-web/src/lib/tims/protocol.js` は Tozai Sim Pro 側の同名ファイルと同じ内容です。
プロトコルを変えるときは両方をそろえ、`PROTOCOL_VERSION` を上げてください。

## ライセンス

MIT License (`LICENSE`)。Copyright (c) 2026 Yu Sato

同梱しているサードパーティ製コンポーネント (React、Tailwind CSS、DotGothic16 フォント、Gradle Wrapper) のライセンスは `THIRD_PARTY_NOTICES.md` を参照してください。


## License
[![FOSSA Status](https://app.fossa.com/api/projects/git%2Bgithub.com%2Fyusato8884%2FTozaiSimProTIMS.svg?type=large)](https://app.fossa.com/projects/git%2Bgithub.com%2Fyusato8884%2FTozaiSimProTIMS?ref=badge_large)