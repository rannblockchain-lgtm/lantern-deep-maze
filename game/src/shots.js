// Lantern Deep — deterministic demo / screenshot states.
//
// Opening the game with ?shot=play&seed=7 (or start / win / deep) builds a
// fixed, honest mid-game moment: the player really walks the maze along
// BFS routes, collecting real shards, so explored ground, breadcrumbs,
// the minimap and the counters all agree with each other. The clock is
// frozen afterwards so a screenshot never catches a half-advanced second.

import { bfsDistances, bfsPath, cellKey, pathToSteps } from "./maze.js";
import {
  createGame,
  exploredPercent,
  scoreRun,
  shardsCollected,
  tryMove,
} from "./state.js";

export function parseShotRequest(search) {
  const params = new URLSearchParams(search);
  const shot = params.get("shot");
  if (!shot) return null;
  const seed = Number.parseInt(params.get("seed") ?? "7", 10);
  return {
    shot,
    seed: Number.isFinite(seed) ? seed : 7,
    difficulty: params.get("difficulty") ?? "standard",
  };
}

// Walk the player along the true shortest route to a cell, step by step,
// through the normal movement rules.
function walkTo(state, target) {
  const path = bfsPath(state.maze, state.player, target);
  if (!path) return false;
  for (const step of pathToSteps(path)) {
    const event = tryMove(state, step.dx, step.dy);
    if (event.type === "blocked" || event.type === "locked-gate") return false;
  }
  return true;
}

// Walk only part of the way toward a target — mid-journey is where a
// screenshot tells the best story.
function walkToward(state, target, fraction) {
  const path = bfsPath(state.maze, state.player, target);
  if (!path) return;
  const steps = pathToSteps(path);
  const take = Math.max(1, Math.floor(steps.length * fraction));
  for (const step of steps.slice(0, take)) {
    tryMove(state, step.dx, step.dy);
  }
}

// Real players backtrack. Pacing a short explored stretch tops the move
// counter up to a believable number without revealing new ground.
function paceUntil(state, targetMoves) {
  let guard = 0;
  while (state.moves < targetMoves && guard < 600) {
    guard += 1;
    const back = state.trail[state.trail.length - 2];
    if (!back) break;
    const event = tryMove(state, back.x - state.player.x, back.y - state.player.y);
    if (event.type === "blocked" || event.type === "locked-gate") break;
  }
}

function settle(state, { timeMs, message }) {
  state.timeMs = timeMs;
  state.frozen = true;
  state.player.px = state.player.x;
  state.player.py = state.player.y;
  state.bump = null;
  state.pathQueue = [];
  // The win was scored during the walk, before the clock was set;
  // rescore so stars and score match the displayed time.
  if (state.status === "won") state.result = scoreRun(state);
  if (message) state.message = message;
  return state;
}

function buildPlayShot(seed, difficulty) {
  const state = createGame({ level: 1, difficulty, seed });
  state.status = "playing";

  // Collect the two nearest shards in a sensible order, then head for
  // the third and stop partway — lantern lit, gate still locked, map
  // about half filled.
  const order = state.shards.slice();
  for (let i = 0; i < 2 && order.length > 0; i += 1) {
    sortByRoute(state, order);
    walkTo(state, order.shift());
  }
  const remaining = state.shards.find((shard) => !shard.taken);
  if (remaining) walkToward(state, remaining, 0.45);
  paceUntil(state, 87);

  return settle(state, {
    timeMs: 83_000,
    message: "Two shards warm in your pocket. One more, and the gate will open.",
  });
}

function buildStartShot(seed, difficulty) {
  const state = createGame({ level: 1, difficulty, seed });
  state.status = "ready";
  return settle(state, {
    timeMs: 0,
    message: "The hedge is quiet. Somewhere, a gate is waiting.",
  });
}

function buildWinShot(seed, difficulty) {
  const state = createGame({ level: 1, difficulty, seed });
  state.status = "playing";
  const order = state.shards.slice();
  while (order.length > 0) {
    sortByRoute(state, order);
    walkTo(state, order.shift());
  }
  walkTo(state, state.exit);
  // A clean walk: brisk but human timing, so the stars are earned.
  const timeMs = Math.round(state.moves * 1050);
  return settle(state, {
    timeMs,
    message: "Out. The night air has never tasted better.",
  });
}

function buildDeepShot(seed, difficulty) {
  const state = createGame({ level: 3, difficulty, seed });
  state.status = "playing";
  const order = state.shards.slice();
  for (let i = 0; i < 3 && order.length > 0; i += 1) {
    sortByRoute(state, order);
    walkTo(state, order.shift());
  }
  const remaining = state.shards.find((shard) => !shard.taken);
  if (remaining) walkToward(state, remaining, 0.4);
  paceUntil(state, 164);

  return settle(state, {
    timeMs: 227_000,
    message: "Deeper now. The hedge leans closer, and the light feels thinner.",
  });
}

// Nearest shard first, by true corridor distance — the order a player
// who reads the map would choose.
function sortByRoute(state, shards) {
  const distances = bfsDistances(state.maze, state.player);
  shards.sort(
    (a, b) =>
      (distances.get(cellKey(a.x, a.y)) ?? Infinity) -
      (distances.get(cellKey(b.x, b.y)) ?? Infinity),
  );
}

// Returns { state, overlay } or null when no shot was requested.
// overlay: "start" | "win" | "none"
export function buildShotState(request) {
  if (!request) return null;
  const { shot, seed, difficulty } = request;
  switch (shot) {
    case "play":
      return { state: buildPlayShot(seed, difficulty), overlay: "none" };
    case "start":
      return { state: buildStartShot(seed, difficulty), overlay: "start" };
    case "win":
      return { state: buildWinShot(seed, difficulty), overlay: "win" };
    case "deep":
      return { state: buildDeepShot(seed, difficulty), overlay: "none" };
    default:
      return null;
  }
}

// Small summary used by tests and the console, so a shot can be verified
// without opening a browser.
export function describeShot(state) {
  return {
    level: state.level,
    status: state.status,
    moves: state.moves,
    timeMs: state.timeMs,
    shards: `${shardsCollected(state)}/${state.shards.length}`,
    exploredPercent: exploredPercent(state),
    player: { x: state.player.x, y: state.player.y },
    stars: state.result?.stars ?? null,
  };
}
