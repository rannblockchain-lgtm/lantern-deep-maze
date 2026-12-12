// Lantern Deep — shared constants: palette, difficulties, level table.
// Everything visual or tunable lives here so the other modules stay honest
// about *what* they draw and only decide *how*.

export const PALETTE = {
  night: "#0b1026",
  nightDeep: "#070b1d",
  floorA: "#16204a",
  floorB: "#131c42",
  floorDimA: "#101736",
  floorDimB: "#0d1430",
  floorDark: "#090f27",
  hedge: "#2fae8f",
  hedgeLight: "#4cc9a6",
  hedgeDark: "#1d7a63",
  hedgeDim: "#1c5c4c",
  hedgeSilhouette: "#141f45",
  // Hedge depth ramp: shadowed under-body, body shades (picked per segment
  // so no two stretches of hedge are quite the same green), sunlit crest,
  // and the leaf flecks scattered over the top.
  hedgeShadow: "#0b3529",
  hedgeShades: ["#2fae8f", "#2ba583", "#36b697", "#27967c", "#31a88b"],
  hedgeCrest: "#83e6c6",
  hedgeLeaf: "#5fdcae",
  hedgeLeafDeep: "#1e7a5f",
  hedgeDimShades: ["#1c5c4c", "#1a5546", "#206452", "#18503f"],
  hedgeDimCrest: "#2f7d68",
  hedgeBerry: "#ffb0a3",
  floorWarm: "rgba(255, 190, 110, 0.13)",
  pathStroke: "rgba(255, 205, 140, 0.15)",
  pathDot: "rgba(255, 220, 165, 0.5)",
  grassLit: "#3f9d7c",
  grassDim: "#24584a",
  firefly: "#ffe9a3",
  stone: "#39436e",
  stoneLight: "#5d6ca6",
  stoneDeep: "#232c52",
  amber: "#ffb454",
  amberBright: "#ffd58a",
  amberDeep: "#f07f2e",
  coral: "#ff6b5e",
  coralDeep: "#d94a3e",
  gold: "#ffc93c",
  cyan: "#54e0e6",
  cyanBright: "#b8fbff",
  ink: "#eef1ff",
  inkSoft: "#aab4dd",
  breadcrumb: "rgba(255, 213, 138, 0.55)",
};

export const DIRECTIONS = [
  { name: "N", dx: 0, dy: -1, opposite: "S" },
  { name: "E", dx: 1, dy: 0, opposite: "W" },
  { name: "S", dx: 0, dy: 1, opposite: "N" },
  { name: "W", dx: -1, dy: 0, opposite: "E" },
];

export const DIRECTION_BY_NAME = Object.fromEntries(
  DIRECTIONS.map((dir) => [dir.name, dir]),
);

// Difficulty trades maze size against lantern reach. The shard count and
// hint allowance stay readable at every setting.
export const DIFFICULTIES = {
  gentle: {
    id: "gentle",
    label: "Gentle",
    sizeScale: 0.8,
    fogRadius: 3.9,
    hints: 4,
    braidChance: 0.48,
  },
  standard: {
    id: "standard",
    label: "Standard",
    sizeScale: 1,
    fogRadius: 3.2,
    hints: 3,
    braidChance: 0.36,
  },
  deep: {
    id: "deep",
    label: "Deep",
    sizeScale: 1.18,
    fogRadius: 2.65,
    hints: 3,
    braidChance: 0.24,
  },
};

export const DEFAULT_DIFFICULTY = "standard";

// The first three levels are hand-tuned; after that the maze keeps growing
// gently and the shard count climbs, so "next level" never runs out.
const LEVEL_TABLE = [
  { width: 15, height: 11, shards: 3 },
  { width: 19, height: 13, shards: 3 },
  { width: 23, height: 15, shards: 4 },
];

export function levelSpec(level, difficultyId = DEFAULT_DIFFICULTY) {
  const difficulty = DIFFICULTIES[difficultyId] ?? DIFFICULTIES[DEFAULT_DIFFICULTY];
  const safeLevel = Math.max(1, Math.floor(level) || 1);

  let base;
  if (safeLevel <= LEVEL_TABLE.length) {
    base = LEVEL_TABLE[safeLevel - 1];
  } else {
    const extra = safeLevel - LEVEL_TABLE.length;
    base = {
      width: Math.min(35, 23 + extra * 2),
      height: Math.min(25, 15 + extra * 2),
      shards: Math.min(6, 4 + Math.floor(extra / 2)),
    };
  }

  const width = clampOdd(Math.round(base.width * difficulty.sizeScale), 9, 41);
  const height = clampOdd(Math.round(base.height * difficulty.sizeScale), 7, 31);

  return {
    level: safeLevel,
    difficulty: difficulty.id,
    width,
    height,
    shards: base.shards,
    fogRadius: difficulty.fogRadius,
    hints: difficulty.hints,
    braidChance: difficulty.braidChance,
  };
}

function clampOdd(value, min, max) {
  const clamped = Math.max(min, Math.min(max, value));
  return clamped % 2 === 0 ? clamped + 1 : clamped;
}

// Movement feel: cells per second for the glide between cells.
export const MOVE_SPEED = 6.4;
export const DASH_SPEED = 11.5;
export const STAMINA_MAX = 100;
export const STAMINA_DRAIN_PER_SECOND = 42;
export const STAMINA_REGEN_PER_SECOND = 26;
export const HINT_DURATION_MS = 3200;

// Scoring: a generous par derived from the true solution length, so three
// stars means "walked it cleanly", not "memorised the maze".
export const PAR_SECONDS_PER_STEP = 1.55;
export const PAR_MOVE_FACTOR = 1.9;

export function formatTime(totalMs) {
  const totalSeconds = Math.max(0, Math.floor(totalMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
