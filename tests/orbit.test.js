/**
 * Orbital defence and capture (owner's rule, 2026-12-09): a station has shields and hull, it fires
 * while the shields hold, and once they are down it goes silent and a boarding party can take it.
 * A world taken by storm is inherited whole — whatever the fighting did not destroy.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SHIPS, STATION_DEFENCE, blankPending, boardProblem, boardStation, bombard, claimSystem, newGame, resolveTurn, seatOf,
  stationFireOf, stationHullMax, stationHullOf, stationShieldMax, stationShieldOf, stationSilent,
} from '../public/empire-rules.js';
import { ensureFields } from '../public/fields-rules.js';

/** A defended world: A holds it with a level-1 station and one module, B has nothing there. */
function scene() {
  const state = newGame({ seed: 5, seats: ['A', 'B'], human: [true, true] });
  const home = state.systems.find((system) => system.home === 0);
  home.owner = 0;
  home.colony = { pop: 3, progress: 0, queue: [] };
  home.buildings = ['mainbase'];
  home.station = { level: 1, since: 1, modules: [{ key: 'hydro', tier: 1, turn: 0 }] };
  ensureFields(state, home);
  state.fleets = [];
  seatOf(state, 0).crew = 3;
  return { state, home };
}

/** A hostile battleship overhead, enough gun to take a shield apart in one salvo. */
function raider(state, home, id = 'raid') {
  const fleet = { id, seat: 1, system: home.id, ships: [{ type: 'battleship', hp: SHIPS.battleship.hull }], move: null };
  state.fleets.push(fleet);
  return fleet;
}

test('a station fires while its shield holds, and is silent once it is down', () => {
  const { home } = scene();
  assert.equal(stationShieldOf(home), STATION_DEFENCE.shieldPerLevel, 'a level-1 station starts behind its bubble');
  assert.ok(stationFireOf(home) > 0, 'and its guns are live');
  assert.equal(stationSilent(home), false);
  home.station.shield = 0;
  assert.equal(stationFireOf(home), 0, 'a station with no shield does not fire');
  assert.equal(stationSilent(home), true, 'and reads as silent');
});

test('a salvo takes the station’s shield first, then its hull, then the station itself', () => {
  const { state, home } = scene();
  const gun = SHIPS.battleship.attack;
  const first = bombard(state, 1, raider(state, home, 'r1'), home);
  assert.equal(first.stationShield, Math.min(STATION_DEFENCE.shieldPerLevel, gun), 'the shield eats the salvo first');
  assert.equal(stationShieldOf(home), 0, 'a battleship takes a level-1 bubble down in one salvo');
  assert.equal(home.station.down, true, 'the station is marked down: no more fire, boardable');
  const spill = Math.max(0, gun - STATION_DEFENCE.shieldPerLevel);
  assert.equal(stationHullOf(home), stationHullMax(home) - spill, 'what the shield could not hold reaches the hull');

  home.station.shield = 0;
  const before = stationHullOf(home);
  const second = bombard(state, 1, raider(state, home, 'r2'), home);
  assert.equal(second.stationHull > 0, true, 'with the shield down the hull takes the whole salvo');
  assert.equal(stationHullOf(home), Math.max(0, before - second.stationHull), 'and is worn down by exactly that');

  if (stationHullOf(home) > 0) {
    home.station.hull = 10;
    const third = bombard(state, 1, raider(state, home, 'r3'), home);
    assert.equal(third.stationDestroyed, true, 'the last of the hull ends the station');
    assert.equal(home.station, null, 'and it is gone from the world');
  } else {
    assert.equal(home.station, null, 'the second salvo finished a hull the first one had already opened');
  }
});

test('destroying the station takes the belt with it; taking the world does not', () => {
  const { state, home } = scene();
  home.fieldOps = [{ id: 'op1', field: home.fields[0].id, kind: 'platform', bin: 0, richness: 1 }];
  home.station.shield = 0;
  home.station.hull = 5;
  bombard(state, 1, raider(state, home, 'r4'), home);
  assert.equal(home.station, null, 'the station is destroyed');
  assert.equal((home.fieldOps ?? []).length, 0, 'and the platforms go with it');
});

test('a boarding party needs a silent station, an empty sky and a warship of its own', () => {
  const { state, home } = scene();
  assert.match(boardProblem(state, 1, { system: home.id }), /still firing/, 'a live station cannot be boarded');
  home.station.shield = 0;
  assert.match(boardProblem(state, 1, { system: home.id }), /needs a warship/, 'a party needs a hull to ride in');
  const fleet = raider(state, home, 'r5');
  assert.equal(boardProblem(state, 1, { system: home.id }), null, 'silent station, empty sky, a warship: allowed');
  // A defender's warship in the same system breaks the boarding attempt.
  state.fleets.push({ id: 'guard', seat: 0, system: home.id, ships: [{ type: 'corvette', hp: SHIPS.corvette.hull }], move: null });
  assert.match(boardProblem(state, 1, { system: home.id }), /Enemy warships/, 'the party would be cut down');
  state.fleets = state.fleets.filter((entry) => entry.id !== 'guard');
  assert.equal(boardProblem(state, 1, { system: home.id }), null, 'and the sky is clear again');
  assert.ok(fleet.ships.length > 0);
});

test('boarding takes the station and the world, and inherits what survived', () => {
  const { state, home } = scene();
  home.fieldOps = [{ id: 'op1', field: home.fields[0].id, kind: 'platform', bin: 0, richness: 1 }];
  home.station.shield = 0;
  raider(state, home, 'r6');
  const modules = home.station.modules.length;
  const result = boardStation(state, 1, { system: home.id });
  assert.equal(result.ok, true, result.why);
  assert.equal(home.owner, 1, 'the world changes hands with the station');
  assert.equal(home.station.modules.length, modules, 'the modules are inherited, not razed');
  assert.equal(home.station.down, true, 'and the station is still down: it was taken by storm');
  assert.equal((home.fieldOps ?? []).length, 1, 'the belt comes with it');
});

test('a world taken by storm keeps its orbital works — the flag change destroys nothing', () => {
  const { state, home } = scene();
  home.fieldOps = [{ id: 'op1', field: home.fields[0].id, kind: 'platform', bin: 0, richness: 1 }];
  home.gasOps = [];
  claimSystem(state, home, 1);
  assert.equal(home.owner, 1);
  assert.ok(home.station, 'the station survives the capture');
  assert.equal(home.station.modules.length, 1, 'with its module');
  assert.equal(home.fieldOps.length, 1, 'and its platform');
  assert.equal(stationShieldMax(home), STATION_DEFENCE.shieldPerLevel, 'the shield ceiling is a property of the rung, not of the flag');
});

test('a whole turn: a fleet bombards the station’s shields down and a party boards it', () => {
  const state = newGame({ seed: 9, seats: ['A', 'B', 'C'], human: [true, true, true] });
  const home = state.systems.find((system) => system.home === 0);
  home.owner = 0;
  home.colony = { pop: 3, progress: 0, queue: [] };
  home.buildings = ['mainbase'];
  home.station = { level: 1, since: 1, modules: [] };
  home.ground = [];
  state.fleets = [{ id: 'siege', seat: 1, system: home.id, ships: [{ type: 'battleship', hp: SHIPS.battleship.hull }], move: null }];
  // Written the way the console writes it: a salvo over the world the fleet is already at.
  state.pending[1] = blankPending();
  state.pending[1].bombard = [{ fleet: 'siege', system: home.id }];
  const after = resolveTurn(state);
  const world = after.systems.find((system) => system.id === home.id);
  assert.equal(world.owner, 1, 'the boarding party took the world in the same turn it fired');
  assert.ok(world.station, 'and the station was inherited, not destroyed');
  assert.match(after.log.map((entry) => entry.text).join('\n'), /boarding party takes the station/);
});
