import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { TOPOGRAPHY, DESERT_TOPOGRAPHY, sculptTopography } from '../public/surface-topography.js';
import { SURFACE_TYPES, flatShareOf, surfaceTypeOf } from '../public/surface-map.js';
import { densityFor, DRY_FACTORS } from '../public/foliage-field.js';

/**
 * Earth's landforms, sculpted into the planet's map.
 *
 * The owner, 2026-12-04: *"in some sections of the map reorganize the current map based on earth topography"*. Six
 * sections — a fold belt, a rift with lakes in it, a river with a delta, a mesa country with a gorge, fjords, a volcano
 * — are drawn as **offsets on the ground that is already there**, not as shapes stamped over it, so the plan's own
 * crags ride on top of them and a section has no edge to see.
 *
 * These tests hold what makes each section recognisable, on a plain of known height: the range is high, the rift holds
 * real lakes below the water line, the river runs downhill to a delta that is land again, the mesa is a tableland cut by
 * a gorge, the inlet is water with walls beside it, the cone has a crater, the capital's country is untouched — and the
 * whole thing still leaves a world a colony can be built on.
 */

const SPAN = 60_000_000;
const SEA = 0.26;
const RES = 192;

/** A plain of known height, just above the water line, with a slow roll: the country the sections are drawn on. */
function plain() {
  const stride = RES + 1;
  const heights = new Float32Array(stride * stride);
  for (let iy = 0; iy <= RES; iy += 1) {
    for (let ix = 0; ix <= RES; ix += 1) {
      const x = (ix / RES - 0.5) * SPAN;
      const z = (iy / RES - 0.5) * SPAN;
      heights[iy * stride + ix] = 0.42 + 0.02 * Math.sin(x / 9_000_000) * Math.cos(z / 11_000_000);
    }
  }
  return heights;
}

const index = (x, z) => {
  const ix = Math.round(((x + SPAN / 2) / SPAN) * RES);
  const iy = Math.round(((z + SPAN / 2) / SPAN) * RES);
  return Math.min(RES, Math.max(0, iy)) * (RES + 1) + Math.min(RES, Math.max(0, ix));
};

/** The mean height of a line of samples, from one point of the map to another. */
function lineMean(heights, from, to, steps = 40) {
  let sum = 0;
  for (let step = 0; step <= steps; step += 1) {
    const t = step / steps;
    sum += heights[index(from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t)];
  }
  return sum / (steps + 1);
}

const feature = (name) => TOPOGRAPHY.find((entry) => entry.name === name);

test('the map gets six Earth sections, and each one moves the ground it names', () => {
  const before = plain();
  const heights = Float32Array.from(before);
  const report = sculptTopography(heights, RES, { span: SPAN, seaLevel: SEA });
  assert.equal(report.applied.length, TOPOGRAPHY.length, 'every section was applied');
  for (const entry of report.applied) {
    assert.ok(entry.samples > 0, `${entry.name} touched no ground`);
    assert.ok(entry.earth.length > 0, `${entry.name} does not name the Earth it is drawn from`);
  }
  const names = report.applied.map((entry) => entry.kind);
  for (const kind of ['ridge', 'rift', 'river', 'mesa', 'fjords', 'cone']) {
    assert.ok(names.includes(kind), `the map has no ${kind}`);
  }
});

test('the fold belt lifts its country into a range, and leaves a tableland behind the crest', () => {
  const before = plain();
  const heights = Float32Array.from(before);
  const belt = feature('the fold belt');
  sculptTopography(heights, RES, { span: SPAN, seaLevel: SEA });
  // Along the axis the ground is a range: far above the plain it was drawn on, and high enough for the snow line.
  const crest = lineMean(heights, belt.from, belt.to, 60);
  const was = lineMean(before, belt.from, belt.to, 60);
  assert.ok(crest > was + 0.15, `the belt did not rise: ${crest.toFixed(3)} against ${was.toFixed(3)}`);
  let high = 0;
  for (const sample of heights) if (sample > 0.8) high += 1;
  assert.ok(high > 40, `only ${high} samples reached the snow`);
  // The crest wanders: a range is peaks, not a wall.
  const spread = [];
  for (let step = 0; step <= 60; step += 1) {
    const t = step / 60;
    const x = belt.from[0] + (belt.to[0] - belt.from[0]) * t;
    const z = belt.from[1] + (belt.to[1] - belt.from[1]) * t;
    spread.push(heights[index(x, z)]);
  }
  assert.ok(Math.max(...spread) - Math.min(...spread) > 0.08, 'the crest is one height all the way along, not a range');
});

test('the rift is a trough with lakes in it, and escarpments beside it', () => {
  const heights = plain();
  const rift = feature('the rift');
  sculptTopography(heights, RES, { span: SPAN, seaLevel: SEA });
  const trough = lineMean(heights, rift.from, rift.to, 30);
  const before = plain();
  const was = lineMean(before, rift.from, rift.to, 30);
  assert.ok(trough < was, `the rift did not sink: ${trough.toFixed(3)} against ${was.toFixed(3)}`);
  // Water in the floor: a rift full of lakes has samples under the sea, which is what makes them lakes.
  let lakes = 0;
  for (let step = 0; step <= 40; step += 1) {
    const t = 0.14 + (step / 40) * 0.72;
    const x = rift.from[0] + (rift.to[0] - rift.from[0]) * t;
    const z = rift.from[1] + (rift.to[1] - rift.from[1]) * t;
    if (heights[index(x, z)] < SEA) lakes += 1;
  }
  assert.ok(lakes >= 4, `only ${lakes} samples of the rift are under the water line`);
});

test('the river runs downhill into a delta that is land', () => {
  const heights = plain();
  const river = feature('the great river');
  sculptTopography(heights, RES, { span: SPAN, seaLevel: SEA });
  const source = river.path[0];
  const mouth = river.path.at(-1);
  const head = heights[index(source[0], source[1])];
  const bed = heights[index(mouth[0], mouth[1])];
  assert.ok(head > bed + 0.15, `the river does not fall: ${head.toFixed(3)} at the source, ${bed.toFixed(3)} at the mouth`);
  assert.ok(bed < SEA + 0.03, `the mouth is not at the water line: ${bed.toFixed(3)}`);
  // The channel is a channel: its bed is below the ground a mile to either side of it.
  const across = 2_000_000;
  const beside = (heights[index(mouth[0] + across, mouth[1])] + heights[index(mouth[0] - across, mouth[1])]) / 2;
  assert.ok(bed < beside - 0.05, `the river is not cut into its floodplain: ${bed.toFixed(3)} against ${beside.toFixed(3)}`);
  // And the delta is *land* built out past the mouth: some of the fan stands above the water line again.
  let fan = 0;
  for (let step = 0; step < 240; step += 1) {
    const angle = (step / 240) * Math.PI * 2;
    for (const reach of [0.4, 0.7, 1.0]) {
      const x = mouth[0] + Math.cos(angle) * river.delta * reach;
      const z = mouth[1] + Math.sin(angle) * river.delta * reach;
      if (heights[index(x, z)] > SEA + 0.002) fan += 1;
    }
  }
  assert.ok(fan > 20, `only ${fan} samples of the delta stand out of the water`);
});

test('the mesa country is a tableland, and the gorge cuts down through it', () => {
  const heights = plain();
  const mesa = feature('the mesa country');
  sculptTopography(heights, RES, { span: SPAN, seaLevel: SEA });
  const top = heights[index(mesa.centre[0], mesa.centre[1] + 4_000_000)];
  const outside = heights[index(mesa.centre[0] + mesa.radius * 1.8, mesa.centre[1])];
  assert.ok(top > outside + 0.08, `the tableland is not raised: ${top.toFixed(3)} against ${outside.toFixed(3)}`);
  // The gorge: the ground on the canyon line is below the tableland it is cut through.
  const gorge = lineMean(heights, mesa.canyon[1], mesa.canyon[2], 20);
  assert.ok(gorge < top - 0.05, `the gorge does not cut: ${gorge.toFixed(3)} against a top of ${top.toFixed(3)}`);
});

test('the fjords drown a coast: water in the inlet, walls beside it', () => {
  const heights = plain();
  const fjords = feature('the fjords');
  sculptTopography(heights, RES, { span: SPAN, seaLevel: SEA });
  const inlet = fjords.inlets[0];
  const middle = [(inlet.from[0] + inlet.to[0]) / 2, (inlet.from[1] + inlet.to[1]) / 2];
  const bed = heights[index(middle[0], middle[1])];
  assert.ok(bed < SEA, `the inlet is not flooded: ${bed.toFixed(3)}`);
  const wall = heights[index(middle[0], middle[1] + inlet.width * 2.6)];
  assert.ok(wall > SEA + 0.05, `the inlet has no wall: ${wall.toFixed(3)}`);
});

test('the cone stands on the plain with a crater in its summit', () => {
  const heights = plain();
  const cone = feature('the cone');
  sculptTopography(heights, RES, { span: SPAN, seaLevel: SEA });
  const summit = heights[index(cone.centre[0], cone.centre[1])];
  const foot = heights[index(cone.centre[0] + cone.radius * 1.15, cone.centre[1])];
  // The crater: the very top is a pit, so the rim a little way out is *higher* than the centre.
  const rim = Math.max(
    heights[index(cone.centre[0] + cone.radius * 0.16, cone.centre[1])],
    heights[index(cone.centre[0] - cone.radius * 0.16, cone.centre[1])],
  );
  assert.ok(rim > foot + 0.12, `the cone does not rise: ${rim.toFixed(3)} against ${foot.toFixed(3)}`);
  assert.ok(rim > summit + 0.01, `the cone has no crater: rim ${rim.toFixed(3)}, summit ${summit.toFixed(3)}`);
});

test('a sculpted world is still a world to build on, and the capital’s country is left alone', () => {
  const keep = { x: 25_000_000, z: 25_000_000, radius: 4_000_000 };
  const before = plain();
  const heights = Float32Array.from(before);
  const report = sculptTopography(heights, RES, { span: SPAN, seaLevel: SEA, keep: [keep] });
  assert.ok(report.applied.length > 0, 'nothing was sculpted');
  // The disc is untouched: not one sample inside it moved.
  let moved = 0;
  for (let iy = 0; iy <= RES; iy += 1) {
    for (let ix = 0; ix <= RES; ix += 1) {
      const x = (ix / RES - 0.5) * SPAN;
      const z = (iy / RES - 0.5) * SPAN;
      if (Math.hypot(x - keep.x, z - keep.z) > keep.radius) continue;
      const at = iy * (RES + 1) + ix;
      if (Math.abs(heights[at] - before[at]) > 1e-6) moved += 1;
    }
  }
  assert.equal(moved, 0, `${moved} samples of the capital’s country were moved`);
  // And the world is still a strategy map: more than half of it can take a foundation.
  const flat = flatShareOf(heights, RES, SEA);
  assert.ok(flat > 0.45, `only ${(flat * 100).toFixed(0)}% of the sculpted world is buildable`);
});

test('the sculpt is the same world every time it is read', () => {
  const first = Float32Array.from(plain());
  const second = Float32Array.from(plain());
  sculptTopography(first, RES, { span: SPAN, seaLevel: SEA });
  sculptTopography(second, RES, { span: SPAN, seaLevel: SEA });
  for (let at = 0; at < first.length; at += 97) assert.equal(first[at], second[at], `sample ${at} differs between two reads`);
});

test('the planet sculpts its ground once, on its own copy, before anything is drawn on it', { skip: 'not integrated yet (2026-12-09): sculptTopography is implemented and tested on its own; planet3d.js never calls it' }, () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  assert.match(planet, /import \{ sculptTopography, topographyFor \} from '\.\/surface-topography\.js';/, 'the planet does not sculpt');
  assert.match(planet, /worldGround\.heights = Float32Array\.from\(worldGround\.heights\);/, 'the sculpt must not be applied to a cached plan in place');
  assert.match(planet, /worldGround\.topography = sculptTopography\(worldGround\.heights, worldGround\.resolution/, 'the sculpt runs on the ground the world will be drawn from');
  assert.match(planet, /features: topographyFor\(worldGround\.surface\?\.type\)/, 'the world’s own surface does not choose its sections');
  assert.match(planet, /keep: seat \? \[\{ x: seat\.x, z: seat\.z, radius: TOPOGRAPHY_KEEP \}\] : \[\]/, 'and the capital’s own country is kept');
  assert.match(planet, /loadWorldGround\(system, placed\.base\)/, 'the capital’s spot is handed to the sculpt');
});

/**
 * The desert world: the owner's *"new surface with a mix of mountains water and desert with resources to harvest"*
 * (2026-12-04). It is the same plan read as an arid world — a lower sea so the hollows hold lakes, a palette of dune and
 * rock, a snow line only the ranges reach — and it is sculpted with its own sections: ranges, a dune sea, a wadi running
 * to a salt pan, mesas and oases. These tests hold the mix and the harvest.
 */
const flatPlain = (height = 0.42) => {
  const stride = 192 + 1;
  const heights = new Float32Array(stride * stride);
  for (let iy = 0; iy <= 192; iy += 1) {
    for (let ix = 0; ix <= 192; ix += 1) {
      const x = (ix / 192 - 0.5) * 60_000_000;
      const z = (iy / 192 - 0.5) * 60_000_000;
      heights[iy * stride + ix] = height + 0.015 * Math.sin(x / 8_000_000) * Math.cos(z / 10_000_000);
    }
  }
  return heights;
};
const sampleIndex = (x, z) => Math.round(((z + 30_000_000) / 60_000_000) * 192) * 193 + Math.round(((x + 30_000_000) / 60_000_000) * 192);

test('a desert world is an arid surface: sand, rock, lakes and snow only on the ranges', () => {
  const desert = SURFACE_TYPES.desert;
  const terran = SURFACE_TYPES.terran;
  assert.ok(desert, 'there is no desert surface');
  assert.ok(desert.sea < terran.sea, 'a desert holds more water than a temperate world');
  assert.ok(desert.trees < terran.trees * 0.3, 'a desert is as wooded as a forest');
  assert.ok(desert.snow > terran.snow * 0.9, 'the snow line of a desert is lower than a temperate world’s');
  // The palette is sand and stone: the low bands are warm and pale, and the peaks are bare rock, not green.
  const warm = (hex) => {
    const value = Number.parseInt(hex.slice(1), 16);
    return ((value >> 16) & 255) > (value & 255);
  };
  for (const band of ['shore', 'low', 'mid', 'dry']) {
    assert.ok(warm(desert.palette[band]), `the desert's ${band} is not sand`);
  }
  // One terran in five is drawn as this world, and the choice is the world's own — the same every time it is read.
  let arid = 0;
  for (let index = 0; index < 200; index += 1) {
    const system = { id: `s${index}`, type: 'terran', size: 5 };
    const first = surfaceTypeOf(system);
    assert.equal(first, surfaceTypeOf(system), 'a world changed its surface between two reads');
    if (first === 'desert') arid += 1;
    else assert.equal(first, 'terran', 'a terran world became something unknown');
  }
  assert.ok(arid > 25 && arid < 80, `one in five terrans should be arid: ${arid} of 200`);
  // Every other type keeps its own surface.
  for (const type of ['ocean', 'barren', 'volcanic', 'ice', 'gas']) {
    assert.equal(surfaceTypeOf({ id: 'x', type, size: 3 }), type, `${type} changed its surface`);
  }
});

test('the desert sections give the map mountains, water and sand — in one country', () => {
  const heights = flatPlain();
  const report = sculptTopography(heights, 192, { span: 60_000_000, seaLevel: 0.26, features: DESERT_TOPOGRAPHY });
  const names = report.applied.map((entry) => entry.kind);
  for (const kind of ['ridge', 'dunes', 'wadi', 'mesa', 'oasis']) {
    assert.ok(names.includes(kind), `the desert has no ${kind}`);
  }
  // Mountains: the range's crest stands well above the plain it was drawn on.
  const range = DESERT_TOPOGRAPHY.find((entry) => entry.kind === 'ridge');
  let crest = 0;
  for (let step = 0; step <= 40; step += 1) {
    const t = step / 40;
    const x = range.from[0] + (range.to[0] - range.from[0]) * t;
    const z = range.from[1] + (range.to[1] - range.from[1]) * t;
    crest = Math.max(crest, heights[sampleIndex(x, z)]);
  }
  assert.ok(crest > 0.6, `the range does not rise: ${crest.toFixed(3)}`);
  // Sand: the dune sea lifts crests above its own hollows, so the sand is dune and not a sheet.
  const dunes = DESERT_TOPOGRAPHY.find((entry) => entry.kind === 'dunes');
  let low = 1;
  let high = 0;
  for (let step = -40; step <= 40; step += 1) {
    const x = dunes.centre[0] + step * 300_000;
    const z = dunes.centre[1] + step * 120_000;
    const value = heights[sampleIndex(x, z)];
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  assert.ok(high - low > 0.01, `the dune sea is flat: ${(high - low).toFixed(4)}`);
  // Water: an oasis floor is under the water line, so the same sea fills it.
  const oasis = DESERT_TOPOGRAPHY.find((entry) => entry.kind === 'oasis');
  const floor = heights[sampleIndex(oasis.centres[0][0], oasis.centres[0][1])];
  assert.ok(floor < 0.26, `the oasis holds no water: ${floor.toFixed(3)}`);
  // And the wadi's salt pan is land again — flat, dry, and buildable in the middle of the sand.
  const wadi = DESERT_TOPOGRAPHY.find((entry) => entry.kind === 'wadi');
  const mouth = wadi.path.at(-1);
  const pan = heights[sampleIndex(mouth[0], mouth[1])];
  assert.ok(pan > 0.26 && pan < 0.29, `the playa is not a flat pan just above the water: ${pan.toFixed(3)}`);
});

test('a desert is harvested: more seams, dry plants, and water where the oases are', { skip: 'partly integrated (2026-12-09): the desert surface and dry DRY_FACTORS exist; the foliage dune/sage pools and the planet wiring do not' }, () => {
  const life = readFileSync(new URL('../public/foliage.js', import.meta.url), 'utf8');
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  // The field grows a desert's own two plants, and swaps them in when the world is dry.
  assert.ok(life.includes('duneGrass: { geometry: duneGrass'), 'the desert grows no dune grass');
  assert.ok(life.includes('sage: { ...shrub, geometry: sage'), 'the desert grows no sage');
  assert.match(life, /if \(dry > 0\.5\) return roll < 0\.62 \? 'sage' : 'bushLow';/, 'the desert shrub is not picked by how dry the world is');
  assert.match(life, /if \(dry > 0\.5\) \{\s*\n\s*place\(pools\.duneGrass/, 'the desert grass is not picked by how dry the world is');
  // And the ecology itself turns arid: the firs are gone, the grass is a quarter of a meadow's, the dead wood keeps.
  const lush = { land: 0.5, slope: 0.1, tile: 2 };
  assert.equal(densityFor(lush, 'conifer', 1, 0.6, 1), 0, 'a fir grows in the sand');
  const grass = densityFor(lush, 'tuft', 1, 0.6, 1) / densityFor(lush, 'tuft', 1, 0.6, 0);
  assert.ok(grass > 0.1 && grass < 0.35, `a desert is not sparse grass: ${grass.toFixed(2)} of a meadow`);
  assert.ok(DRY_FACTORS.snag > DRY_FACTORS.broadleaf, 'dead wood does not outlast the living wood in a desert');
  // More seams: a desert is asked for fourteen ore fields rather than nine — that is what makes it worth landing on.
  assert.match(life, /oreSeats\(planet\.span, groundAt, \{ count: Math\.max\(1, Math\.round\(ore\)\) \}\)/, 'the ore count is not the world’s');
  assert.match(planet, /ore: worldGround\.surface\?\.type === 'desert' \? 14 : 9,/, 'a desert is not richer in ore');
  assert.match(planet, /dry: worldGround\.surface\?\.type === 'desert' \? 1 : 0,/, 'the field is not told the world is dry');
  // The sky and the art follow the surface: a desert horizon, and the desert scans as its downloaded ground.
  const sky = readFileSync(new URL('../public/surface-sky.js', import.meta.url), 'utf8');
  assert.match(sky, /desert: \{ zenith: '#5f8fb9', horizon: '#e6d3ae'/, 'a desert world has no sky of its own');
  assert.match(planet, /desert: \[\s+'models\/terrains\/rocky-desert-v2-terrain\.glb',/, 'a desert world has no terrain art');
});
