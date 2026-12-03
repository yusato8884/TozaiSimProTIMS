import { findType, findDest, MR_CP_ON, MR_LOW_TRIP } from "../../lib/tims/protocol";
import { STATIONS } from "../../lib/routeData";
import { R, Sq, Box, CarTable, Kv, SegBar, equipView, fmtElapsed, notchColor, loadColor, tempColor } from "./timsUi";

// ═════════════════════════════════════════════════════════════════════
// 運転情報
// ═════════════════════════════════════════════════════════════════════
export function DriveScreen({ t, s, selectedCar }) {
  if (!t || !s) return null;
  const d = s.destination;
  const type = findType(d.typeId);
  const st = t.station;
  const fx = t.effects || {};
  const bcAvg = t.bc.length ? Math.round(t.bc.reduce((a, b) => a + b, 0) / t.bc.length) : 0;
  const remain = st.scheduledArrival != null ? Math.round(st.scheduledArrival - t.elapsedTime) : null;
  const unitOf = (car) => s.vvvf.find((u) => u.drives.includes(car));

  const flags = [];
  if (fx.forceEB) flags.push({ text: "非常ブレーキ(MR圧力低下)", color: R.red, blink: true });
  if (t.atcBraking) flags.push({ text: "ATCブレーキ", color: R.red, blink: true });
  if (fx.powerInhibit && !fx.forceEB) flags.push({ text: s.inspection?.active ? "力行禁止(検修)" : "力行禁止(戸閉)", color: R.yellow });
  if (fx.speedRestriction) flags.push({ text: `速度制限 ${fx.speedRestriction}km/h`, color: R.yellow, blink: t.speed > fx.speedRestriction });
  if (fx.powerFactor > 0 && fx.powerFactor < 1) flags.push({ text: `力行性能 ${Math.round(fx.powerFactor * 100)}%`, color: R.yellow });
  if (fx.powerFactor === 0 && !fx.powerInhibit) flags.push({ text: "力行不能", color: R.red, blink: true });
  if (s.faults.length) flags.push({ text: `故障 ${s.faults.length}件`, color: R.red, blink: s.faults.some((f) => !f.acknowledged) });

  return (
    <div className="h-full flex flex-col gap-[10px] px-[10px] pt-[14px] pb-[8px]">
      <div className="flex gap-[10px] h-[150px]">
        <Box label="種別・行先" className="w-[440px] flex items-center justify-center gap-6">
          <span className="text-[64px] leading-none px-3" style={{ color: type.color, border: `2px solid ${type.color}` }}>{type.short}</span>
          <span className="text-[56px] leading-none" style={{ color: R.white }}>{findDest(d.destId).name}</span>
        </Box>
        <Box label="速度" className="flex-1 flex items-center px-4 gap-4">
          <span className="text-[96px] leading-none w-[190px] text-right" style={{ color: R.white }}>{Math.floor(t.speed)}</span>
          <span className="text-[20px] self-end mb-4" style={{ color: R.dim }}>km/h</span>
          <div className="ml-auto flex flex-col items-center gap-1">
            <span className="text-[14px]" style={{ color: R.cyan }}>ATC</span>
            <span className="text-[40px] leading-none px-2" style={{ color: R.orange, border: `2px solid ${R.orange}` }}>{t.atcLimit}</span>
          </div>
          <div className="flex flex-col items-center gap-1 w-[110px]">
            <span className="text-[14px]" style={{ color: R.cyan }}>ノッチ</span>
            <span className="text-[44px] leading-none" style={{ color: notchColor(t.effectiveMascon) }}>{t.effectiveMascon}</span>
          </div>
        </Box>
      </div>

      <div className="grid grid-cols-4 gap-[10px]">
        <Box label="次駅" className="h-[64px] flex items-center justify-center gap-2">
          <span className="text-[28px]" style={{ color: R.yellow }}>{st.nextName}</span>
          <span className="text-[14px] px-1" style={{ color: R.cyan, border: `1px solid ${R.cyan}` }}>{st.nextNumber}</span>
          {(st.nextIndex === STATIONS.length - 1 || STATIONS[st.nextIndex]?.id === findDest(d.destId).stopAt) && (
            <span className="text-[14px] px-1" style={{ color: "#000", background: R.orange }}>終点</span>
          )}
        </Box>
        <Box label="停止位置まで" className="h-[64px] flex items-center justify-center">
          <span className="text-[28px]" style={{ color: R.white }}>
            {st.distToNext >= 1000 ? (st.distToNext / 1000).toFixed(2) : st.distToNext}
            <span className="text-[14px] ml-1" style={{ color: R.dim }}>{st.distToNext >= 1000 ? "km" : "m"}</span>
          </span>
        </Box>
        <Box label="運転時分" className="h-[64px] flex items-center justify-center gap-3">
          <span className="text-[28px]" style={{ color: R.white }}>{fmtElapsed(t.elapsedTime)}</span>
          {remain != null && t.gamePhase === "running" && !st.atStation && (
            <span className="text-[15px]" style={{ color: remain >= 0 ? R.cyan : R.red }}>
              {remain >= 0 ? `残${fmtElapsed(remain)}` : `${-remain}秒遅`}
            </span>
          )}
        </Box>
        <Box label="電源・空気" className="h-[64px] flex flex-col justify-center">
          <Kv k="架線" v={t.lineVoltage} unit="V" color={t.lineVoltage < 1000 ? R.red : R.white} />
          <Kv k="MR" v={t.mr} unit="kPa" color={t.mr < MR_LOW_TRIP ? R.red : t.mr < MR_CP_ON ? R.yellow : R.white} />
        </Box>
      </div>

      <Box label="編成" className="pt-3 pb-1 px-1">
        <CarTable
          cars={s.cars}
          selected={selectedCar}
          rowHeight={38}
          rows={[
            { label: "ドア", render: (c) => <Sq state={equipView("door", c.door).sq} /> },
            {
              label: "力行",
              render: (c) => {
                const u = unitOf(c.car);
                if (!u) return null;
                if (u.status !== "normal") return <Sq state={equipView("vvvf", u.status).sq} />;
                return <Sq state={u.mode === "power" ? "on" : u.mode === "regen" ? "cyan" : "off"} />;
              },
            },
            { label: "ブレーキ", render: (c, i) => <Sq state={c.brakeCutout ? "warn" : c.brakeFault ? "fault" : (t.bc[i] ?? 0) > 20 ? "on" : "off"} /> },
            { label: "BC kPa", render: (c, i) => <span className="text-[15px]" style={{ color: (t.bc[i] ?? 0) > 20 ? R.yellow : R.dim }}>{t.bc[i] ?? c.bc}</span> },
          ]}
        />
      </Box>

      <div className="flex items-center gap-2 flex-1 min-h-0">
        <span className="text-[14px] mr-1" style={{ color: R.cyan }}>表示</span>
        {flags.length === 0 && <span className="text-[16px]" style={{ color: R.dim }}>異常なし</span>}
        {flags.map((f) => (
          <span key={f.text} className={`text-[16px] px-2 py-[2px] ${f.blink ? "tims-blink" : ""}`} style={{ color: f.color, border: `1px solid ${f.color}` }}>
            {f.text}
          </span>
        ))}
        <span className="ml-auto text-[14px]" style={{ color: R.dim }}>
          BC平均 {bcAvg}kPa　{t.mode === "demo" ? "ATO" : "手動"}　×{t.speedMul}
        </span>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════
// 車両状態 (① 機器の稼働状態)
// ═════════════════════════════════════════════════════════════════════
export function EquipmentScreen({ t, s, selectedCar }) {
  if (!t || !s) return null;
  const on = (list, car) => list.find((u) => u.car === car);
  const view = (kind, u) => (u ? equipView(kind, u.status, u.mode) : null);

  return (
    <div className="h-full flex flex-col gap-[10px] px-[10px] pt-[8px] pb-[8px]">
      <CarTable
        cars={s.cars}
        selected={selectedCar}
        rowHeight={29}
        rows={[
          { label: "形式", render: (c) => <span className="text-[14px]" style={{ color: R.dim }}>{c.type}</span> },
          { label: "ドア", render: (c) => <Sq state={equipView("door", c.door).sq} /> },
          { label: "BC kPa", render: (c, i) => <span style={{ color: (t.bc[i] ?? 0) > 20 ? R.yellow : R.white }}>{t.bc[i] ?? c.bc}</span> },
          {
            label: "ブレーキ",
            render: (c) => c.brakeCutout ? <span style={{ color: R.yellow }}>締切</span>
              : c.brakeFault ? <span className="tims-blink" style={{ color: R.red }}>不緩解</span>
                : <Sq state="on" />,
          },
          { label: "VVVF", render: (c) => { const v = view("vvvf", on(s.vvvf, c.car)); return v && <span style={{ color: v.color }}>{v.text}</span>; } },
          { label: "SIV", render: (c) => { const v = view("siv", on(s.siv, c.car)); return v && <Sq state={v.sq} />; } },
          { label: "CP", render: (c) => { const v = view("cp", on(s.cp, c.car)); return v && <Sq state={v.sq} />; } },
          { label: "パンタ", render: (c) => { const u = on(s.panto, c.car); return u && <span style={{ color: u.up ? R.magenta : R.dim }}>{u.up ? "上昇" : "降下"}</span>; } },
          { label: "給電", render: (c) => <Sq state={c.powered ? "on" : "fault"} /> },
          { label: "乗車率", render: (c) => <span style={{ color: loadColor(c.loadRate) }}>{c.loadRate}%</span> },
          { label: "車内温度", render: (c) => <span style={{ color: tempColor(c.temp) }}>{c.temp.toFixed(1)}</span> },
        ]}
      />

      <div className="grid grid-cols-4 gap-[10px] flex-1 min-h-0 pt-2">
        <Box label="VVVF" className="pt-3 px-2 space-y-1">
          {s.vvvf.map((u) => {
            const live = t.vvvf.find((x) => x.id === u.id) || {};
            const v = equipView("vvvf", u.status, live.mode);
            return (
              <div key={u.id} className="flex items-center gap-2 text-[15px]">
                <Sq state={v.sq} size={12} />
                <span style={{ color: R.white }}>{u.id}</span>
                <span style={{ color: v.color }}>{v.text}</span>
                <span className="ml-auto" style={{ color: R.dim }}>{(live.freq ?? 0).toFixed(0)}Hz {live.current ?? 0}A</span>
              </div>
            );
          })}
        </Box>
        <Box label="SIV" className="pt-3 px-2 space-y-1">
          {s.siv.map((u) => {
            const v = equipView("siv", u.status);
            return (
              <div key={u.id} className="flex items-center gap-2 text-[15px]">
                <Sq state={v.sq} size={12} />
                <span style={{ color: R.white }}>{u.id}</span>
                <span style={{ color: v.color }}>{v.text}</span>
                <span className="ml-auto" style={{ color: R.dim }}>{u.voltage}V</span>
              </div>
            );
          })}
          {s.extension && <div className="text-[14px] tims-blink" style={{ color: R.yellow }}>延長給電中</div>}
        </Box>
        <Box label="CP・空気" className="pt-3 px-2 space-y-1">
          {s.cp.map((u) => {
            const v = equipView("cp", u.status);
            return (
              <div key={u.id} className="flex items-center gap-2 text-[15px]">
                <Sq state={v.sq} size={12} />
                <span style={{ color: R.white }}>{u.id}</span>
                <span style={{ color: v.color }}>{v.text}</span>
              </div>
            );
          })}
          <div className="text-[15px]" style={{ color: s.mr < MR_CP_ON ? R.yellow : R.white }}>MR {s.mr}kPa</div>
          <SegBar value={s.mr} max={1000} segs={20} height={8} color={s.mr < MR_LOW_TRIP ? R.red : R.cyan} />
        </Box>
        <Box label="架線" className="pt-3 px-2 space-y-1">
          <div className="text-[28px]" style={{ color: t.lineVoltage < 1000 ? R.red : R.white }}>
            {t.lineVoltage}<span className="text-[14px] ml-1" style={{ color: R.dim }}>V</span>
          </div>
          <SegBar value={t.lineVoltage} max={1800} segs={18} height={8} color={t.lineVoltage < 1000 ? R.red : R.magenta} />
          <div className="text-[14px]" style={{ color: R.dim }}>パンタ {s.panto.filter((p) => p.up).length}/{s.panto.length} 上昇</div>
        </Box>
      </div>
    </div>
  );
}
