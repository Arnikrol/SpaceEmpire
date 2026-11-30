import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BATTLE, SECTOR_SCALE, hullLengthOf } from '../public/tactical-rules.js';

/**
 * The wheel is the only zoom, and it is also what fits the sector: `fitShot` walks the eye
 * outward until every hull corner is inside ±0.94 NDC at fov 50, and OrbitControls clamps
 * that walk to `maxDistance` exactly like a wheel dolly. At the twenty-times sector a fitted
 * battle asks for more than the 3 000 the wheel used to reach, so the reach is four times it.
 */
const battle3d = readFileSync(new URL('../public/battle3d.js', import.meta.url), 'utf8');

function wheelReach() {
  const literal = battle3d.match(/controls\.maxDistance = (\d+) \* SECTOR_SCALE/);
  assert.ok(literal, 'the wheel’s reach is written as a sector length');
  return Number(literal[1]) * SECTOR_SCALE;
}

test('the wheel reaches four times as far out, and past the widest fitted sector', () => {
  const reach = wheelReach();
  assert.ok(reach >= 4 * 3000 * SECTOR_SCALE, `the wheel reaches ${reach} u; it was 3 000 × SECTOR_SCALE and must reach at least four times that`);

  // The widest corner a fitted shot must hold: a destroyer on the containment shell, drawn at
  // the fight's 5.9× (game.js). Anything closer to the mark is inside this bound.
  const widest = BATTLE.arenaRadius + (hullLengthOf('dreadnought') * 5.9) / 2;
  const fitted = (widest / (Math.tan((50 * Math.PI) / 360) * 0.94)) * 1.15;
  assert.ok(reach >= fitted, `a fitted sector needs ${Math.round(fitted)} u of pull-back, the wheel reaches ${reach} u`);
});
