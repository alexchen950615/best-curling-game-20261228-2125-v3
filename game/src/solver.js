// Called-shot solver and grader.
//
// For each of the eight calls the solver searches release angle, speed and
// handle on the real physics (cloned lie, live ice) and keeps the delivery
// whose simulated outcome best matches the call's intent. That suggested
// line is what the skip's broom shows; the player may accept it, move the
// broom, change handle, or throw a different weight entirely. After the
// stone rests, the same intent function grades the shot 0–5 stars and
// names the miss in plain words.

import { SHEET, clamp } from './config.js';
import { simulate, countingStones, distToTee, isGuard } from './physics.js';

const TEE = { x: SHEET.teeX, y: 0 };

function bestOf(stones, team) {
  return countingStones(stones).find((s) => s.team === team) ?? null;
}
function guardsOf(stones, team) {
  return stones.filter((s) => s.team === team && isGuard(s))
    .sort((a, b) => Math.abs(a.y) - Math.abs(b.y));
}
function outOfPlay(s) {
  return s.removed || Math.abs(s.y) > SHEET.width / 2 || s.x > SHEET.backX + SHEET.stoneR ||
    s.x < SHEET.hogX;
}

// Resolve a call against the live lie: pin, target stone, availability.
export function resolveCall(stones, team, callId) {
  const opp = team === 'you' ? 'rival' : 'you';
  const oppBest = bestOf(stones, opp);
  const ownBest = bestOf(stones, team);
  const oppGuards = guardsOf(stones, opp);
  const ownFront = stones
    .filter((s) => s.team === team && !s.removed && s.x > SHEET.hogX && s.x < SHEET.teeX + 0.6)
    .sort((a, b) => Math.hypot(a.x - TEE.x, a.y) - Math.hypot(b.x - TEE.x, b.y))[0] ?? null;

  switch (callId) {
    case 'draw': {
      // Aim at the button, or beside your own shot stone if it sits there.
      let pin = { ...TEE };
      if (ownBest && distToTee(ownBest) < 0.35) pin = { x: TEE.x - 0.1, y: ownBest.y > 0 ? -0.55 : 0.55 };
      else if (oppBest && distToTee(oppBest) < 0.3) pin = { x: TEE.x + 0.15, y: oppBest.y > 0 ? -0.5 : 0.5 };
      return { pin, target: null, available: true, label: 'Draw to the button' };
    }
    case 'guard':
      return { pin: { x: 32.15, y: 0 }, target: null, available: true, label: 'Centre guard' };
    case 'corner': {
      const left = stones.filter((s) => !s.removed && s.y < -0.5 && s.x > 30).length;
      const right = stones.filter((s) => !s.removed && s.y > 0.5 && s.x > 30).length;
      const side = left <= right ? -1 : 1;
      return { pin: { x: 32.55, y: side * 1.18 }, target: null, available: true, label: `Corner guard ${side < 0 ? 'left' : 'right'}` };
    }
    case 'freeze': {
      const target = oppBest ?? ownBest;
      if (!target) return { pin: { ...TEE }, target: null, available: false, reason: 'Nothing counting to freeze to yet.' };
      return {
        pin: { x: target.x - SHEET.stoneR * 2, y: target.y },
        target, available: true, label: 'Freeze to shot stone',
      };
    }
    case 'takeout': {
      if (!oppBest) return { pin: { ...TEE }, target: null, available: false, reason: 'They have nothing counting to take out.' };
      return { pin: { x: oppBest.x, y: oppBest.y }, target: oppBest, available: true, label: 'Take out shot stone' };
    }
    case 'raise': {
      if (!ownFront) return { pin: { ...TEE }, target: null, available: false, reason: 'No stone of yours in front to raise.' };
      return { pin: { x: ownFront.x, y: ownFront.y }, target: ownFront, available: true, label: 'Raise your stone in' };
    }
    case 'peel': {
      const target = oppGuards[0] ?? null;
      if (!target) return { pin: { x: 32.15, y: 0 }, target: null, available: false, reason: 'No guard of theirs to peel.' };
      return { pin: { x: target.x, y: target.y }, target, available: true, label: 'Peel the guard' };
    }
    case 'hitroll': {
      if (!oppBest) return { pin: { ...TEE }, target: null, available: false, reason: 'They have nothing counting to hit.' };
      return { pin: { x: oppBest.x, y: oppBest.y }, target: oppBest, available: true, label: 'Hit and roll behind cover' };
    }
    default:
      return { pin: { ...TEE }, target: null, available: false, reason: 'Unknown call.' };
  }
}

// How well a simulated outcome matches the call. Lower is better.
function outcomeCost(callId, resolved, sim) {
  const thrown = sim.thrown;
  const targetAfter = resolved.target
    ? sim.stones.find((s) => s.id === resolved.target.id) : null;
  const pin = resolved.pin;
  const pinDist = Math.hypot(thrown.x - pin.x, thrown.y - pin.y);
  switch (callId) {
    case 'draw': {
      let cost = pinDist * 2.2;
      if (outOfPlay(thrown)) cost += 6;
      const counting = countingStones(sim.stones);
      if (counting[0] === thrown) cost -= 0.7;
      return cost;
    }
    case 'guard':
    case 'corner': {
      let cost = pinDist * 2.4;
      if (!isGuard(thrown)) cost += 2.5;
      return cost;
    }
    case 'freeze': {
      if (!targetAfter) return 9;
      const gap = Math.hypot(thrown.x - targetAfter.x, thrown.y - targetAfter.y) - SHEET.stoneR * 2;
      let cost = Math.abs(gap) * 3 + Math.max(0, distToTee(targetAfter) - 1.2);
      if (outOfPlay(thrown)) cost += 5;
      return cost;
    }
    case 'takeout': {
      let cost = 0;
      if (targetAfter && !outOfPlay(targetAfter) && distToTee(targetAfter) <= SHEET.houseR) cost += 4;
      if (targetAfter && distToTee(targetAfter) <= SHEET.houseR + SHEET.stoneR) cost += distToTee(targetAfter);
      cost += distToTee(thrown) * 0.8;
      if (outOfPlay(thrown)) cost += 1.6; // rolled out: acceptable, not ideal
      return cost;
    }
    case 'raise': {
      if (!targetAfter) return 9;
      let cost = distToTee(targetAfter) * 2.4;
      if (outOfPlay(targetAfter)) cost += 5;
      if (outOfPlay(thrown)) cost += 0.8;
      return cost;
    }
    case 'peel': {
      let cost = 0;
      if (targetAfter && !outOfPlay(targetAfter) && isGuard(targetAfter)) cost += 4;
      if (!outOfPlay(thrown)) cost += 1.2; // ideal peel: both stones leave
      return cost;
    }
    case 'hitroll': {
      let cost = 0;
      if (targetAfter && !outOfPlay(targetAfter) && distToTee(targetAfter) <= SHEET.houseR) cost += 4;
      // Reward rolling to the side of the house, behind where guards live.
      const rollQuality = Math.abs(Math.abs(thrown.y) - 1.05) + Math.abs(thrown.x - 34.6) * 0.5;
      cost += rollQuality;
      if (outOfPlay(thrown)) cost += 2.2;
      return cost;
    }
    default:
      return pinDist;
  }
}

const BASE_SPEED = {
  draw: 4.2, guard: 3.95, corner: 4.02, freeze: 4.26,
  takeout: 6.1, raise: 4.95, peel: 8.9, hitroll: 5.9,
};

// Search angle/speed/handle for the best delivery of this call.
export function planCall(stones, ice, team, callId) {
  const resolved = resolveCall(stones, team, callId);
  if (!resolved.available) return { ...resolved, callId, available: false };
  const pin = resolved.pin;
  const aimBase = Math.atan2(pin.y, pin.x - SHEET.releaseX);
  const base = BASE_SPEED[callId];
  let best = null;

  const tryShot = (angle, speed, handle) => {
    const sim = simulate(stones, ice, team, angle, speed, handle, { dt: 1 / 45 });
    const cost = outcomeCost(callId, resolved, sim);
    if (!best || cost < best.cost) {
      best = { angle, speed, handle, cost, endX: sim.thrown.x, endY: sim.thrown.y };
    }
  };

  // Coarse grid, then two refinement passes around the winner.
  for (const handle of [1, -1]) {
    for (let si = -4; si <= 4; si++) {
      for (let ai = -4; ai <= 4; ai++) {
        tryShot(aimBase + ai * 0.006, base * (1 + si * 0.045), handle);
      }
    }
  }
  for (const scale of [0.4, 0.16]) {
    const centre = { ...best };
    for (let si = -2; si <= 2; si++) {
      for (let ai = -2; ai <= 2; ai++) {
        tryShot(
          centre.angle + ai * 0.006 * scale,
          centre.speed * (1 + si * 0.045 * scale),
          centre.handle,
        );
      }
    }
  }
  return {
    ...resolved, callId, available: true,
    angle: best.angle, speed: best.speed, handle: best.handle,
    cost: best.cost, expected: { x: best.endX, y: best.endY },
  };
}

// Grade a thrown stone against the call that was made. `before` is the lie
// snapshot (with ids) from before delivery; `after` the rested lie;
// `thrownId` the delivered stone; `plan` the suggested delivery.
export function gradeShot(callId, before, after, thrownId, plan, team) {
  const resolved = resolveCall(before, team, callId);
  const thrown = after.find((s) => s.id === thrownId);
  if (!thrown) return { stars: 0, verdict: 'Stone lost', detail: '' };
  const sim = { stones: after, thrown };
  const cost = outcomeCost(callId, resolved, sim);
  let stars;
  if (cost < 0.35) stars = 5;
  else if (cost < 0.8) stars = 4;
  else if (cost < 1.5) stars = 3;
  else if (cost < 2.6) stars = 2;
  else if (cost < 4.2) stars = 1;
  else stars = 0;

  const pin = resolved.pin;
  const dx = thrown.x - pin.x, dy = thrown.y - pin.y;
  let verdict;
  if (stars >= 5) verdict = 'Perfect — exactly as called';
  else if (stars >= 4) verdict = 'Made it, with room to spare';
  else if (stars >= 3) verdict = 'Useful stone';
  else if (outOfPlay(thrown) && callId !== 'peel') verdict = 'Through the house';
  else if (Math.abs(dx) > Math.abs(dy) * 1.4) verdict = dx > 0 ? 'Heavy — ran long' : 'Light — died short';
  else verdict = dy > 0 ? 'Wide right of the broom' : 'Narrow left of the broom';
  if (plan && thrown.spin !== 0 && Math.sign(thrown.spin) !== Math.sign(plan.handle) && stars < 4) {
    verdict += ' · wrong handle';
  }
  const detail = `Finished ${Math.hypot(dx, dy).toFixed(2)} m from the pin`;
  return { stars, verdict, detail, cost };
}

// The skip's recommendation given the lie, hammer and stones left.
export function recommendCall(stones, team, ctx) {
  const opp = team === 'you' ? 'rival' : 'you';
  const oppBest = bestOf(stones, opp);
  const ownBest = bestOf(stones, team);
  const oppGuards = guardsOf(stones, opp);
  const counting = countingStones(stones);
  const shotIsOurs = counting[0]?.team === team;
  const { stonesLeft, hasHammer, endNumber, totalEnds } = ctx;
  const lateGame = endNumber >= totalEnds - 1;

  if (stonesLeft <= 1) {
    if (!shotIsOurs && oppBest) return ownBest ? 'raise' : 'takeout';
    if (shotIsOurs) return 'guard';
    return 'draw';
  }
  if (oppBest && !shotIsOurs && distToTee(oppBest) < 0.8 && oppGuards.length === 0) {
    return stonesLeft > 4 ? 'freeze' : 'takeout';
  }
  if (oppGuards.length >= 2 && !hasHammer) return 'peel';
  if (shotIsOurs && oppGuards.length === 0) return hasHammer ? 'corner' : 'guard';
  if (!counting.length) return hasHammer ? 'corner' : 'guard';
  if (lateGame && !hasHammer && oppBest) return 'takeout';
  return 'draw';
}

export { clamp };
