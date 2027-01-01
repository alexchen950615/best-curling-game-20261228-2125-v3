// Aurora Cup — game orchestration: screens, tournament bracket, match
// flow, input, commentary, replay, screenshot presets and self-test.
//
// Eight skips, single elimination, under the northern lights. You are the
// fifth seed. Win three matches and the cup is yours; lose and the bracket
// fills in without you, which the crowd will remember.

import {
  SHEET, COL, RIVALS, CALLS, WEIGHT_ZONES, SPEED_MIN, SPEED_MAX,
  makeRng, gauss, clamp, rivalById, callById,
} from './config.js';
import { makeIce, iceReport, wearTrack } from './ice.js';
import {
  makeStone, deliver, stepPhysics, simulate, anyMoving, speedOf,
  countingStones, scoreEnd, isGuard, distToTee, cloneStones,
} from './physics.js';
import { planCall, resolveCall, gradeShot, recommendCall } from './solver.js';
import { planRivalShot, rivalSweepDecision } from './ai.js';
import { AuroraAudio } from './audio.js';
import {
  W, H, px, py, SHEET_PX, rr, panel, text, wrapText, drawSky, drawSheet,
  drawStones, drawStone, drawSweepers, drawGuide, drawBroom, drawHouseInset,
  starsText,
} from './render.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const audio = new AuroraAudio();

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const SEED = Number(params.get('seed') ?? 20270101);
const rng = makeRng(SHOT || params.has('selftest') ? SEED : (Date.now() % 2147483647));

const TIME_SCALE = 1.7; // broadcast pace: a draw runs ~8 seconds

// ---------------------------------------------------------------- career
const SAVE_KEY = 'auroraCupV1';
let career = { cups: 0, matchWins: 0, matchLosses: 0, stars: 0, shots: 0, bestEnd: 0, titles: [] };
try {
  const saved = JSON.parse(localStorage.getItem(SAVE_KEY) ?? 'null');
  if (saved && typeof saved === 'object') career = { ...career, ...saved };
} catch { /* fresh career */ }
function saveCareer() {
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(career)); } catch { /* private mode */ }
}

// ------------------------------------------------------------- tournament
// Quarter-final pairings by seed: 1v8, 4v5 (you), 2v7, 3v6.
function newBracket() {
  const bySeed = (s) => RIVALS.find((r) => r.seed === s).id;
  const match = (a, b) => ({ a, b, scoreA: null, scoreB: null, winner: null });
  return {
    round: 0, // 0 QF, 1 SF, 2 F, 3 done
    rounds: [
      [match(bySeed(1), bySeed(8)), match(bySeed(4), bySeed(5)), match(bySeed(2), bySeed(7)), match(bySeed(3), bySeed(6))],
      [match(null, null), match(null, null)],
      [match(null, null)],
    ],
    champion: null,
    playerAlive: true,
  };
}
let bracket = newBracket();
const ROUND_NAMES = ['Quarter-final', 'Semi-final', 'AURORA CUP FINAL'];
const ROUND_ENDS = [8, 8, 10];

function playerMatch() {
  if (bracket.round > 2) return null;
  return bracket.rounds[bracket.round].find((m) => m.a === 'player' || m.b === 'player') ?? null;
}

// Simulate a match the player is not in: end-by-end with hammer logic,
// rating-weighted. Returns [scoreA, scoreB].
function simulateOtherMatch(aId, bId, ends) {
  const a = rivalById(aId), b = rivalById(bId);
  let scoreA = 0, scoreB = 0, hammer = rng() < 0.5 ? 'a' : 'b';
  for (let end = 0; end < ends; end++) {
    const edge = (a.rating - b.rating) * 0.012;
    const roll = rng() + edge;
    let points = 0, scorer = null;
    if (roll < 0.18) { points = 0; }
    else if (roll < 0.62) { scorer = hammer; points = rng() < 0.45 ? 2 : 1; if (rng() < 0.12) points = 3; }
    else { scorer = hammer === 'a' ? 'b' : 'a'; points = rng() < 0.3 ? 2 : 1; }
    if (scorer === 'a') { scoreA += points; hammer = 'b'; }
    else if (scorer === 'b') { scoreB += points; hammer = 'a'; }
  }
  if (scoreA === scoreB) { // extra end
    if (rng() + (a.rating - b.rating) * 0.01 < 0.5) scoreB += 1; else scoreA += 1;
  }
  return [scoreA, scoreB];
}

function advanceBracket() {
  // Fill every undecided match in the current round, then seed the next.
  const round = bracket.rounds[bracket.round];
  for (const m of round) {
    if (m.winner || !m.a || !m.b) continue;
    const [sa, sb] = simulateOtherMatch(m.a, m.b, ROUND_ENDS[bracket.round]);
    m.scoreA = sa; m.scoreB = sb;
    m.winner = sa > sb ? m.a : m.b;
  }
  if (bracket.round === 2) {
    bracket.champion = round[0].winner;
    bracket.round = 3;
    return;
  }
  const next = bracket.rounds[bracket.round + 1];
  if (bracket.round === 0) {
    next[0].a = round[0].winner; next[0].b = round[1].winner;
    next[1].a = round[2].winner; next[1].b = round[3].winner;
  } else {
    next[0].a = round[0].winner; next[0].b = round[1].winner;
  }
  bracket.round += 1;
  bracket.playerAlive = !!playerMatch();
}

// ------------------------------------------------------------------ match
let screen = 'title'; // title | bracket | match | result
let showHelp = false;
let paused = false;
let buttons = [];
let commentary = [];
let banner = null; // {title, sub, until}
let toast = null;  // grade toast {stars, verdict, detail, until}
let particles = [];
let timeNow = 0;

let M = null; // live match state

function say(line) {
  commentary.unshift(line);
  commentary = commentary.slice(0, 5);
}

function colours() {
  return {
    you: { colour: COL.gold, deep: COL.goldDeep },
    rival: { colour: M.rival.colour, deep: M.rival.deep },
  };
}

function newMatch(rivalId, ends, mode) {
  const rival = rivalById(rivalId);
  M = {
    rival,
    mode, // 'tournament' | 'exhibition'
    totalEnds: ends,
    endNumber: 1,
    score: { you: 0, rival: 0 },
    endScores: [],
    hammer: rng() < 0.5 ? 'you' : 'rival',
    stones: [],
    thrown: { you: 0, rival: 0 },
    turn: null,
    phase: 'call', // call | charge | running | rivalThink | endSummary | replay | over
    ice: makeIce(rng, 1),
    selectedCall: 'draw',
    plan: null,
    aimAngle: 0,
    handle: 1,
    broom: { x: SHEET.teeX, y: 0 },
    manualAim: false,
    chargeSpeed: SPEED_MIN,
    chargeStart: 0,
    runningStone: null,
    beforeLie: null,
    thrownBefore: 0,
    currentCall: null,
    rivalPlan: null,
    thinkUntil: 0,
    wearMark: null,
    replayFrames: [],
    replayAt: 0,
    replayReturn: null,
    stats: {
      you: { shots: 0, stars: 0, made: 0, steals: 0, hammerPoints: 0, hammerEnds: 0 },
      rival: { shots: 0, stars: 0, made: 0, steals: 0, hammerPoints: 0, hammerEnds: 0 },
    },
    shotLog: [],
    winner: null,
  };
  startEnd(true);
  screen = 'match';
  say(`${ROUND_NAMES[bracket.round] ?? 'Exhibition'}: you vs ${rival.name} (${rival.nation}). ${rival.tag}`);
  say(M.hammer === 'you' ? 'You win the coin toss — hammer in the first end.' : `${rival.name} takes the hammer first.`);
}

function startEnd(first = false) {
  M.stones = [];
  M.thrown = { you: 0, rival: 0 };
  if (!first) M.ice = makeIce(rng, M.endNumber);
  M.turn = M.hammer === 'you' ? 'rival' : 'you';
  M.phase = M.turn === 'you' ? 'call' : 'rivalThink';
  M.thinkUntil = timeNow + 1.1;
  if (M.turn === 'you') preparePlayerTurn();
}

function stonesLeft(team) { return 8 - M.thrown[team]; }

function turnContext(team) {
  return {
    stonesLeft: stonesLeft(team),
    hasHammer: M.hammer === team,
    endNumber: M.endNumber,
    totalEnds: M.totalEnds,
    scoreDiff: M.score[team] - M.score[team === 'you' ? 'rival' : 'you'],
  };
}

function preparePlayerTurn() {
  const recommended = recommendCall(M.stones, 'you', turnContext('you'));
  selectCall(recommended, true);
}

function selectCall(callId, silent = false) {
  const resolved = resolveCall(M.stones, 'you', callId);
  if (!resolved.available) {
    if (!silent) say(`Skip: "${resolved.reason}"`);
    return false;
  }
  M.selectedCall = callId;
  M.plan = planCall(M.stones, M.ice, 'you', callId);
  M.aimAngle = M.plan.angle;
  M.handle = M.plan.handle;
  M.broom = { ...M.plan.pin };
  M.manualAim = false;
  M.chargeSpeed = M.plan.speed;
  return true;
}

// -------------------------------------------------------------- delivery
function throwStone(team, angle, speed, handle, callId) {
  M.beforeLie = cloneStones(M.stones);
  M.thrownBefore = M.thrown.you + M.thrown.rival;
  M.currentCall = callId;
  const stone = makeStone(team, SHEET.releaseX, 0);
  M.stones.push(stone);
  deliver(stone, angle, speed, handle);
  M.thrown[team] += 1;
  M.runningStone = stone;
  M.phase = 'running';
  M.wearMark = { x: stone.x, y: stone.y };
  M.replayFrames = [snapshot()];
  M.sweepingNow = false;
  audio.ensure();
}

function snapshot() {
  return M.stones.map((s) => ({ id: s.id, team: s.team, x: s.x, y: s.y, angle: s.angle, removed: s.removed }));
}

let pointerHeld = false;
let spaceHeld = false;

function updateRunning(dt) {
  const stone = M.runningStone;
  if (!stone) return;
  const sweeping = (s) => {
    if (s !== stone) return false;
    if (stone.team === 'you') {
      // Your sweepers work your stone; behind the tee you may also sweep
      // theirs — handled in the rival branch below.
      return pointerHeld || spaceHeld;
    }
    const rivalSweeps = rivalSweepDecision(stone, {
      pin: M.rivalPlan?.pin, team: 'rival',
    });
    const playerSweepsTheirs = (pointerHeld || spaceHeld) && stone.x > SHEET.teeX;
    return rivalSweeps || playerSweepsTheirs;
  };
  M.sweepingNow = sweeping(stone) && speedOf(stone) > 0.1;

  const steps = Math.max(1, Math.round(dt * 240));
  const sub = (dt * TIME_SCALE) / steps;
  for (let i = 0; i < steps; i++) {
    const events = stepPhysics(M.stones, M.ice, sub, sweeping);
    for (const e of events) {
      audio.clack(e.impact);
      if (e.impact > 1.4) say('Granite on granite — that one echoed off the boards.');
      spawnSpray((e.a.x + e.b.x) / 2, (e.a.y + e.b.y) / 2, 6);
    }
    if (!anyMoving(M.stones)) break;
  }

  // Wear tracks along the path; brush polish where sweepers work.
  if (Math.hypot(stone.x - M.wearMark.x, stone.y - M.wearMark.y) > 1.15) {
    wearTrack(M.ice, M.wearMark.x, M.wearMark.y, stone.x, stone.y, M.sweepingNow ? 0.85 : 0.4);
    M.wearMark = { x: stone.x, y: stone.y };
  }
  if (M.sweepingNow && speedOf(stone) > 0.4) {
    spawnSpray(stone.x + 0.3, stone.y, 2);
  }
  audio.setRumble(speedOf(stone));
  audio.setBrush(M.sweepingNow);

  if (M.replayFrames.length === 0 || timeNow - (M.lastFrameAt ?? 0) > 0.09) {
    M.replayFrames.push(snapshot());
    M.lastFrameAt = timeNow;
  }

  if (!anyMoving(M.stones)) finishShot();
}

function spawnSpray(x, y, n) {
  for (let i = 0; i < n; i++) {
    particles.push({
      x: px(x), y: py(y),
      vx: (rng() - 0.5) * 90, vy: -30 - rng() * 70,
      life: 0.5 + rng() * 0.4, born: timeNow,
    });
  }
  if (particles.length > 260) particles = particles.slice(-260);
}

// Apply hog/side/back removals and the free guard zone rule, grade the
// shot, then hand over the turn or close the end.
function finishShot() {
  audio.setRumble(0);
  audio.setBrush(false);
  const stone = M.runningStone;
  const team = stone.team;
  const opp = team === 'you' ? 'rival' : 'you';

  // Free guard zone: among the first four deliveries of the end, a guard
  // in the zone may not be removed. If it is, it is restored and the
  // delivered stone is taken off.
  let fgzViolation = false;
  if (M.thrownBefore < 4) {
    for (const before of M.beforeLie) {
      if (before.team !== opp || !isGuard(before)) continue;
      const after = M.stones.find((s) => s.id === before.id);
      if (after && (after.removed || after.x < SHEET.hogX || Math.abs(after.y) > SHEET.width / 2 || after.x > SHEET.backX + SHEET.stoneR)) {
        after.x = before.x; after.y = before.y; after.vx = 0; after.vy = 0;
        after.removed = false; after.moving = false;
        fgzViolation = true;
      }
    }
    if (fgzViolation) {
      stone.removed = true;
      showBanner('FREE GUARD ZONE', 'Protected guard restored — delivered stone removed.');
      say('Free guard zone violation: their guard is restored, the delivered stone comes off.');
    }
  }

  // Removals.
  for (const s of M.stones) {
    if (s.removed) continue;
    if (s.x < SHEET.hogX || Math.abs(s.y) > SHEET.width / 2 || s.x > SHEET.backX + SHEET.stoneR) {
      s.removed = true;
      if (s === stone && s.x < SHEET.hogX && !fgzViolation) {
        showBanner('HOGGED', 'The stone never crossed the hog line.');
        say('Hogged — that one comes off without counting.');
      }
    }
  }

  // Grade.
  const plan = team === 'you' ? M.plan : M.rivalPlan;
  const grade = gradeShot(M.currentCall, M.beforeLie, M.stones, stone.id, plan, team);
  const st = M.stats[team];
  st.shots += 1;
  st.stars += grade.stars;
  if (grade.stars >= 3) st.made += 1;
  M.shotLog.unshift({
    end: M.endNumber, team, call: M.currentCall, stars: grade.stars,
    verdict: grade.verdict,
  });
  if (team === 'you') {
    career.shots += 1;
    career.stars += grade.stars;
    saveCareer();
    toast = { ...grade, until: timeNow + 3.4 };
    audio.chime(grade.stars);
    if (grade.stars >= 4) audio.crowdSwell(grade.stars === 5);
    say(`You call ${callById(M.currentCall).name}: ${grade.verdict.toLowerCase()} ${starsText(grade.stars)}`);
  } else {
    say(`${M.rival.name} calls ${callById(M.currentCall).name}: ${grade.verdict.toLowerCase()} ${starsText(grade.stars)}`);
    if (grade.stars >= 5) audio.crowdSwell(false);
  }

  M.runningStone = null;
  M.lastReplay = M.replayFrames;

  if (M.thrown.you >= 8 && M.thrown.rival >= 8) {
    closeEnd();
    return;
  }
  M.turn = opp;
  if (M.turn === 'you') {
    M.phase = 'call';
    preparePlayerTurn();
  } else {
    M.phase = 'rivalThink';
    M.thinkUntil = timeNow + 1.15;
  }
}

function closeEnd() {
  const result = scoreEnd(M.stones);
  const entry = { you: 0, rival: 0 };
  if (result.team) {
    entry[result.team] = result.points;
    M.score[result.team] += result.points;
    const hammerTeam = M.hammer;
    if (result.team === hammerTeam) {
      M.stats[hammerTeam].hammerPoints += result.points;
    } else {
      M.stats[result.team].steals += 1;
      showBanner('STEAL!', `${result.team === 'you' ? 'You steal' : `${M.rival.name} steals`} ${result.points} without the hammer.`);
      audio.crowdSwell(true);
    }
    career.bestEnd = Math.max(career.bestEnd, result.team === 'you' ? result.points : 0);
    M.hammer = result.team === 'you' ? 'rival' : 'you';
  } else {
    showBanner('BLANK END', 'No score — hammer stays where it is.');
    say(`End ${M.endNumber} blanked. Hammer retained.`);
  }
  M.stats[M.hammer].hammerEnds += 0; // tracked at end start below
  M.endScores.push(entry);
  say(`End ${M.endNumber}: ${entry.you}–${entry.rival}. Match ${M.score.you}–${M.score.rival}.`);
  saveCareer();

  const done = M.endNumber >= M.totalEnds && M.score.you !== M.score.rival;
  M.phase = 'endSummary';
  M.endSummary = { result, entry, done, extra: M.endNumber >= M.totalEnds && M.score.you === M.score.rival };
}

function nextEndOrMatch() {
  const s = M.endSummary;
  if (s.done) { finishMatch(); return; }
  M.endNumber += 1;
  if (s.extra) {
    M.totalEnds = M.endNumber;
    showBanner('EXTRA END', 'Tied after regulation — one end decides it.');
    say('Extra end. Winner takes the match.');
  }
  M.stats[M.hammer].hammerEnds += 1;
  startEnd();
}

function finishMatch() {
  M.winner = M.score.you > M.score.rival ? 'you' : 'rival';
  M.phase = 'over';
  if (M.winner === 'you') {
    career.matchWins += 1;
    audio.crowdSwell(true);
  } else {
    career.matchLosses += 1;
  }
  if (M.mode === 'tournament') {
    const m = playerMatch();
    if (m) {
      if (m.a === 'player') { m.scoreA = M.score.you; m.scoreB = M.score.rival; }
      else { m.scoreA = M.score.rival; m.scoreB = M.score.you; }
      m.winner = M.winner === 'you' ? 'player' : M.rival.id;
    }
    advanceBracket();
    if (bracket.champion === 'player') {
      career.cups += 1;
      career.titles.push(new Date().getFullYear());
    }
  }
  saveCareer();
  screen = 'result';
}

function showBanner(title, sub) {
  banner = { title, sub, until: timeNow + 3.2 };
}

// ------------------------------------------------------------ rival turn
function updateRivalThink() {
  if (timeNow < M.thinkUntil) return;
  const plan = planRivalShot(M.stones, M.ice, M.rival, turnContext('rival'), rng);
  M.rivalPlan = plan;
  throwStone('rival', plan.angle, plan.speed, plan.handle, plan.callId);
}

// ---------------------------------------------------------------- drawing
function button(x, y, w, h, label, action, opts = {}) {
  const hover = mouse.x >= x && mouse.x <= x + w && mouse.y >= y && mouse.y <= y + h;
  rr(ctx, x, y, w, h, 10);
  ctx.fillStyle = opts.primary
    ? (hover ? '#ffd97a' : COL.gold)
    : (hover ? 'rgba(46,230,168,0.28)' : 'rgba(10,52,42,0.9)');
  ctx.fill();
  ctx.strokeStyle = opts.primary ? COL.goldDeep : COL.panelEdge;
  ctx.lineWidth = 1.2;
  ctx.stroke();
  text(ctx, label, x + w / 2, y + h / 2 + 1, opts.size ?? 16,
    opts.primary ? '#3a2703' : COL.ink, 'center', 800);
  buttons.push({ x, y, w, h, action });
}

function drawTopBar() {
  panel(ctx, 16, 12, W - 32, 52, 'rgba(3,26,20,0.92)');
  text(ctx, '❄ AURORA CUP', 36, 39, 21, COL.gold, 'left', 900);
  if (M && (screen === 'match' || screen === 'result')) {
    const roundLabel = M.mode === 'tournament' ? ROUND_NAMES[Math.min(bracket.round, 2)] : 'Exhibition';
    text(ctx, roundLabel, 250, 39, 14, COL.dim, 'left', 700);
    // Score bug.
    const cx = W / 2;
    text(ctx, 'YOU', cx - 150, 30, 13, COL.gold, 'right', 800);
    text(ctx, String(M.score.you), cx - 118, 40, 30, COL.ink, 'right', 900);
    text(ctx, '—', cx - 96, 40, 22, COL.faint, 'center', 700);
    text(ctx, String(M.score.rival), cx - 74, 40, 30, COL.ink, 'left', 900);
    text(ctx, M.rival.name.toUpperCase(), cx - 38, 30, 13, M.rival.colour, 'left', 800);
    text(ctx, `End ${Math.min(M.endNumber, M.totalEnds)} of ${M.totalEnds}`, cx - 38, 50, 12.5, COL.dim, 'left', 600);
    if (M.hammer === 'you') text(ctx, '🔨 hammer: YOU', cx + 150, 39, 13.5, COL.gold, 'left', 800);
    else text(ctx, `🔨 hammer: ${M.rival.name.split(' ').pop()}`, cx + 150, 39, 13.5, M.rival.colour, 'left', 800);
    // Stones-left pips.
    for (let i = 0; i < 8; i++) {
      ctx.beginPath();
      ctx.arc(W - 292 + i * 16, 30, 6, 0, Math.PI * 2);
      ctx.fillStyle = i < stonesLeft('you') ? COL.gold : 'rgba(255,201,77,0.18)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(W - 292 + i * 16, 50, 6, 0, Math.PI * 2);
      ctx.fillStyle = i < stonesLeft('rival') ? M.rival.colour : 'rgba(255,255,255,0.14)';
      ctx.fill();
    }
  } else {
    text(ctx, 'Eight skips · single elimination · under the northern lights', 250, 39, 14.5, COL.dim, 'left', 600);
    if (career.cups > 0) text(ctx, `🏆 × ${career.cups}`, W - 120, 39, 16, COL.gold, 'right', 800);
  }
  button(W - 92, 20, 36, 36, audio.muted ? '🔇' : '🔊', () => audio.toggleMute(), { size: 16 });
  button(W - 48, 20, 36, 36, '?', () => { showHelp = !showHelp; }, { size: 18 });
}

function labelPill(str, cx, colour = COL.ink) {
  ctx.font = '700 15.5px "Segoe UI", system-ui, sans-serif';
  const w = ctx.measureText(str).width + 36;
  panel(ctx, cx - w / 2, 122, w, 32, 'rgba(3,26,20,0.88)');
  text(ctx, str, cx, 139, 15.5, colour, 'center', 700);
}

function drawMatchScene() {
  drawSheet(ctx, M.ice, timeNow);
  const cols = colours();

  // Trajectory guide while aiming/charging.
  if (M.phase === 'call' || M.phase === 'charge') {
    const speed = M.phase === 'charge' ? M.chargeSpeed : M.plan.speed;
    const sim = simulate(M.stones, M.ice, 'you', M.aimAngle, speed, M.handle, { recordPath: true, dt: 1 / 50 });
    drawGuide(ctx, sim.path);
    drawBroom(ctx, M.broom, COL.gold);
    // Delivered stone waiting at the hack.
    drawStone(ctx, { x: SHEET.releaseX, y: 0, angle: timeNow * M.handle * 0.6 }, COL.gold, COL.goldDeep);
  }
  if (M.phase === 'rivalThink') {
    drawStone(ctx, { x: SHEET.releaseX, y: 0, angle: 0 }, M.rival.colour, M.rival.deep);
    labelPill(`${M.rival.name} is reading the ice…`, px(14));
  }

  if (M.phase === 'replay' && M.replayFrames.length) {
    const idx = Math.min(M.replayFrames.length - 1, Math.floor(M.replayAt * 11));
    const frame = M.replayFrames[idx];
    drawStones(ctx, frame.map((f) => ({ ...f, vx: 0, vy: 0 })), cols);
    labelPill('⟲ REPLAY — last stone', px(19), COL.gold);
  } else {
    drawStones(ctx, M.stones, cols);
  }

  if (M.phase === 'running' && M.runningStone) {
    const c = cols[M.runningStone.team];
    drawSweepers(ctx, M.runningStone, c.colour, timeNow, M.sweepingNow);
    const v = speedOf(M.runningStone);
    const label = M.runningStone.team === 'you'
      ? (M.sweepingNow ? 'SWEEPING — hold to carry it' : 'Hold mouse / SPACE to sweep')
      : (M.sweepingNow ? 'Their sweepers are working' : `${M.rival.name.split(' ').pop()}'s stone running…`);
    labelPill(label, px(19));
    // Speed readout.
    panel(ctx, px(2) - 8, py(2.55) - 16, 150, 32, 'rgba(3,26,20,0.8)');
    text(ctx, `${(v * 3.6).toFixed(1)} km/h`, px(2) + 67, py(2.55), 15, COL.teal, 'center', 800);
  }

  // Spray particles.
  for (const p of particles) {
    const age = timeNow - p.born;
    if (age > p.life) continue;
    ctx.globalAlpha = 1 - age / p.life;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(p.x + p.vx * age, p.y + p.vy * age + 160 * age * age, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawCallDeck() {
  const deckY = 478;
  // --- Call cards (left).
  panel(ctx, 16, deckY, 628, 306);
  const recommended = M.phase === 'call' || M.phase === 'charge'
    ? recommendCall(M.stones, 'you', turnContext('you')) : null;
  text(ctx, 'CALL THE SHOT', 36, deckY + 24, 14, COL.dim, 'left', 800);
  if (recommended) {
    text(ctx, `Skip suggests: ${callById(recommended).name}`, 624, deckY + 24, 13.5, COL.teal, 'right', 700);
  }
  const cardW = 147, cardH = 66, gap = 8, x0 = 28, y0 = deckY + 42;
  CALLS.forEach((call, i) => {
    const cx = x0 + (i % 4) * (cardW + gap);
    const cy = y0 + Math.floor(i / 4) * (cardH + gap);
    const resolved = resolveCall(M.stones, 'you', call.id);
    const selected = M.selectedCall === call.id && (M.phase === 'call' || M.phase === 'charge');
    rr(ctx, cx, cy, cardW, cardH, 10);
    ctx.fillStyle = selected ? 'rgba(255,201,77,0.92)' : resolved.available ? 'rgba(12,60,48,0.95)' : 'rgba(8,34,28,0.6)';
    ctx.fill();
    ctx.strokeStyle = selected ? COL.goldDeep : call.id === recommended ? COL.teal : COL.panelEdge;
    ctx.lineWidth = call.id === recommended && !selected ? 2 : 1.2;
    ctx.stroke();
    const ink = selected ? '#3a2703' : resolved.available ? COL.ink : COL.faint;
    text(ctx, `${call.key} · ${call.name}`, cx + 10, cy + 17, 14.5, ink, 'left', 800);
    wrapText(ctx, resolved.available ? call.blurb : resolved.reason, cx + 10, cy + 38, cardW - 18, 14, 11.5,
      selected ? '#5a4308' : COL.dim);
    if (M.phase === 'call' && resolved.available) {
      buttons.push({ x: cx, y: cy, w: cardW, h: cardH, action: () => { selectCall(call.id); audio.ensure(); audio.uiClick(); } });
    }
  });

  // Commentary + shot log.
  const logY = y0 + 2 * (cardH + gap) + 8;
  text(ctx, '📣', 36, logY + 8, 14, COL.ink, 'left', 700);
  wrapText(ctx, commentary[0] ?? '', 60, logY + 8, 560, 16, 13.5, COL.ink);
  const st = M.stats.you;
  const makePct = st.shots ? Math.round((st.made / st.shots) * 100) : 0;
  text(ctx,
    `Your match: ${st.shots} shots · ${makePct}% made · ${st.stars}★ · steals ${st.steals} · hammer ${st.hammerPoints} pts`,
    36, deckY + 282, 13.5, COL.dim, 'left', 600);

  // --- Weight & ice (middle).
  panel(ctx, 656, deckY, 304, 306);
  text(ctx, 'WEIGHT', 676, deckY + 24, 14, COL.dim, 'left', 800);
  const meterX = 676, meterW = 264, meterY = deckY + 66, meterH = 26;
  const meterPos = (speed) => meterX + ((Math.sqrt(speed) - Math.sqrt(SPEED_MIN)) /
    (Math.sqrt(SPEED_MAX) - Math.sqrt(SPEED_MIN))) * meterW;
  WEIGHT_ZONES.forEach((zone, zi) => {
    const zx = meterPos(zone.lo);
    const zw = meterPos(zone.hi) - zx;
    ctx.fillStyle = zone.colour;
    ctx.globalAlpha = 0.75;
    rr(ctx, zx + 1, meterY, zw - 2, meterH, 5);
    ctx.fill();
    ctx.globalAlpha = 1;
    text(ctx, zone.name, zx + zw / 2, meterY + meterH + 12 + (zi % 2) * 15, 10, zone.colour, 'center', 800);
  });
  if (M.plan) {
    const sx = meterPos(M.plan.speed);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(sx, meterY - 9);
    ctx.lineTo(sx - 6, meterY - 18);
    ctx.lineTo(sx + 6, meterY - 18);
    ctx.closePath();
    ctx.fill();
    text(ctx, 'suggested', sx, meterY - 28, 10.5, COL.ink, 'center', 700);
  }
  if (M.phase === 'charge') {
    const cxp = meterPos(M.chargeSpeed);
    ctx.fillStyle = '#ffffff';
    rr(ctx, cxp - 3, meterY - 5, 6, meterH + 10, 3);
    ctx.fill();
  }
  const handleLabel = M.handle > 0 ? 'Out-turn ↻ (bends right)' : 'In-turn ↺ (bends left)';
  text(ctx, `Handle: ${handleLabel}`, 676, deckY + 132, 13.5, COL.ink, 'left', 700);
  text(ctx, 'A/D handle · ←/→ nudge · mouse = broom', 676, deckY + 152, 11.5, COL.faint, 'left', 500);
  text(ctx, 'Hold mouse / SPACE: charge, release to deliver.', 676, deckY + 169, 11.5, COL.faint, 'left', 500);
  text(ctx, 'Hold again while it runs: sweep.', 676, deckY + 186, 11.5, COL.faint, 'left', 500);

  const report = iceReport(M.ice);
  text(ctx, `🧊 ICE REPORT · ${report.temperature}°C`, 676, deckY + 214, 13, COL.teal, 'left', 800);
  text(ctx, `Hog→tee ${report.hogToTee}s · lane bend L ${report.leftBendCm}cm / R ${report.rightBendCm}cm`,
    676, deckY + 233, 12, COL.dim, 'left', 600);
  wrapText(ctx, report.notes[0] ?? '', 676, deckY + 252, 268, 15, 12, COL.dim);

  // --- House inset (right).
  drawHouseInset(ctx, M.stones, colours(), 984, deckY, 268);

  // End-by-end strip under the sheet.
  const stripY = 448;
  text(ctx, 'ENDS', 36, stripY, 11.5, COL.faint, 'left', 800);
  for (let i = 0; i < M.totalEnds; i++) {
    const ex = 92 + i * 46;
    const done = M.endScores[i];
    const current = i === M.endNumber - 1 && !done;
    rr(ctx, ex, stripY - 13, 40, 26, 6);
    ctx.fillStyle = current ? 'rgba(255,201,77,0.25)' : 'rgba(10,52,42,0.85)';
    ctx.fill();
    ctx.strokeStyle = current ? COL.gold : COL.panelEdge;
    ctx.stroke();
    text(ctx, done ? `${done.you}–${done.rival}` : String(i + 1), ex + 20, stripY, 13,
      done ? COL.ink : COL.faint, 'center', 800);
  }
  button(972, 434, 138, 30, '⟲ Replay (R)', () => startReplay(), { size: 13.5 });
  button(1122, 434, 138, 30, 'Bracket (B)', () => { screen = 'bracket'; }, { size: 13.5 });
}

function startReplay() {
  if (!M?.lastReplay?.length || M.phase === 'running') return;
  M.replayFrames = M.lastReplay;
  M.replayAt = 0;
  M.replayReturn = M.phase;
  M.phase = 'replay';
}

function drawBannerAndToast() {
  if (banner && timeNow < banner.until) {
    const w = 560, x = (W - w) / 2, y = 196;
    panel(ctx, x, y, w, 86, 'rgba(3,26,20,0.94)');
    text(ctx, banner.title, W / 2, y + 30, 30, COL.gold, 'center', 900);
    text(ctx, banner.sub, W / 2, y + 62, 15, COL.ink, 'center', 600);
  }
  if (toast && timeNow < toast.until) {
    const w = 470, x = (W - w) / 2, y = 372;
    panel(ctx, x, y, w, 64, 'rgba(3,26,20,0.94)');
    text(ctx, starsText(toast.stars), x + 86, y + 32, 24, COL.gold, 'center', 800);
    text(ctx, toast.verdict, x + 168, y + 22, 16, COL.ink, 'left', 800);
    text(ctx, toast.detail, x + 168, y + 44, 12.5, COL.dim, 'left', 500);
  }
}

function drawEndSummary() {
  const s = M.endSummary;
  const w = 620, h = 330, x = (W - w) / 2, y = 190;
  panel(ctx, x, y, w, h, 'rgba(3,26,20,0.97)');
  text(ctx, `END ${M.endNumber} COMPLETE`, W / 2, y + 44, 26, COL.gold, 'center', 900);
  const line = s.result.team
    ? `${s.result.team === 'you' ? 'You score' : `${M.rival.name} scores`} ${s.result.points}`
    : 'Blank end — hammer retained';
  text(ctx, line, W / 2, y + 86, 20, COL.ink, 'center', 800);
  text(ctx, `Match: YOU ${M.score.you} — ${M.score.rival} ${M.rival.name.toUpperCase()}`, W / 2, y + 122, 17, COL.dim, 'center', 700);
  // Counting stones recap.
  const counting = countingStones(M.stones);
  text(ctx, counting.length
    ? `Counting: ${counting.map((c) => c.team === 'you' ? '● you' : '● rival').join('  ')}`
    : 'House empty at the count.', W / 2, y + 156, 14, COL.dim, 'center', 600);
  const st = M.stats.you;
  text(ctx, `Your stars this match: ${st.stars}★ over ${st.shots} shots`, W / 2, y + 188, 14, COL.teal, 'center', 700);
  if (s.extra) text(ctx, 'Tied! An extra end will decide the match.', W / 2, y + 220, 15, COL.crimson, 'center', 800);
  button(W / 2 - 130, y + h - 72, 260, 48,
    s.done ? 'See result →' : s.extra ? 'Play extra end →' : `End ${M.endNumber + 1} →`,
    () => nextEndOrMatch(), { primary: true, size: 18 });
}

function drawTitle() {
  // Live sheet behind the title, dressed with a mid-end lie.
  if (M) {
    drawSheet(ctx, M.ice, timeNow);
    drawStones(ctx, M.stones, colours());
    if (M.demoStone) {
      drawStone(ctx, M.demoStone, COL.gold, COL.goldDeep);
      drawSweepers(ctx, M.demoStone, COL.gold, timeNow, true);
    }
  }
  // Trajectory guide across the sheet for live-action feel.
  if (M) {
    const sim = simulate(M.stones, M.ice, 'you', -0.012, 4.35, 1, { recordPath: true, dt: 1 / 50 });
    drawGuide(ctx, sim.path);
  }
  // Title block on a dark band so it never fights the ice.
  panel(ctx, 232, 76, W - 464, 148, 'rgba(3,26,20,0.90)');
  text(ctx, 'AURORA CUP', W / 2, 128, 84, COL.ink, 'center', 900);
  text(ctx, 'C H A M P I O N S H I P   C U R L I N G   U N D E R   N O R T H E R N   L I G H T S',
    W / 2, 178, 16, COL.teal, 'center', 800);
  text(ctx, 'Eight skips. Single elimination. You are the fifth seed nobody scouted.',
    W / 2, 208, 17, COL.dim, 'center', 600);

  // Feature chips.
  const chips = [
    '🏆 8-skip knockout bracket', '🎯 8 called shots, solver lines', '⭐ graded 0–5 stars',
    '🧊 living ice: frost, lanes, worn tracks', '🧹 sweeping holds the line',
    '🔨 hammer · steals · free guards · extra ends',
  ];
  let chipX = 0;
  const chipWidths = chips.map((c) => {
    ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
    return ctx.measureText(c).width + 30;
  });
  const totalW = chipWidths.reduce((a, b) => a + b, 0) + (chips.length - 1) * 10;
  chipX = (W - totalW) / 2;
  // Two rows of three for breathing room.
  const rows = [chips.slice(0, 3), chips.slice(3)];
  rows.forEach((row, r) => {
    const widths = row.map((c) => {
      ctx.font = '700 14px "Segoe UI", system-ui, sans-serif';
      return ctx.measureText(c).width + 30;
    });
    let x = (W - (widths.reduce((a, b) => a + b, 0) + (row.length - 1) * 10)) / 2;
    row.forEach((chip, i) => {
      rr(ctx, x, 470 + r * 46, widths[i], 36, 18);
      ctx.fillStyle = 'rgba(4,32,26,0.88)';
      ctx.fill();
      ctx.strokeStyle = COL.panelEdge;
      ctx.stroke();
      text(ctx, chip, x + widths[i] / 2, 489 + r * 46, 14, COL.ink, 'center', 700);
      x += widths[i] + 10;
    });
  });

  button(W / 2 - 330, 584, 320, 58, bracket.round === 0 && !bracket.rounds[0][1].winner ? '🏆 Enter the Tournament' : '🏆 Continue Tournament',
    () => { screen = 'bracket'; audio.ensure(); }, { primary: true, size: 19 });
  button(W / 2 + 10, 584, 320, 58, 'Exhibition vs Ren Kato',
    () => { audio.ensure(); newMatch('kato', 8, 'exhibition'); }, { size: 18 });
  button(W / 2 - 330, 656, 320, 48, 'How to play (H)', () => { showHelp = true; }, { size: 16 });
  button(W / 2 + 10, 656, 320, 48, 'New tournament draw',
    () => { bracket = newBracket(); screen = 'bracket'; }, { size: 16 });
  const careerLine = career.shots
    ? `Career: ${career.cups} cup${career.cups === 1 ? '' : 's'} · ${career.matchWins}W–${career.matchLosses}L · ${career.stars}★ from ${career.shots} shots · best end ${career.bestEnd}`
    : 'First visit? The ice report and skip suggestions will look after you.';
  text(ctx, careerLine, W / 2, 744, 15, COL.dim, 'center', 600);
  text(ctx, 'Mouse plants the broom · hold to charge · release to deliver · hold again to sweep · 1–8 calls · A/D handle',
    W / 2, 770, 13.5, COL.faint, 'center', 500);
}

function bracketCard(x, y, w, m, label) {
  panel(ctx, x, y, w, 92, 'rgba(4,32,26,0.92)');
  text(ctx, label, x + 14, y + 16, 11, COL.faint, 'left', 800);
  const row = (id, score, ry) => {
    if (!id) {
      text(ctx, '— to be decided —', x + 14, ry, 14, COL.faint, 'left', 600);
      return;
    }
    const r = rivalById(id);
    const isPlayer = id === 'player';
    const won = m.winner === id;
    ctx.fillStyle = isPlayer ? COL.gold : r.colour;
    ctx.beginPath();
    ctx.arc(x + 22, ry, 7, 0, Math.PI * 2);
    ctx.fill();
    text(ctx, `${r.seed}. ${r.name}`, x + 38, ry, 15,
      won ? COL.gold : isPlayer ? COL.ink : COL.dim, 'left', won || isPlayer ? 800 : 600);
    text(ctx, r.nation, x + w - 52, ry, 12, COL.faint, 'right', 700);
    if (score !== null && score !== undefined) {
      text(ctx, String(score), x + w - 22, ry, 17, won ? COL.gold : COL.ink, 'right', 900);
    }
  };
  row(m.a, m.scoreA, y + 42);
  row(m.b, m.scoreB, y + 70);
}

function drawBracket() {
  text(ctx, 'THE DRAW', W / 2, 104, 40, COL.ink, 'center', 900);
  text(ctx, bracket.champion
    ? `${rivalById(bracket.champion).name} lifts the Aurora Cup`
    : bracket.playerAlive
      ? `${ROUND_NAMES[Math.min(bracket.round, 2)]} — win and advance`
      : 'You are out. The bracket plays on without you.',
  W / 2, 140, 16, COL.dim, 'center', 600);

  const colX = [70, 470, 870];
  const labels = ['QUARTER-FINALS · 8 ENDS', 'SEMI-FINALS · 8 ENDS', 'FINAL · 10 ENDS'];
  labels.forEach((label, i) => text(ctx, label, colX[i] + 170, 182, 13, COL.teal, 'center', 800));
  bracket.rounds[0].forEach((m, i) => bracketCard(colX[0], 202 + i * 108, 340, m, `QF${i + 1}`));
  bracket.rounds[1].forEach((m, i) => bracketCard(colX[1], 256 + i * 216, 340, m, `SF${i + 1}`));
  bracketCard(colX[2], 364, 340, bracket.rounds[2][0], '🏆 AURORA CUP FINAL');
  // Connector lines.
  ctx.strokeStyle = 'rgba(120,255,205,0.35)';
  ctx.lineWidth = 2;
  const link = (x1, y1, x2, y2) => {
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo((x1 + x2) / 2, y1);
    ctx.lineTo((x1 + x2) / 2, y2);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  };
  link(410, 248, 470, 302); link(410, 356, 470, 302);
  link(410, 464, 470, 518); link(410, 572, 470, 518);
  link(810, 302, 870, 410); link(810, 518, 870, 410);

  const pm = playerMatch();
  if (pm && bracket.playerAlive && !bracket.champion) {
    const oppId = pm.a === 'player' ? pm.b : pm.a;
    const opp = rivalById(oppId);
    button(W / 2 - 260, 664, 520, 56,
      `▶ Play ${ROUND_NAMES[bracket.round]} vs ${opp.name} (${opp.rating})`,
      () => { audio.ensure(); newMatch(oppId, ROUND_ENDS[bracket.round], 'tournament'); },
      { primary: true, size: 19 });
  } else if (bracket.champion) {
    button(W / 2 - 260, 664, 520, 56, '🏆 New tournament',
      () => { bracket = newBracket(); }, { primary: true, size: 19 });
  } else {
    button(W / 2 - 260, 664, 520, 56, 'Simulate the rest of the bracket →',
      () => { while (bracket.round <= 2) advanceBracket(); }, { primary: true, size: 18 });
  }
  button(70, 664, 220, 48, '← Title', () => { screen = 'title'; }, { size: 16 });
  // Rival scouting strip.
  const scout = RIVALS.filter((r) => r.id !== 'player')
    .map((r) => `${r.name.split(' ').pop()} ${r.rating}`).join(' · ');
  text(ctx, `Scouting: ${scout}`, W / 2, 756, 13, COL.faint, 'center', 500);
}

function drawResult() {
  if (M) {
    drawSheet(ctx, M.ice, timeNow);
    drawStones(ctx, M.stones, colours());
  }
  const w = 760, h = 470, x = (W - w) / 2, y = 150;
  panel(ctx, x, y, w, h, 'rgba(3,26,20,0.97)');
  const champion = bracket.champion === 'player' && M.mode === 'tournament';
  const title = champion ? '🏆 AURORA CUP CHAMPION'
    : M.winner === 'you' ? 'VICTORY' : 'DEFEAT';
  text(ctx, title, W / 2, y + 58, champion ? 40 : 46, M.winner === 'you' ? COL.gold : COL.crimson, 'center', 900);
  text(ctx, `YOU ${M.score.you} — ${M.score.rival} ${M.rival.name.toUpperCase()}`,
    W / 2, y + 112, 26, COL.ink, 'center', 900);
  const quote = M.winner === 'you'
    ? `"${M.rival.quote}" — ${M.rival.name}, gracious in defeat`
    : `"${M.rival.quote}" — ${M.rival.name}`;
  wrapText(ctx, quote, W / 2, y + 150, w - 120, 20, 15, COL.dim, 'center');
  const st = M.stats.you;
  const makePct = st.shots ? Math.round((st.made / st.shots) * 100) : 0;
  const lines = [
    `Shots ${st.shots} · made ${makePct}% · ${st.stars}★ total`,
    `Steals ${st.steals} · hammer points ${st.hammerPoints}`,
    `Ends: ${M.endScores.map((e) => `${e.you}–${e.rival}`).join('  ')}`,
    `Career: ${career.cups} cup${career.cups === 1 ? '' : 's'} · ${career.matchWins}W–${career.matchLosses}L`,
  ];
  lines.forEach((line, i) => text(ctx, line, W / 2, y + 208 + i * 32, 16, COL.ink, 'center', 600));
  if (M.mode === 'tournament' && bracket.playerAlive && !bracket.champion) {
    button(W / 2 - 330, y + h - 84, 320, 54, `Next: ${ROUND_NAMES[bracket.round]} →`,
      () => { screen = 'bracket'; }, { primary: true, size: 18 });
  } else if (M.mode === 'tournament' && bracket.champion) {
    button(W / 2 - 330, y + h - 84, 320, 54, '🏆 See the final bracket',
      () => { screen = 'bracket'; }, { primary: true, size: 18 });
  } else {
    button(W / 2 - 330, y + h - 84, 320, 54, 'Rematch',
      () => newMatch(M.rival.id, M.totalEnds, M.mode), { primary: true, size: 18 });
  }
  button(W / 2 + 10, y + h - 84, 320, 54, 'Title screen',
    () => { screen = 'title'; dressTitle(); }, { size: 18 });
}

function drawHelp() {
  const w = 880, h = 620, x = (W - w) / 2, y = 96;
  panel(ctx, x, y, w, h, 'rgba(3,26,20,0.98)');
  text(ctx, 'HOW TO PLAY', W / 2, y + 42, 30, COL.gold, 'center', 900);
  const cols = [
    ['THE GAME', [
      'Eight stones a side, alternating. Closest to the tee (button) scores; every stone closer than their best counts one.',
      'Hammer throws last. Score and you give the hammer away; blank the end and you keep it. Tied after regulation: extra end.',
      'Stones short of the hog line, off the side, or through the back come off. Early guards sit in the free guard zone: knock one out in the first four deliveries and it is restored, your stone removed.',
    ]],
    ['CALLING & THROWING', [
      'Pick one of eight calls (keys 1–8). The skip solves the real physics for a suggested line, weight and handle — the white tick on the weight meter.',
      'Move the mouse to plant the broom elsewhere, A/D for handle, ←/→ to nudge. Hold mouse or SPACE to charge weight, release to deliver. The dotted guide shows where that delivery finishes.',
      'While your stone runs, hold to sweep: friction drops, curl dies, the stone carries and holds its line. Behind the tee you may sweep their stone through — legal, and they will do it to you.',
    ]],
    ['LIVING ICE & THE CUP', [
      'Each end the sheet changes: lane bias bends one side differently, frost blooms grab and straighten, worn tracks polish in and carry later stones. Read the ice report; watch where stones finish.',
      'Shots are graded 0–5 stars against the call. Win three knockout matches — quarter, semi, final — to lift the Aurora Cup. R replays the last stone, B the bracket, P pause, M sound.',
    ]],
  ];
  let cy = y + 84;
  for (const [heading, paras] of cols) {
    text(ctx, heading, x + 44, cy, 15, COL.teal, 'left', 800);
    cy += 26;
    for (const p of paras) {
      cy = wrapText(ctx, p, x + 44, cy, w - 88, 19, 14.5, COL.ink) + 8;
    }
    cy += 10;
  }
  button(W / 2 - 110, y + h - 58, 220, 42, 'Close (H)', () => { showHelp = false; }, { primary: true, size: 16 });
}

function drawPause() {
  ctx.fillStyle = 'rgba(2,16,12,0.72)';
  ctx.fillRect(0, 0, W, H);
  text(ctx, 'PAUSED', W / 2, H / 2 - 30, 44, COL.ink, 'center', 900);
  button(W / 2 - 130, H / 2 + 10, 260, 50, 'Resume (P)', () => { paused = false; }, { primary: true, size: 18 });
  button(W / 2 - 130, H / 2 + 74, 260, 50, 'Abandon match', () => { paused = false; screen = 'title'; dressTitle(); }, { size: 17 });
}

// ------------------------------------------------------------------ input
const mouse = { x: -100, y: -100 };

function fitCanvas() {
  const scale = Math.min(innerWidth / W, innerHeight / H);
  canvas.style.width = `${Math.floor(W * scale)}px`;
  canvas.style.height = `${Math.floor(H * scale)}px`;
}
addEventListener('resize', fitCanvas);
fitCanvas();

function pointerPos(e) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((e.clientX - rect.left) / rect.width) * W,
    y: ((e.clientY - rect.top) / rect.height) * H,
  };
}

canvas.addEventListener('pointermove', (e) => {
  const p = pointerPos(e);
  mouse.x = p.x; mouse.y = p.y;
  if (screen === 'match' && M?.phase === 'call' && !paused) {
    // Plant the broom where the mouse points on the sheet.
    const mx = (p.x - SHEET_PX.x0) / SHEET_PX.sx;
    const my = (p.y - SHEET_PX.yMid) / SHEET_PX.sy;
    if (mx > 24 && mx < 38 && Math.abs(my) < 2.6) {
      M.broom = { x: clamp(mx, 28.8, 37.2), y: clamp(my, -2.2, 2.2) };
      M.manualAim = true;
      const base = Math.atan2(M.broom.y, M.broom.x - SHEET.releaseX);
      M.aimAngle = base - M.handle * 0.021; // curl compensation
    }
  }
});

canvas.addEventListener('pointerdown', (e) => {
  const p = pointerPos(e);
  mouse.x = p.x; mouse.y = p.y;
  audio.ensure();
  for (let i = buttons.length - 1; i >= 0; i--) {
    const b = buttons[i];
    if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) {
      b.action();
      return;
    }
  }
  if (screen !== 'match' || paused || showHelp) return;
  pointerHeld = true;
  if (M.phase === 'call') {
    M.phase = 'charge';
    M.chargeStart = timeNow;
    M.chargeSpeed = SPEED_MIN;
  }
});

addEventListener('pointerup', () => {
  const wasHeld = pointerHeld;
  pointerHeld = false;
  if (screen === 'match' && M?.phase === 'charge' && wasHeld) {
    throwStone('you', M.aimAngle, M.chargeSpeed, M.handle, M.selectedCall);
  }
});

addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (key === 'h') { showHelp = !showHelp; return; }
  if (key === 'm') { audio.ensure(); audio.toggleMute(); return; }
  if (key === 'p' && screen === 'match') { paused = !paused; return; }
  if (screen !== 'match' || paused || showHelp) return;
  if (key >= '1' && key <= '8' && M.phase === 'call') {
    selectCall(CALLS[Number(key) - 1].id);
  } else if (key === 'a' && M.phase === 'call') {
    M.handle = -1;
    if (M.manualAim) M.aimAngle = Math.atan2(M.broom.y, M.broom.x - SHEET.releaseX) - M.handle * 0.021;
  } else if (key === 'd' && M.phase === 'call') {
    M.handle = 1;
    if (M.manualAim) M.aimAngle = Math.atan2(M.broom.y, M.broom.x - SHEET.releaseX) - M.handle * 0.021;
  } else if (key === 'arrowleft' && M.phase === 'call') {
    M.aimAngle -= 0.0012;
  } else if (key === 'arrowright' && M.phase === 'call') {
    M.aimAngle += 0.0012;
  } else if (key === 'r') {
    startReplay();
  } else if (key === 'b') {
    screen = 'bracket';
  } else if (key === ' ' && !e.repeat) {
    e.preventDefault();
    audio.ensure();
    spaceHeld = true;
    if (M.phase === 'call') {
      M.phase = 'charge';
      M.chargeStart = timeNow;
      M.chargeSpeed = SPEED_MIN;
    }
  } else if (key === 'enter' && M.phase === 'endSummary') {
    nextEndOrMatch();
  }
});

addEventListener('keyup', (e) => {
  if (e.key === ' ') {
    spaceHeld = false;
    if (screen === 'match' && M?.phase === 'charge') {
      throwStone('you', M.aimAngle, M.chargeSpeed, M.handle, M.selectedCall);
    }
  }
});

// ------------------------------------------------------- dressed scenes
function poseStone(team, x, y, angle = 0.6) {
  const s = makeStone(team, x, y);
  s.delivered = true;
  s.angle = angle;
  return s;
}

function dressTitle() {
  newMatch('solberg', 10, 'exhibition');
  M.stones = [
    poseStone('you', 32.2, -0.15, 0.4),
    poseStone('rival', 33.1, 0.85, 1.2),
    poseStone('you', 34.75, 0.28, 2.1),
    poseStone('rival', 35.35, -0.42, 0.9),
    poseStone('you', 35.9, 0.95, 1.7),
    poseStone('rival', 34.2, -1.25, 2.6),
  ];
  M.demoStone = { x: 25.6, y: 0.55, vx: 3.4, vy: 0.12, angle: 1.1, team: 'you' };
  dressIce();
  M.score = { you: 4, rival: 4 };
  M.endNumber = 9;
  M.thrown = { you: 5, rival: 5 };
  screen = 'title';
}

function dressIce() {
  M.ice.frost = [
    { x: 20.5, y: -1.2, r: 1.6, strength: 0.9 },
    { x: 29.5, y: 1.35, r: 1.3, strength: 0.8 },
  ];
  M.ice.tracks = [
    { x1: 6, y1: 0.1, x2: 18, y2: 0.35, polish: 0.7 },
    { x1: 18, y1: 0.35, x2: 30, y2: 0.55, polish: 0.85 },
    { x1: 8, y1: -0.2, x2: 22, y2: -0.5, polish: 0.5 },
    { x1: 22, y1: -0.5, x2: 33, y2: -0.3, polish: 0.65 },
  ];
}

function dressShot(name) {
  if (name === 'cover') {
    dressTitle();
  } else if (name === 'bracket') {
    bracket = newBracket();
    const qf = bracket.rounds[0];
    qf[0].scoreA = 7; qf[0].scoreB = 3; qf[0].winner = qf[0].a;
    qf[1].scoreA = 4; qf[1].scoreB = 6; qf[1].winner = 'player';
    qf[2].scoreA = 5; qf[2].scoreB = 6; qf[2].winner = qf[2].b;
    qf[3].scoreA = 8; qf[3].scoreB = 5; qf[3].winner = qf[3].a;
    advanceBracket();
    dressTitle();
    screen = 'bracket';
  } else if (name === 'sweep') {
    newMatch('amari', 8, 'tournament');
    M.stones = [
      poseStone('rival', 32.3, 0.1, 0.8),
      poseStone('you', 34.8, -0.35, 1.9),
      poseStone('rival', 35.3, 0.45, 0.3),
      poseStone('you', 33.4, 1.3, 2.4),
    ];
    const runner = poseStone('you', 26.8, 0.5, 1.2);
    runner.vx = 3.1; runner.vy = 0.1; runner.moving = true; runner.spin = 1;
    M.stones.push(runner);
    M.runningStone = runner;
    M.phase = 'running';
    M.sweepingNow = true;
    M.currentCall = 'draw';
    M.score = { you: 3, rival: 2 };
    M.endNumber = 5;
    M.thrown = { you: 4, rival: 4 };
    M.stats.you = { shots: 31, stars: 112, made: 21, steals: 1, hammerPoints: 4, hammerEnds: 3 };
    dressIce();
    commentary = ['You call Draw: the sweepers are carrying it past the guard…'];
    screen = 'match';
  } else if (name === 'house') {
    newMatch('solberg', 10, 'tournament');
    M.stones = [
      poseStone('you', 32.25, -0.1, 0.5),
      poseStone('rival', 33.0, 0.9, 1.4),
      poseStone('you', 34.7, 0.22, 2.2),
      poseStone('rival', 35.25, -0.38, 0.7),
      poseStone('you', 35.65, 0.72, 1.1),
      poseStone('rival', 34.35, -1.15, 2.8),
      poseStone('you', 36.15, -0.85, 0.2),
    ];
    M.score = { you: 5, rival: 5 };
    M.endNumber = 9;
    M.hammer = 'you';
    M.thrown = { you: 6, rival: 7 };
    M.stats.you = { shots: 62, stars: 238, made: 44, steals: 2, hammerPoints: 7, hammerEnds: 5 };
    M.phase = 'call';
    preparePlayerTurn();
    dressIce();
    bracket.round = 1;
    commentary = ['End 9 of 10 in the semi-final — shot stone is yours, hammer in hand.'];
    screen = 'match';
  }
}

// ------------------------------------------------------------------- loop
let lastTimestamp = 0;
const FROZEN = !!SHOT;

function frame(timestamp) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (timestamp - lastTimestamp) / 1000 || 0.016);
  lastTimestamp = timestamp;
  if (!FROZEN && !paused) {
    timeNow += dt;
    if (screen === 'match' && M) {
      if (M.phase === 'charge') {
        const t = clamp((timeNow - M.chargeStart) / 1.7, 0, 1);
        M.chargeSpeed = SPEED_MIN + (SPEED_MAX - SPEED_MIN) * t;
      } else if (M.phase === 'running') {
        updateRunning(dt);
      } else if (M.phase === 'rivalThink') {
        updateRivalThink();
      } else if (M.phase === 'replay') {
        M.replayAt += dt;
        if (M.replayAt * 11 >= M.replayFrames.length) {
          M.phase = M.replayReturn ?? 'call';
        }
      }
    }
    particles = particles.filter((p) => timeNow - p.born < p.life);
  } else if (FROZEN) {
    timeNow = 12.35;
  }

  buttons = [];
  drawSky(ctx, timeNow);
  if (screen === 'title') {
    drawTitle();
  } else if (screen === 'bracket') {
    if (M) { /* bracket over sky */ }
    drawBracket();
  } else if (screen === 'match') {
    drawMatchScene();
    drawCallDeck();
    if (M.phase === 'endSummary') drawEndSummary();
  } else if (screen === 'result') {
    drawResult();
  }
  drawTopBar();
  drawBannerAndToast();
  if (showHelp) drawHelp();
  if (paused) drawPause();
}

// --------------------------------------------------------------- selftest
function runSelfTest() {
  const results = [];
  const check = (name, ok, detail = '') => {
    results.push({ name, ok: !!ok, detail });
    console.log(`SELFTEST ${ok ? 'PASS' : 'FAIL'} ${name} ${detail}`);
  };
  const testRng = makeRng(4242);
  const cleanIce = () => {
    const ice = makeIce(testRng, 1);
    ice.laneLeft = 0; ice.laneRight = 0; ice.frost = []; ice.pace = 1;
    return ice;
  };

  const ice = cleanIce();
  const drawSim = simulate([], ice, 'you', 0, 4.2, 1);
  check('delivery-reaches-house', drawSim.thrown.x > 33.5 && drawSim.thrown.x < 36.5, `x=${drawSim.thrown.x.toFixed(2)}`);
  const curlR = simulate([], ice, 'you', 0, 4.2, 1).thrown.y;
  const curlL = simulate([], ice, 'you', 0, 4.2, -1).thrown.y;
  check('curl-bends-both-ways', curlR > 0.4 && curlL < -0.4, `+${curlR.toFixed(2)}/${curlL.toFixed(2)}m`);
  const swept = simulate([], ice, 'you', 0, 4.0, 1, { sweeping: () => true }).thrown;
  const unswept = simulate([], ice, 'you', 0, 4.0, 1).thrown;
  check('sweep-carries', swept.x > unswept.x + 1.5, `${unswept.x.toFixed(1)}->${swept.x.toFixed(1)}`);
  check('sweep-straightens', Math.abs(swept.y) < Math.abs(unswept.y) * 0.6,
    `${Math.abs(unswept.y).toFixed(2)}->${Math.abs(swept.y).toFixed(2)}`);
  const frostIce = cleanIce();
  frostIce.frost = [{ x: 24, y: 0.3, r: 3.2, strength: 1.3 }];
  const frostSim = simulate([], frostIce, 'you', 0, 4.2, 1).thrown;
  check('frost-grabs', frostSim.x < drawSim.thrown.x - 0.4, `${drawSim.thrown.x.toFixed(1)} vs ${frostSim.x.toFixed(1)}`);

  // Solver accuracy across the call catalogue.
  const planErr = (call, stones) => {
    const plan = planCall(stones, cleanIce(), 'you', call);
    if (!plan.available) return { plan, err: 99 };
    const sim = simulate(stones, cleanIce(), 'you', plan.angle, plan.speed, plan.handle);
    return { plan, sim, err: Math.hypot(sim.thrown.x - plan.pin.x, sim.thrown.y - plan.pin.y) };
  };
  check('solver-draw', planErr('draw', []).err < 0.35, `err=${planErr('draw', []).err.toFixed(2)}`);
  check('solver-guard', planErr('guard', []).err < 0.35);
  check('solver-corner', planErr('corner', []).err < 0.4);
  const oppShot = [poseStone('rival', 35.1, 0.15)];
  const freeze = planErr('freeze', oppShot);
  check('solver-freeze', freeze.err < 0.45, `err=${freeze.err.toFixed(2)}`);
  const takeout = planErr('takeout', oppShot);
  const victimAfter = takeout.sim.stones.find((s) => s.team === 'rival');
  check('solver-takeout', distToTee(victimAfter) > SHEET.houseR, `victim at ${distToTee(victimAfter).toFixed(2)}m`);
  const guardLie = [poseStone('rival', 32.2, 0.05)];
  const peel = planErr('peel', guardLie);
  const guardAfter = peel.sim.stones.find((s) => s.team === 'rival');
  check('solver-peel', !isGuard(guardAfter) || guardAfter.x < SHEET.hogX || Math.abs(guardAfter.y) > 2.3);
  const raiseLie = [poseStone('you', 33.6, 0.1)];
  const raise = planErr('raise', raiseLie);
  const raised = raise.sim.stones.filter((s) => s.team === 'you')
    .sort((a, b) => distToTee(a) - distToTee(b))[0];
  check('solver-raise', distToTee(raised) < 1.1, `best own ${distToTee(raised).toFixed(2)}m`);
  const hitroll = planErr('hitroll', oppShot);
  const hrVictim = hitroll.sim.stones.find((s) => s.team === 'rival');
  check('solver-hitroll', distToTee(hrVictim) > SHEET.houseR);

  // Scoring.
  const scored = scoreEnd([
    poseStone('you', 34.9, 0.1), poseStone('you', 35.4, -0.3), poseStone('rival', 36.2, 0.6),
  ]);
  check('scoring-counts-two', scored.team === 'you' && scored.points === 2);
  const blank = scoreEnd([poseStone('you', 32.2, 0)]);
  check('blank-end-no-score', blank.team === null && blank.points === 0);

  // Grading an exact suggested draw.
  const drawPlan = planCall([], cleanIce(), 'you', 'draw');
  const drawOutcome = simulate([], cleanIce(), 'you', drawPlan.angle, drawPlan.speed, drawPlan.handle);
  const grade = gradeShot('draw', [], drawOutcome.stones, drawOutcome.thrown.id, drawPlan, 'you');
  check('grading-stars', grade.stars >= 4, `${grade.stars} stars`);

  // Every rival can plan a shot.
  let rivalsOk = true;
  for (const rival of RIVALS.filter((r) => r.id !== 'player')) {
    const plan = planRivalShot(oppShot, cleanIce(), rival,
      { stonesLeft: 6, hasHammer: false, endNumber: 3, totalEnds: 8, scoreDiff: 0 }, testRng);
    if (!plan.available || !Number.isFinite(plan.speed)) rivalsOk = false;
  }
  check('ai-all-rivals-plan', rivalsOk);

  // Bracket flow: player wins QF, semi-final opponent exists.
  bracket = newBracket();
  const pm = playerMatch();
  check('bracket-qf-opponent', pm && (pm.a === 'amari' || pm.b === 'amari'));
  pm.scoreA = 4; pm.scoreB = 6; pm.winner = 'player';
  advanceBracket();
  const sf = playerMatch();
  check('bracket-advance-to-semi', bracket.round === 1 && !!sf && (sf.a === 'player' || sf.b === 'player'));

  // Ice report + audio surface.
  const report = iceReport(makeIce(testRng, 2));
  check('ice-report', Number(report.hogToTee) > 5 && report.notes.length >= 1);
  check('audio-surface', typeof audio.clack === 'function' && audio.toggleMute() === true && audio.toggleMute() === false);

  // Full bot-vs-bot match on real physics.
  const bot = botMatch(testRng);
  check('full-match-completes', bot.ends >= 8 && bot.scoreYou + bot.scoreRival > 0,
    `${bot.scoreYou}-${bot.scoreRival} in ${bot.ends} ends`);

  const passed = results.filter((r) => r.ok).length;
  const summary = passed === results.length
    ? `SELFTEST ALL PASS (${passed}/${results.length})`
    : `SELFTEST ${passed}/${results.length} PASS — FAILURES: ${results.filter((r) => !r.ok).map((r) => r.name).join(', ')}`;
  statusEl.textContent = summary;
  document.title = summary;
  console.log(summary);
  return results;
}

// Solver bot vs solver bot, eight ends, hammer logic, removals and FGZ.
function botMatch(testRng) {
  let scoreYou = 0, scoreRival = 0, hammer = 'you', ends = 0;
  for (let end = 1; end <= 12; end++) {
    ends = end;
    const ice = makeIce(testRng, end);
    let stones = [];
    const thrown = { you: 0, rival: 0 };
    let turn = hammer === 'you' ? 'rival' : 'you';
    while (thrown.you < 8 || thrown.rival < 8) {
      const ctxBot = {
        stonesLeft: 8 - thrown[turn], hasHammer: hammer === turn,
        endNumber: end, totalEnds: 8, scoreDiff: 0,
      };
      const call = recommendCall(stones, turn, ctxBot);
      let plan = planCall(stones, ice, turn, call);
      if (!plan.available) plan = planCall(stones, ice, turn, 'draw');
      const before = cloneStones(stones);
      const thrownBefore = thrown.you + thrown.rival;
      const sim = simulate(stones, ice, turn,
        plan.angle + gauss(testRng) * 0.0012,
        plan.speed * (1 + gauss(testRng) * 0.006),
        plan.handle, { dt: 1 / 50 });
      stones = sim.stones;
      thrown[turn] += 1;
      // FGZ restore.
      if (thrownBefore < 4) {
        const opp = turn === 'you' ? 'rival' : 'you';
        for (const b of before) {
          if (b.team !== opp || !isGuard(b)) continue;
          const after = stones.find((s) => s.id === b.id);
          if (after && (after.x < SHEET.hogX || Math.abs(after.y) > SHEET.width / 2)) {
            after.x = b.x; after.y = b.y; after.removed = false;
            sim.thrown.removed = true;
          }
        }
      }
      for (const s of stones) {
        if (s.x < SHEET.hogX || Math.abs(s.y) > SHEET.width / 2 || s.x > SHEET.backX + SHEET.stoneR) {
          s.removed = true;
        }
      }
      stones = stones.filter((s) => !s.removed);
      turn = turn === 'you' ? 'rival' : 'you';
    }
    const result = scoreEnd(stones);
    if (result.team === 'you') { scoreYou += result.points; hammer = 'rival'; }
    else if (result.team === 'rival') { scoreRival += result.points; hammer = 'you'; }
    if (end >= 8 && scoreYou !== scoreRival) break;
  }
  return { scoreYou, scoreRival, ends };
}

// -------------------------------------------------------------------- boot
if (params.has('selftest')) {
  dressTitle();
  runSelfTest();
} else if (SHOT) {
  dressShot(SHOT);
} else {
  dressTitle();
}
requestAnimationFrame(frame);
