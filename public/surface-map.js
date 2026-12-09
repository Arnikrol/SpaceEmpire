/**
 * One world's surface: its own ground, in its own colours, flat enough to build on.
 *
 * The owner, 2026-12-02: *"please create a new map for the planet surface based on their size and color use similar
 * colors for the surface and lets have at least 50% flat surface we can place buildings only on flat surface"*.
 *
 * Three things follow from that sentence, and this module is all three:
 *
 * 1. **A map per world.** The studio board is one landscape; each world reads it through its own symmetry (rotation and
 *    mirror) folded from its id, so two terrans are two coastlines and not one copied twice.
 * 2. **The world's own colours.** `SURFACE_TYPES` carries the sea share and the palette of each planet type, taken from
 *    the type's own colour in `empire-rules.js` — a volcanic world is basalt and ember, an ice world is white and blue,
 *    and a terran world is the green one.
 * 3. **Flat ground.** `flatten` eases the local relief of the low country out until the share of buildable land reaches
 *    `target` (half, by the owner's rule). `flatEnough` is the same test the palette and the placement use, so what the
 *    ground says is flat is what a building may stand on, at any grid resolution — the limit is an angle, not a number.
 *
 * The module is pure: a seed, a board and a type in, heights and a palette out. No DOM, no clock, so `tests/surface.
 * test.js` can hold it to its promises.
 */

/**
 * The steepest ground a building may stand on, as the rise across one sample of a `SURFACE_REFERENCE`-square world —
 * about 12° at the world's relief. Slopes are physical, so the limit is per *resolution*: a plan worked out on a coarse
 * grid is held to a coarser number of the same angle, and a world checked at 1024² to this one.
 */
export const SURFACE_LIMIT = 0.004;
export const SURFACE_REFERENCE = 1024;

/** The per-sample grade limit at a given grid resolution, which is the same angle at every resolution. */
export const limitFor = (resolution) =>
  SURFACE_LIMIT * (SURFACE_REFERENCE / Math.max(8, Number(resolution) || SURFACE_REFERENCE));

/**
 * What each planet type does to the same board. `sea` is the share under the water line, `snow` the land height the
 * snow line sits at (1.2 means the summits never reach it), `flat` the share of the land the flattening pass must
 * leave buildable, `trees` the share of a wood this world keeps, and the palette is the type's own colour family.
 */
export const SURFACE_TYPES = Object.freeze({
  terran: {
    sea: 0.28, snow: 0.9, flat: 0.55, trees: 1, water: { shallow: '#3fb5c8', deep: '#0a2a4a' },
    palette: { sea: '#24405a', shore: '#cdbb92', low: '#6b9350', mid: '#4d7a3b', high: '#647a45', dry: '#8b8759', rock: '#8d8478', peak: '#a8aaa4', snow: '#eef3f6' },
  },
  ocean: {
    sea: 0.62, snow: 0.94, flat: 0.5, trees: 0.85, water: { shallow: '#48cbdb', deep: '#061f3c' },
    palette: { sea: '#12395c', shore: '#c9c39a', low: '#5f8f6a', mid: '#3f7a55', high: '#5c7f63', dry: '#8a8a5f', rock: '#7d858c', peak: '#9aa7ae', snow: '#e8f2f7' },
  },
  barren: {
    sea: 0.05, snow: 1.2, flat: 0.6, trees: 0.12, water: { shallow: '#7d6a52', deep: '#241a10' },
    palette: { sea: '#26303a', shore: '#9c9280', low: '#8e8578', mid: '#7d7469', high: '#6e675f', dry: '#8a7f6c', rock: '#5f5a55', peak: '#9a948c', snow: '#d8d3cc' },
  },
  volcanic: {
    sea: 0.03, snow: 1.2, flat: 0.6, trees: 0.08, water: { shallow: '#d1602a', deep: '#4a1206' },
    // Basalt against ember, not one brown sheet: a volcanic world still has to read as ground from the town shot, and a
    // narrow ramp of similar browns reads as haze.
    palette: { sea: '#2e1a14', shore: '#8a6047', low: '#3c2b26', mid: '#4f352c', high: '#6b4433', dry: '#9a5730', rock: '#33262a', peak: '#c2703a', snow: '#e2c4a8' },
  },
  ice: {
    sea: 0.22, snow: 0.42, flat: 0.58, trees: 0.06, water: { shallow: '#9fdcf0', deep: '#123a5c' },
    palette: { sea: '#1e3f5c', shore: '#b9cdd8', low: '#cfe0ea', mid: '#b8cfdd', high: '#a6c0d2', dry: '#cdd8de', rock: '#8fa4b3', peak: '#dceaf2', snow: '#f2f8fb' },
  },
  gas: {
    // A gas giant has no ground at all; what the view shows is its cloud deck, so the "land" is one wide banded plain.
    sea: 0.0, snow: 1.2, flat: 0.8, trees: 0, water: { shallow: '#7a6aa0', deep: '#2b1f3a' },
    palette: { sea: '#2b1f3a', shore: '#4a3a5e', low: '#5b4570', mid: '#6b5285', high: '#7d5f96', dry: '#8e6fa4', rock: '#6a4f7d', peak: '#a98bc0', snow: '#d6c4e6' },
  },
  desert: {
    // The owner's arid world (2026-12-04): a lower sea so the hollows hold lakes, sand and stone in place of the green,
    // a snow line only the ranges reach, and a fifth of the trees — the oases are where the palms stand.
    sea: 0.2, snow: 0.85, flat: 0.62, trees: 0.2, water: { shallow: '#6fc0c8', deep: '#123c4a' },
    palette: { sea: '#1d4a56', shore: '#d8c39a', low: '#c9b083', mid: '#b89a6e', high: '#a3835c', dry: '#c4a878', rock: '#9a8168', peak: '#b09a80', snow: '#efe6d6' },
  },
});

/** The type's rules, with `terran` as the answer to a type this table has not met. */
export const typeOf = (type) => SURFACE_TYPES[type] ?? SURFACE_TYPES.terran;

/**
 * The surface a world actually wears. Most worlds wear their own type; **one terran in five is arid** — a desert is
 * the same plan of ground read as an arid world (the owner, 2026-12-04), and which terran is the world's own, hashed
 * from its id so the same world is the same place every time it is opened.
 */
export function surfaceTypeOf(system) {
  if (typeof system === 'string') return typeOf(system);
  const type = system?.type ?? 'terran';
  if (type !== 'terran') return typeOf(type) === SURFACE_TYPES.terran ? type : type;
  const name = String(system?.id ?? '');
  let hash = 2166136261;
  for (let index = 0; index < name.length; index += 1) {
    hash ^= name.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 5 === 0 ? 'desert' : 'terran';
}

/**
 * The world as the one map repeated — the owner's 2026-12-04 rule: *"use current map as a tile for a bigger map, do
 * not scale anything, just add 10 more tiles"*. Four tiles across and three deep, and every odd tile is the map
 * **mirrored** through the seam, so a coast meets a coast and a captain walks across without a cliff.
 *
 * `local(x, z)` is the world point read back onto the one map: the tile it falls in, its coordinates on that tile,
 * and the map point (in [-span/2, span/2]) the mirror folds it to. `toWorld(mapX, mapZ, tileX, tileZ)` is the
 * inverse, which is what `oreSeatCopies` needs to stand the map's own ore on every tile.
 */
export function tiledWorld(span, tilesX = 1, tilesZ = 1) {
  const worldX = span * tilesX;
  const worldZ = span * tilesZ;
  const fold = (value, tiles) => {
    const edge = -((tiles * span) / 2);
    const slot = Math.min(tiles - 1, Math.max(0, Math.floor((value - edge) / span)));
    const within = Math.min(span, Math.max(0, value - edge - slot * span));
    const mirrored = slot % 2 === 1;
    return { tile: slot, u: within, map: (mirrored ? span - within : within) - span / 2 };
  };
  return Object.freeze({
    span,
    tilesX,
    tilesZ,
    worldX,
    worldZ,
    local(x, z) {
      const ix = fold(x, tilesX);
      const iz = fold(z, tilesZ);
      return { ux: ix.tile, uz: iz.tile, x: ix.map, z: iz.map };
    },
    toWorld(mapX, mapZ, tileX = 0, tileZ = 0) {
      const u = Math.min(span, Math.max(0, mapX + span / 2));
      const v = Math.min(span, Math.max(0, mapZ + span / 2));
      const withinX = tileX % 2 === 1 ? span - u : u;
      const withinZ = tileZ % 2 === 1 ? span - v : v;
      return {
        x: -(worldX / 2) + tileX * span + withinX,
        z: -(worldZ / 2) + tileZ * span + withinZ,
      };
    },
    /** The same inverse under the name the tiling tests read it by. */
    at(mapX, mapZ, tileX = 0, tileZ = 0) {
      return this.toWorld(mapX, mapZ, tileX, tileZ);
    },
    tiles() {
      const all = [];
      for (let iz = 0; iz < tilesZ; iz += 1) {
        for (let ix = 0; ix < tilesX; ix += 1) all.push({ ix, iz });
      }
      return all;
    },
  });
}

/** A stable number from a world's own identity: its id, its type and its size, so a world's ground never changes. */
export function surfaceSeed(system) {
  const text = `${system?.id ?? 'world'}|${system?.type ?? 'terran'}|${system?.size ?? 1}`;
  let hash = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16_777_619) >>> 0;
  }
  return hash >>> 0;
}

/**
 * The board read through one of eight symmetries, so each world gets a different coastline out of one landscape: four
 * turns and their mirrors. `u`/`v` are 0–1 across the board.
 */
function symmetryOf(seed) {
  const turn = seed & 3;
  const mirror = (seed >>> 2) & 1;
  return (board, grid, u, v) => {
    let x = u;
    let y = v;
    if (mirror) x = 1 - x;
    for (let step = 0; step < turn; step += 1) {
      const swap = x;
      x = y;
      y = 1 - swap;
    }
    const ix = Math.min(grid - 1, Math.max(0, Math.round(x * (grid - 1))));
    const iy = Math.min(grid - 1, Math.max(0, Math.round(y * (grid - 1))));
    return board[iy * grid + ix] ?? 0;
  };
}

/**
 * Rank the field so the shares are the plan's own: `sea` of it under the water line, a hand's width of beach above it,
 * and the land easing from shore to summit. Same contract the golden ground used, so a coast slopes into the water on
 * both sides of the line.
 */
function rankInto(values, sea, beach = 0.025) {
  const order = Array.from(values.keys()).sort((a, b) => values[a] - values[b]);
  const out = new Float32Array(values.length);
  const beachEdge = Math.min(0.97, sea + beach);
  order.forEach((index, rank) => {
    const n = rank / Math.max(1, order.length - 1);
    if (n <= sea) {
      out[index] = (n / Math.max(1e-6, sea)) * 0.26;
      return;
    }
    if (n <= beachEdge) {
      out[index] = 0.26 + ((n - sea) / Math.max(1e-6, beachEdge - sea)) * 0.012;
      return;
    }
    const k = (n - beachEdge) / Math.max(1e-6, 1 - beachEdge);
    out[index] = 0.272 + Math.pow(k, 1.35) * (1 - 0.272);
  });
  return out;
}

/** How steep the ground is at a sample: the rise across one sample, from central differences. */
export function gradeOf(heights, resolution, ix, iy) {
  const stride = resolution + 1;
  const left = heights[iy * stride + Math.max(0, ix - 1)] ?? 0;
  const right = heights[iy * stride + Math.min(resolution, ix + 1)] ?? 0;
  const up = heights[Math.max(0, iy - 1) * stride + ix] ?? 0;
  const down = heights[Math.min(resolution, iy + 1) * stride + ix] ?? 0;
  return Math.hypot(right - left, down - up) * 0.5;
}

/** The share of the land that is flat enough to build on — the number the owner's half is measured against. */
export function flatShareOf(heights, resolution, seaLevel, limit = null) {
  const grade = limit ?? limitFor(resolution);
  let land = 0;
  let flat = 0;
  for (let iy = 0; iy <= resolution; iy += 1) {
    for (let ix = 0; ix <= resolution; ix += 1) {
      const sample = heights[iy * (resolution + 1) + ix] ?? 0;
      if (sample <= seaLevel) continue;
      land += 1;
      if (gradeOf(heights, resolution, ix, iy) <= grade) flat += 1;
    }
  }
  return land ? flat / land : 0;
}

/**
 * The broad shape of the country without its local bumps — what a plain is made of. */
function blurOf(heights, resolution, passes = 6) {
  const stride = resolution + 1;
  let field = Float32Array.from(heights);
  let out = new Float32Array(heights.length);
  for (let pass = 0; pass < passes; pass += 1) {
    for (let iy = 0; iy <= resolution; iy += 1) {
      for (let ix = 0; ix <= resolution; ix += 1) {
        let sum = 0;
        let count = 0;
        for (let dz = -1; dz <= 1; dz += 1) {
          const y = iy + dz;
          if (y < 0 || y > resolution) continue;
          for (let dx = -1; dx <= 1; dx += 1) {
            const x = ix + dx;
            if (x < 0 || x > resolution) continue;
            sum += field[y * stride + x];
            count += 1;
          }
        }
        out[iy * stride + ix] = sum / count;
      }
    }
    const swap = field;
    field = out;
    out = swap;
  }
  return field;
}

/**
 * Flat where a colony needs it, rugged where a map wants it.
 *
 * The field that comes out of the rank is *uniform*: every step up the land is as likely as every other, so it climbs the
 * whole height range in local jerks and almost none of it takes a foundation. Rescaling that noise does not help, which
 * is why this works the other way round — the plains are the blurred country (a plain by construction, with a little
 * roll left in it), the ranges are the original field, and a line across the land decides which is which.
 *
 * The line is what gets tuned: it is bisected until the share of buildable land reaches `target`, so the ranges take up
 * exactly the room the owner's half leaves them.
 */
function flatten(heights, resolution, seaLevel, { limit = null, target = 0.55, roll = 0.016 } = {}) {
  const grade = limit ?? limitFor(resolution);
  const stride = resolution + 1;
  const smoothstep = (edge0, edge1, value) => {
    const t = Math.min(1, Math.max(0, (value - edge0) / Math.max(1e-6, edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  const shape = (plains, line) => {
    const field = new Float32Array(heights.length);
    for (let iy = 0; iy <= resolution; iy += 1) {
      for (let ix = 0; ix <= resolution; ix += 1) {
        const index = iy * stride + ix;
        const sample = heights[index];
        // How far up the land this sample is, 0 at the shore and 1 at the summit: the plains are the low part.
        const land = (sample - seaLevel) / Math.max(1e-6, 1 - seaLevel);
        const keep = smoothstep(line, line + 0.16, land);
        // The coast keeps its own slope. A plain whose every sample is held at one height would drop a wall into the sea,
        // and a wall is the staircase the owner would be looking at instead of a shoreline.
        const coast = smoothstep(0, 0.07, land);
        const shaped = plains[index] + (sample - plains[index]) * keep;
        field[index] = Math.min(1, Math.max(0, coast * shaped + (1 - coast) * sample));
      }
    }
    return field;
  };
  // The line across the land is bisected: higher means less high country and more plain, so the share climbs with it.
  const bestLineFor = (plains) => {
    let low = -0.4;
    let high = 1.3;
    let best = shape(plains, 0.62);
    let bestShare = flatShareOf(best, resolution, seaLevel, grade);
    for (let step = 0; step < 12; step += 1) {
      const line = (low + high) / 2;
      const field = shape(plains, line);
      const share = flatShareOf(field, resolution, seaLevel, grade);
      if (share > bestShare) {
        best = field;
        bestShare = share;
      }
      if (share < target) low = line;
      else high = line;
    }
    return { field: best, share: bestShare };
  };
  let best = heights;
  let bestShare = flatShareOf(heights, resolution, seaLevel, grade);
  // How much blur a plain needs depends on how broken the country is: a world that is mostly sea has its land in narrow
  // strips, and a strip needs a longer average before it lies flat. The gentlest blur that reaches the target wins, so
  // the ranges keep their edges wherever they can.
  for (const passes of [48, 96, 160, 240]) {
    const broad = blurOf(heights, resolution, passes);
    const answer = bestLineFor(countryOf(heights, resolution, broad, roll));
    if (answer.share > bestShare) {
      best = answer.field;
      bestShare = answer.share;
    }
    if (bestShare >= target) break;
  }
  return best;
}

/**
 * What the plains are made of: the broad country with a roll in it. The roll is the field's own mid-scale band — a
 * shorter blur minus the long one — scaled to `amplitude`, so a plain is gentle ground and not a billiard table while
 * still staying under the grade a foundation needs. Scaling the *removed* detail would not do: after a long blur there
 * is none of it left, which is how a "flat" world ends up a sheet of one colour.
 */
function countryOf(heights, resolution, broad, amplitude) {
  const detail = blurOf(heights, resolution, 5);
  const roll = new Float32Array(heights.length);
  let peak = 0;
  for (let index = 0; index < roll.length; index += 1) {
    roll[index] = detail[index] - broad[index];
    peak = Math.max(peak, Math.abs(roll[index]));
  }
  const scale = peak > 1e-9 ? amplitude / peak : 0;
  const out = new Float32Array(heights.length);
  for (let index = 0; index < out.length; index += 1) {
    out[index] = Math.min(1, Math.max(0, broad[index] + roll[index] * scale));
  }
  return out;
}

/**
 * A whole world's ground: the studio board read through the world's own symmetry, ranked to its type's sea share and
 * then flattened until at least `target` of the land will take a building.
 *
 * The planning happens on a coarser grid than the board (`work` a side, 256 by default) and the answer is read back up:
 * the shape of a coastline is a hundred samples wide, and a million-cell rank and relaxation on the way into a planet
 * costs seconds of the owner's time for detail the mesh does not show.
 */
export function buildSurface({ board, grid, system, target = null, work = 256 } = {}) {
  const type = typeOf(system?.type);
  const seed = surfaceSeed(system);
  const size = Math.max(1, Math.min(8, Number(system?.size) || 1));
  const read = symmetryOf(seed);
  const coarse = Math.max(24, Math.min(work, grid - 1));
  const raw = new Float32Array(coarse * coarse);
  for (let iy = 0; iy < coarse; iy += 1) {
    for (let ix = 0; ix < coarse; ix += 1) {
      raw[iy * coarse + ix] = read(board, grid, ix / (coarse - 1), iy / (coarse - 1));
    }
  }
  const seaLevel = 0.26;
  const ranked = rankInto(raw, type.sea);
  // A big world is gentler than a small one: more room is what the owner asked the growth for, and a size-8 world that
  // is as broken as a size-1 one gives the room back in cliffs.
  const wanted = target ?? Math.max(type.flat, 0.5 + (size - 1) * 0.01);
  const plan = flatten(ranked, coarse - 1, seaLevel, { target: Math.min(0.85, wanted) });
  const heights = grid - 1 === coarse - 1 ? plan : upsample(plan, coarse - 1, grid - 1);
  return {
    heights,
    resolution: grid - 1,
    seaLevel,
    palette: type.palette,
    water: type.water,
    type: system?.type ?? 'terran',
    seed,
    flatShare: flatShareOf(heights, grid - 1, seaLevel),
  };
}

/** Read a plan up to the board's grid, bilinear so the ground stays a surface and not a quilt of squares. */
function upsample(plan, from, to) {
  const source = from + 1;
  const stride = to + 1;
  const out = new Float32Array(stride * stride);
  for (let iy = 0; iy <= to; iy += 1) {
    const y = (iy / to) * from;
    const y0 = Math.min(from, Math.floor(y));
    const y1 = Math.min(from, y0 + 1);
    const ty = y - y0;
    for (let ix = 0; ix <= to; ix += 1) {
      const x = (ix / to) * from;
      const x0 = Math.min(from, Math.floor(x));
      const x1 = Math.min(from, x0 + 1);
      const tx = x - x0;
      const a = plan[y0 * source + x0] ?? 0;
      const b = plan[y0 * source + x1] ?? a;
      const c = plan[y1 * source + x0] ?? a;
      const d = plan[y1 * source + x1] ?? c;
      out[iy * stride + ix] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
  }
  return out;
}

/**
 * The land's colour ramp, from the water's edge to the summit: the shore, then the type's greens, its dries, its stone
 * and its peak. `colourAt` walks it and *blends* between the stops, which is what keeps a coast a coast instead of a
 * staircase: a height grid can only colour one vertex at a time, and a band with hard edges reads as a printed step the
 * width of a quad.
 */
const LAND_RAMP = Object.freeze([
  [0, 'shore'], [0.035, 'low'], [0.28, 'mid'], [0.48, 'high'], [0.62, 'dry'], [0.8, 'rock'], [1, 'peak'],
]);

/** Blend two `#rrggbb` colours, so a band edge is a gradient rather than a step. */
function mixHex(from, to, t) {
  if (t <= 0) return from;
  if (t >= 1) return to;
  const parse = (hex) => {
    const value = Number.parseInt(String(hex).slice(1), 16);
    return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
  };
  const a = parse(from);
  const b = parse(to);
  const channel = (index) => Math.round(a[index] + (b[index] - a[index]) * t).toString(16).padStart(2, '0');
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

/**
 * The ground's colour at a sample: water, then the type's own ramp from shore to summit, shaded by how steep the ground
 * is. The bands are the palette's, so an ice world reads as white and a volcanic one as basalt without any per-type code
 * here.
 */
export function colourAt(palette, sample, slope, seaLevel, snowLine = 0.9) {
  const bands = palette ?? SURFACE_TYPES.terran.palette;
  if (sample <= seaLevel) return bands.sea;
  const land = (sample - seaLevel) / Math.max(1e-6, 1 - seaLevel);
  if (land >= snowLine) return bands.snow;
  let colour = bands.peak;
  for (let index = 1; index < LAND_RAMP.length; index += 1) {
    const [edge, name] = LAND_RAMP[index];
    if (land > edge) continue;
    const [previousEdge, previousName] = LAND_RAMP[index - 1];
    const t = (land - previousEdge) / Math.max(1e-6, edge - previousEdge);
    colour = mixHex(bands[previousName] ?? bands.low, bands[name] ?? bands.peak, t);
    break;
  }
  // A cliff is stone whatever its height: steepness blends the band toward the rock face (or the bare peak above it).
  const steep = Math.min(1, Math.max(0, (slope - 0.3) / 0.35));
  if (steep <= 0) return colour;
  return mixHex(colour, land > 0.8 ? bands.peak : bands.rock, steep);
}

/** Does a building fit at this sample? Above the water, on ground within the limit, and off the summit. */
export function flatEnough(heights, resolution, ix, iy, seaLevel, limit = null) {
  const stride = resolution + 1;
  const x = Math.min(resolution, Math.max(0, Math.round(ix)));
  const y = Math.min(resolution, Math.max(0, Math.round(iy)));
  const sample = heights[y * stride + x] ?? 0;
  if (sample <= seaLevel + 0.004) return false;
  return gradeOf(heights, resolution, x, y) <= (limit ?? limitFor(resolution));
}
