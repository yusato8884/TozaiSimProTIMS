import { useEffect, useState } from "react";
import { CMD, ERR_TEXT, TRAIN_TYPES, DESTINATIONS, findType, findDest } from "../../lib/tims/protocol";
import { R, Box, Btn } from "./timsUi";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "S", "0", "K", "T", "M", "BS", "CLR"];

// 行先表示器風のプレビュー
function LedPreview({ typeId, destId, trainNumber }) {
  const t = findType(typeId);
  const d = findDest(destId);
  return (
    <div className="flex items-center gap-4 h-[56px] px-4" style={{ background: "#000", border: `2px solid ${R.grid}` }}>
      <span className="text-[30px] leading-none px-2" style={{ color: "#000", background: t.color }}>{t.short}</span>
      <span className="text-[36px] leading-none" style={{ color: R.orange, letterSpacing: "0.15em" }}>{d.name}</span>
      <span className="ml-auto text-[20px]" style={{ color: R.cyan }}>{trainNumber}</span>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════
// ④ 行先・種別設定 (「設定」を押すまで送信しない)
// ═════════════════════════════════════════════════════════════════════
export default function DestScreen({ s, request, toast }) {
  const cur = s?.destination;
  const [typeId, setTypeId] = useState(cur?.typeId || "local");
  const [destId, setDestId] = useState(cur?.destId || "nishifunabashi");
  const [num, setNum] = useState(cur?.trainNumber || "");
  const [busy, setBusy] = useState(false);
  const [synced, setSynced] = useState(false);

  useEffect(() => {
    if (!cur || synced) return;
    setTypeId(cur.typeId);
    setDestId(cur.destId);
    setNum(cur.trainNumber);
    setSynced(true);
  }, [cur, synced]);

  if (!s) return null;
  const dirty = typeId !== cur.typeId || destId !== cur.destId || num !== cur.trainNumber;

  const press = (k) => {
    if (k === "BS") setNum((n) => n.slice(0, -1));
    else if (k === "CLR") setNum("");
    else setNum((n) => (n.length >= 6 ? n : n + k));
  };

  const apply = async () => {
    if (!num) { toast("列車番号を入力してください", false); return; }
    setBusy(true);
    const res = await request(CMD.DEST_SET, { typeId, destId, trainNumber: num });
    setBusy(false);
    toast(res.ok ? "行先・種別を設定しました" : ERR_TEXT[res.error] || "設定できませんでした", res.ok);
  };

  return (
    <div className="h-full flex gap-[10px] px-[10px] pt-[14px] pb-[8px]">
      <div className="flex-1 flex flex-col gap-[14px]">
        <Box label="現在の表示" className="p-2 pt-3">
          <LedPreview typeId={cur.typeId} destId={cur.destId} trainNumber={cur.trainNumber} />
        </Box>
        <Box label="種別" className="p-2 pt-3 grid grid-cols-5 gap-[5px]">
          {TRAIN_TYPES.map((t) => (
            <Btn key={t.id} className="h-[46px] text-[19px]" active={typeId === t.id} onClick={() => setTypeId(t.id)}>{t.name}</Btn>
          ))}
        </Box>
        <Box label="行先" className="flex-1 p-2 pt-3 grid grid-cols-4 gap-[5px] content-start">
          {DESTINATIONS.map((d) => (
            <Btn key={d.id} className="h-[46px] text-[19px]" active={destId === d.id} onClick={() => setDestId(d.id)}>{d.name}</Btn>
          ))}
        </Box>
      </div>
      <div className="w-[300px] flex flex-col gap-[14px]">
        <Box label="列車番号" className="p-2 pt-3">
          <div className="h-[48px] mb-2 flex items-center justify-end px-3 text-[32px]" style={{ background: "#000", border: `1px solid ${R.grid}`, color: R.cyan }}>
            {num || <span style={{ color: R.dim }}>----</span>}
          </div>
          <div className="grid grid-cols-4 gap-[5px]">
            {KEYS.map((k) => (
              <Btn key={k} className="h-[42px] text-[20px]" warn={k === "CLR"} onClick={() => press(k)}>{k}</Btn>
            ))}
          </div>
        </Box>
        <Box label="設定内容" className="flex-1 p-2 pt-3 flex flex-col gap-2">
          <div className="text-[18px]" style={{ color: R.white }}>
            <span style={{ color: findType(typeId).color }}>{findType(typeId).name}</span>　{findDest(destId).name}行
          </div>
          <div className="text-[18px]" style={{ color: R.cyan }}>{num || "----"}</div>
          {dirty && <div className="text-[16px] tims-blink" style={{ color: R.yellow }}>未送信の変更あり</div>}
          <div className="mt-auto grid grid-cols-[1fr_1.6fr] gap-[6px]">
            <Btn className="h-[52px] text-[20px]" onClick={() => { setTypeId(cur.typeId); setDestId(cur.destId); setNum(cur.trainNumber); }}>戻す</Btn>
            <Btn className="h-[52px] text-[22px]" active disabled={busy || !dirty} onClick={apply}>設定</Btn>
          </div>
        </Box>
      </div>
    </div>
  );
}
