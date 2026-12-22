// Lantern Bay Kart Rally — a complete kart racer in one canvas.
// Eight karts race three laps of a lantern-lit island circuit at sunset:
// a start grid and countdown, rival drivers with their own lines and
// tempers, glowing item crates (Comet Boost, Tide Shield, Ink Slick),
// drift sparks, a live minimap and standings, lap timing and a results
// table. Everything is procedural — the island, karts and lanterns are
// painted in code and every sound is synthesised (audio.js). No assets,
// no network: game/index.html plays offline in a desktop browser.
//
// Controls: W A S D / arrows drive, Shift drifts, Space or click uses
// your item, P pauses, R restarts, M mutes.
"use strict";

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const lerp = (a, b, t) => a + (b - a) * t;
function wrapAngle(a) {
  while (a > Math.PI) a -= TAU;
  while (a < -Math.PI) a += TAU;
  return a;
}
// Deterministic pseudo-random for scenery, so the island is the same
// every visit (and in every screenshot).
function mulberry(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function fmtTime(sec) {
  if (!isFinite(sec) || sec == null) return "—";
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return m + ":" + (s < 10 ? "0" : "") + s.toFixed(2);
}
const ORDINALS = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th"];

/* ------------------------------------------------------------------ */
/* The circuit: a closed Catmull-Rom loop sampled into a ribbon        */
/* ------------------------------------------------------------------ */
const ROAD_HALF = 104;            // half the asphalt width, world px
const CONTROL = [
  [0, -800], [640, -740], [1010, -450], [920, -90], [1150, 270],
  [770, 580], [300, 450], [-90, 720], [-580, 640], [-960, 310],
  [-800, -70], [-1100, -430], [-640, -720],
];
const SAMPLES = 900;
const track = (() => {
  const pts = [];
  const n = CONTROL.length;
  for (let i = 0; i < SAMPLES; i++) {
    const u = (i / SAMPLES) * n;
    const i0 = Math.floor(u) % n;
    const t = u - Math.floor(u);
    const p0 = CONTROL[(i0 + n - 1) % n], p1 = CONTROL[i0];
    const p2 = CONTROL[(i0 + 1) % n], p3 = CONTROL[(i0 + 2) % n];
    const cr = (a, b, c, d) => 0.5 * ((2 * b) + (-a + c) * t +
      (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t);
    pts.push({ x: cr(p0[0], p1[0], p2[0], p3[0]), y: cr(p0[1], p1[1], p2[1], p3[1]) });
  }
  let length = 0;
  for (let i = 0; i < SAMPLES; i++) {
    const a = pts[i], b = pts[(i + 1) % SAMPLES];
    a.seg = Math.hypot(b.x - a.x, b.y - a.y);
    a.s = length;
    length += a.seg;
  }
  for (let i = 0; i < SAMPLES; i++) {
    const prev = pts[(i + SAMPLES - 1) % SAMPLES], next = pts[(i + 1) % SAMPLES];
    const dx = next.x - prev.x, dy = next.y - prev.y;
    const m = Math.hypot(dx, dy) || 1;
    pts[i].tx = dx / m; pts[i].ty = dy / m;      // tangent (direction of travel)
    pts[i].nx = -dy / m; pts[i].ny = dx / m;     // left normal
    pts[i].ang = Math.atan2(dy, dx);
  }
  return { pts, length };
})();
const TRACK_LEN = track.length;

// Point on the centreline at arc-length s (wraps), shifted sideways.
function pointAt(s, lateral) {
  const wrapped = ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  // Binary search the sample whose arc-length bracket holds `wrapped`.
  let lo = 0, hi = SAMPLES - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (track.pts[mid].s <= wrapped) lo = mid; else hi = mid - 1;
  }
  const a = track.pts[lo], b = track.pts[(lo + 1) % SAMPLES];
  const t = a.seg > 0 ? clamp((wrapped - a.s) / a.seg, 0, 1) : 0;
  const x = lerp(a.x, b.x, t), y = lerp(a.y, b.y, t);
  const lat = lateral || 0;
  return {
    x: x + a.nx * lat, y: y + a.ny * lat,
    tx: a.tx, ty: a.ty, nx: a.nx, ny: a.ny, ang: a.ang, idx: lo,
  };
}

// Nearest centreline sample to (x, y), searching a window around a hint
// index so a kart can never snap to a different part of the loop.
function nearestOnTrack(x, y, hintIdx) {
  let best = null, bestD2 = Infinity;
  for (let k = -70; k <= 70; k++) {
    const idx = ((hintIdx + k) % SAMPLES + SAMPLES) % SAMPLES;
    const p = track.pts[idx];
    const dx = x - p.x, dy = y - p.y;
    const d2 = dx * dx + dy * dy;
    if (d2 < bestD2) { bestD2 = d2; best = { idx, p, dx, dy }; }
  }
  const along = best.dx * best.p.tx + best.dy * best.p.ty;
  const lateral = best.dx * best.p.nx + best.dy * best.p.ny;
  return {
    idx: best.idx,
    s: best.p.s + along,
    lateral,
    dist: Math.sqrt(bestD2),
  };
}
function nearestBrute(x, y) {
  let best = Infinity;
  for (const p of track.pts) {
    const d = Math.hypot(x - p.x, y - p.y);
    if (d < best) best = d;
  }
  return best;
}
// How sharply the road bends over the next `ahead` px (radians).
function curvatureAt(s, ahead) {
  const a = pointAt(s, 0).ang;
  const b = pointAt(s + ahead, 0).ang;
  return Math.abs(wrapAngle(b - a));
}

/* ------------------------------------------------------------------ */
/* Scenery, scattered once with a fixed seed                           */
/* ------------------------------------------------------------------ */
const scenery = (() => {
  const rand = mulberry(20261222);
  const palms = [], lanterns = [], flowers = [], rocks = [], umbrellas = [], houses = [];
  // Lanterns line both verges; palms and rocks sit just off the asphalt.
  for (let s = 60; s < TRACK_LEN; s += 150) {
    const side = (Math.floor(s / 150) % 2 === 0) ? 1 : -1;
    const p = pointAt(s, side * (ROAD_HALF + 34));
    lanterns.push({ x: p.x, y: p.y, hue: [28, 348, 45, 190][Math.floor(rand() * 4)], phase: rand() * TAU });
    if (rand() < 0.72) {
      const q = pointAt(s + 70, -side * (ROAD_HALF + 70 + rand() * 90));
      if (nearestBrute(q.x, q.y) > ROAD_HALF + 46)
        palms.push({ x: q.x, y: q.y, size: 0.8 + rand() * 0.55, lean: rand() * TAU, fronds: 6 + Math.floor(rand() * 3) });
    }
    if (rand() < 0.3) {
      const q = pointAt(s + 30, side * (ROAD_HALF + 58 + rand() * 60));
      if (nearestBrute(q.x, q.y) > ROAD_HALF + 40)
        rocks.push({ x: q.x, y: q.y, r: 12 + rand() * 20, rot: rand() * TAU });
    }
  }
  // Flowers speckle the grass ribbon between asphalt and sand.
  for (let i = 0; i < 900; i++) {
    const s = rand() * TRACK_LEN;
    const lat = (ROAD_HALF + 16 + rand() * 95) * (rand() < 0.5 ? -1 : 1);
    const p = pointAt(s, lat);
    if (nearestBrute(p.x, p.y) > ROAD_HALF + 10)
      flowers.push({ x: p.x, y: p.y, c: ["#ff8fb2", "#ffd166", "#ffffff", "#c39bff"][Math.floor(rand() * 4)] });
  }
  // Beach umbrellas and harbour houses on the wider sand.
  for (let i = 0; i < 26; i++) {
    const s = rand() * TRACK_LEN;
    const lat = (ROAD_HALF + 150 + rand() * 70) * (rand() < 0.5 ? -1 : 1);
    const p = pointAt(s, lat);
    if (nearestBrute(p.x, p.y) > ROAD_HALF + 128)
      umbrellas.push({ x: p.x, y: p.y, c: ["#ff6b5e", "#2ec4b6", "#ffd166", "#7b8cff"][i % 4], rot: rand() * TAU });
  }
  const houseSpots = [[-240, -330], [330, -260], [60, 60], [-420, 130], [520, 120], [-60, -60]];
  const roofCols = ["#e2543e", "#2a9d8f", "#f4a261", "#6d6fd1", "#e76f51", "#2ec4b6"];
  houseSpots.forEach(([x, y], i) => {
    if (nearestBrute(x, y) > ROAD_HALF + 105)
      houses.push({ x, y, rot: (i * 0.7) % TAU, roof: roofCols[i], w: 86 + (i % 3) * 16 });
  });
  // Tyre stacks guard the outside of the sharper bends.
  const tyres = [];
  for (let s = 0; s < TRACK_LEN; s += 46) {
    if (curvatureAt(s, 130) > 0.34) {
      const bend = wrapAngle(pointAt(s + 130, 0).ang - pointAt(s, 0).ang);
      const p = pointAt(s, (bend > 0 ? -1 : 1) * (ROAD_HALF + 26));
      tyres.push({ x: p.x, y: p.y });
    }
  }
  return { palms, lanterns, flowers, rocks, umbrellas, houses, tyres };
})();

/* ------------------------------------------------------------------ */
/* Racers and items                                                    */
/* ------------------------------------------------------------------ */
const RACERS = [
  { name: "You",    color: "#ffcf3f", dark: "#d99a16", helmet: "#fff3d6", player: true },
  { name: "Mika",   color: "#ff5a76", dark: "#c93a52", helmet: "#ffe3ea" },
  { name: "Juno",   color: "#2ec4b6", dark: "#1d8f84", helmet: "#dcfffa" },
  { name: "Paco",   color: "#ff8c42", dark: "#cc6420", helmet: "#ffe8d6" },
  { name: "Wren",   color: "#7b8cff", dark: "#5464cc", helmet: "#e3e7ff" },
  { name: "Sol",    color: "#57d977", dark: "#36a854", helmet: "#e2ffe9" },
  { name: "Ivy",    color: "#c39bff", dark: "#9668dd", helmet: "#f1e7ff" },
  { name: "Bram",   color: "#4db8ff", dark: "#2c86c4", helmet: "#e0f3ff" },
];
const ITEMS = {
  boost:  { icon: "🚀", name: "Comet Boost" },
  shield: { icon: "🫧", name: "Tide Shield" },
  slick:  { icon: "🦑", name: "Ink Slick" },
};
const TOTAL_LAPS = 3;
// Item crate rows: arc-length positions, three crates across the road.
const CRATE_ROWS = [0.10, 0.30, 0.52, 0.72, 0.90].map((f) => f * TRACK_LEN);

function makeKart(def, slot) {
  return {
    def, slot,
    x: 0, y: 0, ang: 0, vx: 0, vy: 0, speed: 0,
    steerVis: 0, wheelSpin: 0,
    total: 0, prevS: 0, hintIdx: 0, lateral: 0, offroad: false,
    lap: 1, lapStart: 0, bestLap: null, lastLap: null,
    item: null, boostT: 0, shieldT: 0, spinT: 0, spinDir: 1,
    finished: false, finishTime: null, place: slot + 1,
    skill: 0.93 + ((slot * 37) % 10) / 130,   // rivals differ a little
    lanePhase: slot * 1.7, lane: 0, aiItemT: 0, bumpCd: 0,
  };
}

/* ------------------------------------------------------------------ */
/* Race state                                                          */
/* ------------------------------------------------------------------ */
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const W = canvas.width, H = canvas.height;
const $ = (id) => document.getElementById(id);

const race = {
  mode: "title",          // title | countdown | racing | paused | finished
  time: 0,                // race clock (starts at GO)
  countT: 0,              // countdown timer
  countStep: 4,
  karts: [],
  crates: [],
  slicks: [],
  particles: [],
  confetti: [],
  camera: { x: 0, y: 0, zoom: 0.8 },
  toastT: 0, bannerT: 0,
  autopilot: false,       // screenshot staging drives the player kart
  shotMode: null,
  shake: 0,
};
const player = () => race.karts.find((k) => k.def.player);
const keys = {};
let toastTimer = null, bannerTimer = null;

function showToast(text, ms) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms || 2200);
}
function showBanner(text, ms) {
  const el = $("banner");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => { el.hidden = true; }, ms || 1800);
}

// Place a kart at an unwrapped race distance `total` (0 = start line,
// negative = behind it on the grid) and a sideways offset.
function placeKart(kart, total, lateral) {
  const p = pointAt(total, lateral);
  kart.x = p.x; kart.y = p.y; kart.ang = p.ang;
  kart.vx = 0; kart.vy = 0; kart.speed = 0;
  kart.total = total;
  kart.prevS = ((total % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  kart.hintIdx = p.idx;
  kart.lateral = lateral;
  kart.lap = clamp(Math.floor(total / TRACK_LEN) + 1, 1, TOTAL_LAPS);
}

function resetRace() {
  race.karts = RACERS.map((def, i) => makeKart(def, i));
  // Grid order: two columns, staggered. The player starts 4th so the
  // whole field is in view and the win has to be earned.
  const gridOrder = [1, 2, 3, 0, 4, 5, 6, 7]; // indexes into karts, pole first
  gridOrder.forEach((kartIdx, slot) => {
    const row = Math.floor(slot / 2);
    const col = slot % 2 === 0 ? -44 : 44;
    const kart = race.karts[kartIdx];
    kart.slot = slot;
    placeKart(kart, -70 - row * 86 - (slot % 2) * 30, col);
  });
  race.crates = [];
  for (const s of CRATE_ROWS)
    for (const lat of [-56, 0, 56]) {
      const p = pointAt(s, lat);
      race.crates.push({ x: p.x, y: p.y, s, lat, active: true, respawnT: 0, phase: (s + lat) % TAU });
    }
  race.slicks = [];
  race.particles = [];
  race.confetti = [];
  race.time = 0;
  updatePlaces();
  const me = player();
  race.camera.x = me.x; race.camera.y = me.y; race.camera.zoom = 0.92;
  syncItemSlot();
}

function updatePlaces() {
  const sorted = [...race.karts].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.total - a.total;
  });
  sorted.forEach((k, i) => { k.place = i + 1; });
  return sorted;
}

/* ------------------------------------------------------------------ */
/* Items                                                               */
/* ------------------------------------------------------------------ */
function rollItem(kart) {
  // Racers further back draw stronger comebacks.
  const back = (kart.place - 1) / 7;
  const r = Math.random();
  if (r < 0.30 + back * 0.35) return "boost";
  if (r < 0.72) return "shield";
  return "slick";
}
function useItem(kart) {
  if (!kart.item || race.mode !== "racing" || kart.spinT > 0) return;
  const item = kart.item;
  kart.item = null;
  if (item === "boost") {
    kart.boostT = 1.7;
    if (kart.def.player) { KartAudio.boost(); showToast("🚀 Comet Boost!"); }
  } else if (item === "shield") {
    kart.shieldT = 6;
    if (kart.def.player) { KartAudio.shield(); showToast("🫧 Tide Shield up — ink can't touch you"); }
  } else if (item === "slick") {
    const bx = kart.x - Math.cos(kart.ang) * 44;
    const by = kart.y - Math.sin(kart.ang) * 44;
    race.slicks.push({ x: bx, y: by, t: 18, owner: kart, armT: 0.8 });
    if (kart.def.player) { KartAudio.drop(); showToast("🦑 Ink Slick dropped behind you"); }
  }
  if (kart.def.player) syncItemSlot();
}
function syncItemSlot() {
  const me = player();
  const slot = $("item-slot");
  if (!me || !me.item) {
    $("item-icon").textContent = "?";
    $("item-name").textContent = "no item";
    slot.classList.remove("has");
  } else {
    $("item-icon").textContent = ITEMS[me.item].icon;
    $("item-name").textContent = ITEMS[me.item].name;
    slot.classList.add("has");
  }
}
function burst(x, y, colors, n, speed, life, size, gravity) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU;
    const v = speed * (0.35 + Math.random() * 0.85);
    race.particles.push({
      x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      t: life * (0.6 + Math.random() * 0.7), maxT: life,
      color: colors[Math.floor(Math.random() * colors.length)],
      size: size * (0.6 + Math.random() * 0.9), gravity: gravity || 0,
    });
  }
}

/* ------------------------------------------------------------------ */
/* Driving                                                             */
/* ------------------------------------------------------------------ */
const MAX_SPEED = 565;
function driveKart(kart, input, dt) {
  const fx = Math.cos(kart.ang), fy = Math.sin(kart.ang);
  let fwd = kart.vx * fx + kart.vy * fy;
  let side = -kart.vx * fy + kart.vy * fx;
  const boosting = kart.boostT > 0;
  const maxFwd = (kart.offroad && !boosting ? 300 : MAX_SPEED) + (boosting ? 215 : 0);

  if (kart.spinT > 0) {
    kart.ang += kart.spinDir * 9.5 * dt;
    fwd *= Math.pow(0.12, dt);
    side *= Math.pow(0.12, dt);
  } else {
    // Steering bites harder at speed, and drifting loosens the rear.
    const steerAuthority = clamp(Math.abs(fwd) / 190, 0, 1) * (fwd < 0 ? -1 : 1);
    const turnRate = (input.drift ? 3.15 : 2.35) * steerAuthority;
    kart.ang += input.steer * turnRate * dt;
    kart.steerVis = lerp(kart.steerVis, input.steer, 1 - Math.pow(0.0001, dt));

    if (input.throttle > 0) fwd += (boosting ? 640 : 470) * input.throttle * dt;
    if (input.brake > 0) fwd -= (fwd > 12 ? 620 : 300) * input.brake * dt;
    if (boosting) fwd += 520 * dt;
    // Drag: gentle on asphalt, heavy in the grass and sand.
    const drag = kart.offroad ? 1.15 : 0.32;
    fwd -= fwd * drag * dt * (input.throttle > 0 ? 0.45 : 1);
    if (fwd > maxFwd) fwd = Math.max(maxFwd, fwd - 700 * dt);
    fwd = Math.max(fwd, -175);
    // Lateral grip kills sideways slide unless drifting.
    const grip = input.drift ? 2.1 : 9.5;
    side *= Math.pow(0.5, grip * dt);
    if (input.drift && Math.abs(fwd) > 260 && Math.abs(input.steer) > 0.2) {
      const bx = kart.x - fx * 26, by = kart.y - fy * 26;
      race.particles.push({
        x: bx + (Math.random() - 0.5) * 22, y: by + (Math.random() - 0.5) * 22,
        vx: -fx * 60 + (Math.random() - 0.5) * 90, vy: -fy * 60 + (Math.random() - 0.5) * 90,
        t: 0.4, maxT: 0.4, color: Math.random() < 0.5 ? "#ffd166" : "#fff3d6",
        size: 3.4, gravity: 0,
      });
    }
  }
  const nfx = Math.cos(kart.ang), nfy = Math.sin(kart.ang);
  kart.vx = nfx * fwd - nfy * side;
  kart.vy = nfy * fwd + nfx * side;
  kart.x += kart.vx * dt;
  kart.y += kart.vy * dt;
  kart.speed = fwd;
  kart.wheelSpin += (fwd * dt) / 11;
  if (kart.offroad && Math.abs(fwd) > 130 && Math.random() < 0.55) {
    race.particles.push({
      x: kart.x - nfx * 24 + (Math.random() - 0.5) * 26,
      y: kart.y - nfy * 24 + (Math.random() - 0.5) * 26,
      vx: -kart.vx * 0.25, vy: -kart.vy * 0.25 - 22,
      t: 0.65, maxT: 0.65, color: "rgba(214,196,150,0.8)", size: 6.5, gravity: -30,
    });
  }
  if (boosting) {
    for (let i = 0; i < 2; i++) {
      race.particles.push({
        x: kart.x - nfx * 34 + (Math.random() - 0.5) * 12,
        y: kart.y - nfy * 34 + (Math.random() - 0.5) * 12,
        vx: -nfx * (240 + Math.random() * 160), vy: -nfy * (240 + Math.random() * 160),
        t: 0.32, maxT: 0.32,
        color: ["#7be7ff", "#ffb347", "#fff3d6"][Math.floor(Math.random() * 3)],
        size: 7, gravity: 0,
      });
    }
  }
}

// Rival brain: chase a point up the road, brake for bends, dodge ink,
// spend items, and rubber-band gently so the pack stays a race.
function aiInput(kart, dt) {
  const me = player();
  kart.lane = Math.sin(race.time * 0.24 + kart.lanePhase) * 46;
  // Swerve away from a slick lying on the racing line ahead.
  for (const slick of race.slicks) {
    const dx = slick.x - kart.x, dy = slick.y - kart.y;
    const ahead = dx * Math.cos(kart.ang) + dy * Math.sin(kart.ang);
    const side = -dx * Math.sin(kart.ang) + dy * Math.cos(kart.ang);
    if (ahead > 30 && ahead < 190 && Math.abs(side) < 46)
      kart.lane = clamp(kart.lane + (side > 0 ? -62 : 62), -68, 68);
  }
  const look = 105 + Math.abs(kart.speed) * 0.42;
  const target = pointAt(kart.total + look, kart.lane);
  const want = Math.atan2(target.y - kart.y, target.x - kart.x);
  const diff = wrapAngle(want - kart.ang);
  const bend = curvatureAt(kart.total + 60, 240);
  let targetSpeed = MAX_SPEED * kart.skill * clamp(1.12 - bend * 0.62, 0.52, 1);
  if (me && !kart.def.player) {
    const gap = kart.total - me.total;
    targetSpeed *= clamp(1 - gap / 9000, 0.94, 1.065);
  }
  if (kart.boostT > 0) targetSpeed += 215;
  const input = {
    steer: clamp(diff * 2.4, -1, 1),
    throttle: kart.speed < targetSpeed ? 1 : 0,
    brake: kart.speed > targetSpeed + 55 ? 0.85 : 0,
    drift: Math.abs(diff) > 0.62 && kart.speed > 330,
  };
  // Spend a held item after a beat of thought.
  if (kart.item && !kart.finished) {
    kart.aiItemT -= dt;
    if (kart.aiItemT <= 0) useItem(kart);
  }
  return input;
}

function playerInput() {
  const left = keys.ArrowLeft || keys.KeyA;
  const right = keys.ArrowRight || keys.KeyD;
  return {
    steer: (right ? 1 : 0) - (left ? 1 : 0),
    throttle: (keys.ArrowUp || keys.KeyW) ? 1 : 0,
    brake: (keys.ArrowDown || keys.KeyS) ? 1 : 0,
    drift: !!(keys.ShiftLeft || keys.ShiftRight),
  };
}

/* ------------------------------------------------------------------ */
/* Race update                                                         */
/* ------------------------------------------------------------------ */
function updateKartProgress(kart) {
  const near = nearestOnTrack(kart.x, kart.y, kart.hintIdx);
  kart.hintIdx = near.idx;
  kart.lateral = near.lateral;
  kart.offroad = Math.abs(near.lateral) > ROAD_HALF + 6;
  let delta = near.s - kart.prevS;
  if (delta > TRACK_LEN / 2) delta -= TRACK_LEN;
  if (delta < -TRACK_LEN / 2) delta += TRACK_LEN;
  kart.prevS = ((near.s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  const before = kart.total;
  kart.total += delta;

  // Crossing a lap boundary.
  const lapBefore = Math.floor(before / TRACK_LEN);
  const lapAfter = Math.floor(kart.total / TRACK_LEN);
  if (lapAfter > lapBefore && race.mode === "racing") {
    if (lapAfter >= 1 && lapAfter <= TOTAL_LAPS) {
      const lapTime = race.time - kart.lapStart;
      if (lapAfter >= 1 && kart.lapStart > 0 || lapAfter > 1) {
        kart.lastLap = lapTime;
        if (!kart.bestLap || lapTime < kart.bestLap) kart.bestLap = lapTime;
      }
      kart.lapStart = race.time;
    }
    if (kart.def.player && !kart.finished) {
      if (lapAfter === TOTAL_LAPS - 1) { showBanner("🏁 FINAL LAP!", 1700); KartAudio.lap(true); }
      else if (lapAfter >= 1 && lapAfter < TOTAL_LAPS - 1) {
        showBanner("LAP " + (lapAfter + 1) + " / " + TOTAL_LAPS, 1400);
        KartAudio.lap(false);
      }
    }
  }
  kart.lap = clamp(Math.floor(kart.total / TRACK_LEN) + 1, 1, TOTAL_LAPS);

  if (!kart.finished && kart.total >= TOTAL_LAPS * TRACK_LEN && race.mode === "racing") {
    kart.finished = true;
    kart.finishTime = race.time;
    burst(kart.x, kart.y, ["#ffd166", "#ff8fb2", "#7be7ff", "#ffffff"], 42, 260, 0.9, 5, 240);
    if (kart.def.player) finishRace();
  }
}

function update(dt) {
  // Particles and confetti always drift, even behind overlays.
  for (const p of race.particles) {
    p.t -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.gravity || 0) * dt;
  }
  race.particles = race.particles.filter((p) => p.t > 0);
  for (const c of race.confetti) {
    c.t -= dt; c.x += c.vx * dt; c.y += c.vy * dt; c.vy += 300 * dt; c.rot += c.vr * dt;
  }
  race.confetti = race.confetti.filter((c) => c.t > 0 && c.y < H + 30);

  if (race.mode === "countdown") {
    race.countT -= dt;
    const step = Math.ceil(race.countT);
    if (step !== race.countStep && step >= 1 && step <= 3) {
      race.countStep = step;
      const el = $("countdown");
      el.textContent = step;
      el.hidden = false;
      KartAudio.countBeep(false);
    }
    if (race.countT <= 0) {
      race.mode = "racing";
      race.time = 0;
      for (const k of race.karts) k.lapStart = 0;
      $("countdown").textContent = "GO!";
      KartAudio.countBeep(true);
      setTimeout(() => { $("countdown").hidden = true; }, 750);
      showBanner("🏁 GO! GO! GO!", 1100);
    }
    // Engines rev on the grid; karts may wiggle their steering.
    const me = player();
    if (me) me.steerVis = lerp(me.steerVis, playerInput().steer, dt * 8);
    return;
  }
  if (race.mode !== "racing" && race.mode !== "finished") return;

  if (race.mode === "racing") race.time += dt;
  const me = player();

  for (const kart of race.karts) {
    kart.boostT = Math.max(0, kart.boostT - dt);
    kart.shieldT = Math.max(0, kart.shieldT - dt);
    kart.spinT = Math.max(0, kart.spinT - dt);
    kart.bumpCd = Math.max(0, kart.bumpCd - dt);
    let input;
    if (kart.def.player && !race.autopilot && race.mode === "racing") input = playerInput();
    else input = aiInput(kart, dt);
    if (kart.finished) input = { steer: input.steer, throttle: 0.55, brake: 0, drift: false };
    driveKart(kart, input, dt);
    updateKartProgress(kart);
  }

  // Kart-to-kart bumps: shove apart, trade a little speed.
  for (let i = 0; i < race.karts.length; i++) {
    for (let j = i + 1; j < race.karts.length; j++) {
      const a = race.karts[i], b = race.karts[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.01 && d < 52) {
        const push = (52 - d) / 2;
        const ux = dx / d, uy = dy / d;
        a.x -= ux * push; a.y -= uy * push;
        b.x += ux * push; b.y += uy * push;
        const rel = (b.vx - a.vx) * ux + (b.vy - a.vy) * uy;
        if (rel < 0) {
          a.vx += ux * rel * 0.55; a.vy += uy * rel * 0.55;
          b.vx -= ux * rel * 0.55; b.vy -= uy * rel * 0.55;
          if ((a.def.player || b.def.player) && a.bumpCd <= 0) {
            KartAudio.bump();
            race.shake = Math.min(7, race.shake + 3.5);
            a.bumpCd = b.bumpCd = 0.35;
          }
        }
      }
    }
  }

  // Item crates.
  for (const crate of race.crates) {
    if (!crate.active) {
      crate.respawnT -= dt;
      if (crate.respawnT <= 0) crate.active = true;
      continue;
    }
    for (const kart of race.karts) {
      if (kart.item || kart.finished) continue;
      if (Math.hypot(kart.x - crate.x, kart.y - crate.y) < 40) {
        crate.active = false;
        crate.respawnT = 6;
        kart.item = rollItem(kart);
        kart.aiItemT = 1.2 + Math.random() * 3.2;
        burst(crate.x, crate.y, ["#ffd166", "#c39bff", "#7be7ff"], 18, 170, 0.55, 4.5, 0);
        if (kart.def.player) {
          KartAudio.pickup();
          syncItemSlot();
          showToast(ITEMS[kart.item].icon + " Picked up " + ITEMS[kart.item].name + " — Space / click to use");
        }
        break;
      }
    }
  }

  // Ink slicks.
  for (const slick of race.slicks) {
    slick.t -= dt;
    slick.armT = Math.max(0, slick.armT - dt);
    if (slick.armT > 0) continue;
    for (const kart of race.karts) {
      if (kart === slick.owner || kart.spinT > 0 || kart.finished) continue;
      if (Math.hypot(kart.x - slick.x, kart.y - slick.y) < 38) {
        slick.t = 0;
        if (kart.shieldT > 0) {
          kart.shieldT = 0;
          burst(kart.x, kart.y, ["#7be7ff", "#ffffff"], 22, 200, 0.6, 5, 0);
          if (kart.def.player) showToast("🫧 Your Tide Shield soaked up the ink!");
        } else {
          kart.spinT = 1.25;
          kart.spinDir = Math.random() < 0.5 ? -1 : 1;
          burst(kart.x, kart.y, ["#2b2b4f", "#5656a8", "#ffffff"], 24, 190, 0.7, 6, 120);
          if (kart.def.player) { KartAudio.spin(); showToast("🦑 Ink! You're spinning!"); race.shake = 6; }
          else if (slick.owner.def.player) showToast("🦑 " + kart.def.name + " hit your Ink Slick!");
        }
        break;
      }
    }
  }
  race.slicks = race.slicks.filter((s) => s.t > 0);

  updatePlaces();

  // Camera follows the player with lookahead; zoom breathes with speed.
  if (me) {
    const lookX = me.x + Math.cos(me.ang) * clamp(me.speed, 0, 620) * 0.34;
    const lookY = me.y + Math.sin(me.ang) * clamp(me.speed, 0, 620) * 0.34;
    const k = 1 - Math.pow(0.0015, dt);
    race.camera.x = lerp(race.camera.x, lookX, k);
    race.camera.y = lerp(race.camera.y, lookY, k);
    const wantZoom = race.shotMode === "cover" ? 0.66
      : 0.98 - clamp(Math.abs(me.speed) / 900, 0, 0.2) - (me.boostT > 0 ? 0.05 : 0);
    race.camera.zoom = lerp(race.camera.zoom, wantZoom, 1 - Math.pow(0.01, dt));
    KartAudio.engine(clamp(me.speed / MAX_SPEED, -0.3, 1.3), me.boostT > 0);
  }
  race.shake = Math.max(0, race.shake - dt * 16);
}

function finishRace() {
  race.mode = "finished";
  const me = player();
  updatePlaces();
  const won = me.place === 1;
  KartAudio.fanfare(won);
  KartAudio.engineStop();
  showBanner(won ? "🏆 YOU WIN!" : "🏁 FINISH — " + ORDINALS[me.place - 1], 2600);
  // Confetti rain over the results card.
  for (let i = 0; i < 150; i++) {
    race.confetti.push({
      x: Math.random() * W, y: -30 - Math.random() * 260,
      vx: (Math.random() - 0.5) * 90, vy: 60 + Math.random() * 130,
      rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 9,
      t: 4.5, color: ["#ffd166", "#ff8fb2", "#7be7ff", "#57d977", "#c39bff"][i % 5],
      w: 7 + Math.random() * 6, h: 4 + Math.random() * 5,
    });
  }
  setTimeout(() => showResults(), 1400);
}

function showResults() {
  const sorted = updatePlaces();
  const me = player();
  $("results-title").textContent =
    me.place === 1 ? "🏆 You win!" : "You finished " + ORDINALS[me.place - 1];
  $("results-sub").textContent =
    "Lantern Bay Circuit · 3 laps · your time " + fmtTime(me.finishTime) +
    (me.bestLap ? " · best lap " + fmtTime(me.bestLap) : "");
  const rows = sorted.map((k) => {
    const medal = k.place === 1 ? "🥇" : k.place === 2 ? "🥈" : k.place === 3 ? "🥉" : k.place + ".";
    let when;
    if (k.finished) when = fmtTime(k.finishTime);
    else {
      const behind = Math.max(0, (TOTAL_LAPS * TRACK_LEN - k.total) / 480);
      when = "+" + behind.toFixed(1) + "s*";
    }
    return "<tr" + (k.def.player ? ' class="me"' : "") + "><td>" + medal +
      '</td><td><span class="dot" style="background:' + k.def.color + '"></span>' +
      k.def.name + (k.def.player ? " (you)" : "") + '</td><td class="tm">' + when + "</td></tr>";
  }).join("");
  $("results-table").innerHTML = rows;
  $("results").hidden = false;
  $("hud-standings").style.visibility = "hidden";
  $("corner-btns").style.visibility = "hidden";
}

/* ------------------------------------------------------------------ */
/* Painting the island                                                 */
/* ------------------------------------------------------------------ */
function ribbonPath(halfWidth) {
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const p = track.pts[i % SAMPLES];
    const x = p.x + p.nx * halfWidth, y = p.y + p.ny * halfWidth;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  for (let i = SAMPLES; i >= 0; i--) {
    const p = track.pts[i % SAMPLES];
    ctx.lineTo(p.x - p.nx * halfWidth, p.y - p.ny * halfWidth);
  }
  ctx.closePath();
}
function strokeCentreline(width, style) {
  ctx.beginPath();
  for (let i = 0; i <= SAMPLES; i++) {
    const p = track.pts[i % SAMPLES];
    if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
  ctx.lineWidth = width;
  ctx.strokeStyle = style;
  ctx.lineJoin = "round";
  ctx.stroke();
}

function drawWorld(now) {
  const cam = race.camera;
  // Sea, in screen space, with a sunset gradient.
  const sea = ctx.createLinearGradient(0, 0, 0, H);
  sea.addColorStop(0, "#1d5f7a");
  sea.addColorStop(0.55, "#17708c");
  sea.addColorStop(1, "#0f4d6e");
  ctx.fillStyle = sea;
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  const shakeX = race.shake ? (Math.random() - 0.5) * race.shake : 0;
  const shakeY = race.shake ? (Math.random() - 0.5) * race.shake : 0;
  ctx.translate(W / 2 + shakeX, H / 2 + shakeY);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x, -cam.y);

  // Wave sparkles on the water around the island.
  ctx.strokeStyle = "rgba(190,240,255,0.35)";
  ctx.lineWidth = 3;
  const waveRand = mulberry(777);
  for (let i = 0; i < 130; i++) {
    const x = -1900 + waveRand() * 3800;
    const y = -1500 + waveRand() * 3000;
    if (nearestBrute(x, y) < ROAD_HALF + 300) continue;
    const wob = Math.sin(now * 0.0012 + i * 1.7) * 7;
    ctx.beginPath();
    ctx.arc(x + wob, y, 16 + (i % 4) * 6, Math.PI * 1.08, Math.PI * 1.62);
    ctx.stroke();
  }

  // Island: sand shelf, then grass, both following the circuit ribbon.
  strokeCentreline((ROAD_HALF + 235) * 2, "#eed9a4");
  strokeCentreline((ROAD_HALF + 205) * 2, "#f6e7bc");
  strokeCentreline((ROAD_HALF + 150) * 2, "#58a85c");
  strokeCentreline((ROAD_HALF + 128) * 2, "#67ba68");
  // Mown stripes across the grass.
  ctx.save();
  ribbonPath(ROAD_HALF + 128);
  ctx.clip();
  ctx.fillStyle = "rgba(255,255,255,0.05)";
  for (let i = 0; i < SAMPLES; i += 24) {
    const p = track.pts[i];
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.ang);
    ctx.fillRect(-14, -(ROAD_HALF + 140), 28, (ROAD_HALF + 140) * 2);
    ctx.restore();
  }
  ctx.restore();

  // Flowers on the verges.
  for (const f of scenery.flowers) {
    ctx.fillStyle = f.c;
    ctx.beginPath(); ctx.arc(f.x, f.y, 3.4, 0, TAU); ctx.fill();
  }

  // Kerbs: alternating red and white blocks hugging the asphalt.
  for (let i = 0; i < SAMPLES; i += 6) {
    const p = track.pts[i];
    ctx.fillStyle = (Math.floor(i / 6) % 2 === 0) ? "#e2543e" : "#fff6ea";
    for (const side of [1, -1]) {
      ctx.save();
      ctx.translate(p.x + p.nx * side * (ROAD_HALF + 9), p.y + p.ny * side * (ROAD_HALF + 9));
      ctx.rotate(p.ang);
      ctx.fillRect(-19, -9, 38, 18);
      ctx.restore();
    }
  }

  // Asphalt with a warm centre sheen and dashed lane lines.
  strokeCentreline(ROAD_HALF * 2, "#3d4457");
  strokeCentreline(ROAD_HALF * 2 - 26, "#454e63");
  ctx.setLineDash([34, 30]);
  strokeCentreline(5, "rgba(255,243,214,0.75)");
  ctx.setLineDash([]);
  // Edge lines.
  for (const side of [1, -1]) {
    ctx.beginPath();
    for (let i = 0; i <= SAMPLES; i++) {
      const p = track.pts[i % SAMPLES];
      const x = p.x + p.nx * side * (ROAD_HALF - 7);
      const y = p.y + p.ny * side * (ROAD_HALF - 7);
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.lineWidth = 5;
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.stroke();
  }

  drawStartLineAndGrid();
  drawCrates(now);
  drawSlicks(now);
  drawScenery(now);
  drawGantry(now);

  // Karts, far-to-near by y so overlaps look right.
  const sorted = [...race.karts].sort((a, b) => a.y - b.y);
  for (const kart of sorted) drawKart(kart, now);

  // Particles above the karts.
  for (const p of race.particles) {
    ctx.globalAlpha = clamp(p.t / p.maxT, 0, 1);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.restore();

  // Sunset wash and vignette over the whole frame.
  const wash = ctx.createLinearGradient(0, 0, W, H);
  wash.addColorStop(0, "rgba(255,150,80,0.10)");
  wash.addColorStop(0.6, "rgba(255,110,90,0.03)");
  wash.addColorStop(1, "rgba(30,30,90,0.12)");
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, W, H);
  const vig = ctx.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, H * 0.95);
  vig.addColorStop(0, "rgba(0,0,0,0)");
  vig.addColorStop(1, "rgba(8,14,34,0.34)");
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, W, H);

  // Confetti falls in screen space, over everything but the cards.
  for (const c of race.confetti) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(c.rot);
    ctx.globalAlpha = clamp(c.t, 0, 1);
    ctx.fillStyle = c.color;
    ctx.fillRect(-c.w / 2, -c.h / 2, c.w, c.h);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawStartLineAndGrid() {
  const p = pointAt(0, 0);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.ang);
  // Chequered finish line across the road.
  const cell = 17.3;
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 12; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#14181f" : "#ffffff";
      ctx.fillRect(-26 + row * cell, -ROAD_HALF + col * cell, cell, cell);
    }
  }
  // Painted grid slots behind the line.
  ctx.strokeStyle = "rgba(255,255,255,0.8)";
  ctx.lineWidth = 4;
  for (let slot = 0; slot < 8; slot++) {
    const row = Math.floor(slot / 2);
    const x = -70 - row * 86 - (slot % 2) * 30;
    const y = slot % 2 === 0 ? -44 : 44;
    ctx.strokeRect(x - 34, y - 27, 68, 54);
    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = "900 21px Trebuchet MS, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(String(slot + 1), x - 46, y + 7);
  }
  ctx.restore();
}

function drawGantry(now) {
  const p = pointAt(6, 0);
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.rotate(p.ang);
  // Posts either side of the road.
  for (const side of [1, -1]) {
    ctx.fillStyle = "#5b3a24";
    ctx.fillRect(-7, side * (ROAD_HALF + 22) - 7, 14, 14);
    ctx.fillStyle = "#7a4e2e";
    ctx.fillRect(-7, side * (ROAD_HALF + 22) - 7, 14, 5);
  }
  // Banner beam with the circuit name and a string of lanterns.
  ctx.fillStyle = "#8a2f3c";
  ctx.fillRect(-17, -(ROAD_HALF + 30), 34, (ROAD_HALF + 30) * 2);
  ctx.fillStyle = "#a63a4a";
  ctx.fillRect(-17, -(ROAD_HALF + 30), 10, (ROAD_HALF + 30) * 2);
  ctx.save();
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = "#ffe9bd";
  ctx.font = "900 25px Trebuchet MS, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("🏮 LANTERN BAY 🏮", 0, 9);
  ctx.restore();
  for (let i = -5; i <= 5; i++) {
    const y = i * 24;
    const bob = Math.sin(now * 0.003 + i) * 2;
    const glow = ctx.createRadialGradient(24, y + bob, 1, 24, y + bob, 17);
    glow.addColorStop(0, "rgba(255,190,90,0.85)");
    glow.addColorStop(1, "rgba(255,150,60,0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(24, y + bob, 17, 0, TAU); ctx.fill();
    ctx.fillStyle = ["#ffcf3f", "#ff8fb2", "#7be7ff"][((i % 3) + 3) % 3];
    ctx.beginPath(); ctx.ellipse(24, y + bob, 6.5, 8, 0, 0, TAU); ctx.fill();
  }
  ctx.restore();
}

function drawCrates(now) {
  for (const crate of race.crates) {
    if (!crate.active) continue;
    const bob = Math.sin(now * 0.004 + crate.phase) * 4;
    const pulse = 1 + Math.sin(now * 0.006 + crate.phase) * 0.07;
    ctx.save();
    ctx.translate(crate.x, crate.y + bob);
    ctx.scale(pulse, pulse);
    // Glow halo and ground shadow.
    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 46);
    glow.addColorStop(0, "rgba(255,205,90,0.55)");
    glow.addColorStop(1, "rgba(255,170,60,0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 0, 46, 0, TAU); ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,0.28)";
    ctx.beginPath(); ctx.ellipse(0, 20 - bob, 20, 7, 0, 0, TAU); ctx.fill();
    // The crate: a rounded gift box with a ribbon and a shining "?".
    ctx.rotate(Math.sin(now * 0.0022 + crate.phase) * 0.16);
    const body = ctx.createLinearGradient(-20, -20, 20, 20);
    body.addColorStop(0, "#8b5cf6");
    body.addColorStop(1, "#5b34c9");
    ctx.fillStyle = body;
    ctx.beginPath(); ctx.roundRect(-20, -20, 40, 40, 9); ctx.fill();
    ctx.strokeStyle = "#ffd166";
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.fillStyle = "#ffd166";
    ctx.fillRect(-4, -20, 8, 40);
    ctx.fillRect(-20, -4, 40, 8);
    ctx.fillStyle = "#ffffff";
    ctx.font = "900 27px Trebuchet MS, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.shadowColor = "rgba(0,0,0,0.45)";
    ctx.shadowBlur = 4;
    ctx.fillText("?", 0, 1);
    ctx.restore();
  }
  ctx.textBaseline = "alphabetic";
}

function drawSlicks(now) {
  for (const slick of race.slicks) {
    ctx.save();
    ctx.translate(slick.x, slick.y);
    const wob = 1 + Math.sin(now * 0.005 + slick.x) * 0.05;
    ctx.scale(wob, wob * 0.82);
    ctx.fillStyle = "rgba(24,24,52,0.88)";
    ctx.beginPath();
    ctx.ellipse(0, 0, 34, 30, 0.4, 0, TAU);
    ctx.fill();
    ctx.fillStyle = "rgba(90,90,180,0.65)";
    ctx.beginPath(); ctx.ellipse(-9, -8, 15, 9, 0.4, 0, TAU); ctx.fill();
    ctx.fillStyle = "rgba(190,220,255,0.8)";
    ctx.beginPath(); ctx.ellipse(-13, -12, 6, 3.4, 0.4, 0, TAU); ctx.fill();
    ctx.restore();
  }
}

function drawScenery(now) {
  // Harbour houses with coloured roofs.
  for (const h of scenery.houses) {
    ctx.save();
    ctx.translate(h.x, h.y);
    ctx.rotate(h.rot);
    ctx.fillStyle = "rgba(0,0,0,0.22)";
    ctx.beginPath(); ctx.roundRect(-h.w / 2 + 7, -34 + 9, h.w, 68, 8); ctx.fill();
    ctx.fillStyle = "#fff4e0";
    ctx.beginPath(); ctx.roundRect(-h.w / 2, -34, h.w, 68, 8); ctx.fill();
    ctx.fillStyle = h.roof;
    ctx.beginPath(); ctx.roundRect(-h.w / 2 - 5, -40, h.w + 10, 46, 9); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.fillRect(-h.w / 2 - 5, -40, h.w + 10, 9);
    ctx.fillStyle = "#ffd166";
    for (let i = -1; i <= 1; i++) ctx.fillRect(i * 26 - 6, 12, 12, 13);
    ctx.restore();
  }
  // Beach umbrellas.
  for (const u of scenery.umbrellas) {
    ctx.save();
    ctx.translate(u.x, u.y);
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.beginPath(); ctx.ellipse(6, 8, 30, 11, 0, 0, TAU); ctx.fill();
    for (let i = 0; i < 8; i++) {
      ctx.fillStyle = i % 2 === 0 ? u.c : "#fff6ea";
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, 31, u.rot + (i / 8) * TAU, u.rot + ((i + 1) / 8) * TAU);
      ctx.closePath(); ctx.fill();
    }
    ctx.fillStyle = "#5b3a24";
    ctx.beginPath(); ctx.arc(0, 0, 3.5, 0, TAU); ctx.fill();
    ctx.restore();
  }
  // Rocks.
  for (const r of scenery.rocks) {
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.rot);
    ctx.fillStyle = "#8d99ae";
    ctx.beginPath();
    ctx.moveTo(-r.r, r.r * 0.5);
    ctx.lineTo(-r.r * 0.4, -r.r * 0.8);
    ctx.lineTo(r.r * 0.6, -r.r * 0.6);
    ctx.lineTo(r.r, r.r * 0.4);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(255,255,255,0.35)";
    ctx.beginPath();
    ctx.moveTo(-r.r * 0.4, -r.r * 0.8);
    ctx.lineTo(r.r * 0.6, -r.r * 0.6);
    ctx.lineTo(r.r * 0.1, 0);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
  // Tyre stacks on the outside of bends.
  for (const t of scenery.tyres) {
    ctx.fillStyle = "#23262e";
    ctx.beginPath(); ctx.arc(t.x, t.y, 15, 0, TAU); ctx.fill();
    ctx.fillStyle = "#e2543e";
    ctx.beginPath(); ctx.arc(t.x, t.y, 15, 0.3, 1.5); ctx.lineTo(t.x, t.y); ctx.fill();
    ctx.fillStyle = "#fff6ea";
    ctx.beginPath(); ctx.arc(t.x, t.y, 15, 2.2, 3.3); ctx.lineTo(t.x, t.y); ctx.fill();
    ctx.fillStyle = "#454e63";
    ctx.beginPath(); ctx.arc(t.x, t.y, 7, 0, TAU); ctx.fill();
  }
  // Lantern posts glowing along the verges.
  for (const l of scenery.lanterns) {
    const flicker = 0.82 + Math.sin(now * 0.006 + l.phase) * 0.18;
    const glow = ctx.createRadialGradient(l.x, l.y, 2, l.x, l.y, 52 * flicker);
    glow.addColorStop(0, "hsla(" + l.hue + ", 95%, 68%, 0.5)");
    glow.addColorStop(1, "hsla(" + l.hue + ", 95%, 60%, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(l.x, l.y, 52 * flicker, 0, TAU); ctx.fill();
    ctx.strokeStyle = "#4a3220";
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(l.x, l.y + 13); ctx.lineTo(l.x, l.y - 4); ctx.stroke();
    ctx.fillStyle = "hsl(" + l.hue + ", 92%, 64%)";
    ctx.beginPath(); ctx.ellipse(l.x, l.y - 9, 8, 10.5, 0, 0, TAU); ctx.fill();
    ctx.strokeStyle = "rgba(90,40,20,0.55)";
    ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.ellipse(l.x, l.y - 9, 4.5, 10.5, 0, 0, TAU); ctx.stroke();
    ctx.fillStyle = "#3a2614";
    ctx.fillRect(l.x - 4, l.y - 21, 8, 3.5);
  }
  // Palm trees, fronds swaying.
  for (const palm of scenery.palms) {
    const sway = Math.sin(now * 0.0011 + palm.lean * 3) * 0.06;
    ctx.save();
    ctx.translate(palm.x, palm.y);
    ctx.scale(palm.size, palm.size);
    ctx.fillStyle = "rgba(0,0,0,0.2)";
    ctx.beginPath(); ctx.ellipse(10, 12, 30, 11, 0.5, 0, TAU); ctx.fill();
    ctx.strokeStyle = "#8a6238";
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(0, 14);
    ctx.quadraticCurveTo(Math.cos(palm.lean) * 8, 0, Math.cos(palm.lean) * 15, -13);
    ctx.stroke();
    const topX = Math.cos(palm.lean) * 15, topY = -13;
    for (let i = 0; i < palm.fronds; i++) {
      const a = (i / palm.fronds) * TAU + palm.lean + sway;
      const len = 42 + (i % 3) * 7;
      ctx.strokeStyle = i % 2 === 0 ? "#2e9e57" : "#3cb868";
      ctx.lineWidth = 6.5;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.quadraticCurveTo(
        topX + Math.cos(a) * len * 0.6, topY + Math.sin(a) * len * 0.6 - 9,
        topX + Math.cos(a) * len, topY + Math.sin(a) * len + 7);
      ctx.stroke();
    }
    ctx.fillStyle = "#6d4c2a";
    ctx.beginPath(); ctx.arc(topX - 5, topY + 4, 5, 0, TAU); ctx.fill();
    ctx.beginPath(); ctx.arc(topX + 6, topY + 5, 5, 0, TAU); ctx.fill();
    ctx.restore();
  }
}

/* ------------------------------------------------------------------ */
/* Painting a kart (top-down, nose pointing +x in local space)         */
/* ------------------------------------------------------------------ */
function drawKart(kart, now) {
  const d = kart.def;
  ctx.save();
  ctx.translate(kart.x, kart.y);

  // Name tag floats above every kart so the field reads at a glance.
  ctx.save();
  ctx.font = "900 15px Trebuchet MS, sans-serif";
  const label = (kart.def.player ? "YOU" : d.name) + " · " + kart.place;
  const tw = ctx.measureText(label).width + 18;
  ctx.fillStyle = kart.def.player ? "rgba(214,140,10,0.92)" : "rgba(12,26,46,0.78)";
  ctx.beginPath(); ctx.roundRect(-tw / 2, -62, tw, 22, 11); ctx.fill();
  ctx.strokeStyle = d.color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.fillText(label, 0, -46.5);
  ctx.restore();

  ctx.rotate(kart.ang);
  // Soft shadow.
  ctx.fillStyle = "rgba(0,0,0,0.32)";
  ctx.beginPath(); ctx.ellipse(3, 7, 37, 25, 0, 0, TAU); ctx.fill();

  // Boost flames lick out of the exhausts.
  if (kart.boostT > 0) {
    for (const side of [1, -1]) {
      const len = 34 + Math.sin(now * 0.05 + side) * 11 + Math.random() * 9;
      const flame = ctx.createLinearGradient(-32, side * 10, -32 - len, side * 10);
      flame.addColorStop(0, "rgba(255,255,255,0.95)");
      flame.addColorStop(0.35, "rgba(123,231,255,0.9)");
      flame.addColorStop(1, "rgba(255,140,66,0)");
      ctx.fillStyle = flame;
      ctx.beginPath();
      ctx.moveTo(-32, side * 10 - 6);
      ctx.lineTo(-32 - len, side * 10);
      ctx.lineTo(-32, side * 10 + 6);
      ctx.closePath(); ctx.fill();
    }
  }

  // Wheels; the fronts visibly steer.
  const wheel = (x, y, steer) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(steer);
    ctx.fillStyle = "#171a21";
    ctx.beginPath(); ctx.roundRect(-11, -6.5, 22, 13, 5); ctx.fill();
    ctx.fillStyle = "#454e63";
    ctx.beginPath(); ctx.roundRect(-7, -3.5, 14, 7, 3); ctx.fill();
    ctx.fillStyle = "#d7e6f7";
    const spoke = kart.wheelSpin % TAU;
    ctx.fillRect(Math.cos(spoke) * 4 - 1.6, Math.sin(spoke) * 2.4 - 1.6, 3.2, 3.2);
    ctx.restore();
  };
  wheel(21, -24, kart.steerVis * 0.42);
  wheel(21, 24, kart.steerVis * 0.42);
  wheel(-21, -25, 0);
  wheel(-21, 25, 0);

  // Body: nose cone, side pods and a rear wing in team colours.
  const bodyGrad = ctx.createLinearGradient(0, -24, 0, 24);
  bodyGrad.addColorStop(0, d.color);
  bodyGrad.addColorStop(1, d.dark);
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(38, 0);
  ctx.quadraticCurveTo(36, -13, 20, -16);
  ctx.lineTo(2, -21);
  ctx.quadraticCurveTo(-16, -25, -27, -20);
  ctx.lineTo(-30, -12);
  ctx.lineTo(-30, 12);
  ctx.lineTo(-27, 20);
  ctx.quadraticCurveTo(-16, 25, 2, 21);
  ctx.lineTo(20, 16);
  ctx.quadraticCurveTo(36, 13, 38, 0);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.28)";
  ctx.lineWidth = 2;
  ctx.stroke();
  // Racing stripe down the nose.
  ctx.fillStyle = "rgba(255,255,255,0.9)";
  ctx.beginPath();
  ctx.moveTo(37, 0); ctx.lineTo(14, -5.5); ctx.lineTo(14, 5.5);
  ctx.closePath(); ctx.fill();
  // Side pods.
  ctx.fillStyle = d.dark;
  ctx.beginPath(); ctx.roundRect(-16, -25, 26, 9, 4); ctx.fill();
  ctx.beginPath(); ctx.roundRect(-16, 16, 26, 9, 4); ctx.fill();
  // Rear wing on struts.
  ctx.fillStyle = "#23262e";
  ctx.fillRect(-33, -7, 6, 14);
  ctx.fillStyle = d.dark;
  ctx.beginPath(); ctx.roundRect(-40, -26, 10, 52, 4); ctx.fill();
  ctx.fillStyle = d.color;
  ctx.beginPath(); ctx.roundRect(-40, -26, 4, 52, 2); ctx.fill();
  // Exhausts.
  ctx.fillStyle = "#9aa7ba";
  ctx.beginPath(); ctx.arc(-32, -10, 4.2, 0, TAU); ctx.fill();
  ctx.beginPath(); ctx.arc(-32, 10, 4.2, 0, TAU); ctx.fill();

  // Seat and driver: torso, arms to the wheel, striped helmet.
  ctx.fillStyle = "#23262e";
  ctx.beginPath(); ctx.roundRect(-17, -14, 27, 28, 8); ctx.fill();
  ctx.fillStyle = d.dark;
  ctx.beginPath(); ctx.ellipse(-4, 0, 13, 12.5, 0, 0, TAU); ctx.fill();
  ctx.strokeStyle = d.dark;
  ctx.lineWidth = 6.5;
  ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(13, -8); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(0, 10); ctx.lineTo(13, 8); ctx.stroke();
  // Steering wheel.
  ctx.save();
  ctx.translate(15, 0);
  ctx.rotate(kart.steerVis * 0.7);
  ctx.strokeStyle = "#171a21";
  ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(0, 0, 8.5, 0, TAU); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(-8.5, 0); ctx.lineTo(8.5, 0); ctx.stroke();
  ctx.restore();
  // Helmet with a team stripe and visor.
  const helm = ctx.createRadialGradient(-8, -5, 2, -4, 0, 15);
  helm.addColorStop(0, "#ffffff");
  helm.addColorStop(0.45, d.helmet);
  helm.addColorStop(1, d.color);
  ctx.fillStyle = helm;
  ctx.beginPath(); ctx.arc(-4, 0, 13.5, 0, TAU); ctx.fill();
  ctx.strokeStyle = "rgba(0,0,0,0.25)";
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.fillStyle = d.color;
  ctx.beginPath(); ctx.ellipse(-4, 0, 13.5, 4.6, 0, 0, TAU); ctx.fill();
  ctx.fillStyle = "#1b2a44";
  ctx.beginPath(); ctx.ellipse(5.5, 0, 5.5, 8.5, 0, -1.25, 1.25); ctx.fill();
  ctx.fillStyle = "rgba(190,230,255,0.85)";
  ctx.beginPath(); ctx.ellipse(7.5, -3.5, 2.6, 4, 0.4, 0, TAU); ctx.fill();
  // Number roundel on the nose.
  ctx.fillStyle = "#ffffff";
  ctx.beginPath(); ctx.arc(24, 0, 8, 0, TAU); ctx.fill();
  ctx.fillStyle = "#22304a";
  ctx.font = "900 11px Trebuchet MS, sans-serif";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(kart.slot + 1), 24, 0.5);
  ctx.textBaseline = "alphabetic";

  // Tide Shield bubble.
  if (kart.shieldT > 0) {
    const r = 52 + Math.sin(now * 0.008) * 3;
    const bubble = ctx.createRadialGradient(-12, -14, 6, 0, 0, r);
    bubble.addColorStop(0, "rgba(200,245,255,0.06)");
    bubble.addColorStop(0.78, "rgba(110,215,255,0.10)");
    bubble.addColorStop(1, "rgba(110,215,255,0.42)");
    ctx.fillStyle = bubble;
    ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill();
    ctx.strokeStyle = "rgba(170,235,255,0.85)";
    ctx.lineWidth = 2.6;
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    ctx.beginPath(); ctx.ellipse(-20, -26, 13, 6, -0.6, 0, TAU); ctx.fill();
  }
  // Spin stars.
  if (kart.spinT > 0) {
    ctx.fillStyle = "#ffd166";
    ctx.font = "17px Trebuchet MS, sans-serif";
    ctx.textAlign = "center";
    for (let i = 0; i < 3; i++) {
      const a = now * 0.012 + (i / 3) * TAU;
      ctx.fillText("★", Math.cos(a) * 30, Math.sin(a) * 30 - 8);
    }
  }
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* HUD                                                                 */
/* ------------------------------------------------------------------ */
const minimap = $("minimap").getContext("2d");
const MAP_BOX = (() => {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of track.pts) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return { minX, maxX, minY, maxY };
})();
function drawMinimap() {
  const mw = 216, mh = 156, pad = 14;
  const scale = Math.min((mw - pad * 2) / (MAP_BOX.maxX - MAP_BOX.minX),
                         (mh - pad * 2) / (MAP_BOX.maxY - MAP_BOX.minY));
  const ox = (mw - (MAP_BOX.maxX - MAP_BOX.minX) * scale) / 2;
  const oy = (mh - (MAP_BOX.maxY - MAP_BOX.minY) * scale) / 2;
  const px = (x) => ox + (x - MAP_BOX.minX) * scale;
  const py = (y) => oy + (y - MAP_BOX.minY) * scale;
  minimap.clearRect(0, 0, mw, mh);
  minimap.beginPath();
  for (let i = 0; i <= SAMPLES; i += 6) {
    const p = track.pts[i % SAMPLES];
    if (i === 0) minimap.moveTo(px(p.x), py(p.y));
    else minimap.lineTo(px(p.x), py(p.y));
  }
  minimap.closePath();
  minimap.lineWidth = 11;
  minimap.strokeStyle = "rgba(255,255,255,0.28)";
  minimap.lineJoin = "round";
  minimap.stroke();
  minimap.lineWidth = 7;
  minimap.strokeStyle = "#8fa8c8";
  minimap.stroke();
  // Start tick.
  const sp = pointAt(0, 0);
  minimap.fillStyle = "#ffffff";
  minimap.fillRect(px(sp.x) - 5, py(sp.y) - 2, 10, 4);
  // Item crates as tiny gold diamonds.
  minimap.fillStyle = "#ffd166";
  for (const crate of race.crates) {
    if (!crate.active) continue;
    minimap.save();
    minimap.translate(px(crate.x), py(crate.y));
    minimap.rotate(Math.PI / 4);
    minimap.fillRect(-2.6, -2.6, 5.2, 5.2);
    minimap.restore();
  }
  // Karts: rivals as dots, the player as a ringed arrow.
  for (const kart of race.karts) {
    if (kart.def.player) continue;
    minimap.fillStyle = kart.def.color;
    minimap.beginPath(); minimap.arc(px(kart.x), py(kart.y), 4.6, 0, TAU); minimap.fill();
    minimap.strokeStyle = "rgba(255,255,255,0.9)";
    minimap.lineWidth = 1.4;
    minimap.stroke();
  }
  const me = player();
  if (me) {
    minimap.save();
    minimap.translate(px(me.x), py(me.y));
    minimap.rotate(me.ang);
    minimap.fillStyle = "#ffcf3f";
    minimap.strokeStyle = "#ffffff";
    minimap.lineWidth = 2;
    minimap.beginPath();
    minimap.moveTo(9, 0); minimap.lineTo(-6, -6); minimap.lineTo(-3, 0); minimap.lineTo(-6, 6);
    minimap.closePath();
    minimap.fill(); minimap.stroke();
    minimap.restore();
  }
}

let hudTick = 0;
function syncHud() {
  const me = player();
  if (!me) return;
  const ord = ORDINALS[me.place - 1];
  $("hud-pos").innerHTML = me.place + '<span class="ord">' + ord.slice(1) +
    '</span><span class="of"> / 8</span>';
  $("hud-lap").textContent = "LAP " + me.lap + " / " + TOTAL_LAPS;
  const sorted = updatePlaces();
  const ahead = sorted[me.place - 2];
  $("hud-gap").textContent = me.finished ? "finished " + fmtTime(me.finishTime)
    : ahead ? "▲ " + ahead.def.name + "  +" + ((ahead.total - me.total) / 480).toFixed(1) + "s"
    : "▲ leading the race!";
  $("hud-time").textContent = fmtTime(race.time);
  $("hud-best").textContent =
    (me.bestLap ? "best lap " + fmtTime(me.bestLap) : "best lap —") +
    (me.lastLap ? " · last " + fmtTime(me.lastLap) : "");
  const kmh = Math.round(Math.abs(me.speed) * 0.32);
  $("speed-num").textContent = kmh;
  $("speed-fill").style.width = clamp((kmh / 250) * 100, 0, 100) + "%";
  // Standings refresh a few times a second is plenty.
  if (++hudTick % 6 === 0) {
    $("hud-standings").innerHTML = sorted.map((k) => {
      const gap = k.place === 1 ? "leader"
        : "+" + ((sorted[0].total - k.total) / 480).toFixed(1) + "s";
      return '<div class="row' + (k.def.player ? " me" : "") + '">' +
        '<span class="n">' + k.place + '</span>' +
        '<span class="dot" style="background:' + k.def.color + '"></span>' +
        '<span class="nm">' + k.def.name + (k.item ? " " + ITEMS[k.item].icon : "") + "</span>" +
        '<span class="gp">' + (k.finished ? "🏁" : gap) + "</span></div>";
    }).join("");
  }
  drawMinimap();
}

/* ------------------------------------------------------------------ */
/* Flow: title → countdown → race → results                            */
/* ------------------------------------------------------------------ */
function startCountdown() {
  resetRace();
  race.mode = "countdown";
  race.countT = 3.4;
  race.countStep = 4;
  $("title-screen").hidden = true;
  $("results").hidden = true;
  $("pause").hidden = true;
  $("hud").hidden = false;
  $("hud-standings").style.visibility = "";
  $("corner-btns").style.visibility = "";
  const el = $("countdown");
  el.textContent = "3";
  el.hidden = false;
  KartAudio.unlock();
  KartAudio.engineStart();
  showToast("🏁 On the grid — hold W at GO!", 2600);
}
function toTitle() {
  resetRace();
  race.mode = "title";
  $("title-screen").hidden = false;
  $("results").hidden = true;
  $("pause").hidden = true;
  $("hud").hidden = true;
  KartAudio.engineStop();
  // Frame the grid to the right of the title card.
  const p = pointAt(-235, 0);
  race.camera.x = p.x - 300;
  race.camera.y = p.y - 30;
  race.camera.zoom = 0.8;
}
function togglePause(force) {
  if (race.mode === "racing" || force === true) {
    if (race.mode !== "racing" && force !== true) return;
    race.mode = "paused";
    $("pause").hidden = false;
    KartAudio.engineStop();
  } else if (race.mode === "paused") {
    race.mode = "racing";
    $("pause").hidden = true;
    KartAudio.engineStart();
  }
}

$("start-btn").addEventListener("click", () => { KartAudio.click(); startCountdown(); });
$("again-btn").addEventListener("click", () => { KartAudio.click(); startCountdown(); });
$("resume-btn").addEventListener("click", () => { KartAudio.click(); togglePause(); });
$("restart-btn").addEventListener("click", () => { KartAudio.click(); startCountdown(); });
$("pause-btn").addEventListener("click", () => togglePause());
$("mute-btn").addEventListener("click", (e) => {
  KartAudio.unlock();
  e.currentTarget.textContent = KartAudio.toggleMute() ? "🔇" : "🔊";
});
$("item-slot").addEventListener("click", (e) => {
  e.stopPropagation();
  const me = player();
  if (me) useItem(me);
});
canvas.addEventListener("pointerdown", () => {
  KartAudio.unlock();
  const me = player();
  if (me && race.mode === "racing") useItem(me);
});

window.addEventListener("keydown", (e) => {
  if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space"].includes(e.code))
    e.preventDefault();
  keys[e.code] = true;
  KartAudio.unlock();
  if (e.repeat) return;
  if (e.code === "Space" || e.code === "KeyE") {
    const me = player();
    if (me) useItem(me);
  } else if (e.code === "Enter") {
    if (race.mode === "title" || race.mode === "finished") startCountdown();
  } else if (e.code === "KeyP" || e.code === "Escape") {
    togglePause();
  } else if (e.code === "KeyR") {
    if (race.mode !== "title") startCountdown();
  } else if (e.code === "KeyM") {
    $("mute-btn").textContent = KartAudio.toggleMute() ? "🔇" : "🔊";
  }
});
window.addEventListener("keyup", (e) => { keys[e.code] = false; });
window.addEventListener("blur", () => {
  for (const k in keys) keys[k] = false;
  if (race.mode === "racing" && !race.shotMode) togglePause(true);
});

/* ------------------------------------------------------------------ */
/* Screenshot staging (?shot=cover|race|items|finish)                  */
/* Real renders of the real game, posed mid-action: the player kart is */
/* driven by the rival brain so the scene stays alive and honest.      */
/* ------------------------------------------------------------------ */
function stageShot(name) {
  race.shotMode = name;
  race.autopilot = true;
  resetRace();
  $("hud").hidden = false;
  const me = player();
  const byName = (n) => race.karts.find((k) => k.def.name === n);

  if (name === "cover") {
    // The grid under the gantry, title card over the left, HUD live.
    race.mode = "countdown";
    race.countT = 99;
    $("title-screen").hidden = false;
    $("countdown").hidden = true;
    $("hud").hidden = true;
    const p = pointAt(-235, 0);
    race.camera.x = p.x - 300;
    race.camera.y = p.y - 30;
    race.camera.zoom = 0.8;
    me.item = null;
    syncItemSlot();
  } else if (name === "race") {
    // Lap 2, running 3rd, boosting out of the harbour bend with a
    // shield in the slot and the leaders in sight.
    race.mode = "racing";
    $("title-screen").hidden = true;
    race.time = 47.32;
    const base = TRACK_LEN * 1.42 + 300;
    const spots = [
      ["Mika", 540, -30], ["Juno", 290, 38], ["You", 0, -12],
      ["Paco", -150, 44], ["Wren", -300, -48], ["Sol", -470, 20],
      ["Ivy", -640, -30], ["Bram", -820, 40],
    ];
    for (const [n, off, lat] of spots) {
      const kart = byName(n);
      placeKart(kart, base + off, lat);
      kart.lapStart = race.time - 12.4;
      kart.bestLap = 31.86;
      const p = pointAt(base + off, lat);
      kart.vx = p.tx * 520; kart.vy = p.ty * 520; kart.speed = 520;
    }
    me.boostT = 1.4;
    me.item = "shield";
    byName("Mika").item = "slick";
    byName("Paco").shieldT = 4;
    syncItemSlot();
    race.camera.x = me.x; race.camera.y = me.y; race.camera.zoom = 0.9;
    showBanner("LAP 2 / 3", 60000);
    showToast("🚀 Comet Boost! Catch Mika and Juno", 60000);
  } else if (name === "items") {
    // Just swept a crate row: boost in hand, a shielded rival ahead,
    // fresh ink behind, more crates glowing up the road.
    race.mode = "racing";
    $("title-screen").hidden = true;
    race.time = 24.08;
    const rowS = CRATE_ROWS[1];
    const base = TRACK_LEN + rowS - 130;
    const spots = [
      ["Juno", 460, 30], ["You", 0, -34], ["Mika", -430, 42],
      ["Sol", -480, -44], ["Paco", -660, 18], ["Wren", -840, -26],
      ["Bram", -1020, 44], ["Ivy", -1200, -38],
    ];
    for (const [n, off, lat] of spots) {
      const kart = byName(n);
      placeKart(kart, base + off, lat);
      kart.lapStart = race.time - 20;
      const p = pointAt(base + off, lat);
      kart.vx = p.tx * 470; kart.vy = p.ty * 470; kart.speed = 470;
    }
    me.item = "boost";
    byName("Juno").shieldT = 5;
    byName("Mika").item = "shield";
    const behind = pointAt(base - 150, 30);
    race.slicks.push({ x: behind.x, y: behind.y, t: 15, owner: me, armT: 30 });
    syncItemSlot();
    race.camera.x = me.x; race.camera.y = me.y; race.camera.zoom = 0.92;
    showToast("🚀 Picked up Comet Boost — Space / click to use", 60000);
  } else if (name === "finish") {
    // Crossing first: results card, confetti, the field streaming home.
    race.mode = "racing";
    $("title-screen").hidden = true;
    race.time = 96.44;
    const finish = TOTAL_LAPS * TRACK_LEN;
    const spots = [
      ["You", 60, -14], ["Mika", -190, 36], ["Juno", -340, -42],
      ["Paco", -520, 24], ["Wren", -700, -30], ["Sol", -880, 42],
      ["Ivy", -1060, -20], ["Bram", -1240, 34],
    ];
    for (const [n, off, lat] of spots) {
      const kart = byName(n);
      placeKart(kart, finish + off, lat);
      kart.lapStart = race.time - 31;
      kart.bestLap = 30.92;
      const p = pointAt(finish + off, lat);
      kart.vx = p.tx * 430; kart.vy = p.ty * 430; kart.speed = 430;
    }
    me.finished = true;
    me.finishTime = 96.44;
    me.bestLap = 30.92;
    race.mode = "finished";
    syncItemSlot();
    race.camera.x = me.x - 240; race.camera.y = me.y; race.camera.zoom = 0.8;
    for (let i = 0; i < 170; i++) {
      race.confetti.push({
        x: Math.random() * W, y: Math.random() * H * 0.75,
        vx: (Math.random() - 0.5) * 70, vy: 40 + Math.random() * 110,
        rot: Math.random() * TAU, vr: (Math.random() - 0.5) * 9,
        t: 30, color: ["#ffd166", "#ff8fb2", "#7be7ff", "#57d977", "#c39bff"][i % 5],
        w: 7 + Math.random() * 6, h: 4 + Math.random() * 5,
      });
    }
    showResults();
  }
  for (const kart of race.karts) kart.aiItemT = 999;
  updatePlaces();
  syncHud();
}

/* ------------------------------------------------------------------ */
/* Main loop and boot                                                  */
/* ------------------------------------------------------------------ */
function fitStage() {
  const scale = Math.min(window.innerWidth / 1280, window.innerHeight / 720);
  document.getElementById("stage").style.transform = "scale(" + scale + ")";
}
window.addEventListener("resize", fitStage);
fitStage();

const params = new URLSearchParams(location.search);
const shot = params.get("shot");
if (shot && ["cover", "race", "items", "finish"].includes(shot)) {
  stageShot(shot);
} else {
  toTitle();
}

let lastT = performance.now();
function frame(now) {
  const dt = clamp((now - lastT) / 1000, 0, 1 / 30);
  lastT = now;
  update(dt);
  drawWorld(now);
  if (!$("hud").hidden) syncHud();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// A small handle for automated playtests: read state, start a race,
// hand the player an item, or warp to the final straight.
window.__kart = {
  race,
  get state() {
    const me = player();
    return {
      mode: race.mode,
      time: race.time,
      trackLength: TRACK_LEN,
      player: me ? {
        x: me.x, y: me.y, speed: me.speed, total: me.total,
        lap: me.lap, place: me.place, item: me.item,
        boostT: me.boostT, finished: me.finished, finishTime: me.finishTime,
      } : null,
      places: updatePlaces().map((k) => k.def.name),
    };
  },
  start: startCountdown,
  giveItem(item) { const me = player(); if (me) { me.item = item; syncItemSlot(); } },
  useItem() { const me = player(); if (me) useItem(me); },
  warpToFinalStraight() {
    const me = player();
    if (!me) return;
    placeKart(me, TOTAL_LAPS * TRACK_LEN - 420, 0);
    const p = pointAt(me.total, 0);
    me.vx = p.tx * 480; me.vy = p.ty * 480; me.speed = 480;
    race.camera.x = me.x; race.camera.y = me.y;
  },
};
