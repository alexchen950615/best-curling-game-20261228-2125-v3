// Living ice: every end is resurfaced with its own character.
//
// Three hidden-but-learnable effects ride on top of base friction:
//  - lane bias: each side of the sheet bends stones a little differently,
//    so the left lane may fall toward the centre while the right holds.
//  - frost blooms: pale patches where the pebble has gone dull; stones
//    grab, slow and run straighter through them.
//  - worn tracks: every delivery and brush stroke polishes a line into
//    the sheet; later stones on a polished line run farther and curl less.
// The ice report measures the sheet honestly (hog-to-tee time, lane bend)
// so a careful skip can plan around all three.

import { SHEET, clamp } from './config.js';

export const BASE_FRICTION = 0.27; // deceleration, m/s^2

export function makeIce(rng, endNumber) {
  const frost = [];
  const blooms = 2 + Math.floor(rng() * 3);
  for (let i = 0; i < blooms; i++) {
    frost.push({
      x: 14 + rng() * 20,
      y: (rng() * 2 - 1) * 1.7,
      r: 0.9 + rng() * 1.5,
      strength: 0.5 + rng() * 0.8,
    });
  }
  return {
    end: endNumber,
    // Lateral acceleration bias per lane, m/s^2. Positive pushes toward +y.
    laneLeft: (rng() * 2 - 1) * 0.006,
    laneRight: (rng() * 2 - 1) * 0.006,
    // Overall speed of the sheet this end: 0.94 (heavy) .. 1.06 (keen).
    pace: 0.94 + rng() * 0.12,
    frost,
    tracks: [], // {x1,y1,x2,y2, polish} worn/polished segments
    temperature: -4.5 - rng() * 2.5,
  };
}

// How strongly a point sits inside frost (0..~1.3).
export function frostAt(ice, x, y) {
  let f = 0;
  for (const b of ice.frost) {
    const d = Math.hypot(x - b.x, y - b.y);
    if (d < b.r) f += b.strength * (1 - d / b.r);
  }
  return f;
}

function distToSegment(px, py, s) {
  const dx = s.x2 - s.x1, dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy || 1e-9;
  const t = clamp(((px - s.x1) * dx + (py - s.y1) * dy) / len2, 0, 1);
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}

// Polish under a point from worn tracks (0..1). Tracks are short segments;
// the list is capped so this stays cheap inside the physics loop.
export function polishAt(ice, x, y) {
  let p = 0;
  for (const s of ice.tracks) {
    if (Math.abs(s.x1 - x) > 3 && Math.abs(s.x2 - x) > 3) continue;
    const d = distToSegment(x, y, s);
    if (d < 0.34) p = Math.max(p, s.polish * (1 - d / 0.34));
  }
  return p;
}

// Record a worn segment along a stone's path. Called sparsely while a stone
// runs (every ~1.2 m) and densely where sweepers brush.
export function wearTrack(ice, x1, y1, x2, y2, polish) {
  ice.tracks.push({ x1, y1, x2, y2, polish });
  if (ice.tracks.length > 420) ice.tracks.splice(0, ice.tracks.length - 420);
}

// Friction multiplier at a point: frost grabs, polish carries, pace scales.
export function frictionAt(ice, x, y) {
  const frost = frostAt(ice, x, y);
  const polish = polishAt(ice, x, y);
  return clamp((1 + frost * 0.55 - polish * 0.30) / ice.pace, 0.55, 1.9);
}

// Curl multiplier: frost kills curl, polish straightens a little.
export function curlFactorAt(ice, x, y) {
  const frost = frostAt(ice, x, y);
  const polish = polishAt(ice, x, y);
  return clamp(1 - frost * 0.7 - polish * 0.25, 0.15, 1.1);
}

// Lane bias acceleration at a point, blended across the centre line.
export function laneBiasAt(ice, x, y) {
  if (x < SHEET.hogX - 9) return 0; // bias lives in the scoring half
  const t = clamp((y + 0.6) / 1.2, 0, 1);
  return ice.laneLeft * (1 - t) + ice.laneRight * t;
}

// A plain-language ice report. Bend figures are what a centre-line draw
// with a full handle would do on each lane, in centimetres.
export function iceReport(ice) {
  const hogToTee = (13.5 / ice.pace).toFixed(1);
  const bendCm = (bias) => Math.round((0.62 + bias * 55) * 100);
  const notes = [];
  if (ice.pace > 1.03) notes.push('Keen sheet — stones run long, ease off the weight.');
  else if (ice.pace < 0.97) notes.push('Heavy sheet — give every draw a touch more.');
  else notes.push('Honest pace, close to the practice sheet.');
  if (Math.abs(ice.laneLeft) > 0.004) {
    notes.push(ice.laneLeft > 0
      ? 'Left lane falls toward the centre late.'
      : 'Left lane holds straight, even drifts out.');
  }
  if (Math.abs(ice.laneRight) > 0.004) {
    notes.push(ice.laneRight < 0
      ? 'Right lane falls toward the centre late.'
      : 'Right lane holds straight, even drifts out.');
  }
  if (ice.frost.length >= 4) notes.push('Frost blooms are up — pale patches will grab your stone.');
  if (ice.tracks.length > 60) notes.push('Worn lines are polished in; stones on them run farther.');
  return {
    hogToTee,
    leftBendCm: bendCm(ice.laneLeft),
    rightBendCm: bendCm(ice.laneRight),
    temperature: ice.temperature.toFixed(1),
    notes,
  };
}
