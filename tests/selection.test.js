import test from 'node:test';
import assert from 'node:assert/strict';

import { boxOf, hullsInBox, swarmMarks } from '../public/selection.js';
import { BATTLE, battlePlanOf, coursePoints, createBattle, queueBattleOrder } from '../public/tactical-rules.js';

/**
 * Marking hulls with the mouse, and what a swarm does with one order. The owner asked for it in
 * one sentence: *"marking a couple resources by dragging the mouse and once marked they are in
 * swarm mode flying exactly alike unless given separate orders"*.
 */

test('a rubber band is the box between its corners, whichever way it was dragged', () => {
  const down = { x: 300, y: 120 };
  const up = { x: 90, y: 400 };
  assert.deepEqual(boxOf(down, up), { left: 90, top: 120, right: 300, bottom: 400 });
  assert.deepEqual(boxOf(up, down), boxOf(down, up), 'dragging back is the same box');
});

test('only the hulls whose centre the band covers are marked', () => {
  const points = [
    { id: 'a', x: 150, y: 200 },
    { id: 'b', x: 100, y: 300 },
    { id: 'c', x: 400, y: 200 },
    { id: 'd', x: 150, y: 500 },
  ];
  const box = boxOf({ x: 80, y: 100 }, { x: 320, y: 450 });
  assert.deepEqual(hullsInBox(points, box), ['a', 'b'], 'inside the band, left to right');
  assert.deepEqual(hullsInBox(points, null), [], 'no band, no marks');
  assert.deepEqual(hullsInBox([], box), [], 'no hulls, no marks');
  assert.deepEqual(hullsInBox(points, boxOf({ x: 0, y: 0 }, { x: 10, y: 10 })), [], 'an empty band marks nothing');
});

test('a swarm flies the lead hull\'s own displacement, so the formation keeps its shape', () => {
  const marked = [
    { id: 'a', x: 0, y: 0, z: 0 },
    { id: 'b', x: 100, y: 0, z: 0 },
    { id: 'c', x: 0, y: 0, z: 100 },
  ];
  const marks = swarmMarks(marked, { x: 0, y: 300, z: 0 });
  assert.equal(marks.length, 3, 'every marked hull gets a mark');
  assert.deepEqual(marks[0].to, { x: 0, y: 300, z: 0 }, 'the lead flies to the point that was clicked');
  assert.deepEqual(marks[1].to, { x: 100, y: 300, z: 0 }, 'and the others fly the same way, not to the same place');
  assert.deepEqual(marks[2].to, { x: 0, y: 300, z: 100 });
  // The displacement is identical for all three, which is what "exactly alike" means.
  const moves = marks.map((entry, index) => ({
    dx: entry.to.x - marked[index].x, dy: entry.to.y - marked[index].y, dz: entry.to.z - marked[index].z,
  }));
  for (const move of moves) assert.deepEqual(move, moves[0]);
});

test('a mark that would leave the engagement sphere is brought back to it, not refused', () => {
  const marked = [{ id: 'a', x: 100, y: 0, z: 0 }];
  const [mark] = swarmMarks(marked, { x: 5000, y: 0, z: 0 }, 1000);
  assert.equal(Math.round(Math.hypot(mark.to.x, mark.to.y, mark.to.z)), 1000, 'on the shell, inside it');
  const [free] = swarmMarks(marked, { x: 500, y: 0, z: 0 }, 1000);
  assert.deepEqual(free.to, { x: 500, y: 0, z: 0 }, 'a mark inside the sphere is taken as given');
  assert.deepEqual(swarmMarks([], { x: 1, y: 0, z: 0 }), [], 'nothing marked, nothing ordered');
  assert.deepEqual(swarmMarks(marked, null), [], 'no mark, no order');
});

test('a swarm writes one plan: every marked hull takes its own order in the same round', () => {
  const battle = createBattle({
    id: 'swarm', system: { id: 's9', name: 'Vesh' }, attackerSeat: 0, defenderSeat: 1,
    attackers: [{ ships: [{ type: 'corvette' }, { type: 'cruiser' }, { type: 'corvette' }] }],
    defenders: [{ ships: [{ type: 'cruiser' }] }], militia: 0, names: {}, rng: () => 0.5,
  });
  const mine = battle.ships.filter((ship) => ship.seat === 0);
  assert.equal(mine.length, 3, 'three hulls marked');
  // A swarm shares one 6-point pool, so a swarm order is a short one: a mark 200 units ahead of
  // the lead costs each hull a single point and six hulls can fly on one round's pool.
  const lead = mine[0];
  const mark = { x: lead.x + 200, y: lead.y, z: lead.z };
  const marks = swarmMarks(mine, mark, BATTLE.arenaRadius);
  assert.equal(marks.length, 3);

  let planned = battle;
  for (const entry of marks) {
    const result = queueBattleOrder(planned, 0, { kind: 'move', ship: entry.id, to: entry.to });
    assert.equal(result.ok, true, `${entry.id}: ${result.why}`);
    planned = result.battle;
  }
  const plan = battlePlanOf(planned, 0);
  assert.equal(plan.orders.length, 3, 'three orders in one round');
  assert.equal(new Set(plan.orders.map((order) => order.ship)).size, 3, 'one per hull, none twice');
  // All three fly the same manoeuvre, so they all pay the same price — the pool is what limits a
  // swarm, which is the only thing that should.
  const costs = mine.map((ship) => coursePoints(ship, marks.find((entry) => entry.id === ship.id).to));
  assert.equal(new Set(costs).size, 1, `a swarm pays alike (${costs.join(', ')})`);
  assert.ok(plan.spent <= BATTLE.apPerRound, 'and the round is still a round');
});
