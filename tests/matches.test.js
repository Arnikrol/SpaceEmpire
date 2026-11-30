import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoplayBattle, battleOutcome, createBattle, hullOf, BATTLE,
} from '../public/tactical-rules.js';

/**
 * Twenty whole fights, not unit cases: the engine plays itself — helm, throttle, guns, verbs,
 * terrain, collisions — and every match has to come to a decision with the numbers intact.
 *
 * The owner asked for real matches rather than assertions about one function, so this test
 * keeps the scoreboard and fails if a match stalls, blows up or leaves a NaN on the board.
 */

const LINEUPS = [
  ['corvette', 'cruiser', 'dreadnought'],
  ['scout', 'colony', 'cruiser'],
  ['corvette', 'corvette', 'dreadnought'],
  ['scout', 'cruiser', 'cruiser'],
  ['corvette', 'colony', 'dreadnought'],
];

const SYSTEMS = [
  { id: 's0', name: 'Aura', type: 'terran', size: 1 },
  { id: 's1', name: 'Cyga', type: 'ice', size: 2 },
  { id: 's2', name: 'Draa', type: 'ocean', size: 3 },
  { id: 's3', name: 'Eria', type: 'volcanic', size: 4 },
  { id: 's4', name: 'Hela', type: 'gas', size: 5 },
  { id: 's5', name: 'Ixa', type: 'barren', size: 1 },
  { id: 's6', name: 'Kepa', type: 'terran', size: 2 },
  { id: 's7', name: 'Lyra', type: 'ice', size: 3 },
  { id: 's8', name: 'Miraa', type: 'ocean', size: 4 },
  { id: 's9', name: 'Nyxa', type: 'volcanic', size: 5 },
  { id: 's10', name: 'Oria', type: 'gas', size: 1 },
  { id: 's11', name: 'Pava', type: 'terran', size: 5 },
  { id: 's12', name: 'Riga', type: 'barren', size: 2 },
  { id: 's13', name: 'Sola', type: 'ice', size: 3 },
  { id: 's14', name: 'Taua', type: 'ocean', size: 4 },
  { id: 's15', name: 'Velaa', type: 'volcanic', size: 1 },
  { id: 's16', name: 'Weza', type: 'gas', size: 2 },
  { id: 's17', name: 'Xana', type: 'terran', size: 3 },
  { id: 's18', name: 'Yila', type: 'ice', size: 4 },
  { id: 's19', name: 'Zuba', type: 'ocean', size: 5 },
];

/** A seeded stream, so a failure can be replayed exactly. */
const stream = (seed) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

test('twenty whole matches play themselves to a decision', () => {
  const scoreboard = [];
  let crashes = 0;
  let shots = 0;
  for (let index = 0; index < 20; index += 1) {
    const system = SYSTEMS[index];
    const mine = LINEUPS[index % LINEUPS.length];
    const theirs = LINEUPS[(index + 2) % LINEUPS.length];
    const battle = createBattle({
      id: `m${index}`,
      system,
      attackerSeat: 0,
      defenderSeat: 1,
      attackers: [{ ships: mine.map((type) => ({ type })) }],
      defenders: [{ ships: theirs.map((type) => ({ type })) }],
      militia: index % 3 === 0 ? 20 + index : 0,
      names: { 0: 'Arkad', 1: 'Vael' },
      rng: stream(1000 + index * 37),
    });
    const played = autoplayBattle(battle, stream(2000 + index * 53));

    assert.equal(played.done, true, `match ${index + 1} at ${system.name} never decided`);
    assert.ok(played.winner === 0 || played.winner === 1, `match ${index + 1} has no winner`);
    assert.ok(played.round <= 81, `match ${index + 1} ran ${played.round} rounds`);
    assert.ok(played.frames.length > 0, `match ${index + 1} left nothing to replay`);
    const winnersLeft = played.ships.filter((ship) => ship.seat === played.winner && hullOf(ship) > 0);
    assert.ok(winnersLeft.length >= 1, `match ${index + 1}: the winner has no hull left`);

    for (const ship of played.ships) {
      for (const key of ['x', 'y', 'z']) {
        assert.ok(Number.isFinite(ship[key]), `match ${index + 1}: ${ship.label} has a ${key} of ${ship[key]}`);
      }
      assert.ok(hullOf(ship) >= 0, `match ${index + 1}: ${ship.label} has negative hull`);
    }
    const events = (played.frames ?? []).flatMap((frame) => frame.events ?? []);
    crashes += events.filter((event) => event.kind === 'crash' || event.kind === 'bump').length;
    // The frames hold only the last round, so the hits are counted where every round is kept: the log.
    shots += (played.log ?? []).filter((line) => /\bfires\b.*\bon\b/.test(line.text)).length;
    const outcome = battleOutcome(played);
    scoreboard.push({
      match: index + 1,
      world: system.name,
      rounds: played.round - 1,
      winner: played.names?.[played.winner] ?? played.winner,
      left: `${outcome[played.winner]?.length ?? 0} hull(s)`,
    });
  }
  // The board the owner can read: twenty matches, not one assertion.
  const rounds = scoreboard.map((row) => row.rounds);
  const average = (rounds.reduce((sum, value) => sum + value, 0) / rounds.length).toFixed(1);
  console.log('\n  match  world      rounds  winner   left');
  for (const row of scoreboard) {
    console.log(`  ${String(row.match).padStart(5)}  ${row.world.padEnd(9)}  ${String(row.rounds).padStart(6)}  ${String(row.winner).padEnd(7)}  ${row.left}`);
  }
  console.log(`\n  20 matches · average ${average} rounds · ${shots} hits · ${crashes} collisions\n`);

  assert.ok(average < 40, `matches average ${average} rounds — the guns are not landing`);
  assert.ok(shots > 40, `only ${shots} hits across twenty matches — the guns never bite`);
});

