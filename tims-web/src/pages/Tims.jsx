import { useCallback, useEffect, useRef, useState } from "react";
import { useTimsClient } from "../lib/tims/useTimsClient";
import { unlockAudio, playClick, playError, playBuzzer } from "../lib/tims/timsSound";
import { CMD, DEFAULT_BRIDGE_PORT } from "../lib/tims/protocol";
import { R, FONT, VW, VH, LampTestContext, Btn, Band, Box } from "../components/tims/timsUi";
import { TimsHeader, TabBar, FaultAlert, MENU } from "../components/tims/TimsChrome";
import { DriveScreen, EquipmentScreen } from "../components/tims/ScreensMonitor";
import FaultScreen from "../components/tims/FaultScreen";
import { LoadScreen, HvacScreen, LightScreen } from "../components/tims/ScreensCabin";
import DestScreen from "../components/tims/DestScreen";
import InspectionScreen from "../components/tims/InspectionScreen";
import RecordScreen from "../components/tims/RecordScreen";

// ─────────────────────────────────────────────────────────────────────────
// TIMS 端末画面 (レトロTIS風)
//   Android の「pipo TIMS」アプリ内では http://127.0.0.1:8765/ で表示される
//   ブラウザでのデモ: /tims?demo=1
// ─────────────────────────────────────────────────────────────────────────

const STYLE = `
.tims-blink{animation:timsBlink 1s steps(1,end) infinite}
@keyframes timsBlink{50%{opacity:.15}}
.tims-root *{font-family:${FONT}}
.tims-root ::-webkit-scrollbar{width:8px;height:8px}
.tims-root ::-webkit-scrollbar-thumb{background:#555}
.tims-root ::-webkit-scrollbar-track{background:#111}
`;

// 1024×640 の仮想画面を端末サイズに合わせて拡大縮小
function useFitScale() {
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / VW, window.innerHeight / VH));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return scale;
}

// 効果音: ボタン操作音 (音入のとき) と、未確認故障があるあいだの故障ブザー
function useSounds(buzzer, enabled) {
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  useEffect(() => {
    const onDown = (e) => {
      unlockAudio();
      const btn = e.target.closest ? e.target.closest("button") : null;
      if (enabledRef.current && btn && !btn.disabled) playClick();
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, []);
  useEffect(() => {
    if (!buzzer || !enabled) return undefined;
    playBuzzer();
    const id = setInterval(playBuzzer, 1200);
    return () => clearInterval(id);
  }, [buzzer, enabled]);
}

// 画面の明るさ。pipo TIMS アプリ内ではバックライトを直接変更し、
// ブラウザでは画面全体を暗くして代用する。null = 端末の設定に従う
const BRIGHTNESS_KEY = "tozai_tims_brightness";
function useBrightness() {
  const native = typeof window !== "undefined" ? window.TimsNative : null;
  const [level, setLevelState] = useState(() => {
    try {
      if (native) {
        const v = Number(native.getBrightness());
        return v >= 0 ? v : null;
      }
      const s = localStorage.getItem(BRIGHTNESS_KEY);
      return s ? Number(s) : null;
    } catch {
      return null;
    }
  });
  const setLevel = useCallback((v) => {
    const val = v == null ? null : Math.round(Math.min(1, Math.max(0.1, v)) * 10) / 10;
    setLevelState(val);
    try {
      if (native) native.setBrightness(val == null ? -1 : val);
      else if (val == null) localStorage.removeItem(BRIGHTNESS_KEY);
      else localStorage.setItem(BRIGHTNESS_KEY, String(val));
    } catch { /* ignore */ }
  }, [native]);
  return { level, setLevel, native: !!native, cssFilter: !native && level != null ? `brightness(${level})` : undefined };
}

function BrightnessDialog({ brightness, onClose }) {
  const { level, setLevel, native } = brightness;
  const cur = level ?? 1;
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center" style={{ background: "#00000080" }} onClick={onClose}>
      <div className="w-[560px]" style={{ background: R.bg, border: `2px solid ${R.line}` }} onClick={(e) => e.stopPropagation()}>
        <Band right={<Btn className="h-[22px] px-2 text-[14px]" onClick={onClose}>閉じる</Btn>}>輝 度 調 整</Band>
        <div className="p-4 flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Btn className="h-[56px] w-[70px] text-[28px]" onClick={() => setLevel(cur - 0.1)}>－</Btn>
            <div className="flex-1 flex gap-[4px] h-[40px]">
              {Array.from({ length: 10 }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  className="flex-1"
                  onClick={() => setLevel((i + 1) / 10)}
                  style={{ background: level != null && i < Math.round(cur * 10) ? R.magenta : "#1c1c1c", border: `1px solid ${R.grid}` }}
                />
              ))}
            </div>
            <Btn className="h-[56px] w-[70px] text-[28px]" onClick={() => setLevel(cur + 0.1)}>＋</Btn>
          </div>
          <div className="flex items-center gap-3">
            <span className="text-[26px] w-[120px]" style={{ color: R.white }}>{level == null ? "自動" : `${Math.round(level * 100)}%`}</span>
            <div className="flex-1 grid grid-cols-4 gap-[6px]">
              <Btn className="h-[44px] text-[18px]" active={level === 0.3} onClick={() => setLevel(0.3)}>暗</Btn>
              <Btn className="h-[44px] text-[18px]" active={level === 0.6} onClick={() => setLevel(0.6)}>中</Btn>
              <Btn className="h-[44px] text-[18px]" active={level === 1} onClick={() => setLevel(1)}>明</Btn>
              <Btn className="h-[44px] text-[18px]" active={level == null} onClick={() => setLevel(null)}>自動</Btn>
            </div>
          </div>
          <div className="text-[14px]" style={{ color: R.dim }}>
            {native ? "タブレットの画面の明るさを変更します (アプリ使用中のみ)。「自動」で端末の設定に戻ります。" : "ブラウザでは画面を暗く表示して代用します。"}
          </div>
        </div>
      </div>
    </div>
  );
}

// アプリ内サーバーの情報 (タブレットのIPアドレス)
function useServerInfo() {
  const [info, setInfo] = useState(null);
  useEffect(() => {
    if (window.location.protocol !== "http:") return undefined;
    let alive = true;
    const load = () => fetch("/__bridge").then((r) => r.json()).then((j) => { if (alive) setInfo(j); }).catch(() => {});
    load();
    const id = setInterval(load, 2000);
    return () => { alive = false; clearInterval(id); };
  }, []);
  return info;
}

function simUrls(info) {
  const port = info?.port || DEFAULT_BRIDGE_PORT;
  return (info?.addresses || []).map((a) => ({ name: a.name, url: `ws://${a.address}:${port}/ws` }));
}

// USB MIDI の状態 (アプリ内サーバーの /__bridge から)
const MIDI_TEXT = {
  connected: "USB MIDI 接続中",
  ready: "USB MIDI 待機中 (PCのシミュレーターを待っています)",
  opening: "USB MIDI 準備中",
  waiting: "USB MIDI 未接続 (USBの用途を「MIDI」にしてください)",
  nofeature: "この端末は USB MIDI に対応していません",
  unsupported: "USB MIDI は Android 6.0 以上が必要です",
  error: "USB MIDI を開始できませんでした",
};

function midiLine(info) {
  const m = info?.midi;
  if (!m) return null;
  const text = MIDI_TEXT[m.state] || m.state;
  const ok = m.state === "connected" || m.state === "ready";
  return { text, ok, device: m.device, error: m.error };
}

// 診断表示 (PCから何が届いているか)
function MidiDiag({ m }) {
  if (!m || m.rawRx === undefined) return null;
  const ago = m.lastRawAgo < 0 ? "なし" : m.lastRawAgo < 1000 ? "今" : `${Math.round(m.lastRawAgo / 1000)}秒前`;
  return (
    <div className="text-[13px] mt-2 leading-snug font-mono" style={{ color: R.dim }}>
      <div>PCから受信: {m.rawRx} B (最終 {ago})　TIMSフレーム {m.frames}　hello {m.hellos}　PCへ送信 {m.tx} B</div>
      <div className="truncate">最後のバイト: {m.lastBytes || "-"}</div>
      <div className="truncate">MIDIデバイス: {m.devices || "-"}</div>
    </div>
  );
}

function Waiting({ client, info, onSettings }) {
  const st = client.status;
  const msg = st.state !== "open" ? "通信準備中" : !st.peers?.sim ? "シミュレーター接続待ち" : "データ受信中";
  const midi = midiLine(info);
  return (
    <div className="flex-1 flex flex-col">
      <Band>通 信 待 ち</Band>
      <div className="flex-1 flex flex-col items-center justify-center gap-5 px-10">
        <div className="text-[40px] tims-blink" style={{ color: R.yellow }}>{msg}</div>
        <Box label="シミュレーターとの接続 (USB MIDI)" className="w-full pt-5 pb-3 px-4">
          <div className="text-[30px]" style={{ color: midi?.ok ? R.green : R.white }}>{midi ? midi.text : "確認中…"}</div>
          {midi?.device && <div className="text-[16px] mt-1" style={{ color: R.dim }}>デバイス: {midi.device}</div>}
          {midi?.error && <div className="text-[16px] mt-1" style={{ color: R.yellow }}>{midi.error}</div>}
          <MidiDiag m={info?.midi} />
        </Box>
        <div className="text-[18px] leading-relaxed w-full" style={{ color: R.white }}>
          1. タブレットをUSBでPCにつなぎ、通知の「USBの用途」(設定 → 接続済みのデバイス → USB) で「MIDI」を選ぶ<br />
          2. PCの Chrome でシミュレーターを開き、「TIMS」→ 連携を有効にする (接続方法: USB MIDI)<br />
          3. 「MIDIデバイスの制御」の許可を聞かれたら「許可」(初回のみ)
        </div>
        <div className="text-[14px] w-full" style={{ color: R.dim }}>
          毎回の設定を省くには: 開発者向けオプション → 「デフォルトのUSB設定」を「MIDI」にする
        </div>
        <div className="flex gap-3">
          <Btn className="h-[48px] px-6 text-[20px]" onClick={onSettings}>設定</Btn>
          {!info && <Btn className="h-[48px] px-6 text-[20px]" onClick={() => { window.location.search = "?demo=1"; }}>デモ表示</Btn>}
        </div>
      </div>
    </div>
  );
}

function SettingsDialog({ client, info, onClose }) {
  const urls = simUrls(info);
  const midi = midiLine(info);
  return (
    <div className="absolute inset-0 z-50 flex items-center justify-center" style={{ background: "#000000c0" }}>
      <div className="w-[640px]" style={{ background: R.bg, border: `2px solid ${R.line}` }}>
        <Band right={<Btn className="h-[22px] px-2 text-[14px]" onClick={onClose}>閉じる</Btn>}>設 定</Band>
        <div className="p-4 flex flex-col gap-3 text-[18px]" style={{ color: R.white }}>
          <div>
            <div className="text-[15px]" style={{ color: R.cyan }}>USB MIDI</div>
            <div className="text-[22px]">{midi ? midi.text : "確認中…"}</div>
            {midi?.device && <div className="text-[15px]" style={{ color: R.dim }}>デバイス: {midi.device}　受信 {info.midi.rx ?? 0} B / 送信 {info.midi.tx ?? 0} B</div>}
          </div>
          <div>
            <div className="text-[15px]" style={{ color: R.cyan }}>WebSocket で接続する場合 (adb / USBテザリング)</div>
            <div className="text-[18px]">ws://localhost:{info?.port || DEFAULT_BRIDGE_PORT}/ws <span className="text-[14px]" style={{ color: R.dim }}>adb (tims-adb.bat)</span></div>
            {urls.map((u) => <div key={u.url} className="text-[15px]" style={{ color: R.dim }}>{u.url}　{u.name} (USBテザリング)</div>)}
          </div>
          <div className="text-[15px]" style={{ color: R.dim }}>
            状態: {client.status.state === "open" ? "サーバー接続中" : "未接続"}
            {client.status.state === "open" && `　シミュレーター ${client.status.peers?.sim ? "接続" : "未接続"}　TIMS端末 ${client.status.peers?.tims ?? 0}台`}
          </div>
          {info?.log && <div className="text-[15px]" style={{ color: R.dim }}>運転記録: {info.logDir}/{info.log}</div>}
          <div className="grid grid-cols-2 gap-3 mt-2">
            <Btn className="h-[46px] text-[18px]" onClick={() => window.location.reload()}>画面再読込</Btn>
            <Btn className="h-[46px] text-[18px]" onClick={() => { window.location.search = client.demo ? "" : "?demo=1"; }}>
              {client.demo ? "デモ終了" : "デモ表示"}
            </Btn>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Tims() {
  const client = useTimsClient();
  const info = useServerInfo();
  const scale = useFitScale();
  const brightness = useBrightness();
  const [showBrightness, setShowBrightness] = useState(false);
  const [screen, setScreen] = useState("drive");
  const [selectedFaultId, setSelectedFaultId] = useState(null);
  const [muted, setMuted] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toasts, setToasts] = useState([]);

  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const toast = useCallback((text, ok = true) => {
    if (!ok && !mutedRef.current) playError();
    const id = `${Date.now()}${Math.random()}`;
    setToasts((ts) => [...ts.slice(-2), { id, text, ok }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 2600);
  }, []);

  const t = client.telemetry;
  const s = client.systems;
  const faults = s?.faults || [];
  const unacked = faults.filter((f) => !f.acknowledged);
  const popup = screen === "fault" ? null : unacked[0];
  const ready = !!(t && s);
  const title = MENU.find((m) => m.id === screen)?.title;

  useSounds(unacked.length > 0, !muted);
  useEffect(() => { document.title = "TIMS"; }, []);

  const props = { t, s, request: client.request, toast, selectedCar: null };

  return (
    <LampTestContext.Provider value={!!t?.lampTest}>
      <div className="tims-root fixed inset-0 overflow-hidden select-none" style={{ background: "#000", touchAction: "manipulation" }}>
        <style>{STYLE}</style>
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=DotGothic16&display=swap" />
        <div
          className="absolute flex flex-col"
          style={{
            width: VW,
            height: VH,
            left: (window.innerWidth - VW * scale) / 2,
            top: (window.innerHeight - VH * scale) / 2,
            transform: `scale(${scale})`,
            transformOrigin: "0 0",
            background: R.bg,
            color: R.white,
            filter: brightness.cssFilter,
          }}
        >
          <TimsHeader
            telemetry={t}
            systems={s}
            status={client.status}
            stale={client.stale}
            demo={client.demo}
            muted={muted}
            onToggleMute={() => setMuted((m) => !m)}
            onOpenSettings={() => setShowSettings(true)}
            onOpenBrightness={() => setShowBrightness(true)}
          />
          {ready ? (
            <>
              <Band right={client.stale && <span className="text-[14px] px-2 tims-blink" style={{ background: R.red, color: "#fff" }}>通信途絶</span>}>
                {title}
              </Band>
              <div className="flex-1 min-h-0 relative">
                {screen === "drive" && <DriveScreen {...props} />}
                {screen === "equip" && <EquipmentScreen {...props} />}
                {screen === "fault" && (
                  <FaultScreen {...props} selectedFaultId={selectedFaultId} setSelectedFaultId={setSelectedFaultId} clearedLog={client.clearedLog} />
                )}
                {screen === "load" && <LoadScreen {...props} />}
                {screen === "hvac" && <HvacScreen {...props} />}
                {screen === "light" && <LightScreen {...props} />}
                {screen === "dest" && <DestScreen {...props} />}
                {screen === "insp" && <InspectionScreen {...props} progress={client.progress} setProgress={client.setProgress} results={client.results} />}
                {screen === "record" && <RecordScreen {...props} liveSamples={client.liveSamples} liveEvents={client.liveEvents} />}
              </div>
            </>
          ) : (
            <Waiting client={client} info={info} onSettings={() => setShowSettings(true)} />
          )}
          <TabBar
            screen={screen}
            setScreen={setScreen}
            faultCount={faults.length}
            unacked={unacked.length > 0}
            inspection={!!s?.inspection?.active}
            disabled={!ready}
          />

          {popup && ready && (
            <FaultAlert
              fault={popup}
              count={unacked.length}
              onAck={() => client.request(CMD.FAULT_ACK, { faultId: popup.id })}
              onGuide={() => {
                client.request(CMD.FAULT_ACK, { faultId: popup.id });
                setSelectedFaultId(popup.id);
                setScreen("fault");
              }}
            />
          )}
          {showSettings && <SettingsDialog client={client} info={info} onClose={() => setShowSettings(false)} />}
          {showBrightness && <BrightnessDialog brightness={brightness} onClose={() => setShowBrightness(false)} />}

          <div className="absolute top-[34px] left-1/2 -translate-x-1/2 z-50 flex flex-col items-center pointer-events-none">
            {toasts.map((x) => (
              <div key={x.id} className="px-4 h-[26px] flex items-center text-[17px]" style={{ background: "#000", border: `2px solid ${x.ok ? R.magenta : R.yellow}`, color: x.ok ? R.white : R.yellow }}>
                {x.text}
              </div>
            ))}
          </div>
        </div>
      </div>
    </LampTestContext.Provider>
  );
}
