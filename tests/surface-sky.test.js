import test from 'node:test';
import assert from 'node:assert/strict';

import { AIR, SKY_TYPES, skyFor } from '../public/surface-sky.js';
import { SURFACE_TYPES } from '../public/surface-map.js';

/**
 * The sky over the surface map, and the air that hides its edge.
 *
 * The owner, 2026-12-04: *"for planet surface maps i want you to add sky and fog after the edges of the map"*. The
 * ground is a square of six million units and a world does not end at it, so without air past the rim the eye met
 * the void and the map read as a tray in space. These are the facts the view is built on.
 */

test('every surface type has a sky of its own, so no world opens onto the void', () => {
  const horizons = [];
  for (const type of Object.keys(SURFACE_TYPES)) {
    const sky = skyFor(type);
    assert.match(sky.zenith, /^#[0-9a-f]{6}$/i, `${type}'s zenith is a colour`);
    assert.match(sky.horizon, /^#[0-9a-f]{6}$/i, `${type}'s horizon is a colour`);
    assert.notEqual(sky.zenith, sky.horizon, `${type}'s sky is a gradient, not one flat sheet`);
    assert.notEqual(sky.beneath, sky.horizon, `${type} has air under the horizon too, not a hard line at it`);
    horizons.push(sky.horizon);
  }
  assert.equal(new Set(horizons).size, horizons.length, 'each world type has its own horizon');
  assert.equal(skyFor('a type the table has never met').horizon, SKY_TYPES.terran.horizon,
    'a world of an unknown type still gets a sky');
});

test('the air swallows the ground before the far rim of the map can be seen', () => {
  assert.equal(AIR.near < AIR.far, true, 'the air has a start and an end');
  assert.equal(AIR.near > 0, true, 'the ground under the eye is not hazed');
  // A camera over the middle of the map is half a span from the far rim: the haze must be opaque by then, or the
  // square edge of the ground is a line on the screen.
  assert.equal(AIR.far <= 0.5, true, 'the haze is opaque by half a span, which is the furthest the rim can be');
});

test('the ground fades into the very colour the sky has at the horizon, so the rim is not a line', () => {
  for (const type of Object.keys(SURFACE_TYPES)) {
    const sky = skyFor(type);
    assert.equal(sky.air.colour, sky.horizon, `${type}'s ground fades into its own horizon`);
    assert.equal(sky.air.near, AIR.near, `${type}'s air starts where every other world's does`);
    assert.equal(sky.air.far, AIR.far, `${type}'s air ends where every other world's does`);
  }
});
