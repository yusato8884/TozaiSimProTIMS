// ─────────────────────────────────────────────────────────────────────────
// 車両機器モデル (TIMSが監視・制御する対象)
//
// React にも three.js にも依存しない純粋なモデル。シミュレーター本体と
// TIMS画面のデモモードの両方から使う。
//
//   const vs = createVehicleSystems();
//   tickVehicleSystems(vs, trainState, dtSimSeconds, ctx);  // 毎tick
//   vs.effects  → 力行率・力行禁止・強制非常などを物理演算に反映
// ─────────────────────────────────────────────────────────────────────────

import {
  FORMATION, EQUIPMENT, FAULT_CATALOG, BC_TABLE, BC_HOLD,
  MR_CP_ON, MR_CP_OFF, MR_LOW_TRIP, MR_LOW_RESET,
  LINE_VOLTAGE_NOMINAL, SIV_VOLTAGE_NOMINAL, TRAIN_TYPES, INJECTABLE_FAULTS, ERR,
} from "./protocol";

// 駅ごとの乗車率の目安 (中野→西船橋方向)。終点は全員降車。
const LOAD_PROFILE = [
  0.45, 0.55, 0.85, 0.95, 1.0, 1.1, 1.05, 1.0, 0.95, 0.85, 0.8, 0.75,
  0.7, 0.65, 0.6, 0.55, 0.5, 0.45, 0.4, 0.35, 0.3, 0.25, 0,
];
// 号車ごとの混み具合の偏り (階段付近が混む想定)
const CAR_BIAS = [0.85, 0.95, 1.05, 1.1, 1.0, 1.0, 1.1, 1.05, 0.95, 0.85];

const PERSISTENT_CHANCE = 0.35; // リセットしても復帰しない故障の確率
const LINE_RESTORE_SEC = 25;    // 架線停電からの自動復電までの時間

const r1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const jitter = (amp) => (Math.random() - 0.5) * 2 * amp;
const ease = (cur, target, dt, tau) => cur + (target - cur) * (1 - Math.exp(-dt / tau));

export function notchInfo(mascon) {
  if (!mascon || mascon === "N") return { p: 0, b: 0 };
  if (mascon === "EB") return { p: 0, b: 8 };
  if (mascon[0] === "P") return { p: parseInt(mascon.slice(1), 10) || 0, b: 0 };
  if (mascon[0] === "B") return { p: 0, b: parseInt(mascon.slice(1), 10) || 0 };
  return { p: 0, b: 0 };
}

export function createVehicleSystems() {
  return {
    simTime: 0,
    lineVoltage: LINE_VOLTAGE_NOMINAL,
    lineRestoreAt: 0,
    mr: 840,
    cpDemand: false,
    extension: false, // 延長給電中
    vvvf: EQUIPMENT.VVVF.map((u) => ({ ...u, cutout: false, mode: "off", freq: 0, current: 0 })),
    siv: EQUIPMENT.SIV.map((u) => ({ ...u, broken: false, status: "normal", voltage: SIV_VOLTAGE_NOMINAL, freq: 60 })),
    cp: EQUIPMENT.CP.map((u) => ({ ...u, cutout: false, status: "stop" })),
    panto: EQUIPMENT.PANTO.map((u) => ({ ...u, up: true })),
    cars: FORMATION.map((f, i) => ({
      car: f.car,
      type: f.type,
      capacity: f.capacity,
      passengers: Math.round(f.capacity * LOAD_PROFILE[0] * CAR_BIAS[i]),
      temp: 21,
      bc: BC_HOLD,
      brakeBroken: false,
      brakeCutout: false,
      doorCutout: false,
      door: "closed",
      hvac: { mode: "auto", setpoint: 22, action: "idle" },
      light: "on",
      lightActual: "on",
      powered: true,
    })),
    outsideTemp: 15,
    destination: { typeId: "local", destId: "nishifunabashi", trainNumber: "1201S" },
    facilities: { infoDisplay: true, ventFan: "auto", announce: true },
    faults: [],
    history: [],
    randomFaults: false,
    inspection: {
      active: false,
      running: null,   // 実行中の試験 (simEndpoint が管理)
      bcOverride: null,
      cpForce: null,
      gateUnit: null,
      lampTest: false,
    },
    effects: { powerFactor: 1, powerInhibit: false, forceEB: false, extraDecel: 0, speedRestriction: null },
    _seq: 0,
    _events: [],
    _loadStation: null,
    _loadTargets: null,
    _prevDoorsOpen: false,
  };
}

// ── 故障ヘルパー ─────────────────────────────────────────────────────────
export function findFault(vs, code, pred = () => true) {
  return vs.faults.find((f) => f.code === code && pred(f));
}

function pickUnit(list, car, unitId) {
  if (unitId) return list.find((u) => u.id === unitId) || null;
  if (car) return list.find((u) => u.car === car) || null;
  return list[Math.floor(Math.random() * list.length)];
}

// 故障を発生させる。戻り値: { ok, fault? , error? }
export function raiseFault(vs, code, { car = null, unit = null, persistent } = {}) {
  const def = FAULT_CATALOG[code];
  if (!def) return { ok: false, error: ERR.UNKNOWN_FAULT };

  let targetCar = null;
  let targetUnit = null;
  if (def.target === "vvvf" || def.target === "siv" || def.target === "cp") {
    const list = def.target === "vvvf" ? vs.vvvf : def.target === "siv" ? vs.siv : vs.cp;
    const u = pickUnit(list, car, unit);
    if (!u) return { ok: false, error: ERR.INVALID_ARGS };
    targetUnit = u.id;
    targetCar = u.car;
  } else if (def.target === "car") {
    targetCar = car || 1 + Math.floor(Math.random() * vs.cars.length);
    if (!vs.cars[targetCar - 1]) return { ok: false, error: ERR.INVALID_ARGS };
  }

  const dup = vs.faults.find((f) => f.code === code && f.car === targetCar && f.unit === targetUnit);
  if (dup) return { ok: true, fault: dup, duplicate: true };

  const fault = {
    id: `F${++vs._seq}`,
    code,
    car: targetCar,
    unit: targetUnit,
    raisedAt: Date.now(),
    simTime: r1(vs.simTime),
    persistent: persistent ?? Math.random() < PERSISTENT_CHANCE,
    acknowledged: false,
    attempts: [],
  };
  if (code === "LINE_LOSS") vs.lineRestoreAt = vs.simTime + LINE_RESTORE_SEC;
  vs.faults.push(fault);
  vs._events.push({ kind: "raised", fault });
  return { ok: true, fault };
}

export function clearFault(vs, fault, resolution) {
  const i = vs.faults.indexOf(fault);
  if (i < 0) return;
  vs.faults.splice(i, 1);
  const entry = {
    kind: "fault",
    code: fault.code,
    car: fault.car,
    unit: fault.unit,
    raisedAt: fault.raisedAt,
    clearedAt: Date.now(),
    resolution,
    attempts: fault.attempts,
  };
  vs.history.unshift(entry);
  if (vs.history.length > 200) vs.history.length = 200;
  vs._events.push({ kind: "cleared", fault, resolution });
}

export function raiseRandomFault(vs) {
  const pool = INJECTABLE_FAULTS.filter((c) => c !== "LINE_LOSS" && c !== "DOOR_FAIL");
  const code = pool[Math.floor(Math.random() * pool.length)];
  return raiseFault(vs, code);
}

// 応急処置。戻り値: { ok, cleared?, message, error? }
export function applyFaultAction(vs, faultId, action, train) {
  const fault = vs.faults.find((f) => f.id === faultId);
  if (!fault) return { ok: false, error: ERR.UNKNOWN_FAULT };
  const def = FAULT_CATALOG[fault.code];
  if (!def.actions.includes(action)) return { ok: false, error: ERR.INVALID_ARGS };

  const { p } = notchInfo(train?.mascon);
  const stopped = !train || (train.speed || 0) < 0.5;
  fault.attempts.push({ action, at: Date.now() });
  fault.acknowledged = true;

  const fail = (message) => ({ ok: true, cleared: false, message });
  const done = (resolution, message) => {
    clearFault(vs, fault, resolution);
    return { ok: true, cleared: true, message };
  };

  switch (fault.code) {
    case "VVVF_OC": {
      if (p > 0) return { ok: false, error: ERR.NOT_ALLOWED, message: "ノッチオフしてから扱ってください" };
      if (action === "reset") return fault.persistent ? fail("リセット不能: 再度過電流を検知しました") : done("リセット", "VVVFが復帰しました");
      const u = vs.vvvf.find((x) => x.id === fault.unit);
      if (u) u.cutout = true;
      return done("開放", `${fault.unit} を開放しました。力行性能が低下します`);
    }
    case "BRAKE_NR": {
      if (!stopped) return { ok: false, error: ERR.NOT_STOPPED };
      const c = vs.cars[fault.car - 1];
      c.brakeCutout = true;
      c.brakeBroken = true;
      return done("ブレーキ締切", `${fault.car}号車のブレーキを締め切りました。45km/h以下で運転してください`);
    }
    case "CP_FAIL": {
      if (action === "reset") return fault.persistent ? fail("CPが起動しません") : done("リセット", "CPが復帰しました");
      const u = vs.cp.find((x) => x.id === fault.unit);
      if (u) u.cutout = true;
      return done("開放", `${fault.unit} を開放しました`);
    }
    case "SIV_FAIL": {
      if (action === "reset") return fault.persistent ? fail("SIVが再起動しません") : done("リセット", "SIVが復帰しました");
      const other = vs.siv.find((x) => x.id !== fault.unit);
      const otherFaulted = other && (other.broken || findFault(vs, "SIV_FAIL", (f) => f.unit === other.id));
      if (!other || otherFaulted) return { ok: false, error: ERR.NOT_ALLOWED, message: "健全なSIVがありません" };
      const u = vs.siv.find((x) => x.id === fault.unit);
      if (u) u.broken = true;
      vs.extension = true;
      return done("延長給電", `${other.id} から全車へ延長給電を開始しました`);
    }
    case "LINE_LOSS": {
      if (vs.simTime < vs.lineRestoreAt) return fail("架線電圧が復帰していません");
      return done("リセット", "復電を確認しました");
    }
    case "DOOR_FAIL": {
      if (!stopped) return { ok: false, error: ERR.NOT_STOPPED };
      if (action === "doorRecycle") return fault.persistent ? fail("戸閉検知が得られません") : done("再開閉", "戸閉を確認しました");
      vs.cars[fault.car - 1].doorCutout = true;
      return done("ドア締切", `${fault.car}号車のドアを締め切りました`);
    }
    case "HVAC_FAIL":
      return fault.persistent ? fail("空調装置が復帰しません") : done("リセット", "空調装置が復帰しました");
    case "EMERG_CALL":
      return done("通話完了", "非常通報の対応を完了しました");
    default:
      return { ok: false, error: ERR.INVALID_ARGS };
  }
}

// 修理完了扱い: 開放・締切・延長給電・故障をすべて復帰 (検修モード用)
export function restoreAll(vs) {
  for (const f of [...vs.faults]) clearFault(vs, f, "検修復帰");
  vs.vvvf.forEach((u) => (u.cutout = false));
  vs.cp.forEach((u) => (u.cutout = false));
  vs.siv.forEach((u) => (u.broken = false));
  vs.panto.forEach((u) => (u.up = true));
  vs.cars.forEach((c) => {
    c.brakeBroken = false;
    c.brakeCutout = false;
    c.doorCutout = false;
  });
  vs.extension = false;
  vs.lineRestoreAt = 0;
}

// ── 毎tick の状態更新 ─────────────────────────────────────────────────
// train: シミュレーターの trainState
// dt   : シミュレーション時間の経過秒 (倍速考慮済み)
// ctx  : { stationIndex, atStation }
export function tickVehicleSystems(vs, train, dt, ctx = {}) {
  if (dt <= 0) dt = 0;
  vs.simTime += dt;
  const ins = vs.inspection;
  const speed = train.speed || 0;
  const moving = speed > 0.5;
  const doorsOpen = !!train.doorsOpen;
  const forceEB = !!findFault(vs, "MR_LOW");
  const { p, b } = notchInfo(forceEB ? "EB" : train.mascon);
  const type = TRAIN_TYPES.find((t) => t.id === vs.destination.typeId);

  // ── 架線・パンタグラフ ────────────────────────────────────────────
  const lineLossFault = findFault(vs, "LINE_LOSS");
  const energized = !(lineLossFault && vs.simTime < vs.lineRestoreAt);
  const pantoUp = vs.panto.some((x) => x.up);
  const activeVvvfCount = vs.vvvf.filter((u) => !u.cutout && !findFault(vs, "VVVF_OC", (f) => f.unit === u.id)).length;
  vs.lineVoltage = energized && pantoUp
    ? Math.round(LINE_VOLTAGE_NOMINAL + 20 - p * 12 * activeVvvfCount + jitter(6))
    : 0;
  const lineOk = vs.lineVoltage > 1000;
  const tractionOk = lineOk && !lineLossFault;

  // ── 補助電源 (SIV) ────────────────────────────────────────────────
  for (const s of vs.siv) {
    const faulted = s.broken || !!findFault(vs, "SIV_FAIL", (f) => f.unit === s.id);
    s.status = faulted ? "fault" : lineOk ? "normal" : "off";
    s.voltage = s.status === "normal" ? Math.round(SIV_VOLTAGE_NOMINAL + jitter(3)) : 0;
    s.freq = s.status === "normal" ? 60 : 0;
    s.extensionSource = vs.extension && s.status === "normal";
  }
  if (vs.extension && vs.siv.every((s) => !s.broken)) vs.extension = false;
  const sivFor = (car) => vs.siv.find((s) => s.feeds.includes(car));
  const isPowered = (car) => {
    const own = sivFor(car);
    if (own && own.voltage > 0) return true;
    return vs.extension && vs.siv.some((s) => s.voltage > 0);
  };

  // ── ドア ──────────────────────────────────────────────────────────
  let doorFaultUncut = false;
  for (const c of vs.cars) {
    const df = findFault(vs, "DOOR_FAIL", (f) => f.car === c.car);
    if (c.doorCutout) c.door = "cutout";
    else if (df) { c.door = "fault"; doorFaultUncut = true; }
    else c.door = doorsOpen ? "open" : "closed";
  }

  const powerInhibit = doorFaultUncut || ins.active || forceEB;

  // ── VVVF ──────────────────────────────────────────────────────────
  const avgLoad = vs.cars.reduce((a, c) => a + c.passengers / c.capacity, 0) / vs.cars.length;
  for (const u of vs.vvvf) {
    const faulted = !!findFault(vs, "VVVF_OC", (f) => f.unit === u.id);
    u.status = u.cutout ? "cutout" : faulted ? "fault" : "normal";
    const ok = u.status === "normal" && tractionOk;
    if (ins.gateUnit === u.id && ok) {
      u.mode = "test";
      u.freq = 5;
      u.current = Math.round(30 + jitter(2));
    } else if (ok && p > 0 && !powerInhibit) {
      u.mode = "power";
      u.freq = r1(speed * 1.32 + 2.2);
      u.current = Math.round((70 + p * 55) * (1 + avgLoad * 0.3) * (speed > 70 ? 0.8 : 1) + jitter(4));
    } else if (ok && b > 0 && b < 8 && speed > 8) {
      u.mode = "regen";
      u.freq = r1(Math.max(0, speed * 1.32 - 1.8));
      u.current = -Math.round(b * 38 * (1 + avgLoad * 0.3) + jitter(3));
    } else {
      u.mode = "off";
      u.freq = 0;
      u.current = 0;
    }
  }
  const usableUnits = tractionOk ? vs.vvvf.filter((u) => u.status === "normal").length : 0;
  const powerFactor = usableUnits / vs.vvvf.length;

  // ── ブレーキシリンダ圧力 ──────────────────────────────────────────
  let bcRise = 0;
  let brakeDragCars = 0;
  for (const c of vs.cars) {
    let base;
    if (ins.bcOverride != null) base = BC_TABLE[ins.bcOverride] ?? 0;
    else if (b > 0) base = BC_TABLE[b];
    else if (speed < 0.5 && p === 0) base = BC_HOLD;
    else base = 0;
    const loadRate = c.passengers / c.capacity;
    let target = base * (1 + 0.25 * clamp(loadRate, 0, 2));
    const unit = vs.vvvf.find((u) => u.drives.includes(c.car));
    if (unit && unit.mode === "regen" && ins.bcOverride == null) target *= 0.15; // 回生ブレンディング
    const stuck = !!findFault(vs, "BRAKE_NR", (f) => f.car === c.car);
    if (c.brakeCutout) target = 0;
    else if (stuck) { target = Math.max(target, 150); if (moving) brakeDragCars++; }
    const prev = c.bc;
    c.bc = ease(c.bc, target, dt, target > c.bc ? 0.5 : 0.9);
    if (c.bc > prev) bcRise += c.bc - prev;
  }

  // ── 元空気溜め・空気圧縮機 ────────────────────────────────────────
  vs.mr -= bcRise * 0.009 + 0.08 * dt;
  if (doorsOpen !== vs._prevDoorsOpen) vs.mr -= 6;
  if (vs.mr < MR_CP_ON) vs.cpDemand = true;
  if (vs.mr > MR_CP_OFF) vs.cpDemand = false;
  let running = 0;
  for (const u of vs.cp) {
    const faulted = !!findFault(vs, "CP_FAIL", (f) => f.unit === u.id);
    const sivPowered = isPowered(u.car);
    if (u.cutout) u.status = "cutout";
    else if (faulted) u.status = "fault";
    else if (!sivPowered) u.status = "stop";
    else if (ins.cpForce) u.status = ins.cpForce === u.id ? "run" : "stop";
    else u.status = vs.cpDemand ? "run" : "stop";
    if (u.status === "run") running++;
  }
  vs.mr = clamp(vs.mr + running * 4.5 * dt, 0, 950);
  const mrLow = findFault(vs, "MR_LOW");
  if (!mrLow && vs.mr < MR_LOW_TRIP) raiseFault(vs, "MR_LOW", { persistent: false });
  if (mrLow && vs.mr >= MR_LOW_RESET) clearFault(vs, mrLow, "自動復帰");

  // ── 乗客 (応荷重) ─────────────────────────────────────────────────
  const stationIndex = ctx.stationIndex ?? train.currentStationIndex ?? 0;
  if (ctx.atStation && doorsOpen) {
    if (vs._loadStation !== stationIndex) {
      vs._loadStation = stationIndex;
      const base = type && !type.passengers ? 0 : (LOAD_PROFILE[stationIndex] ?? 0.5);
      const noise = jitter(0.08);
      vs._loadTargets = vs.cars.map((c, i) =>
        Math.max(0, Math.round(c.capacity * Math.max(0, base + noise) * CAR_BIAS[i] * (1 + jitter(0.06))))
      );
    }
    vs.cars.forEach((c, i) => {
      const t = vs._loadTargets[i];
      const step = 4 * dt;
      if (Math.abs(t - c.passengers) <= step) c.passengers = t;
      else c.passengers += Math.sign(t - c.passengers) * step;
    });
  }
  if (!ctx.atStation && moving) vs._loadStation = null;

  // ── 車内温度・空調 / 照明 ─────────────────────────────────────────
  for (const c of vs.cars) {
    c.powered = isPowered(c.car);
    const hvacFault = !!findFault(vs, "HVAC_FAIL", (f) => f.car === c.car);
    const capacityFactor = vs.extension ? 0.5 : 1;
    const loadRate = c.passengers / c.capacity;
    let dT = 0.0009 * (vs.outsideTemp - c.temp) + 0.0035 * loadRate;
    if (doorsOpen && !c.doorCutout) dT += 0.012 * (vs.outsideTemp - c.temp);
    let action = "stop";
    if (hvacFault) action = "fault";
    else if (!c.powered) action = "nopower";
    else if (c.hvac.mode !== "off") {
      const sp = c.hvac.setpoint;
      const wantCool = (c.hvac.mode === "auto" || c.hvac.mode === "cool") && c.temp > sp + 0.3;
      const wantHeat = (c.hvac.mode === "auto" || c.hvac.mode === "heat") && c.temp < sp - 0.3;
      if (wantCool) { dT -= Math.min(0.03, 0.012 * (c.temp - sp)) * capacityFactor; action = "cool"; }
      else if (wantHeat) { dT += Math.min(0.03, 0.012 * (sp - c.temp)) * capacityFactor; action = "heat"; }
      else action = c.hvac.mode === "fan" ? "fan" : "idle";
    }
    c.hvac.action = action;
    c.temp = clamp(c.temp + dT * dt, -10, 45);
    c.lightActual = c.powered ? c.light : "emergency";
  }

  // ── ランダム故障 ──────────────────────────────────────────────────
  if (vs.randomFaults && dt > 0) {
    if (moving && Math.random() < dt / 240) raiseRandomFault(vs);
    if (vs._prevDoorsOpen && !doorsOpen && Math.random() < 0.06) raiseFault(vs, "DOOR_FAIL");
  }
  vs._prevDoorsOpen = doorsOpen;

  // ── 物理演算への影響 ──────────────────────────────────────────────
  const anyCutout = vs.cars.some((c) => c.brakeCutout);
  vs.effects = {
    powerFactor,
    powerInhibit,
    forceEB,
    extraDecel: brakeDragCars * 0.25,
    speedRestriction: anyCutout ? FAULT_CATALOG.BRAKE_NR.speedLimitAfterCutout : null,
  };
  return vs.effects;
}

export function drainEvents(vs) {
  const ev = vs._events;
  vs._events = [];
  return ev;
}
