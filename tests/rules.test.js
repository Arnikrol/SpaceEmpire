import test from 'node:test';
import assert from 'node:assert/strict';

import {
  claimSystem,
  coursePoint,
  STATION_MAX,
  STATION_UNITS_PER_TURN,
  flyStations, stationProblem, stationTurns,
  ACTION_COSTS, ACTION_POINTS, actionPools, hullKey, tierFor,
  BUILDINGS, ERAS, PLANET_TYPES, SHIPS,
  aiOrders, applyBattleOutcome, applyOrders, bombard, buildOptions, canAdvance, completeBuild, distanceBetween, eraMilestones, findPath,
  fleetPower, GALAXY, generateGalaxy, goalsOf, colonyShieldMax, colonyShieldOf, groundDefence, mainBaseOf, COLONY_SHIELD, GROUND, GROUND_STANCES,
  hasShipyard, militiaOf, migrateState, newGame, orderProblem, popCap, queueOrders, resolveBattle, resolveTurn,
  seatOf, seatStrength, seatYields, stationFireOf, stationHullOf, stationShieldMax, stationShieldOf, stationSilent,
  STATION_DEFENCE, systemOf, systemYield, travelTurns, TRAVEL_UNITS_PER_TURN, victoryCheck, viewFor,
} from '../public/empire-rules.js';

/**
 * SpaceEmpire's rules, flown in node.
 *
 * The console owns no rule; everything a captain can do is one of these functions. That
 * is only true if the functions are tested on their own — so this file plays whole wars
 * here, with no browser and no server, and the page is left with nothing to disagree
 * with.
 */

/**
 * Found the main base, the way a captain does: the seat's colony ship lands on its homeworld.
 * The opening rule is **one colony ship and no base** (the owner, 2026-12-01), so a test that is
 * about the economy, the yard or the eras starts *after* that one order has been played.
 *
 * The landing is not the base: the hull is broken up into materials and the base is laid down
 * paid for, and the landing turn's production raises it (`completeBuild`). A test that skips the
 * turn does the same thing the production step would, so the base stands where a captain's does.
 */
const foundBases = (state) => {
  for (const seat of state.seats) {
    const fleet = state.fleets.find((fleet) => fleet.seat === seat.id
      && fleet.ships.some((ship) => SHIPS[ship.type]?.colonizer));
    if (!fleet) continue;
    const world = systemOf(state, fleet.system);
    applyOrders(state, seat.id, { colonize: [{ fleet: fleet.id, system: fleet.system }] });
    const item = world.colony?.queue?.find((entry) => entry.key === 'mainbase');
    if (item) {
      world.colony.queue.splice(world.colony.queue.indexOf(item), 1);
      completeBuild(state, seat, world, item);
    }
  }
  return state;
};

/**
 * A game that is **past the opening**: each seat has landed its colony ship and founded its main
 * base, and the yards have been given the hulls the older rules handed out for free (a scout and a
 * corvette in the line, a miner and a hauler in the belt) so the tests below are about the economy,
 * the yard, the eras and the guns rather than about the first order of the game.
 */
const seedGame = (seed = 7, seats = ['Me', 'Rival'], { arm = true } = {}) => {
  const game = foundBases(newGame({ seed, seats, human: [true, false] }));
  if (arm) {
    for (const seat of game.seats) {
      const base = game.systems.find((system) => system.home === seat.id);
      game.fleets.push({
        id: `w${seat.id}`,
        seat: seat.id,
        system: base.id,
        ships: [{ type: 'corvette', hp: SHIPS.corvette.hull }, { type: 'scout', hp: SHIPS.scout.hull }],
        move: null,
      });
      game.fleets.push({
        id: `k${seat.id}`,
        seat: seat.id,
        system: base.id,
        ships: [{ type: 'miner', hp: SHIPS.miner.hull, cargo: 0 }, { type: 'transport', hp: SHIPS.transport.hull, cargo: 0 }],
        move: null,
      });
    }
  }
  return game;
};

test('the galaxy leaves air between its worlds — a fifth more, at the same price in turns', () => {
  // The owner (2026-12-01): *"the galaxy map should have planets 20 % more far apart"*. The ball
  // and the least gap both grew by that fifth; what a captain actually sees is the spacing to the
  // next world, and the turns a hop costs must not grow with it.
  const gaps = [];
  const hops = [];
  for (let seed = 1; seed <= 12; seed += 1) {
    const { systems } = generateGalaxy({ seed, count: 26 });
    for (const system of systems) {
      let nearest = Infinity;
      for (const other of systems) if (other !== system) nearest = Math.min(nearest, distanceBetween(system, other));
      gaps.push(nearest);
    }
    for (let i = 0; i < systems.length; i += 1) {
      for (let j = i + 1; j < systems.length; j += 1) {
        hops.push(Math.max(1, Math.round(distanceBetween(systems[i], systems[j]) / TRAVEL_UNITS_PER_TURN)));
      }
    }
    // The map is physically wider too: the old ball could not put a world past 846 u.
    const reach = Math.max(...systems.map((point) => Math.hypot(point.x, point.y, point.z)));
    assert.ok(reach > 846, `seed ${seed} reaches ${Math.round(reach)} u`);
  }
  const meanGap = gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  assert.ok(meanGap > 320, `worlds sit ${meanGap.toFixed(0)} u apart — the crowded map was about 284`);
  assert.ok(Math.min(...gaps) >= GALAXY.minGap - 1, `the least gap holds: ${Math.round(Math.min(...gaps))} u`);
  hops.sort((a, b) => a - b);
  assert.ok(hops[Math.floor(hops.length / 2)] <= 3, 'a typical hop is still three rounds');
});

test('a seed names one galaxy, and every star can be reached from every other', () => {
  const a = generateGalaxy({ seed: 11, count: 24 });
  const b = generateGalaxy({ seed: 11, count: 24 });
  assert.deepEqual(a, b, 'the same seed is the same map, byte for byte');

  const different = generateGalaxy({ seed: 12, count: 24 });
  assert.notDeepEqual(a.systems.map((s) => [s.x, s.y, s.z]), different.systems.map((s) => [s.x, s.y, s.z]),
    'a different seed lays the stars out differently');

  assert.equal(new Set(a.systems.map((s) => s.id)).size, a.systems.length, 'ids are unique');
  for (const system of a.systems) {
    assert.ok(PLANET_TYPES[system.type], `${system.name} has a real world type`);
    assert.ok(system.size >= 1 && system.size <= 5);
  }
  // Lanes are two-way and not duplicated.
  const seen = new Set();
  for (const lane of a.lanes) {
    const key = [lane.a, lane.b].sort().join('|');
    assert.equal(seen.has(key), false, `lane ${key} appears once`);
    seen.add(key);
    assert.ok(lane.cost >= 1 && lane.cost <= 3);
  }
  // Connectivity, by the game's own pathfinder.
  const state = { systems: a.systems, lanes: a.lanes };
  for (const from of a.systems) {
    for (const to of a.systems) {
      assert.ok(findPath(state, from.id, to.id), `${from.name} can reach ${to.name}`);
    }
  }
});

test('homeworlds open far apart, so no captain starts inside another’s reach', () => {
  for (const seats of [2, 3]) {
    const game = newGame({ seed: 5, seats: Array.from({ length: seats }, (_, i) => `S${i}`) });
    const homes = game.systems.filter((system) => system.home !== null);
    assert.equal(homes.length, seats, 'one homeworld per seat');
    for (let i = 0; i < homes.length; i += 1) {
      for (let j = i + 1; j < homes.length; j += 1) {
        const gap = Math.hypot(homes[i].x - homes[j].x, homes[i].y - homes[j].y, homes[i].z - homes[j].z);
        assert.ok(gap > 600, `homeworlds ${homes[i].name} and ${homes[j].name} are ${Math.round(gap)} apart`);
      }
    }
    for (const home of homes) {
      assert.equal(home.type, 'terran');
      assert.equal(home.size, 5);
      // The owner's opening (2026-12-01): the world is *unclaimed* until the colony ship lands.
      assert.equal(home.owner, null, 'a homeworld starts unclaimed');
      assert.equal(home.colony ?? null, null, 'no base stands before the colony ship lands');
    }
  }
});

test('a new empire is one colony ship and nothing else', () => {
  const game = newGame({ seed: 9, seats: ['Me', 'Rival'], human: [true, false] });
  for (const seat of game.seats) {
    const mine = game.fleets.filter((fleet) => fleet.seat === seat.id);
    assert.equal(mine.length, 1, 'one fleet');
    assert.deepEqual(mine[0].ships.map((ship) => ship.type), ['colony'], 'one colony ship, nothing else');
    assert.equal(mine[0].system, seat.homeworld, 'it opens in orbit of the seat’s own world');
  }
  // Nowhere to advance from yet: the base has to be founded first.
  assert.match(canAdvance(game, 0).why, /No main base/);
});

test('the colony ship is converted into the main base, and that base is the door to the next era', () => {
  const game = newGame({ seed: 9, seats: ['Me', 'Rival'], human: [true, false] });
  const fleet = game.fleets.find((entry) => entry.seat === 0);
  const world = systemOf(game, fleet.system);
  // The owner's rule (2026-12-01): *"after landing colony ship is converted into materials to build
  // the main base"* — so the hull's own price is the base's price, and the landing is its payment.
  assert.equal(BUILDINGS.mainbase.cost, SHIPS.colony.cost, 'the base is priced as the colony ship is');
  assert.equal(BUILDINGS.mainbase.ore, SHIPS.colony.ore, 'metals for metals');
  const queued = queueOrders(game, 0, { colonize: [{ fleet: fleet.id, system: world.id }] });
  assert.equal(queued.ok, true);
  assert.equal(queued.pending.colonize.length, 1, 'the landing is a legal order');
  applyOrders(game, 0, queued.pending);
  assert.equal(world.owner, 0, 'the world is claimed');
  assert.equal(world.buildings.includes('mainbase'), false, 'the base is not conjured by the landing');
  const laid = world.colony.queue.find((item) => item.key === 'mainbase');
  assert.ok(laid, 'it is laid down in the colony’s queue instead');
  assert.equal(laid.progress, laid.cost, 'already paid for by the hull that landed');
  assert.equal(laid.ore, 0, 'and its metals are the hull’s own, not the bank’s');
  assert.equal(game.fleets.filter((entry) => entry.seat === 0).length, 0, 'the colony ship is spent');
  // A real turn raises it in the same resolution, so a captain's landing turn ends with a base.
  const after = resolveTurn(game);
  const settled = systemOf(after, world.id);
  assert.ok(settled.buildings.includes('mainbase'), 'the main base stands on it');
  assert.equal(settled.colony.queue.length, 0, 'and the paid item is finished, not left standing');
  assert.ok(after.log.some((entry) => /broken up for the main base/.test(entry.text)), 'the log says where it came from');
  assert.ok(hasShipyard(settled), 'and its yard can lay hulls down');
  // The science bank is short, but the *base* is no longer the objection.
  after.seats[0].stock.science = 0;
  assert.match(canAdvance(after, 0).why, /science/);
  after.seats[0].stock.science = 400;
  const check = canAdvance(after, 0);
  assert.equal(check.ok, false, 'Industry still wants its milestones');
  assert.match(check.why, /main base/);
});

test('an old save gains the main base the era ladder now asks for', () => {
  // A v2 save: a settled homeworld with a yard and no `mainbase` (the building did not exist yet).
  const game = newGame({ seed: 5, seats: ['A', 'B'], human: [true, false] });
  const home = systemOf(game, game.seats[0].homeworld);
  home.owner = 0;
  home.colony = { pop: 4, progress: 0, queue: [] };
  home.buildings = ['shipyard'];
  game.version = 2;
  migrateState(game);
  assert.equal(game.version, 4, 'the save is stamped with the newest version');
  assert.ok(home.buildings.includes('mainbase'), 'and the base stands where the yard already was');
  assert.equal(canAdvance(game, 0).why.includes('No main base'), false, 'the era ladder can see it');
});

test('a seat holding only a colony ship is not out of the game', () => {
  const game = newGame({ seed: 5, seats: ['A', 'B'], human: [true, false] });
  // Nobody has landed yet: both seats hold no world, and both still have their colony ship.
  assert.equal(victoryCheck(game), null, 'a game cannot be won before it is played');
  assert.equal(game.seats.every((seat) => seat.alive), true, 'and nobody is eliminated');
  // Spend the rival's colony ship without giving it a world: now it is out of the game.
  game.fleets = game.fleets.filter((fleet) => fleet.seat !== 1);
  assert.equal(victoryCheck(game), 0, 'no world and no colony ship is a lost civilization');
});

test('a colony produces by its world and its people, and the era multiplies it', () => {
  const game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  const base = systemYield(home);
  assert.ok(base.energy > 0 && base.alloys > 0, 'the homeworld earns something');

  const small = { ...home, type: 'ice', size: 1, colony: { pop: 1 }, buildings: [] };
  assert.ok(systemYield(small).alloys < base.alloys, 'a small cold world earns less');

  const withMine = { ...home, buildings: ['mine'] };
  assert.equal(systemYield(withMine).alloys, base.alloys + BUILDINGS.mine.yields.alloys, 'a mine pays exactly what it says');

  const first = seatYields(game, 0);
  assert.equal(first.upkeep, game.fleets.filter((f) => f.seat === 0)
    .reduce((sum, f) => sum + f.ships.reduce((s, ship) => s + SHIPS[ship.type].upkeep, 0), 0), 'upkeep is the hulls you fly');
  assert.equal(first.net.energy, first.gross.energy - first.upkeep);

  const advanced = { ...game, seats: game.seats.map((seat) => (seat.id === 0 ? { ...seat, era: 1 } : seat)) };
  const second = seatYields(advanced, 0);
  assert.equal(second.gross.alloys, Math.round(first.gross.alloys * ERAS[1].mul.alloys), 'Industry pays +25 % alloys');
  assert.equal(second.gross.energy, first.gross.energy, 'and nothing to energy');
});

test('a yard fills its queue from alloy output and launches what it finishes', () => {
  let game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  const queued = queueOrders(game, 0, { build: [{ system: home.id, kind: 'ship', key: 'scout' }] });
  assert.equal(queued.ok, true);
  assert.equal(game.pending[0].build.length, 1, 'the order is queued, not applied');
  assert.equal(home.colony.queue.length, 0, 'and the yard has not started it yet');

  const hulls = () => game.fleets.filter((f) => f.seat === 0).reduce((sum, f) => sum + f.ships.length, 0);
  const before = hulls();
  let turns = 0;
  while (hulls() === before && turns < 10) {
    game = resolveTurn(game);
    turns += 1;
  }
  assert.ok(turns <= 4, `a 20-alloy scout leaves the yard in ${turns} turn(s)`);
  assert.equal(hulls(), before + 1, 'exactly one hull arrived');
  assert.match(game.log.map((entry) => entry.text).join(' '), /Scout leaves the yard/);
});

test('a building is built once, and a second one is not on offer', () => {
  let game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  queueOrders(game, 0, { build: [{ system: home.id, kind: 'building', key: 'mine' }] });
  for (let turn = 0; turn < 12; turn += 1) game = resolveTurn(game);
  assert.ok(systemOf(game, home.id).buildings.includes('mine'), 'the mine came online');
  const options = buildOptions(game, 0, home.id);
  assert.equal(options.some((option) => option.key === 'mine'), false, 'a built structure is not offered twice');
});

test('every hull keeps one action pool, and a course spends a point from each hull', () => {
  const game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  const fleet = game.fleets.find((entry) => entry.seat === 0 && entry.id === 'w0');
  const target = game.systems
    .filter((system) => system.id !== home.id)
    .map((system) => ({ system, path: findPath(game, home.id, system.id) }))
    .find((entry) => entry.path);
  const queued = queueOrders(game, 0, { move: [{ fleet: fleet.id, to: target.system.id }] });
  assert.deepEqual(queued.refused, [], 'a course is inside the hulls’ pools');
  assert.equal(queued.pending.move.length, 1);
  const pools = actionPools(game, 0);
  for (const [index] of fleet.ships.entries()) {
    assert.equal(pools.hulls[hullKey(fleet, fleet.ships[index], index)].left, ACTION_POINTS.hull - ACTION_COSTS.move.ap,
      `${fleet.ships[index].type} paid a point from its own pool`);
  }
  const work = game.fleets.find((entry) => entry.seat === 0 && entry.id === 'k0');
  for (const [index] of work.ships.entries()) {
    assert.equal(pools.hulls[hullKey(work, work.ships[index], index)].left, ACTION_POINTS.hull,
      'a hull that did nothing still holds its whole pool');
  }
  // One course a turn: a station course cannot share the turn with a star course.
  const both = queueOrders(game, 0, {
    ...queued.pending,
    station: [{ fleet: fleet.id, to: { x: 0, y: 0, z: 30000 } }],
  });
  assert.equal(both.pending.station.length, 0, 'the second course is refused');
  assert.match(both.refused.join(' '), /already has a course/);
});

test('a colony has one action a turn: one build, or one cancellation', () => {
  const game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  const outpost = game.systems.find((system) => system.owner === null && system.id !== home.id);
  outpost.owner = 0;
  outpost.colony = { pop: 1, progress: 0, queue: [] };
  outpost.buildings = ['shipyard'];
  const queued = queueOrders(game, 0, {
    build: [
      { system: home.id, kind: 'ship', key: 'scout' },
      { system: home.id, kind: 'ship', key: 'corvette' },
      { system: outpost.id, kind: 'ship', key: 'scout' },
    ],
  });
  assert.equal(queued.pending.build.length, 2, 'one build at each colony');
  assert.equal(queued.refused.length, 1, 'the second build at one colony is refused');
  assert.match(queued.refused[0], new RegExp(`${home.name} has already acted`));
  const pools = actionPools(game, 0);
  assert.equal(pools.colonies[home.id].left, 0);
  assert.equal(pools.colonies[outpost.id].left, 0, 'each colony spent its own point');
  // Cancelling an existing item costs the colony's action too, so it cannot share the turn with a build.
  home.colony.queue.push({ kind: 'ship', key: 'scout', label: 'Scout', cost: 20, ore: 6, progress: 0 });
  const cancel = queueOrders(game, 0, { ...queued.pending, cancel: [{ system: home.id, index: 0 }] });
  assert.equal(cancel.pending.cancel.length, 0, 'no colony action is left to cancel with');
  assert.match(cancel.refused.join(' '), /Cancel:/);
  const next = resolveTurn(game);
  assert.equal(actionPools(next, 0).colonies[home.id].left, ACTION_POINTS.colony, 'the new turn refills the colony');
});

test('the empire acts once a turn: an era advance or a refit, never both', () => {
  let game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  home.buildings.push('mine');
  game.seats[0].stock.science = 1000;
  const queued = queueOrders(game, 0, { advance: true, refit: [{ type: 'corvette' }, { type: 'scout' }] });
  assert.equal(queued.pending.advance, true, 'the era advance took the empire’s action');
  assert.equal(queued.pending.refit.length, 0, 'and no refit fits in the same turn');
  assert.equal(queued.refused.length, 2, 'each refused refit says why');
  assert.equal(actionPools(game, 0).empire.left, 0, 'the empire’s pool is spent');
  game = resolveTurn(game);
  assert.equal(game.seats[0].era, 1, 'the age advanced');
  assert.equal(actionPools(game, 0).empire.left, ACTION_POINTS.empire, 'the new turn refills the empire’s pool');
  game.seats[0].stock.science = 1000;
  const refit = queueOrders(game, 0, { refit: [{ type: 'corvette' }] });
  assert.equal(refit.pending.refit.length, 1, 'a refit alone is the empire’s one action');
  assert.deepEqual(refit.refused, []);
  game = resolveTurn(game);
  assert.equal(tierFor(game, 0, 'corvette'), 1, 'and the turn fits it');
});

test('the eras are a ladder of cost, a main base and unlocked hulls', () => {
  let game = seedGame();
  assert.deepEqual(canAdvance(game, 0).ok, false, 'no science, no age');
  assert.match(canAdvance(game, 0).why, /needs 120 science/);
  assert.equal(buildOptions(game, 0, game.seats[0].homeworld).some((o) => o.key === 'cruiser'), false,
    'a cruiser is not on offer in the first age');

  // The bank filled by playing, not by magic: give it the science the age asks for.
  game.seats[0].stock.science = ERAS[1].cost;
  assert.deepEqual(canAdvance(game, 0).ok, false, 'science and a base are not enough: the age wants its works');
  assert.match(canAdvance(game, 0).why, /needs alloy mine at the main base — 0 of 1 built/);
  // Build the work the age is named for. The milestones are counted **at the main base**: a
  // second world's mine does not stand in for the capital's.
  const home = systemOf(game, game.seats[0].homeworld);
  home.buildings.push('mine');
  const checklist = eraMilestones(game, 0);
  assert.equal(checklist.length, 2, 'a main base and a mine stand between Settlement and Industry');
  assert.equal(checklist.every((milestone) => milestone.ok), true, 'both are there');
  assert.deepEqual(canAdvance(game, 0).ok, true);
  queueOrders(game, 0, { advance: true });
  game = resolveTurn(game);
  assert.equal(game.seats[0].era, 1, 'the age advanced');
  const produced = seatYields(game, 0).gross.science;
  assert.equal(buildOptions(game, 0, game.seats[0].homeworld).some((o) => o.key === 'cruiser'), true,
    'and Industry unlocks the cruiser');
  assert.match(game.log.map((entry) => entry.text).join(' '), /enters the Industry era/);
  assert.equal(produced > 0, true);
});

test('fleets sail the lanes they were given, and only their owner can order them', () => {
  const game = seedGame();
  const home = game.seats[0].homeworld;
  const fleet = game.fleets.find((entry) => entry.seat === 0 && !entry.ships.some((s) => s.type === 'colony'));
  const target = game.systems.filter((s) => s.id !== home)
    .map((s) => ({ s, path: findPath(game, home, s.id) }))
    .filter((entry) => entry.path && entry.path.cost >= 2)
    .sort((a, b) => a.path.cost - b.path.cost)[0];

  assert.match(orderProblem(game, 1, { fleet: fleet.id, to: target.s.id }) ?? '', /Not your fleet/, 'a rival’s hull is not yours');
  assert.equal(orderProblem(game, 0, { fleet: fleet.id, to: target.s.id }), null);

  queueOrders(game, 0, { move: [{ fleet: fleet.id, to: target.s.id }] });
  assert.equal(game.pending[0].move[0].cost, target.path.cost, 'the sheet carries the price in turns');

  let turns = 0;
  let moved = game;
  // The order is applied by the first resolution, so the count starts at the turn that
  // puts the fleet under way, not before it.
  do {
    moved = resolveTurn(moved);
    turns += 1;
  } while (moved.fleets.find((entry) => entry.id === fleet.id)?.move && turns < 9);
  assert.ok(turns >= target.path.cost, `arrived after ${turns} turns, no earlier than the ${target.path.cost} it cost`);
  assert.equal(moved.fleets.find((entry) => entry.id === fleet.id)?.system, target.s.id, 'and at the star it was sent to');
});

test('a battle is decided by hulls and attack, and a homeworld defends itself', () => {
  const fleet = (id, ships) => ({ id, seat: 0, system: 's0', ships: ships.map((type) => ({ type, hp: SHIPS[type].hull })), move: null });
  const rng = () => ({ next: () => 0.5 }); // the tie-break held still, so the maths is the maths

  const strong = resolveBattle(rng(), [fleet('a', ['corvette', 'corvette', 'corvette'])], [fleet('b', ['corvette'])], 0);
  assert.equal(strong.attackerWins, true, 'three hulls beat one');
  assert.equal(strong.report.defenderLost, 1);

  const weak = resolveBattle(rng(), [fleet('a', ['corvette'])], [fleet('b', ['corvette', 'corvette'])], 0);
  assert.equal(weak.attackerWins, false, 'and one does not beat two');

  // A homeworld's militia is 6 + size*3 + pop; two corvettes (16 attack, 48 hull) cannot
  // out-fight it, which is what makes taking a capital a fleet job.
  const game = seedGame();
  const home = systemOf(game, game.seats[1].homeworld);
  const militia = militiaOf(home);
  assert.ok(militia > 20, `a homeworld raises ${militia}`);
  const raid = resolveBattle(rng(), [fleet('a', ['corvette', 'corvette'])], [], militia);
  assert.equal(raid.attackerWins, false, 'two corvettes do not take a homeworld');
  assert.ok(raid.militiaLeft < militia, 'but they do blunt its guns');
});

test('every rival makes legal orders for itself', () => {
  let game = seedGame(3, ['Me', 'Vael', 'Orin']);
  game.seats[1].human = false;
  game.seats[2].human = false;
  const rng = { next: () => 0.3 };
  // The opening is one colony ship, so a rival that wants a second world has to build the
  // hull for it first: give it enough turns to lay one down, fly it out and land it.
  for (let turn = 0; turn < 20; turn += 1) {
    const orders = aiOrders(game, 1, rng);
    assert.ok(orders, 'a rival always has a plan');
    assert.equal(orders.advance && !canAdvance(game, 1).ok, false, 'it only buys an era it can afford');
    for (const build of orders.build) {
      const option = buildOptions(game, 1, build.system).find((entry) => entry.key === build.key);
      assert.ok(option, `the rival builds something it may build (${build.key})`);
    }
    game = resolveTurn(game);
  }
  const rivalSystems = game.systems.filter((system) => system.owner === 1).length;
  assert.ok(rivalSystems >= 2, `a rival expands on its own (${rivalSystems} systems by turn ${game.turn})`);
});

test('a civilization dies only when it holds no world at all — then the last one standing wins', () => {
  const game = seedGame();
  const rivalHome = game.systems.find((system) => system.home === 1);
  // A rival colony elsewhere keeps the civilization alive even after its homeworld falls.
  const colony = game.systems.find((system) => system.home === null && system.owner === 1)
    ?? game.systems.find((system) => system.home === null);
  colony.owner = 1;
  colony.colony = { pop: 1, progress: 0, queue: [] };
  rivalHome.owner = 0;
  claimSystem(game, rivalHome, 0);
  assert.equal(game.seats[1].alive, true, 'one lost homeworld is not the end of a civilization');
  assert.equal(victoryCheck(game), null, 'and the war goes on');

  // Take the last world and the civilization is ended, which decides the galaxy.
  claimSystem(game, colony, 0);
  assert.equal(game.seats[1].alive, false, 'its last world is gone');
  assert.equal(victoryCheck(game), 0, 'the only civilization left wins');
});

test('four players are a game: three rivals have to fall, not one', () => {
  const game = seedGame(4, ['A', 'B', 'C', 'D']);
  const homes = game.seats.map((seat) => game.systems.find((system) => system.home === seat.id));
  for (const home of homes) home.colony = home.colony ?? { pop: 1, progress: 0, queue: [] };
  claimSystem(game, homes[1], 0);
  claimSystem(game, homes[2], 0);
  assert.equal(victoryCheck(game), null, 'two of three rivals down is not a victory');
  claimSystem(game, homes[3], 0);
  assert.equal(victoryCheck(game), 0, 'with the third gone, one civilization is left');
});

test('a victory remembers the turn it was won, before the clock turns over', () => {
  let game = seedGame();
  const rivalHome = game.systems.find((system) => system.home === 1);
  rivalHome.owner = 0;
  game.seats[1].alive = false;
  const decided = game.turn;
  game = resolveTurn(game);
  assert.equal(game.winner, 0, 'the rival has no home left');
  assert.equal(game.wonOn, decided, 'the victory records the turn it was decided');
  assert.equal(game.turn, decided + 1, 'and the clock still advances to the next round');
  const line = game.log.filter((entry) => entry.text.includes('wins the galaxy')).at(-1);
  assert.match(line.text, new RegExp(`on turn ${decided}\\.$`), 'the log names the same turn');
});

test('a rival’s books and manifests are not on your console', () => {
  const game = seedGame();
  const view = viewFor(game, 1);
  assert.equal(view.seats[0].stock, null, 'the other captain’s bank is hidden');
  assert.ok(view.seats[1].stock, 'your own bank is not');
  const rivalFleet = view.fleets.find((fleet) => fleet.seat === 0);
  assert.deepEqual(rivalFleet.ships, [], 'no manifest');
  assert.ok(rivalFleet.strength > 0 && rivalFleet.hulls > 0, 'only a strength figure');
  assert.deepEqual(view.pending[0] ?? null, null, 'and no order sheet you did not write');
});

test('a whole match runs itself without a rule blowing up', () => {
  let game = newGame({ seed: 21, seats: ['Vael', 'Orin'], human: [false, false] });
  for (let turn = 0; turn < 40 && game.winner === null; turn += 1) {
    game = resolveTurn(game);
    for (const seat of game.seats) {
      assert.ok(seat.stock.energy >= 0 && seat.stock.alloys >= 0 && seat.stock.science >= 0, 'no negative bank');
    }
    for (const fleet of game.fleets) {
      assert.ok(fleet.ships.length > 0, 'empty fleets do not linger');
      assert.ok(fleet.ships.every((ship) => ship.hp > 0), 'wrecks are removed the turn they die');
    }
    assert.ok(game.systems.every((system) => system.owner === null || seatOf(game, system.owner)), 'ownership is a real seat');
  }
  assert.ok(game.turn > 20, `the match advanced ${game.turn} turns`);
  const owned = game.systems.filter((system) => system.owner !== null).length;
  assert.ok(owned >= 4, `both sides settled the map (${owned} systems held)`);
  // The economy is running, not just the map: somebody raised a station module.
  const modules = game.systems.reduce((sum, system) => sum + (system.station?.modules ?? []).length, 0);
  assert.ok(modules > 0, `the stations were built up (${modules} modules)`);
  assert.ok(seatStrength(game, 0).hulls > 0 && seatStrength(game, 1).hulls > 0, 'nobody was wiped out on turn one');
});

test('applying an order sheet twice is not a way to build twice for free', () => {
  const game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  queueOrders(game, 0, { build: [{ system: home.id, kind: 'ship', key: 'corvette' }] });
  const sheet = game.pending[0];
  applyOrders(game, 0, sheet);
  const length = home.colony.queue.length;
  applyOrders(game, 0, sheet);
  assert.equal(home.colony.queue.length, length + 1, 'a replayed sheet is simply another order — never free');
  assert.ok(home.colony.queue.every((item) => item.cost > 0), 'and every item has a price');
});

test('population grows to its cap and stops', () => {
  let game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  const cap = popCap(home);
  for (let turn = 0; turn < 14; turn += 1) game = resolveTurn(game);
  assert.equal(systemOf(game, home.id).colony.pop, cap, `growth stops at the cap (${cap})`);
  const improved = { ...systemOf(game, home.id), buildings: ['habitat'] };
  assert.equal(popCap(improved), cap + BUILDINGS.habitat.pop, 'a habitat raises it');
});

test('an ownerless yard is not a yard: colonising is the only way to found one', () => {
  const game = seedGame();
  const empty = game.systems.find((system) => system.owner === null);
  assert.equal(buildOptions(game, 0, empty.id).length, 0, 'you cannot build on a world you do not hold');
  assert.equal(systemYield(empty).energy, 0, 'and it produces nothing');
  assert.deepEqual(fleetPower({ ships: [{ type: 'scout' }, { type: 'colony' }] }), SHIPS.scout.attack, 'a colony ship has no guns');
});

test('a miner cuts a belt into its hold, and only a transport lands the ore at a yard', () => {
  let game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  assert.ok(home.belt >= 1, 'a homeworld sits in an asteroid belt');
  const start = game.seats[0].stock.metals;
  game = resolveTurn(game);
  game = resolveTurn(game);
  assert.ok(game.seats[0].stock.metals > start, 'the transport has landed ore at the yard');

  // No transport: the miner fills its hold and nothing reaches the bank.
  const isolated = seedGame();
  for (const fleet of isolated.fleets) fleet.ships = fleet.ships.filter((ship) => ship.type !== 'transport');
  const bank = isolated.seats[0].stock.metals;
  let dig = isolated;
  for (let turn = 0; turn < 4; turn += 1) dig = resolveTurn(dig);
  assert.equal(dig.seats[0].stock.metals, bank, 'a miner never lands its own ore');
  const digger = dig.fleets.flatMap((fleet) => fleet.ships).find((ship) => ship.type === 'miner');
  assert.ok(digger.cargo > 0 && digger.cargo <= SHIPS.miner.hold, 'the ore is in the hold, waiting for a hauler');

  // A visitor cannot land ore at somebody else's yard.
  const contested = seedGame();
  const yardHome = systemOf(contested, contested.seats[0].homeworld);
  contested.fleets = contested.fleets.filter((fleet) => fleet.seat !== 0
    || !fleet.ships.some((ship) => SHIPS[ship.type]?.hold || SHIPS[ship.type]?.capacity));
  contested.fleets.push({ id: 'spy', seat: 1, system: yardHome.id, ships: [{ type: 'transport', hp: 30, cargo: 25 }], move: null });
  const ourBank = contested.seats[0].stock.metals;
  const afterVisit = resolveTurn(contested);
  assert.equal(afterVisit.seats[0].stock.metals, ourBank, 'a rival’s transport does not feed my yard');
  assert.equal(afterVisit.fleets.find((fleet) => fleet.id === 'spy').ships[0].cargo, 25, 'and the cargo stays aboard');
});

test('a hull waits for metals instead of finishing for free', () => {
  let game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  // Strip the seat's working hulls: no ore arrives.
  game.fleets = game.fleets.filter((fleet) => fleet.seat !== 0
    || !fleet.ships.some((ship) => SHIPS[ship.type]?.hold || SHIPS[ship.type]?.capacity));
  game.seats[0].stock.metals = 2;
  queueOrders(game, 0, { build: [{ system: home.id, kind: 'ship', key: 'scout' }] });
  for (let turn = 0; turn < 5; turn += 1) game = resolveTurn(game);
  const queue = systemOf(game, home.id).colony.queue;
  assert.equal(queue.length, 1, 'the scout is still on the slipway');
  assert.equal(queue[0].blocked, true, 'it says it is waiting');
  assert.equal(game.seats[0].stock.metals, 2, 'and nothing was spent');

  game.seats[0].stock.metals = 40;
  game = resolveTurn(game);
  assert.equal(systemOf(game, home.id).colony.queue.length, 0, 'with metals it leaves the yard at once');
  assert.ok(game.seats[0].stock.metals < 40, 'and the metals were spent');
});

test('hulls leave a yard, and each age unlocks its class', () => {
  const game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  assert.equal(hasShipyard(home), true, 'the homeworld is the main base and has a yard');

  const colony = game.systems.find((system) => system.owner === null && PLANET_TYPES[system.type].habit);
  colony.owner = 0;
  colony.colony = { pop: 1, progress: 0, queue: [] };
  assert.equal(buildOptions(game, 0, colony.id).some((option) => option.kind === 'ship'), false,
    'a bare colony has no yard and lays down no hull');

  const keys = (era) => {
    game.seats[0].era = era;
    return buildOptions(game, 0, home.id).map((option) => option.key);
  };
  assert.ok(keys(0).includes('miner') && keys(0).includes('transport') && keys(0).includes('research'),
    'the first age has the working hulls');
  assert.equal(keys(0).includes('cruiser'), false, 'the cruiser is locked');
  assert.ok(keys(1).includes('cruiser'), 'Industry opens the cruiser');
  assert.equal(keys(1).includes('dreadnought'), false, 'the dreadnought is locked');
  assert.ok(keys(2).includes('dreadnought'), 'Dominion opens the dreadnought');
  assert.ok(keys(3).includes('titan'), 'Ascendancy opens the titan');
  assert.ok(buildOptions(game, 0, colony.id).some((option) => option.key === 'shipyard'),
    'and Industry offers a second yard');
});

test('a research ship studies the world it orbits, and only while parked', () => {
  const game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  const before = seatYields(game, 0).gross.science;
  const lab = { id: 'lab1', seat: 0, system: home.id, ships: [{ type: 'research', hp: SHIPS.research.hull }], move: null };
  game.fleets.push(lab);
  const after = seatYields(game, 0).gross.science;
  assert.ok(after > before, `the ship read ${after - before} extra science off ${home.name}`);
  lab.move = { path: [home.id], steps: [], leg: 0, left: 1, costEach: [1], to: home.id, from: home.id, turns: 1 };
  assert.equal(seatYields(game, 0).gross.science, before, 'under way it is flying, not observing');
});

test('the relay network shortens the long crossings, and the fleet flies the route it chose', () => {
  const game = seedGame(11);
  const gates = game.systems.filter((system) => system.relay);
  assert.ok(gates.length >= 3, `the galaxy has a relay network (${gates.length} gates)`);
  let best = null;
  for (const from of game.systems) {
    for (const to of game.systems) {
      if (from.id === to.id) continue;
      const path = findPath(game, from.id, to.id);
      const direct = travelTurns(game, from, to);
      if (path?.relay && path.cost < direct && (!best || direct - path.cost > best.gain)) {
        best = { from, to, path, gain: direct - path.cost };
      }
    }
  }
  assert.ok(best, 'some crossing is shorter through the relays than in one long hop');
  assert.ok(best.path.path.length > 2, 'and it passes through the network');

  const fleet = game.fleets.find((entry) => entry.seat === 0 && entry.ships.some((ship) => ship.type === 'corvette'));
  fleet.system = best.from.id;
  fleet.move = null;
  queueOrders(game, 0, { move: [{ fleet: fleet.id, to: best.to.id }] });
  let moved = resolveTurn(game);
  const underWay = moved.fleets.find((entry) => entry.id === fleet.id);
  assert.ok(underWay.move, 'the fleet is on its way');
  assert.deepEqual(underWay.move.path, best.path.path, 'on the route the pathfinder chose');
  assert.ok(underWay.move.steps.some((step) => step.relay), 'one of its legs is a relay jump');

  let guard = 0;
  while (moved.fleets.find((entry) => entry.id === fleet.id)?.move && guard < 12) {
    moved = resolveTurn(moved);
    guard += 1;
  }
  assert.equal(moved.fleets.find((entry) => entry.id === fleet.id).system, best.to.id,
    'and it arrives at the star it was sent to');
});

test('a working fleet carries a distant belt’s ore home to the yard', () => {
  const game = seedGame(11);
  const home = systemOf(game, game.seats[0].homeworld);
  const field = game.systems
    .filter((system) => system.owner === null && system.home === null && system.id !== home.id && system.belt >= 2)
    .sort((a, b) => b.belt - a.belt || a.id.localeCompare(b.id))[0];
  assert.ok(field, 'there is a belt away from home worth working');

  const work = game.fleets.find((fleet) => fleet.seat === 0 && fleet.ships.some((ship) => ship.type === 'miner'));
  work.system = field.id;
  work.move = null;
  let dig = game;
  for (let turn = 0; turn < 5; turn += 1) dig = resolveTurn(dig);
  const atField = dig.fleets.find((fleet) => fleet.id === work.id);
  assert.ok(atField.ships.find((ship) => ship.type === 'miner').cargo > 0, 'the miner cut the belt');
  assert.ok(atField.ships.find((ship) => ship.type === 'transport').cargo > 0, 'the transport took the ore aboard');
  assert.equal(dig.seats[0].stock.metals, game.seats[0].stock.metals, 'no yard out there: nothing lands');

  queueOrders(dig, 0, { move: [{ fleet: work.id, to: home.id }] });
  let guard = 0;
  do {
    dig = resolveTurn(dig);
    guard += 1;
  } while (dig.fleets.find((fleet) => fleet.id === work.id)?.move && guard < 14);
  assert.equal(dig.fleets.find((fleet) => fleet.id === work.id).system, home.id, 'the fleet is home');

  const bank = dig.seats[0].stock.metals;
  dig = resolveTurn(dig);
  assert.ok(dig.seats[0].stock.metals > bank, `the ore reached the yard (+${dig.seats[0].stock.metals - bank})`);
});

test('a save from before the metals age gains belts, relays, metals and a working fleet', () => {
  const game = seedGame();
  game.version = 1;
  for (const system of game.systems) {
    delete system.belt;
    delete system.relay;
  }
  game.lanes = [];
  for (const seat of game.seats) delete seat.stock.metals;
  game.fleets = game.fleets.filter((fleet) => !fleet.ships.some((ship) => ship.type === 'miner' || ship.type === 'transport'));

  migrateState(game);
  assert.equal(game.version, 4, 'the save is marked migrated (the chain runs to the newest version)');
  assert.ok(game.systems.some((system) => system.belt > 0), 'the galaxy has belts again');
  assert.ok(game.lanes.length > 0, 'and a relay network');
  assert.ok(game.seats.every((seat) => Number.isFinite(seat.stock.metals)), 'the bank has metals');
  assert.ok(game.fleets.some((fleet) => fleet.seat === 0 && fleet.ships.some((ship) => ship.type === 'miner')),
    'and the seat has a mining rig');

  // Migrating twice is a no-op: a lost miner is not replaced on every restart.
  const hulls = game.fleets.reduce((sum, fleet) => sum + fleet.ships.length, 0);
  migrateState(game);
  assert.equal(game.fleets.reduce((sum, fleet) => sum + fleet.ships.length, 0), hulls);
});

test('a parked hauler alone does not start a battle', () => {
  const game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  game.fleets.push({
    id: 'spy', seat: 1, system: home.id, move: null,
    ships: [{ type: 'transport', hp: 30, cargo: 5 }],
  });
  const next = resolveTurn(game);
  assert.deepEqual(next.encounters ?? [], [], 'a working hull is not a flag');
  assert.equal(next.battle ?? null, null);
  const spy = next.fleets.find((fleet) => fleet.id === 'spy');
  assert.equal(spy?.ships?.[0]?.cargo, 5, 'and it keeps its cargo');
});

test('a battle writes back only the hulls that fought, so a working fleet keeps its cargo', () => {
  const game = seedGame();
  const home = systemOf(game, game.seats[0].homeworld);
  const war = game.fleets.find((fleet) => fleet.seat === 0 && fleet.ships.some((ship) => ship.type === 'corvette'));
  war.system = home.id;
  war.move = null;
  game.fleets.push({
    id: 'work', seat: 0, system: home.id, move: null,
    ships: [{ type: 'miner', hp: 26, cargo: 9 }, { type: 'transport', hp: 30, cargo: 4 }],
  });
  const battle = {
    id: 'bX', system: home.id, seats: [0, 1], winner: 1,
    ships: [{ type: 'corvette', seat: 0 }, { type: 'corvette', seat: 1 }],
  };
  applyBattleOutcome(game, battle, { 0: [{ type: 'corvette', hp: 20 }], 1: [{ type: 'corvette', hp: 12 }] });
  const work = game.fleets.find((fleet) => fleet.id === 'work');
  assert.equal(work.ships.length, 2, 'the hulls that were not in the fight stay');
  assert.deepEqual(work.ships.map((ship) => ship.cargo), [9, 4], 'with their cargo');
});

test('a fleet flies about its sector out of combat, and the flight costs turns', () => {
  const game = seedGame();
  const fleet = game.fleets.find((entry) => entry.seat === 0);
  assert.match(stationProblem(game, 0, { fleet: fleet.id, to: { x: 0, y: 0, z: 0 } }), /inside the world/, 'the middle of a world is not a station');
  assert.match(stationProblem(game, 0, { fleet: fleet.id, to: { x: 0, y: 0, z: STATION_MAX * 1.5 } }), /outside the sector/);
  // Clear of this system's world: the near limit follows the planet, so 20 000 is now inside it.
  const to = { x: 0, y: 0, z: 30000 };
  assert.equal(stationProblem(game, 0, { fleet: fleet.id, to }), null, 'a point out in the sector is legal');
  const turns = stationTurns(null, to);
  assert.equal(turns, Math.ceil(Math.hypot(to.x, to.y, to.z) / STATION_UNITS_PER_TURN), "the flight is priced by the sector's own speed");
  const queued = queueOrders(game, 0, { station: [{ fleet: fleet.id, to }] });
  assert.equal(queued.pending.station.length, 1, 'the course is queued, not flown');
  assert.equal(game.fleets.find((entry) => entry.id === fleet.id).stationMove, undefined, 'and nothing moves until the turn ends');

  let next = resolveTurn(game);
  for (let turn = 1; turn < turns; turn += 1) {
    const under = next.fleets.find((entry) => entry.id === fleet.id);
    assert.equal(under.stationMove?.left, turns - turn, `still ${turns - turn} turn(s) out after ${turn}`);
    assert.equal(under.station, undefined, 'and not there yet');
    next = resolveTurn(next);
  }
  const arrived = next.fleets.find((entry) => entry.id === fleet.id);
  assert.deepEqual(arrived.station, { x: 0, y: 0, z: 30000 }, 'the fleet is at its station');
  assert.equal(arrived.stationMove, null, 'and has no course left');
});

test('a fleet already under a station course refuses a second one', () => {
  const game = seedGame();
  const fleet = game.fleets.find((entry) => entry.seat === 0);
  const to = { x: 0, y: 0, z: 26000 };
  fleet.stationMove = { to, left: 2, total: 2 };
  assert.equal(stationProblem(game, 0, { fleet: fleet.id, to: { x: 0, y: 0, z: -26000 } }), null, 'a mark is not refused for that alone');
  flyStations(game);
  assert.equal(fleet.stationMove.left, 1, 'one turn closer');
  flyStations(game);
  assert.deepEqual(fleet.station, { x: 0, y: 0, z: 26000 }, 'and then it is there');
  assert.equal(fleet.stationMove, null);
});

test('the flight director points where the arrows say: yaw swings, pitch lifts, distance reaches', () => {
  const origin = { x: 0, y: 0, z: 0 };
  assert.deepEqual(coursePoint(origin, 0, 0, 1000), { x: 0, y: 0, z: 1000 }, 'nose right is +z');
  assert.deepEqual(coursePoint(origin, Math.PI / 2, 0, 1000), { x: 1000, y: 0, z: 0 }, 'a quarter turn swings to +x');
  assert.deepEqual(coursePoint(origin, 0, Math.PI / 2, 1000), { x: 0, y: 1000, z: 0 }, 'pitch up climbs straight up');
  const far = coursePoint(origin, 0, 0, 24000);
  assert.equal(Math.round(Math.hypot(far.x, far.y, far.z)), 24000, 'the distance is the distance');
  const from = coursePoint({ x: 5000, y: -2000, z: 0 }, Math.PI, 0, 3000);
  assert.deepEqual(from, { x: 5000, y: -2000, z: -3000 }, 'and it is measured from where the fleet sits');
});
test('a station stands in front of its colony: its shield soaks the salvo, then the ground answers', () => {
  const game = seedGame(11);
  const base = mainBaseOf(game, 0);
  assert.equal(colonyShieldMax(base), COLONY_SHIELD.base, 'a bare colony holds the base bubble');
  base.shield = colonyShieldMax(base);
  base.ground = [{ key: 'tank', hp: GROUND.tank.hp }];
  base.station = { level: 1, since: 1, modules: [] };
  const raider = { id: 'fRaid', seat: 1, system: base.id, ships: [{ type: 'corvette', hp: SHIPS.corvette.hull }], move: null };
  game.fleets.push(raider);
  const summary = bombard(game, 1, raider, base);
  assert.equal(summary.power, SHIPS.corvette.attack, 'a corvette brings its own gun');
  assert.equal(summary.stationShield, SHIPS.corvette.attack, 'the station is the first thing the salvo meets');
  assert.equal(summary.soaked, 0, 'and the colony shield is untouched behind it');
  assert.equal(stationShieldOf(base), STATION_DEFENCE.shieldPerLevel - SHIPS.corvette.attack, 'the station shield is worn down');
  assert.equal(colonyShieldOf(base), COLONY_SHIELD.base, 'the colony bubble has not been scratched');
  assert.equal(base.ground.length, 1, 'the ground is untouched while a shield holds');
  assert.equal(summary.ground, 0, 'nothing reached it');
  assert.ok(summary.returnFire >= stationFireOf(base) || summary.returnFire > 0, 'the station and the tank fire back');
  assert.ok(raider.ships.length === 0 || raider.ships[0].hp < SHIPS.corvette.hull, 'and the hull is hurt for it');
  assert.equal(summary.hullsLost, 1, 'a lone corvette does not survive a world firing back');

  // With no station in orbit, the colony's own shield is the next wall.
  base.station = null;
  base.buildings.push('shieldgen');
  assert.equal(colonyShieldMax(base), COLONY_SHIELD.base + BUILDINGS.shieldgen.shield, 'the generator adds its 60');
  base.shield = 4;
  const second = bombard(game, 1, { id: 'fRaid2', seat: 1, system: base.id, ships: [{ type: 'battleship', hp: SHIPS.battleship.hull }], move: null }, base);
  assert.equal(second.ground > 0, true, 'what the shields cannot hold lands on the ground');
});

test('the shield regrows every turn, and diverting power doubles it', () => {
  const game = seedGame(13);
  const base = mainBaseOf(game, 0);
  base.shield = 0;
  const plain = systemOf(resolveTurn(game), base.id);
  assert.equal(colonyShieldOf(plain), Math.round(COLONY_SHIELD.base * COLONY_SHIELD.regen), 'a quarter of the bubble a turn');
  const diverting = seedGame(13);
  const again = mainBaseOf(diverting, 0);
  again.shield = 0;
  const queued = queueOrders(diverting, 0, { divert: true });
  assert.equal(queued.pending.divert, true, 'the empire spends its action on the shields');
  assert.equal(ACTION_COSTS.divert.pool, 'empire', 'and it is the empire’s action, not a colony’s');
  const next = systemOf(resolveTurn(diverting), again.id);
  assert.equal(colonyShieldOf(next), Math.round(COLONY_SHIELD.base * COLONY_SHIELD.divert), 'diverted, it regrows twice as fast');
});

test('the ground army is laid down in a colony, and the goals read the state', () => {
  const game = seedGame(17);
  const base = mainBaseOf(game, 0);
  const options = buildOptions(game, 0, base.id);
  for (const key of ['tank', 'infantry', 'car']) {
    assert.ok(options.some((option) => option.kind === 'unit' && option.key === key), `${key} is on the colony’s list`);
  }
  assert.ok(options.some((option) => option.key === 'steel'), 'a steel mine is buildable');
  assert.ok(options.some((option) => option.key === 'water'), 'so is a water refinery');
  assert.ok(options.some((option) => option.key === 'power'), 'and a power plant');
  assert.equal(options.some((option) => option.key === 'shieldgen'), false, 'the shield waits for Industry');
  completeBuild(game, game.seats[0], base, { kind: 'unit', key: 'tank' });
  assert.deepEqual(base.ground, [{ key: 'tank', hp: GROUND.tank.hp }], 'a finished unit stands on the world');
  const goals = goalsOf(game, 0);
  assert.equal(goals[0].key, 'settle');
  assert.equal(goals.find((goal) => goal.key === 'settle').done, true, 'the base is the first goal, and it is done');
  assert.equal(goals.find((goal) => goal.key === 'army').done, true, 'a ground unit closes the army goal');
  assert.equal(goals.find((goal) => goal.key === 'victory').done, false, 'the rival still lives');
  assert.ok(viewFor(game, 0).goals.length === goals.length, 'the console is handed the same list');
});

test('a ground unit has a skill, and its stance changes the fight that turn', () => {
  const game = seedGame(23);
  const base = mainBaseOf(game, 0);
  base.ground = [
    { key: 'infantry', hp: GROUND.infantry.hp },
    { key: 'tank', hp: GROUND.tank.hp },
    { key: 'plane', hp: GROUND.plane.hp },
  ];
  // Every ground class names at least one skill the console can offer.
  for (const [key, unit] of Object.entries(GROUND)) {
    assert.ok(unit.skills?.length, `${key} has a skill`);
    for (const skill of unit.skills) assert.ok(GROUND_STANCES[skill.id], `${key}/${skill.id} has a stance`);
  }
  const plain = groundDefence(base);
  const queued = queueOrders(game, 0, { ground: [{ system: base.id, index: 0, skill: 'digIn' }] });
  assert.equal(queued.pending.ground.length, 1, 'the stance is on the sheet');
  assert.equal(queued.pending.ground[0].skill, 'digIn');
  assert.equal(ACTION_COSTS.ground.pool, 'colony', 'and it costs the colony its action');

  // Dug in, the infantry answers half again as hard — but only for the turn it was ordered in.
  const dug = resolveTurn(game);
  const world = systemOf(dug, base.id);
  const stance = world.ground[0].stance;
  assert.equal(stance, 'digIn', 'the stance rode into the resolution');
  assert.equal(world.ground[1].stance, null, 'and the units that were not ordered are untouched');
  const withStance = groundDefence(world);
  assert.ok(withStance > plain, `a dug-in world defends harder (${plain} -> ${withStance})`);
  const after = resolveTurn(dug);
  assert.equal(systemOf(after, base.id).ground[0].stance, null, 'and the stance is spent with the turn');
});

test('a bomber on the ground thins the salvo before it lands', () => {
  const game = seedGame(29);
  const base = mainBaseOf(game, 0);
  base.ground = [{ key: 'plane', hp: GROUND.plane.hp, stance: 'strafe' }];
  base.shield = colonyShieldMax(base);
  const raider = { id: 'fS', seat: 1, system: base.id, ships: [{ type: 'battleship', hp: SHIPS.battleship.hull }], move: null };
  const summary = bombard(game, 1, raider, base);
  assert.equal(summary.power, Math.round(SHIPS.battleship.attack * 0.75), 'the sortie takes a quarter of the salvo');
  assert.ok(summary.soaked <= summary.power, 'and what is left meets the shield');
});

