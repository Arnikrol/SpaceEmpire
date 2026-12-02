import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BATTLE, SECTOR_SCALE, hullLengthOf } from '../public/tactical-rules.js';
import { STATION_MAX } from '../public/empire-rules.js';
import { SECTOR_REACH } from '../public/scale.js';

/**
 * The wheel is the only zoom, and it is also what fits the sector: `fitShot` walks the eye
 * outward until every hull corner is inside ±0.94 NDC at fov 50, and OrbitControls clamps
 * that walk to `maxDistance` exactly like a wheel dolly. The board is the sector's rim
 * (`STATION_MAX`), which carries the sector's reach, so the wheel's ceiling has to carry it too.
 */
const battle3d = readFileSync(new URL('../public/battle3d.js', import.meta.url), 'utf8');
const map3d = readFileSync(new URL('../public/map3d.js', import.meta.url), 'utf8');

/**
 * The camera settings a view writes, read as the literal lines themselves. The galaxy map wears
 * the sector's camera — the sector is the golden source — so every one of these has to be the
 * same string in both files, or the two views would answer the same hand differently.
 */
const CAMERA_SETTINGS = Object.freeze({
  damping: /controls\.enableDamping = true;/,
  dampingPace: /controls\.dampingFactor = [0-9.]+;/,
  dollyPace: /controls\.zoomSpeed = [0-9.]+;/,
  dollyTowardPointer: /controls\.zoomToCursor = true;/,
  polarStop: /controls\.maxPolarAngle = Math\.PI \* [0-9.]+;/,
  target: /controls\.target\.set\(0, 0, 0\);/,
  buttons: /controls\.mouseButtons = \{[^}]*\};/,
  touch: /controls\.touches = \{[^}]*\};/,
});

function cameraOf(source) {
  const settings = {};
  for (const [name, pattern] of Object.entries(CAMERA_SETTINGS)) {
    settings[name] = source.match(pattern)?.[0] ?? null;
  }
  return settings;
}

test('the galaxy map wears the sector’s camera, gesture for gesture', () => {
  const sector = cameraOf(battle3d);
  const galaxy = cameraOf(map3d);
  for (const name of Object.keys(CAMERA_SETTINGS)) {
    assert.ok(sector[name], `the sector writes its ${name}`);
    assert.equal(galaxy[name], sector[name], `the galaxy's ${name} is the sector's, the golden source`);
  }
  // The gestures that carry the same camera: the middle button pans the galaxy across the screen
  // and a middle click — or a double click on bare space — brings the fitted shot back.
  assert.match(map3d, /panCamera\(event\.clientX - panDrag\.lastX, event\.clientY - panDrag\.lastY\)/,
    'the galaxy pans with the middle button, as a sector does');
  assert.match(map3d, /if \(event\.button === 1\) \{\s+resetShot\(\);/, 'a middle click restores the fitted shot');
  assert.match(map3d, /addEventListener\('dblclick'[\s\S]*?resetShot\(\)/, 'a double click on bare space restores it too');
});

/**
 * The owner, 2026-12-02: *"map controlls for planet surface should be consistent with galaxy and sector controls"*.
 * The ground is the third map on the same camera, so it wears the same settings and answers the same three gestures;
 * what it may not share is the polar stop (a ground camera cannot go under the ground) or the target (it opens on the
 * capital, not on the middle of a galaxy).
 */
test('the ground wears the same camera, and answers the same gestures', () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const sector = cameraOf(battle3d);
  const ground = cameraOf(planet);
  const shared = ['damping', 'dampingPace', 'dollyPace', 'dollyTowardPointer', 'buttons', 'touch'];
  for (const name of shared) {
    assert.ok(ground[name], `the ground writes its ${name}`);
    assert.equal(ground[name], sector[name], `the ground's ${name} is the sector's, the golden source`);
  }
  assert.match(planet, /function panCamera\(dx, dy\) \{[\s\S]*?applyQuaternion\(camera\.quaternion\)/,
    'the ground pans the eye and its target together, as the other two do');
  assert.match(planet, /if \(!panDrag\.moved\) capitalShot\(\);/, 'and a middle click puts the capital shot back');
  assert.match(planet, /function worldPerPixel\(\) \{[\s\S]*?Math\.tan\(\(camera\.fov \* Math\.PI\) \/ 360\)/,
    'on the same pixels-per-unit arithmetic the galaxy and the sector use');
});

function wheelReach() {
  const literal = battle3d.match(/controls\.maxDistance = (\d+) \* SECTOR_SCALE \* SECTOR_REACH/);
  assert.ok(literal, 'the wheel’s reach is written as a sector length times the sector’s reach');
  return Number(literal[1]) * SECTOR_SCALE * SECTOR_REACH;
}

test('the wheel reaches four times as far out, and past the widest fitted sector', () => {
  const reach = wheelReach();
  assert.ok(reach >= 4 * 3000 * SECTOR_SCALE * SECTOR_REACH,
    `the wheel reaches ${reach} u; it was 3 000 × SECTOR_SCALE and must reach at least four times that`);

  // The widest corner a fitted shot must hold: the rim of the board a captain may name, plus the
  // destroyer drawn at the fight's 5.9×. Anything closer to the mark is inside this bound.
  const widest = STATION_MAX + (hullLengthOf('dreadnought') * 5.9) / 2;
  const fitted = (widest / (Math.tan((50 * Math.PI) / 360) * 0.94)) * 1.15;
  assert.ok(reach >= fitted, `a fitted sector needs ${Math.round(fitted)} u of pull-back, the wheel reaches ${reach} u`);
  assert.ok(BATTLE.arenaRadius > STATION_MAX, 'and the shell a sector flies in reaches past its board');
});
