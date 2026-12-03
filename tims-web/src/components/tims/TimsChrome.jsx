import { useEffect, useState } from "react";
import { findType, findDest, FAULT_CATALOG, SEVERITY } from "../../lib/tims/protocol";
import { R, Sq, Btn, Band, fmtClock } from "./timsUi";

// ── 上部ヘッダー: 時刻・列番・種別・行先・区間・接続状態 ───────────────
export function TimsHeader({ telemetry, systems, status, stale, demo, muted, onToggleMute, onOpenSettings, onOpenBrightness }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, []);
  const d = systems?.destination;
  const type = d ? findType(d.typeId) : null;
  const st = telemetry?.station;
  const simOk = status.state === "open" && status.peers?.sim && !stale;
  const cell = "h-[28px] flex items-center px-2 text-[18px] shrink-0";
  const border = { border: `1px solid ${R.line}` };

  return (
    <div className="flex items-center gap-[6px] h-[34px] px-[6px] shrink-0" style={{ background: R.bg }}>
      <div className={cell} style={{ ...border, color: R.white }}>{fmtClock(now)}</div>
      <div className={cell} style={{ ...border, color: R.white }}>{d?.trainNumber || "----"}</div>
      <div className={cell} style={{ ...border, color: type?.color || R.white }}>{type?.short || "--"}</div>
      <div className={`${cell} min-w-[120px]`} style={{ ...border, color: R.white }}>
        {d ? `${findDest(d.destId).name}行` : "----"}
      </div>
      <div className={`${cell} flex-1 min-w-0`} style={{ ...border, color: R.white }}>
        <span className="text-[14px] mr-2" style={{ color: R.cyan }}>区間</span>
        <span className="truncate">{st ? (st.atStation ? `${st.currentName} 停車中` : `${st.currentName} → ${st.nextName}`) : "----"}</span>
      </div>
      {systems?.inspection?.active && (
        <div className={`${cell} tims-blink`} style={{ background: R.yellow, color: "#000" }}>検修</div>
      )}
      {demo && <div className={cell} style={{ ...border, color: R.cyan }}>デモ</div>}
      <div className={`${cell} gap-1`} style={{ ...border, color: simOk ? R.white : R.red }}>
        <Sq state={simOk ? "on" : "fault"} size={12} />
        <span className="text-[14px]">通信</span>
      </div>
      <Btn className="h-[28px] px-2 text-[14px]" active={!muted} onClick={onToggleMute}>{muted ? "音切" : "音入"}</Btn>
      <Btn className="h-[28px] px-2 text-[14px]" onClick={onOpenBrightness}>輝度</Btn>
      <Btn className="h-[28px] px-2 text-[14px]" onClick={onOpenSettings}>設定</Btn>
    </div>
  );
}

// ── 下部タブ ───────────────────────────────────────────────────────────
export const MENU = [
  { id: "drive", label: "運転", title: "運 転 情 報" },
  { id: "equip", label: "車両", title: "車 両 状 態" },
  { id: "fault", label: "故障", title: "故 障 表 示" },
  { id: "load", label: "乗車率", title: "乗 車 率" },
  { id: "hvac", label: "空調", title: "空 調" },
  { id: "light", label: "照明", title: "照 明 ・ 設 備" },
  { id: "dest", label: "行先", title: "行 先 ・ 種 別 設 定" },
  { id: "insp", label: "検修", title: "検 修" },
  { id: "record", label: "記録", title: "運 転 記 録" },
];

export function TabBar({ screen, setScreen, faultCount, unacked, inspection, disabled }) {
  return (
    <div className="grid grid-cols-9 gap-[4px] h-[44px] px-[4px] py-[4px] shrink-0" style={{ background: "#101010", borderTop: `1px solid ${R.line}` }}>
      {MENU.map((m) => {
        const alarm = m.id === "fault" && faultCount > 0;
        return (
          <Btn
            key={m.id}
            disabled={disabled}
            active={screen === m.id}
            danger={alarm && screen !== m.id}
            warn={m.id === "insp" && inspection && screen !== m.id}
            className={`text-[17px] ${alarm && unacked ? "tims-blink" : ""}`}
            onClick={() => setScreen(m.id)}
          >
            {m.label}{alarm ? ` ${faultCount}` : ""}
          </Btn>
        );
      })}
    </div>
  );
}

// ── 故障発生ポップアップ ───────────────────────────────────────────────
export function FaultAlert({ fault, count, onAck, onGuide }) {
  if (!fault) return null;
  const def = FAULT_CATALOG[fault.code] || {};
  const major = fault.severity === "major";
  return (
    <div className="absolute inset-0 z-40 flex items-start justify-center pt-[90px]" style={{ background: "#000000a0" }}>
      <div className="w-[600px]" style={{ background: R.bg, border: `2px solid ${major ? R.red : R.yellow}` }}>
        <div className="tims-blink">
          <Band color={major ? "#c00000" : "#a08000"}>{major ? "重 故 障 発 生" : "故 障 発 生"}</Band>
        </div>
        <div className="px-5 py-4">
          <div className="flex items-baseline gap-3">
            <span className="text-[18px]" style={{ color: R.dim }}>{fault.codeLabel}</span>
            <span className="text-[32px]" style={{ color: R.white }}>{fault.name}</span>
          </div>
          <div className="text-[24px] mt-1" style={{ color: R.yellow }}>
            {fault.car ? `${fault.car}号車` : "全編成"}{fault.unit ? `　${fault.unit}` : ""}
          </div>
          <div className="text-[16px] mt-2 leading-relaxed" style={{ color: R.white }}>{def.description}</div>
          <div className="text-[14px] mt-2" style={{ color: R.dim }}>
            発生 {fmtClock(fault.raisedAt)}　{SEVERITY[fault.severity]?.name}{count > 1 ? `　未確認 ${count}件` : ""}
          </div>
          <div className="grid grid-cols-2 gap-3 mt-4">
            <Btn className="h-[52px] text-[22px]" onClick={onAck}>確認</Btn>
            <Btn className="h-[52px] text-[22px]" active onClick={onGuide}>処置案内</Btn>
          </div>
        </div>
      </div>
    </div>
  );
}
