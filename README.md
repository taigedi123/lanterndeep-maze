# Lanterndeep — The Sunken Maze

[![make.fun · best-maze-game-20261212-1200](https://make.fun/badge/best-maze-game-20261212-1200.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![rank](https://make.fun/badge/best-maze-game-20261212-1200/taigedi123/lanterndeep-maze/rank.svg)](https://make.fun/bounty/best-maze-game-20261212-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)
[![reward](https://make.fun/badge/best-maze-game-20261212-1200/taigedi123/lanterndeep-maze/reward.svg)](https://make.fun/bounty/best-maze-game-20261212-1200?utm_source=github&utm_medium=readme&utm_campaign=best-maze-game-20261212-1200)

Entered in [Make the best maze game](https://make.fun/bounty/best-maze-game-20261212-1200) on make.fun.

Five sunken mazes. One small lantern. Every run timed and counted.

Carry your lantern through procedurally generated mazes that fill in on the
map as you walk. A beacon of light marks the way out. From the second maze a
locked brass gate bars the route and its key hides in a dead end; star shards
are tucked away for anyone willing to detour (−2 seconds each); patrolling
shades tax you +5 seconds if they brush past. Finish under par with every
shard for three stars.

## The five depths

1. **Verdant Hollow** — moss and torchlight, one shade.
2. **Ember Vault** — the first brass key and locked gate.
3. **Frost Reliquary** — ice-blue stone, four shards.
4. **Violet Deep** — three shades in the purple dark.
5. **The Gilded Heart** — the largest maze, four shades, five shards.

Each maze is generated from a seed (recursive backtracker with braided
loops), so **N** deals a fresh maze at the same depth. Progress, best times,
scores and stars persist in `localStorage`.

## Controls

- **WASD / arrow keys** — walk
- **Mouse click** — click any corridor and the keeper pathfinds there
  (dotted route shown)
- **SHIFT / SPACE** — dash (stamina bar in the HUD)
- **Right-click** — drop / remove an amber × marker (up to five, shown on
  the map)
- **R** restart · **N** new maze · **P / Esc** pause · **M** mute

The HUD always shows the run's **time** (with par), **steps counted**,
shards, key state, dash stamina, and the **map filling in** with your
explored percentage. The exit is marked three ways: its light beacon in the
maze, a gold star on the map, and an edge arrow when it is off-screen.

## Running it

Static files, no build step, no network. Serve `game/` with any static
server, e.g. `node serve.ts` then open <http://localhost:8080>, or open
`game/index.html` directly in a desktop browser.

All art is drawn in code on a canvas; all sound (pad chords, footsteps,
chimes, the gate) is synthesized live with WebAudio. No assets, no
libraries, no fonts fetched.

## Layout

- `game/index.html` — page shell
- `game/src/maze.js` — seeded generation, BFS pathfinding, level/theme data
  (pure logic, unit-tested under Node: every level × 30 seeds solvable, key
  always reachable before its gate)
- `game/src/main.js` — game state, input, rendering, HUD/minimap, screens;
  `?shot=cover|play|deep|win` poses the screenshot scenes, `?test=1` runs a
  headless self-test (fetch key → open gate → reach exit by click-path)
- `game/src/audio.js` — synthesized sound bank
- `main.ts` — hand-in: copies `game/` + `screenshots/` to `/output` and
  writes `dossier.json` via the vendored kit library
- `screenshots/` — real browser renders of the game (first is the cover)

MIT licensed. Original game, art, names and sounds.
