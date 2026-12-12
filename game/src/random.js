// Lantern Deep — deterministic randomness.
// Every maze comes from a seed, so a level can be replayed, shared, or
// reproduced exactly for a screenshot. mulberry32 is small, fast, and has
// more than enough quality for hedge placement.

export function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fold level / difficulty / a player-facing seed into one 32-bit stream seed,
// so "seed 7, level 2" is a different maze from "seed 7, level 1".
export function hashSeed(...parts) {
  let hash = 0x811c9dc5;
  const text = parts.join(":");
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export class Random {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.nextFloat = mulberry32(this.seed);
  }

  float() {
    return this.nextFloat();
  }

  // Inclusive on both ends.
  int(min, max) {
    return min + Math.floor(this.float() * (max - min + 1));
  }

  chance(probability) {
    return this.float() < probability;
  }

  pick(items) {
    if (items.length === 0) return undefined;
    return items[Math.floor(this.float() * items.length)];
  }

  shuffle(items) {
    const copy = items.slice();
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.float() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }
}

// A stable per-cell hash for decoration (hedge texture, floor flecks).
// Same cell, same flecks, every frame — no shimmering.
export function cellHash(x, y, salt = 0) {
  let h = Math.imul(x + 1, 0x9e3779b1) ^ Math.imul(y + 1, 0x85ebca6b) ^ salt;
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
