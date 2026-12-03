// TIMS端末側のフック: ブリッジ接続 (またはデモ) と受信状態の管理
import { useCallback, useEffect, useRef, useState } from "react";
import { TimsLink } from "./timsLink";
import { MSG, ROLES, DEFAULT_BRIDGE_PORT } from "./protocol";
import { TimsSimEndpoint, memoryStorageAdapter } from "./simEndpoint";
import { createDemoTrain, stepDemoTrain } from "./demoTrain";

const URL_KEY = "tozai_tims_url";
const UI_FLUSH_MS = 150; // 画面更新は最大 ~7Hz (非力なタブレット向け)
const STALE_MS = 3000;
const MAX_LIVE_SAMPLES = 3600;
const MAX_LIVE_EVENTS = 500;

// ブリッジから配信されたページ (http://PCのIP:8765/tims) なら同じホストへ接続。
// USBテザリングはつなぎ直すとIPが変わることがあるので、基本は同一オリジンを使う。
export function defaultTimsUrl() {
  if (typeof window === "undefined") return `ws://localhost:${DEFAULT_BRIDGE_PORT}/ws`;
  if (window.location.protocol === "http:") return `ws://${window.location.host}/ws`;
  return localStorage.getItem(URL_KEY) || `ws://localhost:${DEFAULT_BRIDGE_PORT}/ws`;
}

export function useTimsClient() {
  const params = new URLSearchParams(typeof window !== "undefined" ? window.location.search : "");
  const [demo] = useState(() => params.get("demo") === "1");
  const [url, setUrlState] = useState(() => params.get("ws") || defaultTimsUrl());
  const [status, setStatus] = useState({ state: "idle", peers: { sim: false, tims: 0 } });
  const [telemetry, setTelemetry] = useState(null);
  const [systems, setSystems] = useState(null);
  const [stale, setStale] = useState(true);
  const [clearedLog, setClearedLog] = useState([]);   // このセッションで復帰した故障
  const [progress, setProgress] = useState([]);       // 検修試験の進捗ログ
  const [results, setResults] = useState([]);         // 検修試験の結果 (新しい順)
  const [liveSamples, setLiveSamples] = useState([]);
  const [liveEvents, setLiveEvents] = useState([]);

  const linkRef = useRef(null);
  const demoRef = useRef(null);
  const latest = useRef({ telemetry: null, systems: null, dirty: false, lastRx: 0 });
  const buf = useRef({ samples: [], events: [] });

  const handleMessage = useCallback((msg) => {
    const p = msg.payload || {};
    switch (msg.type) {
      case MSG.TELEMETRY:
        latest.current.telemetry = p;
        latest.current.dirty = true;
        latest.current.lastRx = Date.now();
        break;
      case MSG.SYSTEMS:
        latest.current.systems = p;
        latest.current.dirty = true;
        latest.current.lastRx = Date.now();
        break;
      case MSG.STATE_FULL:
        latest.current.telemetry = p.telemetry;
        latest.current.systems = p.systems;
        latest.current.dirty = true;
        latest.current.lastRx = Date.now();
        break;
      // 故障ポップアップは systems.faults の「未確認」から表示する
      // (複数台のTIMS端末で確認状態を共有するため)
      case MSG.FAULT_CLEARED:
        if (p.fault) {
          setClearedLog((l) => [{ ...p.fault, resolution: p.resolution, clearedAt: msg.ts }, ...l].slice(0, 50));
        }
        break;
      case MSG.INSPECTION_PROGRESS:
        setProgress((l) => [...l, { ...p, ts: msg.ts }].slice(-40));
        break;
      case MSG.INSPECTION_RESULT:
        setResults((r) => [p, ...r].slice(0, 20));
        break;
      case MSG.RECORD_SAMPLE:
        buf.current.samples.push(p);
        break;
      case MSG.RECORD_EVENT:
        buf.current.events.push(p);
        break;
      default:
        break;
    }
  }, []);

  // 受信データを間引いて画面へ反映
  useEffect(() => {
    const id = setInterval(() => {
      const l = latest.current;
      if (l.dirty) {
        l.dirty = false;
        if (l.telemetry) setTelemetry(l.telemetry);
        if (l.systems) setSystems(l.systems);
      }
      setStale(Date.now() - l.lastRx > STALE_MS);
      const b = buf.current;
      if (b.samples.length) {
        const add = b.samples;
        b.samples = [];
        setLiveSamples((s) => [...s, ...add].slice(-MAX_LIVE_SAMPLES));
      }
      if (b.events.length) {
        const add = b.events;
        b.events = [];
        setLiveEvents((e) => [...e, ...add].slice(-MAX_LIVE_EVENTS));
      }
    }, UI_FLUSH_MS);
    return () => clearInterval(id);
  }, []);

  // ── デモモード: 画面内で仮想列車と車両モデルを動かす ────────────────
  useEffect(() => {
    if (!demo) return undefined;
    let train = createDemoTrain();
    const ep = new TimsSimEndpoint({
      getTrain: () => train,
      getContext: () => ({ speedMul: 1, atStation: train.demo?.phase === "dwell", scores: [], mode: "demo", phase: "running" }),
      controls: { setDoors: (open) => { train = { ...train, doorsOpen: open }; } },
      send: (type, payload, extra) => handleMessage({ type, payload, ts: Date.now(), ...extra }),
      storage: memoryStorageAdapter(),
    });
    demoRef.current = ep;
    setStatus({ state: "open", peers: { sim: true, tims: 1 }, demo: true });
    let last = performance.now();
    const id = setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.5, (now - last) / 1000);
      last = now;
      if (!ep.vs.inspection.active) train = stepDemoTrain(train, dt, ep.effects);
      ep.tick(dt);
    }, 100);
    return () => { clearInterval(id); demoRef.current = null; };
  }, [demo, handleMessage]);

  // ── 実機: ブリッジへ WebSocket 接続 ─────────────────────────────────
  useEffect(() => {
    if (demo) return undefined;
    const link = new TimsLink({
      url,
      role: ROLES.TIMS,
      name: navigator.userAgent.includes("Android") ? "Android TIMS" : "TIMS",
      onMessage: (msg) => {
        if (msg.type === MSG.WELCOME) link.send(MSG.STATE_REQUEST, {});
        if (msg.type === MSG.PEERS && msg.payload.sim && !linkRef.current?._simSeen) {
          link.send(MSG.STATE_REQUEST, {});
        }
        if (msg.type === MSG.PEERS) link._simSeen = !!msg.payload.sim;
        handleMessage(msg);
      },
      onStatus: (st) => setStatus(st),
    });
    linkRef.current = link;
    link.connect();
    return () => {
      link.onStatus = () => {};
      link.close();
      if (linkRef.current === link) linkRef.current = null;
    };
  }, [demo, url, handleMessage]);

  const request = useCallback(async (name, args = {}) => {
    if (demoRef.current) {
      const res = demoRef.current.handleCommand(name, args, "TIMS");
      handleMessage({ type: MSG.SYSTEMS, payload: demoRef.current.systems(), ts: Date.now() });
      return res;
    }
    if (!linkRef.current) return { ok: false, error: "SIM_OFFLINE" };
    return linkRef.current.request(name, args);
  }, [handleMessage]);

  const setUrl = useCallback((u) => {
    try { localStorage.setItem(URL_KEY, u); } catch { /* ignore */ }
    setUrlState(u);
  }, []);

  return {
    demo, url, setUrl, status, telemetry, systems, stale,
    clearedLog, progress, setProgress, results,
    liveSamples, liveEvents, request,
  };
}
