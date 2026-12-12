// Lantern Deep — canvas rendering and HUD updates.
//
// Three layers of knowledge are drawn for every cell:
//   lit        inside the lantern radius — full colour, warm light
//   remembered explored before, outside the light now — dim but readable
//   unknown    never seen — a faint hedge silhouette in the dark
// The minimap mirrors the same rule, so the map on the right is literally
// the player's memory filling in.

import { formatTime, PALETTE } from "./config.js";
import { cellKey } from "./maze.js";
import { cellHash } from "./random.js";
import {
  exploredPercent,
  gateUnlocked,
  isExplored,
  objectiveText,
  shardsCollected,
} from "./state.js";

export class Renderer {
  constructor({ canvas, minimap, elements }) {
    this.canvas = canvas;
    this.context = canvas.getContext("2d");
    this.minimap = minimap;
    this.minimapContext = minimap.getContext("2d");
    this.elements = elements;
    this.view = { ox: 0, oy: 0, cell: 32, width: 0, height: 0 };
    this.lastShardTotal = -1;
  }

  // Fit the canvas to its container at device resolution, then fit the
  // maze inside the canvas with a margin for the lantern glow.
  resize(state) {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.max(320, Math.floor(rect.width));
    const height = Math.max(320, Math.floor(rect.height));
    if (this.canvas.width !== width * dpr || this.canvas.height !== height * dpr) {
      this.canvas.width = width * dpr;
      this.canvas.height = height * dpr;
    }
    this.context.setTransform(dpr, 0, 0, dpr, 0, 0);

    const margin = 26;
    const cell = Math.floor(
      Math.min(
        (width - margin * 2) / state.maze.width,
        (height - margin * 2) / state.maze.height,
      ),
    );
    const mazeWidth = cell * state.maze.width;
    const mazeHeight = cell * state.maze.height;
    this.view = {
      ox: Math.round((width - mazeWidth) / 2),
      oy: Math.round((height - mazeHeight) / 2),
      cell,
      width,
      height,
    };

    const mapRect = this.minimap.getBoundingClientRect();
    const mapWidth = Math.max(160, Math.floor(mapRect.width));
    const mapHeight = Math.max(120, Math.floor(mapRect.height));
    if (this.minimap.width !== mapWidth * dpr || this.minimap.height !== mapHeight * dpr) {
      this.minimap.width = mapWidth * dpr;
      this.minimap.height = mapHeight * dpr;
    }
    this.minimapContext.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.mapSize = { width: mapWidth, height: mapHeight };
  }

  cellFromPoint(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = Math.floor((clientX - rect.left - this.view.ox) / this.view.cell);
    const y = Math.floor((clientY - rect.top - this.view.oy) / this.view.cell);
    return { x, y };
  }

  draw(state, nowMs) {
    this.resize(state);
    const ctx = this.context;
    const { width, height } = this.view;

    this.drawBackdrop(ctx, width, height, nowMs);
    this.drawFloors(ctx, state);
    this.drawTrail(ctx, state);
    this.drawShards(ctx, state, nowMs);
    this.drawExitGate(ctx, state, nowMs);
    this.drawHedges(ctx, state);
    this.drawHintArrow(ctx, state, nowMs);
    this.drawPlayer(ctx, state, nowMs);
    this.drawLanternLight(ctx, state);
    this.drawMinimap(state, nowMs);
    this.updateHud(state);
  }

  // ----- backdrop: night sky, faint stars, moonlit haze -----

  drawBackdrop(ctx, width, height, nowMs) {
    const gradient = ctx.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, "#101a42");
    gradient.addColorStop(0.55, PALETTE.night);
    gradient.addColorStop(1, PALETTE.nightDeep);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    ctx.save();
    for (let i = 0; i < 90; i += 1) {
      const x = cellHash(i, 7, 11) * width;
      const y = cellHash(i, 13, 23) * height;
      const twinkle = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(nowMs / 900 + i * 1.7));
      ctx.globalAlpha = twinkle * 0.5;
      ctx.fillStyle = "#dbe4ff";
      const size = cellHash(i, 3, 5) > 0.85 ? 2 : 1.2;
      ctx.fillRect(x, y, size, size);
    }
    ctx.restore();
  }

  // ----- floors, tinted by how well the player knows them -----

  cellLight(state, x, y) {
    const distance = state.lit.get(cellKey(x, y));
    if (distance === undefined) return 0;
    return 1 - (distance / (state.spec.fogRadius + 1)) * 0.45;
  }

  drawFloors(ctx, state) {
    const { ox, oy, cell } = this.view;
    for (const mazeCell of state.maze.cells) {
      const x = ox + mazeCell.x * cell;
      const y = oy + mazeCell.y * cell;
      const checker = (mazeCell.x + mazeCell.y) % 2 === 0;
      const light = this.cellLight(state, mazeCell.x, mazeCell.y);
      const known = isExplored(state, mazeCell.x, mazeCell.y);

      if (light > 0) {
        ctx.fillStyle = checker ? PALETTE.floorA : PALETTE.floorB;
      } else if (known) {
        ctx.fillStyle = checker ? PALETTE.floorDimA : PALETTE.floorDimB;
      } else {
        ctx.fillStyle = PALETTE.floorDark;
      }
      ctx.fillRect(x, y, cell, cell);

      // Scattered pebbles / fallen leaves, stable per cell.
      if (known) {
        ctx.save();
        ctx.globalAlpha = light > 0 ? 0.5 : 0.22;
        ctx.fillStyle = checker ? "#24316e" : "#1e2a63";
        for (let i = 0; i < 3; i += 1) {
          const fx = cellHash(mazeCell.x, mazeCell.y, 31 + i);
          const fy = cellHash(mazeCell.x, mazeCell.y, 47 + i);
          ctx.beginPath();
          ctx.arc(x + fx * cell, y + fy * cell, Math.max(1, cell * 0.035), 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    }

    // Start marker: a worn stone where the walk began.
    const sx = ox + (state.start.x + 0.5) * cell;
    const sy = oy + (state.start.y + 0.5) * cell;
    ctx.save();
    ctx.strokeStyle = "rgba(170, 180, 221, 0.5)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(sx, sy, cell * 0.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  drawTrail(ctx, state) {
    const { ox, oy, cell } = this.view;
    ctx.save();
    ctx.fillStyle = PALETTE.breadcrumb;
    const seen = new Set();
    for (const step of state.trail) {
      const key = cellKey(step.x, step.y);
      if (seen.has(key)) continue;
      seen.add(key);
      if (step.x === state.player.x && step.y === state.player.y) continue;
      ctx.beginPath();
      ctx.arc(
        ox + (step.x + 0.5) * cell,
        oy + (step.y + 0.5) * cell,
        Math.max(1.6, cell * 0.07),
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
  }

  // ----- hedges: thick rounded strokes with leafy texture -----

  drawHedges(ctx, state) {
    const { ox, oy, cell } = this.view;
    const thickness = Math.max(5, cell * 0.24);

    // Draw each wall once: north and west edges of every cell, plus the
    // south/east outer rim.
    const segments = [];
    for (const mazeCell of state.maze.cells) {
      const x = ox + mazeCell.x * cell;
      const y = oy + mazeCell.y * cell;
      if (mazeCell.walls.N) segments.push({ x1: x, y1: y, x2: x + cell, y2: y, cx: mazeCell.x, cy: mazeCell.y });
      if (mazeCell.walls.W) segments.push({ x1: x, y1: y, x2: x, y2: y + cell, cx: mazeCell.x, cy: mazeCell.y });
      if (mazeCell.y === state.maze.height - 1 && mazeCell.walls.S) {
        segments.push({ x1: x, y1: y + cell, x2: x + cell, y2: y + cell, cx: mazeCell.x, cy: mazeCell.y });
      }
      if (mazeCell.x === state.maze.width - 1 && mazeCell.walls.E) {
        segments.push({ x1: x + cell, y1: y, x2: x + cell, y2: y + cell, cx: mazeCell.x, cy: mazeCell.y });
      }
    }

    ctx.save();
    ctx.lineCap = "round";
    for (const segment of segments) {
      const light = this.cellLight(state, segment.cx, segment.cy);
      const known = isExplored(state, segment.cx, segment.cy);

      if (light > 0) {
        // Soft shadow first, then the hedge body, then a lit crest.
        ctx.strokeStyle = "rgba(3, 6, 20, 0.45)";
        ctx.lineWidth = thickness + 3;
        line(ctx, segment.x1, segment.y1 + 2, segment.x2, segment.y2 + 2);
        ctx.strokeStyle = PALETTE.hedge;
        ctx.lineWidth = thickness;
        line(ctx, segment.x1, segment.y1, segment.x2, segment.y2);
        ctx.strokeStyle = PALETTE.hedgeLight;
        ctx.lineWidth = Math.max(2, thickness * 0.38);
        line(ctx, segment.x1, segment.y1 - thickness * 0.16, segment.x2, segment.y2 - thickness * 0.16);
      } else if (known) {
        ctx.strokeStyle = PALETTE.hedgeDim;
        ctx.lineWidth = thickness * 0.92;
        line(ctx, segment.x1, segment.y1, segment.x2, segment.y2);
      } else {
        ctx.strokeStyle = PALETTE.hedgeSilhouette;
        ctx.lineWidth = thickness * 0.8;
        line(ctx, segment.x1, segment.y1, segment.x2, segment.y2);
      }
    }
    ctx.restore();
  }

  // ----- shards: floating cyan diamonds -----

  drawShards(ctx, state, nowMs) {
    const { ox, oy, cell } = this.view;
    for (const shard of state.shards) {
      if (shard.taken) continue;
      const known = isExplored(state, shard.x, shard.y);
      const light = this.cellLight(state, shard.x, shard.y);
      if (!known && light === 0) continue;

      const cx = ox + (shard.x + 0.5) * cell;
      const bob = Math.sin(nowMs / 420 + shard.x * 1.3 + shard.y) * cell * 0.05;
      const cy = oy + (shard.y + 0.5) * cell + bob;
      const size = cell * (light > 0 ? 0.3 : 0.24);

      ctx.save();
      ctx.globalAlpha = light > 0 ? 1 : 0.75;
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, cell * 0.85);
      glow.addColorStop(0, "rgba(84, 224, 230, 0.5)");
      glow.addColorStop(1, "rgba(84, 224, 230, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(cx - cell, cy - cell, cell * 2, cell * 2);

      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4 + Math.sin(nowMs / 700 + shard.x) * 0.12);
      ctx.fillStyle = PALETTE.cyan;
      roundedRect(ctx, -size / 2, -size / 2, size, size, size * 0.22);
      ctx.fill();
      ctx.fillStyle = PALETTE.cyanBright;
      roundedRect(ctx, -size / 4, -size / 4, size / 2, size / 2, size * 0.14);
      ctx.fill();
      ctx.restore();
    }
  }

  // ----- the exit gate: coral and barred, then gold and open -----

  drawExitGate(ctx, state, nowMs) {
    const { ox, oy, cell } = this.view;
    const unlocked = gateUnlocked(state);
    const known = isExplored(state, state.exit.x, state.exit.y);
    const light = this.cellLight(state, state.exit.x, state.exit.y);
    const cx = ox + (state.exit.x + 0.5) * cell;
    const cy = oy + (state.exit.y + 0.5) * cell;

    ctx.save();
    if (!known && light === 0) {
      // Even unseen, the gate leaks a whisper of light into the dark —
      // enough to wonder about, not enough to navigate by.
      const pulse = 0.1 + 0.05 * Math.sin(nowMs / 600);
      const whisper = ctx.createRadialGradient(cx, cy, 0, cx, cy, cell * 1.1);
      whisper.addColorStop(0, `rgba(255, 107, 94, ${pulse})`);
      whisper.addColorStop(1, "rgba(255, 107, 94, 0)");
      ctx.fillStyle = whisper;
      ctx.fillRect(cx - cell * 1.2, cy - cell * 1.2, cell * 2.4, cell * 2.4);
      // A faint arch silhouette in the dark: the goal is marked, but its
      // details (bars, pips, whether it stands open) stay hidden.
      ctx.strokeStyle = "rgba(255, 107, 94, 0.4)";
      ctx.lineWidth = 1.8;
      archPath(ctx, cx - cell * 0.26, cy - cell * 0.34, cell * 0.52, cell * 0.72);
      ctx.stroke();
      ctx.fillStyle = "rgba(255, 150, 140, 0.55)";
      ctx.font = `800 ${Math.max(8, cell * 0.2)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("EXIT", cx, cy + cell * 0.52);
      ctx.restore();
      return;
    }

    const main = unlocked ? PALETTE.gold : PALETTE.coral;
    const deep = unlocked ? "#c78f12" : PALETTE.coralDeep;
    const pulse = 0.5 + 0.5 * Math.sin(nowMs / 480);

    // Beacon glow.
    const beacon = ctx.createRadialGradient(cx, cy, 0, cx, cy, cell * 1.5);
    beacon.addColorStop(0, unlocked ? `rgba(255, 201, 60, ${0.42 + pulse * 0.18})` : `rgba(255, 107, 94, ${0.34 + pulse * 0.14})`);
    beacon.addColorStop(1, "rgba(255, 201, 60, 0)");
    ctx.fillStyle = beacon;
    ctx.fillRect(cx - cell * 1.6, cy - cell * 1.6, cell * 3.2, cell * 3.2);

    const w = cell * 0.72;
    const h = cell * 0.86;
    const left = cx - w / 2;
    const top = cy - h / 2;

    // Archway body.
    ctx.fillStyle = deep;
    roundedRect(ctx, left, top, w, h, cell * 0.16);
    ctx.fill();
    ctx.fillStyle = main;
    roundedRect(ctx, left + 2.5, top + 2.5, w - 5, h - 5, cell * 0.13);
    ctx.fill();

    // Doorway darkness / open light.
    const doorW = w * 0.56;
    const doorH = h * 0.74;
    const doorX = cx - doorW / 2;
    const doorY = cy + h / 2 - doorH;
    if (unlocked) {
      const open = ctx.createLinearGradient(0, doorY, 0, doorY + doorH);
      open.addColorStop(0, "#fff6d8");
      open.addColorStop(1, PALETTE.amber);
      ctx.fillStyle = open;
    } else {
      ctx.fillStyle = "#2a1030";
    }
    archPath(ctx, doorX, doorY, doorW, doorH);
    ctx.fill();

    if (!unlocked) {
      // Bars across the doorway.
      ctx.strokeStyle = "rgba(238, 241, 255, 0.75)";
      ctx.lineWidth = Math.max(1.6, cell * 0.045);
      for (let i = 0; i < 3; i += 1) {
        const bx = doorX + doorW * (0.25 + i * 0.25);
        line(ctx, bx, doorY + doorH * 0.12, bx, doorY + doorH);
      }
    }

    // Shard pips above the arch: filled as shards are gathered.
    const total = state.shards.length;
    const collected = shardsCollected(state);
    const pipGap = cell * 0.2;
    const pipStart = cx - ((total - 1) * pipGap) / 2;
    for (let i = 0; i < total; i += 1) {
      ctx.save();
      ctx.translate(pipStart + i * pipGap, top - cell * 0.16);
      ctx.rotate(Math.PI / 4);
      const pip = cell * 0.11;
      ctx.fillStyle = i < collected ? PALETTE.cyan : "rgba(170, 180, 221, 0.35)";
      if (i < collected) {
        ctx.shadowColor = PALETTE.cyan;
        ctx.shadowBlur = 8;
      }
      ctx.fillRect(-pip / 2, -pip / 2, pip, pip);
      ctx.restore();
    }

    // EXIT label so the goal reads at a glance.
    ctx.fillStyle = unlocked ? "#4a2f02" : "#ffffff";
    ctx.font = `800 ${Math.max(9, cell * 0.24)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("EXIT", cx, top + h * 0.16);
    ctx.restore();
  }

  // ----- hint compass -----

  drawHintArrow(ctx, state, nowMs) {
    if (!state.hint || nowMs > state.hint.untilMs) return;
    const { ox, oy, cell } = this.view;
    const px = ox + (state.player.px + 0.5) * cell;
    const py = oy + (state.player.py + 0.5) * cell;
    const tx = ox + (state.hint.x + 0.5) * cell;
    const ty = oy + (state.hint.y + 0.5) * cell;
    const angle = Math.atan2(ty - py, tx - px);
    const fade = Math.min(1, (state.hint.untilMs - nowMs) / 600);

    ctx.save();
    ctx.globalAlpha = 0.9 * fade;
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.fillStyle = PALETTE.cyan;
    ctx.shadowColor = PALETTE.cyan;
    ctx.shadowBlur = 12;
    const r = cell * 0.85;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(r - cell * 0.34, -cell * 0.17);
    ctx.lineTo(r - cell * 0.34, cell * 0.17);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  // ----- the lantern bearer -----

  drawPlayer(ctx, state, nowMs) {
    const { ox, oy, cell } = this.view;
    let px = ox + (state.player.px + 0.5) * cell;
    let py = oy + (state.player.py + 0.5) * cell;

    // Wall bump: a small knock toward the hedge and back.
    if (state.bump && nowMs < state.bump.untilMs) {
      const remaining = (state.bump.untilMs - nowMs) / 180;
      const knock = Math.sin((1 - remaining) * Math.PI) * cell * 0.09;
      px += state.bump.dx * knock;
      py += state.bump.dy * knock;
    }

    const bob = Math.sin(nowMs / 260) * cell * 0.02;
    const bodyR = cell * 0.27;

    ctx.save();
    // Ground shadow.
    ctx.fillStyle = "rgba(2, 4, 16, 0.5)";
    ctx.beginPath();
    ctx.ellipse(px, py + bodyR * 0.95, bodyR * 0.95, bodyR * 0.34, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cloak body.
    const cloak = ctx.createRadialGradient(px - bodyR * 0.3, py - bodyR * 0.4 + bob, bodyR * 0.2, px, py + bob, bodyR * 1.25);
    cloak.addColorStop(0, "#ffe2ae");
    cloak.addColorStop(0.45, PALETTE.amber);
    cloak.addColorStop(1, PALETTE.amberDeep);
    ctx.fillStyle = cloak;
    ctx.beginPath();
    ctx.arc(px, py + bob, bodyR, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "rgba(122, 63, 8, 0.65)";
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Hood shadow and face.
    ctx.fillStyle = "#7a3f08";
    ctx.beginPath();
    ctx.arc(px, py - bodyR * 0.28 + bob, bodyR * 0.52, Math.PI, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#fff3d6";
    ctx.beginPath();
    ctx.arc(px, py - bodyR * 0.12 + bob, bodyR * 0.36, 0, Math.PI * 2);
    ctx.fill();

    // Eyes look toward the facing direction.
    const lookX = state.player.facing.dx * bodyR * 0.14;
    const lookY = state.player.facing.dy * bodyR * 0.1;
    ctx.fillStyle = "#33200a";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(px + side * bodyR * 0.16 + lookX, py - bodyR * 0.12 + bob + lookY, Math.max(1.4, bodyR * 0.09), 0, Math.PI * 2);
      ctx.fill();
    }

    // The lantern itself, held out front.
    const lx = px + state.player.facing.dx * bodyR * 1.15;
    const ly = py + bob + bodyR * 0.25 + state.player.facing.dy * bodyR * 0.7;
    const lanternGlow = ctx.createRadialGradient(lx, ly, 0, lx, ly, cell * 0.7);
    lanternGlow.addColorStop(0, "rgba(255, 213, 138, 0.85)");
    lanternGlow.addColorStop(1, "rgba(255, 180, 84, 0)");
    ctx.fillStyle = lanternGlow;
    ctx.fillRect(lx - cell * 0.7, ly - cell * 0.7, cell * 1.4, cell * 1.4);
    ctx.fillStyle = "#fff8e2";
    roundedRect(ctx, lx - bodyR * 0.22, ly - bodyR * 0.3, bodyR * 0.44, bodyR * 0.6, bodyR * 0.12);
    ctx.fill();
    ctx.strokeStyle = "#7a3f08";
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.restore();
  }

  // Warm light pooling around the player, darkness at the frame edges.
  drawLanternLight(ctx, state) {
    const { ox, oy, cell, width, height } = this.view;
    const px = ox + (state.player.px + 0.5) * cell;
    const py = oy + (state.player.py + 0.5) * cell;
    const radius = state.spec.fogRadius * cell * 1.25;

    ctx.save();
    const glow = ctx.createRadialGradient(px, py, 0, px, py, radius);
    glow.addColorStop(0, "rgba(255, 196, 110, 0.34)");
    glow.addColorStop(0.45, "rgba(255, 180, 84, 0.16)");
    glow.addColorStop(1, "rgba(255, 180, 84, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    const vignette = ctx.createRadialGradient(
      width / 2, height / 2, Math.min(width, height) * 0.42,
      width / 2, height / 2, Math.max(width, height) * 0.78,
    );
    vignette.addColorStop(0, "rgba(4, 6, 18, 0)");
    vignette.addColorStop(1, "rgba(4, 6, 18, 0.5)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // ----- minimap: memory, drawn small -----

  drawMinimap(state, nowMs) {
    const ctx = this.minimapContext;
    const { width, height } = this.mapSize ?? { width: 280, height: 196 };
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = "#0a1029";
    ctx.fillRect(0, 0, width, height);

    const pad = 8;
    const cell = Math.min(
      (width - pad * 2) / state.maze.width,
      (height - pad * 2) / state.maze.height,
    );
    const ox = (width - cell * state.maze.width) / 2;
    const oy = (height - cell * state.maze.height) / 2;

    for (const mazeCell of state.maze.cells) {
      const known = isExplored(state, mazeCell.x, mazeCell.y);
      const x = ox + mazeCell.x * cell;
      const y = oy + mazeCell.y * cell;
      ctx.fillStyle = known
        ? (mazeCell.x + mazeCell.y) % 2 === 0
          ? "#2a3a7d"
          : "#24336e"
        : "#101736";
      ctx.fillRect(x, y, cell, cell);
    }

    // Explored hedges.
    ctx.strokeStyle = "#3fbf9d";
    ctx.lineWidth = Math.max(1.2, cell * 0.18);
    ctx.lineCap = "round";
    for (const mazeCell of state.maze.cells) {
      if (!isExplored(state, mazeCell.x, mazeCell.y)) continue;
      const x = ox + mazeCell.x * cell;
      const y = oy + mazeCell.y * cell;
      if (mazeCell.walls.N) line(ctx, x, y, x + cell, y);
      if (mazeCell.walls.W) line(ctx, x, y, x, y + cell);
      if (mazeCell.y === state.maze.height - 1 && mazeCell.walls.S) line(ctx, x, y + cell, x + cell, y + cell);
      if (mazeCell.x === state.maze.width - 1 && mazeCell.walls.E) line(ctx, x + cell, y, x + cell, y + cell);
    }

    // Shards and gate appear once their ground is known.
    for (const shard of state.shards) {
      if (shard.taken || !isExplored(state, shard.x, shard.y)) continue;
      ctx.save();
      ctx.translate(ox + (shard.x + 0.5) * cell, oy + (shard.y + 0.5) * cell);
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = PALETTE.cyan;
      ctx.shadowColor = PALETTE.cyan;
      ctx.shadowBlur = 6;
      const size = Math.max(4, cell * 0.42);
      ctx.fillRect(-size / 2, -size / 2, size, size);
      ctx.restore();
    }

    if (isExplored(state, state.exit.x, state.exit.y)) {
      const ex = ox + (state.exit.x + 0.5) * cell;
      const ey = oy + (state.exit.y + 0.5) * cell;
      ctx.save();
      ctx.fillStyle = gateUnlocked(state) ? PALETTE.gold : PALETTE.coral;
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(3.4, cell * 0.34), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = `800 ${Math.max(7, cell * 0.5)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("E", ex, ey + 0.5);
      ctx.restore();
    }

    // Player dot with a soft pulse ring.
    const px = ox + (state.player.px + 0.5) * cell;
    const py = oy + (state.player.py + 0.5) * cell;
    ctx.save();
    ctx.strokeStyle = "rgba(255, 180, 84, 0.55)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(5, cell * 0.55) + Math.sin(nowMs / 380) * 1.4, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = PALETTE.amber;
    ctx.shadowColor = PALETTE.amber;
    ctx.shadowBlur = 9;
    ctx.beginPath();
    ctx.arc(px, py, Math.max(3, cell * 0.3), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // ----- HUD -----

  updateHud(state) {
    const el = this.elements;
    el.level.textContent = String(state.level);
    el.time.textContent = formatTime(state.timeMs);
    el.moves.textContent = String(state.moves);
    el.explored.textContent = `${exploredPercent(state)}%`;

    const collected = shardsCollected(state);
    const total = state.shards.length;
    el.shards.textContent = `${collected} / ${total}`;
    if (this.lastShardTotal !== total) {
      this.lastShardTotal = total;
      el.shardPips.innerHTML = "";
      for (let i = 0; i < total; i += 1) {
        const pip = document.createElement("span");
        pip.className = "shard-pip";
        el.shardPips.appendChild(pip);
      }
    }
    [...el.shardPips.children].forEach((pip, index) => {
      pip.classList.toggle("is-filled", index < collected);
    });

    const unlocked = gateUnlocked(state);
    el.gateState.textContent = unlocked ? "Gate open" : "Gate locked";
    el.gateState.classList.toggle("is-open", unlocked);
    el.objective.textContent = objectiveText(state);
    el.objective.classList.toggle("is-unlocked", unlocked);
    el.staminaFill.style.width = `${Math.round(state.stamina)}%`;
    el.hints.textContent = `Hints ${state.hintsLeft}`;
    if (el.message.textContent !== state.message) {
      el.message.textContent = state.message;
    }
  }
}

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.arcTo(x + width, y, x + width, y + r, r);
  ctx.lineTo(x + width, y + height - r);
  ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
  ctx.lineTo(x + r, y + height);
  ctx.arcTo(x, y + height, x, y + height - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function archPath(ctx, x, y, width, height) {
  ctx.beginPath();
  ctx.moveTo(x, y + height);
  ctx.lineTo(x, y + width / 2);
  ctx.arc(x + width / 2, y + width / 2, width / 2, Math.PI, 0);
  ctx.lineTo(x + width, y + height);
  ctx.closePath();
}
