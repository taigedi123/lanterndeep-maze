// Lanterndeep — The Sunken Maze.
// Carry a lantern through five sunken mazes: the map fills in as you walk,
// a beacon marks the way out, brass keys open locked gates, star shards are
// worth the detour, and the shades tax you five seconds if they catch you.
// Every run is timed and counted. Keyboard and mouse both play.

import { LEVELS, N, E, S, W, buildLevel, pathBetween, hash2, formatTime } from './maze.js';
import { SoundBank } from './audio.js';

const VIEW_W = 1280, VIEW_H = 720, CELL = 64;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const sound = new SoundBank();
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');

function fitCanvas() {
  if (SHOT) { // screenshot renders fill the 1280x720 frame exactly
    canvas.style.width = VIEW_W + 'px';
    canvas.style.height = VIEW_H + 'px';
    canvas.style.position = 'fixed';
    canvas.style.left = '0';
    canvas.style.top = '0';
    canvas.style.borderRadius = '0';
    return;
  }
  const scale = Math.min(innerWidth / VIEW_W, innerHeight / VIEW_H);
  canvas.style.width = Math.floor(VIEW_W * scale) + 'px';
  canvas.style.height = Math.floor(VIEW_H * scale) + 'px';
}
addEventListener('resize', fitCanvas);
fitCanvas();

// ---------- persistent progress ----------
const store = {
  data: { unlocked: 1, best: {} },
  load() {
    try {
      const raw = localStorage.getItem('lanterndeep-v1');
      if (raw) this.data = Object.assign(this.data, JSON.parse(raw));
    } catch { /* private mode: play without saving */ }
  },
  save() {
    try { localStorage.setItem('lanterndeep-v1', JSON.stringify(this.data)); } catch { /* ignore */ }
  },
};
store.load();

// ---------- game state ----------
const G = {
  screen: 'title',          // title | howto | levels | play | pause | complete | finale
  levelIndex: 0,
  level: null,              // buildLevel() result
  seedSalt: 0,
  player: { x: 0.5, y: 0.5, vx: 0, vy: 0, face: 1, walk: 0, invuln: 0 },
  camera: { x: 0, y: 0 },
  explored: null,           // Uint8Array
  exploredCount: 0,
  time: 0, steps: 0, started: false,
  shardsTaken: 0, hasKey: false, penalties: 0,
  stamina: 1, dashing: 0,
  clickPath: [], clickTarget: null,
  markers: [],
  shades: [],
  particles: [],
  shake: 0, flash: 0, toast: null,
  lastCell: '',
  result: null,
  keys: new Set(),
  mouse: { x: 0, y: 0, down: false },
  buttons: [],
  t: 0,
  stepSoundAt: 0,
};

function theme() { return G.level.def.theme; }

function startLevel(index, salt = 0) {
  G.levelIndex = index;
  G.seedSalt = salt;
  const def = LEVELS[index];
  G.level = buildLevel(def, salt ? def.seed + salt * 104729 : undefined);
  G.player.x = G.level.start.x + 0.5;
  G.player.y = G.level.start.y + 0.5;
  G.player.vx = G.player.vy = 0;
  G.player.invuln = 0;
  G.explored = new Uint8Array(def.cols * def.rows);
  G.exploredCount = 0;
  G.time = 0; G.steps = 0; G.started = false;
  G.shardsTaken = 0; G.hasKey = false; G.penalties = 0;
  G.stamina = 1; G.dashing = 0;
  G.clickPath = []; G.clickTarget = null;
  G.markers = []; G.particles = [];
  G.shake = 0; G.flash = 0; G.toast = null;
  G.lastCell = G.level.start.x + ',' + G.level.start.y;
  G.shades = G.level.shades.map((s, i) => ({
    x: s.ax + 0.5, y: s.ay + 0.5,
    ax: s.ax, ay: s.ay, bx: s.bx, by: s.by,
    toB: true, path: [], speed: 1.55 + index * 0.14 + i * 0.07,
    wobble: s.phase * Math.PI * 2,
  }));
  for (const sh of G.shades) planShade(sh);
  revealAround(G.player.x, G.player.y, 2.7);
  snapCamera();
  G.screen = 'play';
}

function planShade(sh) {
  const tx = sh.toB ? sh.bx : sh.ax;
  const ty = sh.toB ? sh.by : sh.ay;
  const path = pathBetween(G.level.maze, Math.floor(sh.x), Math.floor(sh.y), tx, ty);
  sh.path = path ? path.slice(1) : [];
}

function revealAround(px, py, radius) {
  const { cols, rows } = G.level.maze;
  const r = Math.ceil(radius);
  for (let y = Math.max(0, Math.floor(py) - r); y <= Math.min(rows - 1, Math.floor(py) + r); y++) {
    for (let x = Math.max(0, Math.floor(px) - r); x <= Math.min(cols - 1, Math.floor(px) + r); x++) {
      const d = Math.hypot(x + 0.5 - px, y + 0.5 - py);
      if (d <= radius && !G.explored[y * cols + x]) {
        G.explored[y * cols + x] = 1;
        G.exploredCount++;
      }
    }
  }
}

function mapPercent() {
  return Math.round((G.exploredCount / G.explored.length) * 100);
}

function camAxis(playerPx, totalPx, viewPx, margin) {
  if (totalPx + margin * 2 <= viewPx) return (totalPx - viewPx) / 2; // centre small mazes
  return clamp(playerPx - viewPx / 2, -margin, totalPx - viewPx + margin);
}

function snapCamera() {
  const { cols, rows } = G.level.maze;
  G.camera.x = camAxis(G.player.x * CELL, cols * CELL, VIEW_W, 80);
  G.camera.y = camAxis(G.player.y * CELL, rows * CELL, VIEW_H, 60);
}

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function toast(text, sub = '') {
  G.toast = { text, sub, until: G.t + 2.6 };
}

// ---------- collision ----------
function wallRectsNear(px, py) {
  const { cols, rows, walls } = G.level.maze;
  const rects = [];
  const t = 0.16; // wall half-thickness in cells
  for (let y = Math.floor(py) - 1; y <= Math.floor(py) + 1; y++) {
    for (let x = Math.floor(px) - 1; x <= Math.floor(px) + 1; x++) {
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
      const w = walls[y * cols + x];
      if (w & N) rects.push([x - t, y - t, x + 1 + t, y + t]);
      if (w & S) rects.push([x - t, y + 1 - t, x + 1 + t, y + 1 + t]);
      if (w & W) rects.push([x - t, y - t, x + t, y + 1 + t]);
      if (w & E) rects.push([x + 1 - t, y - t, x + 1 + t, y + 1 + t]);
    }
  }
  const gate = G.level.gate;
  if (gate && !gate.open) rects.push([gate.x + 0.06, gate.y + 0.06, gate.x + 0.94, gate.y + 0.94]);
  return rects;
}

function circleHits(px, py, r) {
  for (const [x0, y0, x1, y1] of wallRectsNear(px, py)) {
    const cx = clamp(px, x0, x1), cy = clamp(py, y0, y1);
    if ((px - cx) ** 2 + (py - cy) ** 2 < r * r) return true;
  }
  return false;
}

function tryMove(dx, dy) {
  const p = G.player, r = 0.30;
  const { cols, rows } = G.level.maze;
  let bumped = false;
  if (dx !== 0) {
    const nx = clamp(p.x + dx, r, cols - r);
    if (!circleHits(nx, p.y, r)) p.x = nx; else bumped = true;
  }
  if (dy !== 0) {
    const ny = clamp(p.y + dy, r, rows - r);
    if (!circleHits(p.x, ny, r)) p.y = ny; else bumped = true;
  }
  return bumped;
}

// ---------- update ----------
function update(dt) {
  G.t += dt;
  if (G.screen !== 'play') { updateParticles(dt); return; }
  const p = G.player;

  // --- movement input: keys beat click-path ---
  let mx = 0, my = 0;
  if (G.keys.has('arrowleft') || G.keys.has('a')) mx -= 1;
  if (G.keys.has('arrowright') || G.keys.has('d')) mx += 1;
  if (G.keys.has('arrowup') || G.keys.has('w')) my -= 1;
  if (G.keys.has('arrowdown') || G.keys.has('s')) my += 1;
  if (mx || my) { G.clickPath = []; G.clickTarget = null; }

  const wantDash = (G.keys.has('shift') || G.keys.has(' ')) && (mx || my || G.clickPath.length);
  if (wantDash && G.stamina > 0.25 && G.dashing <= 0) {
    G.dashing = 0.30;
    sound.dash();
  }
  if (G.dashing > 0) {
    G.dashing -= dt;
    G.stamina = Math.max(0, G.stamina - dt * 2.4);
    spawnParticle(p.x, p.y + 0.25, 0, 0.4, 0.4, theme().accent, 3);
  } else {
    G.stamina = Math.min(1, G.stamina + dt * 0.45);
  }
  const speed = G.dashing > 0 ? 6.4 : 3.7;

  if (!mx && !my && G.clickPath.length) {
    const next = G.clickPath[0];
    const tx = next.x + 0.5, ty = next.y + 0.5;
    const dx = tx - p.x, dy = ty - p.y;
    const d = Math.hypot(dx, dy);
    if (d < 0.08) G.clickPath.shift();
    else { mx = dx / d; my = dy / d; }
    if (!G.clickPath.length) G.clickTarget = null;
  }

  if (mx || my) {
    const len = Math.hypot(mx, my) || 1;
    const bumped = tryMove((mx / len) * speed * dt, (my / len) * speed * dt);
    if (bumped && G.t - (G.lastBump || 0) > 0.35) { sound.bump(); G.lastBump = G.t; }
    if (mx) p.face = Math.sign(mx);
    p.walk += dt * (G.dashing > 0 ? 15 : 10);
    if (!G.started) { G.started = true; }
    if (G.t > G.stepSoundAt) { sound.step(); G.stepSoundAt = G.t + (G.dashing > 0 ? 0.16 : 0.27); }
  }

  if (G.started) G.time += dt;
  p.invuln = Math.max(0, p.invuln - dt);
  G.shake = Math.max(0, G.shake - dt * 2.2);
  G.flash = Math.max(0, G.flash - dt * 2.6);

  // --- steps counted per new cell entered ---
  const cellKey = Math.floor(p.x) + ',' + Math.floor(p.y);
  if (cellKey !== G.lastCell) { G.lastCell = cellKey; G.steps++; }
  revealAround(p.x, p.y, 2.7);

  // --- gate ---
  const gate = G.level.gate;
  if (gate && !gate.open) {
    const d = Math.hypot(gate.x + 0.5 - p.x, gate.y + 0.5 - p.y);
    if (d < 1.05 && G.hasKey) {
      gate.open = true;
      sound.gate();
      toast('The brass gate swings open', 'The way out lies beyond');
      burst(gate.x + 0.5, gate.y + 0.5, '#ffd97a', 26);
      if (G.clickTarget) setClickTarget(G.clickTarget.x, G.clickTarget.y);
    } else if (d < 1.05 && !G.gateHinted) {
      G.gateHinted = true;
      toast('Locked. A brass key is hidden in this maze', 'Dead ends are worth checking');
      sound.bump();
    }
  }

  // --- pickups ---
  const key = G.level.key;
  if (key && !key.taken && Math.hypot(key.x + 0.5 - p.x, key.y + 0.5 - p.y) < 0.55) {
    key.taken = true;
    G.hasKey = true;
    sound.key();
    toast('Brass key found', 'It will open the locked gate');
    burst(p.x, p.y, '#ffd97a', 18);
  }
  for (const shard of G.level.shards) {
    if (!shard.taken && Math.hypot(shard.x + 0.5 - p.x, shard.y + 0.5 - p.y) < 0.55) {
      shard.taken = true;
      G.shardsTaken++;
      G.time = Math.max(0, G.time - 2);
      sound.shard();
      toast('Star shard  ' + G.shardsTaken + ' / ' + G.level.shards.length, '−2 seconds');
      burst(shard.x + 0.5, shard.y + 0.5, theme().accent, 22);
    }
  }

  // --- shades patrol; a touch costs five seconds ---
  for (const sh of G.shades) {
    sh.wobble += dt * 3;
    if (!sh.path.length) { sh.toB = !sh.toB; planShade(sh); }
    const next = sh.path[0];
    if (next) {
      const tx = next.x + 0.5, ty = next.y + 0.5;
      const dx = tx - sh.x, dy = ty - sh.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.06) sh.path.shift();
      else { sh.x += (dx / d) * sh.speed * dt; sh.y += (dy / d) * sh.speed * dt; }
    }
    if (p.invuln <= 0 && Math.hypot(sh.x - p.x, sh.y - p.y) < 0.48) {
      p.invuln = 1.7;
      G.time += 5;
      G.penalties++;
      G.shake = 1;
      G.flash = 1;
      sound.hurt();
      toast('A shade brushes past!', '+5 seconds');
      const away = Math.atan2(p.y - sh.y, p.x - sh.x);
      tryMove(Math.cos(away) * 0.7, Math.sin(away) * 0.7);
      burst(p.x, p.y, '#c9a8ff', 16);
    }
  }

  // --- exit ---
  const exit = G.level.exit;
  if (Math.hypot(exit.x + 0.5 - p.x, exit.y + 0.5 - p.y) < 0.55) {
    finishLevel();
  }

  // --- camera eases after the player ---
  const { cols, rows } = G.level.maze;
  const tx = camAxis(p.x * CELL, cols * CELL, VIEW_W, 80);
  const ty = camAxis(p.y * CELL, rows * CELL, VIEW_H, 60);
  G.camera.x += (tx - G.camera.x) * Math.min(1, dt * 6);
  G.camera.y += (ty - G.camera.y) * Math.min(1, dt * 6);

  updateParticles(dt);
}

function finishLevel() {
  const def = G.level.def;
  const allShards = G.shardsTaken === G.level.shards.length;
  const underPar = G.time <= def.par;
  const stars = 1 + (allShards ? 1 : 0) + (underPar ? 1 : 0);
  const score = Math.max(50, Math.round(
    1200 + def.par * 8 - G.time * 9 - G.steps * 2 +
    G.shardsTaken * 300 + mapPercent() * 4 - G.penalties * 120));
  G.result = {
    time: G.time, steps: G.steps, shards: G.shardsTaken,
    totalShards: G.level.shards.length, map: mapPercent(),
    stars, score, par: def.par, underPar, allShards,
    penalties: G.penalties,
  };
  const prev = store.data.best[G.levelIndex];
  if (!prev || score > prev.score) {
    store.data.best[G.levelIndex] = { score, time: G.time, stars };
  }
  store.data.unlocked = Math.max(store.data.unlocked, Math.min(LEVELS.length, G.levelIndex + 2));
  store.save();
  sound.win();
  burst(G.level.exit.x + 0.5, G.level.exit.y + 0.5, theme().glow, 60);
  G.screen = G.levelIndex === LEVELS.length - 1 ? 'finale' : 'complete';
}

function setClickTarget(cx, cy) {
  const { cols, rows } = G.level.maze;
  cx = clamp(cx, 0, cols - 1); cy = clamp(cy, 0, rows - 1);
  const blocked = new Set();
  const gate = G.level.gate;
  if (gate && !gate.open && !G.hasKey) blocked.add(gate.x + ',' + gate.y);
  const path = pathBetween(G.level.maze, Math.floor(G.player.x), Math.floor(G.player.y), cx, cy, blocked);
  if (path && path.length > 1) {
    G.clickPath = path.slice(1);
    G.clickTarget = { x: cx, y: cy };
    G.started = true;
    sound.click();
  } else if (gate && !gate.open && !G.hasKey && cx === gate.x && cy === gate.y) {
    toast('Locked. Find the brass key first');
  }
}

// ---------- particles ----------
function spawnParticle(x, y, vx, vy, life, color, size) {
  G.particles.push({ x, y, vx, vy, life, maxLife: life, color, size });
}
function burst(x, y, color, count) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2;
    const v = 0.6 + Math.random() * 2.2;
    spawnParticle(x, y, Math.cos(a) * v, Math.sin(a) * v - 0.6,
      0.5 + Math.random() * 0.7, color, 2 + Math.random() * 3.5);
  }
}
function updateParticles(dt) {
  for (const pt of G.particles) {
    pt.life -= dt;
    pt.x += pt.vx * dt;
    pt.y += pt.vy * dt;
    pt.vy += 1.4 * dt;
  }
  G.particles = G.particles.filter((pt) => pt.life > 0);
}

// ---------- drawing helpers ----------
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function text(str, x, y, { size = 18, color = '#fff', align = 'left', font = 'Georgia, serif', weight = '', spacing = 0 } = {}) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${font}`.trim();
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  if (spacing && 'letterSpacing' in ctx) ctx.letterSpacing = spacing + 'px';
  ctx.fillText(str, x, y);
  if (spacing && 'letterSpacing' in ctx) ctx.letterSpacing = '0px';
}
function starPath(cx, cy, r, rot = -Math.PI / 2) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const a = rot + (i * Math.PI) / 5;
    const x = cx + Math.cos(a) * rad, y = cy + Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.closePath();
}
function drawButton(id, x, y, w, h, label, sub = '', size = 22) {
  const hover = G.mouse.x >= x && G.mouse.x <= x + w && G.mouse.y >= y && G.mouse.y <= y + h;
  const th = theme();
  ctx.save();
  rr(x, y, w, h, 12);
  ctx.fillStyle = hover ? 'rgba(255,233,163,0.92)' : th.panel;
  ctx.fill();
  ctx.strokeStyle = hover ? '#fff3c4' : th.accent;
  ctx.lineWidth = hover ? 2.5 : 1.5;
  ctx.stroke();
  text(label, x + w / 2, y + h / 2 - (sub ? 11 : 0),
    { size, color: hover ? '#243014' : th.text, align: 'center', weight: 'bold', spacing: 1 });
  if (sub) text(sub, x + w / 2, y + h / 2 + 17,
    { size: 14, color: hover ? '#4a5a2a' : th.dim, align: 'center', font: 'Verdana, sans-serif' });
  ctx.restore();
  G.buttons.push({ id, x, y, w, h });
}

// ---------- world rendering ----------
function worldToScreen(wx, wy) {
  const shakeX = G.shake ? (Math.random() - 0.5) * 14 * G.shake : 0;
  const shakeY = G.shake ? (Math.random() - 0.5) * 14 * G.shake : 0;
  return [wx * CELL - G.camera.x + shakeX, wy * CELL - G.camera.y + shakeY];
}

function drawWorld({ revealAll = false } = {}) {
  const th = theme();
  const { cols, rows, walls, seed } = G.level.maze;
  ctx.fillStyle = th.fog;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const x0 = Math.max(0, Math.floor(G.camera.x / CELL) - 1);
  const y0 = Math.max(0, Math.floor(G.camera.y / CELL) - 1);
  const x1 = Math.min(cols - 1, Math.floor((G.camera.x + VIEW_W) / CELL) + 1);
  const y1 = Math.min(rows - 1, Math.floor((G.camera.y + VIEW_H) / CELL) + 1);
  const p = G.player;

  // floors with stone speckle and the odd crack / rune
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const [sx, sy] = worldToScreen(x, y);
      ctx.fillStyle = (x + y) % 2 === 0 ? th.floorA : th.floorB;
      ctx.fillRect(sx, sy, CELL + 1, CELL + 1);
      const h = hash2(x, y, seed);
      ctx.fillStyle = 'rgba(255,255,255,0.05)';
      for (let i = 0; i < 3; i++) {
        const hx = hash2(x * 3 + i, y, seed ^ 0x51), hy = hash2(x, y * 3 + i, seed ^ 0x9e);
        ctx.fillRect(sx + 6 + hx * (CELL - 14), sy + 6 + hy * (CELL - 14), 3, 3);
      }
      if (h < 0.10) {
        ctx.strokeStyle = 'rgba(0,0,0,0.28)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(sx + 10 + h * 200, sy + 12);
        ctx.lineTo(sx + CELL / 2, sy + CELL / 2);
        ctx.lineTo(sx + CELL - 14, sy + CELL - 10 - h * 120);
        ctx.stroke();
      } else if (h > 0.93) {
        ctx.strokeStyle = th.accent + '55';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(sx + CELL / 2, sy + CELL / 2, 11, 0, Math.PI * 2);
        ctx.stroke();
        starPath(sx + CELL / 2, sy + CELL / 2, 7, h * 6);
        ctx.stroke();
      }
    }
  }

  drawPortal(th);
  drawPickups(th);
  drawMarkersAndPath(th);
  drawWalls(th, x0, y0, x1, y1);
  drawTorches(th);
  drawShades(th);
  drawPlayer(th);
  drawParticles();

  // fog: unexplored is near-black, explored-but-far is dimmed
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (revealAll) break;
      const explored = G.explored[y * cols + x];
      const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
      let alpha = 0;
      if (!explored) alpha = 0.76;
      else if (d > 3.4) alpha = Math.min(0.34, (d - 3.4) * 0.11);
      if (alpha > 0.01) {
        const [sx, sy] = worldToScreen(x, y);
        ctx.fillStyle = hexA(th.fog, alpha);
        ctx.fillRect(sx - 1, sy - 1, CELL + 2, CELL + 2);
      }
    }
  }
  // the exit beacon shines through the fog: the way out is always marked
  drawBeacon(th);
  // lantern light
  const [px, py] = worldToScreen(p.x, p.y);
  const flicker = 1 + Math.sin(G.t * 9) * 0.02 + Math.sin(G.t * 23) * 0.015;
  const grad = ctx.createRadialGradient(px, py, 40, px, py, 330 * flicker);
  grad.addColorStop(0, 'rgba(255,226,150,0.20)');
  grad.addColorStop(0.55, 'rgba(255,210,120,0.07)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const vig = ctx.createRadialGradient(VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.42, VIEW_W / 2, VIEW_H / 2, VIEW_H * 0.95);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(0,0,0,0.42)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  if (G.flash > 0) {
    ctx.fillStyle = `rgba(150,90,255,${G.flash * 0.22})`;
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  }
}

function hexA(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function drawWalls(th, x0, y0, x1, y1) {
  const { cols, walls } = G.level.maze;
  const t = 11; // half-thickness in px
  const segments = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const w = walls[y * cols + x];
      if (w & N) segments.push([x, y, x + 1, y]);
      if (w & W) segments.push([x, y, x, y + 1]);
      if (y === G.level.maze.rows - 1 && (w & S)) segments.push([x, y + 1, x + 1, y + 1]);
      if (x === G.level.maze.cols - 1 && (w & E)) segments.push([x + 1, y, x + 1, y + 1]);
    }
  }
  ctx.lineCap = 'round';
  // drop shadow, then face, then lit top edge
  for (const [pass, color, width, dy] of [
    [0, 'rgba(0,0,0,0.45)', t * 2 + 5, 7],
    [1, th.wallFace, t * 2 + 2, 3],
    [2, th.wallTop, t * 2 - 3, -2],
  ]) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    for (const [ax, ay, bx, by] of segments) {
      const [sx, sy] = worldToScreen(ax, ay);
      const [ex, ey] = worldToScreen(bx, by);
      ctx.moveTo(sx, sy + dy);
      ctx.lineTo(ex, ey + dy);
    }
    ctx.stroke();
    void pass;
  }
  ctx.strokeStyle = th.wallEdge;
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  for (const [ax, ay, bx, by] of segments) {
    const [sx, sy] = worldToScreen(ax, ay);
    const [ex, ey] = worldToScreen(bx, by);
    ctx.moveTo(sx, sy - t + 1);
    ctx.lineTo(ex, ey - t + 1);
  }
  ctx.stroke();
  // corner studs where walls meet
  ctx.fillStyle = th.wallEdge;
  for (let y = y0; y <= y1 + 1; y++) {
    for (let x = x0; x <= x1 + 1; x++) {
      if (hash2(x, y, G.level.maze.seed ^ 0x33) < 0.5) continue;
      const [sx, sy] = worldToScreen(x, y);
      ctx.beginPath();
      ctx.arc(sx, sy - 2, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  drawGate(th);
}

function drawGate(th) {
  const gate = G.level.gate;
  if (!gate) return;
  const [sx, sy] = worldToScreen(gate.x, gate.y);
  ctx.save();
  if (gate.open) {
    ctx.fillStyle = 'rgba(255,217,122,0.10)';
    ctx.fillRect(sx + 4, sy + 4, CELL - 8, CELL - 8);
    ctx.strokeStyle = 'rgba(255,217,122,0.5)';
    ctx.lineWidth = 3;
    ctx.strokeRect(sx + 6, sy + 6, CELL - 12, CELL - 12);
  } else {
    const grad = ctx.createLinearGradient(sx, sy, sx, sy + CELL);
    grad.addColorStop(0, '#8a6a2a');
    grad.addColorStop(1, '#54400f');
    ctx.fillStyle = grad;
    rr(sx + 5, sy + 3, CELL - 10, CELL - 6, 8);
    ctx.fill();
    ctx.strokeStyle = '#ffd97a';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(40,26,4,0.85)';
    ctx.lineWidth = 5;
    for (let i = 1; i <= 3; i++) {
      ctx.beginPath();
      ctx.moveTo(sx + 5 + (i * (CELL - 10)) / 4, sy + 8);
      ctx.lineTo(sx + 5 + (i * (CELL - 10)) / 4, sy + CELL - 8);
      ctx.stroke();
    }
    // padlock
    ctx.fillStyle = '#ffe9a3';
    rr(sx + CELL / 2 - 11, sy + CELL / 2 - 4, 22, 18, 4);
    ctx.fill();
    ctx.strokeStyle = '#ffe9a3';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(sx + CELL / 2, sy + CELL / 2 - 4, 8, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = '#54400f';
    ctx.beginPath();
    ctx.arc(sx + CELL / 2, sy + CELL / 2 + 4, 3.4, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  void th;
}

function drawPortal(th) {
  const exit = G.level.exit;
  const [sx, sy] = worldToScreen(exit.x + 0.5, exit.y + 0.5);
  const pulse = 1 + Math.sin(G.t * 2.6) * 0.06;
  ctx.save();
  const glow = ctx.createRadialGradient(sx, sy, 4, sx, sy, 74 * pulse);
  glow.addColorStop(0, 'rgba(255,240,190,0.85)');
  glow.addColorStop(0.45, hexA(th.accent, 0.35));
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(sx, sy, 74 * pulse, 0, Math.PI * 2);
  ctx.fill();
  // swirling ring
  for (let i = 0; i < 3; i++) {
    ctx.strokeStyle = i === 0 ? '#fff6d8' : hexA(th.accent, 0.75 - i * 0.2);
    ctx.lineWidth = 5 - i;
    ctx.beginPath();
    ctx.ellipse(sx, sy, (24 - i * 5) * pulse, (30 - i * 6) * pulse,
      0, G.t * (1.4 + i * 0.5), G.t * (1.4 + i * 0.5) + Math.PI * 1.55);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(255,250,225,0.95)';
  ctx.beginPath();
  ctx.ellipse(sx, sy, 9 * pulse, 15 * pulse, 0, 0, Math.PI * 2);
  ctx.fill();
  // orbiting motes
  ctx.fillStyle = th.glow;
  for (let i = 0; i < 8; i++) {
    const a = G.t * 1.8 + (i * Math.PI) / 4;
    ctx.beginPath();
    ctx.arc(sx + Math.cos(a) * 34, sy + Math.sin(a) * 40, 2.4, 0, Math.PI * 2);
    ctx.fill();
  }
  text('WAY OUT', sx, sy - 52, { size: 15, color: '#fff3c4', align: 'center', weight: 'bold', spacing: 3, font: 'Verdana, sans-serif' });
  ctx.restore();
}

function drawBeacon(th) {
  const exit = G.level.exit;
  const [sx, sy] = worldToScreen(exit.x + 0.5, exit.y + 0.5);
  if (sx < -60 || sx > VIEW_W + 60 || sy < -60 || sy > VIEW_H + 60) {
    // edge arrow toward the exit when it is off-screen
    const cx = clamp(sx, 46, VIEW_W - 46), cy = clamp(sy, 96, VIEW_H - 70);
    const ang = Math.atan2(sy - cy, sx - cx);
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(ang);
    ctx.fillStyle = 'rgba(255,233,163,0.92)';
    ctx.beginPath();
    ctx.moveTo(18, 0); ctx.lineTo(-10, -11); ctx.lineTo(-4, 0); ctx.lineTo(-10, 11);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    text('EXIT', cx, cy - 26, { size: 13, color: '#ffe9a3', align: 'center', weight: 'bold', font: 'Verdana, sans-serif', spacing: 2 });
    return;
  }
  ctx.save();
  const grad = ctx.createLinearGradient(sx, sy - 190, sx, sy);
  grad.addColorStop(0, 'rgba(255,240,190,0)');
  grad.addColorStop(1, 'rgba(255,240,190,0.34)');
  ctx.fillStyle = grad;
  const wob = Math.sin(G.t * 2.2) * 4;
  ctx.beginPath();
  ctx.moveTo(sx - 13 + wob, sy);
  ctx.lineTo(sx - 4, sy - 190);
  ctx.lineTo(sx + 4, sy - 190);
  ctx.lineTo(sx + 13 + wob, sy);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  void th;
}

function drawPickups(th) {
  for (const shard of G.level.shards) {
    if (shard.taken) continue;
    const bob = Math.sin(G.t * 2.4 + shard.x * 1.7 + shard.y) * 4;
    const [sx, sy] = worldToScreen(shard.x + 0.5, shard.y + 0.5);
    ctx.save();
    const glow = ctx.createRadialGradient(sx, sy + bob, 2, sx, sy + bob, 34);
    glow.addColorStop(0, hexA(th.accent, 0.55));
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(sx, sy + bob, 34, 0, Math.PI * 2); ctx.fill();
    starPath(sx, sy + bob, 15, G.t * 1.6);
    ctx.fillStyle = th.accent;
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    starPath(sx, sy + bob, 7, G.t * 1.6);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();
  }
  const key = G.level.key;
  if (key && !key.taken) {
    const bob = Math.sin(G.t * 2.8) * 3.5;
    const [sx, sy] = worldToScreen(key.x + 0.5, key.y + 0.5);
    ctx.save();
    ctx.translate(sx, sy + bob);
    ctx.rotate(Math.sin(G.t * 1.8) * 0.22);
    const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 36);
    glow.addColorStop(0, 'rgba(255,217,122,0.6)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 0, 36, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#ffd97a';
    ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(-11, 0, 9, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-2, 0); ctx.lineTo(20, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(13, 0); ctx.lineTo(13, 9); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(20, 11); ctx.stroke();
    ctx.restore();
  }
}

function drawMarkersAndPath(th) {
  if (G.clickPath.length) {
    ctx.save();
    ctx.fillStyle = 'rgba(255,233,163,0.85)';
    const pts = [{ x: G.player.x, y: G.player.y },
      ...G.clickPath.map((c) => ({ x: c.x + 0.5, y: c.y + 0.5 }))];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1];
      const steps = 4;
      for (let s = 1; s <= steps; s++) {
        const wx = a.x + ((b.x - a.x) * s) / (steps + 1);
        const wy = a.y + ((b.y - a.y) * s) / (steps + 1);
        const [sx, sy] = worldToScreen(wx, wy);
        ctx.beginPath();
        ctx.arc(sx, sy, 3.4, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (G.clickTarget) {
      const [sx, sy] = worldToScreen(G.clickTarget.x + 0.5, G.clickTarget.y + 0.5);
      ctx.strokeStyle = '#ffe9a3';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(sx, sy, 13 + Math.sin(G.t * 5) * 2.5, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.save();
  ctx.strokeStyle = '#ffb37a';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  for (const m of G.markers) {
    const [sx, sy] = worldToScreen(m.x + 0.5, m.y + 0.5);
    ctx.beginPath();
    ctx.moveTo(sx - 9, sy - 9); ctx.lineTo(sx + 9, sy + 9);
    ctx.moveTo(sx + 9, sy - 9); ctx.lineTo(sx - 9, sy + 9);
    ctx.stroke();
  }
  ctx.restore();
  void th;
}

function drawTorches(th) {
  for (const torch of G.level.torches) {
    const explored = G.explored[torch.y * G.level.maze.cols + torch.x];
    if (!explored && G.screen === 'play') continue;
    const [sx, sy] = worldToScreen(torch.x + 0.5, torch.y + 0.16);
    const flick = Math.sin(G.t * 11 + torch.phase) * 2 + Math.sin(G.t * 23 + torch.phase) * 1.2;
    ctx.save();
    const glow = ctx.createRadialGradient(sx, sy, 2, sx, sy, 52);
    glow.addColorStop(0, 'rgba(255,180,90,0.34)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(sx, sy, 52, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#5a3d1c';
    ctx.fillRect(sx - 2.5, sy + 2, 5, 13);
    ctx.fillStyle = '#ff9a3c';
    ctx.beginPath();
    ctx.ellipse(sx + flick * 0.4, sy - 4, 6, 10 + flick, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe9a3';
    ctx.beginPath();
    ctx.ellipse(sx + flick * 0.4, sy - 1, 3, 5.5 + flick * 0.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  void th;
}

function drawShades(th) {
  for (const sh of G.shades) {
    const d = Math.hypot(sh.x - G.player.x, sh.y - G.player.y);
    const explored = G.explored[Math.floor(sh.y) * G.level.maze.cols + Math.floor(sh.x)];
    if (!explored && d > 4.2 && G.screen === 'play') continue;
    const [sx, sy] = worldToScreen(sh.x, sh.y);
    const bob = Math.sin(sh.wobble) * 4;
    ctx.save();
    ctx.translate(sx, sy + bob);
    const glow = ctx.createRadialGradient(0, 0, 4, 0, 0, 46);
    glow.addColorStop(0, 'rgba(120,70,220,0.42)');
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(0, 0, 46, 0, Math.PI * 2); ctx.fill();
    // tattered cloak body
    ctx.fillStyle = 'rgba(24,14,44,0.94)';
    ctx.beginPath();
    ctx.moveTo(-17, 20);
    ctx.quadraticCurveTo(-20, -16, 0, -24);
    ctx.quadraticCurveTo(20, -16, 17, 20);
    for (let i = 0; i < 4; i++) {
      ctx.lineTo(12 - i * 8, 12 + Math.sin(sh.wobble * 2 + i * 1.9) * 5);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(170,130,255,0.65)';
    ctx.lineWidth = 2;
    ctx.stroke();
    // burning eyes
    const look = clamp((G.player.x - sh.x) * 2.2, -4, 4);
    ctx.fillStyle = '#ff5a4e';
    ctx.shadowColor = '#ff5a4e';
    ctx.shadowBlur = 9;
    ctx.beginPath(); ctx.arc(-6.5 + look, -8, 3, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(6.5 + look, -8, 3, 0, Math.PI * 2); ctx.fill();
    ctx.shadowBlur = 0;
    ctx.restore();
  }
  void th;
}

function drawPlayer(th) {
  const p = G.player;
  if (p.invuln > 0 && Math.floor(G.t * 12) % 2 === 0 && G.screen === 'play') return;
  const [sx, sy] = worldToScreen(p.x, p.y);
  const bob = Math.abs(Math.sin(p.walk)) * 3.5;
  ctx.save();
  ctx.translate(sx, sy);
  // shadow
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath();
  ctx.ellipse(0, 21, 16, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.translate(0, -bob);
  // cloak
  const grad = ctx.createLinearGradient(0, -26, 0, 24);
  grad.addColorStop(0, '#2e7d6b');
  grad.addColorStop(1, '#17453c');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-15, 22);
  ctx.quadraticCurveTo(-17, -8, -9, -19);
  ctx.quadraticCurveTo(0, -27, 9, -19);
  ctx.quadraticCurveTo(17, -8, 15, 22);
  ctx.quadraticCurveTo(7, 17, 0, 22);
  ctx.quadraticCurveTo(-7, 17, -15, 22);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(143,227,168,0.75)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // scarf
  ctx.strokeStyle = '#ffb37a';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-p.face * 4, -12);
  ctx.quadraticCurveTo(-p.face * (16 + Math.sin(p.walk * 1.4) * 3), -6, -p.face * 20, 3 + Math.sin(p.walk) * 3);
  ctx.stroke();
  // hood + face
  ctx.fillStyle = '#1d5a4c';
  ctx.beginPath(); ctx.arc(0, -17, 12.5, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffd9b0';
  ctx.beginPath(); ctx.arc(p.face * 2, -15, 8.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#26303a';
  ctx.beginPath(); ctx.arc(p.face * 5 - 3.4, -16, 1.7, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(p.face * 5 + 3.4, -16, 1.7, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#a86a4a';
  ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(p.face * 5, -11.5, 3, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  // lantern arm, swinging
  const swing = Math.sin(p.walk * 0.9) * 0.35;
  const lx = p.face * 19, ly = 6 + Math.sin(p.walk * 1.8) * 2.5;
  ctx.strokeStyle = '#17453c';
  ctx.lineWidth = 6;
  ctx.beginPath(); ctx.moveTo(p.face * 9, -2); ctx.lineTo(lx, ly - 8); ctx.stroke();
  ctx.save();
  ctx.translate(lx, ly);
  ctx.rotate(swing * p.face);
  const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 40);
  glow.addColorStop(0, 'rgba(255,233,163,0.85)');
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.beginPath(); ctx.arc(0, 0, 40, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#8a6a2a';
  ctx.lineWidth = 2.6;
  rr(-7, -9, 14, 18, 4);
  ctx.stroke();
  ctx.fillStyle = '#ffe9a3';
  rr(-4.5, -6, 9, 12, 3);
  ctx.fill();
  ctx.fillStyle = '#ff9a3c';
  ctx.beginPath(); ctx.ellipse(0, 1, 2.6, 4.4, 0, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.restore();
  void th;
}

function drawParticles() {
  ctx.save();
  for (const pt of G.particles) {
    const [sx, sy] = worldToScreen(pt.x, pt.y);
    ctx.globalAlpha = clamp(pt.life / pt.maxLife, 0, 1);
    ctx.fillStyle = pt.color;
    ctx.beginPath();
    ctx.arc(sx, sy, pt.size, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

// ---------- HUD & minimap ----------
function drawHud() {
  const th = theme();
  const def = G.level.def;
  ctx.save();
  // left panel: level, timer, steps
  rr(18, 16, 342, 118, 14);
  ctx.fillStyle = th.panel;
  ctx.fill();
  ctx.strokeStyle = hexA(th.accent, 0.55);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  text('LEVEL ' + (G.levelIndex + 1) + ' · ' + def.name.toUpperCase(), 38, 40,
    { size: 16, color: th.dim, weight: 'bold', font: 'Verdana, sans-serif', spacing: 1.5 });
  text('TIME · PAR ' + formatTime(def.par), 38, 74, { size: 14, color: th.dim, font: 'Verdana, sans-serif', spacing: 1 });
  text(formatTime(G.time), 38, 104,
    { size: 36, color: G.time > def.par ? '#ffb37a' : th.text, weight: 'bold', font: 'Verdana, sans-serif' });
  text('STEPS', 252, 74, { size: 14, color: th.dim, font: 'Verdana, sans-serif', spacing: 2 });
  text(String(G.steps), 252, 104,
    { size: 36, color: th.text, weight: 'bold', font: 'Verdana, sans-serif' });

  // shards + key + dash, under the panel
  rr(18, 146, 342, 52, 12);
  ctx.fillStyle = th.panel;
  ctx.fill();
  ctx.strokeStyle = hexA(th.accent, 0.4);
  ctx.stroke();
  for (let i = 0; i < G.level.shards.length; i++) {
    const got = i < G.shardsTaken;
    starPath(48 + i * 34, 172, 13, G.t * (got ? 1.2 : 0.3));
    ctx.fillStyle = got ? th.accent : 'rgba(255,255,255,0.16)';
    ctx.fill();
    ctx.strokeStyle = got ? '#fff' : 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }
  if (G.level.key) {
    const kx = 48 + G.level.shards.length * 34 + 16;
    ctx.save();
    ctx.translate(kx, 172);
    ctx.strokeStyle = G.hasKey ? '#ffd97a' : 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 3.6;
    ctx.beginPath(); ctx.arc(-8, 0, 6.5, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-1, 0); ctx.lineTo(15, 0); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(9, 0); ctx.lineTo(9, 7); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(15, 0); ctx.lineTo(15, 8); ctx.stroke();
    ctx.restore();
    text(G.level.gate && G.level.gate.open ? 'OPEN' : G.hasKey ? 'KEY ✓' : 'NO KEY',
      kx + 24, 172, { size: 13, color: G.hasKey ? '#ffd97a' : th.dim, font: 'Verdana, sans-serif', spacing: 1 });
  }
  // dash stamina
  const dashX = 272;
  text('DASH', dashX, 160, { size: 11, color: th.dim, font: 'Verdana, sans-serif', spacing: 2 });
  rr(dashX, 170, 68, 9, 4);
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fill();
  rr(dashX, 170, 68 * G.stamina, 9, 4);
  ctx.fillStyle = G.stamina > 0.25 ? th.accent : '#ffb37a';
  ctx.fill();

  drawMinimap(th);

  // bottom hint bar
  rr(VIEW_W / 2 - 430, VIEW_H - 44, 860, 32, 10);
  ctx.fillStyle = 'rgba(4,10,8,0.66)';
  ctx.fill();
  text('WASD / arrows move   ·   click a corridor to walk there   ·   SHIFT dash   ·   right-click mark   ·   R restart   ·   P pause   ·   M mute',
    VIEW_W / 2, VIEW_H - 28,
    { size: 14.5, color: 'rgba(234,255,239,0.88)', align: 'center', font: 'Verdana, sans-serif' });

  if (G.toast && G.t < G.toast.until) {
    const fade = clamp((G.toast.until - G.t) / 0.5, 0, 1);
    ctx.globalAlpha = fade;
    const w = Math.max(340, G.toast.text.length * 13.5);
    rr(VIEW_W / 2 - w / 2, 92, w, G.toast.sub ? 66 : 48, 14);
    ctx.fillStyle = th.panel;
    ctx.fill();
    ctx.strokeStyle = th.accent;
    ctx.lineWidth = 1.8;
    ctx.stroke();
    text(G.toast.text, VIEW_W / 2, 92 + (G.toast.sub ? 24 : 24),
      { size: 22, color: th.text, align: 'center', weight: 'bold' });
    if (G.toast.sub) text(G.toast.sub, VIEW_W / 2, 92 + 48,
      { size: 15, color: th.dim, align: 'center', font: 'Verdana, sans-serif' });
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}

function drawMinimap(th) {
  const { cols, rows, walls } = G.level.maze;
  const panelW = 268, panelH = 212;
  const px = VIEW_W - panelW - 18, py = 16;
  ctx.save();
  rr(px, py, panelW, panelH, 14);
  ctx.fillStyle = th.panel;
  ctx.fill();
  ctx.strokeStyle = hexA(th.accent, 0.55);
  ctx.lineWidth = 1.6;
  ctx.stroke();
  text('MAP', px + 18, py + 24, { size: 15, color: th.dim, weight: 'bold', font: 'Verdana, sans-serif', spacing: 3 });
  text(mapPercent() + '% explored', px + panelW - 18, py + 24,
    { size: 15, color: th.text, align: 'right', font: 'Verdana, sans-serif' });
  const mapX = px + 16, mapY = py + 42;
  const mapW = panelW - 32, mapH = panelH - 58;
  const cw = mapW / cols, ch = mapH / rows;
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  rr(mapX - 4, mapY - 4, mapW + 8, mapH + 8, 8);
  ctx.fill();
  // explored floor fills in as you walk
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (!G.explored[y * cols + x]) continue;
      ctx.fillStyle = hexA(th.accent, 0.30);
      ctx.fillRect(mapX + x * cw, mapY + y * ch, cw + 0.5, ch + 0.5);
    }
  }
  // walls of explored cells
  ctx.strokeStyle = hexA(th.accent, 0.95);
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (!G.explored[y * cols + x]) continue;
      const w = walls[y * cols + x];
      const sx = mapX + x * cw, sy = mapY + y * ch;
      if (w & N) { ctx.moveTo(sx, sy); ctx.lineTo(sx + cw, sy); }
      if (w & W) { ctx.moveTo(sx, sy); ctx.lineTo(sx, sy + ch); }
      if (w & S) { ctx.moveTo(sx, sy + ch); ctx.lineTo(sx + cw, sy + ch); }
      if (w & E) { ctx.moveTo(sx + cw, sy); ctx.lineTo(sx + cw, sy + ch); }
    }
  }
  ctx.stroke();
  const dot = (cx, cy, color, r) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(mapX + (cx + 0.5) * cw, mapY + (cy + 0.5) * ch, r, 0, Math.PI * 2);
    ctx.fill();
  };
  for (const shard of G.level.shards) {
    if (!shard.taken && G.explored[shard.y * cols + shard.x]) dot(shard.x, shard.y, th.accent, 3.2);
  }
  if (G.level.key && !G.level.key.taken && G.explored[G.level.key.y * cols + G.level.key.x]) {
    dot(G.level.key.x, G.level.key.y, '#ffd97a', 3.6);
  }
  if (G.level.gate && !G.level.gate.open && G.explored[G.level.gate.y * cols + G.level.gate.x]) {
    dot(G.level.gate.x, G.level.gate.y, '#ff9a3c', 3.6);
  }
  for (const m of G.markers) dot(m.x, m.y, '#ffb37a', 3);
  // exit star, always marked by its beacon
  const exit = G.level.exit;
  starPath(mapX + (exit.x + 0.5) * cw, mapY + (exit.y + 0.5) * ch,
    6.5 + Math.sin(G.t * 4) * 1.2, G.t * 1.5);
  ctx.fillStyle = '#ffe9a3';
  ctx.fill();
  ctx.strokeStyle = '#8a6a2a';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // player
  const plx = mapX + G.player.x * cw, ply = mapY + G.player.y * ch;
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.beginPath(); ctx.arc(plx, ply, 8 + Math.sin(G.t * 5) * 1.6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(plx, ply, 4.2, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = th.accent;
  ctx.lineWidth = 1.8;
  ctx.stroke();
  ctx.restore();
}

// ---------- screens ----------
function drawFireflies() {
  ctx.save();
  for (let i = 0; i < 46; i++) {
    const fx = (hash2(i, 7, 99) * VIEW_W + Math.sin(G.t * 0.4 + i * 1.7) * 26 + VIEW_W) % VIEW_W;
    const fy = (hash2(i, 13, 77) * VIEW_H + Math.cos(G.t * 0.33 + i * 2.3) * 20 + VIEW_H) % VIEW_H;
    const tw = 0.35 + 0.65 * Math.abs(Math.sin(G.t * 1.4 + i * 2.1));
    ctx.globalAlpha = tw * 0.8;
    ctx.fillStyle = '#ffe9a3';
    ctx.beginPath();
    ctx.arc(fx, fy, 2.1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawTitle() {
  drawWorld({ revealAll: true });
  ctx.fillStyle = 'rgba(3,10,7,0.58)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  drawFireflies();
  const th = theme();
  ctx.save();
  text('T H E   S U N K E N   M A Z E', VIEW_W / 2, 128,
    { size: 21, color: th.accent, align: 'center', font: 'Verdana, sans-serif', spacing: 4 });
  const grad = ctx.createLinearGradient(0, 150, 0, 250);
  grad.addColorStop(0, '#fff6d8');
  grad.addColorStop(0.55, '#ffd97a');
  grad.addColorStop(1, '#c49b45');
  ctx.fillStyle = grad;
  ctx.font = 'bold 104px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(255,200,90,0.55)';
  ctx.shadowBlur = 34;
  ctx.fillText('LANTERNDEEP', VIEW_W / 2, 212);
  ctx.shadowBlur = 0;
  text('Five sunken mazes. One small lantern. Every run timed and counted.',
    VIEW_W / 2, 286, { size: 22, color: '#eaffef', align: 'center', font: 'Georgia, serif' });
  text('Find the brass key · gather the star shards · dodge the shades · reach the glowing way out',
    VIEW_W / 2, 320, { size: 16.5, color: th.dim, align: 'center', font: 'Verdana, sans-serif' });
  drawButton('start', VIEW_W / 2 - 170, 362, 340, 62, '▶  ENTER THE MAZE', 'Level 1 · Verdant Hollow');
  drawButton('levels', VIEW_W / 2 - 170, 438, 164, 54, 'LEVELS', store.data.unlocked + ' of 5 open', 19);
  drawButton('howto', VIEW_W / 2 + 6, 438, 164, 54, 'HOW TO PLAY', 'keys & mouse', 17);
  const totalStars = Object.values(store.data.best).reduce((a, b) => a + (b.stars || 0), 0);
  if (totalStars > 0) {
    text('★ ' + totalStars + ' / 15 stars earned', VIEW_W / 2, 536,
      { size: 18, color: '#ffd97a', align: 'center', font: 'Verdana, sans-serif' });
  }
  text('WASD / arrows or click to walk · SHIFT dash · the map fills as you go',
    VIEW_W / 2, VIEW_H - 40, { size: 15, color: 'rgba(234,255,239,0.75)', align: 'center', font: 'Verdana, sans-serif' });
  ctx.restore();
}

function drawHowto() {
  drawWorld({ revealAll: true });
  ctx.fillStyle = 'rgba(3,10,7,0.72)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const th = theme();
  ctx.save();
  rr(VIEW_W / 2 - 400, 74, 800, 520, 20);
  ctx.fillStyle = th.panel;
  ctx.fill();
  ctx.strokeStyle = th.accent;
  ctx.lineWidth = 2;
  ctx.stroke();
  text('HOW TO PLAY', VIEW_W / 2, 122, { size: 36, color: th.text, align: 'center', weight: 'bold', spacing: 3 });
  const rows = [
    ['Walk', 'WASD or arrow keys — or click any corridor and your keeper pathfinds there.'],
    ['Dash', 'Hold SHIFT or SPACE. Stamina refills; shades are easier to slip past at speed.'],
    ['The map', 'Top right: it fills in as you explore. The gold star is the way out, always marked.'],
    ['Way out', 'A beacon of light rises from the portal. Reach it to finish the level.'],
    ['Brass key', 'From level 2 a locked gate bars the route. The key hides in a dead end.'],
    ['Star shards', 'Optional, tucked away. Each one is −2 seconds and a third of your stars.'],
    ['Shades', 'Patrolling wisps with red eyes. A touch costs +5 seconds. Do not hug them.'],
    ['Mark', 'Right-click to drop an amber × (up to five) so a junction is never lost twice.'],
    ['Score', 'Time, steps, shards, map % and shade touches all count. Beat par for 3 stars.'],
  ];
  rows.forEach(([head, body], i) => {
    const y = 176 + i * 44;
    text(head, VIEW_W / 2 - 356, y, { size: 19, color: '#ffd97a', weight: 'bold' });
    text(body, VIEW_W / 2 - 196, y, { size: 17.5, color: th.text, font: 'Verdana, sans-serif' });
  });
  drawButton('back', VIEW_W / 2 - 120, 612, 240, 54, 'BACK');
  ctx.restore();
}

function drawLevels() {
  drawWorld({ revealAll: true });
  ctx.fillStyle = 'rgba(3,10,7,0.70)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  drawFireflies();
  ctx.save();
  text('CHOOSE YOUR DEPTH', VIEW_W / 2, 104,
    { size: 40, color: '#fff6d8', align: 'center', weight: 'bold', spacing: 3 });
  LEVELS.forEach((def, i) => {
    const x = 92 + i * 224, y = 176, w = 204, h = 330;
    const locked = i + 1 > store.data.unlocked;
    const best = store.data.best[i];
    const hover = !locked && G.mouse.x >= x && G.mouse.x <= x + w && G.mouse.y >= y && G.mouse.y <= y + h;
    rr(x, y, w, h, 16);
    ctx.fillStyle = locked ? 'rgba(10,14,12,0.88)' : def.theme.panel;
    ctx.fill();
    ctx.strokeStyle = hover ? '#ffe9a3' : def.theme.accent;
    ctx.lineWidth = hover ? 3 : 1.8;
    ctx.stroke();
    // mini maze motif in the level's colours
    const seed = def.seed;
    for (let gy = 0; gy < 7; gy++) {
      for (let gx = 0; gx < 6; gx++) {
        ctx.fillStyle = (gx + gy) % 2 ? def.theme.floorA : def.theme.floorB;
        ctx.fillRect(x + 22 + gx * 27, y + 66 + gy * 27, 26, 26);
        ctx.strokeStyle = def.theme.wallEdge;
        ctx.lineWidth = 3.4;
        ctx.beginPath();
        if (hash2(gx, gy, seed) < 0.55) { ctx.moveTo(x + 22 + gx * 27, y + 66 + gy * 27); ctx.lineTo(x + 48 + gx * 27, y + 66 + gy * 27); }
        if (hash2(gy, gx, seed ^ 5) < 0.55) { ctx.moveTo(x + 22 + gx * 27, y + 66 + gy * 27); ctx.lineTo(x + 22 + gx * 27, y + 92 + gy * 27); }
        ctx.stroke();
      }
    }
    text('LEVEL ' + (i + 1), x + w / 2, y + 34,
      { size: 15, color: def.theme.dim, align: 'center', font: 'Verdana, sans-serif', spacing: 3 });
    text(def.name, x + w / 2, y + 290, { size: 20, color: def.theme.text, align: 'center', weight: 'bold' });
    if (locked) {
      text('🔒', x + w / 2, y + 158, { size: 40, align: 'center' });
      text('finish level ' + i, x + w / 2, y + 316, { size: 14, color: def.theme.dim, align: 'center', font: 'Verdana, sans-serif' });
    } else if (best) {
      for (let s = 0; s < 3; s++) {
        starPath(x + w / 2 - 30 + s * 30, y + 316, 11);
        ctx.fillStyle = s < best.stars ? '#ffd97a' : 'rgba(255,255,255,0.18)';
        ctx.fill();
      }
    } else {
      text(def.cols + ' × ' + def.rows + ' · par ' + formatTime(def.par), x + w / 2, y + 316,
        { size: 14, color: def.theme.dim, align: 'center', font: 'Verdana, sans-serif' });
    }
    if (!locked) G.buttons.push({ id: 'level:' + i, x, y, w, h });
  });
  drawButton('back', VIEW_W / 2 - 120, 556, 240, 54, 'BACK');
  ctx.restore();
}

function drawComplete(finale) {
  drawWorld({ revealAll: true });
  ctx.fillStyle = 'rgba(3,10,7,0.55)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  drawFireflies();
  const th = theme();
  const r = G.result;
  ctx.save();
  rr(VIEW_W / 2 - 330, 92, 660, 500, 22);
  ctx.fillStyle = th.panel;
  ctx.fill();
  ctx.strokeStyle = th.accent;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  text(finale ? 'THE GILDED HEART IS YOURS' : 'LEVEL COMPLETE',
    VIEW_W / 2, 146, { size: finale ? 34 : 40, color: '#fff6d8', align: 'center', weight: 'bold', spacing: 2 });
  text(G.level.def.name + (finale ? ' — all five mazes walked' : ' — the lantern burns on'),
    VIEW_W / 2, 186, { size: 18, color: th.dim, align: 'center', font: 'Verdana, sans-serif' });
  for (let s = 0; s < 3; s++) {
    const cx = VIEW_W / 2 - 76 + s * 76, cy = 244;
    starPath(cx, cy, 34, -Math.PI / 2 + Math.sin(G.t * 2 + s) * 0.06);
    ctx.fillStyle = s < r.stars ? '#ffd97a' : 'rgba(255,255,255,0.14)';
    ctx.fill();
    ctx.strokeStyle = s < r.stars ? '#fff3c4' : 'rgba(255,255,255,0.3)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }
  const rows = [
    ['Time', formatTime(r.time) + (r.underPar ? '   ✓ under par ' + formatTime(r.par) : '   (par ' + formatTime(r.par) + ')')],
    ['Steps counted', String(r.steps)],
    ['Star shards', r.shards + ' / ' + r.totalShards + (r.allShards ? '   ✓ all found' : '')],
    ['Map explored', r.map + '%'],
    ['Shade touches', String(r.penalties) + (r.penalties ? '   (+' + r.penalties * 5 + 's)' : '   ✓ untouched')],
    ['Score', r.score.toLocaleString('en-US')],
  ];
  rows.forEach(([k, v], i) => {
    const y = 316 + i * 37;
    text(k, VIEW_W / 2 - 240, y, { size: 19, color: th.dim, font: 'Verdana, sans-serif' });
    text(v, VIEW_W / 2 + 240, y, { size: 20, color: th.text, align: 'right', weight: 'bold', font: 'Verdana, sans-serif' });
  });
  if (finale) {
    const total = Object.values(store.data.best).reduce((a, b) => a + (b.score || 0), 0);
    text('Total score across the deep: ' + total.toLocaleString('en-US'),
      VIEW_W / 2, 548, { size: 19, color: '#ffd97a', align: 'center', font: 'Verdana, sans-serif' });
    drawButton('levels', VIEW_W / 2 - 260, 572 - 60, 240, 54, 'LEVELS');
    drawButton('again', VIEW_W / 2 + 20, 572 - 60, 240, 54, 'PLAY AGAIN');
  } else {
    drawButton('next', VIEW_W / 2 - 260, 512, 240, 56, 'NEXT MAZE ▶', LEVELS[G.levelIndex + 1].name);
    drawButton('again', VIEW_W / 2 + 20, 512, 240, 56, 'REPLAY', 'new seed, same depth');
  }
  ctx.restore();
}

function drawPause() {
  drawWorld();
  drawHud();
  ctx.fillStyle = 'rgba(3,10,7,0.66)';
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  const th = theme();
  ctx.save();
  text('PAUSED', VIEW_W / 2, 238, { size: 52, color: '#fff6d8', align: 'center', weight: 'bold', spacing: 6 });
  text(G.level.def.name + ' · ' + formatTime(G.time) + ' · ' + G.steps + ' steps · map ' + mapPercent() + '%',
    VIEW_W / 2, 292, { size: 19, color: th.dim, align: 'center', font: 'Verdana, sans-serif' });
  drawButton('resume', VIEW_W / 2 - 150, 340, 300, 56, 'RESUME');
  drawButton('restart', VIEW_W / 2 - 150, 410, 300, 56, 'RESTART MAZE');
  drawButton('quit', VIEW_W / 2 - 150, 480, 300, 56, 'QUIT TO TITLE');
  ctx.restore();
}

function render() {
  G.buttons = [];
  if (!G.level) startLevel(0);
  if (G.screen === 'title') drawTitle();
  else if (G.screen === 'howto') drawHowto();
  else if (G.screen === 'levels') drawLevels();
  else if (G.screen === 'complete') drawComplete(false);
  else if (G.screen === 'finale') drawComplete(true);
  else if (G.screen === 'pause') drawPause();
  else { drawWorld(); drawHud(); }
}

// ---------- input ----------
function canvasPos(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: ((event.clientX - rect.left) / rect.width) * VIEW_W,
    y: ((event.clientY - rect.top) / rect.height) * VIEW_H,
  };
}

canvas.addEventListener('mousemove', (event) => {
  const pos = canvasPos(event);
  G.mouse.x = pos.x;
  G.mouse.y = pos.y;
});

canvas.addEventListener('contextmenu', (event) => event.preventDefault());

canvas.addEventListener('mousedown', (event) => {
  sound.ensure();
  sound.startPad();
  const pos = canvasPos(event);
  G.mouse.x = pos.x;
  G.mouse.y = pos.y;
  for (const b of G.buttons) {
    if (pos.x >= b.x && pos.x <= b.x + b.w && pos.y >= b.y && pos.y <= b.y + b.h) {
      pressButton(b.id);
      return;
    }
  }
  if (G.screen !== 'play') return;
  const wx = (pos.x + G.camera.x) / CELL;
  const wy = (pos.y + G.camera.y) / CELL;
  const cx = Math.floor(wx), cy = Math.floor(wy);
  if (event.button === 2) {
    const existing = G.markers.findIndex((m) => m.x === cx && m.y === cy);
    if (existing >= 0) G.markers.splice(existing, 1);
    else {
      if (G.markers.length >= 5) G.markers.shift();
      G.markers.push({ x: cx, y: cy });
    }
    sound.marker();
  } else if (event.button === 0) {
    setClickTarget(cx, cy);
  }
});

function pressButton(id) {
  sound.click();
  if (id === 'start') startLevel(Math.min(store.data.unlocked - 1, LEVELS.length - 1) === 0 ? 0 : 0);
  else if (id === 'levels') G.screen = 'levels';
  else if (id === 'howto') G.screen = 'howto';
  else if (id === 'back') G.screen = 'title';
  else if (id === 'resume') G.screen = 'play';
  else if (id === 'restart') startLevel(G.levelIndex, G.seedSalt);
  else if (id === 'quit') { startLevel(0); G.screen = 'title'; }
  else if (id === 'next') startLevel(Math.min(G.levelIndex + 1, LEVELS.length - 1));
  else if (id === 'again') startLevel(G.levelIndex, G.seedSalt + 1);
  else if (id.startsWith('level:')) startLevel(Number(id.slice(6)));
}

addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) event.preventDefault();
  sound.ensure();
  if (key === 'm') {
    toast(sound.toggleMute() ? 'Sound off' : 'Sound on');
    return;
  }
  if (G.screen === 'play') {
    if (key === 'p' || key === 'escape') { G.screen = 'pause'; return; }
    if (key === 'r') { startLevel(G.levelIndex, G.seedSalt); return; }
    if (key === 'n') { startLevel(G.levelIndex, G.seedSalt + 1); toast('A fresh maze, same depth'); return; }
  } else if (G.screen === 'pause') {
    if (key === 'p' || key === 'escape' || key === 'enter') { G.screen = 'play'; return; }
  } else if (G.screen === 'title' && (key === 'enter' || key === ' ')) {
    startLevel(0);
    return;
  } else if ((G.screen === 'complete' || G.screen === 'finale') && key === 'enter') {
    pressButton(G.screen === 'finale' ? 'levels' : 'next');
    return;
  } else if ((G.screen === 'howto' || G.screen === 'levels') && key === 'escape') {
    G.screen = 'title';
    return;
  }
  G.keys.add(key === 'shift' ? 'shift' : key);
});

addEventListener('keyup', (event) => {
  G.keys.delete(event.key.toLowerCase());
});
addEventListener('blur', () => G.keys.clear());

// ---------- screenshot staging (?shot=cover|play|deep|win) ----------
// Real renders of the game's own code, posed mid-run so the cover and the
// dossier shots show the maze, the marked exit, the filling map and the
// timed, counted run exactly as a player sees them.
function exploreAlongSolution(fraction, radius = 2.4) {
  const upto = Math.min(G.level.solution.length - 1, Math.floor(G.level.solution.length * fraction));
  for (let i = 0; i <= upto; i++) {
    const c = G.level.solution[i];
    revealAround(c.x + 0.5, c.y + 0.5, radius);
  }
}

function stageShot(name) {
  sound.muted = true;
  G.t = 12.35;
  if (name === 'cover') {
    startLevel(0);
    G.explored.fill(1);
    G.exploredCount = G.explored.length;
    G.screen = 'title';
  } else if (name === 'play') {
    startLevel(0);
    const at = Math.floor(G.level.solution.length * 0.40);
    const cell = G.level.solution[at];
    G.player.x = cell.x + 0.5;
    G.player.y = cell.y + 0.5;
    G.player.face = 1;
    G.player.walk = 2.2;
    exploreAlongSolution(0.58);
    revealAround(G.player.x, G.player.y, 3.0);
    G.time = 47.3;
    G.steps = 96;
    G.started = true;
    G.level.shards[0].taken = true;
    G.shardsTaken = 1;
    const ahead = G.level.solution[Math.min(G.level.solution.length - 1, at + 9)];
    setClickTarget(ahead.x, ahead.y);
    const shadeCell = G.level.solution[Math.min(G.level.solution.length - 1, at + 3)];
    if (G.shades[0]) { G.shades[0].x = shadeCell.x + 0.5; G.shades[0].y = shadeCell.y + 0.5; }
    snapCamera();
    G.screen = 'play';
  } else if (name === 'deep') {
    startLevel(3);
    const gate = G.level.gate;
    const gateAt = G.level.solution.findIndex((c) => c.x === gate.x && c.y === gate.y);
    const cell = G.level.solution[Math.max(0, gateAt - 3)];
    G.player.x = cell.x + 0.5;
    G.player.y = cell.y + 0.5;
    G.player.face = 1;
    G.player.walk = 1.4;
    exploreAlongSolution((gateAt + 2) / G.level.solution.length);
    revealAround(gate.x + 0.5, gate.y + 0.5, 3.2);
    revealAround(G.player.x, G.player.y, 3.0);
    G.time = 98.6;
    G.steps = 171;
    G.started = true;
    G.hasKey = true;
    if (G.level.key) G.level.key.taken = true;
    G.level.shards[0].taken = true;
    G.level.shards[1].taken = true;
    G.shardsTaken = 2;
    const shadeCell = G.level.solution[Math.max(0, gateAt - 7)];
    if (G.shades[0]) { G.shades[0].x = shadeCell.x + 0.5; G.shades[0].y = shadeCell.y + 0.5; }
    G.toast = { text: 'Brass key held — the gate is near', sub: 'Violet Deep · level 4 of 5', until: G.t + 99 };
    snapCamera();
    G.screen = 'play';
  } else if (name === 'win') {
    startLevel(0);
    exploreAlongSolution(1, 3.4);
    G.player.x = G.level.exit.x + 0.5;
    G.player.y = G.level.exit.y + 0.5;
    G.time = 63.4;
    G.steps = 118;
    G.started = true;
    for (const shard of G.level.shards) shard.taken = true;
    G.shardsTaken = G.level.shards.length;
    snapCamera();
    finishLevel();
  }
  G.t = 12.35;
}

// ---------- headless self-test (?test=1) ----------
// Walks level 2 by click-path: fetch the brass key, open the gate, reach the
// exit. Writes the verdict into the DOM so a headless browser can read it.
function selfTest() {
  sound.muted = true;
  const log = [];
  startLevel(1);
  const stepUntil = (done, maxSteps) => {
    let n = 0;
    while (!done() && n++ < maxSteps) update(1 / 60);
    return n;
  };
  setClickTarget(G.level.key.x, G.level.key.y);
  log.push('toKey=' + stepUntil(() => G.hasKey, 30000));
  log.push('hasKey=' + G.hasKey);
  setClickTarget(G.level.exit.x, G.level.exit.y);
  log.push('toExit=' + stepUntil(() => G.screen === 'complete' || G.screen === 'finale', 40000));
  log.push('screen=' + G.screen);
  log.push('gateOpen=' + (G.level.gate ? G.level.gate.open : 'n/a'));
  log.push('steps=' + G.steps);
  log.push('map=' + mapPercent() + '%');
  log.push('time=' + G.time.toFixed(1));
  // keyboard movement on a fresh level
  startLevel(0);
  const before = G.player.x + G.player.y;
  G.keys.add('d');
  for (let i = 0; i < 90; i++) update(1 / 60);
  G.keys.delete('d');
  log.push('keyMoved=' + (Math.abs(G.player.x + G.player.y - before) > 0.05));
  const pass = log.includes('hasKey=true') && log.includes('gateOpen=true') &&
    log.includes('screen=complete') && log.includes('keyMoved=true');
  const div = document.createElement('div');
  div.id = 'selftest';
  div.textContent = (pass ? 'TEST PASS ' : 'TEST FAIL ') + log.join(' ');
  document.body.appendChild(div);
  document.title = div.textContent;
}

// ---------- boot & loop ----------
startLevel(0);
G.screen = 'title';
if (SHOT) stageShot(SHOT);
if (params.get('test')) selfTest();
window.__lanterndeepReady = true;
window.Lanterndeep = { G, startLevel, setClickTarget, LEVELS };

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!SHOT) update(dt);
  render();
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
