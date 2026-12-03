// ─────────────────────────────────────────────────────────────────────────
// シミュレーター側の TIMS エンドポイント
//
// 車両機器モデル・運転状況記録・検修試験を持ち、プロトコルに沿って
// メッセージを送受信する。通信手段 (WebSocket / デモ用ループバック) は
// send() を差し替えるだけで切り替えられる。
//
//   const ep = new TimsSimEndpoint({ getTrain, getContext, controls, send });
//   setInterval(() => ep.tick(0.1), 100);   // 10Hz
//   link.onMessage = (msg) => ep.handleMessage(msg);
//   ep.vs.effects → 物理演算へ
// ─────────────────────────────────────────────────────────────────────────

import {
  MSG, CMD, ERR, FAULT_CATALOG, INSPECTION_TESTS, BC_TABLE, TRAIN_TYPES, DESTINATIONS,
  HVAC_MODES, HVAC_SETPOINT_MIN, HVAC_SETPOINT_MAX, LIGHT_LEVELS, FACILITIES, FAULT_ACTIONS,
  SIV_VOLTAGE_NOMINAL, findType, findDest,
} from "./protocol";
import {
  createVehicleSystems, tickVehicleSystems, drainEvents, raiseFault, applyFaultAction,
  restoreAll, findFault,
} from "./vehicleSystems";
import { STATIONS } from "../routeData";

const HISTORY_KEY = "tozai_tims_history_v1";
const SETTINGS_KEY = "tozai_tims_vehicle_v1";
const MAX_SAMPLES = 3600; // 1Hz × 1時間
const MAX_EVENTS = 1000;
const SYSTEMS_EVERY = 5;  // 10Hz tick の 5回に1回 = 2Hz

const r1 = (v) => Math.round((v || 0) * 10) / 10;

export const localStorageAdapter = {
  load(key) {
    try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
  },
  save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ }
  },
};

export const memoryStorageAdapter = () => {
  const m = new Map();
  return { load: (k) => m.get(k) ?? null, save: (k, v) => m.set(k, v) };
};

const MASCON_TEXT = (m) => (m === "N" ? "N(切)" : m);

export class TimsSimEndpoint {
  constructor({ getTrain, getContext = () => ({}), controls = {}, send = () => {}, storage = localStorageAdapter }) {
    this.getTrain = getTrain;
    this.getContext = getContext;
    this.controls = controls;
    this.send = send;
    this.storage = storage;
    this.vs = createVehicleSystems();
    this.samples = [];
    this.events = [];
    this._tickCount = 0;
    this._sampleAcc = 0;
    this._prev = null;
    this._prevScores = 0;
    this._localListeners = new Set();

    const hist = storage.load(HISTORY_KEY);
    if (Array.isArray(hist)) this.vs.history = hist;
    const saved = storage.load(SETTINGS_KEY);
    if (saved) {
      if (saved.destination) this.vs.destination = { ...this.vs.destination, ...saved.destination };
      if (typeof saved.randomFaults === "boolean") this.vs.randomFaults = saved.randomFaults;
      if (typeof saved.outsideTemp === "number") this.vs.outsideTemp = saved.outsideTemp;
    }
  }

  // ── 公開API (シミュレーター画面からも使う) ─────────────────────────
  get effects() { return this.vs.effects; }

  subscribe(fn) {
    this._localListeners.add(fn);
    return () => this._localListeners.delete(fn);
  }

  setDestination(args, source = "シミュレーター") { return this._cmdDest(args, source); }
  setRandomFaults(enabled) { return this.handleCommand(CMD.RANDOM_FAULTS, { enabled }, "シミュレーター"); }
  injectFault(code, car) { return this.handleCommand(CMD.FAULT_INJECT, { code, car }, "シミュレーター"); }

  // ── 周期処理 ──────────────────────────────────────────────────────
  tick(realDt) {
    const train = this.getTrain();
    if (!train) return;
    const ctx = this.getContext() || {};
    const simDt = realDt * (ctx.speedMul || 1);

    tickVehicleSystems(this.vs, train, simDt, {
      stationIndex: train.currentStationIndex,
      atStation: !!ctx.atStation,
    });
    this._tickInspection(realDt);
    this._flushVehicleEvents();
    this._detectOperationEvents(train, ctx);

    // 運転状況の記録 (1Hz)
    this._sampleAcc += realDt;
    if (this._sampleAcc >= 1) {
      this._sampleAcc -= 1;
      const s = {
        t: Date.now(),
        e: r1(train.elapsedTime),
        d: Math.round(train.distance || 0),
        v: r1(train.speed),
        n: train.mascon,
        atc: train.atcLimit,
        st: train.currentStationIndex,
        mr: Math.round(this.vs.mr),
      };
      this.samples.push(s);
      if (this.samples.length > MAX_SAMPLES) this.samples.shift();
      this.send(MSG.RECORD_SAMPLE, s);
    }

    this.send(MSG.TELEMETRY, this.telemetry());
    if (++this._tickCount % SYSTEMS_EVERY === 0) {
      const sys = this.systems();
      this.send(MSG.SYSTEMS, sys);
      this._localListeners.forEach((fn) => fn(sys));
    }
  }

  // ── 受信処理 ──────────────────────────────────────────────────────
  handleMessage(msg) {
    if (!msg) return;
    if (msg.type === MSG.STATE_REQUEST) {
      this.send(MSG.STATE_FULL, this.fullState());
      return;
    }
    if (msg.type === MSG.CMD) {
      const { name, args } = msg.payload || {};
      let res;
      try {
        res = this.handleCommand(name, args || {}, "TIMS");
      } catch (e) {
        res = { ok: false, error: ERR.INVALID_ARGS, message: String(e?.message || e) };
      }
      this.send(MSG.ACK, res, { id: msg.id });
      // 状態変化をすぐ画面に反映させる
      this.send(MSG.SYSTEMS, this.systems());
    }
  }

  handleCommand(name, args = {}, source = "TIMS") {
    const vs = this.vs;
    const train = this.getTrain() || {};
    const stopped = (train.speed || 0) < 0.5;
    const carsOf = (cars) => (cars === "all" || cars == null
      ? vs.cars
      : (Array.isArray(cars) ? cars : [cars]).map((n) => vs.cars[n - 1]).filter(Boolean));

    switch (name) {
      case CMD.DEST_SET:
        return this._cmdDest(args, source);

      case CMD.HVAC_SET: {
        const targets = carsOf(args.cars);
        if (!targets.length) return { ok: false, error: ERR.INVALID_ARGS };
        if (args.mode != null && !HVAC_MODES.some((m) => m.id === args.mode)) return { ok: false, error: ERR.INVALID_ARGS };
        let sp = args.setpoint;
        if (sp != null) {
          sp = Number(sp);
          if (!Number.isFinite(sp)) return { ok: false, error: ERR.INVALID_ARGS };
          sp = Math.min(HVAC_SETPOINT_MAX, Math.max(HVAC_SETPOINT_MIN, Math.round(sp * 2) / 2));
        }
        targets.forEach((c) => {
          if (args.mode != null) c.hvac.mode = args.mode;
          if (sp != null) c.hvac.setpoint = sp;
        });
        const modeName = args.mode ? HVAC_MODES.find((m) => m.id === args.mode).name : "";
        this._event("hvac", `${source}: 空調 ${this._carsLabel(args.cars)} ${modeName}${sp != null ? ` ${sp}℃` : ""}`);
        return { ok: true };
      }

      case CMD.LIGHT_SET: {
        const targets = carsOf(args.cars);
        if (!targets.length || !LIGHT_LEVELS.some((l) => l.id === args.level)) return { ok: false, error: ERR.INVALID_ARGS };
        targets.forEach((c) => (c.light = args.level));
        this._event("light", `${source}: 客室照明 ${this._carsLabel(args.cars)} ${LIGHT_LEVELS.find((l) => l.id === args.level).name}`);
        return { ok: true };
      }

      case CMD.FACILITY_SET: {
        const def = FACILITIES.find((f) => f.key === args.key);
        if (!def || !def.values.includes(args.value)) return { ok: false, error: ERR.INVALID_ARGS };
        vs.facilities[args.key] = args.value;
        this._event("facility", `${source}: ${def.name} ${String(args.value)}`);
        return { ok: true };
      }

      case CMD.FAULT_ACK: {
        vs.faults.forEach((f) => {
          if (args.faultId === "all" || f.id === args.faultId) f.acknowledged = true;
        });
        return { ok: true };
      }

      case CMD.FAULT_ACTION: {
        const fault = vs.faults.find((f) => f.id === args.faultId);
        const res = applyFaultAction(vs, args.faultId, args.action, train);
        if (fault) {
          const def = FAULT_CATALOG[fault.code];
          const label = FAULT_ACTIONS[args.action]?.label || args.action;
          this._event("fault_action", `${source}: ${def.name}(${this._where(fault)}) ${label} → ${res.message || (res.ok ? "完了" : res.error)}`);
        }
        this._flushVehicleEvents();
        return res;
      }

      case CMD.FAULT_INJECT: {
        if (!FAULT_CATALOG[args.code] || FAULT_CATALOG[args.code].auto) return { ok: false, error: ERR.UNKNOWN_FAULT };
        const car = args.car != null ? Number(args.car) : null;
        const res = raiseFault(vs, args.code, { car, unit: args.unit || null });
        this._flushVehicleEvents();
        return res.ok ? { ok: true, result: { faultId: res.fault.id } } : res;
      }

      case CMD.INSPECTION_ENTER: {
        if (!stopped) return { ok: false, error: ERR.NOT_STOPPED };
        vs.inspection.active = true;
        this._event("inspection", `${source}: 検修モード 開始`);
        return { ok: true };
      }

      case CMD.INSPECTION_EXIT: {
        this._abortTest("検修モード終了");
        vs.inspection.active = false;
        this._event("inspection", `${source}: 検修モード 終了`);
        return { ok: true };
      }

      case CMD.INSPECTION_TEST:
        return this._startTest(args.test);

      case CMD.INSPECTION_ABORT:
        this._abortTest("中止");
        return { ok: true };

      case CMD.INSPECTION_RESTORE: {
        if (!vs.inspection.active) return { ok: false, error: ERR.NOT_IN_INSPECTION };
        restoreAll(vs);
        this._flushVehicleEvents();
        this._event("inspection", `${source}: 全機器 検修復帰`);
        return { ok: true };
      }

      case CMD.HISTORY_GET: {
        const limit = Math.min(200, Number(args.limit) || 100);
        return { ok: true, result: { history: vs.history.slice(0, limit) } };
      }

      case CMD.HISTORY_CLEAR: {
        if (!vs.inspection.active) return { ok: false, error: ERR.NOT_IN_INSPECTION };
        vs.history = [];
        this._saveHistory();
        return { ok: true };
      }

      case CMD.RECORD_QUERY: {
        const seconds = Math.min(MAX_SAMPLES, Number(args.seconds) || 600);
        const since = Date.now() - seconds * 1000;
        return {
          ok: true,
          result: {
            samples: this.samples.filter((s) => s.t >= since),
            events: this.events.filter((e) => e.t >= since).slice(-300),
            totalSamples: this.samples.length,
            totalEvents: this.events.length,
          },
        };
      }

      case CMD.RECORD_CLEAR:
        this.samples = [];
        this.events = [];
        return { ok: true };

      case CMD.RANDOM_FAULTS:
        vs.randomFaults = !!args.enabled;
        this._saveSettings();
        this._event("settings", `${source}: ランダム故障 ${vs.randomFaults ? "ON" : "OFF"}`);
        return { ok: true };

      case CMD.OUTSIDE_TEMP: {
        const v = Number(args.value);
        if (!Number.isFinite(v) || v < -10 || v > 40) return { ok: false, error: ERR.INVALID_ARGS };
        vs.outsideTemp = v;
        this._saveSettings();
        return { ok: true };
      }

      default:
        return { ok: false, error: ERR.UNKNOWN_CMD };
    }
  }

  // ── スナップショット ──────────────────────────────────────────────
  telemetry() {
    const t = this.getTrain() || {};
    const ctx = this.getContext() || {};
    const vs = this.vs;
    const cur = STATIONS[t.currentStationIndex] || STATIONS[0];
    const next = STATIONS[t.nextStationIndex] || STATIONS[STATIONS.length - 1];
    return {
      speed: r1(t.speed),
      accel: r1(t.acceleration),
      mascon: t.mascon || "N",
      effectiveMascon: vs.effects.forceEB ? "EB" : (t.mascon || "N"),
      atcLimit: t.atcLimit ?? 0,
      atcBraking: !!t.atcBraking,
      distance: Math.round(t.distance || 0),
      stopped: !!t.stopped,
      doorsOpen: !!t.doorsOpen,
      gamePhase: t.gamePhase || "waiting",
      appPhase: ctx.phase || null,
      mode: ctx.mode || "manual",
      speedMul: ctx.speedMul || 1,
      elapsedTime: r1(t.elapsedTime),
      station: {
        currentIndex: t.currentStationIndex ?? 0,
        currentName: cur.name,
        nextIndex: t.nextStationIndex ?? 1,
        nextName: next.name,
        nextNumber: next.stationNumber,
        distToNext: Math.round(next.stopPosition - (t.distance || 0)),
        scheduledArrival: next.scheduledArrival ?? null,
        atStation: !!ctx.atStation,
      },
      lineVoltage: vs.lineVoltage,
      mr: Math.round(vs.mr),
      bc: vs.cars.map((c) => Math.round(c.bc)),
      vvvf: vs.vvvf.map((u) => ({ id: u.id, mode: u.mode, freq: u.freq, current: u.current })),
      effects: {
        powerFactor: Math.round(vs.effects.powerFactor * 100) / 100,
        powerInhibit: vs.effects.powerInhibit,
        forceEB: vs.effects.forceEB,
        speedRestriction: vs.effects.speedRestriction,
      },
      lampTest: vs.inspection.lampTest,
    };
  }

  systems() {
    const vs = this.vs;
    const running = vs.inspection.running;
    return {
      cars: vs.cars.map((c) => ({
        car: c.car,
        type: c.type,
        door: c.door,
        bc: Math.round(c.bc),
        brakeCutout: c.brakeCutout,
        brakeFault: !!findFault(vs, "BRAKE_NR", (f) => f.car === c.car),
        passengers: Math.round(c.passengers),
        capacity: c.capacity,
        loadRate: Math.round((c.passengers / c.capacity) * 100),
        weight: Math.round(c.passengers * 0.055 * 10) / 10,
        temp: r1(c.temp),
        hvac: { ...c.hvac },
        light: c.light,
        lightActual: c.lightActual,
        powered: c.powered,
        faultCount: vs.faults.filter((f) => f.car === c.car).length,
      })),
      vvvf: vs.vvvf.map((u) => ({ id: u.id, car: u.car, drives: u.drives, status: u.status, mode: u.mode })),
      siv: vs.siv.map((s) => ({
        id: s.id, car: s.car, feeds: s.feeds, status: s.status, voltage: s.voltage, freq: s.freq,
        extensionSource: !!s.extensionSource, nominal: SIV_VOLTAGE_NOMINAL,
      })),
      cp: vs.cp.map((u) => ({ id: u.id, car: u.car, status: u.status })),
      panto: vs.panto.map((u) => ({ id: u.id, car: u.car, up: u.up })),
      extension: vs.extension,
      mr: Math.round(vs.mr),
      cpDemand: vs.cpDemand,
      lineVoltage: vs.lineVoltage,
      destination: { ...vs.destination },
      facilities: { ...vs.facilities },
      outsideTemp: vs.outsideTemp,
      randomFaults: vs.randomFaults,
      faults: vs.faults.map((f) => this._serializeFault(f)),
      inspection: {
        active: vs.inspection.active,
        running: running ? { test: running.test, name: running.name, step: running.idx, total: running.steps.length } : null,
        lampTest: vs.inspection.lampTest,
      },
      effects: { ...vs.effects },
    };
  }

  fullState() {
    return { telemetry: this.telemetry(), systems: this.systems() };
  }

  // ── 内部: 行先 ─────────────────────────────────────────────────────
  _cmdDest(args, source) {
    const d = this.vs.destination;
    if (args.typeId != null && !TRAIN_TYPES.some((t) => t.id === args.typeId)) return { ok: false, error: ERR.INVALID_ARGS };
    if (args.destId != null && !DESTINATIONS.some((x) => x.id === args.destId)) return { ok: false, error: ERR.INVALID_ARGS };
    if (args.trainNumber != null && !/^[0-9A-Za-z]{1,6}$/.test(String(args.trainNumber))) return { ok: false, error: ERR.INVALID_ARGS };
    if (args.typeId != null) d.typeId = args.typeId;
    if (args.destId != null) d.destId = args.destId;
    if (args.trainNumber != null) d.trainNumber = String(args.trainNumber).toUpperCase();
    this._saveSettings();
    this._event("dest", `${source}: 行先設定 ${d.trainNumber} ${findType(d.typeId).name} ${findDest(d.destId).name}行`);
    this.send(MSG.SYSTEMS, this.systems());
    return { ok: true, result: { destination: { ...d } } };
  }

  // ── 内部: 故障イベント → 送信・記録 ──────────────────────────────
  _flushVehicleEvents() {
    const evs = drainEvents(this.vs);
    if (!evs.length) return;
    for (const ev of evs) {
      const def = FAULT_CATALOG[ev.fault.code];
      if (ev.kind === "raised") {
        this.send(MSG.FAULT_RAISED, { fault: this._serializeFault(ev.fault) });
        this._event("fault", `故障発生 ${def.code} ${def.name} (${this._where(ev.fault)})`, { faultId: ev.fault.id, code: ev.fault.code });
      } else {
        this.send(MSG.FAULT_CLEARED, { fault: this._serializeFault(ev.fault), resolution: ev.resolution });
        this._event("fault", `故障復帰 ${def.code} ${def.name} (${this._where(ev.fault)}) 処置: ${ev.resolution}`, { faultId: ev.fault.id, code: ev.fault.code });
      }
    }
    this._saveHistory();
  }

  _serializeFault(f) {
    const def = FAULT_CATALOG[f.code];
    return {
      id: f.id, code: f.code, codeLabel: def.code, name: def.name, severity: def.severity,
      equipment: def.equipment, car: f.car, unit: f.unit, raisedAt: f.raisedAt,
      acknowledged: f.acknowledged, attempts: f.attempts.length, actions: def.actions,
    };
  }

  _where(f) {
    if (f.unit) return `${f.car}号車 ${f.unit}`;
    if (f.car) return `${f.car}号車`;
    return "全編成";
  }

  _carsLabel(cars) {
    if (cars === "all" || cars == null) return "全車";
    const arr = Array.isArray(cars) ? cars : [cars];
    return `${arr.join("・")}号車`;
  }

  // ── 内部: 運転操作の記録 (⑧) ──────────────────────────────────────
  _event(kind, text, data) {
    const t = this.getTrain() || {};
    const e = { t: Date.now(), e: r1(t.elapsedTime), d: Math.round(t.distance || 0), v: r1(t.speed), kind, text, ...(data ? { data } : {}) };
    this.events.push(e);
    if (this.events.length > MAX_EVENTS) this.events.shift();
    this.send(MSG.RECORD_EVENT, e);
  }

  _detectOperationEvents(train, ctx) {
    const p = this._prev;
    const cur = {
      mascon: train.mascon,
      doorsOpen: !!train.doorsOpen,
      atcBraking: !!train.atcBraking,
      gamePhase: train.gamePhase,
      station: train.currentStationIndex,
      forceEB: this.vs.effects.forceEB,
    };
    this._prev = cur;
    const scores = ctx.scores || [];
    if (!p) { this._prevScores = scores.length; return; }

    if (cur.mascon !== p.mascon) {
      this._event(cur.mascon === "EB" ? "eb" : "notch", cur.mascon === "EB" ? "非常ブレーキ扱い" : `ノッチ ${MASCON_TEXT(p.mascon)} → ${MASCON_TEXT(cur.mascon)}`);
    }
    if (cur.doorsOpen !== p.doorsOpen) this._event("door", cur.doorsOpen ? "ドア開" : "ドア閉");
    if (cur.atcBraking !== p.atcBraking) this._event("atc", cur.atcBraking ? "ATCブレーキ動作" : "ATCブレーキ緩解");
    if (cur.forceEB !== p.forceEB) this._event("eb", cur.forceEB ? "非常ブレーキ動作 (MR圧力低下)" : "非常ブレーキ解除");
    if (cur.gamePhase !== p.gamePhase) {
      const txt = { running: "運転開始", finished: "運転終了", waiting: "出発待ち" }[cur.gamePhase];
      if (txt) this._event("phase", txt);
    }
    if (scores.length > this._prevScores) {
      const s = scores[scores.length - 1];
      const st = STATIONS[s.stationIndex];
      const late = s.lateness > 0 ? `${s.lateness}秒遅れ` : s.lateness < 0 ? `${-s.lateness}秒早着` : "定時";
      this._event("arrival", `${st ? st.name : "?"} 停車 誤差${s.positionError}m ${late} ${s.totalScore}点`, { score: s });
    }
    this._prevScores = scores.length;
  }

  // ── 内部: 検修 単体動作試験 (⑦) ───────────────────────────────────
  _startTest(testId) {
    const vs = this.vs;
    if (!vs.inspection.active) return { ok: false, error: ERR.NOT_IN_INSPECTION };
    if (vs.inspection.running) return { ok: false, error: ERR.BUSY };
    const def = INSPECTION_TESTS.find((t) => t.id === testId);
    if (!def) return { ok: false, error: ERR.INVALID_ARGS };
    const steps = this._buildSteps(testId);
    vs.inspection.running = {
      test: testId, name: def.name, steps, idx: 0, t: 0, startedAt: Date.now(),
      items: [], table: null,
    };
    this._event("inspection", `試験開始: ${def.name}`);
    return { ok: true };
  }

  _abortTest(reason) {
    const run = this.vs.inspection.running;
    this._resetOverrides();
    if (!run) return;
    this.vs.inspection.running = null;
    this.send(MSG.INSPECTION_RESULT, {
      test: run.test, name: run.name, pass: false, aborted: true, reason,
      items: run.items, table: run.table, startedAt: run.startedAt, finishedAt: Date.now(),
    });
  }

  _resetOverrides() {
    const ins = this.vs.inspection;
    ins.bcOverride = null;
    ins.cpForce = null;
    ins.gateUnit = null;
    ins.lampTest = false;
    this.vs.panto.forEach((p) => (p.up = true));
  }

  _tickInspection(realDt) {
    const run = this.vs.inspection.running;
    if (!run) return;
    run.t += realDt;
    while (run.idx < run.steps.length && run.steps[run.idx].at <= run.t) {
      const step = run.steps[run.idx];
      run.idx++;
      step.run(run);
      if (!this.vs.inspection.running) return; // finish された
    }
  }

  _progress(run, text) {
    this.send(MSG.INSPECTION_PROGRESS, { test: run.test, name: run.name, text, step: run.idx, total: run.steps.length });
  }

  _finish(run) {
    this._resetOverrides();
    this.vs.inspection.running = null;
    const pass = run.items.every((i) => i.ok !== false) && (!run.table || run.table.rows.every((r) => r.ok !== false));
    const result = {
      test: run.test, name: run.name, pass, items: run.items, table: run.table,
      startedAt: run.startedAt, finishedAt: Date.now(),
    };
    this.send(MSG.INSPECTION_RESULT, result);
    const ng = run.items.filter((i) => i.ok === false).length + (run.table ? run.table.rows.filter((r) => r.ok === false).length : 0);
    this.vs.history.unshift({ kind: "inspection", test: run.test, name: run.name, pass, ng, at: Date.now() });
    if (this.vs.history.length > 200) this.vs.history.length = 200;
    this._saveHistory();
    this._event("inspection", `試験終了: ${run.name} ${pass ? "良" : `否 (${ng}件)`}`);
  }

  _buildSteps(testId) {
    const vs = this.vs;
    const ins = vs.inspection;
    const steps = [];
    const at = (sec, run) => steps.push({ at: sec, run });

    switch (testId) {
      case "door": {
        at(0, (r) => { this._progress(r, "全車 開扉指令"); this.controls.setDoors?.(true); });
        at(4.5, (r) => {
          vs.cars.forEach((c) => r.items.push(c.doorCutout
            ? { label: `${c.car}号車 開扉`, value: "締切中", ok: null, note: "ドア締切扱い中" }
            : { label: `${c.car}号車 開扉`, value: c.door === "open" ? "開" : "未開", ok: c.door === "open" }));
          this._progress(r, "開扉確認 → 全車 閉扉指令");
          this.controls.setDoors?.(false);
        });
        at(9, (r) => {
          vs.cars.forEach((c) => {
            if (c.doorCutout) return;
            r.items.push({ label: `${c.car}号車 戸閉検知`, value: c.door === "closed" ? "閉" : "検知なし", ok: c.door === "closed" });
          });
          this._finish(r);
        });
        break;
      }
      case "brake": {
        const seq = [1, 2, 3, 4, 5, 6, 7, 8, 0];
        const cols = seq.map((n) => (n === 8 ? "非常" : n === 0 ? "緩解" : `B${n}`));
        at(0, (r) => {
          r.table = {
            columns: cols,
            unit: "kPa",
            rows: vs.cars.map((c) => ({ label: `${c.car}号車`, cells: [], ok: true, note: c.brakeCutout ? "締切中" : "" })),
          };
          ins.bcOverride = 0; // いったん緩解してから段を上げていく
          this._progress(r, "緩解 (試験前)");
        });
        let T = 3;
        seq.forEach((n, i) => {
          const settle = n === 0 ? 4 : 1.5; // 緩解は排気に時間がかかる
          at(T, (r) => { ins.bcOverride = n; this._progress(r, `${cols[i]} 指令`); });
          at(T + settle, (r) => {
            vs.cars.forEach((c, ci) => {
              const row = r.table.rows[ci];
              const bc = Math.round(c.bc);
              row.cells.push(bc);
              if (c.brakeCutout) { row.ok = null; return; }
              const expected = BC_TABLE[n] * (1 + 0.25 * Math.min(2, c.passengers / c.capacity));
              const ok = n === 0 ? bc <= 12 : Math.abs(bc - expected) <= Math.max(12, expected * 0.1);
              if (!ok) row.ok = false;
            });
          });
          T += settle + 0.1;
        });
        at(T, (r) => this._finish(r));
        break;
      }
      case "cp": {
        let t = 0;
        vs.cp.forEach((u) => {
          let mr0 = 0;
          at(t, (r) => {
            vs.mr = Math.min(vs.mr, 790);
            ins.cpForce = u.id;
            mr0 = vs.mr;
            this._progress(r, `${u.id} 単独運転 (MR排気後)`);
          });
          at(t + 4, (r) => {
            const rise = vs.mr - mr0;
            const st = vs.cp.find((x) => x.id === u.id).status;
            r.items.push({
              label: `${u.id} (${u.car}号車)`,
              value: st === "cutout" ? "開放中" : `+${Math.round(rise)}kPa / 4秒`,
              ok: st === "run" && rise > 5,
              note: st === "fault" ? "起動せず" : "",
            });
            ins.cpForce = null;
          });
          t += 4.5;
        });
        at(t, (r) => this._finish(r));
        break;
      }
      case "siv": {
        vs.siv.forEach((s, i) => {
          at(i * 2, (r) => this._progress(r, `${s.id} 出力測定`));
          at(i * 2 + 1.5, (r) => r.items.push({
            label: `${s.id} (${s.car}号車)`,
            value: s.voltage ? `${s.voltage}V / ${s.freq}Hz` : "出力なし",
            expected: `${SIV_VOLTAGE_NOMINAL}V±15 / 60Hz`,
            ok: s.status === "normal" && Math.abs(s.voltage - SIV_VOLTAGE_NOMINAL) <= 15,
          }));
        });
        at(vs.siv.length * 2, (r) => this._finish(r));
        break;
      }
      case "vvvf": {
        vs.vvvf.forEach((u, i) => {
          at(i * 2, (r) => { ins.gateUnit = u.id; this._progress(r, `${u.id} ゲートスタート`); });
          at(i * 2 + 1.5, (r) => {
            r.items.push({
              label: `${u.id} (${u.car}号車)`,
              value: u.status === "cutout" ? "開放中" : u.mode === "test" ? `${u.current}A` : "応答なし",
              ok: u.mode === "test" && u.current > 20,
            });
            ins.gateUnit = null;
          });
        });
        at(vs.vvvf.length * 2, (r) => this._finish(r));
        break;
      }
      case "panto": {
        at(0, (r) => { vs.panto.forEach((p) => (p.up = false)); this._progress(r, "全パンタ 降下指令"); });
        at(2.5, (r) => {
          r.items.push({ label: "降下時 架線電圧", value: `${vs.lineVoltage}V`, expected: "0V", ok: vs.lineVoltage === 0 });
          vs.panto.forEach((p) => (p.up = true));
          this._progress(r, "全パンタ 上昇指令");
        });
        at(6, (r) => {
          r.items.push({ label: "上昇時 架線電圧", value: `${vs.lineVoltage}V`, expected: "1500V±100", ok: Math.abs(vs.lineVoltage - 1500) <= 100 });
          this._finish(r);
        });
        break;
      }
      case "lamp": {
        at(0, (r) => { ins.lampTest = true; this._progress(r, "全表示灯 点灯中 — 目視で確認してください"); });
        at(4, (r) => {
          r.items.push({ label: "表示灯 点灯", value: "目視確認", ok: true });
          this._finish(r);
        });
        break;
      }
      default:
        break;
    }
    return steps;
  }

  // ── 内部: 永続化 ──────────────────────────────────────────────────
  _saveHistory() { this.storage.save(HISTORY_KEY, this.vs.history.slice(0, 200)); }
  _saveSettings() {
    this.storage.save(SETTINGS_KEY, {
      destination: this.vs.destination,
      randomFaults: this.vs.randomFaults,
      outsideTemp: this.vs.outsideTemp,
    });
  }
}
