import test from 'node:test';
import assert from 'node:assert/strict';
import { WORLD_SHARE, WORLD_STANDOFF, discPixels, discShare } from '../public/glass.js';
import { worldRadiusOf } from '../public/empire-rules.js';

/**
 * The sector's door into the surface map, flown in node.
 *
 * The owner, 2026-12-01: *"for map switch to the planet surface switch when more then 60% of the
 * screen is covered by the planet surface"*. The view hands the same arithmetic a radius, a range, a
 * lens and a viewport, so the numbers the game switches on can be checked without a glass.
 */

/** A 16:9 telephoto: the sector's own lens (50° vertical) on a 1 600 × 900 canvas. */
const GLASS = { fov: 50, width: 1600, height: 900 };

/** How much of that glass a world of `radius` covers when the eye is `radii` world radii away. */
function shareAt(radius, radii, glass = GLASS) {
  const pixels = discPixels({ radius, away: radius * radii, fov: glass.fov, height: glass.height });
  return discShare({ centreX: glass.width / 2, centreY: glass.height / 2, radius: pixels, ...glass });
}

test('the world opens the surface map at six tenths of the glass', () => {
  assert.equal(WORLD_SHARE, 0.6, 'the owner’s number');
  const world = worldRadiusOf({ size: 3 });   // 377 + 3 × 71, times the 30× ruler
  // The door is a share, so the range it happens at is a consequence: this planet opens between
  // two and two-and-a-bit of its own radii out.
  assert.ok(shareAt(world, 1.9) > WORLD_SHARE, 'closer than that: the world is more than six tenths');
  assert.ok(shareAt(world, 2.2) < WORLD_SHARE, 'further than that: less');
  assert.ok(shareAt(world, 1) === 1, 'at the surface it is the whole glass');
  assert.ok(shareAt(world, 8) < 0.05, 'and from the fitted shot it is a smudge');
});

test('the share is measured on the disc, not on a range', () => {
  // Twice the world at twice the range draws the same disc, so it covers the same glass: the door
  // follows what is on the screen, never how far away the eye was when it looked.
  assert.ok(Math.abs(shareAt(7_000, 1.8) - shareAt(14_000, 1.8)) < 1e-9, 'a bigger world further out is the same disc');
  // A disc the glass holds whole covers its own area; hung half off the edge it covers half of that,
  // where a plain area ratio would keep claiming the whole disc.
  const fits = 400;
  const area = (Math.PI * fits * fits) / (GLASS.width * GLASS.height);
  const centred = discShare({ centreX: GLASS.width / 2, centreY: GLASS.height / 2, radius: fits, ...GLASS });
  const halfOff = discShare({ centreX: 0, centreY: GLASS.height / 2, radius: fits, ...GLASS });
  assert.ok(Math.abs(centred - area) < 0.02, `centred, it covers its area (${centred.toFixed(3)})`);
  assert.ok(Math.abs(halfOff - area / 2) < 0.02, `half off the glass, half of that (${halfOff.toFixed(3)})`);
  // A disc wider than the diagonal is the whole glass wherever it sits.
  assert.equal(discShare({ centreX: -900, centreY: -900, radius: Math.hypot(1600, 900), ...GLASS }), 1, 'a disc that swallows the viewport');
});

test('an eye inside the world sees all of it, and a lens aimed away none', () => {
  assert.equal(discPixels({ radius: 13_000, away: 12_999, fov: 50, height: 900 }), Infinity, 'inside the world');
  assert.equal(discPixels({ radius: 13_000, away: 13_000, fov: 50, height: 900 }), Infinity, 'or standing on it');
  assert.equal(discPixels({ radius: 0, away: 1, fov: 50, height: 900 }), 0, 'no world, no disc');
  assert.equal(discPixels({ radius: 13_000, away: 60_000, fov: 50, height: 900 }) > 0, true, 'outside, it draws');
  assert.equal(discShare({ centreX: 0, centreY: 0, radius: 0, ...GLASS }), 0, 'a disc of nothing covers nothing');
  assert.equal(discShare({ radius: 100, width: 0, height: 0 }), 0, 'and a collapsed viewport has no share to report');
});

test('coming out of the surface leaves the door armed', () => {
  const world = worldRadiusOf({ size: 2 });
  const stand = shareAt(world, WORLD_STANDOFF);
  assert.ok(WORLD_STANDOFF > 1, 'the eye steps clear of the world');
  assert.ok(stand < WORLD_SHARE, `the world is in frame but under the door (${stand.toFixed(3)})`);
  assert.ok(stand > 0.3, 'and near enough to read as the world the captain just left');
});
