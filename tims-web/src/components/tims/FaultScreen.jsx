import { useState } from "react";
import { CMD, ERR_TEXT, FAULT_CATALOG, FAULT_ACTIONS, SEVERITY } from "../../lib/tims/protocol";
import { R, Sq, Box, Btn, fmtClock } from "./timsUi";

// ═════════════════════════════════════════════════════════════════════
// ② 故障表示・応急処置ガイダンス
// ═════════════════════════════════════════════════════════════════════
export default function FaultScreen({ s, request, toast, selectedFaultId, setSelectedFaultId, clearedLog }) {
  const [tab, setTab] = useState("active");
  const [checked, setChecked] = useState({});
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const faults = s?.faults || [];
  const sel = faults.find((f) => f.id === selectedFaultId) || faults[0] || null;
  const def = sel ? FAULT_CATALOG[sel.code] : null;

  const toggleStep = (fid, i) => {
    setChecked((c) => {
      const cur = new Set(c[fid] || []);
      if (cur.has(i)) cur.delete(i); else cur.add(i);
      return { ...c, [fid]: [...cur] };
    });
  };

  const doAction = async (action) => {
    if (!sel) return;
    setBusy(true);
    const res = await request(CMD.FAULT_ACTION, { faultId: sel.id, action });
    setBusy(false);
    const ok = res.ok && res.cleared !== false;
    const text = res.message || (res.ok ? "処置を実行しました" : ERR_TEXT[res.error] || res.error);
    setResult({ ok, text, name: def?.name, action: FAULT_ACTIONS[action]?.label });
    toast(text, ok);
  };

  return (
    <div className="h-full flex gap-[10px] px-[10px] pt-[8px] pb-[8px]">
      <div className="w-[340px] flex flex-col gap-[6px]">
        <div className="grid grid-cols-2 gap-[6px]">
          <Btn className="h-[34px] text-[17px]" active={tab === "active"} onClick={() => setTab("active")}>発生中 {faults.length}</Btn>
          <Btn className="h-[34px] text-[17px]" active={tab === "cleared"} onClick={() => setTab("cleared")}>復帰済</Btn>
        </div>
        <Box className="flex-1 min-h-0 overflow-auto p-[6px] space-y-[6px]">
          {tab === "active" && faults.length === 0 && (
            <div className="text-center mt-10 text-[18px]" style={{ color: R.magenta }}>故障なし</div>
          )}
          {tab === "active" && faults.map((f) => {
            const active = sel && sel.id === f.id;
            return (
              <button
                key={f.id}
                onClick={() => { setSelectedFaultId(f.id); setResult(null); }}
                className="w-full text-left px-2 py-1 flex gap-2 items-start"
                style={{ border: `1px solid ${active ? R.cyan : R.grid}`, background: active ? "#06263a" : "transparent" }}
              >
                <span className="mt-1"><Sq state={f.acknowledged ? (f.severity === "major" ? "on" : "warn") : "fault"} size={14} /></span>
                <span className="flex-1">
                  <span className="block text-[18px]" style={{ color: R.white }}>{f.name}</span>
                  <span className="block text-[14px]" style={{ color: R.dim }}>
                    <span style={{ color: R.yellow }}>{f.car ? `${f.car}号車` : "全編成"}{f.unit ? ` ${f.unit}` : ""}</span>
                    {"　"}{f.codeLabel}　{fmtClock(f.raisedAt)}{!f.acknowledged && <span style={{ color: R.red }}>　未確認</span>}
                  </span>
                </span>
              </button>
            );
          })}
          {tab === "cleared" && clearedLog.length === 0 && (
            <div className="text-center mt-10 text-[16px]" style={{ color: R.dim }}>記録なし</div>
          )}
          {tab === "cleared" && clearedLog.map((f) => (
            <div key={`${f.id}-${f.clearedAt}`} className="px-2 py-1 text-[14px]" style={{ border: `1px solid ${R.grid}` }}>
              <div className="flex gap-2">
                <span style={{ color: R.white }}>{f.name}</span>
                <span className="ml-auto" style={{ color: R.yellow }}>{f.car ? `${f.car}号車` : "全"}</span>
              </div>
              <div className="flex gap-2" style={{ color: R.dim }}>
                <span>{fmtClock(f.raisedAt)}→{fmtClock(f.clearedAt)}</span>
                <span className="ml-auto" style={{ color: R.magenta }}>{f.resolution}</span>
              </div>
            </div>
          ))}
        </Box>
        {tab === "active" && faults.some((f) => !f.acknowledged) && (
          <Btn className="h-[40px] text-[18px]" onClick={() => request(CMD.FAULT_ACK, { faultId: "all" })}>全確認 (ブザー停止)</Btn>
        )}
      </div>

      <Box label="内容・処置" className="flex-1 flex flex-col pt-4 px-4 pb-3">
        {!sel && !result && <div className="m-auto text-[20px]" style={{ color: R.dim }}>表示する故障はありません</div>}
        {!sel && result && (
          <div className="m-auto text-center">
            <div className="text-[36px]" style={{ color: result.ok ? R.magenta : R.yellow }}>{result.ok ? "処置完了" : "未復帰"}</div>
            <div className="text-[18px] mt-2" style={{ color: R.white }}>{result.name}　{result.action}</div>
            <div className="text-[16px] mt-1" style={{ color: R.dim }}>{result.text}</div>
          </div>
        )}
        {sel && def && (
          <>
            <div className="flex items-start gap-3">
              <div className="flex-1">
                <div className="flex items-baseline gap-3">
                  <span className="text-[15px] px-2" style={{ background: SEVERITY[sel.severity].color, color: "#000" }}>{SEVERITY[sel.severity].name}</span>
                  <span className="text-[15px]" style={{ color: R.dim }}>{def.code}　{def.equipment}</span>
                </div>
                <div className="text-[30px] mt-1" style={{ color: R.white }}>{def.name}</div>
                <div className="text-[22px]" style={{ color: R.yellow }}>
                  {sel.car ? `${sel.car}号車` : "全編成"}{sel.unit ? `　${sel.unit}` : ""}
                  <span className="text-[14px] ml-3" style={{ color: R.dim }}>発生 {fmtClock(sel.raisedAt)}</span>
                </div>
              </div>
              {!sel.acknowledged && <Btn className="h-[44px] px-5 text-[20px]" onClick={() => request(CMD.FAULT_ACK, { faultId: sel.id })}>確認</Btn>}
            </div>
            <div className="text-[15px] mt-2 leading-relaxed" style={{ color: R.dim }}>{def.description}</div>

            <div className="text-[15px] mt-3 mb-1" style={{ color: R.cyan }}>処置手順</div>
            <div className="space-y-[6px]">
              {def.guidance.map((g, i) => {
                const done = (checked[sel.id] || []).includes(i);
                return (
                  <button
                    key={i}
                    onClick={() => toggleStep(sel.id, i)}
                    className="w-full flex items-center gap-3 text-left px-2 py-[6px]"
                    style={{ border: `1px solid ${done ? R.magenta : R.grid}` }}
                  >
                    <span className="text-[20px] w-5" style={{ color: R.cyan }}>{i + 1}</span>
                    <span className="flex-1 text-[17px]" style={{ color: done ? R.dim : R.white }}>{g}</span>
                    <Sq state={done ? "on" : "off"} size={18} />
                  </button>
                );
              })}
            </div>

            <div className="mt-auto pt-3">
              {result && (
                <div className="mb-2 text-[16px]" style={{ color: result.ok ? R.magenta : R.yellow }}>{result.action}: {result.text}</div>
              )}
              {def.actions.length > 0 ? (
                <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${def.actions.length}, 1fr)` }}>
                  {def.actions.map((a) => (
                    <Btn
                      key={a}
                      className="h-[52px] text-[22px]"
                      disabled={busy}
                      warn={a === "cutout" || a === "brakeCutout" || a === "doorCutout"}
                      onClick={() => doAction(a)}
                    >
                      {FAULT_ACTIONS[a].label}
                    </Btn>
                  ))}
                </div>
              ) : (
                <div className="text-[16px]" style={{ color: R.dim }}>条件が整うと自動で復帰します。</div>
              )}
            </div>
          </>
        )}
      </Box>
    </div>
  );
}
