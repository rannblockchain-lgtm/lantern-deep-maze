// Lantern Deep — boot, game loop, and wiring.
// main owns the *session*: which level is live, which overlay is showing,
// how the glide animation advances, and how input events become moves.
// Rules live in state.js, drawing in render.js, devices in input.js.

import { sound } from "./audio.js";
import {
  DASH_SPEED,
  DEFAULT_DIFFICULTY,
  formatTime,
  HINT_DURATION_MS,
  MOVE_SPEED,
  STAMINA_DRAIN_PER_SECOND,
  STAMINA_MAX,
  STAMINA_REGEN_PER_SECOND,
} from "./config.js";
import { Input } from "./input.js";
import { bfsDistances, bfsPath, pathToSteps } from "./maze.js";
import { Renderer } from "./render.js";
import { buildShotState, parseShotRequest } from "./shots.js";
import {
  createGame,
  exploredPercent,
  gateUnlocked,
  hintTarget,
  isExplored,
  shardsCollected,
  tryMove,
} from "./state.js";

const elements = {
  canvas: document.getElementById("maze-canvas"),
  minimap: document.getElementById("minimap-canvas"),
  level: document.getElementById("hud-level"),
  time: document.getElementById("hud-time"),
  moves: document.getElementById("hud-moves"),
  explored: document.getElementById("hud-explored"),
  shards: document.getElementById("hud-shards"),
  shardPips: document.getElementById("shard-pips"),
  gateState: document.getElementById("gate-state"),
  objective: document.getElementById("objective"),
  staminaFill: document.getElementById("stamina-fill"),
  hints: document.getElementById("hud-hints"),
  message: document.getElementById("message"),
  startOverlay: document.getElementById("start-overlay"),
  winOverlay: document.getElementById("win-overlay"),
  pauseOverlay: document.getElementById("pause-overlay"),
  startButton: document.getElementById("start-button"),
  nextButton: document.getElementById("next-button"),
  replayButton: document.getElementById("replay-button"),
  resumeButton: document.getElementById("resume-button"),
  restartButton: document.getElementById("restart-button"),
  hintButton: document.getElementById("hint-button"),
  soundButton: document.getElementById("sound-button"),
  pauseButton: document.getElementById("pause-button"),
  difficultyChips: [...document.querySelectorAll("[data-difficulty]")],
  winEyebrow: document.getElementById("win-eyebrow"),
  winTitle: document.getElementById("win-title"),
  winStars: document.getElementById("win-stars"),
  winTime: document.getElementById("win-time"),
  winMoves: document.getElementById("win-moves"),
  winExplored: document.getElementById("win-explored"),
  winScore: document.getElementById("win-score"),
};

const renderer = new Renderer({
  canvas: elements.canvas,
  minimap: elements.minimap,
  elements,
});

let difficulty = DEFAULT_DIFFICULTY;
let seed = Math.floor(Math.random() * 1_000_000) + 1;
let state = createGame({ level: 1, difficulty, seed });

// Screenshot / demo mode replaces the opening state wholesale and freezes
// the clock, so the frame is stable whenever it is captured.
const shot = buildShotState(parseShotRequest(window.location.search));
if (shot) {
  state = shot.state;
  difficulty = state.difficulty;
  seed = state.seed;
  selectDifficultyChip(difficulty);
  // Exactly one overlay per shot: the start overlay is visible in the
  // markup by default, so clear all three before showing the wanted one.
  hideAllOverlays();
  if (shot.overlay === "win") showWinOverlay();
  if (shot.overlay === "start") elements.startOverlay.classList.remove("is-hidden");
}

// ---------- session flow ----------

function hideAllOverlays() {
  elements.startOverlay.classList.add("is-hidden");
  elements.winOverlay.classList.add("is-hidden");
  elements.pauseOverlay.classList.add("is-hidden");
}

function selectDifficultyChip(id) {
  for (const chip of elements.difficultyChips) {
    chip.classList.toggle("is-selected", chip.dataset.difficulty === id);
  }
}

function startLevel(level, { freshSeed = false } = {}) {
  if (freshSeed) seed = Math.floor(Math.random() * 1_000_000) + 1;
  state = createGame({ level, difficulty, seed });
  state.status = "playing";
  state.message =
    level === 1
      ? "Follow the lantern light. Cyan shards unlock the coral gate."
      : `Level ${level}. The hedge grows taller here.`;
  hideAllOverlays();
  input.clearHeld();
}

function restartLevel() {
  // Same seed, same maze — a restart is a second attempt, not a reroll.
  const level = state.level;
  state = createGame({ level, difficulty, seed });
  state.status = "playing";
  state.message = "Back at the stone. The maze remembers; now you do too.";
  hideAllOverlays();
  input.clearHeld();
}

function showWinOverlay() {
  const result = state.result;
  elements.winEyebrow.textContent =
    state.level === 1 ? "The gate swings open" : `Level ${state.level} cleared`;
  elements.winTitle.textContent = "Level complete";
  elements.winStars.innerHTML = "";
  for (let i = 1; i <= 3; i += 1) {
    const star = document.createElement("span");
    star.className = i <= (result?.stars ?? 1) ? "star is-lit" : "star";
    star.textContent = "★";
    elements.winStars.appendChild(star);
  }
  elements.winStars.setAttribute("aria-label", `${result?.stars ?? 1} of 3 stars`);
  elements.winTime.textContent = formatTime(state.timeMs);
  elements.winMoves.textContent = String(state.moves);
  elements.winExplored.textContent = `${exploredPercent(state)}%`;
  elements.winScore.textContent = String(result?.score ?? 0);
  // One overlay at a time — never let the start (or pause) panel ghost
  // through behind the win panel.
  elements.startOverlay.classList.add("is-hidden");
  elements.pauseOverlay.classList.add("is-hidden");
  elements.winOverlay.classList.remove("is-hidden");
}

function togglePause() {
  if (state.status === "playing") {
    state.status = "paused";
    elements.startOverlay.classList.add("is-hidden");
    elements.winOverlay.classList.add("is-hidden");
    elements.pauseOverlay.classList.remove("is-hidden");
  } else if (state.status === "paused") {
    state.status = "playing";
    elements.pauseOverlay.classList.add("is-hidden");
  }
}

// ---------- movement ----------

function attemptMove(dx, dy) {
  if (state.status !== "playing") return;
  const event = tryMove(state, dx, dy, performance.now());
  switch (event.type) {
    case "blocked":
      sound.bump();
      break;
    case "locked-gate":
      sound.lockedGate();
      state.message = `The gate is barred. ${event.total - event.collected} shard${
        event.total - event.collected === 1 ? "" : "s"
      } still glow in the dark.`;
      state.pathQueue = [];
      break;
    case "shard":
      sound.shard(event.collected);
      state.message = `Shard ${event.collected} of ${event.total}. The lantern burns a little brighter.`;
      break;
    case "unlock":
      sound.unlock();
      state.message = "The last shard clicks home. Somewhere, the gate swings open — follow the gold.";
      break;
    case "win":
      sound.win();
      state.message = "Out. The night air has never tasted better.";
      // Let the glide finish before the panel arrives.
      window.setTimeout(showWinOverlay, 450);
      break;
    case "step":
      sound.step();
      break;
    default:
      break;
  }
}

function playerSettled() {
  return (
    Math.abs(state.player.px - state.player.x) < 0.02 &&
    Math.abs(state.player.py - state.player.y) < 0.02
  );
}

function useHint() {
  if (state.status !== "playing") return;
  if (state.hintsLeft <= 0) {
    state.message = "No hints left. Trust the map you have made.";
    sound.bump();
    return;
  }
  const distances = bfsDistances(state.maze, state.player);
  const target = hintTarget(state, distances);
  state.hintsLeft -= 1;
  state.hint = { x: target.x, y: target.y, untilMs: performance.now() + HINT_DURATION_MS };
  state.message =
    target.kind === "gate"
      ? "The compass needle settles on the open gate."
      : "The compass needle trembles toward a shard.";
  sound.hint();
}

function walkToCell(cellX, cellY) {
  if (state.status !== "playing") return;
  if (cellX < 0 || cellY < 0 || cellX >= state.maze.width || cellY >= state.maze.height) return;
  if (!isExplored(state, cellX, cellY)) {
    state.message = "That ground is still dark. Walk it first, then the map will remember.";
    return;
  }
  const path = bfsPath(state.maze, state.player, { x: cellX, y: cellY }, (x, y) =>
    isExplored(state, x, y),
  );
  if (!path || path.length < 2) return;
  state.pathQueue = pathToSteps(path);
}

function updateSoundButton() {
  elements.soundButton.textContent = sound.muted ? "Sound off" : "Sound on";
  elements.soundButton.setAttribute("aria-pressed", String(sound.muted));
}

// ---------- input wiring ----------

const input = new Input(elements.canvas, {
  onDirection(dx, dy) {
    state.pathQueue = [];
    if (playerSettled()) attemptMove(dx, dy);
  },
  onSwipe(dx, dy) {
    state.pathQueue = [];
    if (playerSettled()) attemptMove(dx, dy);
  },
  onCellClick(clientX, clientY) {
    const cell = renderer.cellFromPoint(clientX, clientY);
    walkToCell(cell.x, cell.y);
  },
  onAction(action) {
    if (action === "hint") useHint();
    if (action === "restart" && state.status !== "ready") restartLevel();
    if (action === "pause") togglePause();
    if (action === "mute") {
      sound.toggleMuted();
      updateSoundButton();
    }
    if (action === "confirm") {
      if (state.status === "ready") startLevel(1);
      else if (state.status === "won") startLevel(state.level + 1, { freshSeed: true });
      else if (state.status === "paused") togglePause();
    }
  },
});

for (const chip of elements.difficultyChips) {
  chip.addEventListener("click", () => {
    difficulty = chip.dataset.difficulty;
    selectDifficultyChip(difficulty);
    sound.click();
    // Rebuild the preview maze behind the panel at the new size.
    if (state.status === "ready") {
      state = createGame({ level: 1, difficulty, seed });
    }
  });
}

elements.startButton.addEventListener("click", () => {
  sound.click();
  startLevel(1);
});
elements.nextButton.addEventListener("click", () => {
  sound.click();
  startLevel(state.level + 1, { freshSeed: true });
});
elements.replayButton.addEventListener("click", () => {
  sound.click();
  restartLevel();
});
elements.resumeButton.addEventListener("click", togglePause);
elements.restartButton.addEventListener("click", () => {
  if (state.status !== "ready") restartLevel();
});
elements.hintButton.addEventListener("click", useHint);
elements.pauseButton.addEventListener("click", togglePause);
elements.soundButton.addEventListener("click", () => {
  sound.toggleMuted();
  updateSoundButton();
  if (!sound.muted) sound.click();
});

// ---------- game loop ----------

let lastFrameAt = performance.now();

function frame(nowMs) {
  const dtSeconds = Math.min(0.05, (nowMs - lastFrameAt) / 1000);
  lastFrameAt = nowMs;

  if (state.status === "playing") {
    if (!state.frozen) state.timeMs += dtSeconds * 1000;

    const wantsDash = input.dashHeld && state.stamina > 1 && !playerSettled();
    state.dashing = wantsDash;
    if (wantsDash) {
      state.stamina = Math.max(0, state.stamina - STAMINA_DRAIN_PER_SECOND * dtSeconds);
    } else {
      state.stamina = Math.min(STAMINA_MAX, state.stamina + STAMINA_REGEN_PER_SECOND * dtSeconds);
    }

    // Glide the render position toward the logical cell.
    const speed = (state.dashing ? DASH_SPEED : MOVE_SPEED) * dtSeconds;
    state.player.px = approach(state.player.px, state.player.x, speed);
    state.player.py = approach(state.player.py, state.player.y, speed);

    if (playerSettled()) {
      state.player.px = state.player.x;
      state.player.py = state.player.y;
      if (state.pathQueue.length > 0) {
        const step = state.pathQueue.shift();
        attemptMove(step.dx, step.dy);
      } else {
        const held = input.heldDirection();
        if (held) attemptMove(held.dx, held.dy);
      }
    }
  }

  renderer.draw(state, state.frozen ? 1200 : nowMs);
  window.requestAnimationFrame(frame);
}

function approach(value, target, maxDelta) {
  if (value < target) return Math.min(target, value + maxDelta);
  return Math.max(target, value - maxDelta);
}

updateSoundButton();
renderer.draw(state, 1200);
window.requestAnimationFrame(frame);

// A tiny handle for debugging and automated checks; harmless in play.
window.lanternDeep = {
  get state() {
    return state;
  },
  shardsCollected: () => shardsCollected(state),
  gateUnlocked: () => gateUnlocked(state),
};
