import { useCallback, useEffect, useMemo, useState } from "react";
import { CMD, ERR_TEXT } from "../../lib/tims/protocol";
import { R, Box, Btn, fmtClock, fmtElapsed } from "./timsUi";

const RANGES = [5, 10, 30, 60];
const FILTERS = [
  { id: "all", name: "全て", kinds: null },
  { id: "op", name: "操作", kinds: ["notch", "eb", "door", "hvac", "light", "facility", "dest", "settings"] },
  { id: "fault", name: "故障", kinds: ["fault", "fault_action", "eb", "atc"] },
  { id: "stop", name: "停車", kinds: ["arrival", "phase"] },
  { id: "insp", name: "検修", kinds: ["inspection"] },
];
const KIND_COLOR = {
  fault: R.red, fault_action: R.yellow, eb: R.red, atc: R.orange, arrival: R.magenta, door: R.yellow, notch: R.cyan, inspection: R.yellow,
};

function toCsv(samples, events) {
  const lines = ["#samples", "time,elapsed_s,distance_m,speed_kmh,notch,atc_kmh,station_idx,mr_kpa"];
  samples.forEach((s) => lines.push([new Date(s.t).toISOString(), s.e, s.d, s.v, s.n, s.atc, s.st, s.mr].join(",")));
  lines.push("", "#events", "time,elapsed_s,distance_m,speed_kmh,kind,text");
  events.forEach((e) => lines.push([new Date(e.t).toISOString(), e.e, e.d, e.v, e.kind, `"${String(e.text).replace(/"/g, '""')}"`].join(",")));
  return "﻿" + lines.join("\n");
}

// 速度記録のグラフ (SVG)
function SpeedChart({ data, from, to, w = 640, h = 190 }) {
  const PADL = 34;
  const PADB = 18;
  const iw = w - PADL - 6;
  const ih = h - PADB - 6;
  const x = (t) => PADL + ((t - from) / Math.max(1, to - from)) * iw;
  const y = (v) => 6 + ih - (Math.min(110, Math.max(0, v)) / 110) * ih;
  const speed = data.map((d) => `${x(d.t).toFixed(1)},${y(d.v).toFixed(1)}`).join(" ");
  let atc = "";
  data.forEach((d, i) => {
    const px = x(d.t).toFixed(1);
    if (i === 0) atc += `M${px},${y(d.atc).toFixed(1)}`;
    else atc += ` H${px} V${y(d.atc).toFixed(1)}`;
  });
  const ticks = 4;
  return (
    <svg width={w} height={h} style={{ display: "block" }}>
      {[0, 30, 60, 90].map((v) => (
        <g key={v}>
          <line x1={PADL} x2={w - 6} y1={y(v)} y2={y(v)} stroke={R.grid} strokeDasharray="3 3" />
          <text x={PADL - 4} y={y(v) + 4} fill={R.dim} fontSize="11" textAnchor="end">{v}</text>
        </g>
      ))}
      {Array.from({ length: ticks + 1 }, (_, i) => {
        const t = from + ((to - from) * i) / ticks;
        return <text key={i} x={x(t)} y={h - 4} fill={R.dim} fontSize="11" textAnchor="middle">{fmtClock(t).slice(0, 5)}</text>;
      })}
      <rect x={PADL} y={6} width={iw} height={ih} fill="none" stroke={R.line} />
      {data.length > 1 && <path d={atc} fill="none" stroke={R.orange} strokeWidth="1.5" />}
      {data.length > 1 && <polyline points={speed} fill="none" stroke={R.cyan} strokeWidth="2" />}
    </svg>
  );
}

// ═════════════════════════════════════════════════════════════════════
// ⑧ 運転状況の記録
// ═════════════════════════════════════════════════════════════════════
export default function RecordScreen({ request, toast, liveSamples, liveEvents }) {
  const [range, setRange] = useState(10);
  const [filter, setFilter] = useState("all");
  const [base, setBase] = useState({ samples: [], events: [] });

  const load = useCallback(async () => {
    const res = await request(CMD.RECORD_QUERY, { seconds: 3600 });
    if (res.ok) setBase({ samples: res.result.samples, events: res.result.events });
    else toast(ERR_TEXT[res.error] || "記録を取得できませんでした", false);
  }, [request, toast]);

  useEffect(() => { load(); }, [load]);

  const { samples, events } = useMemo(() => {
    const lastS = base.samples.length ? base.samples[base.samples.length - 1].t : 0;
    const lastE = base.events.length ? base.events[base.events.length - 1].t : 0;
    return {
      samples: [...base.samples, ...liveSamples.filter((s) => s.t > lastS)],
      events: [...base.events, ...liveEvents.filter((e) => e.t > lastE)],
    };
  }, [base, liveSamples, liveEvents]);

  const now = Date.now();
  const since = now - range * 60 * 1000;
  const chart = samples.filter((s) => s.t >= since);
  const f = FILTERS.find((x) => x.id === filter);
  const shown = events.filter((e) => e.t >= since && (!f.kinds || f.kinds.includes(e.kind))).slice().reverse();
  const dist = chart.length > 1 ? chart[chart.length - 1].d - chart[0].d : 0;
  const vmax = chart.reduce((a, s) => Math.max(a, s.v), 0);
  const evs = events.filter((e) => e.t >= since);
  const ebCount = evs.filter((e) => e.kind === "eb" && /扱い|動作/.test(e.text)).length;
  const stops = evs.filter((e) => e.kind === "arrival").length;

  const download = () => {
    const blob = new Blob([toCsv(samples, events)], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `tims-record-${new Date().toISOString().replace(/[:.]/g, "-")}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  return (
    <div className="h-full flex flex-col gap-[8px] px-[10px] pt-[14px] pb-[8px]">
      <div className="flex gap-[10px]">
        <Box label="速度記録" className="pt-3 px-2 pb-1">
          <SpeedChart data={chart} from={since} to={now} />
        </Box>
        <div className="flex-1 flex flex-col gap-[6px]">
          <div className="grid grid-cols-4 gap-[4px]">
            {RANGES.map((r) => <Btn key={r} className="h-[34px] text-[16px]" active={range === r} onClick={() => setRange(r)}>{r}分</Btn>)}
          </div>
          <Box className="flex-1 p-2 text-[16px] space-y-1" style={{ color: R.white }}>
            <div className="flex justify-between"><span style={{ color: R.cyan }}>走行距離</span><span>{(dist / 1000).toFixed(2)}km</span></div>
            <div className="flex justify-between"><span style={{ color: R.cyan }}>最高速度</span><span>{vmax}km/h</span></div>
            <div className="flex justify-between"><span style={{ color: R.cyan }}>停車駅数</span><span>{stops}</span></div>
            <div className="flex justify-between"><span style={{ color: R.cyan }}>非常ブレーキ</span><span style={{ color: ebCount ? R.red : R.white }}>{ebCount}回</span></div>
            <div className="flex justify-between"><span style={{ color: R.cyan }}>記録件数</span><span>{samples.length}/{events.length}</span></div>
          </Box>
          <div className="grid grid-cols-2 gap-[4px]">
            <Btn className="h-[34px] text-[16px]" onClick={load}>再読込</Btn>
            <Btn className="h-[34px] text-[16px]" onClick={download}>CSV保存</Btn>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-5 gap-[4px]">
        {FILTERS.map((x) => <Btn key={x.id} className="h-[32px] text-[16px]" active={filter === x.id} onClick={() => setFilter(x.id)}>{x.name}</Btn>)}
      </div>
      <Box className="flex-1 min-h-0 overflow-auto">
        <table className="w-full text-[15px]">
          <thead className="sticky top-0" style={{ background: "#000" }}>
            <tr style={{ color: R.cyan }}>
              <th className="text-left font-normal px-2 w-[90px]">時刻</th>
              <th className="text-right font-normal w-[70px]">時分</th>
              <th className="text-right font-normal w-[80px]">位置</th>
              <th className="text-right font-normal w-[60px]">速度</th>
              <th className="text-left font-normal px-3">内容</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && <tr><td colSpan={5} className="text-center py-4" style={{ color: R.dim }}>記録なし</td></tr>}
            {shown.map((e, i) => (
              <tr key={`${e.t}-${i}`} style={{ borderTop: `1px solid ${R.grid}` }}>
                <td className="px-2" style={{ color: R.white }}>{fmtClock(e.t)}</td>
                <td className="text-right" style={{ color: R.dim }}>{fmtElapsed(e.e)}</td>
                <td className="text-right" style={{ color: R.dim }}>{(e.d / 1000).toFixed(2)}k</td>
                <td className="text-right" style={{ color: R.white }}>{e.v}</td>
                <td className="px-3" style={{ color: KIND_COLOR[e.kind] || R.white }}>{e.text}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Box>
    </div>
  );
}
