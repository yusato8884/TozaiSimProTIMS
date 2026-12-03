import { createContext, useContext } from "react";

// ─────────────────────────────────────────────────────────────────────────
// レトロTIS風 UI部品
//   黒背景・白枠・青帯・マゼンタの表示灯・ドット文字
//   画面は 1024×640 の仮想解像度で組み、端末に合わせて拡大縮小する
// ─────────────────────────────────────────────────────────────────────────

export const VW = 1024;
export const VH = 640;

// 表示灯試験中は全表示灯を白で点灯
export const LampTestContext = createContext(false);

export const R = {
  bg: "#000000",
  white: "#f2f2f2",
  dim: "#8c8c8c",
  line: "#d8d8d8",
  grid: "#4a4a4a",
  band: "#2238ff",
  cyan: "#18d6ff",
  magenta: "#ff4fd8",
  yellow: "#ffff40",
  orange: "#ffa020",
  red: "#ff3030",
  green: "#40ff60",
  btn: "#c4c4c4",
};

export const FONT = "'DotGothic16', 'MS Gothic', 'Osaka-Mono', 'Noto Sans Mono CJK JP', monospace";

// ── 表示灯 (四角) ──────────────────────────────────────────────────────
// state: on(マゼンタ) / off / warn(黄) / fault(赤点滅) / open(白枠点滅) / cyan / green
export function Sq({ state = "off", size = 16, title }) {
  const lampTest = useContext(LampTestContext);
  let bg = "transparent";
  let border = R.grid;
  let blink = false;
  if (lampTest) { bg = R.white; border = R.white; }
  else if (state === "on") { bg = R.magenta; border = R.magenta; }
  else if (state === "warn") { bg = R.yellow; border = R.yellow; }
  else if (state === "fault") { bg = R.red; border = R.red; blink = true; }
  else if (state === "open") { bg = "transparent"; border = R.yellow; blink = true; }
  else if (state === "cyan") { bg = R.cyan; border = R.cyan; }
  else if (state === "green") { bg = R.green; border = R.green; }
  else if (state === "white") { bg = R.white; border = R.white; }
  else if (state === "dim") { bg = "#7a6a20"; border = "#7a6a20"; }
  return (
    <span
      title={title}
      className={`inline-block shrink-0 ${blink ? "tims-blink" : ""}`}
      style={{ width: size, height: size, background: bg, border: `2px solid ${border}` }}
    />
  );
}

// 機器状態 → 表示灯・文字
export function equipView(kind, status, mode) {
  if (status === "fault") return { sq: "fault", text: "故障", color: R.red };
  if (status === "cutout") return { sq: "warn", text: kind === "door" || kind === "brake" ? "締切" : "開放", color: R.yellow };
  switch (kind) {
    case "vvvf":
      if (mode === "power") return { sq: "on", text: "力行", color: R.magenta };
      if (mode === "regen") return { sq: "cyan", text: "回生", color: R.cyan };
      if (mode === "test") return { sq: "green", text: "試験", color: R.green };
      return { sq: "off", text: "切", color: R.dim };
    case "siv":
      return status === "normal" ? { sq: "on", text: "正常", color: R.magenta } : { sq: "off", text: "停止", color: R.dim };
    case "cp":
      return status === "run" ? { sq: "on", text: "運転", color: R.magenta } : { sq: "off", text: "停止", color: R.dim };
    case "door":
      if (status === "open") return { sq: "open", text: "開", color: R.yellow };
      return { sq: "on", text: "閉", color: R.magenta };
    default:
      return { sq: "off", text: String(status ?? "-"), color: R.dim };
  }
}

// ── 枠付きの表示欄 ─────────────────────────────────────────────────────
export function Box({ children, className = "", style, label }) {
  return (
    <div className={`relative ${className}`} style={{ border: `1px solid ${R.line}`, ...style }}>
      {label && (
        <span className="absolute -top-[9px] left-2 px-1 text-[13px] leading-none" style={{ background: R.bg, color: R.cyan }}>
          {label}
        </span>
      )}
      {children}
    </div>
  );
}

// 画面タイトルの青帯
export function Band({ children, color = R.band, right }) {
  return (
    <div className="relative flex items-center justify-center h-[26px] shrink-0" style={{ background: color }}>
      <span className="text-[18px] text-white" style={{ letterSpacing: "0.55em", paddingLeft: "0.55em" }}>{children}</span>
      {right && <div className="absolute right-2 top-0 h-full flex items-center gap-1">{right}</div>}
    </div>
  );
}

// 小見出しの細帯
export function SubBand({ children, color = "#103070" }) {
  return (
    <div className="h-[22px] flex items-center px-2 text-[15px]" style={{ background: color, color: R.white }}>
      {children}
    </div>
  );
}

// 号車番号の枠
export function CarNo({ n, active = false, size = "md" }) {
  return (
    <span
      className={`inline-flex items-center justify-center ${size === "sm" ? "h-[22px] text-[15px]" : "h-[28px] text-[18px]"} w-full`}
      style={{ border: `1px solid ${active ? R.cyan : R.line}`, color: active ? R.cyan : R.white, background: active ? "#0a2a40" : "transparent" }}
    >
      {n}
    </span>
  );
}

// ── ボタン (旧型タッチパネル風) ────────────────────────────────────────
export function Btn({ children, onClick, active = false, danger = false, warn = false, disabled = false, className = "", style }) {
  let bg = R.btn;
  let color = "#000";
  if (active) bg = R.cyan;
  if (warn) bg = R.yellow;
  if (danger) { bg = "#ff6a6a"; color = "#000"; }
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`select-none active:translate-y-[1px] disabled:opacity-35 ${className}`}
      style={{
        background: bg,
        color,
        borderTop: "2px solid #ffffff",
        borderLeft: "2px solid #ffffff",
        borderRight: "2px solid #505050",
        borderBottom: "2px solid #505050",
        fontFamily: FONT,
        ...style,
      }}
    >
      {children}
    </button>
  );
}

// ── LCD風の区切りバー ──────────────────────────────────────────────────
export function SegBar({ value, max, segs = 20, color = R.magenta, height = 12, colorFn }) {
  const lit = Math.round(Math.max(0, Math.min(1, value / max)) * segs);
  return (
    <div className="flex gap-[2px]" style={{ height }}>
      {Array.from({ length: segs }, (_, i) => (
        <span
          key={i}
          className="flex-1"
          style={{ background: i < lit ? (colorFn ? colorFn(i, segs) : color) : "#1c1c1c" }}
        />
      ))}
    </div>
  );
}

export function Kv({ k, v, unit, color = R.white, big = false }) {
  return (
    <div className="flex items-baseline justify-between gap-2 px-2">
      <span className="text-[14px]" style={{ color: R.cyan }}>{k}</span>
      <span className={big ? "text-[26px]" : "text-[18px]"} style={{ color }}>
        {v}
        {unit && <span className="text-[12px] ml-0.5" style={{ color: R.dim }}>{unit}</span>}
      </span>
    </div>
  );
}

// ── 書式 ───────────────────────────────────────────────────────────────
export function fmtClock(ms) {
  if (!ms) return "--:--:--";
  return new Date(ms).toLocaleTimeString("ja-JP", { hour12: false });
}

export function fmtElapsed(sec) {
  if (sec == null) return "--:--";
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function loadColor(rate) {
  if (rate >= 150) return R.red;
  if (rate >= 100) return R.yellow;
  return R.magenta;
}

export function tempColor(t) {
  if (t >= 27) return R.orange;
  if (t <= 16) return R.cyan;
  return R.white;
}

export function notchColor(m) {
  if (!m) return R.white;
  if (m === "EB") return R.red;
  if (m.startsWith("B")) return R.yellow;
  if (m.startsWith("P")) return R.magenta;
  return R.white;
}

// 号車ごとの表 (左に見出し列、右に10列)
export function CarTable({ cars, rows, selected, labelWidth = 104, rowHeight = 30 }) {
  return (
    <table className="w-full border-collapse" style={{ tableLayout: "fixed" }}>
      <colgroup>
        <col style={{ width: labelWidth }} />
        {cars.map((c) => <col key={c.car} />)}
      </colgroup>
      <thead>
        <tr>
          <th className="text-left text-[14px] font-normal px-2" style={{ color: R.cyan }}>号車</th>
          {cars.map((c) => (
            <th key={c.car} className="px-[3px] pb-1 font-normal"><CarNo n={c.car} active={selected === c.car} /></th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.label} style={{ height: r.height || rowHeight, borderTop: `1px solid ${R.grid}` }}>
            <td className="text-[15px] px-2 whitespace-nowrap" style={{ color: R.cyan }}>{r.label}</td>
            {cars.map((c, i) => (
              <td key={c.car} className="text-center text-[16px]" style={{ color: R.white }}>
                <div className="flex items-center justify-center">{r.render(c, i)}</div>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
