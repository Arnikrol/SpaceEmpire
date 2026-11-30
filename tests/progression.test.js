import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TIER, PATHS, hullTechOf, nextRefit, tierFor } from '../public/progression.js';
import { newGame, queueOrders, resolveTurn, SHIPS } from '../public/empire-rules.js';
import { createBattle } from '../public/tactical-rules.js';

test('every warship class has a signature skill and a three-step path', () => {
  const warships = Object.keys(SHIPS).filter((type) => !['colony', 'miner', 'transport', 'research'].includes(type));
  for (const type of warships) {
    const path = PATHS[type];
    assert.ok(path, `${type} has a path`);
    assert.ok(path.skill.label && path.skill.desc, `${type} names its skill`);
    assert.equal(path.refits.length, MAX_TIER, `${type} has ${MAX_TIER} refits`);
    let cost = 0;
    for (const step of path.refits) {
      assert.ok(step.cost > cost, `${type}: each refit costs more than the last`);
      cost = step.cost;
    }
  }
});

test('a refit is bought with science and turns into numbers in the fight', () => {
  const game = newGame({ seed: 7, seats: ['A', 'B'], human: [true] });
  const seat = 0;
  game.seats[seat].stock.science = 500;
  const before = hullTechOf('corvette', tierFor(game, seat, 'corvette'));
  const queued = queueOrders(game, seat, { refit: [{ type: 'corvette' }] });
  assert.equal(queued.pending.refit.length, 1, 'the refit is queued');
  assert.equal(game.seats[seat].stock.science, 500, 'and nothing is spent until the turn ends');
  const next = resolveTurn(game);
  assert.equal(tierFor(next, seat, 'corvette'), 1, 'the turn fitted it');
  assert.ok(next.seats[seat].stock.science < 500, 'and paid for it');
  const after = hullTechOf('corvette', tierFor(next, seat, 'corvette'));
  assert.ok(after.armor > before.armor, 'the refit is worth armour in the fight');

  // A hull built with that tier carries the refit's numbers into battle.
  const system = next.systems.find((entry) => entry.owner === seat) ?? next.systems[0];
  const plain = createBattle({
    id: 'b1', system, attackerSeat: 0, defenderSeat: 1,
    attackers: [{ id: 'f1', seat: 0, system: system.id, ships: [{ type: 'corvette', hp: 24 }] }],
    defenders: [], rng: () => 0.5,
  });
  const fitted = createBattle({
    id: 'b2', system, attackerSeat: 0, defenderSeat: 1,
    attackers: [{ id: 'f1', seat: 0, system: system.id, ships: [{ type: 'corvette', hp: 24 }] }],
    defenders: [], rng: () => 0.5, tech: { 0: { corvette: 1 } },
  });
  const bare = plain.ships.find((ship) => ship.seat === 0);
  const refitted = fitted.ships.find((ship) => ship.seat === 0);
  assert.equal(refitted.armor, bare.armor + (PATHS.corvette.refits[0].effect.armor ?? 0), 'armour comes from the path');
  assert.ok(refitted.faces.fore.bank >= bare.faces.fore.bank, 'and the shields never shrink');
});

test('a path stops at its last step', () => {
  assert.equal(nextRefit('cruiser', MAX_TIER), null);
  assert.equal(PATHS.titan.refits.length, MAX_TIER);
});
