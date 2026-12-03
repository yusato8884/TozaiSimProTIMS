import { useCallback, useEffect, useState } from "react";
import { CMD, ERR_TEXT, INSPECTION_TESTS, FAULT_CATALOG, INJECTABLE_FAULTS, CAR_COUNT } from "../../lib/tims/protocol";
import { R, Box, Btn, fmtClock } from "./timsUi";

const mark = (ok) => (ok === false ? ["×", R.red] : ok === null ? ["－", R.yellow] : ["○", R.magenta]);

function ResultView({ result }) {
  if (!result) return <div className="m-auto text-[18px]" style={{ color: R.dim }}>試験を選んでください</div>;
  return (
    <div className="flex flex-col gap-2 min-h-0">
      <div className="flex items-center gap-3">
        <span className="text-[22px]" style={{ color: R.white }}>{result.name}</span>
        <span className="text-[22px] px-3" style={{ background: result.aborted ? R.dim : result.pass ? R.magenta : R.red, color: "#000" }}>
          {result.aborted ? "中止" : result.pass ? "良" : "否"}
        </span>
        <span className="ml-auto text-[14px]" style={{ color: R.dim }}>{fmtClock(result.finishedAt)}</span>
      </div>
      {result.table && (
        <table className="w-full text-[14px]">
          <thead>
            <tr style={{ color: R.cyan }}>
              <th className="text-left font-normal">号車</th>
              {result.table.columns.map((c) => <th key={c} className="font-normal">{c}</th>)}
              <th className="font-normal">判定</th>
            </tr>
          </thead>
          <tbody>
            {result.table.rows.map((r) => {
              const [m, col] = mark(r.ok);
              return (
                <tr key={r.label} style={{ borderTop: `1px solid ${R.grid}`, color: R.white }}>
                  <td>{r.label}</td>
                  {r.cells.map((v, i) => <td key={i} className="text-center">{v}</td>)}
                  <td className="text-center text-[16px]" style={{ color: col }}>{r.ok === null && r.note ? r.note : m}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {result.items?.length > 0 && (
        <div className="grid grid-cols-2 gap-x-4 gap-y-1">
          {result.items.map((it, i) => {
            const [m, col] = mark(it.ok);
            return (
              <div key={i} className="flex items-center gap-2 text-[15px]" style={{ borderBottom: `1px solid ${R.grid}` }}>
                <span className="w-4 text-[17px]" style={{ color: col }}>{m}</span>
                <span className="flex-1" style={{ color: R.white }}>{it.label}</span>
                <span style={{ color: R.white }}>{it.value}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════
// ⑦ 検修 (メンテナンス) 支援
// ═════════════════════════════════════════════════════════════════════
export default function InspectionScreen({ t, s, request, toast, progress, setProgress, results }) {
  const [view, setView] = useState("test");
  const [history, setHistory] = useState([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [code, setCode] = useState(INJECTABLE_FAULTS[0]);
  const [car, setCar] = useState(0);
  const active = !!s?.inspection?.active;
  const running = s?.inspection?.running;

  const loadHistory = useCallback(async () => {
    const res = await request(CMD.HISTORY_GET, { limit: 100 });
    if (res.ok) setHistory(res.result.history || []);
  }, [request]);

  useEffect(() => { loadHistory(); }, [loadHistory, results.length]);

  if (!s || !t) return null;

  const cmd = async (name, args, okText) => {
    const res = await request(name, args);
    toast(res.ok ? okText : ERR_TEXT[res.error] || res.message || "失敗しました", res.ok);
    return res;
  };

  return (
    <div className="h-full flex gap-[10px] px-[10px] pt-[8px] pb-[8px]">
      <div className="w-[330px] flex flex-col gap-[8px]">
        <Box className="p-2 flex flex-col gap-2">
          <div className="text-[22px]" style={{ color: active ? R.yellow : R.white }}>{active ? "検修モード中" : "通常モード"}</div>
          <div className="text-[13px]" style={{ color: R.dim }}>
            {active ? "力行禁止。単体動作試験を実行できます。" : `停車中のみ切替可 (現在 ${Math.floor(t.speed)}km/h)`}
          </div>
          {active ? (
            <div className="grid grid-cols-2 gap-[6px]">
              <Btn className="h-[42px] text-[17px]" onClick={() => cmd(CMD.INSPECTION_RESTORE, {}, "全機器を復帰しました")}>全機器復帰</Btn>
              <Btn className="h-[42px] text-[17px]" warn onClick={() => cmd(CMD.INSPECTION_EXIT, {}, "検修モードを終了しました")}>検修終了</Btn>
            </div>
          ) : (
            <Btn className="h-[42px] text-[19px]" active disabled={t.speed >= 0.5} onClick={() => cmd(CMD.INSPECTION_ENTER, {}, "検修モードに切り替えました")}>検修モード開始</Btn>
          )}
        </Box>
        <div className="grid grid-cols-1 gap-[5px]">
          {INSPECTION_TESTS.map((x) => (
            <Btn
              key={x.id}
              className="h-[40px] text-[18px] text-left px-3"
              disabled={!active || !!running}
              active={running?.test === x.id}
              onClick={() => { setProgress([]); setView("test"); cmd(CMD.INSPECTION_TEST, { test: x.id }, `${x.name} 開始`); }}
            >
              {x.name}
            </Btn>
          ))}
          {running && <Btn className="h-[40px] text-[18px]" danger onClick={() => cmd(CMD.INSPECTION_ABORT, {}, "試験を中止しました")}>試験中止</Btn>}
        </div>
      </div>

      <div className="flex-1 flex flex-col gap-[8px] min-w-0">
        <div className="grid grid-cols-3 gap-[6px]">
          <Btn className="h-[34px] text-[17px]" active={view === "test"} onClick={() => setView("test")}>試験結果</Btn>
          <Btn className="h-[34px] text-[17px]" active={view === "hist"} onClick={() => { setView("hist"); loadHistory(); }}>故障・試験履歴</Btn>
          <Btn className="h-[34px] text-[17px]" active={view === "drill"} onClick={() => setView("drill")}>故障訓練</Btn>
        </div>
        <Box className="flex-1 min-h-0 overflow-auto p-3 flex flex-col">
          {view === "test" && (running ? (
            <div className="space-y-1 text-[17px]">
              <div style={{ color: R.cyan }}>実行中: {running.name} ({running.step}/{running.total})</div>
              {progress.filter((p) => p.test === running.test).map((p, i) => (
                <div key={i} style={{ color: R.white }}><span style={{ color: R.dim }}>{fmtClock(p.ts)}</span>　{p.text}</div>
              ))}
              <div className="tims-blink" style={{ color: R.yellow }}>■ 試験中</div>
            </div>
          ) : <ResultView result={results[0]} />)}

          {view === "hist" && (
            <>
              {history.length === 0 && <div className="m-auto text-[18px]" style={{ color: R.dim }}>履歴なし</div>}
              <div className="space-y-[2px]">
                {history.map((h, i) => (
                  <div key={i} className="flex gap-3 text-[15px]" style={{ borderBottom: `1px solid ${R.grid}`, color: R.white }}>
                    <span className="w-[150px]" style={{ color: R.dim }}>{new Date(h.raisedAt || h.at).toLocaleString("ja-JP", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                    {h.kind === "fault" ? (
                      <>
                        <span className="w-[60px]" style={{ color: R.red }}>{FAULT_CATALOG[h.code]?.code}</span>
                        <span className="flex-1">{FAULT_CATALOG[h.code]?.name}</span>
                        <span style={{ color: R.yellow }}>{h.car ? `${h.car}号車` : "全"}</span>
                        <span className="w-[90px] text-right" style={{ color: R.magenta }}>{h.resolution}</span>
                      </>
                    ) : (
                      <>
                        <span className="w-[60px]" style={{ color: R.cyan }}>試験</span>
                        <span className="flex-1">{h.name}</span>
                        <span className="w-[90px] text-right" style={{ color: h.pass ? R.magenta : R.red }}>{h.pass ? "良" : `否 ${h.ng}件`}</span>
                      </>
                    )}
                  </div>
                ))}
              </div>
              {active && (
                <Btn className="h-[38px] text-[17px] mt-auto" danger={confirmClear} onClick={async () => {
                  if (!confirmClear) { setConfirmClear(true); setTimeout(() => setConfirmClear(false), 3000); return; }
                  setConfirmClear(false);
                  await cmd(CMD.HISTORY_CLEAR, {}, "履歴を消去しました");
                  loadHistory();
                }}>
                  {confirmClear ? "もう一度押すと消去" : "履歴消去"}
                </Btn>
              )}
            </>
          )}

          {view === "drill" && (
            <div className="flex flex-col gap-3">
              <div className="grid grid-cols-2 gap-[5px]">
                {INJECTABLE_FAULTS.map((c) => (
                  <Btn key={c} className="h-[40px] text-[17px]" active={code === c} onClick={() => setCode(c)}>{FAULT_CATALOG[c].name}</Btn>
                ))}
              </div>
              <div className="flex gap-[4px] items-center">
                <span className="text-[15px] mr-1" style={{ color: R.cyan }}>号車</span>
                <Btn className="h-[38px] w-[56px] text-[16px]" active={car === 0} onClick={() => setCar(0)}>自動</Btn>
                {Array.from({ length: CAR_COUNT }, (_, i) => (
                  <Btn key={i} className="h-[38px] flex-1 text-[16px]" active={car === i + 1} onClick={() => setCar(i + 1)}>{i + 1}</Btn>
                ))}
              </div>
              <Btn className="h-[48px] text-[20px]" danger onClick={() => cmd(CMD.FAULT_INJECT, { code, car: car || null }, "故障を発生させました")}>故障発生</Btn>
            </div>
          )}
        </Box>
      </div>
    </div>
  );
}
