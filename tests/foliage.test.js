import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  ART_SCALE, BARREN_GIDS, FIELD, ROCKY_GIDS, clusterAt, densityFor, edgeAt, hash2, strideFor, woodAt,
} from '../public/foliage-field.js';

/**
 * The world's life is a rule, not a list.
 *
 * The owner, 2026-12-02: *"improve the map make them photorealistic with foliage rocks formation for resources water and
 * trees"*. The old scatter held 3 500 spots — one tree per 37 000 units a side — so a town shot showed bare ground.
 * `foliage.js` replaces it with a deterministic rule over a grid: any point of the map either holds a plant or does not,
 * forever, and only the cells in reach of the eye are drawn.
 *
 * These tests hold the promises that make that work: the same cell is the same cell (or a camera move would shuffle the
 * forest), the rule matches the ground it stands on (or a tree would grow in the sea, on lava, or in a quarry), and the
 * cover is a *landscape* — woods here, meadow there — rather than an even speckle.
 */

const ground = (over = {}) => ({ land: 0.3, slope: 0.05, tile: 1, ...over });
const at = (x, z) => ({ land: 0.3, slope: 0.05, tile: 1, x, z });

test('a cell of the field is the same cell every time, and its neighbours are not', () => {
  // Determinism is the whole promise: the pool moves as the eye moves, and the wood must not shuffle under it.
  assert.equal(hash2(12, -7), hash2(12, -7), 'a cell hashed twice is one answer');
  assert.equal(hash2(12, -7, 101), hash2(12, -7, 101), 'and so is a cell with a channel');
  assert.notEqual(hash2(12, -7), hash2(12, -6), 'two cells are not one cell');
  assert.notEqual(hash2(12, -7, 101), hash2(12, -7, 103), 'and two channels are not one channel');
  // A whole wood's worth of cells, spread over the hash: no clumps, no holes.
  let low = 0;
  let high = 0;
  for (let index = 0; index < 4000; index += 1) {
    const value = hash2(index % 63, Math.floor(index / 63), 7);
    assert.ok(value >= 0 && value < 1, 'a hash is a share');
    if (value < 0.5) low += 1;
    else high += 1;
  }
  assert.ok(Math.abs(low - high) < 240, `the hash leans: ${low} under a half, ${high} over`);
});

test('the cover is a landscape: close woods here, open meadow there', () => {
  // One country of land, sampled on the cover's own scale: the cover has to swing from bare to close wood, or the world
  // is an even speckle of trees and the wide shot reads as noise instead of as woods and fields.
  const span = FIELD.woodScale / 5;
  const samples = [];
  for (let x = -5; x <= 5; x += 1) {
    for (let z = -5; z <= 5; z += 1) samples.push(clusterAt(x * span, z * span));
  }
  const min = Math.min(...samples);
  const max = Math.max(...samples);
  assert.ok(min < 0.3, `no bare ground anywhere: ${min.toFixed(2)}`);
  assert.ok(max > 0.7, `no close wood anywhere: ${max.toFixed(2)}`);
  // And the woods are a real share of the land, not two lucky samples.
  const wooded = samples.filter((value) => value > 0.55).length / samples.length;
  assert.ok(wooded > 0.1 && wooded < 0.8, `${(wooded * 100).toFixed(0)}% of the country is wood`);
  // `woodAt` is the same field, shaped: none at the bottom, all at the top.
  assert.equal(woodAt(0, 0), woodAt(0, 0), 'the cover is not random');
  let bare = 0;
  let close = 0;
  for (let x = -9; x <= 9; x += 1) {
    for (let z = -9; z <= 9; z += 1) {
      const wood = woodAt(x * span, z * span);
      if (wood < 0.05) bare += 1;
      if (wood > 0.95) close += 1;
    }
  }
  assert.ok(bare > 20, `only ${bare} bare points on the whole map`);
  assert.ok(close > 20, `only ${close} close-wood points on the whole map`);
});

test('a wood is thicker than a meadow, on the same ground', () => {
  const meadow = densityFor(ground(), 'conifer', 1, 0);
  const wood = densityFor(ground(), 'conifer', 1, 1);
  assert.ok(wood > meadow * 4, `the wood is ${wood.toFixed(2)} and the meadow ${meadow.toFixed(2)}`);
  const scrubMeadow = densityFor(ground(), 'bush', 1, 0);
  const scrubWood = densityFor(ground(), 'bush', 1, 1);
  assert.ok(scrubWood > scrubMeadow, 'scrub follows the cover too');
  // Grass is the other way about: a meadow is mown, a wood floor is shaded.
  assert.ok(densityFor(ground(), 'tuft', 1, 0) > densityFor(ground(), 'tuft', 1, 1), 'grass in the wood');
});

test('nothing grows on the water, on lava or on ice', () => {
  for (const species of ['conifer', 'broadleaf', 'palm', 'bush', 'tuft', 'boulder', 'ore']) {
    assert.equal(densityFor(ground({ land: 0 }), species), 0, `${species} on the waterline`);
    assert.equal(densityFor(ground({ land: -0.4 }), species), 0, `${species} under the sea`);
  }
  for (const species of ['conifer', 'broadleaf', 'palm', 'tuft']) {
    assert.equal(densityFor(ground({ tile: 8 }), species), 0, `${species} on lava`);
    assert.equal(densityFor(ground({ tile: 9 }), species), 0, `${species} on ash`);
    assert.equal(densityFor(ground({ tile: 7 }), species), 0, `${species} on ice`);
  }
  // Stones are not alive: a lava field still has its boulders, and a volcanic world is where the ore is.
  assert.ok(densityFor(ground({ tile: 8, slope: 0.3 }), 'boulder') > 0, 'a lava field has stones');
  assert.ok(densityFor(ground({ tile: 9, slope: 0.1 }), 'ore') > 0, 'a volcanic world holds ore');
  assert.equal(densityFor(ground({ tile: 7, slope: 0.3 }), 'ore'), 0, 'an ice world holds no ore');
});

test('a low wet country is a wood, a high steep one is stone', () => {
  const lowland = ground({ land: 0.1, slope: 0.05 });
  const hillside = ground({ land: 0.5, slope: 0.6 });
  const upland = ground({ land: 0.9, slope: 0.1 });
  // The wood: broadleaf and conifer both, and thicker in the valley than on the hill.
  const valley = densityFor(lowland, 'conifer') + densityFor(lowland, 'broadleaf');
  const hill = densityFor(ground({ land: 0.4, slope: 0.3 }), 'conifer') + densityFor(ground({ land: 0.4, slope: 0.3 }), 'broadleaf');
  assert.ok(valley > 0.6, `a valley is not a wood: ${valley.toFixed(2)}`);
  assert.ok(valley > hill, `the hill is as wooded as the valley: ${hill.toFixed(2)} vs ${valley.toFixed(2)}`);
  // A steep slope grows no trees at all, and it does grow stones — more of them the steeper it is.
  assert.equal(densityFor(hillside, 'conifer'), 0, 'a conifer on a cliff');
  assert.equal(densityFor(hillside, 'broadleaf'), 0, 'a broadleaf on a cliff');
  assert.ok(densityFor(hillside, 'boulder') > densityFor(ground({ land: 0.5, slope: 0.1 }), 'boulder'), 'stones favour the steep');
  // High ground thins the broadleaf out and keeps its snags.
  assert.ok(densityFor(upland, 'broadleaf') < densityFor(lowland, 'broadleaf') * 0.8, 'a broadleaf at the summit');
  assert.ok(densityFor(upland, 'snag') > densityFor(lowland, 'snag'), 'a summit keeps its dead wood');
});

test('a beach keeps palms, and a rock field keeps the ore', () => {
  const beach = ground({ land: 0.02, slope: 0.02, tile: 3 });
  assert.ok(densityFor(beach, 'palm') > 0, 'no palm on the sand');
  assert.equal(densityFor(beach, 'conifer'), 0, 'a conifer on the beach');
  assert.equal(densityFor(beach, 'tuft'), 0, 'grass on the sand');

  const stone = ground({ land: 0.4, slope: 0.25, tile: [...ROCKY_GIDS][0] });
  const grass = ground({ land: 0.4, slope: 0.08, tile: 2 });
  assert.ok(densityFor(stone, 'ore') > densityFor(grass, 'ore') * 3, 'ore does not favour stone');
  assert.ok(densityFor(stone, 'boulder') > densityFor(grass, 'boulder'), 'stone does not favour stone');
});

test('a world\'s share of life thins its plants and never its stone', () => {
  const meadow = ground({ land: 0.2, slope: 0.05 });
  const rich = densityFor(meadow, 'broadleaf', 1);
  const poor = densityFor(meadow, 'broadleaf', 0.12);
  assert.ok(Math.abs(poor - rich * 0.12) < 1e-9, 'a barren world keeps a twelfth of the wood');
  assert.equal(densityFor(meadow, 'broadleaf', 0), 0, 'a world with no life has no trees');
  // Stone is not alive: the same share leaves the boulders and the ore where they were.
  for (const species of ['boulder', 'ore']) {
    const rocky = ground({ land: 0.4, slope: 0.3, tile: 4 });
    assert.equal(densityFor(rocky, species, 0), densityFor(rocky, species, 1), `${species} follows life`);
  }
});

test('the pool is sized for a forest, not for a garden', () => {
  // The reason the old scatter failed is arithmetic: 3 500 plants over 60 000 000 units a side. The field has to hold
  // enough of them at once to fill a town shot — and a slot has to be a tree's own width, not one tree every twenty
  // metres. The slot is written in the units of the *art* it holds, so it is read back through `ART_SCALE`.
  assert.ok(FIELD.trees >= 4000, `only ${FIELD.trees} trees`);
  assert.ok(FIELD.tufts >= 3000, `only ${FIELD.tufts} grass tufts`);
  assert.ok(FIELD.cell / ART_SCALE <= 4000, `a slot of ${FIELD.cell / ART_SCALE} units is not a tree's width`);
  assert.ok(FIELD.reach > 0.5 && FIELD.reach < 2, 'the reach is a share of the distance to the target');
  assert.ok(FIELD.near > FIELD.cell * 4, 'the near pool is a few cells across at least');
});

test('a far rebuild skips slots instead of walking two million units of them', () => {
  // The pool can reach two million units, which at one slot per 3 600 is a hundred and ten thousand slots per axis: the
  // walk has to skip, or a rebuild stalls the frame. Close in, nothing is skipped at all.
  assert.equal(strideFor(FIELD.near), 1, 'the near pool keeps every slot');
  const far = strideFor(FIELD.far);
  assert.ok(far > 1, 'the far pool walks every slot');
  const slots = (FIELD.far * 2) / (FIELD.cell * far);
  assert.ok(slots <= FIELD.steps * 3, `the far walk is ${Math.round(slots)} slots per axis`);
  // The skip only ever drops slots: a stride that changes the grid would move the trees.
  assert.ok(strideFor(FIELD.far, FIELD.cell * 2) < far, 'a coarser grid needs fewer skips');
});

test('the wood thins to its horizon, and the near ground is whole', () => {
  assert.equal(edgeAt(0, 200_000), 1, 'the ground under the eye is at full density');
  assert.equal(edgeAt(200_000, 200_000), 0, 'and the pool rim holds nothing');
  const half = edgeAt(150_000, 200_000);
  assert.ok(half > 0 && half < 1, `the fade is not a fade: ${half}`);
  assert.ok(edgeAt(120_000, 200_000) > edgeAt(170_000, 200_000), 'the fade runs the wrong way');
});

test('the ground paints its cover at the wavelengths the foliage plants it at', () => {
  // `surface-art.js` cannot share the integer hash with `foliage-field.js` (a float holds neither the hash nor the
  // sixty million), so the two are held in step here instead: the same country and grove, or the wood stands on ground
  // painted as meadow.
  const shader = readFileSync(new URL('../public/surface-art.js', import.meta.url), 'utf8');
  assert.ok(shader.includes(`${FIELD.woodScale}.0`), `the shader does not know the country scale ${FIELD.woodScale}`);
  assert.ok(shader.includes(`${FIELD.groveScale}.0`), `the shader does not know the grove scale ${FIELD.groveScale}`);
  assert.ok(shader.includes('coverAt'), 'the shader does not paint a cover');
  assert.ok(shader.includes('uWood'), 'the ground does not know how green the world is');
});
