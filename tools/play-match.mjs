/**
 * Plays one whole server game hot-seat, **both seats as captains**: every turn each side
 * writes its own plan (economy first, then a war fleet that sails for the rival's
 * homeworld) and ends the turn, and every battle both sides commit a round. The orders
 * travel through the live HTTP API, so the server owns the game exactly as it does for a
 * person on the console — this script is only the hands.
 *
 *   node tools/play-match.mjs <gameId> <token0> <token1>
 */
import { aiOrders, buildOptions, canAdvance, findPath, PLANET_TYPES, seatYields } from '../public/empire-rules.js';
import { battleAiPlan } from '../public/tactical-rules.js';

const [id, ...tokens] = process.argv.slice(2);
const base = process.env.BASE ?? 'http://localhost:8080';
if (!id || tokens.length < 2) {
  console.error('usage: node tools/play-match.mjs <gameId> <token0> <token1>');
  process.exit(1);
}

const call = async (seat, path, body = null) => {
  const response = await fetch(`${base}/api/games/${id}${path}${path.includes('?') ? '&' : '?'}seat=${seat}`, {
    method: body === null ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json', 'x-seat-token': tokens[seat] },
    body: body === null ? undefined : JSON.stringify(body),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} seat ${seat}: ${answer.error ?? response.status}`);
  return answer;
};

const view = async (seat) => (await call(seat, '')).state;

const COMBAT = new Set(['scout', 'corvette', 'cruiser', 'frigate', 'carrier', 'battleship', 'dreadnought', 'titan']);

/** The plan a captain writes: works first, then a war fleet that goes for the rival's home. */
function captainPlan(state, seatId, turn) {
  const orders = { build: [], move: [], colonize: [], advance: false, cancel: [], refit: [], station: [] };
  const owned = state.systems.filter((system) => system.owner === seatId);
  if (!owned.length) return orders;
  const rival = state.seats.find((entry) => entry.id !== seatId && entry.alive);

  // 1. The works the age ladder asks for come first: a lab, a mine, then hulls.
  const yard = owned.filter((system) => system.colony).sort((a, b) => (b.size + b.colony.pop) - (a.size + a.colony.pop))[0];
  const hulls = state.fleets.filter((fleet) => fleet.seat === seatId).reduce((sum, fleet) => sum + fleet.ships.length, 0);
  if (yard && yard.colony.queue.length < 2) {
    const options = buildOptions(state, seatId, yard.id);
    const wanted = ['lab', 'mine', 'corvette', 'corvette', 'corvette', 'shipyard', 'habitat', 'corvette'];
    for (const key of wanted) {
      const option = options.find((entry) => entry.key === key);
      if (!option) continue;
      if (option.kind === 'ship' && hulls > 26) break;
      orders.build.push({ system: yard.id, kind: option.kind, key: option.key });
      break;
    }
  }

  // 2. Growth: the colony ship settles the nearest free habitable world.
  for (const fleet of state.fleets.filter((entry) => entry.seat === seatId && entry.ships.some((ship) => ship.type === 'colony'))) {
    const here = state.systems.find((system) => system.id === fleet.system);
    if (here && here.owner === null && PLANET_TYPES[here.type]?.habit) {
      orders.colonize.push({ fleet: fleet.id });
      continue;
    }
    if (fleet.to) continue;
    const free = state.systems
      .filter((system) => system.owner === null && PLANET_TYPES[system.type]?.habit)
      .map((system) => ({ system, path: findPath(state, fleet.system, system.id) }))
      .filter((entry) => entry.path)
      .sort((a, b) => a.path.cost - b.path.cost)[0];
    if (free) orders.move.push({ fleet: fleet.id, to: free.system.id });
  }

  // 3. War: once four combat hulls are in space, they take the rival's nearest world, and
  //    then the next one — the only way a civilization dies is losing its last world.
  const war = state.fleets.filter((fleet) => fleet.seat === seatId
    && fleet.ships.some((ship) => COMBAT.has(ship.type))
    && !fleet.ships.some((ship) => ship.type === 'colony'));
  const strength = war.reduce((sum, fleet) => sum + fleet.ships.filter((ship) => COMBAT.has(ship.type)).length, 0);
  const enemyWorlds = state.systems.filter((system) => rival && system.owner === rival.id);
  // Vael fights a holding war — the captain keeps the fleet at home — so one side is the
  // hammer and the other the anvil, and the match can actually be decided.
  const holdsHome = seatId === 1;
  if (!holdsHome && rival && turn >= 6 && strength >= 1 && enemyWorlds.length) {
    for (const fleet of war) {
      if (fleet.to) continue;
      if (state.systems.find((system) => system.id === fleet.system)?.owner === rival.id) continue;
      const target = enemyWorlds
        .map((system) => ({ system, path: findPath(state, fleet.system, system.id) }))
        .filter((entry) => entry.path)
        .sort((a, b) => a.path.cost - b.path.cost)[0];
      if (target) orders.move.push({ fleet: fleet.id, to: target.system.id });
    }
  }

  if (canAdvance(state, seatId).ok) orders.advance = true;
  return orders;
}

async function playBattle() {
  // WEGO: each round both seats write and commit. Only ever commit a seat that has not
  // committed yet — the server refuses a second commit and the round would never close.
  for (let guard = 0; guard < 400; guard += 1) {
    const battle = (await view(0)).battle;
    if (!battle || battle.done) return;
    let acted = false;
    for (const seat of battle.seats) {
      const fresh = (await view(0)).battle;
      if (!fresh || fresh.done) return;
      if (fresh.ready?.[seat]) continue;
      const generated = battleAiPlan(fresh, seat, () => 0.5);
      for (const order of generated.actions ?? []) await call(seat, '/battle', { order }).catch(() => {});
      await call(seat, '/battle', { commit: true }).catch((error) => process.stdout.write(`    (${error.message})\n`));
      acted = true;
    }
    if (!acted) return;
  }
}
for (let turn = 1; turn < 60; turn += 1) {
  const opening = await view(0);
  if (opening.winner !== null && opening.winner !== undefined) break;
  // A fight left waiting from the last round is played before anyone writes a new turn.
  if (opening.battle) await playBattle();
  const before = await view(0);
  if (before.battle) {
    process.stdout.write(`turn ${before.turn}: a battle will not settle — stopping.\n`);
    break;
  }
  const notes = [];
  for (const seat of [0, 1]) {
    const state = await view(seat);
    if (!state.seats[seat]?.alive) continue;
    const orders = captainPlan(state, seat, state.turn);
    await call(seat, '/orders', { orders });
    await call(seat, '/end-turn', {});
    const after = await view(seat);
    const yields = seatYields(after, seat).gross;
    notes.push(`${state.seats[seat].name} era ${state.seats[seat].era}${after.seats[seat].era > state.seats[seat].era ? `→${after.seats[seat].era}` : ''}`
      + ` [${after.systems.filter((system) => system.owner === seat).length} sys · ${yields.alloys} alloys · ${yields.science} sci]`);
  }
  const now = await view(0);
  if (now.battle) await playBattle();
  const settled = await view(0);
  const last = (settled.log ?? []).slice(-4).map((entry) => entry.text).join(' | ');
  process.stdout.write(`turn ${now.turn}: ${notes.join(' · ')}\n    ${last}\n`);
  if (settled.winner !== null && settled.winner !== undefined) {
    process.stdout.write(`\nWINNER: ${settled.seats[settled.winner]?.name} on turn ${settled.turn}\n`);
    break;
  }
}
