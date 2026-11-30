/**
 * A scripted captain: plays a real match through the HTTP API, with a plan instead of a
 * shove — grow colonies, climb the era ladder, gather one fleet, then take the rival
 * homeworld. Used as evidence that a whole match can be won on the wire.
 */
import { PLANET_TYPES, canAdvance, findPath, hasShipyard, militiaOf } from 'file:///C:/Users/arkad/Repo_AI/SpaceEmpire/public/empire-rules.js';
import { SECTOR_SCALE } from 'file:///C:/Users/arkad/Repo_AI/SpaceEmpire/public/tactical-rules.js';

const base = 'http://127.0.0.1:8090';
const call = async (p, { method = 'GET', body = null, token = null } = {}) => {
  const r = await fetch(base + p, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { 'x-seat-token': token } : {}) },
    body: body === null ? undefined : JSON.stringify(body),
  });
  return r.json();
};

const room = (process.env.ROOM ?? '').trim();
const givenToken = (process.env.TOKEN ?? '').trim();
const seatWanted = Number(process.env.SEAT ?? 0) || 0;
// ROOM/TOKEN drive an existing room — the one a browser session owns — instead of a new one.
const created = room
  ? await call(`/api/games/${room}?seat=${seatWanted}&token=${encodeURIComponent(givenToken)}`)
  : await call('/api/games', { method: 'POST', body: { name: 'Arkad', rivals: 1, seed: 11 } });
const id = created.id ?? room;
const token = created.token ?? givenToken;
const seat = created.seat ?? seatWanted;
let state = created.state;
const rival = state.seats.find((s) => s.id !== seat);
const rivalHome = state.systems.find((s) => s.home === rival.id);
console.log(`room ${id} seat ${seat} | rival homeworld ${rivalHome.name} (militia ${militiaOf(state.systems.find((s) => s.id === rivalHome.id))})`);

const adjacent = (from, to) => (state.lanes ?? []).some((l) => (l.a === from && l.b === to) || (l.b === from && l.a === to));
const hullAttack = { scout: 3, corvette: 8, cruiser: 20, dreadnought: 45, titan: 80 };
const attackOf = (fleet) => fleet.ships.reduce((sum, ship) => sum + (hullAttack[ship.type] ?? 0), 0);

let lastLog = 0;
const gapOf = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * Fight the battle the server has opened: fire at whatever is in reach, close on what is
 * not, and pass when the pool is spent. The captain at the table does this by clicking a
 * skill and then a target; this does the same arithmetic over the API.
 */
async function playBattle() {
  let rounds = 0;
  while (rounds < 60) {
    const answer = await call(`/api/games/${id}?seat=${seat}&token=${encodeURIComponent(token)}`);
    const battle = answer.battle ?? answer.state?.battle;
    if (!battle) return;
    if (battle.active !== seat) {
      await call(`/api/games/${id}/battle?seat=${seat}`, { method: 'POST', token, body: { end: true } });
      rounds += 1;
      continue;
    }
    const mine = battle.ships.filter((ship) => ship.seat === seat && ship.attack > 0);
    const enemies = battle.ships.filter((ship) => ship.seat !== seat);
    if (!enemies.length) return;
    if (!mine.length) {
      // Nothing here can shoot — a colony ship caught in the open. Pass and let the
      // batteries finish it; standing in the way only stalls the turn.
      const skipped = await call(`/api/games/${id}/battle?seat=${seat}`, { method: 'POST', token, body: { end: true } });
      if (skipped.status !== 200) return;
      rounds += 1;
      continue;
    }
    let acted = false;
    for (const ship of mine) {
      const reachable = enemies
        .map((enemy) => ({ enemy, gap: gapOf(ship, enemy) }))
        .sort((a, b) => a.gap - b.gap);
      const nearest = reachable[0];
      if (!nearest) continue;
      if (nearest.gap <= ship.range && (battle.ap?.[seat] ?? 0) >= 2) {
        const shot = await call(`/api/games/${id}/battle?seat=${seat}`, {
          method: 'POST', token, body: { action: { kind: 'fire', ship: ship.id, target: nearest.enemy.id } },
        });
        acted = shot.status === 200;
      } else if ((battle.ap?.[seat] ?? 0) >= 1) {
        const want = Math.max(60 * SECTOR_SCALE, ship.range * 0.7);
        const ratio = Math.min(1, want / Math.max(1, nearest.gap));
        const to = {
          x: Math.round(ship.x + (nearest.enemy.x - ship.x) * ratio),
          y: 0,
          z: Math.round(ship.z + (nearest.enemy.z - ship.z) * ratio),
        };
        const hop = await call(`/api/games/${id}/battle?seat=${seat}`, {
          method: 'POST', token, body: { action: { kind: 'move', ship: ship.id, ...to } },
        });
        acted = hop.status === 200;
      }
      if (acted) break;
    }
    if (!acted) {
      const passed = await call(`/api/games/${id}/battle?seat=${seat}`, { method: 'POST', token, body: { end: true } });
      if (passed.status !== 200) return;
    }
    rounds += 1;
  }
}

for (let guard = 0; guard < 140 && state.winner === null; guard += 1) {
  if (state.battle) {
    await playBattle();
    const again = await call(`/api/games/${id}?seat=${seat}&token=${encodeURIComponent(token)}`);
    state = again.state;
    console.log(`  fought at ${again.battle?.systemName ?? 'the front'} — ${again.battle ? `round ${again.battle.round}` : 'decided'}`);
    continue;
  }
  const me = state.seats[seat];
  const mySystemIds = state.systems.filter((s) => s.owner === seat).map((s) => s.id);
  const orders = { build: [], move: [], colonize: [], advance: false, cancel: [] };

  // One colony ship at a time, then cruisers; a world with an empty yard gets the work.
  // Industry opens a Shipyard, and a colony with a yard builds its own hulls — that is
  // the intended answer to "a yard is needed", so the scripted captain builds them.
  if (me.era >= 1) {
    for (const system of state.systems.filter((s) => s.owner === seat && s.colony && s.home == null && !hasShipyard(s))) {
      if (system.colony.queue.length >= 2) continue;
      if (system.colony.queue.some((item) => item.key === 'shipyard')) continue;
      orders.build.push({ system: system.id, kind: 'building', key: 'shipyard' });
    }
  }
  const colonyShipAfloat = state.fleets.some((f) => f.seat === seat && f.ships.some((s) => s.type === 'colony'));
  const habitable = (s) => Boolean(PLANET_TYPES[s.type]?.habit);
  const freeWorlds = state.systems.filter((s) => s.owner === null && habitable(s) && s.id !== rivalHome.id);
  for (const system of state.systems.filter((s) => s.owner === seat && s.colony && hasShipyard(s))) {
    if (system.colony.queue.length >= 2) continue;
    const wantColony = !colonyShipAfloat && freeWorlds.length > 0 && me.stock.alloys >= 60;
    orders.build.push({ system: system.id, kind: 'ship', key: wantColony ? 'colony' : me.era >= 1 ? 'cruiser' : 'corvette' });
    if (wantColony) break;
  }
  if (canAdvance(state, seat).ok) orders.advance = true;

  // Colony ships settle the nearest free world they can reach.
  for (const fleet of state.fleets.filter((f) => f.seat === seat && f.ships.some((s) => s.type === 'colony'))) {
    const here = state.systems.find((s) => s.id === fleet.system);
    if (here && here.owner === null && habitable(here)) {
      orders.colonize.push({ fleet: fleet.id, system: here.id });
      continue;
    }
    const target = freeWorlds
      .map((world) => ({ world, path: findPath(state, fleet.system, world.id) }))
      .filter((entry) => entry.path)
      .sort((a, b) => a.path.cost - b.path.cost)[0];
    if (target && !fleet.move) orders.move.push({ fleet: fleet.id, to: target.world.id });
  }

  // Warships gather at the homeworld until they can break the militia, then strike.
  const homeId = me.homeworld ?? mySystemIds[0];
  const stack = state.fleets.filter((f) => f.seat === seat && f.ships.length && !f.ships.every((s) => s.type === 'colony'));
  const gathered = stack.filter((f) => f.system === homeId);
  const gatheredAttack = gathered.reduce((sum, f) => sum + attackOf(f), 0);
  const strike = gatheredAttack >= 120;
  for (const fleet of stack) {
    if (fleet.move) continue;
    const goal = strike ? rivalHome.id : homeId;
    if (fleet.system === goal) continue;
    if (strike && !adjacent(fleet.system, rivalHome.id)) {
      const path = findPath(state, fleet.system, rivalHome.id);
      if (path && path.path[1]) orders.move.push({ fleet: fleet.id, to: path.path[1] });
      continue;
    }
    orders.move.push({ fleet: fleet.id, to: goal });
  }

  await call(`/api/games/${id}/orders?seat=${seat}`, { method: 'POST', token, body: { orders } });
  const ended = await call(`/api/games/${id}/end-turn?seat=${seat}`, { method: 'POST', token, body: {} });
  state = ended.state;
  const fresh = (state.log ?? []).filter((line) => line.turn > lastLog);
  lastLog = state.turn;
  for (const line of fresh.slice(-8)) console.log(`  t${line.turn} ${line.text}`);
  const owners = state.systems.reduce((acc, s) => { acc[s.owner === null ? 'free' : s.owner === seat ? 'me' : 'rival'] = (acc[s.owner === null ? 'free' : s.owner === seat ? 'me' : 'rival'] ?? 0) + 1; return acc; }, {});
  console.log(`turn ${state.turn} era ${me.era} stock ${JSON.stringify(me.stock)} systems ${JSON.stringify(owners)} stack ${gatheredAttack}${strike ? ' (striking)' : ''} winner ${state.winner}`);
  if (ended.winner !== null) console.log(`WINNER: ${state.seats[ended.winner].name}`);
}
console.log(`final: winner=${state.winner} turn=${state.turn}`);
