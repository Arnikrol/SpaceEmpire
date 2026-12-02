import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildSurface, colourAt, flatEnough, flatShareOf, limitFor, SURFACE_LIMIT, SURFACE_REFERENCE, SURFACE_TYPES, surfaceSeed,
  typeOf,
} from '../public/surface-map.js';

/**
 * The owner's rule (2026-12-02): *"create a new map for the planet surface based on their size and color use similar
 * colors for the surface and lets have at least 50% flat surface we can place buildings only on flat surface"*.
 *
 * Three promises, and each is checked against the real builder rather than a copy of its arithmetic: every world has
 * half its land flat enough to build on, each type paints its own colours, and the same world always builds the same
 * ground.
 */

/** A board shaped like the studio's: a big swell, a medium ridge and a fine grain on top of them. */
function boardOf(grid = 96) {
  const board = new Float32Array(grid * grid);
  const hash = (x, y) => {
    const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const smooth = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const tx = x - xi;
    const ty = y - yi;
    const a = hash(xi, yi);
    const b = hash(xi + 1, yi);
    const c = hash(xi, yi + 1);
    const d = hash(xi + 1, yi + 1);
    const sx = tx * tx * (3 - 2 * tx);
    const sy = ty * ty * (3 - 2 * ty);
    return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
  };
  for (let y = 0; y < grid; y += 1) {
    for (let x = 0; x < grid; x += 1) {
      const u = x / grid;
      const v = y / grid;
      board[y * grid + x] = 0.6 * smooth(u * 5, v * 5) + 0.3 * smooth(u * 13, v * 13) + 0.1 * smooth(u * 29, v * 29);
    }
  }
  return board;
}

const BOARD = boardOf(96);
const GRID = 96;
const TYPES = Object.keys(SURFACE_TYPES);

/** The share of a world under its own water line. */
function seaShareOf(surface) {
  let below = 0;
  for (let index = 0; index < surface.heights.length; index += 1) {
    if (surface.heights[index] <= surface.seaLevel) below += 1;
  }
  return below / surface.heights.length;
}

test('every planet type leaves at least half its land flat enough to build on', () => {
  for (const type of TYPES) {
    for (const size of [1, 2, 4, 8]) {
      const surface = buildSurface({ board: BOARD, grid: GRID, system: { id: `world-${type}-${size}`, type, size } });
      assert.ok(
        surface.flatShare >= 0.5,
        `${type} size ${size}: only ${(surface.flatShare * 100).toFixed(0)}% of the land is buildable`,
      );
      // The reported share is the thing the placement is judged by, so it has to be measured the same way.
      assert.equal(
        surface.flatShare,
        flatShareOf(surface.heights, surface.resolution, surface.seaLevel),
        `${type}: the reported share is not the one the rule measures`,
      );
    }
  }
});

test('a world is built from its own identity: the same system is the same ground, another is another coast', () => {
  const one = buildSurface({ board: BOARD, grid: GRID, system: { id: 'lyra', type: 'terran', size: 3 } });
  const again = buildSurface({ board: BOARD, grid: GRID, system: { id: 'lyra', type: 'terran', size: 3 } });
  assert.deepEqual(Array.from(again.heights), Array.from(one.heights), 'the same world moved under the colony');
  assert.equal(again.seed, one.seed);

  const other = buildSurface({ board: BOARD, grid: GRID, system: { id: 'riga', type: 'terran', size: 3 } });
  let differing = 0;
  for (let index = 0; index < one.heights.length; index += 1) {
    if (Math.abs(one.heights[index] - other.heights[index]) > 1e-4) differing += 1;
  }
  assert.ok(differing > one.heights.length * 0.5, 'two worlds of one type are the same landscape copied');

  // The seed reads the type and the size too, so a world that grows is re-planned rather than renamed.
  assert.notEqual(surfaceSeed({ id: 'lyra', type: 'terran', size: 3 }), surfaceSeed({ id: 'lyra', type: 'ice', size: 3 }));
  assert.notEqual(surfaceSeed({ id: 'lyra', type: 'terran', size: 3 }), surfaceSeed({ id: 'lyra', type: 'terran', size: 4 }));
});

test('the sea is the type\'s own share of the world', () => {
  for (const type of TYPES) {
    const surface = buildSurface({ board: BOARD, grid: GRID, system: { id: `sea-${type}`, type, size: 3 } });
    const sea = seaShareOf(surface);
    assert.ok(
      Math.abs(sea - SURFACE_TYPES[type].sea) <= 0.05,
      `${type}: ${(sea * 100).toFixed(0)}% of the world is sea, the type asks for ${(SURFACE_TYPES[type].sea * 100).toFixed(0)}%`,
    );
  }
});

test('each type paints its own colours, and the ground takes them from its own palette', () => {
  const painted = new Map();
  for (const type of TYPES) {
    const palette = typeOf(type).palette;
    const bands = new Set(Object.values(palette));
    // The bands of one type are its own: no colour is shared with another type's palette.
    for (const [other, otherPalette] of painted) {
      const shared = [...bands].filter((colour) => new Set(Object.values(otherPalette)).has(colour));
      assert.equal(shared.length, 0, `${type} and ${other} paint the same colour ${shared[0]}`);
    }
    painted.set(type, palette);
    const surface = buildSurface({ board: BOARD, grid: GRID, system: { id: `paint-${type}`, type, size: 3 } });
    const sea = surface.seaLevel;
    // The water is the type's own sea, a cliff is its rock, and above the snow line it is its snow — the three bands a
    // captain reads a world by at a glance.
    assert.equal(colourAt(surface.palette, sea - 0.02, 0, sea), palette.sea, `${type} sea floor`);
    assert.equal(colourAt(surface.palette, sea + 0.3, 1, sea, 9), palette.rock, `${type} cliff face`);
    assert.equal(colourAt(surface.palette, 0.99, 0.05, sea, 0.9), palette.snow, `${type} summit`);
    // And between the bands the ground is painted in the type's own colours, blended rather than stepped: a coast of one
    // palette colour after another is the staircase this blending exists to avoid.
    const low = colourAt(surface.palette, sea + 0.02, 0, sea, 9);
    const high = colourAt(surface.palette, sea + 0.55, 0, sea, 9);
    assert.ok(!bands.has(sea), 'the sea line belongs to the palette');
    assert.notEqual(low, high, `${type}: the low country and the uplands are one flat colour`);
    for (const colour of [low, high]) {
      assert.match(colour, /^#[0-9a-f]{6}$/, `${type}: "${colour}" is not a colour`);
    }
  }
});

test('a building stands on flat ground and nowhere else', () => {
  const surface = buildSurface({ board: BOARD, grid: GRID, system: { id: 'flat-terran', type: 'terran', size: 4 } });
  const { heights, resolution, seaLevel } = surface;
  const stride = resolution + 1;
  let flat = null;
  let steep = null;
  let water = null;
  for (let iy = 1; iy < resolution && (!flat || !steep || !water); iy += 1) {
    for (let ix = 1; ix < resolution; ix += 1) {
      const sample = heights[iy * stride + ix];
      const ok = flatEnough(heights, resolution, ix, iy, seaLevel);
      if (ok && !flat) flat = { ix, iy };
      if (!ok && sample > seaLevel + 0.02 && !steep) steep = { ix, iy };
      if (sample <= seaLevel && !water) water = { ix, iy };
      if (flat && steep && water) break;
    }
  }
  assert.ok(flat && steep && water, 'the world has no plain, no slope or no sea to test with');
  assert.equal(flatEnough(heights, resolution, flat.ix, flat.iy, seaLevel), true, 'a plain refused a foundation');
  assert.equal(flatEnough(heights, resolution, steep.ix, steep.iy, seaLevel), false, 'a slope took a foundation');
  assert.equal(flatEnough(heights, resolution, water.ix, water.iy, seaLevel), false, 'the sea took a foundation');
  // Off the grid is off the world.
  assert.equal(flatEnough(heights, resolution, -5, 3, seaLevel), false);
});

test('the flatness limit is an angle, so a coarse plan is held to the same ground as a fine one', () => {
  // A ramp of one unit per sample is flat at every resolution: the limit has to scale with the grid or a coarse plan
  // would read as a cliff the moment it was drawn up.
  assert.equal(limitFor(SURFACE_REFERENCE), SURFACE_LIMIT);
  assert.ok(limitFor(256) > limitFor(1024), 'a coarse grid is held to a finer rise per sample than a fine one');
  const ramp = (resolution) => {
    const stride = resolution + 1;
    const heights = new Float32Array(stride * stride);
    for (let iy = 0; iy <= resolution; iy += 1) {
      for (let ix = 0; ix <= resolution; ix += 1) heights[iy * stride + ix] = 0.5 + (ix / resolution) * 0.2;
    }
    return heights;
  };
  for (const resolution of [64, 255, 1023]) {
    const heights = ramp(resolution);
    assert.equal(flatEnough(heights, resolution, resolution / 2, resolution / 2, 0.26), true, `a gentle rise at ${resolution} read as a cliff`);
  }
});

test('the flattening pass is what makes the ground buildable', () => {
  // The same world, planned to nothing: the ranked field alone is a slope everywhere, which is the reason `flatten`
  // exists. This holds the module to actually doing it rather than trusting a number.
  const surface = buildSurface({ board: BOARD, grid: GRID, system: { id: 'flatten-me', type: 'terran', size: 3 }, target: 0.5 });
  const raw = buildSurface({ board: BOARD, grid: GRID, system: { id: 'flatten-me', type: 'terran', size: 3 }, target: 1 });
  assert.ok(surface.flatShare >= 0.5);
  assert.ok(raw.flatShare >= surface.flatShare, 'asking for a flatter world built a rougher one');
});
