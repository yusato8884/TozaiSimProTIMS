// ─────────────────────────────────────────────────────────────────────────
// USB MIDI クライアント (シミュレーター用、TimsLink と同じ使い方)
//
//   const link = new TimsMidiLink({ role: "sim", name: "PC",
//     onMessage: (msg) => ..., onStatus: (status) => ... });
//   link.connect();
//
// タブレットの pipo TIMS を「USBの用途: MIDI」でPCにつなぐと、PCにMIDIポートが現れる。
// Chrome の Web MIDI API (SysEx) でそのポートを開き、TIMS プロトコル v1 の JSON をやりとりする。
// IPアドレス・adb・ドライバは不要。初回だけ Chrome の「MIDIデバイスの制御」許可が必要。
//
// ポートの見つけ方: 全入力ポートを聞いて、pipo TIMS が 0.2秒ごとに送る keepalive が
// 届いたポートをタブレットとみなし、同じ名前の出力ポートを使う (手動指定も可)。
// フレーム形式は midiCodec.js を参照。
// ─────────────────────────────────────────────────────────────────────────

import { MSG, ERR, PROTOCOL_VERSION, makeMessage, parseMessage } from "./protocol";
import {
  FT, FrameParser, Reassembler, encodeData, encodeKeepalive,
  canDeflate, deflateRaw, inflateRaw,
} from "./midiCodec";

const HELLO_RETRY_MS = 1500;
const KEEPALIVE_MS = 1000;
const SILENCE_MS = 3000;       // タブレットから何も届かなければ切断とみなす
const BACKLOG_MAX = 6 * 1024;  // 送信済み・未到着がこれ以上なら telemetry/systems を間引く
const DEFLATE_MIN = 160;       // これより長いJSONは圧縮して送る
const RX_MOD = 1 << 28;

const enc = new TextEncoder();
const dec = new TextDecoder();

// "2- TAB-A05-BA1" / "MIDIIN2 (TAB-A05-BA1)" などの違いを吸収して比べる
export function normalizePortName(name = "") {
  let s = String(name).trim();
  const m = s.match(/^MIDI(?:IN|OUT)\d*\s*\((.*)\)$/i);
  if (m) s = m[1];
  return s.replace(/^\d+\s*-\s*/, "").replace(/\s+/g, " ").trim().toLowerCase();
}

export class TimsMidiLink {
  constructor({ role, name = "", inputName = "", outputName = "", onMessage = () => {}, onStatus = () => {} }) {
    this.role = role;
    this.name = name;
    this.inputName = inputName;   // "" = 自動
    this.outputName = outputName; // "" = 自動
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.access = null;
    this.input = null;
    this.output = null;
    this.status = {
      state: "idle", transport: "midi", phase: null, peers: { sim: false, tims: 0 }, clientId: null, error: null,
      device: null, ports: { inputs: [], outputs: [] },
    };
    this._closedByUser = true;
    this._timers = [];
    this._seq = 0;
    this._msgId = 0;
    this._pending = new Map();
    this._parsers = new Map(); // MIDIInput.id → FrameParser
    this._reasm = new Reassembler();
    this._lastRx = 0;
    this._lastHello = 0;
    this._remoteRx = null;
    this._backlog = 0;
    this._chain = Promise.resolve();
    this._rxChain = Promise.resolve();
    this._diag = { tx: 0, rx: 0, frames: 0, hellos: 0, welcomes: 0, err: null };
  }

  _setStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.onStatus(this.status);
  }

  get isOpen() {
    return !!this.output && !!this.status.clientId;
  }

  async connect() {
    if (!this._closedByUser) return;
    this._closedByUser = false;
    if (typeof navigator === "undefined" || !navigator.requestMIDIAccess) {
      this._setStatus({ state: "closed", phase: null, error: "NO_WEBMIDI" });
      return;
    }
    this._setStatus({ state: "connecting", phase: "permission", error: null });
    let access;
    try {
      access = await navigator.requestMIDIAccess({ sysex: true });
    } catch (e) {
      if (this._closedByUser) return;
      this._setStatus({ state: "closed", phase: null, error: "MIDI_DENIED", detail: String(e?.message || e) });
      return;
    }
    if (this._closedByUser) return;
    this.access = access;
    access.onstatechange = () => this._refreshPorts();
    this._refreshPorts();
    this._timers.push(setInterval(() => this._tick(), 250));
  }

  close() {
    this._closedByUser = true;
    this._timers.forEach(clearInterval);
    this._timers = [];
    this._failPending(ERR.SIM_OFFLINE);
    if (this.access) {
      this.access.onstatechange = null;
      for (const inp of this.access.inputs.values()) {
        if (this._parsers.has(inp.id)) { inp.onmidimessage = null; try { inp.close(); } catch { /* ignore */ } }
      }
      try { this.output?.close(); } catch { /* ignore */ }
    }
    this._parsers.clear();
    this.access = null;
    this.input = null;
    this.output = null;
    this._setStatus({ state: "idle", phase: null, clientId: null, peers: { sim: false, tims: 0 }, device: null });
  }

  /** 手動でポートを指定 ("" = 自動) */
  setPorts(inputName, outputName) {
    this.inputName = inputName || "";
    this.outputName = outputName || "";
    this._dropDevice();
    this._refreshPorts();
  }

  // ── ポート ───────────────────────────────────────────────────────────
  _refreshPorts() {
    const a = this.access;
    if (!a || this._closedByUser) return;
    const inputs = [...a.inputs.values()];
    const outputs = [...a.outputs.values()];
    this._setStatus({
      ports: {
        inputs: inputs.map((p) => p.name),
        outputs: outputs.map((p) => p.name),
      },
    });

    // 使っていた入力ポートが消えた (USBが抜けた)
    if (this.input && !inputs.some((p) => p.id === this.input.id && p.state === "connected")) this._dropDevice();

    // 聞く入力ポート: 手動指定ならそれだけ、自動なら全部 (keepalive が来たものを採用)
    const listen = this.inputName ? inputs.filter((p) => p.name === this.inputName) : inputs;
    for (const inp of inputs) {
      const want = !this.input ? listen.includes(inp) : inp.id === this.input.id;
      if (want && !this._parsers.has(inp.id) && inp.state === "connected") {
        const parser = new FrameParser((f) => this._onFrame(inp, f));
        this._parsers.set(inp.id, parser);
        inp.onmidimessage = (ev) => parser.push(ev.data);
      } else if (!want && this._parsers.has(inp.id)) {
        inp.onmidimessage = null;
        this._parsers.delete(inp.id);
        try { inp.close(); } catch { /* ignore */ }
      }
    }
    if (!this.input) {
      this._setStatus({
        state: "connecting", phase: "searching", device: null,
        error: inputs.length === 0 ? "NO_PORT" : null,
      });
    }
  }

  _pickOutput(inp) {
    const outs = [...this.access.outputs.values()].filter((p) => p.state === "connected");
    if (this.outputName) return outs.find((p) => p.name === this.outputName) || null;
    const exact = outs.find((p) => p.name === inp.name);
    if (exact) return exact;
    const n = normalizePortName(inp.name);
    return outs.find((p) => normalizePortName(p.name) === n)
      || outs.find((p) => p.manufacturer && p.manufacturer === inp.manufacturer && normalizePortName(p.name).includes(n))
      || null;
  }

  _adopt(inp) {
    const out = this._pickOutput(inp);
    if (!out) {
      // 対応する出力ポートが見つからない → 手動で選んでもらう
      if (this.status.error !== "PORT_PICK" || this.status.device !== inp.name) {
        this._setStatus({ state: "closed", phase: "searching", device: inp.name, error: "PORT_PICK" });
      }
      return false;
    }
    this.input = inp;
    this.output = out;
    // 出力ポートを明示的に開く (失敗したら理由を表示)
    try {
      out.open?.().catch((e) => { this._diag.err = `出力ポートを開けません: ${e?.message || e}`; });
    } catch (e) { this._diag.err = `出力ポートを開けません: ${e?.message || e}`; }
    this._reasm.reset();
    this._backlog = 0;
    this._remoteRx = null;
    this._setStatus({ state: "connecting", phase: "handshake", device: inp.name, error: null, portIn: inp.name, portOut: out.name });
    this._refreshPorts(); // ほかの入力ポートは閉じる
    this._sendHello();
    return true;
  }

  _dropDevice() {
    const had = !!this.input;
    this.input = null;
    try { this.output?.close(); } catch { /* ignore */ }
    this.output = null;
    this._reasm.reset();
    this._backlog = 0;
    this._remoteRx = null;
    if (had || this.status.clientId) {
      this._failPending(ERR.SIM_OFFLINE);
      this._setStatus({ clientId: null, peers: { sim: false, tims: 0 }, device: null });
    }
  }

  // ── 周期処理 ─────────────────────────────────────────────────────────
  _tick() {
    if (this._diagDirty && performance.now() - (this._diagAt || 0) > 1000) {
      this._diagAt = performance.now();
      this._diagDirty = false;
      this._setStatus({ diag: { ...this._diag } });
    }
    if (!this.input || !this.output) return;
    const now = performance.now();
    if (now - this._lastRx > SILENCE_MS) {
      // タブレット側のアプリが閉じた・USBの用途が変わった等
      this._dropDevice();
      this._refreshPorts();
      return;
    }
    if (!this.status.clientId && now - this._lastHello > HELLO_RETRY_MS) this._sendHello();
    if (now - (this._lastKeepalive || 0) > KEEPALIVE_MS) {
      this._lastKeepalive = now;
      this._writeFrames([encodeKeepalive(this.status.clientId ? 1 : 0, 0)]);
    }
  }

  _sendHello() {
    this._lastHello = performance.now();
    this._diag.hellos++;
    this._enqueue(makeMessage(MSG.HELLO, { role: this.role, name: this.name, protocol: PROTOCOL_VERSION, transport: "midi" }), true);
  }

  // ── 受信 ─────────────────────────────────────────────────────────────
  _onFrame(inp, f) {
    if (this._closedByUser) return;
    if (!this.input) {
      // 自動検出: TIMS のフレームが届いた入力ポートをタブレットとみなす
      if (!this._adopt(inp)) return;
    }
    if (inp.id !== this.input.id) return;
    this._lastRx = performance.now();
    this._diag.rx += f.length;
    this._diag.frames++;
    this._diagDirty = true;
    const r = this._reasm.push(f);
    if (!r) return;
    if (r.kind === "keepalive") {
      this._onKeepalive(r);
      return;
    }
    // 圧縮データの展開は非同期なので、順番が入れ替わらないようにつなぐ
    this._rxChain = this._rxChain.then(async () => {
      const bytes = r.type === FT.DATA_DEFLATE ? await inflateRaw(r.bytes) : r.bytes;
      this._onText(dec.decode(bytes));
    }).catch(() => {});
  }

  _onKeepalive({ state, rx }) {
    if (this._remoteRx !== null) {
      let delta = (rx - this._remoteRx + RX_MOD) % RX_MOD;
      if (delta > RX_MOD / 2) delta = rx; // タブレット側が再起動した
      this._backlog = Math.max(0, this._backlog - delta);
    }
    this._remoteRx = rx;
    // 推定がずれて詰まったままになるのを防ぐ (2秒以上「詰まり」が続いたら数え直す)
    const now = performance.now();
    if (this._backlog > BACKLOG_MAX) {
      if (!this._congestedSince) this._congestedSince = now;
      else if (now - this._congestedSince > 2000) { this._backlog = 0; this._congestedSince = 0; }
    } else this._congestedSince = 0;
    if (state === 0 && this.status.clientId) {
      // タブレット側がセッションを失った (アプリ再起動など) → hello からやり直す
      this._failPending(ERR.SIM_OFFLINE);
      this._setStatus({ state: "connecting", phase: "handshake", clientId: null, peers: { sim: false, tims: 0 } });
      this._sendHello();
    }
  }

  _onText(text) {
    const msg = parseMessage(text);
    if (!msg) return;
    if (msg.type === MSG.WELCOME) {
      this._diag.welcomes++;
      this._setStatus({ state: "open", phase: "session", clientId: msg.payload.clientId, peers: msg.payload.peers || this.status.peers, error: null, bridge: msg.payload.bridge });
    } else if (msg.type === MSG.PEERS) {
      this._setStatus({ peers: msg.payload });
    } else if (msg.type === MSG.ACK && msg.id && this._pending.has(msg.id)) {
      const p = this._pending.get(msg.id);
      this._pending.delete(msg.id);
      clearTimeout(p.timer);
      p.resolve(msg.payload);
    }
    this.onMessage(msg);
  }

  // ── 送信 ─────────────────────────────────────────────────────────────
  _writeFrames(frames) {
    const out = this.output;
    if (!out) return;
    let n = 0;
    try {
      for (const f of frames) { out.send(f); n += f.length; }
    } catch (e) {
      this._diag.err = `送信エラー: ${e?.name || ""} ${e?.message || e}`;
      this._diagDirty = true;
      this._dropDevice();
      this._refreshPorts();
      return;
    }
    this._backlog += n;
    this._diag.tx += n;
    this._diagDirty = true;
  }

  _enqueue(obj, force = false) {
    if (!this.output) return false;
    if (!force && !this.status.clientId) return false;
    const droppable = obj.type === MSG.TELEMETRY || obj.type === MSG.SYSTEMS;
    if (droppable && this._backlog > BACKLOG_MAX) return false;
    const bytes = enc.encode(JSON.stringify(obj));
    // 圧縮は非同期なので、送る順番を保つためにつなぐ
    this._chain = this._chain.then(async () => {
      let type = FT.DATA;
      let data = bytes;
      if (canDeflate && bytes.length >= DEFLATE_MIN) {
        const z = await deflateRaw(bytes);
        if (z.length < bytes.length) { data = z; type = FT.DATA_DEFLATE; }
      }
      const id = this._msgId;
      this._msgId = (this._msgId + 1) & 0x7f;
      this._writeFrames(encodeData(data, id, type));
    }).catch(() => {});
    return true;
  }

  send(type, payload, extra) {
    return this._enqueue(makeMessage(type, payload, extra));
  }

  _failPending(code) {
    for (const [, p] of this._pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error: code });
    }
    this._pending.clear();
  }

  request(name, args = {}, timeoutMs = 5000) {
    return new Promise((resolve) => {
      const id = `${this.role[0]}${Date.now().toString(36)}${(++this._seq).toString(36)}`;
      if (!this.send(MSG.CMD, { name, args }, { id })) {
        resolve({ ok: false, error: ERR.SIM_OFFLINE });
        return;
      }
      const timer = setTimeout(() => {
        this._pending.delete(id);
        resolve({ ok: false, error: ERR.TIMEOUT });
      }, timeoutMs);
      this._pending.set(id, { resolve, timer });
    });
  }
}
