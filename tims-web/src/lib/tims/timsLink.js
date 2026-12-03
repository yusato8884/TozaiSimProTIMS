// ─────────────────────────────────────────────────────────────────────────
// WebSocket クライアント (シミュレーター・TIMS 共通)
//
//   const link = new TimsLink({ url, role: "sim", name: "PC",
//     onMessage: (msg) => ..., onStatus: (status) => ... });
//   link.connect();
//   link.send("telemetry", {...});
//   const res = await link.request("hvac.set", { cars: "all", mode: "cool" });
//
// 切断時は自動で再接続する (1秒 → 最大5秒間隔)。
// ─────────────────────────────────────────────────────────────────────────

import { MSG, ERR, PROTOCOL_VERSION, makeMessage, parseMessage } from "./protocol";

export class TimsLink {
  constructor({ url, role, name = "", onMessage = () => {}, onStatus = () => {} }) {
    this.url = url;
    this.role = role;
    this.name = name;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.ws = null;
    this.status = { state: "idle", url, peers: { sim: false, tims: 0 }, clientId: null, error: null };
    this._retry = 1000;
    this._timer = null;
    this._closedByUser = false;
    this._seq = 0;
    this._pending = new Map();
  }

  _setStatus(patch) {
    this.status = { ...this.status, ...patch };
    this.onStatus(this.status);
  }

  connect() {
    this._closedByUser = false;
    clearTimeout(this._timer);
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    this._setStatus({ state: "connecting", url: this.url, error: this.status.error === "INSECURE" ? "INSECURE" : null });
    let ws;
    try {
      ws = new WebSocket(this.url);
    } catch (e) {
      // https のページから ws:// の外部アドレスへはブラウザが接続を拒否する (混在コンテンツ)
      const insecure = e?.name === "SecurityError" || /insecure/i.test(String(e?.message));
      this._setStatus({ state: "closed", error: insecure ? "INSECURE" : String(e?.message || e) });
      this._retry = insecure ? 5000 : this._retry;
      this._scheduleReconnect();
      return;
    }
    this.ws = ws;
    ws.onopen = () => {
      this._retry = 1000;
      this._setStatus({ state: "open", error: null });
      this._rawSend(makeMessage(MSG.HELLO, { role: this.role, name: this.name, protocol: PROTOCOL_VERSION }));
    };
    ws.onmessage = (ev) => {
      const msg = parseMessage(ev.data);
      if (!msg) return;
      if (msg.type === MSG.WELCOME) {
        this._setStatus({ clientId: msg.payload.clientId, peers: msg.payload.peers || this.status.peers });
      } else if (msg.type === MSG.PEERS) {
        this._setStatus({ peers: msg.payload });
      } else if (msg.type === MSG.ACK && msg.id && this._pending.has(msg.id)) {
        const p = this._pending.get(msg.id);
        this._pending.delete(msg.id);
        clearTimeout(p.timer);
        p.resolve(msg.payload);
      }
      this.onMessage(msg);
    };
    ws.onerror = () => {
      this._setStatus({ error: "接続エラー" });
    };
    ws.onclose = () => {
      this.ws = null;
      this._failPending(ERR.SIM_OFFLINE);
      this._setStatus({ state: "closed", peers: { sim: false, tims: 0 } });
      if (!this._closedByUser) this._scheduleReconnect();
    };
  }

  _scheduleReconnect() {
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.connect(), this._retry);
    this._retry = Math.min(5000, this._retry * 1.6);
  }

  _failPending(code) {
    for (const [, p] of this._pending) {
      clearTimeout(p.timer);
      p.resolve({ ok: false, error: code });
    }
    this._pending.clear();
  }

  close() {
    this._closedByUser = true;
    clearTimeout(this._timer);
    if (this.ws) {
      try { this.ws.close(); } catch { /* ignore */ }
    }
    this.ws = null;
    this._setStatus({ state: "idle" });
  }

  setUrl(url) {
    if (url === this.url) return;
    this.url = url;
    if (!this._closedByUser) {
      if (this.ws) { try { this.ws.close(); } catch { /* ignore */ } }
      else this.connect();
    }
  }

  get isOpen() {
    return !!this.ws && this.ws.readyState === 1;
  }

  _rawSend(obj) {
    if (!this.isOpen) return false;
    // 送信バッファが詰まっていたら高頻度データは捨てる (USB切断時など)
    if (this.ws.bufferedAmount > 256 * 1024 && (obj.type === MSG.TELEMETRY || obj.type === MSG.SYSTEMS)) return false;
    this.ws.send(JSON.stringify(obj));
    return true;
  }

  send(type, payload, extra) {
    return this._rawSend(makeMessage(type, payload, extra));
  }

  // コマンド送信 → ack を Promise で返す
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
