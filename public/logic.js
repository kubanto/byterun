// Byterun: game logic. Pure functions, no DOM, so it runs in the browser and in Node tests.

export const DIRS = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
export const OPP = { up: 'down', down: 'up', left: 'right', right: 'left' };
export const SHIELD_TICKS = 45;
export const START_LIVES = 3;

// '#' wall, '.' data block, 'o' shield cell, 'P' courier start, 'G' bug start
export const MAZE = [
  '###################',
  '#........#........#',
  '#o##.###.#.###.##o#',
  '#.................#',
  '#.##.#.#####.#.##.#',
  '#....#...#...#....#',
  '####.###.#.###.####',
  '.......GGGG........', // open at both ends: the tunnel
  '####.###.#.###.####',
  '#........#........#',
  '#.##.###.#.###.##.#',
  '#o.#.....P.....#.o#',
  '##.#.#.#####.#.#.##',
  '#....#...#...#....#',
  '###################',
];

export function createGame(level = 1, carry = {}) {
  const grid = MAZE.map((r) => r.split(''));
  const h = grid.length;
  const w = grid[0].length;
  let player = null;
  const ghosts = [];
  let dotsLeft = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const c = grid[y][x];
      if (c === 'P') {
        player = { x, y, dir: null, want: null, start: { x, y } };
        grid[y][x] = ' ';
      } else if (c === 'G') {
        ghosts.push({ id: ghosts.length, x, y, dir: null, home: { x, y }, scared: false, release: 12 + ghosts.length * 8 });
        grid[y][x] = ' ';
      } else if (c === '.' || c === 'o') {
        dotsLeft++;
      }
    }
  }
  return {
    level,
    score: carry.score || 0,
    lives: carry.lives === undefined ? START_LIVES : carry.lives,
    tick: 0,
    grid,
    w,
    h,
    dotsLeft,
    player,
    ghosts,
    shield: 0,
    chain: 0,
    status: 'playing', // playing | levelup | over
    events: [],
  };
}

// Next cell when moving in a direction, or null if blocked.
// A row whose first and last cells are both open is a tunnel: leaving on one side re-enters on the other.
export function nextPos(s, x, y, dir) {
  const d = DIRS[dir];
  let nx = x + d.x;
  const ny = y + d.y;
  if (ny < 0 || ny >= s.h) return null;
  if (nx < 0 || nx >= s.w) {
    if (d.y !== 0 || s.grid[y][0] === '#' || s.grid[y][s.w - 1] === '#') return null;
    nx = (nx + s.w) % s.w;
  }
  return s.grid[ny][nx] === '#' ? null : { x: nx, y: ny };
}

export function canMove(s, x, y, dir) {
  return nextPos(s, x, y, dir) !== null;
}

function resetPositions(s) {
  const p = s.player;
  p.x = p.start.x;
  p.y = p.start.y;
  p.dir = null;
  p.want = null;
  s.shield = 0;
  s.chain = 0;
  for (const g of s.ghosts) {
    g.x = g.home.x;
    g.y = g.home.y;
    g.dir = null;
    g.scared = false;
    g.release = s.tick + g.id * 8 + 6;
  }
}

function movePlayer(s) {
  const p = s.player;
  if (p.want && canMove(s, p.x, p.y, p.want)) p.dir = p.want;
  const n = p.dir && nextPos(s, p.x, p.y, p.dir);
  if (n) {
    p.x = n.x;
    p.y = n.y;
  }
}

function eat(s) {
  const p = s.player;
  const c = s.grid[p.y][p.x];
  if (c === '.') {
    s.grid[p.y][p.x] = ' ';
    s.score += 10;
    s.dotsLeft--;
    s.events.push('dot');
  } else if (c === 'o') {
    s.grid[p.y][p.x] = ' ';
    s.score += 50;
    s.dotsLeft--;
    s.shield = SHIELD_TICKS;
    s.chain = 0;
    for (const g of s.ghosts) g.scared = true;
    s.events.push('shield');
  }
}

function collide(s) {
  const p = s.player;
  for (const g of s.ghosts) {
    if (g.x !== p.x || g.y !== p.y) continue;
    if (g.scared) {
      s.chain++;
      s.score += 200 * Math.min(s.chain, 4);
      g.x = g.home.x;
      g.y = g.home.y;
      g.dir = null;
      g.scared = false;
      g.release = s.tick + 10;
      s.events.push('bug');
    } else {
      s.lives--;
      s.events.push('hit');
      if (s.lives <= 0) {
        s.status = 'over';
        s.events.push('over');
      } else {
        resetPositions(s);
      }
      return;
    }
  }
}

function ghostsMoveThisTick(s) {
  const skip = s.level <= 1 ? 3 : s.level === 2 ? 4 : s.level === 3 ? 6 : 0;
  return skip === 0 || s.tick % skip !== 0;
}

function dist2(ax, ay, bx, by) {
  return (ax - bx) ** 2 + (ay - by) ** 2;
}

function pickDir(s, g, rng) {
  const all = ['up', 'down', 'left', 'right'].filter((d) => canMove(s, g.x, g.y, d));
  if (all.length === 0) return null;
  let opts = all.filter((d) => d !== (g.dir && OPP[g.dir]));
  if (opts.length === 0) opts = all;
  const p = s.player;
  let tx = p.x;
  let ty = p.y;
  let flee = false;
  if (g.scared) {
    flee = true;
  } else {
    switch (g.id % 4) {
      case 1: // aims ahead of the courier
        if (p.dir) {
          tx += DIRS[p.dir].x * 4;
          ty += DIRS[p.dir].y * 4;
        }
        break;
      case 2: // erratic
        if (rng() < 0.5) return opts[Math.floor(rng() * opts.length)];
        break;
      case 3: // chases when close, otherwise patrols the bottom left corner
        if (dist2(g.x, g.y, p.x, p.y) > 36) {
          tx = 1;
          ty = s.h - 2;
        }
        break;
      default:
        break;
    }
  }
  let best = null;
  let bestScore = flee ? -Infinity : Infinity;
  for (const d of opts) {
    const n = nextPos(s, g.x, g.y, d);
    const sc = dist2(n.x, n.y, tx, ty) + rng() * 0.01; // tiny noise breaks ties
    if (flee ? sc > bestScore : sc < bestScore) {
      bestScore = sc;
      best = d;
    }
  }
  return best;
}

function moveGhosts(s, rng) {
  for (const g of s.ghosts) {
    if (s.tick < g.release) continue;
    if (g.scared && s.tick % 2 === 0) continue; // scared bugs are slower
    const d = pickDir(s, g, rng);
    if (!d) continue;
    const n = nextPos(s, g.x, g.y, d);
    g.dir = d;
    g.x = n.x;
    g.y = n.y;
  }
}

// Advances the game by one tick. Mutates and returns the state.
export function step(s, rng = Math.random) {
  if (s.status !== 'playing') return s;
  s.events = [];
  s.tick++;
  movePlayer(s);
  eat(s);
  collide(s);
  if (s.status !== 'playing') return s;
  if (s.dotsLeft === 0) {
    s.status = 'levelup';
    s.events.push('level');
    return s;
  }
  if (s.shield > 0) {
    s.shield--;
    if (s.shield === 0) {
      for (const g of s.ghosts) g.scared = false;
      s.chain = 0;
    }
  }
  if (ghostsMoveThisTick(s)) {
    moveGhosts(s, rng);
    collide(s);
  }
  return s;
}

export function nextLevel(s) {
  return createGame(s.level + 1, { score: s.score + 500, lives: Math.min(s.lives + 1, 5) });
}

export function setDirection(s, dir) {
  if (DIRS[dir]) s.player.want = dir;
}
