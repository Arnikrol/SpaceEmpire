import test from 'node:test';
import assert from 'node:assert/strict';
import { ALL_BINDINGS, CONTROL_GROUPS } from '../public/controls.js';

test('every binding is described: a key, a promise, and the place it works', () => {
  assert.ok(CONTROL_GROUPS.length >= 3, 'the galaxy, a sector and a battle are all places');
  const places = CONTROL_GROUPS.map((group) => group.where);
  for (const name of ['Galaxy', 'Sector', 'Battle']) {
    assert.ok(places.includes(name), `${name} has its own group`);
  }
  for (const group of CONTROL_GROUPS) {
    assert.ok(group.blurb?.length > 10, `${group.where} says what the place is`);
    assert.ok(group.rows.length >= 4, `${group.where} lists its bindings`);
    for (const row of group.rows) {
      assert.ok(Array.isArray(row.keys) && row.keys.length, `${group.where}: a row with no key`);
      assert.ok(row.what?.length > 8, `${group.where}: ${row.keys.join('+')} has no description`);
    }
  }
});

test('the mouse buttons, the wheel and the two keys are all in the list', () => {
  // The gesture map the game actually runs on: marking is the left button, flying is the middle,
  // the right one orbits, the wheel zooms, T walks the contacts and Esc puts a skill away.
  for (const binding of ['left click', 'left hold', 'middle hold', 'middle click', 'right drag', 'wheel', 'esc', 't']) {
    assert.ok(ALL_BINDINGS.includes(binding), `${binding} is described somewhere`);
  }
});
