// Tokyo Metro Tozai Line Route Data
// Nakano → Nishi-Funabashi (full line)
//
// Distances are approximate inter-station distances (meters) summed
// from Nakano. They are tuned for a playable simulation rather than
// real-world exact, but kept reasonable.

export const STATIONS = [
  { id: "nakano",         name: "中野",     nameEn: "Nakano",          distanceFromStart: 0,     stopPosition: 0,     platformLength: 140, approachSpeedLimit: 25, departureTime: 0,                  stationNumber: "T-01" },
  { id: "ochiai",         name: "落合",     nameEn: "Ochiai",          distanceFromStart: 2000,  stopPosition: 2000,  platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 150,             stationNumber: "T-02" },
  { id: "takadanobaba",   name: "高田馬場", nameEn: "Takadanobaba",    distanceFromStart: 3700,  stopPosition: 3700,  platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 280,             stationNumber: "T-03" },
  { id: "waseda",         name: "早稲田",   nameEn: "Waseda",          distanceFromStart: 5600,  stopPosition: 5600,  platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 430,             stationNumber: "T-04" },
  { id: "kagurazaka",     name: "神楽坂",   nameEn: "Kagurazaka",      distanceFromStart: 7400,  stopPosition: 7400,  platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 580,             stationNumber: "T-05" },
  { id: "iidabashi",      name: "飯田橋",   nameEn: "Iidabashi",       distanceFromStart: 8700,  stopPosition: 8700,  platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 700,             stationNumber: "T-06" },
  { id: "kudanshita",     name: "九段下",   nameEn: "Kudanshita",      distanceFromStart: 9800,  stopPosition: 9800,  platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 810,             stationNumber: "T-07" },
  { id: "takebashi",      name: "竹橋",     nameEn: "Takebashi",       distanceFromStart: 10700, stopPosition: 10700, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 910,             stationNumber: "T-08" },
  { id: "otemachi",       name: "大手町",   nameEn: "Otemachi",        distanceFromStart: 11800, stopPosition: 11800, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 1020,            stationNumber: "T-09" },
  { id: "nihombashi",     name: "日本橋",   nameEn: "Nihombashi",      distanceFromStart: 12500, stopPosition: 12500, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 1110,            stationNumber: "T-10" },
  { id: "kayabacho",      name: "茅場町",   nameEn: "Kayabacho",       distanceFromStart: 13100, stopPosition: 13100, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 1190,            stationNumber: "T-11" },
  { id: "monzennakacho",  name: "門前仲町", nameEn: "Monzen-Nakacho",  distanceFromStart: 14700, stopPosition: 14700, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 1320,            stationNumber: "T-12" },
  { id: "kiba",           name: "木場",     nameEn: "Kiba",            distanceFromStart: 16300, stopPosition: 16300, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 1450,            stationNumber: "T-13" },
  { id: "toyocho",        name: "東陽町",   nameEn: "Toyocho",         distanceFromStart: 17400, stopPosition: 17400, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 1550,            stationNumber: "T-14" },
  { id: "minamisunamachi",name: "南砂町",   nameEn: "Minami-sunamachi",distanceFromStart: 19000, stopPosition: 19000, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 1680,            stationNumber: "T-15" },
  { id: "nishikasai",     name: "西葛西",   nameEn: "Nishi-kasai",     distanceFromStart: 21300, stopPosition: 21300, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 1830,            stationNumber: "T-16" },
  { id: "kasai",          name: "葛西",     nameEn: "Kasai",           distanceFromStart: 22500, stopPosition: 22500, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 1930,            stationNumber: "T-17" },
  { id: "urayasu",        name: "浦安",     nameEn: "Urayasu",         distanceFromStart: 25600, stopPosition: 25600, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 2110,            stationNumber: "T-18" },
  { id: "minamigyotoku",  name: "南行徳",   nameEn: "Minami-gyotoku",  distanceFromStart: 27300, stopPosition: 27300, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 2240,            stationNumber: "T-19" },
  { id: "gyotoku",        name: "行徳",     nameEn: "Gyotoku",         distanceFromStart: 28700, stopPosition: 28700, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 2350,            stationNumber: "T-20" },
  { id: "myoden",         name: "妙典",     nameEn: "Myoden",          distanceFromStart: 30500, stopPosition: 30500, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 2480,            stationNumber: "T-21" },
  { id: "barakinakayama", name: "原木中山", nameEn: "Baraki-Nakayama", distanceFromStart: 32500, stopPosition: 32500, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 2620,            stationNumber: "T-22" },
  { id: "nishifunabashi", name: "西船橋",   nameEn: "Nishi-funabashi", distanceFromStart: 34500, stopPosition: 34500, platformLength: 140, approachSpeedLimit: 25, scheduledArrival: 2760,            stationNumber: "T-23" },
];

// Build ATC sections programmatically: each inter-station segment has a
// stable cruising limit (100 km/h) and approach steps near each station.
function buildAtcSections() {
  const sections = [];
  for (let i = 0; i < STATIONS.length - 1; i++) {
    const a = STATIONS[i].stopPosition;
    const b = STATIONS[i + 1].stopPosition;
    // Kayabacho (T-11) has tight curves on both approaches — cap cruise at 70.
    const nearKayabacho =
      STATIONS[i].id === "kayabacho" || STATIONS[i + 1].id === "kayabacho";
    const cruiseLimit = nearKayabacho ? 70 : 100;
    const midRamp = nearKayabacho ? 70 : 90;
    // Departure ramp
    sections.push({ start: a,        end: a + 100, limit: 55  });
    sections.push({ start: a + 100,  end: a + 300, limit: 75  });
    sections.push({ start: a + 300,  end: a + 600, limit: midRamp });
    // Cruise (open line)
    sections.push({ start: a + 600,  end: b - 600, limit: cruiseLimit });
    // Approach ramp
    sections.push({ start: b - 600,  end: b - 400, limit: 90  });
    sections.push({ start: b - 400,  end: b - 200, limit: 75  });
    sections.push({ start: b - 200,  end: b - 100, limit: 55  });
    sections.push({ start: b - 100,  end: b - 50,  limit: 40  });
    sections.push({ start: b - 50,   end: b,       limit: 25  });
  }
  // Terminal
  const last = STATIONS[STATIONS.length - 1].stopPosition;
  sections.push({ start: last, end: last + 500, limit: 0 });
  return sections;
}

export const ATC_SECTIONS = buildAtcSections();

// Total route length (for scene building)
export const ROUTE_LENGTH = STATIONS[STATIONS.length - 1].stopPosition + 200;

// ── Vertical profile of the line ─────────────────────────────────────────
// Y elevation of the rail head (meters above the original Nakano ground).
//   0..700       : Surface (Nakano area)
//   700..850     : Descending slope into tunnel (open cut)
//   850..19500   : Underground (Ochiai through to just before Minami-sunamachi)
//   19500..19700 : Ascending slope from underground to elevated viaduct
//                  (this is the Minami-sunamachi ⇢ Nishi-kasai segment)
//   19700..end   : Elevated viaduct (Nishi-kasai through Nishi-funabashi)
export const SURFACE_END  = 700;
export const UG_START     = 850;
export const UG_END       = 19500;
export const VIADUCT_START = 19700;
export const UNDERGROUND_DEPTH = -8;
export const VIADUCT_HEIGHT  = 7;

export function trackY(d) {
  if (d <= SURFACE_END) return 0;
  if (d < UG_START) {
    const t = (d - SURFACE_END) / (UG_START - SURFACE_END);
    return UNDERGROUND_DEPTH * t;
  }
  if (d <= UG_END) return UNDERGROUND_DEPTH;
  if (d < VIADUCT_START) {
    const t = (d - UG_END) / (VIADUCT_START - UG_END);
    return UNDERGROUND_DEPTH + (VIADUCT_HEIGHT - UNDERGROUND_DEPTH) * t;
  }
  return VIADUCT_HEIGHT;
}

export function sectionAt(d) {
  if (d <= SURFACE_END) return "surface";
  if (d < UG_START) return "descending";
  if (d <= UG_END) return "underground";
  if (d < VIADUCT_START) return "ascending";
  return "viaduct";
}

export function getATCLimit(distance) {
  for (const section of ATC_SECTIONS) {
    if (distance >= section.start && distance < section.end) {
      return section.limit;
    }
  }
  return 0;
}

export function getCurrentStation(distance) {
  for (let i = STATIONS.length - 1; i >= 0; i--) {
    if (distance >= STATIONS[i].distanceFromStart - 50) {
      return i;
    }
  }
  return 0;
}

export function getNextStation(distance) {
  for (let i = 0; i < STATIONS.length; i++) {
    if (distance < STATIONS[i].stopPosition + 60) {
      return i;
    }
  }
  return STATIONS.length - 1;
}

export function getDistanceToNextStop(distance) {
  const nextIdx = getNextStation(distance);
  return STATIONS[nextIdx].stopPosition - distance;
}