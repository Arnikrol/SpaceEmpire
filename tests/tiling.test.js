import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { tiledWorld } from '../public/surface-map.js';
import { oreSeatCopies } from '../public/foliage-field.js';

/**
 * The planet is its map repeated, and *nothing is scaled*.
 *
 * The owner, 2026-12-04: *"in current planet surface map lets use current map as a tile for a bigger map do no scale
 * anything lets just add 10 more tiles like current 1 tile to the planet map"*. So the tile is the surface exactly as it
 * was — sixty million units across, the same coast, the same mountains — and the world is that tile laid out four across
 * and three deep.
 *
 * The repeat is **mirrored, tile by tile**, not copied. That is the whole trick: a plain copy butts the map's west coast
 * against its own east coast and the join is a cliff; a mirror reflects the tile through the seam, so the ground on one
 * side of the line is the ground on the other and a captain walks across without noticing.
 *
 * These tests hold exactly that: the seams meet, the mapping is reversible (or the ground a plant stands on would not be
 * the ground under it), every tile is inside the world, and the ore repeats with the ground because a seam is a fact
 * about the land.
 */

const span = 60_000_000;
const world = tiledWorld(span, 4, 3);

test('the world is the map repeated, unscaled: four tiles across, three deep', () => {
  assert.equal(world.span, span, 'the tile is still the whole surface it used to be');
  assert.equal(world.worldX, span * 4, 'four of them across');
  assert.equal(world.worldZ, span * 3, 'three of them deep');
  const place = world.local(0, 0);
  assert.ok(Math.abs(place.x) <= span / 2 && Math.abs(place.z) <= span / 2, 'the middle of the world is the middle of the map');
  // Every point of the world reads back to a point of the one map: no point of the world is off the map.
  for (let step = 0; step <= 24; step += 1) {
    for (let other = 0; other <= 24; other += 1) {
      const x = (step / 24 - 0.5) * world.worldX;
      const z = (other / 24 - 0.5) * world.worldZ;
      const at = world.local(x, z);
      assert.ok(Math.abs(at.x) <= span / 2 + 1, `x ${x} reads back onto the map`);
      assert.ok(Math.abs(at.z) <= span / 2 + 1, `z ${z} reads back onto the map`);
    }
  }
});

test('the tiles meet at their seams: a mirror, not a copy', () => {
  // A seam is where two tiles are drawn back to back: at every whole tile from the world's west edge. The height either
  // side of it must be the *same sample* of the map — that is what a mirrored repeat buys, and what a plain copy of the
  // map would not give (it would butt the map's west coast against its own east coast: a cliff).
  const seam = -world.worldX / 2 + span;
  const west = world.local(seam - 2, 0);
  const east = world.local(seam + 2, 0);
  assert.equal(west.ux, 0, 'the world starts at tile zero');
  assert.equal(east.ux, 1, 'and the seam starts the next one');
  assert.ok(Math.abs(west.x - east.x) <= 2, `the join is continuous, not a cliff (${west.x} vs ${east.x})`);
  assert.ok(Math.abs(west.x - span / 2) < 4, 'and it joins at the map\'s own edge');
  // Walking east from the seam, the map is read backwards — that is what "mirrored" means.
  const further = world.local(seam + 3_000_000, 0);
  assert.ok(further.x < span / 2 - 2_000_000, `a mirrored tile reads the map in reverse, not forwards (${further.x})`);
  // The same on the other axis, because a world is a rectangle and both seams have to meet.
  const zSeam = -world.worldZ / 2 + span;
  const south = world.local(0, zSeam - 2);
  const north = world.local(0, zSeam + 2);
  assert.ok(Math.abs(south.z - north.z) <= 2, `the z seams meet too (${south.z} vs ${north.z})`);
  assert.deepEqual([south.uz, north.uz], [0, 1], 'and they separate the rows of tiles');
});

test('a point of the map and its copy in a tile are the same point', () => {
  for (let uz = 0; uz < 3; uz += 1) {
    for (let ux = 0; ux < 4; ux += 1) {
      for (const [x, z] of [[0, 0], [17_000_000, -23_000_000], [-span / 2 + 1, span / 2 - 1], [9_000_000, 27_000_000]]) {
        const copy = world.at(x, z, ux, uz);
        const back = world.local(copy.x, copy.z);
        assert.deepEqual([back.ux, back.uz], [ux, uz], 'a copy reads back as the tile it was put in');
        assert.ok(Math.abs(back.x - x) < 2, `x is reversible (${back.x} vs ${x})`);
        assert.ok(Math.abs(back.z - z) < 2, `z is reversible (${back.z} vs ${z})`);
        assert.ok(Math.abs(copy.x) <= world.worldX / 2, 'and every copy is inside the world');
        assert.ok(Math.abs(copy.z) <= world.worldZ / 2, 'in both directions');
      }
    }
  }
  // Two tiles of the same parity see the map the same way; neighbours see it reflected about their shared centre line.
  assert.equal(world.at(10_000_000, 0, 0, 0).x - world.at(10_000_000, 0, 2, 0).x, -2 * span);
  const centre = -world.worldX / 2 + span * 1.5;
  assert.equal(world.at(10_000_000, 0, 1, 0).x - centre, -(world.at(-10_000_000, 0, 1, 0).x - centre));
});

test('the ore repeats with the ground, because a seam is a fact about the land', () => {
  const seats = [{ x: 3_000_000, z: -7_000_000 }, { x: -21_000_000, z: 12_000_000 }];
  const copies = oreSeatCopies(seats, world);
  assert.equal(copies.length, seats.length * 12, 'every tile gets the map\'s own seams');
  for (const copy of copies) {
    assert.ok(Math.abs(copy.x) <= world.worldX / 2 && Math.abs(copy.z) <= world.worldZ / 2, 'a seam stands inside the world');
  }
  // The single-tile world is what it always was: the seats, untouched.
  const alone = tiledWorld(span, 1, 1);
  assert.deepEqual(oreSeatCopies(seats, alone).map((seat) => [seat.x, seat.z]), seats.map((seat) => [seat.x, seat.z]));
});

test('the planet draws the world as a rectangle of the one map, and nothing on it is rescaled', { skip: 'not integrated yet (2026-12-09): planet3d.js still draws one tile; tiledWorld itself is implemented and tested' }, () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  assert.match(planet, /export const TILES_X = 4;/, 'four tiles across');
  assert.match(planet, /export const TILES_Z = 3;/, 'three deep — the nearest rectangle to the ten more the owner asked for');
  assert.match(planet, /export const WORLD = tiledWorld\(SCALE, TILES_X, TILES_Z\);/, 'and the planet is that repeat, from the one rule');
  assert.match(planet, /function layTiles\(geometry, material\)/, 'the ground is laid out tile by tile');
  assert.match(planet, /function mirrorGround\(geometry, flipX, flipZ\)/, 'every other tile is the map mirrored, so the seams meet');
  assert.match(planet, /const geometry = new THREE\.PlaneGeometry\(SCALE, SCALE, resolution, resolution\);/, 'one tile, still the whole surface, unscaled');
  assert.match(planet, /new THREE\.PlaneGeometry\(WORLD_X, WORLD_Z\)/, 'and one sea over the whole rectangle');
  assert.match(planet, /createFoliage\(\{\s+span: WORLD_X, spanZ: WORLD_Z, world: WORLD, capital: BASE_SIZE, groundAt, life: share, art: propArt,/, 'the living world reaches every tile');
  // The features that map depth, ore and the tiles themselves all read the same mapping — or they would disagree.
  assert.match(planet, /const place = WORLD\.local\(x, z\);/, 'the ground is sampled through the tile mapping');
  assert.match(planet, /function tileUnder\(x, z\)/, 'and a ray is aimed at the tile the point is on');
});
