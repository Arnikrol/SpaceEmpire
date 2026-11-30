import test from 'node:test';
import assert from 'node:assert/strict';
import { maneuverAp } from '../public/tactical-rules.js';

test('a manoeuvre costs the burn plus the swing, and the swing is priced in bands', () => {
  const straight = maneuverAp(0, 0);
  assert.equal(straight, 1, 'a short hop with no swing costs one point');
  assert.equal(maneuverAp(Math.PI / 8, 0), 1, 'a nudge inside 30 degrees rides along with the burn');
  assert.equal(maneuverAp(Math.PI / 3, 0), 2, 'a 60-degree swing costs one more');
  assert.equal(maneuverAp(Math.PI * 0.75, 0), 3, 'a 135-degree swing costs two more');
  assert.equal(maneuverAp(Math.PI, 0), 4, 'a come-about costs three more');
  assert.equal(maneuverAp(-Math.PI, 0), 4, 'direction does not matter, only the size of the swing');
});

test('distance adds to the swing instead of replacing it', () => {
  const far = maneuverAp(0, 110 * 30 * 3);
  assert.equal(far, 3, 'three points of burn for three reaches');
  assert.equal(maneuverAp(Math.PI, 110 * 30 * 3), 6, 'and the come-about still costs three more');
  assert.equal(maneuverAp(0, -50), 1, 'a nonsense distance is still a manoeuvre');
});
