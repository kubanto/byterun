import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, step, nextLevel, canMove, nextPos, DIRS, MAZE, START_LIVES } from '../public/logic.js';

// small deterministic random generator
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bfs(s, from, goal) {
  const key = (x, y) => `${x},${y}`;
  const seen = new Map([[key(from.x, from.y), null]]);
  const q = [from];
  while (q.length) {
    const c = q.shift();
    if (goal(c.x, c.y)) {
      let cur = key(c.x, c.y);
      let first = null;
      while (seen.get(cur)) {
        first = seen.get(cur).dir;
        cur = seen.get(cur).from;
      }
      return { x: c.x, y: c.y, first };
    }
    for (const d of Object.keys(DIRS)) {
      if (!canMove(s, c.x, c.y, d)) continue;
      const n = nextPos(s, c.x, c.y, d);
      if (seen.has(key(n.x, n.y))) continue;
      seen.set(key(n.x, n.y), { from: key(c.x, c.y), dir: d });
      q.push(n);
    }
  }
  return null;
}

test('maze rows have equal length and borders are walls', () => {
  for (const r of MAZE) assert.equal(r.length, MAZE[0].length);
  assert.ok(MAZE[0].split('').every((c) => c === '#'));
  assert.ok(MAZE.at(-1).split('').every((c) => c === '#'));
  // a side is either a wall or, together with the opposite side, a tunnel
  assert.ok(MAZE.every((r) => (r[0] === '#') === (r.at(-1) === '#')));
});

test('a row open on both sides is a tunnel: leaving on the left re-enters on the right', () => {
  const s = createGame();
  s.ghosts = [];
  const y = MAZE.findIndex((r) => r[0] !== '#');
  assert.ok(y > 0, 'the maze has a tunnel row');
  s.player.x = 0;
  s.player.y = y;
  s.player.want = 'left';
  step(s, seeded(1));
  assert.deepEqual({ x: s.player.x, y: s.player.y }, { x: s.w - 1, y });
  s.player.want = 'right';
  step(s, seeded(1));
  assert.deepEqual({ x: s.player.x, y: s.player.y }, { x: 0, y });
});

test('rows with a wall on a side do not wrap', () => {
  const s = createGame();
  assert.equal(canMove(s, 1, 1, 'left'), false);
  assert.equal(canMove(s, s.w - 2, 1, 'right'), false);
});

test('the run starts with the configured number of lives', () => {
  assert.equal(createGame().lives, START_LIVES);
  assert.equal(START_LIVES, 3);
});

test('every data block and every bug start is reachable from the courier', () => {
  const s = createGame();
  assert.equal(s.ghosts.length, 4);
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.w; x++) {
      if (s.grid[y][x] === '.' || s.grid[y][x] === 'o') assert.ok(bfs(s, s.player, (a, b) => a === x && b === y), `unreachable ${x},${y}`);
    }
  }
  for (const g of s.ghosts) assert.ok(bfs(s, s.player, (a, b) => a === g.x && b === g.y));
});

test('courier eats a data block and scores', () => {
  const s = createGame();
  s.ghosts = [];
  const before = s.dotsLeft;
  s.player.want = 'left';
  step(s, seeded(1));
  assert.equal(s.score, 10);
  assert.equal(s.dotsLeft, before - 1);
  assert.deepEqual(s.events, ['dot']);
});

test('courier cannot walk through walls', () => {
  const s = createGame();
  s.ghosts = [];
  s.player.want = 'down'; // wall below the start
  step(s, seeded(1));
  assert.deepEqual({ x: s.player.x, y: s.player.y }, s.player.start);
});

test('touching a bug costs a life and resets positions; last life ends the run', () => {
  const s = createGame();
  const g = s.ghosts[0];
  g.release = 1e9;
  g.x = s.player.x + 1;
  g.y = s.player.y;
  s.player.want = 'right';
  step(s, seeded(1));
  assert.equal(s.lives, START_LIVES - 1);
  assert.deepEqual({ x: s.player.x, y: s.player.y }, s.player.start);
  s.lives = 1;
  g.x = s.player.x + 1;
  g.y = s.player.y;
  g.release = 1e9;
  s.player.want = 'right';
  step(s, seeded(1));
  assert.equal(s.status, 'over');
});

test('shield lets the courier eat bugs and chain bonus grows', () => {
  const s = createGame();
  s.shield = 20;
  for (const g of s.ghosts) {
    g.scared = true;
    g.release = 1e9;
  }
  s.ghosts[0].x = s.player.x + 1;
  s.ghosts[0].y = s.player.y;
  s.player.want = 'right';
  step(s, seeded(1));
  assert.equal(s.lives, START_LIVES);
  assert.ok(s.score >= 200);
  assert.ok(s.events.includes('bug'));
});

test('clearing all blocks completes the level and next level is harder and keeps score', () => {
  const s = createGame();
  s.ghosts = [];
  for (let y = 0; y < s.h; y++) for (let x = 0; x < s.w; x++) if (s.grid[y][x] === '.' || s.grid[y][x] === 'o') s.grid[y][x] = ' ';
  s.grid[s.player.y][s.player.x - 1] = '.';
  s.dotsLeft = 1;
  s.player.want = 'left';
  step(s, seeded(1));
  assert.equal(s.status, 'levelup');
  const n = nextLevel(s);
  assert.equal(n.level, 2);
  assert.equal(n.score, s.score + 500);
  assert.equal(n.status, 'playing');
});

test('a simple bot can clear level 1 when no bugs are around', () => {
  const s = createGame();
  s.ghosts = [];
  let ticks = 0;
  while (s.status === 'playing' && ticks++ < 2000) {
    const t = bfs(s, s.player, (x, y) => s.grid[y][x] === '.' || s.grid[y][x] === 'o');
    if (!t) break;
    s.player.want = t.first;
    step(s, seeded(ticks));
  }
  assert.equal(s.status, 'levelup', `stuck after ${ticks} ticks with ${s.dotsLeft} blocks left`);
});

test('long random play never throws and bug positions stay on free cells', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const rng = seeded(seed);
    let s = createGame();
    for (let i = 0; i < 1500; i++) {
      if (s.status === 'levelup') s = nextLevel(s);
      if (s.status === 'over') s = createGame();
      s.player.want = Object.keys(DIRS)[Math.floor(rng() * 4)];
      step(s, rng);
      for (const g of s.ghosts) assert.notEqual(s.grid[g.y][g.x], '#');
      assert.notEqual(s.grid[s.player.y][s.player.x], '#');
    }
  }
});
