// Lantern Deep — game state and rules.
// This module knows nothing about the DOM or canvas. It owns the truth:
// where the player is, what has been explored, whether the gate is open,
// and what a finished run is worth. Rendering only reads it.

import {
  levelSpec,
  PAR_MOVE_FACTOR,
  PAR_SECONDS_PER_STEP,
  STAMINA_MAX,
} from "./config.js";
import {
  canMove,
  cellKey,
  generateMaze,
  neighbours,
  placeObjectives,
  solutionLength,
} from "./maze.js";
import { hashSeed, Random } from "./random.js";

export function createGame({ level = 1, difficulty = "standard", seed = 1 } = {}) {
  const spec = levelSpec(level, difficulty);
  const mazeSeed = hashSeed("lantern-deep", seed, spec.level, spec.difficulty);
  const maze = generateMaze({
    width: spec.width,
    height: spec.height,
    seed: mazeSeed,
    braidChance: spec.braidChance,
  });

  const placementRandom = new Random(hashSeed(mazeSeed, "objectives"));
  const { start, exit, shards } = placeObjectives(maze, spec.shards, placementRandom);
  const parSteps = solutionLength(maze, start, shards, exit);

  const state = {
    level: spec.level,
    difficulty: spec.difficulty,
    seed,
    spec,
    maze,
    start,
    exit,
    shards: shards.map((shard) => ({ ...shard, taken: false })),
    player: {
      x: start.x,
      y: start.y,
      // Render position in cell units; glides toward x/y so movement
      // reads as walking rather than teleporting.
      px: start.x,
      py: start.y,
      facing: { dx: 1, dy: 0 },
    },
    status: "ready", // ready | playing | paused | won
    moves: 0,
    timeMs: 0,
    frozen: false, // screenshot mode: the clock must not advance
    explored: new Set(),
    lit: new Map(), // cellKey -> corridor distance from the lantern
    trail: [{ x: start.x, y: start.y }],
    pathQueue: [],
    hintsLeft: spec.hints,
    hint: null, // { x, y, untilMs }
    stamina: STAMINA_MAX,
    dashing: false,
    bump: null, // { dx, dy, untilMs } wall feedback
    message: "The hedge is quiet. Somewhere, a gate is waiting.",
    parSteps,
    parTimeMs: parSteps * PAR_SECONDS_PER_STEP * 1000,
    result: null,
  };

  updateExplored(state);
  return state;
}

export function shardsCollected(state) {
  return state.shards.filter((shard) => shard.taken).length;
}

export function gateUnlocked(state) {
  return shardsCollected(state) >= state.shards.length;
}

export function exploredPercent(state) {
  const total = state.maze.width * state.maze.height;
  return Math.round((state.explored.size / total) * 100);
}

export function isExplored(state, x, y) {
  return state.explored.has(cellKey(x, y));
}

// Lantern light travels down corridors, not through hedges: the lit set
// is every cell reachable within the fog radius in steps. Cells once lit
// stay on the map, dimmed, which is what makes backtracking feel like
// memory instead of luck — and the minimap fills corridor by corridor.
export function updateExplored(state) {
  const radius = state.spec.fogRadius;
  const lit = new Map([[cellKey(state.player.x, state.player.y), 0]]);
  const queue = [{ x: state.player.x, y: state.player.y, distance: 0 }];
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    if (current.distance + 1 > radius) continue;
    for (const next of neighbours(state.maze, current.x, current.y)) {
      const key = cellKey(next.x, next.y);
      if (!lit.has(key)) {
        lit.set(key, current.distance + 1);
        queue.push({ x: next.x, y: next.y, distance: current.distance + 1 });
      }
    }
  }
  state.lit = lit;
  for (const key of lit.keys()) state.explored.add(key);
}

// Attempt one step. Returns an event describing what happened so the
// caller can play sounds and set messages without re-deriving rules:
//   { type: "blocked" }                    hedge in the way
//   { type: "locked-gate" }                reached the gate too early
//   { type: "step" }                       plain move
//   { type: "shard", collected, total }    picked up a shard
//   { type: "unlock", collected, total }   final shard — gate opens
//   { type: "win" }                        stepped through the open gate
export function tryMove(state, dx, dy, nowMs = 0) {
  if (state.status !== "playing") return { type: "idle" };
  state.player.facing = { dx, dy };

  if (!canMove(state.maze, state.player.x, state.player.y, dx, dy)) {
    state.bump = { dx, dy, untilMs: nowMs + 180 };
    return { type: "blocked" };
  }

  const nextX = state.player.x + dx;
  const nextY = state.player.y + dy;

  if (nextX === state.exit.x && nextY === state.exit.y && !gateUnlocked(state)) {
    state.bump = { dx, dy, untilMs: nowMs + 260 };
    return {
      type: "locked-gate",
      collected: shardsCollected(state),
      total: state.shards.length,
    };
  }

  state.player.x = nextX;
  state.player.y = nextY;
  state.moves += 1;
  state.trail.push({ x: nextX, y: nextY });
  if (state.trail.length > 400) state.trail.splice(0, state.trail.length - 400);
  updateExplored(state);

  const shard = state.shards.find(
    (candidate) => !candidate.taken && candidate.x === nextX && candidate.y === nextY,
  );
  if (shard) {
    shard.taken = true;
    const collected = shardsCollected(state);
    if (gateUnlocked(state)) {
      return { type: "unlock", collected, total: state.shards.length };
    }
    return { type: "shard", collected, total: state.shards.length };
  }

  if (nextX === state.exit.x && nextY === state.exit.y) {
    state.status = "won";
    state.result = scoreRun(state);
    return { type: "win", result: state.result };
  }

  return { type: "step" };
}

// Score rewards a clean, quick walk and a well-mapped maze. Stars compare
// against par (the true solution length), with slack for honest detours.
export function scoreRun(state) {
  const seconds = state.timeMs / 1000;
  const explored = exploredPercent(state);
  const base = 1000 + state.level * 250;
  const timePenalty = Math.round(seconds * 2.2);
  const movePenalty = Math.max(0, state.moves - state.parSteps) * 3;
  const exploreBonus = explored * 2;
  const score = Math.max(50, base + exploreBonus - timePenalty - movePenalty);

  const moveRatio = state.moves / Math.max(1, state.parSteps * PAR_MOVE_FACTOR);
  const timeRatio = state.timeMs / Math.max(1, state.parTimeMs);
  const strain = Math.max(moveRatio, timeRatio);
  const stars = strain <= 0.72 ? 3 : strain <= 1.05 ? 2 : 1;

  return { score, stars, explored, seconds: Math.round(seconds) };
}

// Where a hint should point: the nearest remaining shard, or the gate
// once every shard is in hand.
export function hintTarget(state, distancesFromPlayer) {
  if (gateUnlocked(state)) return { ...state.exit, kind: "gate" };
  let best = null;
  let bestDistance = Infinity;
  for (const shard of state.shards) {
    if (shard.taken) continue;
    const distance = distancesFromPlayer.get(cellKey(shard.x, shard.y)) ?? Infinity;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = shard;
    }
  }
  return best ? { x: best.x, y: best.y, kind: "shard" } : { ...state.exit, kind: "gate" };
}

export function objectiveText(state) {
  const collected = shardsCollected(state);
  const total = state.shards.length;
  if (state.status === "won") return "Out. The night air has never tasted better.";
  if (gateUnlocked(state)) return "The gate is open — follow the gold light out.";
  const remaining = total - collected;
  return `Collect ${remaining} more shard${remaining === 1 ? "" : "s"} to unlock the exit gate.`;
}
