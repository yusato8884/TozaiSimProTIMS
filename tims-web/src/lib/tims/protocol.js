// ─────────────────────────────────────────────────────────────────────────
// TIMS 連携プロトコル定義 (Tozai Sim Pro ⇔ TIMS端末アプリ「pipo TIMS」)
//
// 構成:
//   [PCブラウザ: シミュレーター] ──ws://(タブレットのIP):8765/ws──┐ USBテザリング
//                                                               ├─ [泥タブ: pipo TIMS (APK)]
//                       アプリ内のTIMS画面 ──ws://127.0.0.1:8765/ws─┘   内蔵サーバーが中継
//
// メッセージはすべて JSON 1オブジェクト = 1 WebSocketテキストフレーム。
//   { v: 1, type: "telemetry", ts: 1732850000000, id?: "c12", payload: {...} }
//
// このファイルはシミュレーター側・TIMS画面・APKの中継サーバーの仕様書を兼ねる。
// (APK側の実装: pipo-tims/app/src/main/java/jp/pipocorp/tims/server/Relay.kt)
// ─────────────────────────────────────────────────────────────────────────

export const PROTOCOL_VERSION = 1;
export const DEFAULT_BRIDGE_PORT = 8765;
// 接続先は localhost 固定。PCで adb forward tcp:8765 tcp:8765 (tims-adb.bat) を実行すると、
// PCの localhost:8765 がUSB経由でタブレットの pipo TIMS につながる。
// (USBテザリングのIPはつなぎ直すたびに変わるため、IP直指定は使わない)
export const DEFAULT_SIM_BRIDGE_URL = `ws://localhost:${DEFAULT_BRIDGE_PORT}/ws`;
// 以前の初期値 (保存されていたら上の固定値に置き換える)
export const LEGACY_SIM_BRIDGE_URLS = ["ws://192.168.42.129:8765/ws", "ws://192.168.138.122:8765/ws", "ws://192.168.119.213:8765/ws"];

export const ROLES = { SIM: "sim", TIMS: "tims", BRIDGE: "bridge" };

// ── メッセージ種別 ─────────────────────────────────────────────────────
export const MSG = {
  // 接続管理 (クライアント ⇔ ブリッジ)
  HELLO: "hello",             // C→B { role, name, protocol }
  WELCOME: "welcome",         // B→C { clientId, protocol, peers }
  PEERS: "peers",             // B→全 { sim: bool, tims: number }
  ERROR: "error",             // B→C { code, message }

  // 状態配信 (シミュレーター → TIMS)
  STATE_REQUEST: "state.request", // T→S 全状態の再送要求
  STATE_FULL: "state.full",       // S→T { telemetry, systems }
  TELEMETRY: "telemetry",         // S→T 10Hz 走行系の高速データ
  SYSTEMS: "systems",             // S→T 2Hz 機器・車内状態

  // コマンド (TIMS → シミュレーター) と応答
  CMD: "cmd",                 // T→S { name, args }   ※id必須
  ACK: "ack",                 // S→T { ok, result?, error? } ※同じidで返す

  // イベント (シミュレーター → TIMS)
  FAULT_RAISED: "fault.raised",
  FAULT_CLEARED: "fault.cleared",
  INSPECTION_PROGRESS: "inspection.progress",
  INSPECTION_RESULT: "inspection.result",
  RECORD_SAMPLE: "record.sample",   // 1Hz 運転状況記録 (ブリッジがファイル保存)
  RECORD_EVENT: "record.event",     // 操作・事象の記録 (ブリッジがファイル保存)
};

// ── コマンド名 (MSG.CMD の payload.name) ──────────────────────────────
export const CMD = {
  DEST_SET: "dest.set",               // ④ { typeId?, destId?, trainNumber? }
  HVAC_SET: "hvac.set",               // ⑤ { cars: "all"|number[], mode?, setpoint? }
  LIGHT_SET: "light.set",             // ⑥ { cars: "all"|number[], level: "on"|"dim"|"off" }
  FACILITY_SET: "facility.set",       // ⑥ { key, value }
  FAULT_ACK: "fault.ack",             // ② { faultId | "all" }
  FAULT_ACTION: "fault.action",       // ② { faultId, action }
  FAULT_INJECT: "fault.inject",       // ⑦ 故障訓練 { code, car? }
  INSPECTION_ENTER: "inspection.enter", // ⑦
  INSPECTION_EXIT: "inspection.exit",   // ⑦
  INSPECTION_TEST: "inspection.test",   // ⑦ { test }
  INSPECTION_ABORT: "inspection.abort", // ⑦
  INSPECTION_RESTORE: "inspection.restore", // ⑦ 開放・締切・延長給電を全て復帰 (修理完了扱い)
  HISTORY_GET: "history.get",         // ⑦ { limit? } → 故障・試験履歴
  HISTORY_CLEAR: "history.clear",     // ⑦
  RECORD_QUERY: "record.query",       // ⑧ { seconds? } → { samples, events }
  RECORD_CLEAR: "record.clear",       // ⑧
  RANDOM_FAULTS: "settings.randomFaults", // { enabled }
  OUTSIDE_TEMP: "settings.outsideTemp",   // { value }
};

export const ERR = {
  INVALID_ARGS: "INVALID_ARGS",
  UNKNOWN_CMD: "UNKNOWN_CMD",
  UNKNOWN_FAULT: "UNKNOWN_FAULT",
  NOT_STOPPED: "NOT_STOPPED",
  NOT_IN_INSPECTION: "NOT_IN_INSPECTION",
  BUSY: "BUSY",
  SIM_OFFLINE: "SIM_OFFLINE",
  TIMEOUT: "TIMEOUT",
  NOT_ALLOWED: "NOT_ALLOWED",
};

export const ERR_TEXT = {
  INVALID_ARGS: "指令の内容が不正です",
  UNKNOWN_CMD: "未対応の指令です",
  UNKNOWN_FAULT: "該当する故障がありません",
  NOT_STOPPED: "停車中のみ扱えます",
  NOT_IN_INSPECTION: "検修モード中のみ扱えます",
  BUSY: "試験実行中です",
  SIM_OFFLINE: "シミュレーターが接続されていません",
  TIMEOUT: "応答がありません",
  NOT_ALLOWED: "この状態では扱えません",
};

// ── メッセージ生成・解析 ────────────────────────────────────────────────
export function makeMessage(type, payload = {}, extra = {}) {
  return { v: PROTOCOL_VERSION, type, ts: Date.now(), ...extra, payload };
}

export function encode(type, payload, extra) {
  return JSON.stringify(makeMessage(type, payload, extra));
}

export function parseMessage(raw) {
  try {
    const m = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!m || typeof m !== "object" || typeof m.type !== "string") return null;
    if (m.payload == null) m.payload = {};
    return m;
  } catch {
    return null;
  }
}

// ── 編成 (簡略化したモデル編成: 10両 6M4T。実車に合わせて自由に書き換え可) ──
// capacity = 定員 (乗車率100%の人数)
export const FORMATION = [
  { car: 1, type: "CT1", capacity: 136 },
  { car: 2, type: "M1", capacity: 152 },
  { car: 3, type: "M2", capacity: 152 },
  { car: 4, type: "T", capacity: 152 },
  { car: 5, type: "M1", capacity: 152 },
  { car: 6, type: "M2", capacity: 152 },
  { car: 7, type: "T", capacity: 152 },
  { car: 8, type: "M1", capacity: 152 },
  { car: 9, type: "M2", capacity: 152 },
  { car: 10, type: "CT2", capacity: 136 },
];
export const CAR_COUNT = FORMATION.length;

// 主要機器の搭載位置
export const EQUIPMENT = {
  VVVF: [
    { id: "VVVF1", car: 2, drives: [2, 3] },
    { id: "VVVF2", car: 5, drives: [5, 6] },
    { id: "VVVF3", car: 8, drives: [8, 9] },
  ],
  SIV: [
    { id: "SIV1", car: 3, feeds: [1, 2, 3, 4, 5] },
    { id: "SIV2", car: 9, feeds: [6, 7, 8, 9, 10] },
  ],
  CP: [
    { id: "CP1", car: 3, siv: "SIV1" },
    { id: "CP2", car: 9, siv: "SIV2" },
  ],
  PANTO: [
    { id: "PT1", car: 2 },
    { id: "PT2", car: 5 },
    { id: "PT3", car: 8 },
  ],
};

export function unitsOnCar(car) {
  const out = [];
  for (const kind of Object.keys(EQUIPMENT)) {
    for (const u of EQUIPMENT[kind]) if (u.car === car) out.push({ kind, ...u });
  }
  return out;
}

// ── 種別・行先 (④) ─────────────────────────────────────────────────────
export const TRAIN_TYPES = [
  { id: "local", name: "各駅停車", short: "各停", color: "#e5e7eb", passengers: true },
  { id: "rapid", name: "快速", short: "快速", color: "#fb923c", passengers: true },
  { id: "commuter_rapid", name: "通勤快速", short: "通快", color: "#f87171", passengers: true },
  { id: "out_of_service", name: "回送", short: "回送", color: "#9ca3af", passengers: false },
  { id: "test_run", name: "試運転", short: "試運", color: "#c4b5fd", passengers: false },
];

// stopAt: シミュレーターで運転を終える駅 (routeData の駅ID)。
//   直通先 (津田沼・東葉勝田台) は西船橋、深川検車区は東陽町で終了。
//   中野・三鷹は逆方向なので null (西船橋まで走る)。
export const DESTINATIONS = [
  { id: "nishifunabashi", name: "西船橋", nameEn: "Nishi-funabashi", stopAt: "nishifunabashi" },
  { id: "nakano", name: "中野", nameEn: "Nakano", stopAt: null },
  { id: "mitaka", name: "三鷹", nameEn: "Mitaka", stopAt: null },
  { id: "tsudanuma", name: "津田沼", nameEn: "Tsudanuma", stopAt: "nishifunabashi" },
  { id: "toyokatsutadai", name: "東葉勝田台", nameEn: "Toyo-Katsutadai", stopAt: "nishifunabashi" },
  { id: "myoden", name: "妙典", nameEn: "Myoden", stopAt: "myoden" },
  { id: "toyocho", name: "東陽町", nameEn: "Toyocho", stopAt: "toyocho" },
  { id: "kudanshita", name: "九段下", nameEn: "Kudanshita", stopAt: "kudanshita" },
  { id: "takadanobaba", name: "高田馬場", nameEn: "Takadanobaba", stopAt: "takadanobaba" },
  { id: "kasai", name: "葛西", nameEn: "Kasai", stopAt: "kasai" },
  { id: "depot", name: "深川検車区", nameEn: "Fukagawa Depot", stopAt: "toyocho" },
];

export const findType = (id) => TRAIN_TYPES.find((t) => t.id === id) || TRAIN_TYPES[0];
export const findDest = (id) => DESTINATIONS.find((d) => d.id === id) || DESTINATIONS[0];

// ── 空調・照明 (⑤⑥) ───────────────────────────────────────────────────
export const HVAC_MODES = [
  { id: "auto", name: "自動" },
  { id: "cool", name: "冷房" },
  { id: "heat", name: "暖房" },
  { id: "fan", name: "送風" },
  { id: "off", name: "停止" },
];
export const HVAC_SETPOINT_MIN = 18;
export const HVAC_SETPOINT_MAX = 28;

export const LIGHT_LEVELS = [
  { id: "on", name: "点灯" },
  { id: "dim", name: "減光" },
  { id: "off", name: "消灯" },
];

export const FACILITIES = [
  { key: "infoDisplay", name: "車内案内表示器", values: [true, false] },
  { key: "ventFan", name: "換気扇", values: ["auto", "on", "off"] },
  { key: "announce", name: "自動放送", values: [true, false] },
];

// ── 故障 (②) ──────────────────────────────────────────────────────────
export const SEVERITY = {
  major: { name: "重故障", color: "#ef4444" },
  minor: { name: "軽故障", color: "#f59e0b" },
  info: { name: "情報", color: "#38bdf8" },
};

// 応急処置ボタン
export const FAULT_ACTIONS = {
  reset: { label: "リセット" },
  cutout: { label: "開放" },
  extension: { label: "延長給電" },
  brakeCutout: { label: "ブレーキ締切" },
  doorRecycle: { label: "再開閉" },
  doorCutout: { label: "ドア締切" },
  callDone: { label: "通話完了" },
};

// target: どの単位で発生するか ("vvvf" | "siv" | "cp" | "car" | "train")
export const FAULT_CATALOG = {
  VVVF_OC: {
    code: "E101", name: "VVVF過電流", equipment: "VVVF", severity: "major", target: "vvvf",
    description: "主回路の過電流を検知し、VVVFインバータがゲート停止しました。該当ユニットの力行・回生ブレーキが使用できません。",
    guidance: [
      "主幹制御器を「N」または「B」位置にする",
      "TIMSの「リセット」を扱う",
      "復帰しない場合は「開放」を扱い、残りのユニットで運転を継続する",
      "運輸指令に号車・故障内容・処置を報告する",
    ],
    actions: ["reset", "cutout"],
  },
  BRAKE_NR: {
    code: "E201", name: "ブレーキ不緩解", equipment: "ブレーキ", severity: "major", target: "car",
    description: "ブレーキを緩めても該当号車のブレーキシリンダ圧力が下がりません。引きずりにより減速・発熱のおそれがあります。",
    guidance: [
      "列車を停止させる",
      "TIMSの機器画面で該当号車のBC圧力を確認する",
      "「ブレーキ締切」を扱い、該当号車のブレーキを締め切る",
      "締切後は速度制限(45km/h以下)で運転し、指令に報告する",
    ],
    actions: ["brakeCutout"],
    speedLimitAfterCutout: 45,
  },
  CP_FAIL: {
    code: "E301", name: "空気圧縮機 故障", equipment: "CP", severity: "minor", target: "cp",
    description: "空気圧縮機(CP)が起動しません。もう一方のCPで元空気溜め圧力を維持します。",
    guidance: [
      "TIMSで元空気溜め(MR)圧力を確認する",
      "「リセット」を扱う",
      "復帰しない場合は「開放」を扱い、MR圧力の推移に注意して運転を継続する",
    ],
    actions: ["reset", "cutout"],
  },
  MR_LOW: {
    code: "E302", name: "MR圧力低下", equipment: "ブレーキ", severity: "major", target: "train",
    description: "元空気溜め圧力が規定値(600kPa)を下回ったため、非常ブレーキが動作しました。",
    guidance: [
      "主幹制御器を非常位置にする",
      "TIMSでCPの稼働状態を確認する",
      "MR圧力が700kPa以上に回復するまで待つ (自動復帰)",
      "指令に報告し、指示を受ける",
    ],
    actions: [],
    auto: true,
  },
  SIV_FAIL: {
    code: "E401", name: "補助電源装置 故障", equipment: "SIV", severity: "major", target: "siv",
    description: "補助電源装置(SIV)が停止しました。給電区分の空調・照明が停止し、非常灯に切り替わっています。",
    guidance: [
      "TIMSで該当SIVと給電区分の号車を確認する",
      "「リセット」を扱う",
      "復帰しない場合は「延長給電」を扱い、健全なSIVから全車へ給電する",
      "延長給電中は空調能力が低下する旨を車内放送で案内する",
    ],
    actions: ["reset", "extension"],
  },
  LINE_LOSS: {
    code: "E501", name: "架線停電", equipment: "パンタグラフ", severity: "major", target: "train",
    description: "架線電圧が検出されません。力行・補助電源が使用できません。",
    guidance: [
      "ノッチオフし、惰行または停止する",
      "運輸指令に停電の有無を確認する",
      "復電(架線電圧1500V)を確認したら「リセット」を扱う",
    ],
    actions: ["reset"],
  },
  DOOR_FAIL: {
    code: "E601", name: "戸閉不良", equipment: "ドア", severity: "major", target: "car",
    description: "該当号車の戸閉め検知が得られません。戸閉連動により力行できません。",
    guidance: [
      "TIMSで該当号車・ドアを確認する",
      "「再開閉」を扱い、挟まり物がないか確認する",
      "復帰しない場合は車掌と連絡のうえ「ドア締切」を扱う",
      "締切扱いを指令に報告する",
    ],
    actions: ["doorRecycle", "doorCutout"],
  },
  HVAC_FAIL: {
    code: "E701", name: "空調装置 故障", equipment: "空調", severity: "minor", target: "car",
    description: "該当号車の空調装置が停止しました。",
    guidance: [
      "「リセット」を扱う",
      "復帰しない場合は他号車への移動を車内放送で案内する",
    ],
    actions: ["reset"],
  },
  EMERG_CALL: {
    code: "E801", name: "非常通報", equipment: "車内", severity: "major", target: "car",
    description: "該当号車で非常通報器が扱われました。",
    guidance: [
      "非常通報器で乗客と通話し、状況を確認する",
      "急病人・トラブルの場合は次駅に停車し、駅係員の手配を指令に依頼する",
      "トンネル・橋梁上では原則として停止せず次駅まで運転する",
      "対応後「通話完了」を扱う",
    ],
    actions: ["callDone"],
  },
};

// 故障訓練で選べる故障 (MR_LOW は自動発生のみ)
export const INJECTABLE_FAULTS = Object.keys(FAULT_CATALOG).filter((k) => !FAULT_CATALOG[k].auto);

// ── 検修 (⑦) 単体動作試験 ──────────────────────────────────────────────
export const INSPECTION_TESTS = [
  { id: "door", name: "ドア開閉試験", desc: "全車のドアを開閉し、開扉・戸閉検知を確認" },
  { id: "brake", name: "ブレーキ試験", desc: "B1〜B7・非常・緩解の各段でBC圧力を確認" },
  { id: "cp", name: "CP動作試験", desc: "各CPを単独運転させMR圧力上昇を確認" },
  { id: "siv", name: "SIV出力試験", desc: "各SIVの出力電圧・周波数を確認" },
  { id: "vvvf", name: "VVVFゲート試験", desc: "各VVVFのゲート起動・出力電流を確認" },
  { id: "panto", name: "パンタ昇降試験", desc: "パンタグラフを降下・上昇させ架線電圧を確認" },
  { id: "lamp", name: "表示灯試験", desc: "TIMS画面の全表示灯を点灯させ確認" },
];

// ── 定数 ──────────────────────────────────────────────────────────────
export const LINE_VOLTAGE_NOMINAL = 1500; // V
export const SIV_VOLTAGE_NOMINAL = 440;   // V AC
export const MR_CP_ON = 780;   // kPa CP起動
export const MR_CP_OFF = 880;  // kPa CP停止
export const MR_LOW_TRIP = 600;
export const MR_LOW_RESET = 700;
// ブレーキノッチごとのBC圧力 (空車時, kPa)
export const BC_TABLE = { 0: 0, 1: 45, 2: 85, 3: 125, 4: 165, 5: 205, 6: 245, 7: 290, 8: 340 };
export const BC_HOLD = 120; // 停車ブレーキ
