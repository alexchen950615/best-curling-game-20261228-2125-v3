// Stone physics: sliding friction, late curl from the handle, living-ice
// modifiers, sweeping, and equal-mass granite collisions.
//
// Curl model: lateral acceleration grows as the stone slows (the classic
// late break), scaled by handle direction and the ice under the stone.
// A full-handle draw bends roughly 60 cm; sweeping cuts friction and
// mostly kills the curl, which is how you hold a line or carry weight.

import { SHEET } from './config.js';
import { BASE_FRICTION, frictionAt, curlFactorAt, laneBiasAt } from './ice.js';

let nextStoneId = 1;

export function makeStone(team, x, y) {
  return {
    id: nextStoneId++,
    team, // 'you' | 'rival'
    x, y, vx: 0, vy: 0,
    spin: 0,        // -1 in-turn .. +1 out-turn (sign = curl direction)
    angle: 0,       // handle rotation for drawing
    moving: false,
    removed: false, // out of play (hog / side / back / FGZ restore)
    delivered: false,
    trail: [],
  };
}

export function cloneStones(stones) {
  return stones.map((s) => ({ ...s, trail: [] }));
}

export function speedOf(s) { return Math.hypot(s.vx, s.vy); }

export function anyMoving(stones) {
  return stones.some((s) => s.moving && !s.removed);
}

// Deliver a stone: angle is radians from the +x axis (aim line), speed is
// release speed m/s, handle is -1 / +1.
export function deliver(stone, angle, speed, handle) {
  stone.x = SHEET.releaseX;
  stone.y = 0;
  stone.vx = Math.cos(angle) * speed;
  stone.vy = Math.sin(angle) * speed;
  stone.spin = handle;
  stone.moving = true;
  stone.delivered = true;
  stone.trail = [{ x: stone.x, y: stone.y }];
}

// One physics step. `sweeping` is a predicate (stone) => bool deciding
// whether sweepers are working in front of that stone right now.
// Returns collision events [{a, b, impact}] for sound and commentary.
export function stepPhysics(stones, ice, dt, sweeping = () => false) {
  const events = [];
  for (const s of stones) {
    if (!s.moving || s.removed) continue;
    const v = speedOf(s);
    if (v <= 0.001) { s.moving = false; s.vx = 0; s.vy = 0; continue; }
    const ux = s.vx / v, uy = s.vy / v;
    const swept = sweeping(s);
    let friction = BASE_FRICTION * frictionAt(ice, s.x, s.y);
    if (swept) friction *= 0.52;
    // Curl: perpendicular to travel, stronger as speed falls.
    let curl = 0.024 * s.spin * curlFactorAt(ice, s.x, s.y) * (1.6 / (v + 0.9));
    if (swept) curl *= 0.30;
    const bias = laneBiasAt(ice, s.x, s.y);
    const ax = -ux * friction + -uy * curl;
    const ay = -uy * friction + ux * curl + bias;
    s.vx += ax * dt;
    s.vy += ay * dt;
    // Friction must never reverse the stone.
    if (s.vx * ux + s.vy * uy <= 0.004 && v < 0.06) {
      s.vx = 0; s.vy = 0; s.moving = false;
    }
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    s.angle += s.spin * dt * (2.2 / (v + 0.8));
    if (speedOf(s) < 0.012) { s.vx = 0; s.vy = 0; s.moving = false; }
  }

  // Collisions: equal masses, restitution 0.96, a whisper of spin transfer.
  for (let i = 0; i < stones.length; i++) {
    const a = stones[i];
    if (a.removed) continue;
    for (let j = i + 1; j < stones.length; j++) {
      const b = stones[j];
      if (b.removed) continue;
      const dx = b.x - a.x, dy = b.y - a.y;
      const minD = SHEET.stoneR * 2;
      const d2 = dx * dx + dy * dy;
      if (d2 >= minD * minD || d2 === 0) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d, ny = dy / d;
      const overlap = (minD - d) / 2;
      a.x -= nx * overlap; a.y -= ny * overlap;
      b.x += nx * overlap; b.y += ny * overlap;
      const rvn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
      if (rvn >= 0) continue;
      const restitution = 0.96;
      const impulse = (-(1 + restitution) * rvn) / 2;
      a.vx -= impulse * nx; a.vy -= impulse * ny;
      b.vx += impulse * nx; b.vy += impulse * ny;
      const spinKick = impulse * 0.35;
      a.spin *= 0.55; b.spin = b.spin * 0.4 + spinKick * (nx * a.vy - ny * a.vx >= 0 ? 1 : -1) * 0.2;
      if (speedOf(a) > 0.012) a.moving = true;
      if (speedOf(b) > 0.012) b.moving = true;
      events.push({ a, b, impact: Math.abs(rvn) });
    }
  }
  return events;
}

// Simulate a delivery to rest on a cloned lie. Used by the solver and the
// trajectory guide; never touches the live stones.
export function simulate(stones, ice, team, angle, speed, handle, opts = {}) {
  const sim = cloneStones(stones.filter((s) => !s.removed));
  const thrown = makeStone(team, SHEET.releaseX, 0);
  sim.push(thrown);
  deliver(thrown, angle, speed, handle);
  const dt = opts.dt ?? 1 / 60;
  const maxSteps = opts.maxSteps ?? 60 * 26;
  const path = opts.recordPath ? [{ x: thrown.x, y: thrown.y }] : null;
  let firstContact = null;
  for (let step = 0; step < maxSteps; step++) {
    const events = stepPhysics(sim, ice, dt, opts.sweeping ?? (() => false));
    if (!firstContact && events.length) {
      const e = events[0];
      firstContact = e.a === thrown ? e.b : e.a;
    }
    if (path && step % 6 === 0) path.push({ x: thrown.x, y: thrown.y });
    if (!anyMoving(sim)) break;
    if (thrown.x > SHEET.length + 2) break;
  }
  if (path) path.push({ x: thrown.x, y: thrown.y });
  return { stones: sim, thrown, firstContact, path };
}

// Distance from a stone's centre to the tee.
export function distToTee(s) {
  return Math.hypot(s.x - SHEET.teeX, s.y);
}

// Stones counting in the house, best first.
export function countingStones(stones) {
  return stones
    .filter((s) => !s.removed && distToTee(s) <= SHEET.houseR + SHEET.stoneR)
    .sort((a, b) => distToTee(a) - distToTee(b));
}

// Score an end: the team with shot stone scores one per stone closer than
// the opponent's best. Returns {team: 'you'|'rival'|null, points, counting}.
export function scoreEnd(stones) {
  const counting = countingStones(stones);
  if (!counting.length) return { team: null, points: 0, counting };
  const winner = counting[0].team;
  let points = 0;
  for (const s of counting) {
    if (s.team !== winner) break;
    points++;
  }
  return { team: winner, points, counting };
}

export function isGuard(s) {
  // In front of the house, between hog line and house edge, in play.
  return !s.removed && s.x > SHEET.hogX && s.x < SHEET.teeX - SHEET.houseR &&
    Math.abs(s.y) < SHEET.width / 2;
}

export function inFreeGuardZone(s) {
  return isGuard(s) && Math.abs(s.y) > 0.0; // whole guard band is protected early
}
