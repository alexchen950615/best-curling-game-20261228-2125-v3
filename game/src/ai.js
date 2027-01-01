// Rival skips: personality-bent call choice, solver line, human error.
//
// Every rival reads the same lie through a different temperament. The
// wrecker peels guards the solver would leave; the gambler draws buried
// when she should hit; the wall stacks guards; the dynasty simply makes
// the percentage call with the smallest error bars in the building.
// Error scales with rating and with pressure (last stones, late ends,
// close score), separately for draw weight and hit weight.

import { gauss, clamp } from './config.js';
import { planCall, recommendCall, resolveCall } from './solver.js';

const STYLE_BIAS = {
  dynasty: { draw: 0.4, guard: 0.3, corner: 0.3, freeze: 0.5, takeout: 0.2, raise: 0.2, peel: 0.1, hitroll: 0.2 },
  surgeon: { draw: 1.0, guard: 0.2, corner: 0.4, freeze: 1.2, takeout: -0.4, raise: 0.6, peel: -0.8, hitroll: -0.2 },
  wrecker: { draw: -0.8, guard: -0.6, corner: -0.6, freeze: -0.6, takeout: 1.2, raise: 0.2, peel: 1.4, hitroll: 0.8 },
  gambler: { draw: 1.1, guard: -0.4, corner: 1.0, freeze: 0.6, takeout: 0.1, raise: 0.8, peel: -0.6, hitroll: 0.4 },
  wall: { draw: 0.5, guard: 1.4, corner: 1.0, freeze: 0.4, takeout: -0.6, raise: 0.2, peel: -0.4, hitroll: -0.4 },
  metronome: { draw: 0.8, guard: 0.5, corner: 0.5, freeze: 0.3, takeout: 0.3, raise: 0.3, peel: 0.0, hitroll: 0.2 },
  rookie: { draw: 0.7, guard: 0.4, corner: 0.2, freeze: -0.2, takeout: 0.7, raise: -0.2, peel: 0.5, hitroll: 0.0 },
  player: {},
};

const HIT_CALLS = new Set(['takeout', 'peel', 'hitroll', 'raise']);

// Choose and plan the rival's delivery. Returns a plan object from
// planCall with angle/speed perturbed by rating-scaled error, plus the
// call chosen. `ctx`: {stonesLeft, hasHammer, endNumber, totalEnds,
// scoreDiff} from the rival's point of view.
export function planRivalShot(stones, ice, rival, ctx, rng) {
  const team = 'rival';
  const recommended = recommendCall(stones, team, ctx);
  const bias = STYLE_BIAS[rival.style] ?? {};
  const candidates = Object.keys(bias).length ? Object.keys(bias) : [recommended];
  let chosen = recommended;
  let bestScore = -Infinity;
  for (const callId of candidates) {
    const resolved = resolveCall(stones, team, callId);
    if (!resolved.available) continue;
    let score = (bias[callId] ?? 0) + rng() * 0.55;
    if (callId === recommended) score += 0.9;
    // A rookie occasionally talks herself out of the right call.
    if (rival.style === 'rookie' && rng() < 0.18) score += rng() * 1.4;
    if (score > bestScore) { bestScore = score; chosen = callId; }
  }
  let plan = planCall(stones, ice, team, chosen);
  if (!plan.available) {
    chosen = 'draw';
    plan = planCall(stones, ice, team, chosen);
  }

  // Human error: rating 97 is a metronome, 80 is a talented teenager.
  const skill = HIT_CALLS.has(chosen) ? rival.hit : rival.draw;
  const pressure = 1
    + (ctx.stonesLeft <= 2 ? 0.35 : 0)
    + (ctx.endNumber >= ctx.totalEnds - 1 && Math.abs(ctx.scoreDiff) <= 1 ? 0.3 : 0);
  const angleSigma = (100 - skill) * 0.00042 * pressure;
  const speedSigma = (100 - skill) * 0.0016 * pressure;
  plan = {
    ...plan,
    callId: chosen,
    angle: plan.angle + gauss(rng) * angleSigma,
    speed: plan.speed * (1 + gauss(rng) * speedSigma),
  };
  return plan;
}

// Should the rival's sweepers work on this stone right now? They sweep
// their own stone when it projects light of the pin, and — legally —
// sweep the player's stone once it is behind the tee to carry it through.
export function rivalSweepDecision(stone, ctx) {
  const { pin, team } = ctx;
  if (stone.team === 'rival') {
    if (!pin) return false;
    const dist = Math.hypot(pin.x - stone.x, pin.y - stone.y);
    const v = Math.hypot(stone.vx, stone.vy);
    // Projected stopping distance at base friction.
    const projected = (v * v) / (2 * 0.27);
    return projected < dist * 1.02 && stone.x > 12;
  }
  // Player's stone behind the tee: brush it through the house.
  return stone.x > 35.0 && Math.hypot(stone.x - 35, stone.y) < 1.9;
}

export { clamp };
