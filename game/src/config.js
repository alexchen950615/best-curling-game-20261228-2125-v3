// Aurora Cup — shared constants, palette, rival skips and shot-call catalogue.
//
// The sheet is modelled in metres. x runs from the hack (0) toward the far
// house; y is across the sheet with 0 on the centre line. The tee sits at
// x = 35, the far hog line 6.40 m short of it, the back line one house
// radius behind it — close to real dimensions, gently compressed so the
// whole sheet, the house inset and the control deck share one screen.

export const SHEET = {
  length: 38.4,          // hack to far boards, metres
  width: 4.75,           // side line to side line
  teeX: 35.0,
  hogX: 28.6,            // far hog line
  nearHogX: 6.4,         // near hog line (delivery must cross it in spirit)
  backX: 36.83,          // back line = tee + house radius
  houseR: 1.83,          // 12-foot ring radius
  stoneR: 0.145,
  releaseX: 2.2,         // where the delivered stone leaves the hand
};

export const COL = {
  ink: '#eafff5',
  dim: '#9fd8c2',
  faint: '#5f9c86',
  gold: '#ffc94d',
  goldDeep: '#e09a1f',
  crimson: '#ff5a6e',
  crimsonDeep: '#c22e42',
  teal: '#2ee6a8',
  violet: '#9a7bff',
  panel: 'rgba(4,32,26,0.88)',
  panelEdge: 'rgba(120,255,205,0.22)',
  ice: '#dff3ee',
  iceShade: '#b9ded4',
  ringBlue: '#1d6fb8',
  ringRed: '#d63b4e',
  ringWhite: '#f4fbf8',
};

// Deterministic RNG (mulberry32) so screenshot presets and self-tests are
// reproducible run over run; live play seeds it from the clock.
export function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return function rng() {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function gauss(rng) {
  // Box–Muller, one sample.
  let u = 0, v = 0;
  while (u === 0) u = rng();
  while (v === 0) v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;

// Eight entrants for the Aurora Cup knockout. The player is seed 5, so the
// quarter-final is against the metronome and the dynasty waits in a possible
// final. Ratings drive AI error; style bends call choice; colour is the
// handle colour their stones wear.
export const RIVALS = [
  {
    id: 'solberg', name: 'Freya Solberg', nation: 'NOR', seed: 1, rating: 97,
    style: 'dynasty', ends: 10, colour: '#ff5a6e', deep: '#c22e42',
    draw: 96, hit: 95, sweep: 94,
    tag: 'Three-time Aurora champion. Never blinks.',
    quote: 'The ice tells me everything. I just listen longer than you.',
    bio: 'Freya has lifted the Aurora Cup three winters running. She plays the percentages, buries you under guards, and takes her two with the hammer like clockwork.',
  },
  {
    id: 'kato', name: 'Ren Kato', nation: 'JPN', seed: 2, rating: 92,
    style: 'surgeon', ends: 8, colour: '#9a7bff', deep: '#6a4fd0',
    draw: 95, hit: 86, sweep: 90,
    tag: 'Draws to the button by centimetres.',
    quote: 'A stone is a sentence. I do not waste words.',
    bio: 'Ren freezes to your shot stone so softly the crowd gasps. Force him to hit and he is merely excellent; let him draw and he is inevitable.',
  },
  {
    id: 'macallister', name: 'Ewan MacAllister', nation: 'SCO', seed: 3, rating: 89,
    style: 'wrecker', ends: 8, colour: '#ff9f43', deep: '#d97a1e',
    draw: 82, hit: 96, sweep: 88,
    tag: 'If it counts, he removes it. Loudly.',
    quote: 'Guards are just stones that have not met me yet.',
    bio: 'Ewan throws peel weight at your best-laid plans and grins through the wreckage. Beat him by making him draw around his own rubble.',
  },
  {
    id: 'amari', name: 'Layla Amari', nation: 'CAN', seed: 4, rating: 87,
    style: 'gambler', ends: 8, colour: '#37c8ff', deep: '#1a8fc7',
    draw: 90, hit: 85, sweep: 92,
    tag: 'Steals ends she has no business stealing.',
    quote: 'Safe is just losing slowly. I prefer the other way.',
    bio: 'Layla lives on the edge of the house: corner guards, buried draws, runbacks through ports that should not exist. One loose end and she is gone.',
  },
  {
    id: 'player', name: 'You — Skip', nation: 'YOU', seed: 5, rating: 88,
    style: 'player', ends: 8, colour: '#ffc94d', deep: '#e09a1f',
    draw: 88, hit: 88, sweep: 88,
    tag: 'The wildcard. The crowd came to see you.',
    quote: 'One end at a time.',
    bio: 'Seeded fifth on a sponsor invitation, which the other seven skips mention often. The aurora does not care about seedings.',
  },
  {
    id: 'petrov', name: 'Mila Petrova', nation: 'BUL', seed: 6, rating: 85,
    style: 'wall', ends: 8, colour: '#2ee6a8', deep: '#159a6e',
    draw: 88, hit: 80, sweep: 86,
    tag: 'Builds a wall, then hides behind it.',
    quote: 'You cannot hit what you cannot see.',
    bio: 'Mila stacks centre guards three deep and draws in behind them. Patience is her weapon; the free guard zone is her shield.',
  },
  {
    id: 'okafor', name: 'Chidi Okafor', nation: 'NGA', seed: 7, rating: 83,
    style: 'metronome', ends: 8, colour: '#ff7ad9', deep: '#c74fa8',
    draw: 86, hit: 84, sweep: 95,
    tag: 'Same delivery, every stone, all night.',
    quote: 'Rhythm beats talent when talent gets nervous.',
    bio: 'Chidi throws with metronome repeatability and the best sweepers in the building. He rarely steals, but he almost never gives an end away.',
  },
  {
    id: 'lindqvist', name: 'Sanna Lindqvist', nation: 'SWE', seed: 8, rating: 80,
    style: 'rookie', ends: 8, colour: '#c9d6ff', deep: '#8fa3e0',
    draw: 81, hit: 79, sweep: 84,
    tag: 'Nineteen, fearless, and improving hourly.',
    quote: 'Everyone here was the rookie once.',
    bio: 'Sanna qualified through the open playdown and has nothing to lose, which makes her the most dangerous first-round draw in the bracket.',
  },
];

export const rivalById = (id) => RIVALS.find((r) => r.id === id);

// The eight called shots. `pin` is described in words for the call card;
// solver.js turns each call into a concrete target from the live lie.
export const CALLS = [
  { id: 'draw', key: '1', name: 'Draw', blurb: 'Slide to the button and sit shot stone.' },
  { id: 'guard', key: '2', name: 'Centre Guard', blurb: 'Stop in front of the house, guarding the line.' },
  { id: 'corner', key: '3', name: 'Corner Guard', blurb: 'Guard the wing for a buried draw later.' },
  { id: 'freeze', key: '4', name: 'Freeze', blurb: 'Kiss the counting stone and stick to it.' },
  { id: 'takeout', key: '5', name: 'Takeout', blurb: 'Remove their shot stone and stay in play.' },
  { id: 'raise', key: '6', name: 'Raise / Tap', blurb: 'Tap your own stone deeper into the house.' },
  { id: 'peel', key: '7', name: 'Peel', blurb: 'Blast the guard out and roll away clean.' },
  { id: 'hitroll', key: '8', name: 'Hit & Roll', blurb: 'Remove theirs, roll behind cover.' },
];

export const callById = (id) => CALLS.find((c) => c.id === id);

// Weight zones for the charge meter, in release speed (m/s).
export const WEIGHT_ZONES = [
  { name: 'GUARD', lo: 3.55, hi: 4.08, colour: '#2ee6a8' },
  { name: 'DRAW', lo: 4.08, hi: 4.58, colour: '#37c8ff' },
  { name: 'HIT', lo: 4.58, hi: 7.3, colour: '#ffc94d' },
  { name: 'PEEL', lo: 7.3, hi: 11.0, colour: '#ff5a6e' },
];
export const SPEED_MIN = 3.1;
export const SPEED_MAX = 11.0;
