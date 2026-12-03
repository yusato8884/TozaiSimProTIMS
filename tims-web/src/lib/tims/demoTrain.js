// TIMS画面のデモモード用: ブリッジ無しで自動運転する仮想列車
// (各駅停車で中野→西船橋を自動で走り、終点で中野に戻る)
import { createTrainState, updatePhysics } from "../trainPhysics";
import { STATIONS, getATCLimit } from "../routeData";

const BRAKE_TABLE = [[1, 1.2], [2, 1.8], [3, 2.5], [4, 3.0], [5, 3.5], [6, 4.0], [7, 4.5]];
const DWELL_OPEN = 12;  // 秒 ドア開
const DWELL_CLOSED = 3; // 秒 閉扉→発車

export function createDemoTrain() {
  return {
    ...createTrainState(),
    gamePhase: "running",
    mascon: "B7",
    doorsOpen: false,
    demo: { phase: "dwell", t: DWELL_OPEN - 2 },
  };
}

export function stepDemoTrain(state, dt, effects = {}) {
  let s = { ...state, demo: { ...state.demo } };
  const next = STATIONS[s.nextStationIndex];

  if (s.demo.phase === "dwell") {
    s.demo.t += dt;
    s.mascon = "B7";
    s.doorsOpen = s.demo.t < DWELL_OPEN;
    if (s.demo.t >= DWELL_OPEN + DWELL_CLOSED && !effects.powerInhibit) {
      s.demo = { phase: "run", t: 0 };
      s.mascon = "P4";
      s.brakingStartTime = null;
    }
  } else {
    const dist = next.stopPosition - s.distance;
    const v = s.speed / 3.6;
    const reqKmhs = (v * v) / (2 * Math.max(dist, 0.5)) * 3.6;
    let notch = s.mascon;
    if (dist < 3 && s.speed < 4) notch = "B7";
    else if (reqKmhs > 2.2) {
      const hit = BRAKE_TABLE.find(([, d]) => d >= reqKmhs * 1.08) || BRAKE_TABLE[6];
      notch = `B${hit[0]}`;
    } else if (s.speed < s.atcLimit - 8) notch = "P4";
    else if (s.speed > s.atcLimit - 3) notch = "N";
    if (notch !== s.mascon) {
      s.mascon = notch;
      if (!notch.startsWith("B")) s.brakingStartTime = null;
    }
  }

  s = updatePhysics({ ...s, ...effects }, dt, getATCLimit);

  if (s.demo.phase === "run" && s.stopped && Math.abs(next.stopPosition - s.distance) < 20) {
    s.currentStationIndex = s.nextStationIndex;
    s.demo = { phase: "dwell", t: 0 };
    if (s.nextStationIndex >= STATIONS.length - 1) {
      // 終点 → 中野へ戻って繰り返し
      const fresh = createDemoTrain();
      fresh.demo = { phase: "dwell", t: 0 };
      return fresh;
    }
    s.nextStationIndex = s.nextStationIndex + 1;
  }
  return s;
}
