/**
 * The orbital economy: fields, platforms, gas, the living station and the one income statement.
 *
 * Every test here is arithmetic on a state built by `newGame` — no browser, no clock, no dice.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CREW, FIELD, MODULES, STATION_LEVELS, aiOrders, applyOrders, berthCount, berthPosition, berthsUsed, housingOf,
  incomeOf, levelUp, levelUpProblem, makeRng, migrateState, moduleProblem, newGame, opProblem, placeModule, placeOp,
  resolveEconomy, resolveTurn, seatOf, staffPlan, stationLevel, stationFloor, STATION_MAX, systemOf,
} from '../public/empire-rules.js';
import { banksOf, ensureFields, fieldsOf } from '../public/fields-rules.js';

/** A seat that already holds its homeworld, with a station and a stocked bank. */
function setup({ seed = 7, era = 0 } = {}) {
  const state = newGame({ seed, seats: ['A', 'B'], human: [true, false] });
  const home = state.systems.find((system) => system.home === 0);
  home.owner = 0;
  home.colony = { pop: 2, progress: 0, queue: [] };
  home.buildings = ['mainbase'];
  home.station = { level: 1, since: 1, modules: [] };
  state.fleets = [];
  const seat = seatOf(state, 0);
  seat.era = era;
  seat.stock = { energy: 200, alloys: 400, science: 100, metals: 200, volatiles: 40, polymers: 40, food: 20 };
  seat.crew = 3;
  ensureFields(state, home);
  return { state, home, seat };
}

const sumRows = (rows, resource) => rows.reduce((sum, row) => sum + (row.yields?.[resource] ?? 0), 0);

test('a sector’s stones group into fields, the same fields every time', () => {
  const { home } = setup();
  const once = fieldsOf(home);
  const twice = fieldsOf(home);
  assert.deepEqual(once, twice, 'the same system gives the same fields, in the same order');
  assert.ok(once.length >= 2, 'a belt has more than one place to mine');
  for (const field of once) {
    assert.ok(field.richness >= 1 && field.richness <= 3, 'richness is 1 to 3');
    assert.equal(field.reserve, field.richness * FIELD.reservePerRichness, 'the reserve is read off the richness');
    assert.ok(field.stones >= 3, 'a field is a clump, not a stone');
    assert.ok(field.spread >= 0);
    assert.deepEqual(field.surveyed, [], 'nothing is surveyed by default');
  }
  assert.ok(once[0].stones >= once[once.length - 1].stones, 'the biggest place comes first');
});

test('grouping a sector’s stones is fast enough to do on a load', () => {
  const { home } = setup();
  const started = performance.now();
  const fields = fieldsOf(home);
  const spent = performance.now() - started;
  assert.ok(fields.length > 0);
  // A measured bound with a generous ceiling: the number is printed for the record.
  console.log(`fieldsOf(${home.id}): ${fields.length} fields in ${spent.toFixed(1)} ms`);
  assert.ok(spent < 2000, `fieldsOf took ${spent.toFixed(0)} ms`);
});

test('a nebula bank carries a density, and the density is 1 to 3', () => {
  const { home } = setup();
  const banks = banksOf(home);
  assert.ok(banks.length >= 1, 'a sector has gas banks');
  for (const bank of banks) {
    assert.ok(bank.density >= 1 && bank.density <= 3);
    assert.ok(bank.r > 0);
  }
});

test('a platform cuts ore into its own bin, and only the station’s shuttle lifts a trickle', () => {
  const { state, home } = setup();
  const field = home.fields[0];
  const placed = placeOp(state, 0, { system: home.id, key: 'platform', field: field.id });
  assert.equal(placed.ok, true, placed.why);

  const income = incomeOf(state, 0);
  const op = home.fieldOps[0];
  const cut = sumRows(income.rows.filter((row) => row.kind === 'platform'), 'metals');
  assert.ok(cut > 0, 'the platform is cutting');
  assert.ok(cut <= FIELD.bin, 'never more than its bin');
  assert.ok(income.totals.metals > 0 && income.totals.metals <= 5,
    'the station shuttle lands a trickle, never a full bin');
  // A full bin is named on the panel rather than silently lost.
  op.bin = FIELD.bin;
  const full = incomeOf(state, 0);
  assert.ok(full.bottlenecks.some((line) => line.includes('bin is full')), 'a full bin says why it is stuck');
});

test('a hauler in the system lands the ore, and the bin is emptied by exactly that much', () => {
  const { state, home } = setup();
  const field = home.fields[0];
  placeOp(state, 0, { system: home.id, key: 'platform', field: field.id });
  state.fleets.push({ id: 'hauler', seat: 0, system: home.id, ships: [{ type: 'transport', hp: 30, cargo: 0 }], move: null });

  const income = incomeOf(state, 0);
  assert.ok(income.totals.metals > 0, 'a transport lifts ore out of the bin');
  assert.ok(income.totals.metals <= 30, 'and never more than its own capacity');
  assert.equal(sumRows(income.rows.filter((row) => row.kind === 'landed'), 'metals'), income.totals.metals);
});

test('a scoop pipes gas with nothing in the sky but itself', () => {
  const { state, home } = setup();
  const bank = home.banks[0];
  const placed = placeOp(state, 0, { system: home.id, key: 'scoop', bank: bank.id });
  assert.equal(placed.ok, true, placed.why);
  assert.equal(state.fleets.length, 0, 'no hull at all');
  const income = incomeOf(state, 0);
  assert.ok(income.totals.volatiles > 0, 'gas arrives anyway: it is piped');
  assert.ok(!income.bottlenecks.some((line) => line.includes('hauler')), 'and it is never "waiting for a hauler"');
});

test('an unsurveyed field gives half, and a survey turns the other half on', () => {
  const { state, home } = setup();
  const field = home.fields[0];
  placeOp(state, 0, { system: home.id, key: 'platform', field: field.id });
  const blind = sumRows(incomeOf(state, 0).rows.filter((row) => row.kind === 'platform'), 'metals');
  field.surveyed = [0];
  const seen = sumRows(incomeOf(state, 0).rows.filter((row) => row.kind === 'platform'), 'metals');
  assert.ok(blind > 0 && blind < seen, `blind ${blind} is less than surveyed ${seen}`);
  // A crew member in the system surveys the nearest open field once a turn.
  field.surveyed = [];
  state.fleets.push({ id: 'scout', seat: 0, system: home.id, ships: [{ type: 'scout', hp: 12 }], move: null });
  resolveEconomy(state, 0);
  assert.ok(home.fields.some((entry) => entry.surveyed.includes(0)), 'the hull that stayed surveyed the field');
});

test('the crew eats and breathes, and a station that cannot feed them loses people', () => {
  const { state, seat } = setup();
  seat.crew = 3;
  const income = incomeOf(state, 0);
  assert.equal(income.totals.food, -3, 'three crew eat three food');
  assert.ok(income.totals.volatiles <= -1, 'and breathe gas');
  assert.equal(income.crew, 3);

  // No hydroponics: three short turns and one person is gone.
  seat.stock.food = 0;
  seat.stock.volatiles = 0;
  for (let turn = 0; turn < CREW.hungerTurns; turn += 1) resolveEconomy(state, 0);
  assert.equal(seat.crew, 2, 'the station shrank after three hungry turns');
});

test('a hydroponic deck feeds the crew, and the crew grows into the colony’s room', () => {
  const { state, home, seat } = setup();
  home.colony.pop = 10;                    // people to draw from: no habitat ring needed
  placeModule(state, 0, { system: home.id, key: 'hydro' });
  seat.stock.food = 0;
  for (let turn = 0; turn < 6; turn += 1) resolveEconomy(state, 0);
  assert.ok(seat.crew > 3, 'the crew grows on its own food');
  assert.ok(seat.crew <= housingOf(state, 0), 'never past the people the colony holds');
});

test('the colony’s people are the ceiling, and a habitat ring raises it', () => {
  const { state, home, seat } = setup();
  home.colony.pop = 4;
  placeModule(state, 0, { system: home.id, key: 'hydro' });
  home.builtTurn = 0;
  placeModule(state, 0, { system: home.id, key: 'habitat' });
  assert.equal(housingOf(state, 0), 4 + 4, 'the colony’s people plus one habitat ring');
  seat.crew = housingOf(state, 0);
  seat.stock.food = 200;
  for (let turn = 0; turn < 3; turn += 1) resolveEconomy(state, 0);
  assert.equal(seat.crew, housingOf(state, 0), 'a full house grows no further');
});

test('income rows add up to exactly what the turn banks', () => {
  const { state, home, seat } = setup();
  placeOp(state, 0, { system: home.id, key: 'platform', field: home.fields[0].id });
  state.fleets.push({ id: 'hauler', seat: 0, system: home.id, ships: [{ type: 'transport', hp: 30, cargo: 0 }], move: null });
  const before = { ...seat.stock };
  const income = incomeOf(state, 0);
  resolveEconomy(state, 0);
  for (const resource of ['energy', 'alloys', 'science', 'metals', 'volatiles', 'polymers', 'food']) {
    assert.equal(
      (seat.stock[resource] ?? 0) - (before[resource] ?? 0),
      income.totals[resource] ?? 0,
      `${resource} moved by exactly the row total`,
    );
  }
});

test('a module needs a berth, an era and the materials — and says which one is missing', () => {
  const { state, home } = setup();
  // A yard berth is the era-1 gate; the polymer plant is basic industry now and sits in era 0.
  assert.match(moduleProblem(state, 0, { system: home.id, key: 'yard' }), /Industry era/);
  // A refinery costs polymers, and a captain with none is told exactly that.
  state.seats[0].stock.polymers = 0;
  assert.match(moduleProblem(state, 0, { system: home.id, key: 'refinery' }), /Not enough polymers/);
  home.owner = 1;
  assert.match(moduleProblem(state, 0, { system: home.id, key: 'habitat' }), /Not your world/);
  home.owner = 0;
  // Fill the berths: a level-1 outpost has four, and the fifth is refused by name.
  state.seats[0].stock.polymers = 400;
  state.seats[0].stock.alloys = 900;
  for (const key of ['habitat', 'hydro', 'power', 'lab']) {
    home.builtTurn = 0;
    const raised = placeModule(state, 0, { system: home.id, key });
    assert.equal(raised.ok, true, raised.why);
  }
  assert.equal(berthsUsed(home), berthCount(home), 'the outpost is full');
  home.builtTurn = 0;
  assert.match(moduleProblem(state, 0, { system: home.id, key: 'silo' }), /no free berth/);
});

test('an operation must stand on a field or inside a bank, and never in open sky', () => {
  const { state, home } = setup();
  assert.match(opProblem(state, 0, { system: home.id, key: 'platform', field: 'nowhere' }), /not in open sky/);
  assert.match(opProblem(state, 0, { system: home.id, key: 'scoop', bank: 'nowhere' }), /inside the cloud/);
  const field = home.fields[0];
  assert.equal(opProblem(state, 0, { system: home.id, key: 'platform', field: field.id }), null);
  assert.match(opProblem(state, 0, { system: home.id, key: 'habitat' }), /station module/);
});

test('the station’s berths sit inside the sector’s legal band, on the ring its level earns', () => {
  const { home } = setup();
  for (const level of [1, 2, 3, 4]) {
    for (let index = 0; index < STATION_LEVELS[level - 1].berths; index += 1) {
      const berth = berthPosition(home, index, level);
      const radius = Math.hypot(berth.x, berth.y, berth.z);
      assert.ok(radius >= stationFloor(home), `berth ${index} at level ${level} clears the world`);
      assert.ok(radius <= STATION_MAX, `berth ${index} at level ${level} stays inside the rim`);
    }
  }
  const inner = berthPosition(home, 0, 1);
  const outer = berthPosition(home, 8, 4);
  assert.ok(Math.hypot(outer.x, outer.z) > Math.hypot(inner.x, inner.z), 'a bigger station reaches further out');
});

test('the development ladder needs a crew, an era and materials', () => {
  const { state, home, seat } = setup();
  assert.match(levelUpProblem(state, 0, home.id), /Industry era/);
  seat.era = 1;
  assert.match(levelUpProblem(state, 0, home.id), /crew of 10/);
  seat.crew = 10;
  seat.stock.polymers = 40;
  assert.equal(levelUpProblem(state, 0, home.id), null);
  assert.equal(levelUp(state, 0, home.id).ok, true);
  assert.equal(stationLevel(home).level, 2);
  assert.equal(berthCount(home), STATION_LEVELS[1].berths, 'the berths appear at once');
});

test('a refinery turns ore and gas into alloys, and it needs people to do it', () => {
  const { state, home, seat } = setup({ era: 1 });
  placeModule(state, 0, { system: home.id, key: 'refinery' });
  seat.crew = 0;
  assert.equal(incomeOf(state, 0).rows.filter((row) => row.kind === 'refinery' && row.yields.alloys > 0).length, 0,
    'nobody on the deck, nothing refined');
  seat.crew = 2;
  const income = incomeOf(state, 0);
  const row = income.rows.find((entry) => entry.kind === 'refinery');
  assert.ok(row.yields.alloys > 0, 'two crew run it');
  assert.ok(row.consumes.metals > 0 && row.consumes.volatiles > 0, 'ore and gas go in');
});

test('staffing is shared out capital first, and an understaffed deck is named', () => {
  const { state, home, seat } = setup({ era: 1 });
  placeModule(state, 0, { system: home.id, key: 'refinery' });
  home.builtTurn = 0;
  placeModule(state, 0, { system: home.id, key: 'lab' });
  seat.crew = 2;
  const staff = staffPlan(state, 0);
  assert.equal(staff.moduleShare[`${home.id}:refinery`], 1, 'the capital’s first module is staffed first');
  assert.equal(staff.moduleShare[`${home.id}:lab`], 0, 'and the next gets nothing');
  const income = incomeOf(state, 0);
  assert.ok(income.bottlenecks.some((line) => line.includes('understaffed')), 'the panel says so');
});

test('a colony ship unfolds into a station on landing, with a crew of three', () => {
  const state = newGame({ seed: 11, seats: ['A', 'B'], human: [true, false] });
  const fleet = state.fleets.find((entry) => entry.seat === 0 && entry.ships.some((ship) => ship.type === 'colony'));
  const world = systemOf(state, fleet.system);
  applyOrders(state, 0, { colonize: [{ fleet: fleet.id, system: world.id }] });
  assert.equal(world.owner, 0);
  assert.ok(world.station, 'the main base is a station in orbit now');
  assert.equal(stationLevel(world).level, 1);
  assert.equal(world.station.modules.length, 0);
  assert.equal(seatOf(state, 0).crew, 3, 'three people to run it');
});

test('an old save gains the station, the new stores and a crew, once', () => {
  const { state, home } = setup();
  const seat = seatOf(state, 0);
  state.version = 3;
  home.station = null;
  delete seat.stock.volatiles;
  delete seat.stock.polymers;
  delete seat.stock.food;
  delete seat.crew;
  migrateState(state);
  assert.equal(state.version, 4);
  assert.ok(home.station, 'a held colony always has its station');
  for (const key of ['volatiles', 'polymers', 'food']) assert.equal(seat.stock[key], 0, `${key} starts empty`);
  assert.equal(seat.crew, 3, 'and somebody is aboard');
  const again = JSON.stringify(state);
  migrateState(state);
  assert.equal(JSON.stringify(state), again, 'migrating twice changes nothing');
});

test('one build a turn per world, and the refusal is a sentence', () => {
  const { state, home } = setup();
  assert.equal(placeModule(state, 0, { system: home.id, key: 'habitat' }).ok, true);
  const second = placeModule(state, 0, { system: home.id, key: 'power' });
  assert.equal(second.ok, false);
  assert.match(second.why, /already ordered a build this turn/);
  assert.ok(second.why.endsWith('.'), 'the console prints a sentence, not a code');
});

test('a whole turn resolves the economy without touching the space battle', () => {
  const { state, home } = setup();
  placeOp(state, 0, { system: home.id, key: 'platform', field: home.fields[0].id });
  state.fleets.push({ id: 'hauler', seat: 0, system: home.id, ships: [{ type: 'transport', hp: 30, cargo: 0 }], move: null });
  const before = seatOf(state, 0).stock.metals;
  const next = resolveTurn(state);
  assert.ok(seatOf(next, 0).stock.metals >= before, 'ore landed in the bank');
  assert.equal(next.battle, null, 'no board was opened by an economy');
});

test('a rival sizes its gas to its crew, not to its tank', () => {
  const { state, home, seat } = setup();
  // A big crew and a bank with room: the pipes on the homeworld are the only limit, and a full
  // tank must not hide it — that was the case where a 24-crew station sat on two scoops.
  seat.crew = 12;                       // twelve people breathe six volatiles a turn
  seat.stock.volatiles = 400;           // the tank is full, so nothing is "low"
  seat.stock.alloys = 400;
  seat.stock.metals = 200;
  seat.era = 2;
  // Fed already, so the deck that would otherwise be ordered first does not take the turn.
  home.station.modules = [{ key: 'hydro', tier: 1, turn: 0 }, { key: 'hydro', tier: 1, turn: 0 }, { key: 'hydro', tier: 1, turn: 0 }];
  state.fleets = [];
  const banks = banksOf(home);
  assert.ok(banks.length > 0, 'the home sector has gas to drink');
  aiOrders(state, 0, makeRng(3));
  assert.ok((home.gasOps ?? []).length > 0, 'a rival with a dry pipe and a full tank still buys a scoop');
});

test('a rival does not buy gas it cannot drink', () => {
  const { state, home, seat } = setup();
  seat.crew = 6;                        // three a turn
  seat.stock.volatiles = 400;
  const banks = banksOf(home);
  for (const bank of banks) {
    home.gasOps = [...(home.gasOps ?? []), { id: `${home.id}:scoop-${bank.id}`, bank: bank.id, kind: 'scoop', density: 3 }];
  }
  seat.stock.alloys = 400;
  seat.era = 2;
  const before = (home.gasOps ?? []).length;
  aiOrders(state, 0, makeRng(5));
  assert.equal((home.gasOps ?? []).length, before, 'a station with more pipes than crew saves its alloys');
});
