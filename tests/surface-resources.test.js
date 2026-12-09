import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ORE_REACH, TIMBER, WATER_REACH, fellKey, needsOre, oreNear, timberOf, waterNear, woodCostOf,
} from '../public/surface-resources.js';

/**
 * What a world's ground carries, as rules.
 *
 * The owner, 2026-12-04: *"photorealistic trees grass rock formations rocks with alloys for mines placements
 * cutting down trees for wood water purification plants near water sources"* — three of those are placement
 * rules, and these are the rules.
 */

test('a mine may only be put on ore, and the outcrop it takes is spent', () => {
  const outcrop = { key: 'a', x: 1000, z: 0, r: 100, claimed: false };
  const far = { key: 'b', x: 9000, z: 0, r: 100, claimed: false };
  assert.equal(oreNear({ x: 1050, z: 40 }, [outcrop, far]), outcrop, 'the outcrop under the mine is the one it takes');
  assert.equal(oreNear({ x: 4000, z: 0 }, [outcrop, far]), null, 'bare ground has no ore in it');
  outcrop.claimed = true;
  assert.equal(oreNear({ x: 1000, z: 0 }, [outcrop, far]), null, 'a worked outcrop cannot be worked twice');
  assert.equal(ORE_REACH > 1, true, 'the mine pad overlaps the rock it stands beside');
  // Both mines are works *of* an outcrop; a lab or a power plant is not.
  for (const key of ['mine', 'steel']) assert.equal(needsOre(key), true, `${key} stands on ore`);
  for (const key of ['water', 'power', 'lab', 'mainbase', undefined]) {
    assert.equal(needsOre(key), false, `${key} stands where it likes`);
  }
});

test('every work is paid for in wood, and the capital is not', () => {
  assert.equal(woodCostOf('mainbase'), 0, 'the capital arrived with the colony ship');
  for (const key of ['mine', 'steel', 'water', 'power', 'reactor', 'lab', 'habitat', 'station', 'shipyard', 'shieldgen']) {
    assert.equal(woodCostOf(key) > 0, true, `${key} costs timber`);
  }
  assert.equal(woodCostOf('a key nobody has heard of'), 0, 'a chip with no price is free rather than NaN');
});

test('a felled plant pays what it is worth, and a bush is kindling', () => {
  assert.equal(timberOf('broadleaf') > timberOf('conifer'), true, 'the broadleaf is the bigger tree');
  assert.equal(timberOf('conifer') > timberOf('palm'), true, 'a palm is a pole, not a roof');
  assert.equal(timberOf('bush') < timberOf('snag'), true, 'a bush is a bundle of kindling');
  assert.equal(timberOf('boulder'), 0, 'stone is not wood');
  assert.equal(TIMBER.stock > woodCostOf('mine') + woodCostOf('water'), true,
    'the opening stock is enough to start a town: a mine and the refinery beside it');
});

test('a water refinery is answered by the nearest water, and a hilltop is not', () => {
  // A shore along z = 0: everything below it is water.
  const shore = (x, z) => z < 0;
  const found = waterNear({ x: 0, z: 40 }, 400, shore);
  assert.equal(found !== null && found <= 100, true, 'the first ring that finds the shore answers with its distance');
  assert.equal(waterNear({ x: 0, z: 900 }, 400, shore), null, 'a refinery inland finds no water in reach');
  assert.equal(WATER_REACH > 0, true, 'the reach is a share of the map, not zero');
});

test('a felled tree is remembered by where it stands, so the pool does not plant it again', () => {
  assert.equal(fellKey(1200.2, 340.2), fellKey(1200.4, 340.4), 'a rebuild a hair away is the same tree');
  assert.notEqual(fellKey(1200, 340), fellKey(1201, 340), 'the next tree over is another tree');
});
