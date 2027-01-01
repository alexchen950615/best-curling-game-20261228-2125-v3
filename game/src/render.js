// Broadcast rendering: aurora sky, arena boards and crowd, pebbled sheet
// with frost and worn tracks, granite stones, sweepers, house inset,
// scoreboard and control-deck widgets. All vector, all from code.
//
// The main sheet is a broadcast ellipse projection (house stretched
// vertically so the whole sheet fits); the inset shows the house in true
// proportions with counting stones ringed.

import { SHEET, COL, clamp } from './config.js';
import { countingStones, distToTee } from './physics.js';
import { frostAt } from './ice.js';

export const W = 1280;
export const H = 800;

// Sheet projection.
export const SHEET_PX = { x0: 52, yMid: 276, sx: 30.6, sy: 57 };
export const px = (x) => SHEET_PX.x0 + x * SHEET_PX.sx;
export const py = (y) => SHEET_PX.yMid + y * SHEET_PX.sy;
export const STONE_RX = 14;
export const STONE_RY = 11;

export function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function panel(ctx, x, y, w, h, fill = COL.panel) {
  rr(ctx, x, y, w, h, 12);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = COL.panelEdge;
  ctx.lineWidth = 1;
  ctx.stroke();
}

export function text(ctx, str, x, y, size, colour, align = 'left', weight = 600) {
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, -apple-system, sans-serif`;
  ctx.fillStyle = colour;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(str, x, y);
}

export function wrapText(ctx, str, x, y, maxWidth, lineHeight, size, colour, align = 'left') {
  ctx.font = `500 ${size}px "Segoe UI", system-ui, sans-serif`;
  const words = str.split(' ');
  let line = '';
  let yy = y;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      text(ctx, line, x, yy, size, colour, align, 500);
      line = word;
      yy += lineHeight;
    } else line = test;
  }
  if (line) text(ctx, line, x, yy, size, colour, align, 500);
  return yy + lineHeight;
}

// Deterministic pebble speckle positions, generated once.
const PEBBLES = (() => {
  const pts = [];
  let seed = 1234567;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (let i = 0; i < 900; i++) pts.push({ x: rnd(), y: rnd(), r: 0.6 + rnd() * 1.3, a: 0.05 + rnd() * 0.12 });
  return pts;
})();

const CROWD = (() => {
  const pts = [];
  let seed = 987654;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const hues = ['#2ee6a8', '#ffc94d', '#37c8ff', '#ff7ad9', '#eafff5', '#9a7bff'];
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 150; i++) {
      pts.push({ x: rnd(), row, c: hues[Math.floor(rnd() * hues.length)], bob: rnd() * Math.PI * 2 });
    }
  }
  return pts;
})();

// Aurora sky with animated ribbons and stars; used behind every screen.
export function drawSky(ctx, time) {
  const grad = ctx.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, '#03150f');
  grad.addColorStop(0.45, '#06352a');
  grad.addColorStop(1, '#02100c');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);

  // Stars.
  ctx.fillStyle = 'rgba(234,255,245,0.7)';
  for (let i = 0; i < 90; i++) {
    const sx = ((i * 173) % W) + Math.sin(i * 7.3) * 8;
    const sy = ((i * 97) % 300) + 6;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(time * 0.7 + i));
    ctx.globalAlpha = tw * 0.8;
    ctx.fillRect(sx, sy, 1.6, 1.6);
  }
  ctx.globalAlpha = 1;

  // Aurora ribbons: layered sine curtains, teal into violet.
  const ribbons = [
    { base: 46, amp: 26, colour: 'rgba(46,230,168,0.20)', speed: 0.22, thick: 64 },
    { base: 84, amp: 34, colour: 'rgba(55,200,255,0.14)', speed: 0.16, thick: 84 },
    { base: 26, amp: 18, colour: 'rgba(154,123,255,0.16)', speed: 0.28, thick: 44 },
  ];
  for (const rb of ribbons) {
    ctx.beginPath();
    for (let x = 0; x <= W; x += 16) {
      const y = rb.base + Math.sin(x * 0.004 + time * rb.speed) * rb.amp
        + Math.sin(x * 0.011 - time * rb.speed * 1.7) * rb.amp * 0.35;
      if (x === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    for (let x = W; x >= 0; x -= 16) {
      const y = rb.base + rb.thick + Math.sin(x * 0.004 + time * rb.speed + 0.5) * rb.amp;
      ctx.lineTo(x, y);
    }
    ctx.closePath();
    const g = ctx.createLinearGradient(0, rb.base - 20, 0, rb.base + rb.thick + 30);
    g.addColorStop(0, rb.colour);
    g.addColorStop(1, 'rgba(46,230,168,0)');
    ctx.fillStyle = g;
    ctx.fill();
  }

  // Mountain silhouette.
  ctx.beginPath();
  ctx.moveTo(0, 150);
  const peaks = [70, 118, 60, 132, 84, 140, 66, 122, 92, 136, 74, 128, 88, 150];
  peaks.forEach((p, i) => ctx.lineTo((i + 1) * (W / peaks.length), 150 - p * 0.55));
  ctx.lineTo(W, 150);
  ctx.closePath();
  ctx.fillStyle = 'rgba(3,26,20,0.85)';
  ctx.fill();
}

// The sheet itself: boards, ice, lines, house, frost, tracks, watermark.
export function drawSheet(ctx, ice, time) {
  const top = py(-SHEET.width / 2);
  const bottom = py(SHEET.width / 2);
  const left = px(0) - 24;
  const right = px(SHEET.length) + 24;

  // Crowd strip above the boards.
  for (const c of CROWD) {
    const cx = left + c.x * (right - left);
    const cy = top - 34 + c.row * 10 + Math.sin(time * 2.2 + c.bob) * 1.6;
    ctx.fillStyle = c.c;
    ctx.globalAlpha = 0.5;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  // Boards.
  rr(ctx, left - 6, top - 14, right - left + 12, bottom - top + 28, 16);
  ctx.fillStyle = '#0a2e26';
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,255,205,0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  text(ctx, 'AURORA CUP · TROMSØ ARENA', (left + right) / 2, top - 24, 12, 'rgba(159,216,194,0.75)', 'center', 700);

  // Ice surface.
  const iceGrad = ctx.createLinearGradient(0, top, 0, bottom);
  iceGrad.addColorStop(0, '#e8f6f1');
  iceGrad.addColorStop(0.5, '#d7efe7');
  iceGrad.addColorStop(1, '#c4e4da');
  rr(ctx, px(0), top, px(SHEET.length) - px(0), bottom - top, 10);
  ctx.fillStyle = iceGrad;
  ctx.fill();
  ctx.save();
  rr(ctx, px(0), top, px(SHEET.length) - px(0), bottom - top, 10);
  ctx.clip();

  // Aurora reflection sheen.
  const sheen = ctx.createLinearGradient(px(0), top, px(SHEET.length), bottom);
  sheen.addColorStop(0, 'rgba(46,230,168,0.10)');
  sheen.addColorStop(0.5, 'rgba(55,200,255,0.05)');
  sheen.addColorStop(1, 'rgba(154,123,255,0.10)');
  ctx.fillStyle = sheen;
  ctx.fillRect(px(0), top, px(SHEET.length) - px(0), bottom - top);

  // Pebble.
  for (const p of PEBBLES) {
    ctx.fillStyle = `rgba(90,140,130,${p.a})`;
    ctx.beginPath();
    ctx.arc(px(0) + p.x * (px(SHEET.length) - px(0)), top + p.y * (bottom - top), p.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Frost blooms.
  if (ice) {
    for (const b of ice.frost) {
      const fx = px(b.x), fy = py(b.y);
      const fr = b.r * SHEET_PX.sx;
      const g = ctx.createRadialGradient(fx, fy, 2, fx, fy, fr * 1.6);
      g.addColorStop(0, 'rgba(255,255,255,0.75)');
      g.addColorStop(0.7, 'rgba(240,250,255,0.35)');
      g.addColorStop(1, 'rgba(240,250,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(fx, fy, fr * 1.6, fr * 1.6 * (SHEET_PX.sy / SHEET_PX.sx) * 0.62, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Worn / polished tracks.
    for (const s of ice.tracks) {
      ctx.strokeStyle = `rgba(255,255,255,${0.10 + s.polish * 0.22})`;
      ctx.lineWidth = 5 + s.polish * 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(px(s.x1), py(s.y1));
      ctx.lineTo(px(s.x2), py(s.y2));
      ctx.stroke();
    }
  }

  // Free guard zone tint.
  ctx.fillStyle = 'rgba(255,201,77,0.13)';
  ctx.fillRect(px(SHEET.hogX), top, px(SHEET.teeX - SHEET.houseR) - px(SHEET.hogX), bottom - top);

  // House rings (broadcast ellipse).
  const hx = px(SHEET.teeX), hy = py(0);
  const ring = (r, colour) => {
    ctx.beginPath();
    ctx.ellipse(hx, hy, r * SHEET_PX.sx, r * SHEET_PX.sy, 0, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
  };
  ring(SHEET.houseR, COL.ringBlue);
  ring(1.22, COL.ringWhite);
  ring(0.61, COL.ringRed);
  ring(0.15, COL.ringWhite);

  // Lines.
  const vline = (x, colour, width, dash = []) => {
    ctx.strokeStyle = colour;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(px(x), top);
    ctx.lineTo(px(x), bottom);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  vline(SHEET.nearHogX, 'rgba(214,59,78,0.75)', 4);
  vline(SHEET.hogX, 'rgba(214,59,78,0.9)', 5);
  vline(SHEET.backX, 'rgba(20,60,80,0.55)', 3);
  vline(SHEET.teeX, 'rgba(20,60,80,0.35)', 2, [6, 6]);
  // Centre line.
  ctx.strokeStyle = 'rgba(20,60,80,0.30)';
  ctx.lineWidth = 2;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(px(0), hy);
  ctx.lineTo(px(SHEET.length), hy);
  ctx.stroke();
  ctx.setLineDash([]);
  // Hack.
  ctx.fillStyle = '#123c34';
  rr(ctx, px(1.1), hy - 16, 10, 32, 3);
  ctx.fill();

  // Labels.
  text(ctx, 'HOG', px(SHEET.hogX), top + 14, 11, 'rgba(160,30,50,0.85)', 'center', 800);
  text(ctx, 'FREE GUARD ZONE', (px(SHEET.hogX) + px(SHEET.teeX - SHEET.houseR)) / 2, bottom - 14, 11, 'rgba(140,95,10,0.9)', 'center', 800);
  text(ctx, 'TEE', hx, top + 14, 11, 'rgba(20,60,80,0.8)', 'center', 800);
  ctx.restore();
}

// One granite stone with handle, shadow and optional counting ring.
export function drawStone(ctx, stone, colour, deep, opts = {}) {
  const x = px(stone.x), y = py(stone.y);
  // Shadow.
  ctx.fillStyle = 'rgba(10,40,40,0.28)';
  ctx.beginPath();
  ctx.ellipse(x + 3, y + 5, STONE_RX, STONE_RY, 0, 0, Math.PI * 2);
  ctx.fill();
  // Granite body.
  const g = ctx.createRadialGradient(x - 4, y - 4, 2, x, y, STONE_RX + 2);
  g.addColorStop(0, '#f2f5f4');
  g.addColorStop(0.55, '#c8d2d0');
  g.addColorStop(1, '#8fa3a0');
  ctx.beginPath();
  ctx.ellipse(x, y, STONE_RX, STONE_RY, 0, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();
  ctx.strokeStyle = 'rgba(40,70,70,0.55)';
  ctx.lineWidth = 1;
  ctx.stroke();
  // Running band.
  ctx.beginPath();
  ctx.ellipse(x, y, STONE_RX * 0.78, STONE_RY * 0.78, 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(90,115,112,0.5)';
  ctx.stroke();
  // Handle: coloured grip rotating with the stone.
  const a = stone.angle ?? 0;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(a);
  ctx.fillStyle = deep;
  rr(ctx, -9, -3.4, 18, 6.8, 3.4);
  ctx.fill();
  ctx.fillStyle = colour;
  rr(ctx, -9, -3.4, 18, 3.6, 1.8);
  ctx.fill();
  ctx.restore();
  if (opts.counting) {
    ctx.beginPath();
    ctx.ellipse(x, y, STONE_RX + 4, STONE_RY + 4, 0, 0, Math.PI * 2);
    ctx.strokeStyle = opts.shot ? '#ffc94d' : 'rgba(255,255,255,0.85)';
    ctx.lineWidth = opts.shot ? 3 : 2;
    ctx.stroke();
  }
  if (opts.shot) {
    text(ctx, '★', x, y - STONE_RY - 11, 15, '#e09a1f', 'center', 800);
  }
}

export function drawStones(ctx, stones, colours) {
  const counting = countingStones(stones);
  const countingIds = new Set(counting.map((s) => s.id));
  const shotId = counting[0]?.id;
  const sorted = [...stones].filter((s) => !s.removed).sort((a, b) => a.y - b.y);
  for (const s of sorted) {
    const c = colours[s.team];
    drawStone(ctx, s, c.colour, c.deep, {
      counting: countingIds.has(s.id),
      shot: s.id === shotId,
    });
  }
}

// Two sweepers working in front of a running stone.
export function drawSweepers(ctx, stone, colour, time, active) {
  const x = px(stone.x), y = py(stone.y);
  const v = Math.hypot(stone.vx, stone.vy);
  if (v < 0.05) return;
  const dirx = stone.vx / v, diry = stone.vy / v;
  for (const side of [-1, 1]) {
    const sx = x + dirx * 34 - diry * side * 27;
    const sy = y + diry * 34 + dirx * side * 27;
    const scrub = active ? Math.sin(time * 26 + side * 2) * 7 : Math.sin(time * 3 + side) * 2;
    // Body.
    ctx.strokeStyle = '#0d2b24';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(sx, sy - 16);
    ctx.lineTo(sx - dirx * 8, sy + 12);
    ctx.stroke();
    // Head.
    ctx.fillStyle = '#f0c8a0';
    ctx.beginPath();
    ctx.arc(sx, sy - 22, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colour;
    ctx.beginPath();
    ctx.arc(sx, sy - 25, 6.5, Math.PI, Math.PI * 2);
    ctx.fill();
    // Broom to the ice in front of the stone.
    const bx = x + dirx * 22 + scrub * -diry;
    const by = y + diry * 22 + scrub * dirx;
    ctx.strokeStyle = '#7a5a34';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx, sy - 10);
    ctx.lineTo(bx, by);
    ctx.stroke();
    ctx.fillStyle = colour;
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(Math.atan2(diry, dirx));
    rr(ctx, -3, -11, 6, 22, 3);
    ctx.fill();
    ctx.restore();
  }
}

// Dotted trajectory guide from a simulated path.
export function drawGuide(ctx, path, colour = 'rgba(255,201,77,0.9)') {
  if (!path || path.length < 2) return;
  ctx.fillStyle = colour;
  for (let i = 0; i < path.length; i += 2) {
    const p = path[i];
    const r = 2.6 - (i / path.length) * 1.2;
    ctx.globalAlpha = 0.95 - (i / path.length) * 0.45;
    ctx.beginPath();
    ctx.arc(px(p.x), py(p.y), Math.max(1.2, r), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const end = path[path.length - 1];
  ctx.beginPath();
  ctx.ellipse(px(end.x), py(end.y), STONE_RX, STONE_RY, 0, 0, Math.PI * 2);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
}

// Skip's broom marker at the aim pin.
export function drawBroom(ctx, pin, colour) {
  const x = px(pin.x), y = py(pin.y);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x, y - 34);
  ctx.lineTo(x, y - 6);
  ctx.stroke();
  ctx.fillStyle = colour;
  rr(ctx, x - 11, y - 7, 22, 7, 3);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(x, y, STONE_RX + 3, STONE_RY + 3, 0, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 1.5;
  ctx.setLineDash([4, 4]);
  ctx.stroke();
  ctx.setLineDash([]);
}

// True-proportion house close-up with counting stones ringed.
export function drawHouseInset(ctx, stones, colours, x, y, size) {
  panel(ctx, x, y, size, size + 30);
  text(ctx, 'HOUSE — TRUE SCALE', x + size / 2, y + 17, 12, COL.dim, 'center', 800);
  const cx = x + size / 2, cy = y + 30 + (size - 30) / 2;
  const scale = ((size - 30) / 2 - 10) / (SHEET.houseR + 0.55);
  const ix = (mx) => cx + (mx - SHEET.teeX) * scale;
  const iy = (my) => cy + my * scale;
  // Ice.
  ctx.save();
  rr(ctx, x + 6, y + 30, size - 12, size - 30, 10);
  ctx.clip();
  ctx.fillStyle = '#dff3ee';
  ctx.fillRect(x + 6, y + 30, size - 12, size - 30);
  const ring = (r, colour) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r * scale, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
  };
  ring(SHEET.houseR, COL.ringBlue);
  ring(1.22, COL.ringWhite);
  ring(0.61, COL.ringRed);
  ring(0.15, COL.ringWhite);
  ctx.strokeStyle = 'rgba(20,60,80,0.4)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x + 6, cy);
  ctx.lineTo(x + size - 6, cy);
  ctx.moveTo(cx, y + 30);
  ctx.lineTo(cx, y + size);
  ctx.stroke();
  const counting = countingStones(stones);
  const countingIds = new Set(counting.map((s) => s.id));
  for (const s of stones) {
    if (s.removed || Math.abs(s.x - SHEET.teeX) > 3.4 || Math.abs(s.y) > 2.6) continue;
    const sx = ix(s.x), sy = iy(s.y);
    const r = SHEET.stoneR * scale;
    ctx.fillStyle = 'rgba(10,40,40,0.25)';
    ctx.beginPath();
    ctx.arc(sx + 2, sy + 3, r, 0, Math.PI * 2);
    ctx.fill();
    const g = ctx.createRadialGradient(sx - 3, sy - 3, 1, sx, sy, r + 1);
    g.addColorStop(0, '#f2f5f4');
    g.addColorStop(1, '#8fa3a0');
    ctx.beginPath();
    ctx.arc(sx, sy, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.fillStyle = colours[s.team].colour;
    ctx.beginPath();
    ctx.arc(sx, sy, r * 0.52, 0, Math.PI * 2);
    ctx.fill();
    if (countingIds.has(s.id)) {
      ctx.beginPath();
      ctx.arc(sx, sy, r + 3.5, 0, Math.PI * 2);
      ctx.strokeStyle = s.id === counting[0]?.id ? '#e09a1f' : 'rgba(255,255,255,0.9)';
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }
  }
  ctx.restore();
  const shot = counting[0];
  const caption = shot
    ? `Shot: ${shot.team === 'you' ? 'YOU' : 'RIVAL'} · ${(distToTee(shot) * 100).toFixed(0)} cm from tee`
    : 'House empty';
  text(ctx, caption, cx, y + size + 16, 12.5, COL.ink, 'center', 700);
}

export function starsText(n) {
  return '★'.repeat(n) + '☆'.repeat(5 - n);
}

export { clamp, frostAt };
