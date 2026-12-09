#!/usr/bin/env node
/**
 * The balance harness: plays whole AI-vs-AI matches headless and reports what happened.
 *
 *   node tools/balance.mjs              100 matches, the default spread
 *   node tools/balance.mjs --n=20        a quick look
 *   node tools/balance.mjs --cap=200     let a slow match run longer
 *   node tools/balance.mjs --verbose     one line per match
 *
 * Each match deals a **different habit** to each seat (`AI_STYLES`), so the run is not one strategy
 * against itself a hundred times. It reports, per style: wins, median turns, and the income and
 * station numbers at turns 5/20/40, plus every anomaly the rules allowed — a negative bank, an empty
 * fleet, a seat alive with nothing, a match that never ended, a crew that starved.
 *
 * It is a *measurement*, not a test: it prints, and exits 0 unless a match throws.
 */

import {
  AI_STYLES, incomeOf, newGame, resolveTurn, seatOf, seatStrength,
} from '../public/empire-rules.js';
import { ensureFields } from '../public/fields-rules.js';

const arg = (name, fallback) => {
  const hit = process.argv.find((entry) => entry.startsWith(`--${name}=`));
  return hit ? hit.split('=').slice(1).join('=') : fallback;
};
const N = Math.max(1, Number(arg('n', 100)));
const CAP = Math.max(20, Number(arg('cap', 160)));
const VERBOSE = process.argv.includes('--verbose');
const STYLES = Object.keys(AI_STYLES);
const SAMPLE_TURNS = new Set([5, 20, 40, 60]);
const median = (list) => {
  if (!list.length) return 0;
  const sorted = [...list].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

const matches = [];
const anomalies = [];

for (let index = 0; index < N; index += 1) {
  const seed = 1000 + index * 7;
  const players = 2 + (index % 3); // two, three, four captains, round and round
  // Habits rotate with the match so every style meets every other style across the run.
  const styles = Array.from({ length: players }, (_, seat) => STYLES[(index + seat) % STYLES.length]);
  const names = styles.map((style, seat) => `${style[0].toUpperCase()}${style.slice(1)}${seat}`);
  let game = newGame({ seed, seats: names, human: names.map(() => false) });
  for (const seat of game.seats) seat.style = styles[seat.id];

  const samples = [];
  const before = { starving: 0 };
  let turns = 0;
  try {
    while (game.winner === null && turns < CAP) {
      // The server hydrates an owned system's fields before resolving; the harness must too.
      for (const system of game.systems) if (system.owner !== null) ensureFields(game, system);
      game = resolveTurn(game);
      turns += 1;
      for (const seat of game.seats) {
        for (const resource of ['energy', 'alloys', 'science', 'metals', 'volatiles', 'polymers', 'food']) {
          if (!Number.isFinite(seat.stock?.[resource] ?? 0)) anomalies.push(`${seed}: ${seat.name} has a non-numeric ${resource}`);
          if ((seat.stock?.[resource] ?? 0) < 0) anomalies.push(`${seed}: ${seat.name} ${resource} went negative (${seat.stock[resource]})`);
        }
        if (turns >= 4 && seat.alive && !game.systems.some((system) => system.owner === seat.id)) anomalies.push(`${seed}: ${seat.name} is alive with no world on turn ${game.turn}`);
      }
      for (const fleet of game.fleets) if (!fleet.ships.length) anomalies.push(`${seed}: empty fleet ${fleet.id} lingers on turn ${game.turn}`);
      if (SAMPLE_TURNS.has(turns)) {
        samples.push({
          turn: turns,
          income: game.seats.map((seat) => {
            const report = incomeOf(game, seat.id);
            return {
              seat: seat.id,
              alloys: report.totals.alloys,
              metals: report.totals.metals,
              bankMetals: Math.round(seat.stock?.metals ?? 0),
              bankAlloys: Math.round(seat.stock?.alloys ?? 0),
              food: report.totals.food,
              crew: report.crew,
              modules: game.systems.reduce((sum, system) => sum + (system.station?.modules ?? []).length, 0),
              platforms: game.systems.reduce((sum, system) => sum + (system.fieldOps ?? []).length, 0),
              hulls: seatStrength(game, seat.id).hulls,
              worlds: game.systems.filter((system) => system.owner === seat.id).length,
            };
          }),
        });
      }
    }
    const starving = game.log.filter((entry) => String(entry.text).includes('a crew member leaves')).length;
    const winners = game.winner === null ? [] : [game.winner];
    matches.push({
      seed,
      players,
      styles,
      turns,
      winner: game.winner,
      winnerStyle: game.winner === null ? null : styles[game.winner],
      systems: game.systems.filter((system) => system.owner !== null).length,
      eliminated: game.seats.filter((seat) => !seat.alive).length,
      leader: Math.max(...game.seats.map((seat) => game.systems.filter((system) => system.owner === seat.id).length)),
      strength: game.seats.map((seat) => seatStrength(game, seat.id)),
      starving: starving - before.starving,
      samples,
      unfinished: game.winner === null,
    });
    if (VERBOSE) {
      console.log(`${String(index + 1).padStart(3)}/${N} seed ${seed} · ${players}p · ${styles.join(' vs ')} · ${game.winner === null ? 'NO WINNER' : `${game.seats[game.winner].name} (${matches.at(-1).winnerStyle})`} on turn ${game.turn} · ${matches.at(-1).systems} worlds · ${starving} left the station`);
    }
  } catch (error) {
    anomalies.push(`${seed}: THREW ${error.message}`);
    console.error(`${seed}: ${error.stack?.split('\n').slice(0, 4).join('\n')}`);
  }
}

const done = matches.filter((match) => !match.unfinished);
console.log(`\n${matches.length} matches · ${done.length} decided · ${matches.length - done.length} hit the ${CAP}-turn cap`);
console.log(`median length ${median(matches.map((match) => match.turns))} turns (all matches) · median worlds ${median(matches.map((match) => match.systems))}`);
console.log(`seats eliminated in ${matches.filter((match) => match.eliminated > 0).length} of ${matches.length} matches · the leader holds ${median(matches.map((match) => match.leader))} worlds at the end`);

console.log('\nby habit');
for (const style of STYLES) {
  const played = matches.filter((match) => match.styles.includes(style));
  const won = matches.filter((match) => match.winnerStyle === style);
  const lengths = done.map((match) => match.turns);
  console.log(`  ${style.padEnd(9)} played ${String(played.length).padStart(3)} · won ${String(won.length).padStart(3)} (${played.length ? Math.round((won.length / played.length) * 100) : 0} %) · starved ${played.reduce((sum, match) => sum + (match.starving ?? 0), 0)}`);
}

console.log('\nincome by turn (medians across every seat)');
for (const turn of [...SAMPLE_TURNS]) {
  const seats = matches.flatMap((match) => (match.samples.find((sample) => sample.turn === turn)?.income ?? []));
  if (!seats.length) continue;
  console.log(`  turn ${String(turn).padStart(2)} · alloys ${String(median(seats.map((s) => s.alloys))).padStart(3)} · ore ${String(median(seats.map((s) => s.metals))).padStart(3)} · bank ore ${String(median(seats.map((s) => s.bankMetals))).padStart(3)} · food ${String(median(seats.map((s) => s.food))).padStart(3)} · crew ${String(median(seats.map((s) => s.crew))).padStart(2)} · modules ${median(seats.map((s) => s.modules))} · platforms ${median(seats.map((s) => s.platforms))} · hulls ${median(seats.map((s) => s.hulls))} · worlds ${median(seats.map((s) => s.worlds))}`);
}

const unique = [...new Set(anomalies)];
console.log(`\nanomalies: ${unique.length}`);
for (const line of unique.slice(0, 30)) console.log(`  ${line}`);
if (unique.length > 30) console.log(`  … and ${unique.length - 30} more`);
