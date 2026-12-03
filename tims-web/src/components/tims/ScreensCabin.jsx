import { useState } from "react";
import {
  CMD, ERR_TEXT, HVAC_MODES, HVAC_SETPOINT_MIN, HVAC_SETPOINT_MAX, LIGHT_LEVELS, FACILITIES,
} from "../../lib/tims/protocol";
import { R, Sq, Box, Btn, CarTable, Kv, loadColor, tempColor } from "./timsUi";

// 号車選択 ("all" または 号車番号の配列)
function CarSelector({ cars, sel, setSel }) {
  const isAll = sel === "all";
  const toggle = (n) => {
    const cur = isAll ? [] : sel;
    const next = cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n].sort((a, b) => a - b);
    setSel(next.length === 0 || next.length === cars.length ? "all" : next);
  };
  return (
    <div className="flex gap-[5px]">
      <Btn className="h-[40px] w-[80px] text-[18px]" active={isAll} onClick={() => setSel("all")}>全車</Btn>
      {cars.map((c) => (
        <Btn key={c.car} className="h-[40px] flex-1 text-[18px]" active={!isAll && sel.includes(c.car)} onClick={() => toggle(c.car)}>
          {c.car}
        </Btn>
      ))}
    </div>
  );
}

const useCommand = (request, toast) => {
  const [busy, setBusy] = useState(false);
  const run = async (name, args, okText) => {
    setBusy(true);
    const res = await request(name, args);
    setBusy(false);
    toast(res.ok ? okText : ERR_TEXT[res.error] || res.message || "失敗しました", res.ok);
    return res;
  };
  return [busy, run];
};

const loadSegColor = (i, segs) => {
  const pct = ((i + 1) / segs) * 200;
  return pct > 150 ? R.red : pct > 100 ? R.yellow : R.magenta;
};

// ═════════════════════════════════════════════════════════════════════
// ③ 乗車率・車内温度
// ═════════════════════════════════════════════════════════════════════
export function LoadScreen({ s, selectedCar }) {
  if (!s) return null;
  const total = s.cars.reduce((a, c) => a + c.passengers, 0);
  const cap = s.cars.reduce((a, c) => a + c.capacity, 0);
  const weight = s.cars.reduce((a, c) => a + c.weight, 0);
  const avgTemp = s.cars.reduce((a, c) => a + c.temp, 0) / s.cars.length;
  const SEGS = 20; // 1目盛 = 10%

  return (
    <div className="h-full flex flex-col gap-[8px] px-[10px] pt-[8px] pb-[8px]">
      <CarTable
        cars={s.cars}
        selected={selectedCar}
        rowHeight={30}
        rows={[
          {
            label: "混雑度",
            height: 250,
            render: (c) => (
              <div className="flex flex-col-reverse gap-[2px] w-[44px] h-[236px]">
                {Array.from({ length: SEGS }, (_, i) => (
                  <span key={i} className="flex-1" style={{ background: i < Math.round(c.loadRate / 10) ? loadSegColor(i, SEGS) : "#1a1a1a" }} />
                ))}
              </div>
            ),
          },
          { label: "乗車率 %", render: (c) => <span className="text-[20px]" style={{ color: loadColor(c.loadRate) }}>{c.loadRate}</span> },
          { label: "乗客数", render: (c) => <span>{c.passengers}</span> },
          { label: "応荷重 t", render: (c) => <span>{c.weight.toFixed(1)}</span> },
          { label: "車内温度", render: (c) => <span style={{ color: tempColor(c.temp) }}>{c.temp.toFixed(1)}</span> },
        ]}
      />
      <div className="flex items-center gap-[10px] mt-auto">
        <Box className="flex-1 py-2 grid grid-cols-5">
          <Kv k="乗客数" v={total} unit="人" />
          <Kv k="平均" v={Math.round((total / cap) * 100)} unit="%" color={loadColor((total / cap) * 100)} />
          <Kv k="荷重" v={weight.toFixed(1)} unit="t" />
          <Kv k="車内平均" v={avgTemp.toFixed(1)} unit="℃" />
          <Kv k="外気" v={s.outsideTemp} unit="℃" />
        </Box>
        <div className="flex items-center gap-2 text-[13px]" style={{ color: R.dim }}>
          <Sq state="on" size={12} />〜100%
          <Sq state="warn" size={12} />〜150%
          <span className="inline-block w-3 h-3" style={{ background: R.red }} />150%〜
        </div>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════
// ⑤ 空調
// ═════════════════════════════════════════════════════════════════════
const ACTION_TEXT = {
  cool: ["冷房", R.cyan],
  heat: ["暖房", R.orange],
  idle: ["待機", R.dim],
  fan: ["送風", R.white],
  stop: ["停止", R.dim],
  fault: ["故障", R.red],
  nopower: ["無電", R.red],
};

export function HvacScreen({ s, request, toast, selectedCar }) {
  const [sel, setSel] = useState("all");
  const [mode, setMode] = useState("auto");
  const [sp, setSp] = useState(22);
  const [busy, run] = useCommand(request, toast);
  if (!s) return null;

  return (
    <div className="h-full flex flex-col gap-[8px] px-[10px] pt-[8px] pb-[8px]">
      <CarTable
        cars={s.cars}
        selected={selectedCar}
        rowHeight={32}
        rows={[
          { label: "外気温度", render: () => <span style={{ color: R.dim }}>{Number(s.outsideTemp).toFixed(1)}</span> },
          { label: "車内温度", render: (c) => <span style={{ color: tempColor(c.temp) }}>{c.temp.toFixed(1)}</span> },
          { label: "設定温度", render: (c) => <span>{c.hvac.setpoint.toFixed(1)}</span> },
          { label: "運転モード", render: (c) => <span>{HVAC_MODES.find((m) => m.id === c.hvac.mode)?.name}</span> },
          {
            label: "動作",
            render: (c) => {
              const [txt, col] = ACTION_TEXT[c.hvac.action] || ["-", R.dim];
              return <span className={c.hvac.action === "fault" || c.hvac.action === "nopower" ? "tims-blink" : ""} style={{ color: col }}>{txt}</span>;
            },
          },
          { label: "対象", render: (c) => <Sq state={sel === "all" || sel.includes(c.car) ? "cyan" : "off"} /> },
        ]}
      />
      <Box label="設定" className="flex-1 flex flex-col gap-[10px] pt-4 px-3 pb-3">
        <CarSelector cars={s.cars} sel={sel} setSel={setSel} />
        <div className="flex gap-[10px] items-stretch">
          <div className="grid grid-cols-5 gap-[5px] flex-1">
            {HVAC_MODES.map((m) => (
              <Btn key={m.id} className="h-[52px] text-[20px]" active={mode === m.id} onClick={() => setMode(m.id)}>{m.name}</Btn>
            ))}
          </div>
          <div className="flex items-center gap-2" style={{ border: `1px solid ${R.line}`, padding: "0 8px" }}>
            <Btn className="h-[44px] w-[50px] text-[24px]" onClick={() => setSp((v) => Math.max(HVAC_SETPOINT_MIN, v - 0.5))}>－</Btn>
            <span className="text-[34px] w-[110px] text-center" style={{ color: R.white }}>{sp.toFixed(1)}<span className="text-[16px]">℃</span></span>
            <Btn className="h-[44px] w-[50px] text-[24px]" onClick={() => setSp((v) => Math.min(HVAC_SETPOINT_MAX, v + 0.5))}>＋</Btn>
          </div>
          <Btn className="w-[120px] text-[22px]" active disabled={busy} onClick={() => run(CMD.HVAC_SET, { cars: sel, mode, setpoint: sp }, "空調設定を送信しました")}>設定</Btn>
        </div>
        <div className="flex items-center gap-2 text-[15px] mt-auto" style={{ color: R.cyan }}>
          外気温 (模擬)
          <Btn className="h-[30px] w-[40px]" onClick={() => run(CMD.OUTSIDE_TEMP, { value: s.outsideTemp - 1 }, `外気温 ${s.outsideTemp - 1}℃`)}>－</Btn>
          <span className="text-[18px] w-[60px] text-center" style={{ color: R.white }}>{s.outsideTemp}℃</span>
          <Btn className="h-[30px] w-[40px]" onClick={() => run(CMD.OUTSIDE_TEMP, { value: s.outsideTemp + 1 }, `外気温 ${s.outsideTemp + 1}℃`)}>＋</Btn>
          {s.extension && <span className="ml-auto tims-blink" style={{ color: R.yellow }}>延長給電中のため空調能力半減</span>}
        </div>
      </Box>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════
// ⑥ 照明・その他設備
// ═════════════════════════════════════════════════════════════════════
const LIGHT_SQ = { on: "white", dim: "dim", off: "off", emergency: "fault" };
const LIGHT_TEXT = { on: "点灯", dim: "減光", off: "消灯", emergency: "非常灯" };
const FACILITY_LABEL = (v) => (v === true ? "入" : v === false ? "切" : v === "auto" ? "自動" : v === "on" ? "入" : v === "off" ? "切" : String(v));

export function LightScreen({ s, request, toast, selectedCar }) {
  const [sel, setSel] = useState("all");
  const [busy, run] = useCommand(request, toast);
  if (!s) return null;

  return (
    <div className="h-full flex flex-col gap-[8px] px-[10px] pt-[8px] pb-[8px]">
      <CarTable
        cars={s.cars}
        selected={selectedCar}
        rowHeight={34}
        rows={[
          { label: "客室照明", render: (c) => <Sq state={LIGHT_SQ[c.lightActual] || "off"} size={22} /> },
          { label: "状態", render: (c) => <span style={{ color: c.lightActual === "emergency" ? R.red : R.white }}>{LIGHT_TEXT[c.lightActual]}</span> },
          { label: "給電", render: (c) => <Sq state={c.powered ? "on" : "fault"} /> },
          { label: "対象", render: (c) => <Sq state={sel === "all" || sel.includes(c.car) ? "cyan" : "off"} /> },
        ]}
      />
      <Box label="客室照明" className="pt-4 px-3 pb-3 flex flex-col gap-[10px]">
        <CarSelector cars={s.cars} sel={sel} setSel={setSel} />
        <div className="grid grid-cols-3 gap-[10px]">
          {LIGHT_LEVELS.map((l) => (
            <Btn key={l.id} className="h-[52px] text-[22px]" disabled={busy} onClick={() => run(CMD.LIGHT_SET, { cars: sel, level: l.id }, `客室照明 ${l.name}`)}>
              {l.name}
            </Btn>
          ))}
        </div>
      </Box>
      <Box label="その他設備" className="flex-1 pt-4 px-3 pb-3 grid grid-cols-3 gap-[10px]">
        {FACILITIES.map((f) => (
          <div key={f.key} className="flex flex-col gap-2">
            <div className="flex items-center justify-between text-[18px]">
              <span style={{ color: R.white }}>{f.name}</span>
              <span style={{ color: R.magenta }}>{FACILITY_LABEL(s.facilities[f.key])}</span>
            </div>
            <div className="grid gap-[5px]" style={{ gridTemplateColumns: `repeat(${f.values.length}, 1fr)` }}>
              {f.values.map((v) => (
                <Btn
                  key={String(v)}
                  className="h-[44px] text-[18px]"
                  active={s.facilities[f.key] === v}
                  disabled={busy}
                  onClick={() => run(CMD.FACILITY_SET, { key: f.key, value: v }, `${f.name} ${FACILITY_LABEL(v)}`)}
                >
                  {FACILITY_LABEL(v)}
                </Btn>
              ))}
            </div>
          </div>
        ))}
      </Box>
    </div>
  );
}

