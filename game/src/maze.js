// Lanterndeep — maze generation, pathfinding and level definitions.
// Pure logic, no DOM: the same module is unit-tested under Node.

export function makeRng(seed) {
  let s = (seed >>> 0) || 1;
  return function rng() {
    s |= 0; s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x, y, seed) {
  let h = (seed ^ Math.imul(x + 1, 374761393) ^ Math.imul(y + 1, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Wall bits per cell.
export const N = 1, E = 2, S = 4, W = 8;
export const DIRS = [
  { bit: N, dx: 0, dy: -1, opp: S },
  { bit: E, dx: 1, dy: 0, opp: W },
  { bit: S, dx: 0, dy: 1, opp: N },
  { bit: W, dx: -1, dy: 0, opp: E },
];

export const LEVELS = [
  {
    name: 'Verdant Hollow', cols: 17, rows: 13, seed: 1201, par: 75,
    shards: 3, shades: 1, gate: false, braid: 0.10,
    theme: {
      floorA: '#1d3a2e', floorB: '#183026', wallTop: '#2e5d43', wallFace: '#1c3d2b',
      wallEdge: '#4c8a63', accent: '#8fe3a8', glow: '#ffe9a3', fog: '#06120c',
      panel: 'rgba(8,26,17,0.88)', text: '#eaffef', dim: '#9fd4ae',
    },
  },
  {
    name: 'Ember Vault', cols: 19, rows: 15, seed: 2202, par: 105,
    shards: 3, shades: 2, gate: true, braid: 0.08,
    theme: {
      floorA: '#3a1f1a', floorB: '#301913', wallTop: '#6e3524', wallFace: '#472116',
      wallEdge: '#a85a38', accent: '#ffb37a', glow: '#ffd9a0', fog: '#140806',
      panel: 'rgba(34,14,8,0.88)', text: '#fff1e6', dim: '#e0a37e',
    },
  },
  {
    name: 'Frost Reliquary', cols: 21, rows: 15, seed: 3303, par: 125,
    shards: 4, shades: 2, gate: true, braid: 0.08,
    theme: {
      floorA: '#1c3049', floorB: '#16273c', wallTop: '#3d618c', wallFace: '#27425f',
      wallEdge: '#7fb2dd', accent: '#aee2ff', glow: '#fff3c4', fog: '#060e18',
      panel: 'rgba(8,20,36,0.88)', text: '#eaf6ff', dim: '#9cc4e4',
    },
  },
  {
    name: 'Violet Deep', cols: 23, rows: 17, seed: 4404, par: 155,
    shards: 4, shades: 3, gate: true, braid: 0.07,
    theme: {
      floorA: '#2c1e42', floorB: '#231736', wallTop: '#513a78', wallFace: '#372656',
      wallEdge: '#8a6bc0', accent: '#d3a8ff', glow: '#ffe9a3', fog: '#0d0718',
      panel: 'rgba(20,11,38,0.88)', text: '#f4eaff', dim: '#bb9fe0',
    },
  },
  {
    name: 'The Gilded Heart', cols: 25, rows: 19, seed: 5505, par: 190,
    shards: 5, shades: 4, gate: true, braid: 0.06,
    theme: {
      floorA: '#3a2c14', floorB: '#2f230f', wallTop: '#7a5c22', wallFace: '#513d15',
      wallEdge: '#c49b45', accent: '#ffd97a', glow: '#fff0b8', fog: '#140e04',
      panel: 'rgba(36,26,8,0.88)', text: '#fff7e0', dim: '#dec07e',
    },
  },
];

function idx(cols, x, y) { return y * cols + x; }

// Recursive-backtracker maze, then braid a few loops so routes can double back.
export function generateMaze(cols, rows, seed, braid) {
  const rng = makeRng(seed);
  const walls = new Uint8Array(cols * rows).fill(15);
  const seen = new Uint8Array(cols * rows);
  const stack = [[0, rows - 1]];
  seen[idx(cols, 0, rows - 1)] = 1;
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const options = DIRS.filter((d) => {
      const nx = x + d.dx, ny = y + d.dy;
      return nx >= 0 && ny >= 0 && nx < cols && ny < rows && !seen[idx(cols, nx, ny)];
    });
    if (!options.length) { stack.pop(); continue; }
    const d = options[Math.floor(rng() * options.length)];
    const nx = x + d.dx, ny = y + d.dy;
    walls[idx(cols, x, y)] &= ~d.bit;
    walls[idx(cols, nx, ny)] &= ~d.opp;
    seen[idx(cols, nx, ny)] = 1;
    stack.push([nx, ny]);
  }
  // Braid: knock through some dead-end walls to create loops.
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const w = walls[idx(cols, x, y)];
      const open = DIRS.filter((d) => !(w & d.bit)).length;
      if (open === 1 && rng() < braid * 4) {
        const closed = DIRS.filter((d) => {
          const nx = x + d.dx, ny = y + d.dy;
          return (w & d.bit) && nx >= 0 && ny >= 0 && nx < cols && ny < rows;
        });
        if (closed.length) {
          const d = closed[Math.floor(rng() * closed.length)];
          walls[idx(cols, x, y)] &= ~d.bit;
          walls[idx(cols, x + d.dx, y + d.dy)] &= ~d.opp;
        }
      }
    }
  }
  return walls;
}

// Breadth-first distances / parent map from a cell. `blocked` is an optional
// Set of "x,y" cells treated as impassable (the locked gate).
export function bfs(maze, sx, sy, blocked) {
  const { cols, rows, walls } = maze;
  const dist = new Int32Array(cols * rows).fill(-1);
  const parent = new Int32Array(cols * rows).fill(-1);
  const queue = [idx(cols, sx, sy)];
  dist[queue[0]] = 0;
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head];
    const x = cur % cols, y = Math.floor(cur / cols);
    for (const d of DIRS) {
      if (walls[cur] & d.bit) continue;
      const nx = x + d.dx, ny = y + d.dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const ni = idx(cols, nx, ny);
      if (dist[ni] !== -1) continue;
      if (blocked && blocked.has(nx + ',' + ny)) continue;
      dist[ni] = dist[cur] + 1;
      parent[ni] = cur;
      queue.push(ni);
    }
  }
  return { dist, parent };
}

export function pathBetween(maze, sx, sy, tx, ty, blocked) {
  const { cols } = maze;
  const { dist, parent } = bfs(maze, sx, sy, blocked);
  const target = idx(cols, tx, ty);
  if (dist[target] < 0) return null;
  const path = [];
  for (let cur = target; cur !== -1; cur = parent[cur]) {
    path.push({ x: cur % cols, y: Math.floor(cur / cols) });
  }
  return path.reverse();
}

// Build one playable level: start bottom-left, exit at the farthest cell,
// shards tucked into dead ends, an optional brass key + locked gate on the
// solution route (key always reachable before the gate), shade patrols.
export function buildLevel(def, seedOverride) {
  const seed = seedOverride ?? def.seed;
  const walls = generateMaze(def.cols, def.rows, seed, def.braid);
  const maze = { cols: def.cols, rows: def.rows, walls, seed };
  const start = { x: 0, y: def.rows - 1 };
  const { dist } = bfs(maze, start.x, start.y);
  let exit = { x: def.cols - 1, y: 0 }, best = -1;
  for (let y = 0; y < def.rows; y++) {
    for (let x = 0; x < def.cols; x++) {
      const d = dist[idx(def.cols, x, y)];
      if (d > best) { best = d; exit = { x, y }; }
    }
  }
  const solution = pathBetween(maze, start.x, start.y, exit.x, exit.y);
  const rng = makeRng(seed * 7919 + 13);
  const deadEnds = [];
  for (let y = 0; y < def.rows; y++) {
    for (let x = 0; x < def.cols; x++) {
      const open = DIRS.filter((d) => !(walls[idx(def.cols, x, y)] & d.bit)).length;
      if (open === 1 && !(x === start.x && y === start.y) && !(x === exit.x && y === exit.y)) {
        deadEnds.push({ x, y, d: dist[idx(def.cols, x, y)] });
      }
    }
  }
  deadEnds.sort((a, b) => b.d - a.d);
  const onSolution = new Set(solution.map((c) => c.x + ',' + c.y));

  let gate = null, key = null;
  if (def.gate && solution.length > 14) {
    // The gate must truly bar the route: a solution cell whose removal
    // disconnects start from exit (braided loops must not bypass it),
    // chosen near the 62% mark of the route.
    const ideal = Math.floor(solution.length * 0.62);
    const order = solution
      .map((cell, i) => ({ cell, i }))
      .filter(({ i }) => i > 6 && i < solution.length - 4)
      .sort((a, b) => Math.abs(a.i - ideal) - Math.abs(b.i - ideal));
    for (const { cell } of order) {
      const blocked = new Set([cell.x + ',' + cell.y]);
      const reach = bfs(maze, start.x, start.y, blocked).dist;
      if (reach[idx(def.cols, exit.x, exit.y)] !== -1) continue; // bypass exists
      // Key: a dead end reachable without crossing the gate, far from start.
      const candidates = deadEnds.filter((c) => reach[idx(def.cols, c.x, c.y)] > 4);
      if (!candidates.length) continue;
      gate = { x: cell.x, y: cell.y, open: false };
      const pick = candidates[Math.floor(rng() * Math.min(4, candidates.length))];
      key = { x: pick.x, y: pick.y, taken: false };
      break;
    }
    // No cut cell (rare, heavily braided): ship without a gate rather than
    // a gate that can be walked around or a level that cannot be solved.
  }

  const shards = [];
  const used = new Set([start.x + ',' + start.y, exit.x + ',' + exit.y]);
  if (key) used.add(key.x + ',' + key.y);
  if (gate) used.add(gate.x + ',' + gate.y);
  for (const c of deadEnds) {
    if (shards.length >= def.shards) break;
    const k = c.x + ',' + c.y;
    if (used.has(k)) continue;
    // Spread shards out: skip any too close to one already placed.
    if (shards.some((s) => Math.abs(s.x - c.x) + Math.abs(s.y - c.y) < 5)) continue;
    shards.push({ x: c.x, y: c.y, taken: false });
    used.add(k);
  }
  // Top up from far cells if dead ends ran short.
  let guard = 0;
  while (shards.length < def.shards && guard++ < 500) {
    const x = Math.floor(rng() * def.cols), y = Math.floor(rng() * def.rows);
    const k = x + ',' + y;
    if (used.has(k) || dist[idx(def.cols, x, y)] < 8) continue;
    shards.push({ x, y, taken: false });
    used.add(k);
  }

  // Shades patrol between two cells on/near the solution route.
  const shades = [];
  for (let i = 0; i < def.shades; i++) {
    const a = solution[Math.floor(solution.length * (0.3 + 0.55 * (def.shades === 1 ? 0.5 : i / (def.shades - 1))))];
    const near = solution[Math.min(solution.length - 1, solution.indexOf(a) + 6)];
    shades.push({ ax: a.x, ay: a.y, bx: near.x, by: near.y, phase: rng() });
  }

  return {
    def, maze, start, exit, solution, solutionLen: solution.length,
    shards, key, gate, shades,
    torches: pickTorches(maze, rng),
    onSolution,
  };
}

function pickTorches(maze, rng) {
  const torches = [];
  for (let y = 0; y < maze.rows; y++) {
    for (let x = 0; x < maze.cols; x++) {
      if (hash2(x, y, maze.seed ^ 0x70c4) < 0.055) {
        torches.push({ x, y, phase: rng() * Math.PI * 2 });
      }
    }
  }
  return torches;
}

export function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return String(m).padStart(2, '0') + ':' + s.toFixed(1).padStart(4, '0');
}
