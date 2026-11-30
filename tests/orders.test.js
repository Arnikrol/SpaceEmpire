import test from 'node:test';
import assert from 'node:assert/strict';

import { blankOrders, syncOrders } from '../public/orders.js';

test('a resolved turn cannot resurrect last turn’s order sheet', () => {
  // The server clears `pending` when the turn resolves, even when this page only polled.
  const state = {
    pending: {
      0: { build: [], move: [], colonize: [], advance: false, cancel: [], refit: [] },
    },
  };
  const sheet = syncOrders(state, 0);
  assert.deepEqual(sheet, blankOrders(), 'an empty pending sheet is an empty order sheet');
  assert.notEqual(sheet.build, state.pending[0].build, 'and it is a fresh copy, not the server’s array');
});

test('a pending sheet is copied exactly, and a missing one is blank', () => {
  const pending = {
    build: [{ system: 's1', kind: 'ship', key: 'corvette', label: 'Corvette', cost: 35, ore: 10 }],
    move: [{ fleet: 'f1', to: 's2' }],
    colonize: [], advance: true, cancel: [], refit: [{ type: 'corvette' }],
  };
  assert.deepEqual(syncOrders({ pending: { 1: pending } }, 1), { ...blankOrders(), ...pending });
  assert.deepEqual(syncOrders({}, 1), blankOrders(), 'no state, no orders');
  assert.deepEqual(syncOrders({ pending: {} }, 1), blankOrders(), 'no seat, no orders');
});

test('a course flown inside a sector survives the sync back from the server', () => {
  // The row was missing from `blankOrders`, so the sync dropped the click: the panel said
  // "nothing queued" and the hulls never flew.
  const course = { fleet: 'f1', to: { x: 12, y: -4, z: 9 } };
  assert.deepEqual(blankOrders().station, [], 'a fresh sheet has a station row');
  const sheet = syncOrders({ pending: { 0: { station: [course] } } }, 0);
  assert.deepEqual(sheet.station, [course], 'the course is still there');
  assert.notEqual(sheet.station[0], course, 'and it is a copy, not the state’s own object');
});
