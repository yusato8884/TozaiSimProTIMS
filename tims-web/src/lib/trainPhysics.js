// Train Physics Engine for Tokyo Metro 05 Series (Tozai Line)
// Realistic physics with acceleration, braking, friction, and CS-ATC

// Train specifications (based on Tokyo Metro 05 series)
const TRAIN_SPECS = {
  mass: 300000, // kg (10-car formation, approximately)
  maxSpeed: 100, // km/h
  
  // Power notch acceleration rates (km/h/s)
  powerAcceleration: {
    1: 1.5,
    2: 2.2,
    3: 2.8,
    4: 3.3,
  },
  
  // Brake notch deceleration rates (km/h/s)
  brakeDeceleration: {
    1: 1.2,
    2: 1.8,
    3: 2.5,
    4: 3.0,
    5: 3.5,
    6: 4.0,
    7: 4.5, // Full service brake
    EB: 5.0, // Emergency brake
  },
  
  // Brake response delay (seconds) - time for brakes to fully engage
  brakeResponseTime: 0.8,
  
  // Rolling resistance coefficient
  rollingResistance: 0.002,
  
  // Aerodynamic drag coefficient (simplified)
  aeroDragCoeff: 0.00004,
  
  // Gravity acceleration
  gravity: 9.81,
};

export const MASCON_STATES = {
  EB: "EB",    // Emergency Brake
  B7: "B7",
  B6: "B6",
  B5: "B5",
  B4: "B4",
  B3: "B3",
  B2: "B2",
  B1: "B1",
  N: "N",      // Neutral
  P1: "P1",
  P2: "P2",
  P3: "P3",
  P4: "P4",
};

export const MASCON_ORDER = [
  "EB", "B7", "B6", "B5", "B4", "B3", "B2", "B1",
  "N",
  "P1", "P2", "P3", "P4",
];

export function createTrainState() {
  return {
    speed: 0,            // km/h
    distance: 0,         // meters from start
    acceleration: 0,     // km/h/s
    mascon: "N",         // current mascon position
    atcLimit: 25,        // current ATC limit km/h
    atcBraking: false,   // whether ATC is applying brakes
    brakeEfficiency: 0,  // 0-1, ramps up during brake response time
    brakingStartTime: null,
    doorsOpen: false,
    stopped: true,
    currentStationIndex: 0,
    nextStationIndex: 1,
    elapsedTime: 0,      // seconds since departure
    gamePhase: "waiting", // waiting, running, arriving, stopped_at_station, finished
    scores: [],
    totalScore: 0,
  };
}

export function getMasconIndex(mascon) {
  return MASCON_ORDER.indexOf(mascon);
}

export function getPowerNotch(mascon) {
  if (mascon.startsWith("P")) return parseInt(mascon[1]);
  return 0;
}

export function getBrakeNotch(mascon) {
  if (mascon === "EB") return "EB";
  if (mascon.startsWith("B")) return parseInt(mascon[1]);
  return 0;
}

export function isBraking(mascon) {
  return mascon.startsWith("B") || mascon === "EB";
}

export function isPowering(mascon) {
  return mascon.startsWith("P");
}

// Calculate resistance force (simplified Davis equation)
function calculateResistance(speedKmh) {
  const speedMs = speedKmh / 3.6;
  // Rolling resistance + aerodynamic drag
  const rollingForce = TRAIN_SPECS.rollingResistance * TRAIN_SPECS.mass * TRAIN_SPECS.gravity;
  const aeroForce = TRAIN_SPECS.aeroDragCoeff * speedMs * speedMs * TRAIN_SPECS.mass;
  // Convert total force to deceleration in km/h/s
  const totalForceN = rollingForce + aeroForce;
  const decelerationMs2 = totalForceN / TRAIN_SPECS.mass;
  return decelerationMs2 * 3.6; // Convert to km/h/s
}

// Main physics update function - called every frame
export function updatePhysics(state, dt, getATCLimit) {
  if (state.gamePhase === "waiting" || state.gamePhase === "finished") {
    return state;
  }

  const newState = { ...state };
  newState.elapsedTime += dt;

  // Get current ATC limit
  newState.atcLimit = getATCLimit(newState.distance);

  // Check if ATC should apply brakes
  if (newState.speed > newState.atcLimit + 1) {
    newState.atcBraking = true;
  } else if (newState.speed <= newState.atcLimit) {
    newState.atcBraking = false;
  }

  // TIMS車両モデルからの影響 (src/lib/tims/vehicleSystems.js)
  //   forceEB     : MR圧力低下などで非常ブレーキが強制動作
  //   powerFactor : 使用可能なVVVFユニットの割合 (0〜1)
  //   powerInhibit: 戸閉連動・検修モードなどで力行禁止
  //   extraDecel  : ブレーキ不緩解による引きずり (km/h/s)
  const mascon = newState.forceEB ? "EB" : newState.mascon;

  // Calculate acceleration/deceleration
  let netAcceleration = 0;

  if (newState.atcBraking) {
    // ATC applies full service brake (B7)
    const brakeDecel = TRAIN_SPECS.brakeDeceleration[7];
    netAcceleration = -brakeDecel;
  } else if (isPowering(mascon)) {
    const notch = getPowerNotch(mascon);
    let accel = TRAIN_SPECS.powerAcceleration[notch];
    accel *= newState.powerInhibit ? 0 : (newState.powerFactor ?? 1);
    
    // Reduce acceleration as speed approaches max
    const speedRatio = newState.speed / TRAIN_SPECS.maxSpeed;
    if (speedRatio > 0.7) {
      accel *= (1 - (speedRatio - 0.7) / 0.3);
    }
    
    // Don't accelerate beyond ATC limit
    if (newState.speed >= newState.atcLimit) {
      accel = 0;
    }
    
    netAcceleration = accel;
  } else if (isBraking(mascon)) {
    const notch = getBrakeNotch(mascon);
    const brakeDecel = TRAIN_SPECS.brakeDeceleration[notch];
    
    // Handle brake response time
    if (newState.brakingStartTime === null) {
      newState.brakingStartTime = newState.elapsedTime;
    }
    const brakingDuration = newState.elapsedTime - newState.brakingStartTime;
    newState.brakeEfficiency = Math.min(1, brakingDuration / TRAIN_SPECS.brakeResponseTime);
    
    netAcceleration = -brakeDecel * newState.brakeEfficiency;
  } else {
    // Neutral - reset brake timing
    newState.brakingStartTime = null;
    newState.brakeEfficiency = 0;
  }

  // Add rolling/aero resistance (always decelerating)
  if (newState.speed > 0.1) {
    netAcceleration -= calculateResistance(newState.speed);
    if (newState.extraDecel) netAcceleration -= newState.extraDecel;
  }

  newState.acceleration = netAcceleration;

  // Update speed
  newState.speed += netAcceleration * dt;
  
  // Clamp speed
  if (newState.speed < 0) newState.speed = 0;
  if (newState.speed > TRAIN_SPECS.maxSpeed) newState.speed = TRAIN_SPECS.maxSpeed;

  // Update distance (convert km/h to m/s then multiply by dt)
  const speedMs = newState.speed / 3.6;
  newState.distance += speedMs * dt;

  // Check if stopped
  newState.stopped = newState.speed < 0.01;
  if (newState.stopped) {
    newState.speed = 0;
  }

  return newState;
}

// Calculate score for a station stop
export function calculateStopScore(stopDistance, targetDistance, arrivalTime, scheduledTime) {
  const positionError = Math.abs(stopDistance - targetDistance); // meters
  const timeError = scheduledTime ? Math.abs(arrivalTime - scheduledTime) : 0; // seconds

  // Position score (max 100)
  let positionScore;
  if (positionError <= 0.3) positionScore = 100;
  else if (positionError <= 1) positionScore = 90;
  else if (positionError <= 3) positionScore = 75;
  else if (positionError <= 5) positionScore = 60;
  else if (positionError <= 10) positionScore = 40;
  else positionScore = Math.max(0, 20 - positionError);

  // Time score (max 100) — only LATE arrivals are penalised.
  // Early arrival (arrivalTime < scheduledTime) is always treated as on-time.
  let timeScore = 100;
  if (scheduledTime) {
    const lateness = arrivalTime - scheduledTime; // positive = late
    if (lateness <= 2) timeScore = 100;
    else if (lateness <= 5) timeScore = 85;
    else if (lateness <= 10) timeScore = 70;
    else if (lateness <= 15) timeScore = 50;
    else if (lateness <= 30) timeScore = 30;
    else timeScore = Math.max(0, 20 - lateness);
  }

  // Signed lateness (negative = early, positive = late). Useful for AI advice.
  const latenessSigned = scheduledTime ? (arrivalTime - scheduledTime) : 0;

  return {
    positionError: Math.round(positionError * 100) / 100,
    timeError: Math.round(timeError * 10) / 10,
    lateness: Math.round(latenessSigned * 10) / 10,
    positionScore,
    timeScore,
    totalScore: Math.round((positionScore * 0.6 + timeScore * 0.4)),
  };
}