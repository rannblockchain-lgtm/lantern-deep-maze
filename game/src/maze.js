// Lantern Deep — maze generation and pathfinding.
//
// The maze is a grid of cells, each with four walls. Generation is an
// iterative recursive-backtracker (a perfect maze: exactly one route
// between any two cells), then "braiding" knocks through some dead ends
// so the player gets loops to escape down instead of only cul-de-sacs.
// Placement of the gate and shards is driven by BFS distance from the
// start, so objectives are always a real walk away — never next door.

import { DIRECTIONS, DIRECTION_BY_NAME } from "./config.js";
import { Random } from "./random.js";

export function cellKey(x, y) {
  return `${x},${y}`;
}

export function parseKey(key) {
  const [x, y] = key.split(",").map(Number);
  return { x, y };
}

function makeCell(x, y) {
  return {
    x,
    y,
    walls: { N: true, E: true, S: true, W: true },
  };
}

export function generateMaze({ width, height, seed, braidChance }) {
  const random = new Random(seed);
  const cells = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      cells.push(makeCell(x, y));
    }
  }

  const maze = { width, height, cells, seed };
  carvePassages(maze, random);
  braidDeadEnds(maze, random, braidChance);
  return maze;
}

export function cellAt(maze, x, y) {
  if (x < 0 || y < 0 || x >= maze.width || y >= maze.height) return null;
  return maze.cells[y * maze.width + x];
}

function carvePassages(maze, random) {
  const visited = new Set();
  const start = cellAt(maze, 0, maze.height - 1);
  const stack = [start];
  visited.add(cellKey(start.x, start.y));

  while (stack.length > 0) {
    const current = stack[stack.length - 1];
    const options = [];
    for (const dir of DIRECTIONS) {
      const next = cellAt(maze, current.x + dir.dx, current.y + dir.dy);
      if (next && !visited.has(cellKey(next.x, next.y))) {
        options.push({ dir, next });
      }
    }

    if (options.length === 0) {
      stack.pop();
      continue;
    }

    const { dir, next } = random.pick(options);
    current.walls[dir.name] = false;
    next.walls[dir.opposite] = false;
    visited.add(cellKey(next.x, next.y));
    stack.push(next);
  }
}

// Opening a wall at a dead end turns a trap into a loop. Only interior
// walls are candidates, so the outer hedge always stays closed.
function braidDeadEnds(maze, random, braidChance) {
  for (const cell of maze.cells) {
    if (!isDeadEnd(cell) || !random.chance(braidChance)) continue;

    const closed = DIRECTIONS.filter((dir) => {
      if (!cell.walls[dir.name]) return false;
      return cellAt(maze, cell.x + dir.dx, cell.y + dir.dy) !== null;
    });
    if (closed.length === 0) continue;

    const dir = random.pick(closed);
    const neighbour = cellAt(maze, cell.x + dir.dx, cell.y + dir.dy);
    cell.walls[dir.name] = false;
    neighbour.walls[dir.opposite] = false;
  }
}

export function openDirections(maze, cell) {
  return DIRECTIONS.filter((dir) => !cell.walls[dir.name]);
}

export function isDeadEnd(cell) {
  return DIRECTIONS.filter((dir) => !cell.walls[dir.name]).length === 1;
}

export function canMove(maze, x, y, dx, dy) {
  const cell = cellAt(maze, x, y);
  if (!cell) return false;
  const dir = DIRECTIONS.find((d) => d.dx === dx && d.dy === dy);
  if (!dir || cell.walls[dir.name]) return false;
  return cellAt(maze, x + dx, y + dy) !== null;
}

export function neighbours(maze, x, y) {
  const cell = cellAt(maze, x, y);
  if (!cell) return [];
  const result = [];
  for (const dir of DIRECTIONS) {
    if (cell.walls[dir.name]) continue;
    const next = cellAt(maze, x + dir.dx, y + dir.dy);
    if (next) result.push({ x: next.x, y: next.y, dx: dir.dx, dy: dir.dy });
  }
  return result;
}

// Breadth-first distances from a cell, following open passages only.
// Returns a Map of "x,y" -> step count.
export function bfsDistances(maze, from) {
  const distances = new Map([[cellKey(from.x, from.y), 0]]);
  const queue = [{ x: from.x, y: from.y }];
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    const base = distances.get(cellKey(current.x, current.y));
    for (const next of neighbours(maze, current.x, current.y)) {
      const key = cellKey(next.x, next.y);
      if (!distances.has(key)) {
        distances.set(key, base + 1);
        queue.push(next);
      }
    }
  }
  return distances;
}

// Shortest path as a list of cells (including both ends), or null.
// `passable(x, y)` can restrict the walk — click-to-move uses it to stay
// inside explored ground, so the map never gives away unseen shortcuts.
export function bfsPath(maze, from, to, passable = null) {
  if (from.x === to.x && from.y === to.y) return [{ x: from.x, y: from.y }];

  const cameFrom = new Map();
  const seen = new Set([cellKey(from.x, from.y)]);
  const queue = [{ x: from.x, y: from.y }];

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (const next of neighbours(maze, current.x, current.y)) {
      const key = cellKey(next.x, next.y);
      if (seen.has(key)) continue;
      if (passable && !passable(next.x, next.y)) continue;
      seen.add(key);
      cameFrom.set(key, current);
      if (next.x === to.x && next.y === to.y) {
        return rebuildPath(cameFrom, from, to);
      }
      queue.push(next);
    }
  }
  return null;
}

function rebuildPath(cameFrom, from, to) {
  const path = [{ x: to.x, y: to.y }];
  let cursor = { x: to.x, y: to.y };
  while (!(cursor.x === from.x && cursor.y === from.y)) {
    cursor = cameFrom.get(cellKey(cursor.x, cursor.y));
    path.push({ x: cursor.x, y: cursor.y });
  }
  return path.reverse();
}

// Turn a cell path into unit steps the movement code can consume.
export function pathToSteps(path) {
  const steps = [];
  for (let i = 1; i < path.length; i += 1) {
    steps.push({
      dx: path[i].x - path[i - 1].x,
      dy: path[i].y - path[i - 1].y,
    });
  }
  return steps;
}

// Decide where the player starts, where the gate stands, and where the
// shards hide. Start is the bottom-left corner; the gate is the farthest
// reachable cell; shards sit in dead ends at staggered depths — one
// reachable early, the rest deeper — spaced apart so collecting them
// means genuinely crossing the maze without endless backtracking.
export function placeObjectives(maze, shardCount, random) {
  const start = { x: 0, y: maze.height - 1 };
  const distances = bfsDistances(maze, start);

  let exit = start;
  let bestDistance = -1;
  for (const cell of maze.cells) {
    const distance = distances.get(cellKey(cell.x, cell.y)) ?? 0;
    // A whisper of randomness among near-farthest cells keeps the gate
    // from always sitting in the same corner.
    const score = distance + random.float() * 2;
    if (score > bestDistance && !(cell.x === start.x && cell.y === start.y)) {
      bestDistance = score;
      exit = { x: cell.x, y: cell.y };
    }
  }

  const minShardDistance = Math.max(6, Math.floor((maze.width + maze.height) / 3));
  const candidates = maze.cells
    .filter((cell) => {
      if (cell.x === start.x && cell.y === start.y) return false;
      if (cell.x === exit.x && cell.y === exit.y) return false;
      return (distances.get(cellKey(cell.x, cell.y)) ?? 0) >= minShardDistance;
    })
    .map((cell) => ({
      x: cell.x,
      y: cell.y,
      distance: distances.get(cellKey(cell.x, cell.y)) ?? 0,
      deadEnd: isDeadEnd(cell),
      jitter: random.float(),
    }));

  const maxDistance = Math.max(...distances.values(), 1);
  const shards = [];
  const minSpacing = Math.max(4, Math.floor(maze.width / 3));
  const isSpaced = (candidate) =>
    shards.every(
      (shard) =>
        Math.abs(shard.x - candidate.x) + Math.abs(shard.y - candidate.y) >= minSpacing,
    );
  const isUnused = (candidate) =>
    !shards.some((shard) => shard.x === candidate.x && shard.y === candidate.y);

  // One shard per depth band, nearest band first: roughly 35%, 60%, 85%
  // of the way to the farthest cell for a three-shard level.
  for (let slot = 0; slot < shardCount; slot += 1) {
    const fraction = shardCount === 1 ? 0.6 : 0.35 + (0.52 * slot) / (shardCount - 1);
    const targetDistance = maxDistance * fraction;
    const ranked = candidates
      .filter(isUnused)
      .map((candidate) => ({
        candidate,
        score:
          Math.abs(candidate.distance - targetDistance) -
          (candidate.deadEnd ? 7 : 0) +
          candidate.jitter * 5,
      }))
      .sort((a, b) => a.score - b.score);
    const chosen =
      ranked.find(({ candidate }) => isSpaced(candidate))?.candidate ??
      ranked[0]?.candidate;
    if (chosen) shards.push({ x: chosen.x, y: chosen.y });
  }

  return { start, exit, shards, distances };
}

// The honest solution length: start -> every shard (greedy nearest order)
// -> gate. Used for par time and star ratings.
export function solutionLength(maze, start, shards, exit) {
  let total = 0;
  let cursor = start;
  const remaining = shards.slice();
  while (remaining.length > 0) {
    const distances = bfsDistances(maze, cursor);
    remaining.sort(
      (a, b) =>
        (distances.get(cellKey(a.x, a.y)) ?? Infinity) -
        (distances.get(cellKey(b.x, b.y)) ?? Infinity),
    );
    const next = remaining.shift();
    total += distances.get(cellKey(next.x, next.y)) ?? 0;
    cursor = next;
  }
  const finalLeg = bfsDistances(maze, cursor);
  total += finalLeg.get(cellKey(exit.x, exit.y)) ?? 0;
  return total;
}

export { DIRECTION_BY_NAME };
