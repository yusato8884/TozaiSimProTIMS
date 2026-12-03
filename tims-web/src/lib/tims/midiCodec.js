// ─────────────────────────────────────────────────────────────────────────
// TIMS over USB MIDI のフレーム形式 (APK の MidiCodec.kt と同じ仕様)
//
// MIDI の SysEx (F0 … F7) に TIMS プロトコル v1 の JSON を詰めて送る。
// SysEx の中身は 0x00-0x7F しか使えないので、8bit のデータを 7bit に詰め直す。
//
//   F0 7D 54 <種類> …… F7
//      7D = 非商用・研究用のメーカーID / 54 = 'T' (TIMS)
//
//   種類 01 DATA          : msgId pHi pLo tHi tLo <7bitパック済みデータ>
//   種類 03 DATA(deflate) : 同上。中身は deflate-raw で圧縮した JSON
//        msgId = 0-127 の通し番号 / p = 分割の何番目か / t = 分割数 (各14bit)
//        1フレームの元データは最大 CHUNK バイト
//   種類 02 KEEPALIVE     : state r0 r1 r2 r3
//        state 0 = セッションなし (hello を送ってほしい) / 1 = 接続中
//        r = 受信したバイト数 (28bit、下位から7bitずつ)。送信側の詰まり具合の推定に使う
//
// 7bitパック: 7バイトごとに「各バイトの最上位ビットを集めた1バイト」+「下位7bit×7」
// ─────────────────────────────────────────────────────────────────────────

export const SYSEX_HEAD = [0xf0, 0x7d, 0x54];
export const FT = { DATA: 0x01, KEEPALIVE: 0x02, DATA_DEFLATE: 0x03 };
export const CHUNK = 256;
export const MAX_FRAME = 4096;
const DATA_HEADER = 9; // F0 7D 54 type id pHi pLo tHi tLo

export function pack7(src) {
  const out = new Uint8Array(Math.ceil(src.length / 7) * 8);
  let o = 0;
  for (let i = 0; i < src.length; i += 7) {
    const n = Math.min(7, src.length - i);
    let msb = 0;
    for (let j = 0; j < n; j++) if (src[i + j] & 0x80) msb |= 1 << j;
    out[o++] = msb;
    for (let j = 0; j < n; j++) out[o++] = src[i + j] & 0x7f;
  }
  return out.subarray(0, o);
}

export function unpack7(src, start = 0, end = src.length) {
  const len = end - start;
  const out = new Uint8Array(Math.floor(len / 8) * 7 + Math.max(0, (len % 8) - 1));
  let o = 0;
  for (let i = start; i < end; i += 8) {
    const msb = src[i];
    const n = Math.min(7, end - i - 1);
    for (let j = 0; j < n; j++) out[o++] = src[i + 1 + j] | ((msb >> j) & 1 ? 0x80 : 0);
  }
  return out;
}

/** バイト列を SysEx フレームの配列にする */
export function encodeData(bytes, msgId, type = FT.DATA) {
  const total = Math.max(1, Math.ceil(bytes.length / CHUNK));
  const frames = [];
  for (let p = 0; p < total; p++) {
    const packed = pack7(bytes.subarray(p * CHUNK, Math.min(bytes.length, (p + 1) * CHUNK)));
    const f = new Uint8Array(DATA_HEADER + packed.length + 1);
    f.set(SYSEX_HEAD, 0);
    f[3] = type;
    f[4] = msgId & 0x7f;
    f[5] = (p >> 7) & 0x7f;
    f[6] = p & 0x7f;
    f[7] = (total >> 7) & 0x7f;
    f[8] = total & 0x7f;
    f.set(packed, DATA_HEADER);
    f[f.length - 1] = 0xf7;
    frames.push(f);
  }
  return frames;
}

export function encodeKeepalive(state, rx = 0) {
  return Uint8Array.of(0xf0, 0x7d, 0x54, FT.KEEPALIVE, state & 0x7f,
    rx & 0x7f, (rx >>> 7) & 0x7f, (rx >>> 14) & 0x7f, (rx >>> 21) & 0x7f, 0xf7);
}

/**
 * MIDI のバイト列 (細切れでもよい) から TIMS の SysEx フレームを取り出す。
 * リアルタイムメッセージ (F8-FF) は無視、それ以外のステータスが来たら途中のフレームは捨てる。
 */
export class FrameParser {
  constructor(onFrame) {
    this.onFrame = onFrame;
    this.buf = new Uint8Array(MAX_FRAME);
    this.len = -1; // -1 = SysEx の外
  }

  push(bytes) {
    for (let i = 0; i < bytes.length; i++) {
      const b = bytes[i];
      if (b >= 0xf8) continue;
      if (b === 0xf0) { this.len = 0; this.buf[this.len++] = b; continue; }
      if (this.len < 0) continue;
      if (b === 0xf7) {
        this.buf[this.len++] = b;
        const f = this.buf.slice(0, this.len);
        this.len = -1;
        if (f.length >= 5 && f[1] === 0x7d && f[2] === 0x54) this.onFrame(f);
        continue;
      }
      if (b & 0x80) { this.len = -1; continue; }
      if (this.len >= MAX_FRAME - 1) { this.len = -1; continue; }
      this.buf[this.len++] = b;
    }
  }
}

/** 分割されたフレームを1つのメッセージに戻す */
export class Reassembler {
  constructor() { this.reset(); }

  reset() { this.id = -1; this.type = 0; this.next = 0; this.total = 0; this.parts = []; this.size = 0; }

  /** @returns {{kind:"keepalive",state,rx}|{kind:"data",type,bytes}|null} */
  push(f) {
    const type = f[3];
    if (type === FT.KEEPALIVE) {
      if (f.length < 10) return null;
      return { kind: "keepalive", state: f[4], rx: f[5] | (f[6] << 7) | (f[7] << 14) | (f[8] << 21) };
    }
    if (type !== FT.DATA && type !== FT.DATA_DEFLATE) return null;
    if (f.length < DATA_HEADER + 1) return null;
    const id = f[4];
    const part = (f[5] << 7) | f[6];
    const total = (f[7] << 7) | f[8];
    if (total < 1 || part >= total) { this.reset(); return null; }
    if (part === 0) {
      this.reset();
      this.id = id; this.type = type; this.total = total;
    } else if (id !== this.id || part !== this.next || type !== this.type || total !== this.total) {
      this.reset(); // 欠けたので捨てる
      return null;
    }
    const data = unpack7(f, DATA_HEADER, f.length - 1);
    this.parts.push(data);
    this.size += data.length;
    this.next = part + 1;
    if (this.next < total) return null;
    const out = new Uint8Array(this.size);
    let o = 0;
    for (const p of this.parts) { out.set(p, o); o += p.length; }
    const t = this.type;
    this.reset();
    return { kind: "data", type: t, bytes: out };
  }
}

// ── 圧縮 (Chrome 103+ の CompressionStream "deflate-raw") ─────────────────
export const canDeflate = typeof CompressionStream !== "undefined";

async function pipe(bytes, stream) {
  const res = new Response(new Blob([bytes]).stream().pipeThrough(stream));
  return new Uint8Array(await res.arrayBuffer());
}

export function deflateRaw(bytes) {
  return pipe(bytes, new CompressionStream("deflate-raw"));
}

export function inflateRaw(bytes) {
  return pipe(bytes, new DecompressionStream("deflate-raw"));
}
