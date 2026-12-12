// Lantern Deep — canvas rendering and HUD updates.
//
// Three layers of knowledge are drawn for every cell:
//   lit        inside the lantern radius — full colour, warm light
//   remembered explored before, outside the light now — dim but readable
//   unknown    never seen — a faint hedge silhouette in the dark
// The minimap mirrors the same rule, so the map on the right is literally
// the player's memory filling in.
//
// The scene is painted back to front: night sky and mist, floors with a
// worn path where the player has walked, shards and the gate, hedges
// built up in passes (shadow, under-body, body, crest, leaf flecks) so
// they read as clipped bushes rather than lines, fireflies, the lantern
// bearer, and finally the lantern light itself pooling over everything.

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
    // Sparkles shed by the lantern while walking (screen-space, short
    // lived). Ambient motes around the lantern are drawn separately so a
    // still frame always has some life in it.
    this.sparkles = [];
    this.lastPlayerScreen = null;
    this.lastFrameMs = 0;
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
    this.drawFireflies(ctx, state, nowMs);
    this.drawHintArrow(ctx, state, nowMs);
    this.drawPlayer(ctx, state, nowMs);
    this.drawLanternLight(ctx, state, nowMs);
    this.drawMinimap(state, nowMs);
    this.updateHud(state);
    this.lastFrameMs = nowMs;
  }

  // ----- backdrop: night sky, moon, stars, drifting mist -----

  drawBackdrop(ctx, width, height, nowMs) {
    const gradient = ctx.createLinearGradient(0, 0, width * 0.35, height);
    gradient.addColorStop(0, "#131e4a");
    gradient.addColorStop(0.5, PALETTE.night);
    gradient.addColorStop(1, PALETTE.nightDeep);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);

    // A breath of teal low on the left, as if the hedge garden glows
    // faintly of its own accord.
    const garden = ctx.createRadialGradient(
      width * 0.08, height * 1.05, 0,
      width * 0.08, height * 1.05, width * 0.75,
    );
    garden.addColorStop(0, "rgba(31, 122, 99, 0.20)");
    garden.addColorStop(1, "rgba(31, 122, 99, 0)");
    ctx.fillStyle = garden;
    ctx.fillRect(0, 0, width, height);

    // Moon, high right in the sky band above the maze: a pale disc
    // inside two soft halos.
    const moonX = width * 0.93;
    const moonY = Math.min(36, height * 0.055);
    const halo = ctx.createRadialGradient(moonX, moonY, 0, moonX, moonY, 130);
    halo.addColorStop(0, "rgba(214, 226, 255, 0.20)");
    halo.addColorStop(0.4, "rgba(180, 198, 255, 0.07)");
    halo.addColorStop(1, "rgba(180, 198, 255, 0)");
    ctx.fillStyle = halo;
    ctx.fillRect(moonX - 130, moonY - 130, 260, 260);
    ctx.save();
    ctx.fillStyle = "rgba(238, 243, 255, 0.92)";
    ctx.beginPath();
    ctx.arc(moonX, moonY, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "rgba(190, 202, 238, 0.55)";
    ctx.beginPath();
    ctx.arc(moonX - 4.5, moonY - 3, 2.6, 0, Math.PI * 2);
    ctx.arc(moonX + 4, moonY + 5, 1.9, 0, Math.PI * 2);
    ctx.arc(moonX + 6, moonY - 6, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Stars: pinpoints, a few brighter with cross sparkles, all twinkling
    // on their own clocks.
    ctx.save();
    for (let i = 0; i < 150; i += 1) {
      const x = cellHash(i, 7, 11) * width;
      const y = cellHash(i, 13, 23) * height;
      const twinkle = 0.3 + 0.7 * (0.5 + 0.5 * Math.sin(nowMs / 850 + i * 1.7));
      const bright = cellHash(i, 3, 5);
      ctx.globalAlpha = twinkle * (bright > 0.9 ? 0.95 : 0.5);
      ctx.fillStyle = bright > 0.75 ? "#fff6dd" : "#dbe4ff";
      const size = bright > 0.92 ? 2.2 : bright > 0.7 ? 1.6 : 1.1;
      ctx.beginPath();
      ctx.arc(x, y, size / 2, 0, Math.PI * 2);
      ctx.fill();
      if (bright > 0.94) {
        sparkle(ctx, x, y, 5.5, twinkle * 0.55, "#eef3ff");
      }
    }
    ctx.restore();

    // Mist: three wide, slow banks breathing across the garden.
    ctx.save();
    for (let i = 0; i < 3; i += 1) {
      const drift = Math.sin(nowMs / 14000 + i * 2.1) * width * 0.06;
      const mx = width * (0.22 + i * 0.3) + drift;
      const my = height * (0.3 + i * 0.26);
      const mist = ctx.createRadialGradient(mx, my, 0, mx, my, width * 0.42);
      mist.addColorStop(0, "rgba(168, 186, 235, 0.055)");
      mist.addColorStop(1, "rgba(168, 186, 235, 0)");
      ctx.fillStyle = mist;
      ctx.save();
      ctx.translate(mx, my);
      ctx.scale(1, 0.32);
      ctx.translate(-mx, -my);
      ctx.fillRect(mx - width * 0.45, my - width * 0.45, width * 0.9, width * 0.9);
      ctx.restore();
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

      if (known) {
        // Warmth where the lantern reaches, and a worn paler heart to
        // every walked cell so explored ground feels trodden, not tiled.
        if (light > 0) {
          ctx.fillStyle = `rgba(255, 190, 110, ${0.05 + light * 0.1})`;
          ctx.fillRect(x, y, cell, cell);
        }
        const wear = ctx.createRadialGradient(
          x + cell / 2, y + cell / 2, 0,
          x + cell / 2, y + cell / 2, cell * 0.62,
        );
        wear.addColorStop(0, light > 0 ? "rgba(120, 140, 220, 0.13)" : "rgba(96, 112, 190, 0.08)");
        wear.addColorStop(1, "rgba(96, 112, 190, 0)");
        ctx.fillStyle = wear;
        ctx.fillRect(x, y, cell, cell);
        this.drawFloorDetail(ctx, mazeCell, x, y, cell, light);
      } else {
        // Unknown ground is not quite dead flat: one faint fleck a cell.
        ctx.save();
        ctx.globalAlpha = 0.16;
        ctx.fillStyle = "#2a3870";
        const fx = cellHash(mazeCell.x, mazeCell.y, 71);
        const fy = cellHash(mazeCell.x, mazeCell.y, 83);
        ctx.beginPath();
        ctx.arc(x + fx * cell, y + fy * cell, Math.max(0.9, cell * 0.03), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // Start marker: a worn stone ring where the walk began, faintly warm.
    const sx = ox + (state.start.x + 0.5) * cell;
    const sy = oy + (state.start.y + 0.5) * cell;
    ctx.save();
    const startGlow = ctx.createRadialGradient(sx, sy, 0, sx, sy, cell * 0.55);
    startGlow.addColorStop(0, "rgba(255, 205, 140, 0.16)");
    startGlow.addColorStop(1, "rgba(255, 205, 140, 0)");
    ctx.fillStyle = startGlow;
    ctx.fillRect(sx - cell * 0.55, sy - cell * 0.55, cell * 1.1, cell * 1.1);
    ctx.strokeStyle = "rgba(190, 200, 238, 0.55)";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(sx, sy, cell * 0.3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(190, 200, 238, 0.28)";
    ctx.beginPath();
    ctx.arc(sx, sy, cell * 0.19, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = "rgba(255, 220, 165, 0.7)";
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(1.4, cell * 0.045), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Pebbles, grass tufts and the odd night flower, stable per cell.
  drawFloorDetail(ctx, mazeCell, x, y, cell, light) {
    ctx.save();
    const lit = light > 0;

    ctx.globalAlpha = lit ? 0.5 : 0.24;
    ctx.fillStyle = "#2b3a7d";
    for (let i = 0; i < 3; i += 1) {
      const fx = cellHash(mazeCell.x, mazeCell.y, 31 + i);
      const fy = cellHash(mazeCell.x, mazeCell.y, 47 + i);
      ctx.beginPath();
      ctx.ellipse(
        x + fx * cell, y + fy * cell,
        Math.max(1.1, cell * 0.045), Math.max(0.8, cell * 0.03),
        fx * Math.PI, 0, Math.PI * 2,
      );
      ctx.fill();
    }

    // Grass tufts: three short blades leaning their own way.
    ctx.globalAlpha = lit ? 0.85 : 0.4;
    ctx.strokeStyle = lit ? PALETTE.grassLit : PALETTE.grassDim;
    ctx.lineWidth = Math.max(1, cell * 0.028);
    ctx.lineCap = "round";
    for (let i = 0; i < 2; i += 1) {
      const gx = x + (0.18 + cellHash(mazeCell.x, mazeCell.y, 97 + i) * 0.64) * cell;
      const gy = y + (0.3 + cellHash(mazeCell.x, mazeCell.y, 103 + i) * 0.55) * cell;
      const blade = cell * (0.1 + cellHash(mazeCell.x, mazeCell.y, 109 + i) * 0.07);
      for (let b = -1; b <= 1; b += 1) {
        ctx.beginPath();
        ctx.moveTo(gx + b * cell * 0.035, gy);
        ctx.quadraticCurveTo(
          gx + b * cell * 0.06, gy - blade * 0.6,
          gx + b * cell * 0.09, gy - blade,
        );
        ctx.stroke();
      }
    }

    // A rare pale flower, only where the hash insists.
    if (cellHash(mazeCell.x, mazeCell.y, 127) > 0.93) {
      const fx = x + (0.25 + cellHash(mazeCell.x, mazeCell.y, 131) * 0.5) * cell;
      const fy = y + (0.25 + cellHash(mazeCell.x, mazeCell.y, 137) * 0.5) * cell;
      ctx.globalAlpha = lit ? 0.95 : 0.45;
      ctx.fillStyle = "#c9b8ff";
      for (let p = 0; p < 5; p += 1) {
        const angle = (p / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(
          fx + Math.cos(angle) * cell * 0.045,
          fy + Math.sin(angle) * cell * 0.045,
          Math.max(1, cell * 0.032), 0, Math.PI * 2,
        );
        ctx.fill();
      }
      ctx.fillStyle = PALETTE.amberBright;
      ctx.beginPath();
      ctx.arc(fx, fy, Math.max(0.9, cell * 0.028), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // The walked path: a worn warm ribbon through visited cells, brighter
  // where the walk is recent, with footprint pairs along the last steps.
  drawTrail(ctx, state) {
    const { ox, oy, cell } = this.view;
    const trail = state.trail;
    if (trail.length < 2) return;
    const from = Math.max(0, trail.length - 240);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    // Ribbon in two passes: a wide faint wear, then a narrower heart.
    for (const [widthScale, alphaScale] of [[0.4, 0.5], [0.22, 0.9]]) {
      for (let i = from + 1; i < trail.length; i += 1) {
        const age = (i - from) / Math.max(1, trail.length - from);
        const a = trail[i - 1];
        const b = trail[i];
        ctx.strokeStyle = `rgba(255, 205, 140, ${(0.03 + age * 0.1) * alphaScale})`;
        ctx.lineWidth = cell * widthScale;
        line(
          ctx,
          ox + (a.x + 0.5) * cell, oy + (a.y + 0.5) * cell,
          ox + (b.x + 0.5) * cell, oy + (b.y + 0.5) * cell,
        );
      }
    }

    // Footprints on the freshest stretch, alternating left and right.
    const freshFrom = Math.max(from + 1, trail.length - 46);
    ctx.fillStyle = PALETTE.pathDot;
    for (let i = freshFrom; i < trail.length; i += 1) {
      const step = trail[i];
      if (step.x === state.player.x && step.y === state.player.y) continue;
      const prev = trail[i - 1];
      const dx = step.x - prev.x;
      const dy = step.y - prev.y;
      const side = i % 2 === 0 ? 1 : -1;
      const age = (i - freshFrom) / Math.max(1, trail.length - freshFrom);
      ctx.globalAlpha = 0.18 + age * 0.5;
      ctx.beginPath();
      ctx.ellipse(
        ox + (step.x + 0.5) * cell - dy * side * cell * 0.11,
        oy + (step.y + 0.5) * cell + dx * side * cell * 0.11,
        Math.max(1.5, cell * 0.055), Math.max(2.2, cell * 0.085),
        Math.atan2(dy, dx) + Math.PI / 2, 0, Math.PI * 2,
      );
      ctx.fill();
    }
    ctx.restore();
  }

  // ----- hedges: clipped bushes built up in passes -----

  drawHedges(ctx, state) {
    const { ox, oy, cell } = this.view;
    const thickness = Math.max(5, cell * 0.26);

    // Draw each wall once: north and west edges of every cell, plus the
    // south/east outer rim. Each segment remembers its cell (for light)
    // and a hash so its shade and leaf flecks never shimmer.
    const segments = [];
    for (const mazeCell of state.maze.cells) {
      const x = ox + mazeCell.x * cell;
      const y = oy + mazeCell.y * cell;
      const base = { cx: mazeCell.x, cy: mazeCell.y };
      if (mazeCell.walls.N) segments.push({ ...base, x1: x, y1: y, x2: x + cell, y2: y, salt: 11 });
      if (mazeCell.walls.W) segments.push({ ...base, x1: x, y1: y, x2: x, y2: y + cell, salt: 23 });
      if (mazeCell.y === state.maze.height - 1 && mazeCell.walls.S) {
        segments.push({ ...base, x1: x, y1: y + cell, x2: x + cell, y2: y + cell, salt: 37 });
      }
      if (mazeCell.x === state.maze.width - 1 && mazeCell.walls.E) {
        segments.push({ ...base, x1: x + cell, y1: y, x2: x + cell, y2: y + cell, salt: 41 });
      }
    }
    for (const segment of segments) {
      segment.light = this.cellLight(state, segment.cx, segment.cy);
      segment.known = isExplored(state, segment.cx, segment.cy);
      segment.shade = cellHash(segment.cx, segment.cy, segment.salt);
    }

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Pass 1: ground shadow under lit and remembered hedges.
    for (const segment of segments) {
      if (!segment.known && segment.light === 0) continue;
      ctx.strokeStyle = segment.light > 0
        ? "rgba(2, 5, 16, 0.55)"
        : "rgba(2, 5, 16, 0.35)";
      ctx.lineWidth = thickness * 1.22;
      line(ctx, segment.x1, segment.y1 + thickness * 0.22, segment.x2, segment.y2 + thickness * 0.22);
    }

    // Pass 2: dark under-body, a touch wider than the body, so the hedge
    // has a shaded skirt where it meets the ground.
    for (const segment of segments) {
      if (segment.light > 0) {
        ctx.strokeStyle = PALETTE.hedgeShadow;
        ctx.lineWidth = thickness * 1.16;
      } else if (segment.known) {
        ctx.strokeStyle = "#0e2f26";
        ctx.lineWidth = thickness * 1.08;
      } else {
        ctx.strokeStyle = "#0d1533";
        ctx.lineWidth = thickness * 0.94;
      }
      line(ctx, segment.x1, segment.y1 + thickness * 0.07, segment.x2, segment.y2 + thickness * 0.07);
    }

    // Pass 3: the body, shade varying per segment, with bushy puffs at
    // both ends so corners and T-junctions swell like clipped boxwood.
    for (const segment of segments) {
      let color;
      let width = thickness;
      if (segment.light > 0) {
        color = PALETTE.hedgeShades[Math.floor(segment.shade * PALETTE.hedgeShades.length)];
      } else if (segment.known) {
        color = PALETTE.hedgeDimShades[Math.floor(segment.shade * PALETTE.hedgeDimShades.length)];
        width = thickness * 0.96;
      } else {
        color = PALETTE.hedgeSilhouette;
        width = thickness * 0.86;
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      line(ctx, segment.x1, segment.y1, segment.x2, segment.y2);
      ctx.fillStyle = color;
      for (const [px, py] of [[segment.x1, segment.y1], [segment.x2, segment.y2]]) {
        ctx.beginPath();
        ctx.arc(px, py, width * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Pass 4: the crest, where lantern light catches the top leaves.
    for (const segment of segments) {
      if (segment.light > 0) {
        ctx.globalAlpha = 0.55 + segment.light * 0.45;
        ctx.strokeStyle = PALETTE.hedgeCrest;
        ctx.lineWidth = Math.max(2, thickness * 0.4);
        line(
          ctx,
          segment.x1, segment.y1 - thickness * 0.2,
          segment.x2, segment.y2 - thickness * 0.2,
        );
      } else if (segment.known) {
        ctx.globalAlpha = 0.4;
        ctx.strokeStyle = PALETTE.hedgeDimCrest;
        ctx.lineWidth = Math.max(1.6, thickness * 0.3);
        line(
          ctx,
          segment.x1, segment.y1 - thickness * 0.18,
          segment.x2, segment.y2 - thickness * 0.18,
        );
      } else {
        ctx.globalAlpha = 0.3;
        ctx.strokeStyle = "#22306b";
        ctx.lineWidth = Math.max(1.4, thickness * 0.26);
        line(
          ctx,
          segment.x1, segment.y1 - thickness * 0.16,
          segment.x2, segment.y2 - thickness * 0.16,
        );
      }
    }
    ctx.globalAlpha = 1;

    // Pass 5: leaf flecks scattered along each hedge, hash-stable, plus
    // the occasional berry where the hash is generous.
    for (const segment of segments) {
      if (!segment.known && segment.light === 0) continue;
      const lit = segment.light > 0;
      const flecks = lit ? 8 : 5;
      const dx = segment.x2 - segment.x1;
      const dy = segment.y2 - segment.y1;
      const length = Math.hypot(dx, dy) || 1;
      const nx = -dy / length;
      const ny = dx / length;
      for (let i = 0; i < flecks; i += 1) {
        const t = cellHash(segment.cx, segment.cy, segment.salt * 3 + i * 7);
        const jitter = (cellHash(segment.cx, segment.cy, segment.salt * 5 + i * 13) - 0.5) * thickness * 0.85;
        const fx = segment.x1 + dx * t + nx * jitter;
        const fy = segment.y1 + dy * t + ny * jitter - thickness * 0.12;
        const pick = cellHash(segment.cx, segment.cy, segment.salt * 7 + i * 17);
        ctx.globalAlpha = lit ? 0.5 + pick * 0.5 : 0.3 + pick * 0.3;
        ctx.fillStyle = pick > 0.72
          ? (lit ? PALETTE.hedgeCrest : PALETTE.hedgeDimCrest)
          : pick > 0.36
            ? (lit ? PALETTE.hedgeLeaf : "#2c7a64")
            : PALETTE.hedgeLeafDeep;
        ctx.beginPath();
        ctx.arc(fx, fy, thickness * (0.13 + pick * 0.13), 0, Math.PI * 2);
        ctx.fill();
      }
      if (lit && segment.shade > 0.88) {
        const t = 0.25 + segment.shade * 0.5;
        ctx.globalAlpha = 0.95;
        ctx.fillStyle = PALETTE.hedgeBerry;
        ctx.beginPath();
        ctx.arc(
          segment.x1 + dx * t, segment.y1 + dy * t - thickness * 0.3,
          Math.max(1.6, thickness * 0.17), 0, Math.PI * 2,
        );
        ctx.fill();
        ctx.fillStyle = "rgba(255, 255, 255, 0.75)";
        ctx.beginPath();
        ctx.arc(
          segment.x1 + dx * t - thickness * 0.06,
          segment.y1 + dy * t - thickness * 0.38,
          Math.max(0.7, thickness * 0.06), 0, Math.PI * 2,
        );
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    ctx.restore();
  }

  // ----- shards: floating cyan diamonds with a pulse and sparkles -----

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
      const size = cell * (light > 0 ? 0.32 : 0.25);
      const phase = (nowMs / 1600 + cellHash(shard.x, shard.y, 53)) % 1;

      ctx.save();
      ctx.globalAlpha = light > 0 ? 1 : 0.78;

      // Light pooled on the floor beneath the shard.
      const pool = ctx.createRadialGradient(cx, cy + cell * 0.3, 0, cx, cy + cell * 0.3, cell * 0.62);
      pool.addColorStop(0, "rgba(84, 224, 230, 0.22)");
      pool.addColorStop(1, "rgba(84, 224, 230, 0)");
      ctx.fillStyle = pool;
      ctx.save();
      ctx.translate(cx, cy + cell * 0.3);
      ctx.scale(1, 0.42);
      ctx.translate(-cx, -(cy + cell * 0.3));
      ctx.fillRect(cx - cell * 0.65, cy - cell * 0.35, cell * 1.3, cell * 1.3);
      ctx.restore();

      // Halo, breathing.
      const breathe = 0.85 + 0.15 * Math.sin(nowMs / 520 + shard.x * 2.1);
      const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, cell * 0.9 * breathe);
      glow.addColorStop(0, "rgba(84, 224, 230, 0.55)");
      glow.addColorStop(0.55, "rgba(84, 224, 230, 0.18)");
      glow.addColorStop(1, "rgba(84, 224, 230, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(cx - cell, cy - cell, cell * 2, cell * 2);

      // Expanding pulse ring, fading as it grows.
      ctx.strokeStyle = `rgba(140, 245, 250, ${(1 - phase) * 0.5})`;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(cx, cy, cell * (0.24 + phase * 0.42), 0, Math.PI * 2);
      ctx.stroke();

      // The diamond itself, faceted: outer body, bright core, cut lines.
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(Math.PI / 4 + Math.sin(nowMs / 700 + shard.x) * 0.12);
      ctx.shadowColor = PALETTE.cyan;
      ctx.shadowBlur = 14;
      const body = ctx.createLinearGradient(-size / 2, -size / 2, size / 2, size / 2);
      body.addColorStop(0, PALETTE.cyanBright);
      body.addColorStop(0.5, PALETTE.cyan);
      body.addColorStop(1, "#1f9db5");
      ctx.fillStyle = body;
      roundedRect(ctx, -size / 2, -size / 2, size, size, size * 0.2);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(230, 254, 255, 0.8)";
      ctx.lineWidth = 1.1;
      roundedRect(ctx, -size / 2, -size / 2, size, size, size * 0.2);
      ctx.stroke();
      ctx.strokeStyle = "rgba(10, 90, 110, 0.45)";
      ctx.beginPath();
      ctx.moveTo(-size / 2, 0);
      ctx.lineTo(size / 2, 0);
      ctx.moveTo(0, -size / 2);
      ctx.lineTo(0, size / 2);
      ctx.stroke();
      ctx.fillStyle = "#ffffff";
      roundedRect(ctx, -size * 0.17, -size * 0.17, size * 0.34, size * 0.34, size * 0.1);
      ctx.fill();
      ctx.restore();

      // Sparkles drifting around it on a slow orbit.
      for (let i = 0; i < 3; i += 1) {
        const angle = nowMs / 1100 + i * (Math.PI * 2 / 3) + shard.x;
        const orbit = cell * (0.34 + 0.08 * Math.sin(nowMs / 600 + i * 2));
        const sx = cx + Math.cos(angle) * orbit;
        const sy = cy + Math.sin(angle) * orbit * 0.8;
        const twinkle = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(nowMs / 300 + i * 2.4));
        sparkle(ctx, sx, sy, cell * 0.11, twinkle, "#c9fbff");
      }
      ctx.restore();
    }
  }

  // ----- the exit gate: a stone arch, coral and barred, then gold -----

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
      // details (bars, runes, whether it stands open) stay hidden.
      ctx.strokeStyle = "rgba(255, 107, 94, 0.42)";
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
    const collected = shardsCollected(state);
    const total = state.shards.length;

    // Beacon glow.
    const beacon = ctx.createRadialGradient(cx, cy, 0, cx, cy, cell * 1.6);
    beacon.addColorStop(0, unlocked ? `rgba(255, 201, 60, ${0.46 + pulse * 0.2})` : `rgba(255, 107, 94, ${0.36 + pulse * 0.15})`);
    beacon.addColorStop(1, "rgba(255, 201, 60, 0)");
    ctx.fillStyle = beacon;
    ctx.fillRect(cx - cell * 1.7, cy - cell * 1.7, cell * 3.4, cell * 3.4);

    const w = cell * 0.74;
    const h = cell * 0.9;
    const left = cx - w / 2;
    const top = cy - h / 2;

    // Ground shadow and, when open, light spilling from the doorway.
    ctx.fillStyle = "rgba(2, 5, 16, 0.5)";
    ctx.beginPath();
    ctx.ellipse(cx, cy + h * 0.52, w * 0.62, cell * 0.13, 0, 0, Math.PI * 2);
    ctx.fill();
    if (unlocked) {
      const spill = ctx.createLinearGradient(0, cy + h * 0.2, 0, cy + cell * 0.85);
      spill.addColorStop(0, "rgba(255, 220, 150, 0.4)");
      spill.addColorStop(1, "rgba(255, 220, 150, 0)");
      ctx.fillStyle = spill;
      ctx.beginPath();
      ctx.moveTo(cx - w * 0.26, cy + h * 0.48);
      ctx.lineTo(cx + w * 0.26, cy + h * 0.48);
      ctx.lineTo(cx + w * 0.52, cy + cell * 0.85);
      ctx.lineTo(cx - w * 0.52, cy + cell * 0.85);
      ctx.closePath();
      ctx.fill();
    }

    // Stone arch frame behind the gate body: two arch strokes and a
    // keystone, so the gate sits in masonry rather than floating.
    ctx.lineCap = "round";
    ctx.strokeStyle = PALETTE.stoneDeep;
    ctx.lineWidth = cell * 0.17;
    archStroke(ctx, cx, cy, w * 1.12, h * 1.1);
    ctx.strokeStyle = PALETTE.stone;
    ctx.lineWidth = cell * 0.12;
    archStroke(ctx, cx, cy, w * 1.12, h * 1.1);
    ctx.strokeStyle = PALETTE.stoneLight;
    ctx.lineWidth = Math.max(1.4, cell * 0.035);
    archStroke(ctx, cx, cy - cell * 0.045, w * 1.12, h * 1.1);
    // Keystone.
    ctx.fillStyle = PALETTE.stoneLight;
    ctx.beginPath();
    ctx.moveTo(cx - cell * 0.07, top - cell * 0.14);
    ctx.lineTo(cx + cell * 0.07, top - cell * 0.14);
    ctx.lineTo(cx + cell * 0.05, top + cell * 0.02);
    ctx.lineTo(cx - cell * 0.05, top + cell * 0.02);
    ctx.closePath();
    ctx.fill();

    // Gate body with a soft vertical gradient.
    const bodyGrad = ctx.createLinearGradient(0, top, 0, top + h);
    bodyGrad.addColorStop(0, main);
    bodyGrad.addColorStop(1, deep);
    ctx.fillStyle = deep;
    roundedRect(ctx, left, top, w, h, cell * 0.16);
    ctx.fill();
    ctx.fillStyle = bodyGrad;
    roundedRect(ctx, left + 2.5, top + 2.5, w - 5, h - 5, cell * 0.13);
    ctx.fill();
    ctx.strokeStyle = "rgba(255, 255, 255, 0.35)";
    ctx.lineWidth = 1.2;
    roundedRect(ctx, left + 2.5, top + 2.5, w - 5, h - 5, cell * 0.13);
    ctx.stroke();

    // Doorway darkness / open light.
    const doorW = w * 0.56;
    const doorH = h * 0.74;
    const doorX = cx - doorW / 2;
    const doorY = cy + h / 2 - doorH;
    if (unlocked) {
      const open = ctx.createLinearGradient(0, doorY, 0, doorY + doorH);
      open.addColorStop(0, "#fff6d8");
      open.addColorStop(0.6, "#ffe3a1");
      open.addColorStop(1, PALETTE.amber);
      ctx.fillStyle = open;
    } else {
      const dark = ctx.createLinearGradient(0, doorY, 0, doorY + doorH);
      dark.addColorStop(0, "#1c0a24");
      dark.addColorStop(1, "#33143a");
      ctx.fillStyle = dark;
    }
    archPath(ctx, doorX, doorY, doorW, doorH);
    ctx.fill();
    ctx.strokeStyle = unlocked ? "rgba(160, 100, 10, 0.7)" : "rgba(255, 170, 160, 0.5)";
    ctx.lineWidth = 1.4;
    archPath(ctx, doorX, doorY, doorW, doorH);
    ctx.stroke();

    if (!unlocked) {
      // Bars across the doorway, with a crossbar and rivets.
      ctx.strokeStyle = "rgba(238, 241, 255, 0.8)";
      ctx.lineWidth = Math.max(1.6, cell * 0.045);
      for (let i = 0; i < 3; i += 1) {
        const bx = doorX + doorW * (0.25 + i * 0.25);
        line(ctx, bx, doorY + doorH * 0.12, bx, doorY + doorH);
      }
      ctx.lineWidth = Math.max(1.4, cell * 0.04);
      line(ctx, doorX + 2, doorY + doorH * 0.52, doorX + doorW - 2, doorY + doorH * 0.52);
      ctx.fillStyle = "rgba(238, 241, 255, 0.9)";
      for (let i = 0; i < 3; i += 1) {
        const bx = doorX + doorW * (0.25 + i * 0.25);
        ctx.beginPath();
        ctx.arc(bx, doorY + doorH * 0.52, Math.max(1.2, cell * 0.032), 0, Math.PI * 2);
        ctx.fill();
      }
    } else {
      // Sparkles drifting out of the open doorway.
      for (let i = 0; i < 4; i += 1) {
        const rise = ((nowMs / 1800) + i * 0.27) % 1;
        const sx = cx + Math.sin(nowMs / 500 + i * 2.2) * doorW * 0.3;
        const sy = doorY + doorH - rise * doorH * 1.15;
        sparkle(ctx, sx, sy, cell * 0.09, (1 - rise) * 0.9, "#fff3cf");
      }
    }

    // Rune dots along the arch, kindling one by one as shards gather.
    const runes = 7;
    for (let i = 0; i < runes; i += 1) {
      const angle = Math.PI - (i / (runes - 1)) * Math.PI;
      const rx = cx + Math.cos(angle) * w * 0.56;
      const ry = cy - h * 0.08 - Math.sin(angle) * h * 0.5;
      const lit = unlocked || i < Math.round((collected / Math.max(1, total)) * runes);
      ctx.save();
      if (lit) {
        ctx.shadowColor = unlocked ? PALETTE.gold : PALETTE.cyan;
        ctx.shadowBlur = 9;
        ctx.fillStyle = unlocked ? "#ffe9ad" : PALETTE.cyanBright;
      } else {
        ctx.fillStyle = "rgba(170, 180, 221, 0.35)";
      }
      ctx.beginPath();
      ctx.arc(rx, ry, Math.max(1.6, cell * 0.042), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Hanging lanterns flanking the arch.
    for (const side of [-1, 1]) {
      const lx = cx + side * w * 0.72;
      const ly = top + h * 0.34 + Math.sin(nowMs / 900 + side) * cell * 0.012;
      const lampGlow = ctx.createRadialGradient(lx, ly, 0, lx, ly, cell * 0.42);
      lampGlow.addColorStop(0, unlocked ? "rgba(255, 220, 150, 0.75)" : "rgba(255, 170, 140, 0.5)");
      lampGlow.addColorStop(1, "rgba(255, 200, 130, 0)");
      ctx.fillStyle = lampGlow;
      ctx.fillRect(lx - cell * 0.42, ly - cell * 0.42, cell * 0.84, cell * 0.84);
      ctx.strokeStyle = "rgba(20, 26, 56, 0.9)";
      ctx.lineWidth = 1.4;
      line(ctx, lx, ly - cell * 0.22, lx, ly - cell * 0.09);
      ctx.fillStyle = unlocked ? "#fff3cf" : "#ffd9c9";
      roundedRect(ctx, lx - cell * 0.055, ly - cell * 0.09, cell * 0.11, cell * 0.17, cell * 0.03);
      ctx.fill();
      ctx.strokeStyle = "#4a2f02";
      ctx.lineWidth = 1.1;
      roundedRect(ctx, lx - cell * 0.055, ly - cell * 0.09, cell * 0.11, cell * 0.17, cell * 0.03);
      ctx.stroke();
    }

    // Embers rising off the gate, coral while barred, gold once open.
    for (let i = 0; i < 7; i += 1) {
      const rise = ((nowMs / 2600) + cellHash(i, 3, 149)) % 1;
      const ex = cx + (cellHash(i, 5, 151) - 0.5) * w * 1.1
        + Math.sin(nowMs / 700 + i * 1.9) * cell * 0.05;
      const ey = cy + h * 0.3 - rise * cell * 1.15;
      ctx.globalAlpha = (1 - rise) * (unlocked ? 0.85 : 0.5);
      ctx.fillStyle = unlocked ? PALETTE.gold : "#ff9a8a";
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(1, cell * 0.03) * (1 - rise * 0.5), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Shard pips above the arch: filled as shards are gathered.
    const pipGap = cell * 0.2;
    const pipStart = cx - ((total - 1) * pipGap) / 2;
    for (let i = 0; i < total; i += 1) {
      ctx.save();
      ctx.translate(pipStart + i * pipGap, top - cell * 0.24);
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
    ctx.font = `800 ${Math.max(9, cell * 0.24)}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = "rgba(40, 10, 6, 0.45)";
    ctx.fillText("EXIT", cx, top + h * 0.16 + 1.2);
    ctx.fillStyle = unlocked ? "#4a2f02" : "#ffffff";
    ctx.fillText("EXIT", cx, top + h * 0.16);
    ctx.restore();
  }

  // ----- fireflies drifting over the hedge tops -----

  drawFireflies(ctx, state, nowMs) {
    const { ox, oy, cell, width, height } = this.view;
    ctx.save();
    for (let i = 0; i < 30; i += 1) {
      const homeX = cellHash(i, 17, 157) * width;
      const homeY = cellHash(i, 19, 163) * height;
      const driftX = Math.sin(nowMs / 2600 + i * 1.37) * cell * 0.9
        + Math.sin(nowMs / 940 + i * 3.1) * cell * 0.22;
      const driftY = Math.cos(nowMs / 3100 + i * 2.03) * cell * 0.6
        + Math.sin(nowMs / 780 + i * 1.3) * cell * 0.16;
      const x = homeX + driftX;
      const y = homeY + driftY;
      // Each firefly breathes on its own clock; most of the time it is
      // barely there, then it kindles.
      const kindle = Math.max(0, Math.sin(nowMs / 1700 + i * 2.39));
      const alpha = 0.12 + kindle * kindle * 0.75;
      const glow = ctx.createRadialGradient(x, y, 0, x, y, cell * 0.3);
      glow.addColorStop(0, `rgba(255, 233, 163, ${alpha * 0.55})`);
      glow.addColorStop(1, "rgba(255, 233, 163, 0)");
      ctx.fillStyle = glow;
      ctx.fillRect(x - cell * 0.3, y - cell * 0.3, cell * 0.6, cell * 0.6);
      ctx.globalAlpha = alpha;
      ctx.fillStyle = PALETTE.firefly;
      ctx.beginPath();
      ctx.arc(x, y, Math.max(1.1, cell * 0.032), 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    // Keep the maze origin referenced so lint stays quiet about the
    // destructured view fields used by neighbouring passes.
    void ox; void oy;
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
    ctx.globalAlpha = 0.92 * fade;
    ctx.translate(px, py);
    ctx.rotate(angle);
    ctx.fillStyle = PALETTE.cyan;
    ctx.shadowColor = PALETTE.cyan;
    ctx.shadowBlur = 12;
    const r = cell * 0.88;
    ctx.beginPath();
    ctx.moveTo(r, 0);
    ctx.lineTo(r - cell * 0.36, -cell * 0.18);
    ctx.lineTo(r - cell * 0.27, 0);
    ctx.lineTo(r - cell * 0.36, cell * 0.18);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = "rgba(230, 254, 255, 0.85)";
    ctx.lineWidth = 1.2;
    ctx.stroke();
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
    const bodyR = cell * 0.3;
    const facing = state.player.facing;

    // Shed sparkles while actually moving; they drift up and fade.
    const dt = Math.min(64, Math.max(0, nowMs - this.lastFrameMs));
    if (this.lastPlayerScreen) {
      const moved = Math.hypot(px - this.lastPlayerScreen.x, py - this.lastPlayerScreen.y);
      if (moved > cell * 0.04 && this.sparkles.length < 42) {
        this.sparkles.push({
          x: px + (Math.random() - 0.5) * bodyR,
          y: py + bodyR * 0.5,
          vx: (Math.random() - 0.5) * 0.012,
          vy: -0.02 - Math.random() * 0.02,
          born: nowMs,
          life: 650 + Math.random() * 450,
        });
      }
    }
    this.lastPlayerScreen = { x: px, y: py };
    this.sparkles = this.sparkles.filter((s) => nowMs - s.born < s.life);
    for (const s of this.sparkles) {
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      const age = (nowMs - s.born) / s.life;
      sparkle(ctx, s.x, s.y, cell * 0.07 * (1 - age * 0.6), (1 - age) * 0.8, "#ffd58a");
    }

    ctx.save();
    // Warm pool of light on the ground.
    const pool = ctx.createRadialGradient(px, py + bodyR * 0.8, 0, px, py + bodyR * 0.8, cell * 0.85);
    pool.addColorStop(0, "rgba(255, 205, 140, 0.3)");
    pool.addColorStop(1, "rgba(255, 205, 140, 0)");
    ctx.fillStyle = pool;
    ctx.save();
    ctx.translate(px, py + bodyR * 0.8);
    ctx.scale(1, 0.45);
    ctx.translate(-px, -(py + bodyR * 0.8));
    ctx.fillRect(px - cell * 0.85, py - cell * 0.05, cell * 1.7, cell * 1.7);
    ctx.restore();

    // Ground shadow.
    ctx.fillStyle = "rgba(2, 4, 16, 0.55)";
    ctx.beginPath();
    ctx.ellipse(px, py + bodyR * 1.08, bodyR * 1.0, bodyR * 0.36, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cloak: a teardrop, wider at the hem, gradient-lit from the lantern
    // side, with a rim of light along the facing edge.
    const cloakTop = py - bodyR * 1.05 + bob;
    const cloak = ctx.createRadialGradient(
      px + facing.dx * bodyR * 0.7, py - bodyR * 0.2 + bob, bodyR * 0.2,
      px, py + bob, bodyR * 1.7,
    );
    cloak.addColorStop(0, "#ffe9bb");
    cloak.addColorStop(0.4, PALETTE.amber);
    cloak.addColorStop(0.78, "#e8892f");
    cloak.addColorStop(1, PALETTE.amberDeep);
    ctx.fillStyle = cloak;
    ctx.beginPath();
    ctx.moveTo(px, cloakTop);
    ctx.bezierCurveTo(
      px + bodyR * 0.95, py - bodyR * 0.55 + bob,
      px + bodyR * 1.05, py + bodyR * 0.55 + bob,
      px + bodyR * 0.72, py + bodyR * 1.02 + bob,
    );
    ctx.quadraticCurveTo(px, py + bodyR * 1.22 + bob, px - bodyR * 0.72, py + bodyR * 1.02 + bob);
    ctx.bezierCurveTo(
      px - bodyR * 1.05, py + bodyR * 0.55 + bob,
      px - bodyR * 0.95, py - bodyR * 0.55 + bob,
      px, cloakTop,
    );
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(122, 63, 8, 0.7)";
    ctx.lineWidth = 1.6;
    ctx.stroke();
    // Rim light on the side the lantern is held.
    ctx.strokeStyle = "rgba(255, 240, 205, 0.85)";
    ctx.lineWidth = Math.max(1.6, bodyR * 0.12);
    ctx.lineCap = "round";
    ctx.beginPath();
    const rimSide = facing.dx >= 0 ? 1 : -1;
    ctx.arc(px, py + bob, bodyR * 0.94, rimSide > 0 ? -0.9 : Math.PI - 0.9, rimSide > 0 ? 0.75 : Math.PI + 0.75, rimSide < 0);
    ctx.stroke();
    // Cloak fold lines.
    ctx.strokeStyle = "rgba(160, 82, 16, 0.45)";
    ctx.lineWidth = 1.3;
    for (const fold of [-0.42, 0, 0.42]) {
      ctx.beginPath();
      ctx.moveTo(px + fold * bodyR * 0.7, py + bodyR * 0.18 + bob);
      ctx.quadraticCurveTo(
        px + fold * bodyR * 1.05, py + bodyR * 0.62 + bob,
        px + fold * bodyR * 1.25, py + bodyR * 1.0 + bob,
      );
      ctx.stroke();
    }

    // Scarf: a teal band at the neck with a short tail.
    ctx.fillStyle = "#1f8a70";
    roundedRect(ctx, px - bodyR * 0.52, py - bodyR * 0.34 + bob, bodyR * 1.04, bodyR * 0.3, bodyR * 0.15);
    ctx.fill();
    ctx.fillStyle = "#27a887";
    roundedRect(ctx, px - bodyR * 0.52, py - bodyR * 0.34 + bob, bodyR * 1.04, bodyR * 0.13, bodyR * 0.07);
    ctx.fill();
    ctx.fillStyle = "#1f8a70";
    ctx.beginPath();
    const tailX = px - facing.dx * bodyR * 0.4;
    ctx.moveTo(tailX, py - bodyR * 0.08 + bob);
    ctx.lineTo(tailX - bodyR * 0.3, py + bodyR * 0.42 + bob + Math.sin(nowMs / 340) * bodyR * 0.05);
    ctx.lineTo(tailX + bodyR * 0.22, py + bodyR * 0.3 + bob);
    ctx.closePath();
    ctx.fill();

    // Hood and face.
    ctx.fillStyle = "#8a4a0c";
    ctx.beginPath();
    ctx.arc(px, py - bodyR * 0.52 + bob, bodyR * 0.56, Math.PI * 0.95, Math.PI * 2.05);
    ctx.quadraticCurveTo(px + bodyR * 0.5, py - bodyR * 0.28 + bob, px + bodyR * 0.4, py - bodyR * 0.18 + bob);
    ctx.lineTo(px - bodyR * 0.4, py - bodyR * 0.18 + bob);
    ctx.quadraticCurveTo(px - bodyR * 0.5, py - bodyR * 0.28 + bob, px - bodyR * 0.56, py - bodyR * 0.52 + bob);
    ctx.closePath();
    ctx.fill();
    const face = ctx.createRadialGradient(
      px - bodyR * 0.12, py - bodyR * 0.5 + bob, bodyR * 0.08,
      px, py - bodyR * 0.38 + bob, bodyR * 0.5,
    );
    face.addColorStop(0, "#fff8e6");
    face.addColorStop(1, "#ffe3b8");
    ctx.fillStyle = face;
    ctx.beginPath();
    ctx.arc(px, py - bodyR * 0.38 + bob, bodyR * 0.4, 0, Math.PI * 2);
    ctx.fill();

    // Eyes look toward the facing direction; cheeks catch the lantern.
    const lookX = facing.dx * bodyR * 0.15;
    const lookY = facing.dy * bodyR * 0.1;
    ctx.fillStyle = "#33200a";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(px + side * bodyR * 0.17 + lookX, py - bodyR * 0.4 + bob + lookY, Math.max(1.5, bodyR * 0.095), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
      ctx.beginPath();
      ctx.arc(px + side * bodyR * 0.17 + lookX + bodyR * 0.03, py - bodyR * 0.44 + bob + lookY, Math.max(0.7, bodyR * 0.035), 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#33200a";
    }
    ctx.fillStyle = "rgba(255, 140, 110, 0.4)";
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(px + side * bodyR * 0.3, py - bodyR * 0.24 + bob, bodyR * 0.11, bodyR * 0.07, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // The lantern, held out front: halo rings, cage, flickering flame.
    const lx = px + facing.dx * bodyR * 1.18;
    const ly = py + bob + bodyR * 0.3 + facing.dy * bodyR * 0.75;
    const flicker = 1 + Math.sin(nowMs / 90) * 0.04 + Math.sin(nowMs / 233 + 1.3) * 0.05;
    const lanternGlow = ctx.createRadialGradient(lx, ly, 0, lx, ly, cell * 0.72 * flicker);
    lanternGlow.addColorStop(0, "rgba(255, 220, 155, 0.82)");
    lanternGlow.addColorStop(0.4, "rgba(255, 196, 110, 0.4)");
    lanternGlow.addColorStop(1, "rgba(255, 180, 84, 0)");
    ctx.fillStyle = lanternGlow;
    ctx.fillRect(lx - cell * 0.8, ly - cell * 0.8, cell * 1.6, cell * 1.6);
    ctx.strokeStyle = "rgba(255, 220, 155, 0.35)";
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.arc(lx, ly, cell * 0.34 * flicker, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = "rgba(255, 220, 155, 0.16)";
    ctx.beginPath();
    ctx.arc(lx, ly, cell * 0.5 * flicker, 0, Math.PI * 2);
    ctx.stroke();

    // Ambient motes circling the lantern, so even a still frame glitters.
    for (let i = 0; i < 5; i += 1) {
      const angle = nowMs / 1300 + i * (Math.PI * 2 / 5);
      const orbit = cell * (0.3 + 0.1 * Math.sin(nowMs / 700 + i * 1.8));
      const mx = lx + Math.cos(angle) * orbit;
      const my = ly + Math.sin(angle) * orbit * 0.78;
      const twinkle = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(nowMs / 360 + i * 2.1));
      sparkle(ctx, mx, my, cell * 0.075, twinkle * 0.85, "#ffe9bb");
    }

    // Cage: cap, handle, glass, bars, base.
    const lw = bodyR * 0.52;
    const lh = bodyR * 0.72;
    ctx.strokeStyle = "#5e3405";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(lx, ly - lh * 0.62, lw * 0.34, Math.PI, 0);
    ctx.stroke();
    ctx.fillStyle = "#7a3f08";
    roundedRect(ctx, lx - lw * 0.62, ly - lh * 0.66, lw * 1.24, lh * 0.18, lh * 0.07);
    ctx.fill();
    const glass = ctx.createRadialGradient(lx, ly, 0, lx, ly, lw);
    glass.addColorStop(0, "#fffbe8");
    glass.addColorStop(0.55, "#ffe9ad");
    glass.addColorStop(1, "#ffb454");
    ctx.fillStyle = glass;
    roundedRect(ctx, lx - lw / 2, ly - lh / 2, lw, lh, lw * 0.24);
    ctx.fill();
    // Flame.
    const flameH = lh * 0.52 * flicker;
    ctx.fillStyle = "#fff3cf";
    ctx.beginPath();
    ctx.moveTo(lx, ly - flameH * 0.62);
    ctx.bezierCurveTo(lx + lw * 0.3, ly - flameH * 0.1, lx + lw * 0.24, ly + flameH * 0.34, lx, ly + flameH * 0.42);
    ctx.bezierCurveTo(lx - lw * 0.24, ly + flameH * 0.34, lx - lw * 0.3, ly - flameH * 0.1, lx, ly - flameH * 0.62);
    ctx.fill();
    ctx.fillStyle = "#f59a3c";
    ctx.beginPath();
    ctx.ellipse(lx, ly + flameH * 0.26, lw * 0.14, flameH * 0.2, 0, 0, Math.PI * 2);
    ctx.fill();
    // Bars and base.
    ctx.strokeStyle = "rgba(94, 52, 5, 0.9)";
    ctx.lineWidth = 1.3;
    roundedRect(ctx, lx - lw / 2, ly - lh / 2, lw, lh, lw * 0.24);
    ctx.stroke();
    for (const barX of [-0.24, 0.24]) {
      line(ctx, lx + barX * lw, ly - lh / 2 + 1, lx + barX * lw, ly + lh / 2 - 1);
    }
    ctx.fillStyle = "#7a3f08";
    roundedRect(ctx, lx - lw * 0.62, ly + lh * 0.48, lw * 1.24, lh * 0.16, lh * 0.06);
    ctx.fill();
    ctx.restore();
  }

  // Warm light pooling around the player, darkness at the frame edges.
  // The pool breathes with the lantern flame.
  drawLanternLight(ctx, state, nowMs) {
    const { ox, oy, cell, width, height } = this.view;
    const px = ox + (state.player.px + 0.5) * cell;
    const py = oy + (state.player.py + 0.5) * cell;
    const flicker = 1 + Math.sin(nowMs / 110) * 0.018 + Math.sin(nowMs / 317 + 0.7) * 0.022;
    const radius = state.spec.fogRadius * cell * 1.3 * flicker;

    ctx.save();
    const glow = ctx.createRadialGradient(px, py, 0, px, py, radius);
    glow.addColorStop(0, "rgba(255, 204, 122, 0.4)");
    glow.addColorStop(0.38, "rgba(255, 186, 96, 0.2)");
    glow.addColorStop(0.72, "rgba(255, 176, 92, 0.07)");
    glow.addColorStop(1, "rgba(255, 176, 92, 0)");
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);

    // A cool rim where the warm light gives out, so the falloff reads as
    // night air rather than a hard edge.
    const rim = ctx.createRadialGradient(px, py, radius * 0.82, px, py, radius * 1.45);
    rim.addColorStop(0, "rgba(96, 124, 255, 0)");
    rim.addColorStop(0.55, "rgba(96, 124, 255, 0.06)");
    rim.addColorStop(1, "rgba(96, 124, 255, 0)");
    ctx.fillStyle = rim;
    ctx.fillRect(0, 0, width, height);

    const vignette = ctx.createRadialGradient(
      width / 2, height / 2, Math.min(width, height) * 0.4,
      width / 2, height / 2, Math.max(width, height) * 0.8,
    );
    vignette.addColorStop(0, "rgba(4, 6, 18, 0)");
    vignette.addColorStop(0.72, "rgba(4, 6, 18, 0.18)");
    vignette.addColorStop(1, "rgba(3, 5, 16, 0.58)");
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // ----- minimap: memory, drawn small -----

  drawMinimap(state, nowMs) {
    const ctx = this.minimapContext;
    const { width, height } = this.mapSize ?? { width: 280, height: 196 };
    ctx.clearRect(0, 0, width, height);
    const bg = ctx.createLinearGradient(0, 0, 0, height);
    bg.addColorStop(0, "#0c1330");
    bg.addColorStop(1, "#080e26");
    ctx.fillStyle = bg;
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
          ? "#2e3f88"
          : "#283774"
        : "#101736";
      ctx.fillRect(x, y, cell, cell);
    }

    // The walked path, faintly warm on the memory map.
    ctx.save();
    ctx.strokeStyle = "rgba(255, 205, 140, 0.28)";
    ctx.lineWidth = Math.max(1.4, cell * 0.3);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    state.trail.forEach((step, index) => {
      const x = ox + (step.x + 0.5) * cell;
      const y = oy + (step.y + 0.5) * cell;
      if (index === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();

    // Explored hedges, softly glowing.
    ctx.save();
    ctx.strokeStyle = "#46cfa8";
    ctx.shadowColor = "rgba(70, 207, 168, 0.65)";
    ctx.shadowBlur = 3;
    ctx.lineWidth = Math.max(1.3, cell * 0.2);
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
    ctx.restore();

    // Shards and gate appear once their ground is known.
    for (const shard of state.shards) {
      if (shard.taken || !isExplored(state, shard.x, shard.y)) continue;
      const sx = ox + (shard.x + 0.5) * cell;
      const sy = oy + (shard.y + 0.5) * cell;
      ctx.save();
      ctx.strokeStyle = `rgba(140, 245, 250, ${0.35 + 0.3 * Math.sin(nowMs / 420 + shard.x)})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(5, cell * 0.52), 0, Math.PI * 2);
      ctx.stroke();
      ctx.translate(sx, sy);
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
      ctx.strokeStyle = gateUnlocked(state)
        ? `rgba(255, 201, 60, ${0.4 + 0.3 * Math.sin(nowMs / 380)})`
        : "rgba(255, 107, 94, 0.4)";
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.arc(ex, ey, Math.max(6, cell * 0.58), 0, Math.PI * 2);
      ctx.stroke();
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

    // Player dot with a soft pulse ring and halo.
    const px = ox + (state.player.px + 0.5) * cell;
    const py = oy + (state.player.py + 0.5) * cell;
    ctx.save();
    const halo = ctx.createRadialGradient(px, py, 0, px, py, cell * 1.1);
    halo.addColorStop(0, "rgba(255, 196, 110, 0.4)");
    halo.addColorStop(1, "rgba(255, 196, 110, 0)");
    ctx.fillStyle = halo;
    ctx.fillRect(px - cell * 1.1, py - cell * 1.1, cell * 2.2, cell * 2.2);
    ctx.strokeStyle = "rgba(255, 180, 84, 0.6)";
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
    ctx.fillStyle = "#fff3cf";
    ctx.beginPath();
    ctx.arc(px, py, Math.max(1.4, cell * 0.14), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Inner frame line so the map sits in its card like a chart.
    ctx.strokeStyle = "rgba(96, 118, 200, 0.35)";
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, width - 1, height - 1);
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
      // Restart the fade so a new message visibly arrives.
      el.message.classList.remove("is-fresh");
      void el.message.offsetWidth;
      el.message.classList.add("is-fresh");
    }
  }
}

function line(ctx, x1, y1, x2, y2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

// A four-point star sparkle, the garden's glitter.
function sparkle(ctx, x, y, radius, alpha, color) {
  if (alpha <= 0.01 || radius <= 0.4) return;
  ctx.save();
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(x, y - radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.quadraticCurveTo(x, y, x, y + radius);
  ctx.quadraticCurveTo(x, y, x - radius, y);
  ctx.quadraticCurveTo(x, y, x, y - radius);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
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

// Stroke an arch outline centred on (cx, cy): two legs and a half dome.
function archStroke(ctx, cx, cy, width, height) {
  const left = cx - width / 2;
  const top = cy - height / 2;
  ctx.beginPath();
  ctx.moveTo(left, top + height);
  ctx.lineTo(left, top + width / 2);
  ctx.arc(cx, top + width / 2, width / 2, Math.PI, 0);
  ctx.lineTo(left + width, top + height);
  ctx.stroke();
}
