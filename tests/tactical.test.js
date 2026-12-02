import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyBattleOutcome, distanceBetween, findPath, newGame, resolveTurn, seatOf, travelTurns, RELAY_JUMP_TURNS,
  TRAVEL_UNITS_PER_TURN,
} from '../public/empire-rules.js';
import {
  autoplayBattle, battleOutcome, battlePlanOf, battleShipOf, bearingFace, capabilities, courseNeedsTurn,
  coursePoints, clearBattlePlan, commitBattleRound, createBattle, forwardOf, gunReady, gunReaches, hitChance, hullOf, leadPoint,
  predictCourse, predictPath, priceShot, queueBattleOrder, resolveBattleRound, sectorTerrain, angleBetween, BATTLE,
  CLASS_GUNS, courseOpen, courseReach, FACE_LABELS, insideNebula, lineInNebula, PART_KEYS, SECTOR, SECTOR_SCALE, sectorOpenShare,
  SHIELD_FACES, SHIP_RADIUS, VERBS, WEAPONS, yawToward, turnBudgetOf,
  turnRadiusOf, shipRadiusOf, sweptBodyHit, sweptShipHit,
} from '../public/tactical-rules.js';

/**
 * The battle is the Battleships arena's fight, resolved WEGO-style: four shield faces that
 * follow the hull's rotation, four parts behind them, the arena's weapon books with drain and
 * pierce, the verbs — and both sides writing their round blind before it is played out tick by
 * tick.
 */

const arena = (attackers, defenders, militia = 0, names = {}) => createBattle({
  id: 'b', system: { id: 's1', name: 'Draa' }, attackerSeat: 0, defenderSeat: 1,
  attackers, defenders, militia, names, rng: () => 0.5,
});

/** Write a whole round for one seat and seal it. */
const plan = (battle, seat, orders) => {
  let working = battle;
  for (const order of orders) {
    const result = queueBattleOrder(working, seat, order);
    assert.equal(result.ok, true, result.why);
    working = result.battle;
  }
  if (working.ready?.[seat]) return working;
  const sealed = commitBattleRound(working, seat);
  assert.equal(sealed.ok, true, sealed.why);
  return sealed.battle;
};

/** Seal both sides and play the round out. */
const play = (battle, seatZero = [], seatOne = [], rng = () => 0.5) => resolveBattleRound(
  plan(plan(battle, 0, seatZero), 1, seatOne),
  rng,
);

test('travel costs turns in proportion to distance, and any world can reach any world', () => {
  const game = newGame({ seed: 7, seats: ['A', 'B'], human: [true] });
  const a = game.systems[0];
  for (const b of game.systems) {
    if (a.id === b.id) continue;
    const turns = travelTurns(game, a, b);
    assert.equal(turns, Math.max(1, Math.round(distanceBetween(a, b) / TRAVEL_UNITS_PER_TURN)), `${a.name} → ${b.name}`);
    const path = findPath(game, a.id, b.id);
    assert.ok(path, `${a.name} reaches ${b.name}`);
    assert.ok(path.cost <= turns, 'a relay may shorten a journey, never lengthen it');
  }
  // The galaxy is a volume, not a rail map: every pair is flown direct, and a lane is a relay
  // gate pair — one turn however far apart the gates stand.
  for (const lane of game.lanes) {
    assert.equal(lane.cost, RELAY_JUMP_TURNS);
    assert.equal(findPath(game, lane.a, lane.b).cost, RELAY_JUMP_TURNS, `${lane.a} ↔ ${lane.b} is one jump`);
  }
});

test('four faces follow the hull, so rotation decides what a shot hits', () => {
  const battle = arena([{ ships: [{ type: 'cruiser', hp: 60 }] }], [{ ships: [{ type: 'cruiser', hp: 60 }] }]);
  const target = battle.ships.find((ship) => ship.seat === 1);
  target.x = 0; target.z = 0; target.yaw = 0;
  // Facing +z (yaw 0): the nose is fore, the tail aft.
  assert.equal(bearingFace(target, { x: 0, z: 300 }), 'fore');
  assert.equal(bearingFace(target, { x: 0, z: -300 }), 'aft');
  assert.equal(bearingFace(target, { x: 300, z: 0 }), 'starboard');
  assert.equal(bearingFace(target, { x: -300, z: 0 }), 'port');
  target.yaw = Math.PI / 2;
  assert.equal(bearingFace(target, { x: 300, z: 0 }), 'fore');
  assert.equal(bearingFace(target, { x: 0, z: -300 }), 'starboard');
  assert.equal(bearingFace(target, { x: -300, z: 0 }), 'aft');
  assert.equal(bearingFace(target, { x: 0, z: 300 }), 'port');
  assert.equal(yawToward({ x: 0, z: 0 }, { x: 0, z: 5 }), 0, 'a point on +z is yaw 0');
  assert.equal(Object.keys(FACE_LABELS).length, 4);
});

test('a face absorbs everything behind it: pierce goes through, drain burns the generator', () => {
  const plain = priceShot({ weapon: WEAPONS['pulse-repeater'], damage: 9, shield: 16, armor: 2 });
  assert.equal(plain.absorbed, 9);
  assert.equal(plain.dealt, 0, 'a face with charge stops the shot whole');
  assert.equal(plain.shield, 7);

  const breached = priceShot({ weapon: WEAPONS['pulse-repeater'], damage: 9, shield: 4, armor: 2 });
  assert.equal(breached.absorbed, 4);
  assert.equal(breached.dealt, 3, 'what got through meets the armour');
  assert.equal(breached.breached, true);

  const drained = priceShot({ weapon: WEAPONS['ion-burst'], damage: 12, shield: 6, armor: 2 });
  assert.equal(drained.absorbed, 6, 'drain eats the last of the face');
  assert.equal(drained.dealt, 10, '12 − armour 2');

  const piercing = priceShot({ weapon: WEAPONS['mass-driver'], damage: 20, shield: 60, armor: 3 });
  assert.equal(piercing.dealt, 3, 'pierce 6 ignores the face and only armour stops it: 6 − 3');
  assert.equal(piercing.absorbed, 14, 'the rest of the volley is soaked');
});

test('four parts, four pools: no guns, no shot; no drive, no way; no jets, no turn', () => {
  const battle = arena([{ ships: [{ type: 'corvette', hp: 24 }] }], [{ ships: [{ type: 'corvette', hp: 24 }] }]);
  const ship = battle.ships.find((entry) => entry.seat === 0);
  assert.deepEqual(PART_KEYS, ['weapons', 'engines', 'steering', 'hull']);
  assert.equal(ship.parts.hull.value, 24, 'the hull part is the ship’s life');
  assert.equal(ship.parts.weapons.value, 7, '30 % of 24, the arena split');

  const rebuild = (patch) => ({ ...battle, ships: battle.ships.map((s) => (s.id === ship.id ? { ...ship, ...patch } : s)) });
  const enemy = battle.ships.find((entry) => entry.seat === 1);

  const noGuns = rebuild({ parts: { ...ship.parts, weapons: { value: 0, max: 7 } } });
  const shot = queueBattleOrder(noGuns, 0, { kind: 'fire', ship: ship.id, weapon: 'pulse-repeater', target: enemy.id });
  assert.equal(shot.ok, false);
  assert.match(shot.why, /guns are gone/);

  const noDrive = rebuild({ parts: { ...ship.parts, engines: { value: 0, max: 7 } } });
  const burned = queueBattleOrder(noDrive, 0, { kind: 'thrust', ship: ship.id, dir: { x: 1, y: 0, z: 0 }, points: 1 });
  assert.equal(burned.ok, false);
  assert.match(burned.why, /cannot make way/);

  const noJets = rebuild({ parts: { ...ship.parts, steering: { value: 0, max: 5 } } });
  const turned = queueBattleOrder(noJets, 0, { kind: 'turn', ship: ship.id, toward: { x: 0, z: 0 } });
  assert.equal(turned.ok, false);
  assert.match(turned.why, /cannot come about/);

  assert.deepEqual(capabilities(noGuns.ships[0]), { fire: false, thrust: true, steer: true, alive: true });
});

test('orders are written, not applied: nothing moves until both sides commit', () => {
  const battle = arena([{ ships: [{ type: 'corvette', hp: 24 }] }], [{ ships: [{ type: 'corvette', hp: 24 }] }]);
  const ship = battle.ships.find((s) => s.seat === 0);
  const start = { x: ship.x, y: ship.y, z: ship.z };

  const written = queueBattleOrder(battle, 0, { kind: 'thrust', ship: ship.id, dir: { x: 1, y: 0, z: 0 }, points: 2 });
  assert.equal(written.ok, true, written.why);
  assert.equal(written.battle.ap[0], BATTLE.apPerRound - 2, 'the points are held by the plan');
  assert.deepEqual(battlePlanOf(written.battle, 0).orders.length, 1);
  assert.deepEqual([ship.x, ship.y, ship.z], [start.x, start.y, start.z], 'the world has not moved');

  const sealed = commitBattleRound(written.battle, 0);
  assert.equal(sealed.resolved, false, 'one side is not a round');
  const half = play(sealed.battle, [], []);
  assert.equal(half.round, 2, 'both committed, the round played out');
  const moved = half.ships.find((s) => s.id === ship.id);
  assert.notDeepEqual([moved.x, moved.y, moved.z], [start.x, start.y, start.z], 'now it has');
  assert.equal(half.ap[0], BATTLE.apPerRound, 'and the pools are full again');
});

test('momentum carries: a point of thrust keeps moving the hull in later rounds', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'corvette', hp: 24 }] }], [{ ships: [{ type: 'corvette', hp: 24 }] }]));
  const ship = battle.ships.find((s) => s.seat === 0);
  const nose = forwardOf(ship);
  // A burn pushes along the nose, as the arena's throttle does — no free-vector drive here.
  const first = play(battle, [{ kind: 'thrust', ship: ship.id, points: 3 }], []);
  const afterOne = first.ships.find((s) => s.id === ship.id);
  const speed = Math.hypot(afterOne.velocity.x, afterOne.velocity.y, afterOne.velocity.z);
  assert.ok(speed > 0, 'the burn left velocity behind');
  assert.ok(speed <= BATTLE.maxSpeed + 0.001, 'up to the cap');
  const along = afterOne.velocity.x * nose.x + afterOne.velocity.y * nose.y + afterOne.velocity.z * nose.z;
  assert.ok(along > speed * 0.99, 'and it is going the way the nose points');
  const before = { x: afterOne.x, y: afterOne.y, z: afterOne.z };
  const second = play(first, [], []);
  const afterTwo = second.ships.find((s) => s.id === ship.id);
  assert.ok(Math.hypot(afterTwo.x - before.x, afterTwo.y - before.y, afterTwo.z - before.z) > 0, 'no points spent, still flying');
  assert.ok((afterTwo.x - before.x) * nose.x + (afterTwo.z - before.z) * nose.z > 0, 'along the heading it burned in');
  assert.ok(Math.hypot(afterTwo.velocity.x, afterTwo.velocity.y, afterTwo.velocity.z) < speed, 'and the drift bleeds off');
  const spent = play(second, [], []);
  const afterThree = spent.ships.find((s) => s.id === ship.id);
  assert.ok(Math.hypot(afterThree.velocity.x, afterThree.velocity.y, afterThree.velocity.z) > 0, 'momentum is not a one-round trick');
});

test('a turn rotates the nose, not the drift: momentum is Newtonian', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'cruiser' }] }], [{ ships: [{ type: 'cruiser' }] }]));
  const ship = battle.ships.find((s) => s.seat === 0);
  const placed = {
    ...battle,
    ships: battle.ships.map((s) => (s.id === ship.id
      ? { ...s, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, velocity: { x: 120, y: 0, z: 0 } }
      : { ...s, x: 0, y: 0, z: 30000 })),
  };
  const startNose = forwardOf(placed.ships.find((s) => s.id === ship.id));
  // The nose starts on +z and is ordered onto +x: a full swing, while the drift is already +x.
  const planned = plan(placed, 0, [{ kind: 'turn', ship: ship.id, toward: { x: 1, y: 0, z: 0 } }]);
  const after = play(planned, [], []).ships.find((s) => s.id === ship.id);
  const speed = Math.hypot(after.velocity.x, after.velocity.y, after.velocity.z);
  assert.ok(speed > 0, 'the hull is still moving');
  assert.ok(after.velocity.x / speed > 0.999, 'the drift still points where it did: rotating did not bend it');
  assert.ok(Math.abs(speed - 120 * BATTLE.driftDecay) < 1e-6, 'only the helm trim touches its length');
  assert.ok(angleBetween(startNose, forwardOf(after)) > 0.5, 'while the nose came about');
});

test('the helm spends one point of the pool and turns no more than its budget', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'cruiser' }] }], [{ ships: [{ type: 'cruiser' }] }]));
  const ship = battle.ships.find((s) => s.seat === 0);
  const start = forwardOf(ship);
  // Straight up: pitch only, and sixty degrees is the most a point buys.
  const up = { x: ship.x, y: ship.y + 400, z: ship.z };
  const planned = plan(battle, 0, [{ kind: 'turn', ship: ship.id, toward: up }]);
  const written = battlePlanOf(planned, 0).orders[0];
  assert.equal(written.kind, 'turn');
  assert.ok(written.forward.y > 0.9, 'the helm aims the nose up');
  const turned = play(planned, [], []).ships.find((s) => s.id === ship.id);
  const swept = (angleBetween(start, forwardOf(turned)) * 180) / Math.PI;
  assert.ok(Math.abs(swept - BATTLE.turnDegrees) < 1.5, `swept ${swept.toFixed(1)}°, budget ${BATTLE.turnDegrees}°`);
  assert.ok(turned.pitch > 0, 'and the hull is nose-up afterwards');

  // Two points of helm reach the mark, because the second one picks up where the first stopped.
  const twice = plan(battle, 0, [
    { kind: 'turn', ship: ship.id, toward: up },
    { kind: 'turn', ship: ship.id, toward: up },
  ]);
  const aimed = play(twice, [], []).ships.find((s) => s.id === ship.id);
  assert.ok(Math.abs(((aimed.pitch * 180) / Math.PI) - 90) < 2, 'a second point finishes the climb');
});

test('a shield face follows the hull in three dimensions, not just its yaw', () => {
  const battle = arena([{ ships: [{ type: 'cruiser' }] }], [{ ships: [{ type: 'cruiser' }] }]);
  const target = battle.ships.find((s) => s.seat === 1);
  target.x = 0; target.y = 0; target.z = 0; target.yaw = 0; target.pitch = 0;
  // Level: a gun ahead meets the fore face, one astern the aft, one abeam the sides.
  assert.equal(bearingFace(target, { x: 0, y: 0, z: 300 }), 'fore');
  assert.equal(bearingFace(target, { x: 0, y: 0, z: -300 }), 'aft');
  assert.equal(bearingFace(target, { x: 300, y: 0, z: 0 }), 'starboard');
  assert.equal(bearingFace(target, { x: -300, y: 0, z: 0 }), 'port');
  // Nose up: a gun below and ahead is now over the nose, so it meets the fore face.
  target.pitch = Math.PI / 4;
  assert.equal(bearingFace(target, { x: 0, y: -300, z: 300 }), 'fore');
  assert.equal(bearingFace(target, { x: 0, y: -300, z: 0 }), 'aft', 'dead astern-below is the aft');
  // Nose down: the same gun below is now over the nose from underneath.
  target.pitch = -Math.PI / 4;
  assert.equal(bearingFace(target, { x: 0, y: -300, z: 0 }), 'fore');
  // Pitching does not move the beam faces.
  assert.equal(bearingFace(target, { x: 300, y: 120, z: 0 }), 'starboard');
});

test('a round is played out in ticks, and the frames are what the page replays', () => {
  const battle = arena([{ ships: [{ type: 'corvette', hp: 24 }] }], [{ ships: [{ type: 'corvette', hp: 24 }] }]);
  const ship = battle.ships.find((s) => s.seat === 0);
  const played = play(battle, [{ kind: 'thrust', ship: ship.id, dir: { x: 1, y: 0, z: 0 }, points: 1 }], []);
  assert.equal(played.frames.length, BATTLE.ticksPerRound, 'one frame per tick');
  for (const frame of played.frames) {
    assert.equal(frame.ships.length, played.ships.length, 'every hull is in every frame');
    assert.ok(Array.isArray(frame.shots));
  }
  const xs = played.frames.map((frame) => frame.ships.find((s) => s.id === ship.id).x);
  assert.deepEqual(xs, [...xs].sort((a, b) => a - b), 'a burn on +x walks the hull along +x');
  assert.ok(new Set(xs).size > 1, 'it really moved between ticks');
});

test('a hull that manoeuvred walks out of the aim, and the shot is harder', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'cruiser', hp: 60 }] }], [{ ships: [{ type: 'corvette', hp: 24 }] }]));
  const shooter = battle.ships.find((s) => s.seat === 0);
  const target = battle.ships.find((s) => s.seat === 1);
  const weapon = WEAPONS['plasma-barrage'];
  // Aim taken from a hull at rest, then from a hull already running.
  const still = leadPoint(shooter, target, weapon);
  const runner = { ...target, velocity: { x: 40 * SECTOR_SCALE, y: 0, z: 0 } };
  const led = leadPoint(shooter, runner, weapon);
  assert.ok(weapon.lead > 1, 'a barrage takes more than one tick to land');
  assert.equal(led.x - still.x, 40 * SECTOR_SCALE * (weapon.lead - 1), 'the lead is the target velocity times the flight time');

  // Now the real thing: the same shot, once at a hull that holds still, once at one that burns.
  // The pair is kept further apart than their two radii, so nothing in this test is a collision.
  const base = { ...battle, ships: battle.ships.map((s) => (s.id === shooter.id ? { ...s, x: target.x - 400 * SECTOR_SCALE, z: target.z, yaw: 0 } : s)) };
  const held = play(base, [{ kind: 'fire', ship: shooter.id, weapon: 'plasma-barrage', target: target.id, part: 'hull' }], [], () => 0.5);
  const dodged = play(base, [{ kind: 'fire', ship: shooter.id, weapon: 'plasma-barrage', target: target.id, part: 'hull' }],
    [{ kind: 'thrust', ship: target.id, dir: { x: 1, y: 0, z: 0 }, points: 3 }], () => 0.5);
  const heldShot = held.frames.flatMap((frame) => frame.shots)[0];
  const dodgedShot = dodged.frames.flatMap((frame) => frame.shots)[0];
  assert.ok(heldShot.drift < 5 * SECTOR_SCALE, `a hull that held still drifted ${heldShot.drift}`);
  assert.ok(dodgedShot.drift > 20 * SECTOR_SCALE, `a hull that burned drifted ${dodgedShot.drift}`);
  assert.ok(dodgedShot.chance < heldShot.chance, 'and that is a worse shot');
});

test('every gun has its own clock, and the clock ticks down a round at a time', () => {
  const battle = arena([{ ships: [{ type: 'corvette', hp: 24 }] }], [{ ships: [{ type: 'cruiser', hp: 60 }] }]);
  const ship = battle.ships.find((s) => s.seat === 0);
  const target = battle.ships.find((s) => s.seat === 1);
  const close = { ...battle, ships: battle.ships.map((s) => (s.id === ship.id ? { ...s, x: target.x - 200 * SECTOR_SCALE, z: target.z, yaw: 0 } : s)) };
  assert.deepEqual(ship.guns, [...CLASS_GUNS.fighter], 'a fighter carries the fighter book');

  const fired = play(close, [{ kind: 'fire', ship: ship.id, weapon: 'pulse-repeater', target: target.id, part: 'hull' }], []);
  const after = fired.ships.find((s) => s.id === ship.id);
  assert.equal(after.cooldowns['pulse-repeater'], WEAPONS['pulse-repeater'].cooldown - 1, 'the clock started at the shot and ticked once');
  assert.equal(WEAPONS['pulse-repeater'].cooldown, 1, 'the fighter book cycles every round');
  assert.equal(gunReady(after, 'pulse-repeater'), true, 'and the repeater is loaded again the next round');
  assert.equal(gunReady(after, 'seeker-missile'), true, 'and so is the seeker');

  let working = fired;
  for (let i = 0; i < WEAPONS['pulse-repeater'].cooldown; i += 1) working = play(working);
  assert.equal(gunReady(working.ships.find((s) => s.id === ship.id), 'pulse-repeater'), true);
  const twice = queueBattleOrder(working, 0, { kind: 'fire', ship: ship.id, weapon: 'pulse-repeater', target: target.id });
  assert.equal(twice.ok, true, twice.why);
  const again = queueBattleOrder(twice.battle, 0, { kind: 'fire', ship: ship.id, weapon: 'pulse-repeater', target: target.id });
  assert.equal(again.ok, false, 'one gun, one shot in a round');
  assert.match(again.why, /already in this round/);
});

test('the verbs come from the arena, and they land before the first tick', () => {
  const battle = arena([{ ships: [{ type: 'cruiser', hp: 60 }] }], [{ ships: [{ type: 'cruiser', hp: 60 }] }]);
  const shooter = battle.ships.find((s) => s.seat === 0);
  const target = battle.ships.find((s) => s.seat === 1);
  const close = { ...battle, ships: battle.ships.map((s) => (s.id === shooter.id ? { ...s, x: target.x - 150 * SECTOR_SCALE, z: target.z, yaw: 0 } : s)) };

  const braced = play(close, [{ kind: 'brace', ship: shooter.id }], []);
  assert.equal(braced.ships.find((s) => s.id === shooter.id).braced, true, 'a brace holds until something hits it');
  assert.deepEqual(braced.frames[0].actions, [{ ship: shooter.id, kind: 'brace', face: null, part: null }],
    'the replay carries the verb so the page can animate it');

  const evaded = play(close, [{ kind: 'evade', ship: shooter.id }], []);
  const dodger = evaded.ships.find((s) => s.id === shooter.id);
  assert.equal(dodger.evade, 2, 'three rounds of dodge, one spent');
  assert.ok(hitChance(WEAPONS['ion-burst'], target, dodger) < hitChance(WEAPONS['ion-burst'], target, shooter), 'a dodge spoils the enemy aim');

  const routed = play(close, [{ kind: 'route', ship: shooter.id, face: 'aft' }], []);
  const fed = routed.ships.find((s) => s.id === shooter.id);
  assert.ok(fed.faces.aft.value >= fed.faces.fore.value, 'the aft is fed');
  assert.equal(fed.verbs.route, VERBS.route.cooldown - 1, 'and the verb is on its clock');
  for (const face of SHIELD_FACES) assert.ok(fed.faces[face].value <= fed.faces[face].bank);

  const hurt = { ...close, ships: close.ships.map((s) => (s.id === shooter.id ? { ...s, parts: { ...s.parts, engines: { value: 2, max: 18 } } } : s)) };
  const repaired = play(hurt, [{ kind: 'repair', ship: shooter.id, part: 'engines' }], []);
  assert.ok(repaired.ships.find((s) => s.id === shooter.id).parts.engines.value > 2);

  const twice = queueBattleOrder(close, 0, { kind: 'evade', ship: shooter.id });
  const onClock = queueBattleOrder({ ...close, ships: close.ships.map((s) => (s.id === shooter.id ? { ...s, verbs: { evade: 4 } } : s)) }, 0, { kind: 'evade', ship: shooter.id });
  assert.equal(twice.ok, true, twice.why);
  assert.equal(onClock.ok, false);
  assert.match(onClock.why, /on its clock/);
});

test('a brace halves the hull damage of the next hit that lands', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'dreadnought', hp: 140 }] }], [{ ships: [{ type: 'cruiser', hp: 60 }] }]));
  const shooter = battle.ships.find((s) => s.seat === 0);
  const target = battle.ships.find((s) => s.seat === 1);
  // The mass driver is a fore mount: the nose has to point at the target for it to bear.
  const close = { ...battle, ships: battle.ships.map((s) => (s.id === shooter.id ? { ...s, x: target.x - 400 * SECTOR_SCALE, z: target.z, yaw: Math.PI / 2 } : s)) };

  const damage = (state, braced) => {
    const ships = braced ? state.ships.map((s) => (s.id === target.id ? { ...s, braced: true } : s)) : state.ships;
    const played = play({ ...state, ships }, [{ kind: 'fire', ship: shooter.id, weapon: 'mass-driver', target: target.id, part: 'hull' }], [], () => 0.01);
    const after = played.ships.find((s) => s.id === target.id);
    return after.parts.hull.max - after.parts.hull.value;
  };
  const plain = damage(close, false);
  const braced = damage(close, true);
  assert.ok(plain > 0, 'the plain hit got through');
  assert.ok(braced <= Math.max(1, Math.ceil(plain / 2)), `${braced} should be about half of ${plain}`);
});

test('one pool pays for thrust, turn, firing and the verbs, and clearing the plan gives it back', () => {
  const battle = arena([{ ships: [{ type: 'corvette', hp: 24 }] }], [{ ships: [{ type: 'cruiser', hp: 60 }] }]);
  const ship = battle.ships.find((s) => s.seat === 0);
  assert.equal(battle.ap[0], BATTLE.apPerRound);

  const turned = queueBattleOrder(battle, 0, { kind: 'turn', ship: ship.id, toward: { x: 0, z: 0 } });
  assert.equal(turned.ok, true, turned.why);
  assert.equal(battle.ap[0] - turned.battle.ap[0], 1, 'a turn costs one');

  const burned = queueBattleOrder(turned.battle, 0, { kind: 'thrust', ship: ship.id, dir: { x: 1, y: 0, z: 0 }, points: 2 });
  assert.equal(burned.battle.ap[0], BATTLE.apPerRound - 3, 'a burn comes out of the same pool');

  const braced = queueBattleOrder(burned.battle, 0, { kind: 'brace', ship: ship.id });
  assert.equal(braced.battle.ap[0], BATTLE.apPerRound - 3 - VERBS.brace.ap);

  const broke = queueBattleOrder({ ...braced.battle, ap: { 0: 0, 1: BATTLE.apPerRound }, plans: { 0: { orders: [], spent: 6 }, 1: { orders: [], spent: 0 } } }, 0, { kind: 'brace', ship: ship.id });
  assert.equal(broke.ok, false);
  assert.match(broke.why, /remain/);

  const cleared = clearBattlePlan(braced.battle, 0);
  assert.equal(cleared.ok, true, cleared.why);
  assert.equal(cleared.battle.ap[0], BATTLE.apPerRound, 'nothing was spent, so nothing is lost');
  assert.equal(battlePlanOf(cleared.battle, 0).orders.length, 0);

  const sealed = commitBattleRound(cleared.battle, 0).battle;
  const late = queueBattleOrder(sealed, 0, { kind: 'brace', ship: ship.id });
  assert.equal(late.ok, false);
  assert.match(late.why, /already committed/);
});

test('a shot at a hull the plan cannot reach is refused, and the plan costs nothing', () => {
  const battle = arena([{ ships: [{ type: 'corvette', hp: 24 }] }], [{ ships: [{ type: 'corvette', hp: 24 }] }]);
  const ship = battle.ships.find((s) => s.seat === 0);
  const target = battle.ships.find((s) => s.seat === 1);
  assert.ok(Math.hypot(ship.x - target.x, ship.z - target.z) > WEAPONS['pulse-repeater'].reach, 'the fleets open outside gun range');
  assert.equal(gunReaches(ship, target, WEAPONS['pulse-repeater']), false, 'the console can see the same range the server prices');
  const shot = queueBattleOrder(battle, 0, { kind: 'fire', ship: ship.id, weapon: 'pulse-repeater', target: target.id });
  assert.equal(shot.ok, false);
  assert.match(shot.why, /by the time it lands/);
  assert.equal(battle.ap[0], BATTLE.apPerRound);
});

test('a gun reaches a hull inside its envelope and not one beyond it', () => {
  const gun = WEAPONS['pulse-repeater'];
  const shooter = { x: 0, y: 0, z: 0, velocity: { x: 0, y: 0, z: 0 } };
  const runner = { x: gun.reach - 1, y: 0, z: 0, velocity: { x: 40, y: 0, z: 0 } };
  assert.equal(gunReaches(shooter, runner, gun), true);
  assert.equal(gunReaches(shooter, { ...runner, x: gun.reach + 200 }, gun), false);
});

test('the ghost path is the path flown', () => {
  const battle = arena([{ ships: [{ type: 'corvette', hp: 24 }] }], [{ ships: [{ type: 'corvette', hp: 24 }] }]);
  const ship = battle.ships.find((s) => s.seat === 0);
  const orders = [
    { kind: 'turn', ship: ship.id, toward: { x: ship.x, z: ship.z - 400 } },
    { kind: 'thrust', ship: ship.id, dir: { x: 0, y: 0, z: -1 }, points: 3 },
  ];
  let planned = battle;
  for (const order of orders) planned = queueBattleOrder(planned, 0, order).battle;
  const ghost = predictPath(planned, ship.id);
  const played = play(planned, [], []);
  const flown = played.frames.map((frame) => frame.ships.find((s) => s.id === ship.id));
  // The last frame is where the hull ended the round; the ghost's last point is the same.
  assert.deepEqual([ghost.at(-1).x, ghost.at(-1).z], [flown.at(-1).x, flown.at(-1).z]);
  assert.deepEqual(ghost.map((p) => p.z), flown.map((p) => p.z), 'every tick of the ghost matches the flight');
});

test('a fight ends when one side has nothing left, and the loser keeps no hulls', () => {
  // Open space: a dreadnought that grinds itself on the world is a fine rule, but this test is
  // about the fight coming to an end, not about terrain.
  const battle = clearSpace(arena([{ ships: [{ type: 'dreadnought', hp: 140 }] }], [{ ships: [{ type: 'scout', hp: 12 }] }]));
  const played = autoplayBattle(battle, () => 0.5);
  assert.equal(played.done, true, 'the AI finishes a fight it can win');
  const outcome = battleOutcome(played);
  assert.ok(outcome[0].length >= 1 || played.winner === 0);
  const wiped = { ...played, done: true, winner: 0, ships: played.ships.filter((s) => s.seat === 0) };
  assert.deepEqual(battleOutcome(wiped)[1], []);
  assert.ok(played.frames.length > 0, 'and it left a round to watch');
});

test('working hulls are parked out of a battle: only warships and the batteries fight', () => {
  const battle = arena(
    [{ ships: [{ type: 'corvette' }, { type: 'miner' }, { type: 'transport' }, { type: 'colony' }] }],
    [{ ships: [{ type: 'scout' }, { type: 'research' }] }],
    40,
  );
  assert.deepEqual(battle.ships.map((ship) => ship.type).sort(), ['corvette', 'militia', 'scout']);
  assert.ok(battle.ships.every((ship) => !['miner', 'transport', 'colony', 'research'].includes(ship.type)),
    'a hauler caught in the system is not a combatant');
});

test('a side with no hull left loses the round at once, not eight quiet rounds later', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'corvette' }] }], [{ ships: [{ type: 'scout' }] }]));
  const defender = battle.ships.find((s) => s.seat === 1);
  const dead = {
    ...battle,
    ships: battle.ships.map((s) => (s.id === defender.id
      ? { ...s, parts: { ...s.parts, hull: { value: 0, max: 12 } } }
      : s)),
  };
  const finished = play(dead, [], []);
  assert.equal(finished.done, true, 'the fight is over the moment the last hull is gone');
  assert.equal(finished.winner, 0);
});

test('a fought battle is written back onto the map: hulls lost, and the world if it fell', () => {
  const game = newGame({ seed: 7, seats: ['A', 'B'], human: [true] });
  // The opening hands every seat one colony ship; a match that has reached its first battle has
  // long since spent them, and a seat with a colony ship in orbit is not out (see `eliminateDone`).
  game.fleets = game.fleets.filter((fleet) => fleet.seat !== 1);
  const target = game.systems.find((system) => system.home === 1);
  target.owner = 1;
  target.colony = { pop: 4, progress: 0, queue: [] };
  target.buildings = ['mainbase'];
  game.fleets.push({ id: 'fX', seat: 0, system: target.id, ships: [{ type: 'corvette', hp: 24 }, { type: 'scout', hp: 12 }], move: null });
  // The battle carries the hulls that fought: the write-back matches survivors to them by type,
  // so anything else parked in the system (a miner, a transport) is not touched.
  applyBattleOutcome(game, {
    id: 'bX', system: target.id, seats: [0, 1], winner: 0, ships: [{ type: 'corvette' }, { type: 'scout' }],
  }, { 0: [{ type: 'corvette', hp: 9 }, { type: 'scout', hp: 4 }], 1: [] });
  const kept = game.fleets.find((entry) => entry.id === 'fX');
  assert.equal(kept.ships.length, 2, 'both hulls survived');
  assert.equal(kept.ships.find((ship) => ship.type === 'corvette').hp, 9, 'with the damage they took');
  assert.equal(target.owner, 0, 'the world changed hands');
  assert.equal(seatOf(game, 1).alive, false, 'the rival lost its homeworld');
});

test('a meeting between a captain and a rival is left for the captain to fight', () => {
  const game = newGame({ seed: 7, seats: ['A', 'B'], human: [true, false] });
  const rivalHome = game.systems.find((system) => system.home === 1);
  // The rival has landed its colony ship and holds the world; the captain brings a warship over.
  rivalHome.owner = 1;
  rivalHome.colony = { pop: 2, progress: 0, queue: [] };
  rivalHome.buildings = ['mainbase'];
  game.fleets.push({ id: 'raid', seat: 0, system: rivalHome.id, ships: [{ type: 'corvette', hp: 24 }], move: null });
  const attacker = game.fleets.find((fleet) => fleet.id === 'raid');
  const next = resolveTurn(game);
  assert.equal(next.encounters.length, 1, 'the contact is queued as a battle');
  assert.equal(next.encounters[0].system, rivalHome.id);
  assert.equal(rivalHome.owner, 1, 'nothing was decided by the turn engine');
  assert.ok(next.fleets.some((fleet) => fleet.id === attacker.id), 'and the fleet is still there');
});

test('a hull that has lost its hull pool is out of the fight', () => {
  const battle = arena([{ ships: [{ type: 'dreadnought', hp: 140 }] }], [{ ships: [{ type: 'scout', hp: 12 }] }]);
  const scout = battle.ships.find((s) => s.seat === 1);
  const dead = battle.ships.map((s) => (s.id === scout.id ? { ...s, parts: { ...s.parts, hull: { value: 0, max: 12 } } } : s));
  assert.equal(hullOf(dead.find((s) => s.id === scout.id)), 0);
  assert.equal(capabilities(dead.find((s) => s.id === scout.id)).alive, false);
  const shot = queueBattleOrder({ ...battle, ships: dead }, 0, { kind: 'fire', ship: battle.ships[0].id, weapon: 'ion-burst', target: scout.id });
  assert.equal(shot.ok, false);
  assert.match(shot.why, /already lost/);
  assert.equal(battleShipOf(battle, scout.id).id, scout.id);
});


/* ------------------------------------------------------------- the sector -- */

/** A battle with hand-made furniture, so a test can put a rock exactly where it wants one. */
const withTerrain = (battle, terrain) => ({ ...battle, terrain });

/** A battle with nothing in the way, for testing the helm and the throttle on their own. */
const clearSpace = (battle) => withTerrain(battle, {
  planet: { type: 'barren', radius: 8, x: 90000, y: 0, z: 90000 }, rocks: [], nebulas: [],
});

/** How far the flight bows off the straight chord from `start` to its last point. */
const chordDeviation = (points, start) => {
  const end = points.at(-1);
  const chord = { x: end.x - start.x, y: end.y - start.y, z: end.z - start.z };
  const length = Math.hypot(chord.x, chord.y, chord.z) || 1;
  return Math.max(...points.slice(0, -1).map((point) => {
    const arm = { x: point.x - start.x, y: point.y - start.y, z: point.z - start.z };
    return Math.hypot(
      arm.y * chord.z - arm.z * chord.y,
      arm.z * chord.x - arm.x * chord.z,
      arm.x * chord.y - arm.y * chord.x,
    ) / length;
  }));
};

test('a sector carries one world, fields of stone, banks of gas and its star — the same ones every time', () => {
  const system = { id: 's11', name: 'Pava', type: 'terran', size: 5 };
  const terrain = sectorTerrain(system);
  assert.deepEqual(sectorTerrain(system), terrain, 'the same system is the same battlefield');
  assert.equal(terrain.planet.radius, SECTOR.planetRadius + 5 * SECTOR.planetPerSize, 'a size-5 world is the biggest one there is');
  assert.ok(terrain.rocks.length >= 45, `somewhere to fly: ${terrain.rocks.length} rocks`);
  const starDistance = Math.hypot(terrain.star.x, terrain.star.y, terrain.star.z);
  const halfWay = starDistance * SECTOR.beltFloorShare;
  for (const rock of terrain.rocks) {
    const distance = Math.hypot(rock.x, rock.y, rock.z);
    assert.ok(distance < BATTLE.arenaRadius, 'every rock is inside the shell');
    // The owner's rule: no stone starts closer to the world than half its distance to the star.
    assert.ok(distance >= halfWay - 2, `a rock at ${Math.round(distance)} u starts too near the world (${Math.round(halfWay)} u)`);
    const inLane = Math.abs(rock.x) >= SECTOR.lane.inner && Math.abs(rock.x) <= SECTOR.lane.outer
      && Math.abs(rock.z) <= SECTOR.lane.z && Math.abs(rock.y) <= SECTOR.lane.y;
    assert.ok(!inLane, 'and clear of the deployment lanes');
    const toStar = Math.hypot(rock.x - terrain.star.x, rock.y - terrain.star.y, rock.z - terrain.star.z);
    assert.ok(toStar > terrain.star.r + rock.r, 'and nothing is inside the star');
  }
  // A belt is a spread of sizes, not a rack of identical boulders.
  const radii = terrain.rocks.map((rock) => rock.r).sort((a, b) => a - b);
  assert.ok(radii[radii.length - 1] > radii[0] * 3, 'pebbles and boulders in the same field');
  assert.ok(terrain.nebulas.length >= SECTOR.nebulas.min && terrain.nebulas.length <= SECTOR.nebulas.max,
    `the banks the rules promise lie between ${SECTOR.nebulas.min} and ${SECTOR.nebulas.max}, got ${terrain.nebulas.length}`);
  for (const bank of terrain.nebulas) {
    assert.ok(Math.hypot(bank.x, bank.y, bank.z) > terrain.planet.radius + bank.r, 'a bank is not inside the world');
    assert.ok(Math.hypot(bank.x, bank.y, bank.z) + bank.r < BATTLE.arenaRadius, 'and not through the shell');
  }
  // The star: on the edge of the arena, inside the sky, out of reach of any course.
  assert.ok(starDistance + terrain.star.r < BATTLE.arenaRadius, 'the star is inside the sector shell');
  assert.ok(starDistance - terrain.star.r > BATTLE.zoneRadius, 'and beyond the zone a fight is fought in');
  assert.ok(terrain.star.r > terrain.planet.radius, 'a star is bigger than the world that orbits it');
});

test('every system gets its own topography: different shapes, different counts, the same place twice', () => {
  const kinds = new Map();
  const counts = new Set();
  for (let index = 0; index < 24; index += 1) {
    const system = { id: `t${index}`, type: 'barren', size: 3 };
    const terrain = sectorTerrain(system);
    assert.deepEqual(sectorTerrain(system), terrain, `${system.id} is the same battlefield twice`);
    assert.ok(SECTOR.topographies.includes(terrain.kind), `a known shape: ${terrain.kind}`);
    kinds.set(terrain.kind, (kinds.get(terrain.kind) ?? 0) + 1);
    counts.add(terrain.rocks.length);
  }
  assert.ok(kinds.size >= 3, `the maps are not one map: ${[...kinds].join(', ')}`);
  assert.ok(counts.size >= 8, `and not the same count either: ${[...counts].join(', ')}`);
});

test('the sky is filled until half of it is taken — and not one stone more', () => {
  const kinds = new Set();
  for (let index = 0; index < 16; index += 1) {
    const terrain = sectorTerrain({ id: `f${index}`, type: 'terran', size: 1 + (index % 5) });
    kinds.add(terrain.kind);
    const share = sectorOpenShare(terrain);
    // The owner's rule is half: the fill stops on the gauge, so a sector lands just under it
    // rather than wherever a fixed number of stones happens to fall.
    assert.ok(share <= SECTOR.openShare + 0.005, `${index}: ${(share * 100).toFixed(1)}% open — the sky was overfilled`);
    assert.ok(share >= SECTOR.openShare - 0.05, `${index}: ${(share * 100).toFixed(1)}% open — the fill stopped short`);
    // Fill means fill: a sector that used to be a hundred stones is several times that now.
    assert.ok(terrain.rocks.length >= 200, `${index}: ${terrain.rocks.length} stones is not a filled sky`);
    // And the near space still belongs to the world: no stone starts inside half the way to the sun.
    const starDistance = Math.hypot(terrain.star.x, terrain.star.y, terrain.star.z);
    const nearest = Math.min(...terrain.rocks.map((rock) => Math.hypot(rock.x, rock.y, rock.z)));
    assert.ok(nearest >= starDistance * SECTOR.beltFloorShare - 2, `a stone at ${Math.round(nearest)} u is inside the world's space`);
  }
  assert.ok(kinds.size >= 3, `the fill did not flatten the maps into one: ${[...kinds].join(', ')}`);
});

test('no asteroid outgrows the world it orbits — on any size of world', () => {
  for (const size of [1, 2, 3, 4, 5]) {
    const terrain = sectorTerrain({ id: `w${size}`, type: 'barren', size });
    const world = terrain.planet.radius;
    const radii = terrain.rocks.map((rock) => rock.r).sort((a, b) => a - b);
    assert.ok(radii.at(-1) < world, `size ${size}: a stone of ${radii.at(-1)} u against a world of ${world} u`);
    assert.ok(radii.at(-1) <= world * SECTOR.rockShare + 1, 'and the largest is drawn to the world’s own rule');
    // A field, not a rack: even on the smallest world the sizes are spread, not piled on the cap.
    assert.ok(radii.at(-1) > radii[0] * 3, `size ${size}: sizes ${radii[0]}–${radii.at(-1)} are all one stone`);
  }
});

test('a fight opens with clear glass: no bank swallows a battle line or the line between two', () => {
  const terrain = sectorTerrain({ id: 's1', name: 'Draa' });
  const battle = arena([
    { ships: [{ type: 'corvette' }, { type: 'corvette' }, { type: 'scout' }] },
  ], [
    { ships: [{ type: 'cruiser' }, { type: 'frigate' }] },
  ], 2, { 0: 'Arkad', 1: 'Vael' });
  assert.deepEqual(battle.terrain.nebulas, terrain.nebulas, 'the battle is fought in the sector it was made from');
  for (const ship of battle.ships) {
    assert.equal(insideNebula(battle.terrain, ship), false, `${ship.type} forms up inside gas`);
  }
  const lines = [0, 1].map((seat) => {
    const hulls = battle.ships.filter((ship) => ship.seat === seat);
    return hulls.reduce((sum, ship) => ({ x: sum.x + ship.x / hulls.length, y: sum.y + ship.y / hulls.length, z: sum.z + ship.z / hulls.length }), { x: 0, y: 0, z: 0 });
  });
  assert.equal(lineInNebula(battle.terrain, lines[0], lines[1]), false, 'the two lines can see each other at the open');
});

test('a gas bank is a hiding place, not a hitbox: a course through it is open and a hull inside it is blind', () => {
  const terrain = sectorTerrain({ id: 's7', name: 'Draa', type: 'terran' });
  const bank = terrain.nebulas[0];
  assert.ok(bank, 'the sector has no bank to hide in');
  // The owner's rule (2026-12-02): *"nebulas shouldnt have a hitbox it just should detect once the ship is inside it
  // since then it can not be targeted by enemies"*. So a course through a bank is a course like any other...
  const through = (offset) => [
    { x: bank.x - offset, y: bank.y, z: bank.z },
    { x: bank.x + offset, y: bank.y, z: bank.z },
  ];
  const [from, to] = through(bank.r * 2);
  assert.equal(lineInNebula(terrain, from, to), true, 'the shot itself is swallowed by the gas');
  assert.equal(courseOpen({ ...terrain, rocks: [] }, from, to), true, 'a bank closed a course, so it has a hitbox');
  // ...and only the bank's own volume matters: inside is blind, outside is not.
  assert.equal(insideNebula(terrain, { x: bank.x, y: bank.y, z: bank.z }), true);
  assert.equal(insideNebula(terrain, { x: bank.x + bank.r + 1, y: bank.y, z: bank.z }), false);
  // Stones are still walls: that is what fills the sky.
  const rock = terrain.rocks[0];
  const reach = rock.r * SECTOR.fieldReach;
  assert.equal(
    courseOpen({ ...terrain, nebulas: [], rocks: [{ ...rock, destroyed: false }] },
      { x: rock.x - reach * 2, y: rock.y, z: rock.z }, { x: rock.x + reach * 2, y: rock.y, z: rock.z }),
    false,
    'a stone field stopped closing a course',
  );
});

test('a colony’s batteries stand in orbit on the world’s face, not inside it', () => {
  const battle = arena([{ ships: [{ type: 'corvette' }] }], [], 43, { 0: 'Arkad', 1: 'Vael' });
  const battery = battle.ships.find((ship) => ship.type === 'militia');
  const planet = battle.terrain.planet;
  const gap = Math.hypot(battery.x - planet.x, battery.y - planet.y, battery.z - planet.z);
  assert.ok(gap > planet.radius + SHIP_RADIUS.militia, 'clear of the world it defends');
  assert.equal(battery.x, 0, 'on the defenders’ own bearing, not thrown out along the x axis');
  assert.ok(Math.abs(gap - (planet.radius + SHIP_RADIUS.militia + 8 * SECTOR_SCALE)) <= 1, 'set down on the face');
});

test('a course is priced by distance, and the nose has to point at the mark', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'corvette' }] }], [{ ships: [{ type: 'cruiser' }] }]));
  const ship = battle.ships.find((s) => s.seat === 0);
  // The attacker forms up with its nose on +x, so a mark ahead needs no helm and one behind does.
  const ahead = { x: ship.x + 60 * SECTOR_SCALE, y: ship.y, z: ship.z };
  const far = { x: ship.x + 900 * SECTOR_SCALE, y: ship.y, z: ship.z };
  const behind = { x: ship.x - 200 * SECTOR_SCALE, y: ship.y, z: ship.z };
  assert.equal(coursePoints(ship, ahead), 1, 'a short hop is one point');
  assert.equal(coursePoints(ship, far), 3, 'a long one is three, and no more');
  assert.equal(courseNeedsTurn(ship, ahead), false, 'dead ahead: no helm to pay for');
  assert.equal(courseNeedsTurn(ship, behind), true, 'a mark over the shoulder needs the helm');

  const planned = plan(battle, 0, [{ kind: 'move', ship: ship.id, to: ahead }]);
  const written = battlePlanOf(planned, 0).orders[0];
  assert.equal(written.kind, 'move');
  assert.equal(written.points, 1);
  assert.equal(written.turn, false, 'no helm written for a mark dead ahead');
  assert.ok(written.forward.x > 0.9, 'the forward points at the mark');
  const path = predictPath(planned, ship.id);
  const flown = play(planned, [], []).frames.at(-1).ships.find((s) => s.id === ship.id);
  assert.deepEqual([path.at(-1).x, path.at(-1).y, path.at(-1).z], [flown.x, flown.y, flown.z], 'the ghost is the flight');
  assert.ok(path.at(-1).x > ship.x, 'and it went where it was pointed');

  // A mark over the shoulder costs the helm as well, and the hull spends it turning.
  const behindPlan = plan(battle, 0, [{ kind: 'move', ship: ship.id, to: behind }]);
  const turned = battlePlanOf(behindPlan, 0).orders[0];
  assert.equal(turned.turn, true);
  assert.equal(battlePlanOf(behindPlan, 0).spent, 2, 'one point of burn and one of helm');
  const swung = play(behindPlan, [], []).ships.find((s) => s.id === ship.id);
  assert.ok(angleBetween(forwardOf(ship), forwardOf(swung)) <= turnBudgetOf(ship) + 1e-6, 'no more than a point of helm buys');
  assert.ok(forwardOf(swung).x < forwardOf(ship).x, 'but it did come about');
});

test('a course is flown as a curve: the nose leads, the drift follows, and the ghost is the flight', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'corvette' }] }], [{ ships: [{ type: 'cruiser' }] }]));
  const ship = battle.ships.find((s) => s.seat === 0);
  const start = { x: ship.x, y: ship.y, z: ship.z };
  const mark = { x: ship.x + 340 * SECTOR_SCALE, y: ship.y + 340 * SECTOR_SCALE, z: ship.z };
  const bearing = { x: mark.x - ship.x, y: mark.y - ship.y, z: mark.z - ship.z };
  const planned = plan(battle, 0, [{ kind: 'move', ship: ship.id, to: mark }]);
  const path = predictPath(planned, ship.id);
  const flown = play(planned, [], []).ships.find((s) => s.id === ship.id);
  assert.deepEqual([path.at(-1).x, path.at(-1).y, path.at(-1).z], [flown.x, flown.y, flown.z], 'the ghost is the flight');
  const bend = chordDeviation(path, start);
  assert.ok(bend > 20 * SECTOR_SCALE, `the flight bent ${bend.toFixed(1)} u off the straight chord`);
  assert.ok(angleBetween(forwardOf(ship), bearing) > 0.4, 'the mark is well off the nose');
  assert.ok(
    angleBetween(forwardOf(flown), bearing) < angleBetween(forwardOf(ship), bearing) * 0.1,
    'the nose ends on the mark',
  );
  assert.ok(
    angleBetween(forwardOf(ship), forwardOf(flown)) <= turnBudgetOf(ship) + 1e-6,
    'and it never swings past its class budget',
  );
});

test('the turn radius is the speed over the class rate: capitals arc wider than fighters', () => {
  const solo = (type) => {
    const battle = clearSpace(arena([{ ships: [{ type }] }], [{ ships: [{ type: 'cruiser' }] }]));
    const ship = battle.ships.find((s) => s.seat === 0);
    const enemy = battle.ships.find((s) => s.seat === 1);
    return {
      battle: {
        ...battle,
        ships: battle.ships.map((entry) => (entry.id === ship.id
          ? { ...entry, x: 0, y: 0, z: 0, yaw: Math.PI / 2, pitch: 0, velocity: { x: 0, y: 0, z: 0 } }
          : { ...entry, x: 0, y: 0, z: 2000 })),
      },
      ship,
      enemy,
    };
  };
  const swingOf = (type) => {
    const { battle, ship } = solo(type);
    const planned = plan(battle, 0, [{ kind: 'turn', ship: ship.id, toward: { x: -400, y: 0, z: 0 } }]);
    const after = play(planned, [], []).ships.find((s) => s.id === ship.id);
    return angleBetween({ x: 1, y: 0, z: 0 }, forwardOf(after));
  };
  const corvette = solo('corvette').ship;
  const dread = solo('dreadnought').ship;
  assert.ok(turnRadiusOf(corvette, 100) < turnRadiusOf(dread, 100), 'a fighter turns inside a capital');
  assert.ok(Math.abs(turnRadiusOf(corvette, 100) / turnRadiusOf(corvette, 50) - 2) < 1e-9, 'twice the speed is twice the radius');
  assert.ok(Math.abs(swingOf('corvette') - turnBudgetOf(corvette)) < 1e-3, 'a corvette spends its whole 90° budget');
  assert.ok(Math.abs(swingOf('dreadnought') - turnBudgetOf(dread)) < 1e-3, 'a dreadnought spends its 36° one');
  assert.ok(turnBudgetOf(dread) < turnBudgetOf(corvette), 'and the capital swings less in a round');
});

test('thrust is spent over the round: the burn carries the hull its reach, and no farther', () => {
  // The hull is put at the origin and flown down its own nose, so the distance measures the
  // drive and nothing else. The carry is the round's own arithmetic — a point of thrust is
  // spread over the ticks, so the last tick moves the hull and the first barely does.
  const carry = (points) => (BATTLE.thrustPerPoint * points * (BATTLE.ticksPerRound + 1)) / 2;
  const solo = () => {
    const battle = clearSpace(arena([{ ships: [{ type: 'corvette' }] }], [{ ships: [{ type: 'cruiser' }] }]));
    const ship = battle.ships.find((s) => s.seat === 0);
    return {
      battle: {
        ...battle,
        ships: battle.ships.map((entry) => (entry.id === ship.id
          ? { ...entry, x: 0, y: 0, z: 0, yaw: Math.PI / 2, pitch: 0, velocity: { x: 0, y: 0, z: 0 } }
          : { ...entry, x: 0, y: 0, z: 2000 * SECTOR_SCALE })),
      },
      shipId: ship.id,
    };
  };
  const run = (gap) => {
    const { battle, shipId } = solo();
    const mark = { x: gap, y: 0, z: 0 };
    const planned = plan(battle, 0, [{ kind: 'move', ship: shipId, to: mark }]);
    const path = predictPath(planned, shipId);
    const at = (point) => Math.hypot(point.x, point.y, point.z);
    return { path, distance: at(path.at(-1)), first: at(path[0]), last: at(path.at(-1)) - at(path.at(-2)) };
  };
  const near = run(250 * SECTOR_SCALE);
  const far = run(2000 * SECTOR_SCALE);
  assert.equal(coursePoints(solo().battle.ships.find((s) => s.seat === 0), { x: 250 * SECTOR_SCALE, y: 0, z: 0 }), 1, 'a short hop is one point');
  assert.ok(near.distance <= carry(1) + 2, `one point carried ${near.distance.toFixed(1)} u, reach ${carry(1)}`);
  assert.ok(far.distance <= carry(3) + 2, `three points carried ${far.distance.toFixed(1)} u, reach ${carry(3)}`);
  assert.ok(far.distance > near.distance * 1.5, 'three points go farther than one');
  assert.ok(far.last > far.first * 2, `the drive is spread: first tick ${far.first.toFixed(1)} u, last ${far.last.toFixed(1)} u`);
});

test('the drag preview is the course that is written, tick for tick', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'corvette' }] }], [{ ships: [{ type: 'cruiser' }] }]));
  const ship = battle.ships.find((s) => s.seat === 0);
  const mark = { x: ship.x + 300 * SECTOR_SCALE, y: ship.y + 400 * SECTOR_SCALE, z: ship.z + 100 * SECTOR_SCALE };
  const preview = predictCourse(battle, ship.id, mark);
  assert.ok(preview.length > 0, 'the preview draws a path');
  const planned = plan(battle, 0, [{ kind: 'move', ship: ship.id, to: mark }]);
  const ghost = predictPath(planned, ship.id);
  assert.deepEqual(preview, ghost, 'the hover promise and the written ghost are the same path');
  const flown = play(planned, [], []).frames.at(-1).ships.find((s) => s.id === ship.id);
  assert.deepEqual([preview.at(-1).x, preview.at(-1).y, preview.at(-1).z], [flown.x, flown.y, flown.z]);
});

test('a hull that flies into a rock pays for it, and the rock breaks on the second hit', () => {
  const battle = arena([{ ships: [{ type: 'corvette' }] }], [{ ships: [{ type: 'cruiser' }] }]);
  const ship = battle.ships.find((s) => s.seat === 0);
  const rock = { id: 'rock-0', x: 0, y: 0, z: 0, r: 40 * SECTOR_SCALE };
  const terrain = { planet: { type: 'barren', radius: 8, x: 9000, y: 0, z: 9000 }, rocks: [rock], nebulas: [] };
  const placed = {
    ...withTerrain(battle, terrain),
    ships: battle.ships.map((s) => (s.id === ship.id ? { ...s, x: 0, y: 0, z: 70 * SECTOR_SCALE, velocity: { x: 0, y: 0, z: -30 * SECTOR_SCALE } } : s)),
  };
  const first = play(placed, [], []);
  const hurt = first.ships.find((s) => s.id === ship.id);
  assert.ok(hullOf(hurt) < 24, 'the hull wore the impact, and the shields did not stop it');
  assert.equal(first.terrain.rocks[0].hits, 1, 'one hit on the rock');
  assert.ok(!first.terrain.rocks[0].destroyed);
  assert.ok(first.frames.some((frame) => (frame.events ?? []).some((event) => event.kind === 'crash')), 'the replay has the crash');

  const second = play({ ...first, ships: first.ships.map((s) => (s.id === ship.id ? { ...s, z: 70 * SECTOR_SCALE, velocity: { x: 0, y: 0, z: -30 * SECTOR_SCALE } } : s)) }, [], []);
  assert.equal(second.terrain.rocks[0].destroyed, true, 'the second impact shatters it');
});

test('a world costs more than a rock at the same speed, and is never broken', () => {
  const battle = arena([{ ships: [{ type: 'corvette' }] }], [{ ships: [{ type: 'cruiser' }] }]);
  const ship = battle.ships.find((s) => s.seat === 0);
  // Full tilt: the scales are the arena's own, so a nudge at a fifth of top speed is a nudge.
  const flying = (terrain) => play({
    ...withTerrain(battle, terrain),
    ships: battle.ships.map((s) => (s.id === ship.id
      ? { ...s, x: 0, y: 0, z: 70 * SECTOR_SCALE, velocity: { x: 0, y: 0, z: -BATTLE.maxSpeed } }
      : s)),
  }, [], []).ships.find((s) => s.id === ship.id);
  const rock = flying({ planet: { type: 'barren', radius: 8, x: 9000, y: 0, z: 9000 }, rocks: [{ id: 'rock-0', x: 0, y: 0, z: 0, r: 40 * SECTOR_SCALE }], nebulas: [] });
  const world = flying({ planet: { type: 'terran', radius: 40 * SECTOR_SCALE, x: 0, y: 0, z: 0 }, rocks: [], nebulas: [] });
  assert.ok(24 - hullOf(world) > 24 - hullOf(rock), 'a world is harder than a boulder');
  assert.ok(24 - hullOf(world) >= 4, 'and the bill is a real one');
});

test('the tick is swept, not sampled: a body between the ends is still a body', () => {
  const terrain = {
    planet: { type: 'barren', radius: 100, x: 90000, y: 0, z: 90000 },
    rocks: [
      { id: 'rock-far', x: 3000, y: 0, z: 0, r: 100 },
      { id: 'rock-near', x: 0, y: 0, z: 0, r: 100 },
    ],
    nebulas: [],
  };
  const from = { x: -5000, y: 0, z: 0 };
  const to = { x: 5000, y: 0, z: 0 };
  const hit = sweptBodyHit(terrain, from, to, 50);
  assert.ok(hit, 'the segment meets the first rock');
  assert.equal(hit.name, 'an asteroid');
  assert.equal(hit.body.id, 'rock-near', 'and the nearest one wins');
  assert.ok(hit.t > 0 && hit.t < 1, 'the contact lies inside the tick');
  assert.ok(Math.abs(Math.hypot(hit.point.x, hit.point.y, hit.point.z) - 150) < 1e-6, 'on the hull’s own face');
  // On the face and flying away is the bounce leaving, not a second hit.
  assert.equal(sweptBodyHit(terrain, hit.point, { x: -4000, y: 0, z: 0 }, 50), null);
  // A world is a body too, and it wears its own name.
  const world = sweptBodyHit(terrain, { x: 86000, y: 0, z: 90000 }, { x: 94000, y: 0, z: 90000 }, 10);
  assert.equal(world.name, 'the planet');
  assert.equal(world.world, true);
});

test('two hulls that cross inside one tick still collide: the sweep catches what the ends miss', () => {
  const battle = arena([{ ships: [{ type: 'scout' }] }], [{ ships: [{ type: 'scout' }] }]);
  const one = battle.ships.find((s) => s.seat === 0);
  const two = battle.ships.find((s) => s.seat === 1);
  // Start just outside each other's reach and fly straight through: after the tick they are far
  // apart, so only the swept segment knows they touched.
  // Sized by the hulls themselves: close enough that the pair is inside reach as it crosses,
  // so the sweep — not the ends — is what has to catch them.
  const span = (shipRadiusOf(one) + shipRadiusOf(two)) * 0.55;
  const placed = {
    ...clearSpace(battle),
    ships: battle.ships.map((s) => (s.id === one.id
      ? { ...s, x: -span, y: 0, z: 0, velocity: { x: BATTLE.maxSpeed, y: 0, z: 0 } }
      : s.id === two.id ? { ...s, x: span, y: 0, z: 0, velocity: { x: -BATTLE.maxSpeed, y: 0, z: 0 } } : s)),
  };
  const contact = sweptShipHit(
    { ...one, x: -span + BATTLE.maxSpeed },
    { ...two, x: span - BATTLE.maxSpeed },
    { x: -span, y: 0, z: 0 },
    { x: span, y: 0, z: 0 },
  );
  assert.ok(contact, 'the straight-line crossings touch');
  assert.ok(contact.t > 0 && contact.t < 1);
  assert.ok(Math.abs(contact.reach - (shipRadiusOf(one) + shipRadiusOf(two))) < 1e-9);

  const played = play(placed, [], []);
  const after = played.ships.filter((s) => s.id === one.id || s.id === two.id);
  for (const hull of after) assert.ok(hullOf(hull) < 12, `${hull.label} wore the collision`);
  assert.ok(played.frames.some((frame) => (frame.events ?? []).some((event) => event.kind === 'bump')), 'the frame reports it');
  for (const id of [one.id, two.id]) {
    const hull = played.ships.find((s) => s.id === id);
    assert.ok(Number.isFinite(hull.x) && Number.isFinite(hull.y) && Number.isFinite(hull.z), 'and the contact is a real place');
  }
});

test('a gas bank is a blackout: no shooting out of it, into it, or through it', () => {
  const battle = arena([{ ships: [{ type: 'cruiser' }] }], [{ ships: [{ type: 'cruiser' }] }]);
  const mine = battle.ships.find((s) => s.seat === 0);
  const theirs = battle.ships.find((s) => s.seat === 1);
  const bank = { id: 'nebula-0', x: 0, y: 0, z: 0, r: 110 * SECTOR_SCALE };
  const placed = {
    ...withTerrain(battle, { planet: { type: 'barren', radius: 8, x: 9000, y: 0, z: 9000 }, rocks: [], nebulas: [bank] }),
    ships: battle.ships.map((s) => (s.id === mine.id
      ? { ...s, x: -160 * SECTOR_SCALE, y: 0, z: 0 }
      : s.id === theirs.id ? { ...s, x: 160 * SECTOR_SCALE, y: 0, z: 0 } : s)),
  };
  const across = queueBattleOrder(placed, 0, { kind: 'fire', ship: mine.id, weapon: 'ion-burst', target: theirs.id });
  assert.equal(across.ok, false);
  assert.match(across.why, /gas bank/i, 'the bank on the line eats the shot');

  const inside = { ...placed, ships: placed.ships.map((s) => (s.id === mine.id ? { ...s, x: -60 * SECTOR_SCALE, y: 0, z: 0 } : s)) };
  const blind = queueBattleOrder(inside, 0, { kind: 'fire', ship: mine.id, weapon: 'ion-burst', target: theirs.id });
  assert.equal(blind.ok, false);
  assert.match(blind.why, /gas bank/i);

  const hidden = { ...placed, ships: placed.ships.map((s) => (s.id === theirs.id ? { ...s, x: 60 * SECTOR_SCALE, y: 0, z: 0 } : s)) };
  const nothing = queueBattleOrder(hidden, 0, { kind: 'fire', ship: mine.id, weapon: 'ion-burst', target: theirs.id });
  assert.equal(nothing.ok, false);
  assert.match(nothing.why, /gas bank/i);

  const clear = { ...placed, terrain: { ...placed.terrain, nebulas: [{ ...bank, y: 4000 * SECTOR_SCALE }] } };
  assert.equal(queueBattleOrder(clear, 0, { kind: 'fire', ship: mine.id, weapon: 'ion-burst', target: theirs.id }).ok, true, 'no bank, no blackout');
});

test('the engagement zone is a sphere: a climb is held by the ceiling, not the rim', () => {
  const battle = arena([{ ships: [{ type: 'corvette' }] }], [{ ships: [{ type: 'cruiser' }] }]);
  const ship = battle.ships.find((s) => s.seat === 0);
  const high = {
    ...withTerrain(battle, { planet: { type: 'barren', radius: 8, x: 9000, y: 0, z: 9000 }, rocks: [], nebulas: [] }),
    ships: battle.ships.map((s) => (s.id === ship.id ? { ...s, x: 0, y: BATTLE.arenaRadius - 10 * SECTOR_SCALE, z: 0, velocity: { x: 0, y: 30 * SECTOR_SCALE, z: 0 } } : s)),
  };
  const played = play(high, [], []);
  const held = played.ships.find((s) => s.id === ship.id);
  assert.ok(Math.hypot(held.x, held.y, held.z) <= BATTLE.arenaRadius + 1, 'held inside the sphere');
  assert.equal(held.velocity.y, 0, 'and the climb is stopped');
  assert.ok(held.y > 500 * SECTOR_SCALE, 'still up there, not dragged back to a flat floor');
});

test('a gun fires only along its mount: turrets answer any bearing, a broadside needs a flank, a fore gun needs the nose', () => {
  const battle = clearSpace(arena([{ ships: [{ type: 'cruiser', hp: 60 }] }], [{ ships: [{ type: 'cruiser', hp: 60 }] }]));
  const ship = battle.ships.find((s) => s.seat === 0);
  const enemy = battle.ships.find((s) => s.seat === 1);
  // Put the pair at the middle with the shooter's nose down +z, so the arcs are unambiguous.
  const place = (state, x, z) => ({
    ...state,
    ships: state.ships.map((s) => {
      if (s.id === ship.id) return { ...s, x: 0, y: 0, z: 0, yaw: 0, pitch: 0 };
      if (s.id === enemy.id) return { ...s, x, y: 0, z, yaw: Math.PI, pitch: 0 };
      return s;
    }),
  });
  // Nose at +z (yaw 0): a target on the nose is in the fore arc, not on a flank.
  const ahead = place(battle, 0, 400 * SECTOR_SCALE);
  assert.equal(queueBattleOrder(ahead, 0, { kind: 'fire', ship: ship.id, weapon: 'photon-torpedo', target: enemy.id }).ok, true, 'the fore gun bears on the nose');
  const downTheNose = queueBattleOrder(ahead, 0, { kind: 'fire', ship: ship.id, weapon: 'plasma-barrage', target: enemy.id });
  assert.equal(downTheNose.ok, false, 'a broadside does not fire down its own nose');
  assert.match(downTheNose.why, /broadside/i);
  // Abreast: the flank battery bears and the fore gun does not.
  const abreast = place(battle, 400 * SECTOR_SCALE, 0);
  assert.equal(queueBattleOrder(abreast, 0, { kind: 'fire', ship: ship.id, weapon: 'plasma-barrage', target: enemy.id }).ok, true, 'the broadside bears on a flank');
  const offTheNose = queueBattleOrder(abreast, 0, { kind: 'fire', ship: ship.id, weapon: 'photon-torpedo', target: enemy.id });
  assert.equal(offTheNose.ok, false, 'and the fore gun does not');
  assert.match(offTheNose.why, /fore arc/i);
  // A turret answers both bearings.
  for (const state of [ahead, abreast]) {
    assert.equal(queueBattleOrder(state, 0, { kind: 'fire', ship: ship.id, weapon: 'ion-burst', target: enemy.id }).ok, true, 'a turret answers any bearing');
  }
});