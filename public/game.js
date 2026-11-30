import { createGame, step, nextLevel, setDirection, DIRS, SHIELD_TICKS } from './logic.js';

const C = 28; // cell size in logical units
const SCALE = 2; // canvas pixels per logical unit: the board is drawn sharp even when displayed large
const TICK_MS = 150;
const cv = document.getElementById('cv');
const ctx = cv.getContext('2d');
const $ = (id) => document.getElementById(id);

let game = createGame();
const W = game.w * C;
const H = game.h * C;
cv.width = W * SCALE;
cv.height = H * SCALE;
ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
let prev = snapshot(game);
let mode = 'ready'; // ready | playing | paused | levelup | over
let acc = 0;
let last = performance.now();
let muted = false;
let levelupAt = 0;
let audio = null;

function snapshot(s) {
  return { p: { x: s.player.x, y: s.player.y }, g: s.ghosts.map((g) => ({ x: g.x, y: g.y })) };
}

// ---------- sound (generated, no audio files) ----------
function beep(freq, dur = 0.07, type = 'square', vol = 0.04) {
  if (muted) return;
  try {
    audio ??= new (window.AudioContext || window.webkitAudioContext)();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.type = type;
    o.frequency.value = freq;
    g.gain.value = vol;
    o.connect(g).connect(audio.destination);
    o.start();
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + dur);
    o.stop(audio.currentTime + dur);
  } catch {}
}
const SOUNDS = {
  dot: () => beep(660, 0.04),
  shield: () => { beep(440, 0.1, 'sawtooth'); beep(880, 0.15, 'sawtooth'); },
  bug: () => beep(300, 0.15, 'triangle', 0.06),
  hit: () => beep(120, 0.4, 'sawtooth', 0.07),
  level: () => { beep(520, 0.1); setTimeout(() => beep(780, 0.2), 110); },
  over: () => beep(90, 0.6, 'sawtooth', 0.07),
};

// ---------- drawing ----------
const BUG_COLORS = ['#ff6b81', '#ff9f43', '#c084fc', '#60a5fa'];

function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBoard(s, t) {
  ctx.clearRect(0, 0, W, H);
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.w; x++) {
      const c = s.grid[y][x];
      const px = x * C;
      const py = y * C;
      if (c === '#') {
        ctx.fillStyle = '#2a1b5e';
        roundRect(px + 2, py + 2, C - 4, C - 4, 6);
        ctx.fill();
        ctx.strokeStyle = '#6d4aff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      } else if (c === '.') {
        ctx.fillStyle = '#ffd166';
        ctx.fillRect(px + C / 2 - 3, py + C / 2 - 3, 6, 6);
      } else if (c === 'o') {
        const pulse = 9 + Math.sin(t / 150) * 2;
        ctx.fillStyle = '#ff5ea8';
        ctx.save();
        ctx.translate(px + C / 2, py + C / 2);
        ctx.rotate(Math.PI / 4);
        ctx.fillRect(-pulse / 2, -pulse / 2, pulse, pulse);
        ctx.restore();
      }
    }
  }
}

function lerp(a, b, k) {
  // a jump of more than one cell is a tunnel crossing: no sliding across the board
  return Math.abs(b - a) > 1 ? b : a + (b - a) * k;
}

function drawCourier(s, k) {
  const p = s.player;
  const x = lerp(prev.p.x, p.x, k) * C + C / 2;
  const y = lerp(prev.p.y, p.y, k) * C + C / 2;
  ctx.fillStyle = s.shield > 0 ? '#fff3b0' : '#5eead4';
  roundRect(x - 10, y - 10, 20, 20, 5);
  ctx.fill();
  ctx.fillStyle = '#120a2a';
  const d = DIRS[p.dir || 'right'];
  const ex = d.x * 3;
  const ey = d.y * 3;
  ctx.fillRect(x - 5 + ex, y - 4 + ey, 3, 5);
  ctx.fillRect(x + 2 + ex, y - 4 + ey, 3, 5);
}

function drawBug(s, g, i, k, t) {
  const o = prev.g[i];
  const x = lerp(o.x, g.x, k) * C + C / 2;
  const y = lerp(o.y, g.y, k) * C + C / 2;
  const blink = g.scared && s.shield < 12 && Math.floor(t / 120) % 2 === 0;
  ctx.fillStyle = g.scared ? (blink ? '#f8f4ff' : '#7c83ff') : BUG_COLORS[g.id % 4];
  ctx.beginPath();
  ctx.ellipse(x, y - 1, 11, 10, 0, Math.PI, 0);
  ctx.lineTo(x + 11, y + 9);
  for (let l = 0; l < 4; l++) {
    ctx.lineTo(x + 11 - (l + 0.5) * 5.5, y + 5 + (l % 2 ? 4 : 0));
    ctx.lineTo(x + 11 - (l + 1) * 5.5, y + 9);
  }
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = ctx.fillStyle;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x - 4, y - 9); ctx.lineTo(x - 7, y - 14);
  ctx.moveTo(x + 4, y - 9); ctx.lineTo(x + 7, y - 14);
  ctx.stroke();
  ctx.fillStyle = '#120a2a';
  ctx.fillRect(x - 5, y - 4, 3, 3);
  ctx.fillRect(x + 2, y - 4, 3, 3);
}

function render(t, k) {
  drawBoard(game, t);
  game.ghosts.forEach((g, i) => drawBug(game, g, i, k, t));
  drawCourier(game, k);
  if (game.shield > 0) {
    ctx.fillStyle = '#ff5ea8';
    ctx.fillRect(0, H - 4, (W * game.shield) / SHIELD_TICKS, 4);
  }
  if (mode === 'paused' || mode === 'levelup') {
    ctx.fillStyle = 'rgba(14,7,32,.65)';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#f3ecff';
    ctx.font = 'bold 28px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(mode === 'paused' ? 'PAUSED' : `LEVEL ${game.level + 1}`, W / 2, H / 2);
  }
}

function hud() {
  $('score').textContent = game.score;
  $('level').textContent = game.level;
  const n = Math.max(game.lives, 0);
  $('lives').textContent = n > 0 ? '\u2665'.repeat(n) : '0';
  $('lives').setAttribute('aria-label', `${n} lives left`);
}

// ---------- flow ----------
function startGame() {
  game = createGame();
  prev = snapshot(game);
  mode = 'playing';
  $('ovStart').hidden = true;
  $('ovOver').hidden = true;
  hud();
}

function onEvents(events) {
  for (const e of events) SOUNDS[e]?.();
}

function tick(now) {
  prev = snapshot(game);
  step(game);
  onEvents(game.events);
  hud();
  if (game.status === 'levelup') {
    mode = 'levelup';
    levelupAt = now;
  } else if (game.status === 'over') {
    mode = 'over';
    $('finalScore').textContent = game.score;
    $('saveMsg').textContent = '';
    $('saveForm').hidden = false;
    $('ovOver').hidden = false;
    $('nameInput').focus();
  }
}

function frame(now) {
  const dt = Math.min(now - last, 250);
  last = now;
  if (mode === 'playing') {
    acc += dt;
    while (acc >= TICK_MS && mode === 'playing') {
      acc -= TICK_MS;
      tick(now);
    }
  } else if (mode === 'levelup' && now - levelupAt > 1300) {
    game = nextLevel(game);
    prev = snapshot(game);
    mode = 'playing';
    acc = 0;
    hud();
  }
  const k = mode === 'playing' ? Math.min(acc / TICK_MS, 1) : 1;
  render(now, k);
  requestAnimationFrame(frame);
}

// ---------- input ----------
const KEYS = { ArrowUp: 'up', w: 'up', ArrowDown: 'down', s: 'down', ArrowLeft: 'left', a: 'left', ArrowRight: 'right', d: 'right' };
addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement) return;
  const dir = KEYS[e.key];
  if (dir) {
    e.preventDefault();
    if (mode === 'ready') startGame();
    setDirection(game, dir);
  } else if (e.key === 'p' || e.key === 'P') {
    if (mode === 'playing') mode = 'paused';
    else if (mode === 'paused') mode = 'playing';
  } else if (e.key === 'm' || e.key === 'M') {
    muted = !muted;
  }
});

let touch = null;
cv.addEventListener('touchstart', (e) => { touch = e.touches[0]; }, { passive: true });
cv.addEventListener('touchend', (e) => {
  if (!touch) return;
  const t = e.changedTouches[0];
  const dx = t.clientX - touch.clientX;
  const dy = t.clientY - touch.clientY;
  touch = null;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 20) return;
  if (mode === 'ready') startGame();
  setDirection(game, Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
});

$('btnStart').addEventListener('click', startGame);
$('btnAgain').addEventListener('click', startGame);

// ---------- leaderboard ----------
async function loadBoard() {
  try {
    const [scores, health] = await Promise.all([
      fetch('/api/scores').then((r) => r.json()),
      fetch('/api/health').then((r) => r.json()).catch(() => ({ ok: false })),
    ]);
    const ol = $('board');
    ol.replaceChildren();
    if (!scores.length) ol.append(Object.assign(document.createElement('li'), { textContent: 'No scores yet' }));
    for (const s of scores) {
      const li = document.createElement('li');
      const n = document.createElement('span');
      n.textContent = s.name;
      const v = document.createElement('span');
      v.textContent = `${s.score} (L${s.level})`;
      li.append(n, v);
      ol.append(li);
    }
    $('status').textContent = `storage: ${health.store || 'unknown'}`;
    $('status').classList.remove('bad');
  } catch {
    $('status').textContent = 'server not reachable';
    $('status').classList.add('bad');
  }
}

$('saveForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const body = JSON.stringify({ name: $('nameInput').value, score: game.score, level: game.level });
  try {
    const r = await fetch('/api/scores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
    if (!r.ok) throw new Error(String(r.status));
    $('saveMsg').textContent = 'Saved.';
    $('saveForm').hidden = true;
    loadBoard();
  } catch {
    $('saveMsg').textContent = 'Could not save, try again.';
  }
});

loadBoard();
hud();
requestAnimationFrame(frame);
