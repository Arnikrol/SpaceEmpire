/**
 * SpaceEmpire — the whole game as arithmetic.
 *
 * An Age-of-Empires-shaped 4X in space: a homeworld, colonies that produce, a research
 * ladder of **eras** a captain advances through, asteroid belts that feed a metals economy
 * through miners and transports, fleets that fly between stars and jump the relay network,
 * and one turn resolution that runs production, industry, movement, combat and the rivals'
 * own decisions in a fixed order. Every acting resource — each hull, each colony, the
 * empire — pays for its orders out of **one pool of action points for the turn**
 * (`ACTION_POINTS`), and all the captains' turns end before the next one begins.
 *
 * Nothing here touches the DOM, the network or a clock. The server calls `resolveTurn`
 * and the client calls `viewFor`; both are pure, so the tests can fly a whole war in
 * node and the page can never disagree with the server about a rule.
 *
 * Every random draw comes from one seeded generator, so a match is reproducible: the
 * seed names the galaxy, and the turn number seeds that turn's dice.
 */

/* ------------------------------------------------------------------ tables -- */

import { nextRefit, refitProblem, tierFor } from './progression.js';
import { SECTOR_REACH, SECTOR_SCALE } from './scale.js';
export { refitProblem, tierFor, nextRefit };

export const RESOURCES = Object.freeze(['energy', 'alloys', 'science']);

export const PLANET_TYPES = Object.freeze({
  terran: { label: 'Terran', yield: { energy: 3, alloys: 2, science: 1 }, pop: 3, colour: '#68d391', habit: true },
  ocean: { label: 'Ocean', yield: { energy: 2, alloys: 1, science: 2 }, pop: 3, colour: '#63b3ed', habit: true },
  barren: { label: 'Barren', yield: { energy: 2, alloys: 3, science: 0 }, pop: 1, colour: '#a0aec0', habit: true },
  volcanic: { label: 'Volcanic', yield: { energy: 1, alloys: 4, science: 0 }, pop: 1, colour: '#f6ad55', habit: true },
  ice: { label: 'Ice', yield: { energy: 1, alloys: 1, science: 3 }, pop: 1, colour: '#bee3f8', habit: true },
  gas: { label: 'Gas giant', yield: { energy: 5, alloys: 0, science: 1 }, pop: 0, colour: '#d6bcfa', habit: false },
});

/**
 * The hull classes. `cost` is the yard's alloy work, `ore` the metals that must be in the
 * bank when the hull is finished (a miner or a transport lands them at a yard), `era` the
 * age that unlocks the class, and `hold`/`capacity` what a working hull can carry.
 */
export const SHIPS = Object.freeze({
  scout: { label: 'Scout', hull: 12, attack: 3, cost: 20, ore: 6, upkeep: 1, era: 0, desc: 'Cheap eyes on the galaxy.' },
  corvette: { label: 'Corvette', hull: 24, attack: 8, cost: 35, ore: 10, upkeep: 1, era: 0, desc: 'The line ship of the first age.' },
  colony: { label: 'Colony ship', hull: 20, attack: 0, cost: 60, ore: 18, upkeep: 1, era: 0, colonizer: true, desc: 'Settles one world, then it is spent.' },
  miner: { label: 'Asteroid miner', hull: 26, attack: 0, cost: 45, ore: 14, upkeep: 1, era: 0, hold: 20, desc: 'Anchors in a belt and cuts metals into its hold.' },
  transport: { label: 'Transport', hull: 30, attack: 2, cost: 40, ore: 12, upkeep: 1, era: 0, capacity: 30, desc: 'The only hull that lands ore at a yard.' },
  research: { label: 'Research ship', hull: 18, attack: 0, cost: 55, ore: 10, upkeep: 1, era: 0, science: 2, desc: 'Studies the world it orbits: +science a turn.' },
  cruiser: { label: 'Cruiser', hull: 60, attack: 20, cost: 80, ore: 24, upkeep: 2, era: 1, desc: 'A hull that wins even fights.' },
  frigate: { label: 'Frigate', hull: 34, attack: 12, cost: 58, ore: 16, upkeep: 1, era: 1, desc: 'A screen for the line: it kills what the capitals cannot dodge.' },
  carrier: { label: 'Carrier', hull: 70, attack: 22, cost: 120, ore: 34, upkeep: 3, era: 2, desc: 'A flight deck in a hull; the wing is the weapon.' },
  battleship: { label: 'Battleship', hull: 150, attack: 55, cost: 200, ore: 60, upkeep: 5, era: 2, desc: 'Built around one gun: the spinal lance that ends fights.' },
  dreadnought: { label: 'Dreadnought', hull: 140, attack: 45, cost: 160, ore: 48, upkeep: 4, era: 2, desc: 'A fleet in one hull.' },
  titan: { label: 'Titan', hull: 260, attack: 80, cost: 260, ore: 90, upkeep: 6, era: 3, desc: 'The final age’s capital hull.' },
});

/**
 * Hulls that fight. A miner, a transport, a colony ship and a research hull are working
 * ships: they are parked at a world, not in its battle, and a fight neither starts because
 * of them nor spends them.
 */
export const COMBAT_HULLS = Object.freeze([
  'scout', 'corvette', 'cruiser', 'frigate', 'carrier', 'battleship', 'dreadnought', 'titan',
]);
export const isCombatHull = (type) => COMBAT_HULLS.includes(type);

/**
 * Surface structures. The **main base** is not for sale: the colony ship that lands on a world is
 * broken up there and its materials *are* the base, so the base is priced exactly as the ship is
 * (the owner, 2026-12-01: *"after landing colony ship is converted into materials to build the
 * main base"*). It is the only place an era is advanced, and its yard is the one a captain is
 * given. The **shipyard** is a second yard: no hull leaves a world without one of the two. Mine,
 * reactor, lab and habitat pay their alloy price over the queue's turns and their metals when they
 * come online.
 */
export const BUILDINGS = Object.freeze({
  mainbase: {
    label: 'Main base',
    cost: SHIPS.colony.cost,
    ore: SHIPS.colony.ore,
    found: true,
    desc: 'The seat’s capital: the colony ship that lands here is broken up into it.',
  },
  mine: { label: 'Alloy mine', cost: 45, ore: 6, yields: { alloys: 2 }, desc: '+2 alloys a turn here.' },
  steel: { label: 'Steel mine', cost: 55, ore: 9, yields: { alloys: 3 }, desc: '+3 alloys a turn here.' },
  water: { label: 'Water refinery', cost: 35, ore: 5, yields: { energy: 2 }, pop: 1, desc: '+2 energy and +1 population cap: water is what a colony grows on.' },
  power: { label: 'Power plant', cost: 55, ore: 10, yields: { energy: 4 }, desc: '+4 energy a turn here.' },
  reactor: { label: 'Fusion reactor', cost: 40, ore: 6, yields: { energy: 2 }, desc: '+2 energy a turn here.' },
  lab: { label: 'Research lab', cost: 55, ore: 8, yields: { science: 2 }, desc: '+2 science a turn here.' },
  habitat: { label: 'Orbital habitat', cost: 70, ore: 12, era: 1, pop: 2, desc: '+2 population cap here.' },
  shipyard: { label: 'Shipyard', cost: 140, ore: 40, era: 1, desc: 'A second yard: hulls can be laid down here.' },
  // The shield and the station are what a colony is defended *with*: the sector's ships have to break
  // the shield before the ground means anything (the owner, 2026-12-01).
  shieldgen: {
    label: 'Shield generator', cost: 90, ore: 20, era: 1, shield: 60,
    desc: '+60 colony shield. The shield soaks a bombardment and regrows every turn.',
  },
  station: {
    label: 'Orbital station', cost: 110, ore: 25, era: 1, yields: { science: 1 }, defence: 20,
    desc: 'A station over the colony: +1 science and +20 ground defence that fires at bombarding ships.',
  },
});

/**
 * The **ground army**. A colony is not taken by a ship overhead — a ship can only bombard it, and the
 * owner asked for the ground to answer back: *"ground military tanks soldiers with guns, cars planes
 * with bombs"* (2026-12-01). A unit is laid down in the colony's queue like a building, and then it
 * stands on the world: it has hull, it shoots at a bombarding fleet, and it soaks a landing.
 */
export const GROUND = Object.freeze({
  infantry: {
    label: 'Infantry', cost: 25, ore: 4, hp: 20, attack: 6, era: 0,
    desc: 'Riflemen: the cheapest way to hold a world.',
    skills: [{ id: 'digIn', label: 'Dig in', desc: 'Half again the ground defence this turn — the cheapest order a colony can give.' }],
  },
  car: {
    label: 'Scout car', cost: 30, ore: 6, hp: 26, attack: 9, era: 0,
    desc: 'Wheels and a mounted gun: it gets there first.',
    skills: [{ id: 'screen', label: 'Screen', desc: 'Screens the colony: a salvo that reaches the ground takes a fifth less.' }],
  },
  tank: {
    label: 'Tank', cost: 45, ore: 10, hp: 48, attack: 15, era: 0,
    desc: 'Armour that breaks a landing.',
    skills: [{ id: 'saturate', label: 'Saturate', desc: 'Fires at a fleet overhead on the way in: +10 to what the world answers with.' }],
  },
  plane: {
    label: 'Bomber', cost: 60, ore: 12, hp: 30, attack: 20, era: 1,
    desc: 'Wings with bombs: the ground’s own answer to a ship overhead.',
    skills: [{ id: 'strafe', label: 'Strafe', desc: 'A sortie against the hulls in orbit: the salvo they fire lands 25 % weaker.' }],
  },
});

/**
 * What a unit's skill does for the turn (the owner, 2026-12-01: every unit wants *"its development and
 * skills"*). A stance is ordered with the colony's action and read by the ground's fire, the shield and the
 * salvo: `defence` scales what the ground answers with, `soak` scales what a salvo does to the army, `salvo`
 * scales the hulls' salvo, and `hurt` is added to the answer.
 */
export const GROUND_STANCES = Object.freeze({
  digIn: { label: 'Dug in', defence: 1.5, soak: 1, salvo: 1, hurt: 0 },
  screen: { label: 'Screening', defence: 1, soak: 0.8, salvo: 1, hurt: 0 },
  saturate: { label: 'Saturating', defence: 1, soak: 1, salvo: 1, hurt: 10 },
  strafe: { label: 'Strafing', defence: 1, soak: 1, salvo: 0.75, hurt: 0 },
});

/** The colony shield: what a bombardment has to chew through before the ground is touched. */
export const COLONY_SHIELD = Object.freeze({ base: 40, regen: 0.25, divert: 0.5 });

/** How much shield a colony can hold: its own base and one generator at a time. */
export function colonyShieldMax(system) {
  if (!system?.colony) return 0;
  const generators = (system.buildings ?? []).filter((key) => key === 'shieldgen').length;
  return COLONY_SHIELD.base + generators * (BUILDINGS.shieldgen.shield ?? 0);
}

/** The shield it holds right now, never above the maximum its generators can hold. */
export function colonyShieldOf(system) {
  const max = colonyShieldMax(system);
  if (!max) return 0;
  const held = Number(system.shield);
  return Math.max(0, Math.min(max, Number.isFinite(held) ? Math.round(held) : max));
}

/** What the ground fires at a fleet overhead: its units, its station, and the militia. */
export function groundDefence(system) {
  const units = (system?.ground ?? []).reduce((sum, unit) => {
    const base = GROUND[unit.key]?.attack ?? 0;
    const stance = GROUND_STANCES[unit.stance] ?? null;
    return sum + base + (stance?.hurt ?? 0);
  }, 0) * (stanceDefence(system));
  const stations = (system?.buildings ?? []).filter((key) => key === 'station').length;
  return Math.round(units + stations * (BUILDINGS.station.defence ?? 0));
}

/** The best defensive multiplier any unit on the world was ordered into this turn. */
function stanceDefence(system) {
  return (system?.ground ?? []).reduce((best, unit) => Math.max(best, GROUND_STANCES[unit.stance]?.defence ?? 1), 1);
}

/** How much of a salvo the army shrugs off: a screening unit softens what reaches it. */
function stanceSoak(system) {
  return (system?.ground ?? []).reduce((best, unit) => Math.min(best, GROUND_STANCES[unit.stance]?.soak ?? 1), 1);
}

/** How much of the hulls' salvo an orbiting bomber denies — the sortie is flown before the shot lands. */
function stanceDenial(system) {
  return (system?.ground ?? []).reduce((best, unit) => Math.min(best, GROUND_STANCES[unit.stance]?.salvo ?? 1), 1);
}


/**
 * The era ladder — the game's ages, printed on the console as
 * `Settlement → Industry → Dominion → Ascendancy`. An advance is made **at the main base**
 * and costs science: the owner asked for the base to be the one door to the next age, so the
 * milestones are measured against it alone (2026-12-01).
 */
export const ERAS = Object.freeze([
  {
    key: 'settlement', name: 'Settlement', cost: 0, colonies: 0,
    mul: { energy: 1, alloys: 1, science: 1 }, blurb: 'One base, one yard: sensors, hulls and the first holdings.',
  },
  {
    key: 'industry', name: 'Industry', cost: 120, colonies: 0,
    milestones: [
      { kind: 'building', key: 'mainbase', n: 1, label: 'main base' },
      { kind: 'building', key: 'mine', n: 1, label: 'alloy mine' },
    ],
    mul: { energy: 1, alloys: 1.25, science: 1 }, blurb: 'Alloy output +25 %; cruisers and new shipyards unlocked.',
  },
  {
    key: 'dominion', name: 'Dominion', cost: 320, colonies: 0,
    milestones: [
      { kind: 'building', key: 'shipyard', n: 1, label: 'dockyard' },
      { kind: 'building', key: 'habitat', n: 1, label: 'orbital station' },
    ],
    mul: { energy: 1.25, alloys: 1.25, science: 1 }, blurb: 'Energy +25 %; dreadnoughts unlocked.',
  },
  {
    key: 'ascendancy', name: 'Ascendancy', cost: 700, colonies: 0,
    milestones: [
      { kind: 'building', key: 'habitat', n: 2, label: 'orbital stations' },
      { kind: 'building', key: 'lab', n: 2, label: 'research labs' },
    ],
    mul: { energy: 1.25, alloys: 1.25, science: 1.5 }, blurb: 'Science +50 %; titans unlocked. Victory is the last civilization standing.',
  },
]);

/** Capital hulls are the ones a Dominion is named for: anything from the cruiser up. */
const CAPITAL_HULLS = Object.freeze(['cruiser', 'frigate', 'carrier', 'battleship', 'dreadnought', 'titan']);

/** How many of a milestone's `kind`/`key` the seat actually holds, counted at its main base. */
function milestoneCount(state, seatId, milestone) {
  const base = mainBaseOf(state, seatId);
  const owned = base ? [base] : [];
  if (milestone.kind === 'building') {
    return owned.reduce((sum, system) => sum + (system.buildings ?? []).filter((key) => key === milestone.key).length, 0);
  }
  if (milestone.kind === 'hull') {
    const hulls = state.fleets
      .filter((fleet) => fleet.seat === seatId)
      .flatMap((fleet) => fleet.ships.map((ship) => ship.type));
    if (milestone.key === 'combat') return hulls.filter((type) => isCombatHull(type)).length;
    if (milestone.key === 'capital') return hulls.filter((type) => CAPITAL_HULLS.includes(type)).length;
    return hulls.filter((type) => type === milestone.key).length;
  }
  return 0;
}

/**
 * The milestones between this seat and its next era, each with what is held and what is
 * wanted — the console prints these as a checklist, so "why can I not advance" is answered
 * on the screen rather than in a refusal.
 */
export function eraMilestones(state, seatId) {
  const seat = seatOf(state, seatId);
  const next = seat ? ERAS[seat.era + 1] : null;
  if (!next) return [];
  return (next.milestones ?? []).map((milestone) => {
    const have = milestoneCount(state, seatId, milestone);
    return { label: milestone.label, have, want: milestone.n, ok: have >= milestone.n };
  });
}

export const VICTORY_SYSTEMS = 8;
export const SEAT_COLOURS = Object.freeze(['#4fd1c5', '#f56565', '#ecc94b', '#a78bfa']);

/* ----------------------------------------------------------------- industry -- */

/** Ore a miner cuts into its hold in a turn, before the belt's own richness is added. */
export const MINE_BASE_ORE = 2;
export const MINE_ORE_PER_BELT = 3;
/** A jump between two linked relay gates costs this many turns, whatever the distance. */
export const RELAY_JUMP_TURNS = 1;

/* --------------------------------------------------------------------- rng -- */

/** The one generator: a 32-bit LCG, so a seed names a galaxy and a turn names its dice. */
export function makeRng(seed = 1) {
  let state = (Number(seed) >>> 0) || 1;
  const next = () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
  return {
    next,
    int: (max) => Math.floor(next() * max),
    pick: (list) => list[Math.floor(next() * list.length)],
  };
}

/* ------------------------------------------------------------------- names -- */

const NAME_HEAD = Object.freeze(['Aur', 'Cyg', 'Dra', 'Eri', 'Hel', 'Ix', 'Kep', 'Lyr', 'Mira', 'Nyx', 'Ori', 'Pav', 'Rig', 'Sol', 'Tau', 'Vela', 'Wez', 'Xan', 'Yil', 'Zub']);
const NAME_TAIL = Object.freeze(['a', 'eon', 'is', 'os', 'ara', 'ion', 'ux', 'eth', 'or', 'ael', 'ix', 'umi', 'ath', 'en', 'yr']);

export function systemName(index) {
  const head = NAME_HEAD[index % NAME_HEAD.length];
  const tail = NAME_TAIL[Math.floor(index / NAME_HEAD.length) % NAME_TAIL.length];
  const ring = Math.floor(index / (NAME_HEAD.length * NAME_TAIL.length));
  return `${head}${tail}${ring ? ` ${ring + 1}` : ''}`;
}

/* ------------------------------------------------------------------ galaxy -- */

const gapBetween = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/**
 * The galaxy's size (2026-12-01). The owner asked for the worlds to sit **20 % farther apart** —
 * the map read as crowded — so the ball a galaxy is thrown into went 900 → 1 080 and the least
 * gap two worlds may keep went 200 → 240. `TRAVEL_UNITS_PER_TURN` rose with it (260 → 312), so a
 * hop across the same *relative* distance still costs the rounds it always did.
 */
export const GALAXY = Object.freeze({ radius: 1_080, minGap: 240 });

/** One row of the galaxy table, applied to a dealt star: where it stands, what it is called, what it is. */
function applyGalaxyRow(system, row, radius) {
  if (!row || typeof row !== 'object') return system;
  const number = (value, limit) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(-limit, Math.min(limit, Math.round(parsed))) : null;
  };
  for (const axis of ['x', 'y', 'z']) {
    const placed = number(row[axis], radius * 1.3);
    if (placed !== null) system[axis] = placed;
  }
  const name = String(row.name ?? '').replace(/\s+/g, ' ').trim();
  if (name) system.name = name.slice(0, 24);
  if (PLANET_TYPES[row.type]) system.type = row.type;
  const size = number(row.size, 8);
  if (size !== null && size >= 1) system.size = size;
  return system;
}

/**
 * A galaxy the seed owns: stars spread through a flattened ball, each with one concrete
 * world. Nothing joins them but distance — a captain may fly anywhere, and the turns a
 * hop costs are proportional to how far it is (`travelTurns`). The minimum separation
 * keeps worlds from overlapping on the map and gives the tactical arena room.
 */
export function generateGalaxy({ seed = 1, count = 26, radius = GALAXY.radius, homes = 2, galaxy = null } = {}) {
  const rng = makeRng(seed);
  const systems = [];
  const types = Object.keys(PLANET_TYPES);
  for (let i = 0; i < count; i += 1) {
    let point = null;
    for (let attempt = 0; attempt < 500; attempt += 1) {
      const u = rng.next() * 2 - 1;
      const theta = rng.next() * Math.PI * 2;
      const r = Math.cbrt(rng.next()) * radius * 0.94;
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const candidate = { x: Math.cos(theta) * s * r, y: u * r * 0.55, z: Math.sin(theta) * s * r };
      if (systems.every((other) => gapBetween(other, candidate) > GALAXY.minGap)) point = candidate;
      if (point) break;
    }
    if (!point) point = { x: rng.next() * 120, y: 0, z: rng.next() * 120 };
    const type = rng.next() < 0.32 ? 'terran' : rng.pick(types.filter((name) => name !== 'terran'));
    systems.push({
      id: `s${i}`,
      name: systemName(i),
      x: Math.round(point.x),
      y: Math.round(point.y),
      z: Math.round(point.z),
      type,
      size: 1 + rng.int(5),
      belt: 0,
      relay: false,
      owner: null,
      colony: null,
      buildings: [],
      home: null,
    });
  }

  // The map editor's own hand (`models/galaxy-overrides.json`): a star it moved or renamed is where the
  // deal puts it, and because the rows land *before* the homeworlds and the lanes are laid, the whole
  // galaxy stays consistent with the new positions.
  if (galaxy && typeof galaxy === 'object') {
    for (const system of systems) applyGalaxyRow(system, galaxy[system.id], radius);
  }

  // Homeworlds: the farthest-apart stars, so no captain starts inside another's reach.
  const pairs = [];
  for (let i = 0; i < systems.length; i += 1) {
    for (let j = i + 1; j < systems.length; j += 1) pairs.push({ i, j, gap: gapBetween(systems[i], systems[j]) });
  }
  pairs.sort((a, b) => b.gap - a.gap || a.i - b.i || a.j - b.j);
  const picked = [];
  for (const pair of pairs) {
    if (picked.length >= homes) break;
    if (picked.includes(pair.i) || picked.includes(pair.j)) continue;
    picked.push(pair.i, pair.j);
  }
  for (let seat = 0; seat < homes && seat < picked.length; seat += 1) {
    const system = systems[picked[seat]];
    system.type = 'terran';
    system.size = 5;
    system.home = seat;
  }

  // Asteroid belts. A miner cuts ore out of a belt, so a star without one is a place to
  // live rather than a place to work; every homeworld sits in a rich one so the first
  // yard has something to chew on.
  for (const system of systems) system.belt = rng.int(4);
  for (const system of systems) if (system.home !== null) system.belt = 3;

  // Mass relays. A handful of stars are gates, and a jump between two linked gates costs
  // one turn whatever the distance — the shortcut that makes a map of planets a relay
  // network, as in Mass Effect. The gates are strung into one connected network (a
  // minimum spanning tree, plus one chord so there is more than one way through).
  const lanes = layRelays(systems, rng, count);

  return { systems, lanes };
}

/**
 * Lay the relay network over a galaxy: pick the gates, join them into one connected tree
 * and add a chord so there is more than one route through. Shared by `generateGalaxy` and
 * `migrateState`, so a save from before the relays gets the same kind of network.
 */
function layRelays(systems, rng, count) {
  const gates = [];
  const pool = systems.filter((system) => system.home === null);
  const gateCount = Math.max(2, Math.min(pool.length, Math.round(count / 5)));
  while (gates.length < gateCount && pool.length) gates.push(pool.splice(rng.int(pool.length), 1)[0]);
  const lanes = [];
  const linked = new Set();
  const pairKey = (a, b) => [a.id, b.id].sort().join('|');
  const link = (a, b) => {
    const key = pairKey(a, b);
    if (linked.has(key)) return false;
    linked.add(key);
    a.relay = true;
    b.relay = true;
    lanes.push({ a: a.id, b: b.id, cost: RELAY_JUMP_TURNS });
    return true;
  };
  if (gates.length > 1) {
    const parent = new Map(gates.map((gate) => [gate.id, gate.id]));
    const find = (id) => (parent.get(id) === id ? id : find(parent.get(id)));
    const pairs = [];
    for (let i = 0; i < gates.length; i += 1) {
      for (let j = i + 1; j < gates.length; j += 1) {
        pairs.push({ a: gates[i], b: gates[j], gap: gapBetween(gates[i], gates[j]) });
      }
    }
    pairs.sort((first, second) => first.gap - second.gap || first.a.id.localeCompare(second.a.id));
    for (const pair of pairs) {
      const left = find(pair.a.id);
      const right = find(pair.b.id);
      if (left === right) continue;
      parent.set(left, right);
      link(pair.a, pair.b);
    }
    const extra = pairs.find((pair) => !linked.has(pairKey(pair.a, pair.b)));
    if (extra) link(extra.a, extra.b);
  }
  return lanes;
}

/* -------------------------------------------------------------------- game -- */

export function newGame({ seed = 1, seats = ['Captain', 'Rival'], count = 26, human = [true], galaxy: table = null } = {}) {
  const galaxy = generateGalaxy({ seed, count, homes: Math.max(2, Math.min(4, seats.length)), galaxy: table });
  const state = {
    version: 2,
    seed,
    turn: 1,
    systems: galaxy.systems,
    lanes: galaxy.lanes,
    seats: seats.map((name, index) => ({
      id: index,
      name: String(name || `Captain ${index + 1}`),
      colour: SEAT_COLOURS[index % SEAT_COLOURS.length],
      human: Boolean(human[index]),
      alive: true,
      era: 0,
      stock: { energy: 40, alloys: 60, science: 10, metals: 90 },
      homeworld: null,
    })),
    fleets: [],
    encounters: [],
    battle: null,
    battleQueue: [],
    /** Per seat, per hull class: how many refits of that class's path have been bought. */
    dev: Object.fromEntries(seats.map((_, index) => [index, {}])),
    log: [],
    winner: null,
    pending: {},
    ready: {},
    nextFleet: 1,
  };
  for (const seat of state.seats) {
    const home = state.systems.find((system) => system.home === seat.id);
    if (!home) continue;
    seat.homeworld = home.id;
    // **One colony ship.** The owner's opening (2026-12-01): every captain starts with a single
    // colony ship and nothing else; the world it lands on is where the main base is founded and
    // where eras are advanced. Until then the homeworld is unclaimed ground with a berth in orbit.
    state.fleets.push({
      id: `f${state.nextFleet++}`,
      seat: seat.id,
      system: home.id,
      ships: [{ type: 'colony', hp: SHIPS.colony.hull }],
      move: null,
    });
  }
  say(state, null, matchupLine(state.seats));
  return state;
}

/** The opening briefing, kept current when a human takes an AI seat before the first turn. */
export const matchupLine = (seats) => `Turn 1 — ${seats.map((seat) => seat.name).join(' vs ')}. The stars are cold and empty.`;

/**
 * A save written before this pass has no asteroid belts, no relay network and no metals
 * in the bank — the new units would have nothing to do. Fill them in the first time the
 * server loads the save (and mark the version, so a lost miner is never replaced on every
 * restart). A game created since is already at version 2 and comes back untouched.
 */
export function migrateState(state) {
  if (!state?.systems?.length) return state;
  if ((state.version ?? 1) >= 3) return state;
  if ((state.version ?? 1) >= 2) {
    // v3 — the main base. A save from before it holds colonies with a homeworld yard; give each
    // seat's oldest world the `mainbase` the era ladder now asks for, so an old game keeps playing.
    for (const seat of state.seats ?? []) {
      if (state.systems.some((system) => system.owner === seat.id && (system.buildings ?? []).includes('mainbase'))) continue;
      const base = state.systems.find((system) => system.owner === seat.id && system.home === seat.id)
        ?? state.systems.find((system) => system.owner === seat.id && system.colony);
      if (!base) continue;
      base.buildings = ['mainbase', ...(base.buildings ?? [])];
    }
    state.version = 3;
    return state;
  }
  const rng = makeRng((Number(state.seed) || 1) * 7919 + 13);
  for (const system of state.systems) {
    if (!Number.isFinite(system.belt)) system.belt = system.home != null ? 3 : rng.int(4);
    if (typeof system.relay !== 'boolean') system.relay = false;
  }
  if (!Array.isArray(state.lanes) || !state.lanes.length) state.lanes = layRelays(state.systems, rng, state.systems.length);
  state.fleets = state.fleets ?? [];
  for (const seat of state.seats ?? []) {
    if (!seat.stock) seat.stock = { energy: 40, alloys: 60, science: 10, metals: 90 };
    if (!Number.isFinite(seat.stock.metals)) seat.stock.metals = 90;
    if (!seat.alive) continue;
    const working = state.fleets
      .filter((fleet) => fleet.seat === seat.id)
      .reduce((sum, fleet) => sum + fleet.ships.filter((ship) => SHIPS[ship.type]?.hold || SHIPS[ship.type]?.capacity).length, 0);
    if (working) continue;
    const home = state.systems.find((system) => system.home === seat.id)
      ?? state.systems.find((system) => system.owner === seat.id);
    if (!home) continue;
    const ships = [
      { type: 'miner', hp: SHIPS.miner.hull, cargo: 0 },
      { type: 'transport', hp: SHIPS.transport.hull, cargo: 0 },
    ];
    // Its own fleet, as a new game gives it: attaching miners to a warship stack would
    // drag the belt's only hauler into every battle the fleet picks.
    state.nextFleet = Number(state.nextFleet) || 1;
    state.fleets.push({ id: `f${state.nextFleet}`, seat: seat.id, system: home.id, ships, move: null });
    state.nextFleet += 1;
  }
  state.version = 2;
  return state;
}

function say(state, seat, text) {
  state.log.push({ turn: state.turn, seat, text });
  if (state.log.length > 260) state.log.splice(0, state.log.length - 260);
}

/* ---------------------------------------------------------------- economy -- */

export const seatOf = (state, id) => state.seats.find((seat) => seat.id === id) ?? null;
export const systemOf = (state, id) => state.systems.find((system) => system.id === id) ?? null;export const fleetsAt = (state, systemId) => state.fleets.filter((fleet) => fleet.system === systemId && fleet.ships.length);
export const fleetPower = (fleet) => fleet.ships.reduce((sum, ship) => sum + (SHIPS[ship.type]?.attack ?? 0), 0);

/**
 * A yard is what turns a world into a shipbuilder. The **main base** carries the only yard a
 * captain is given — it is founded by a colony ship, and eras are advanced there. A second
 * world has to build a **Shipyard** (Industry era) before hulls can be laid down on it.
 */
export const hasShipyard = (system) => Boolean(system
  && ((system.buildings ?? []).includes('mainbase') || system.home != null || (system.buildings ?? []).includes('shipyard')));

/** True when this world holds a seat's main base — the one door to the next era. */
export const hasMainBase = (system) => Boolean(system && (system.buildings ?? []).includes('mainbase'));

/** The seat's main base, or null while its colony ship has not landed (and raised it). */
export const mainBaseOf = (state, seatId) => state?.systems?.find((system) => system.owner === seatId && hasMainBase(system)) ?? null;

/** How rich the star's asteroid belt is: 0 (none) to 3 (a rock stream worth a fleet). */
export const beltOf = (system) => Math.max(0, Math.min(5, system?.belt ?? 0));

/** Metals a miner cuts out of this system's belt in one turn. */
export const miningYield = (system) => (beltOf(system) ? MINE_BASE_ORE + beltOf(system) * MINE_ORE_PER_BELT : 0);

/** The science a research ship reads off the world it is parked at, over its own lab. */
export const researchYield = (system) => 1
  + Math.round((PLANET_TYPES[system?.type]?.yield?.science ?? 0) / 2)
  + Math.floor((system?.size ?? 1) / 3);

/** How much ore one hull can carry: a miner's hold or a transport's cargo bay. */
export const capacityOf = (ship) => SHIPS[ship?.type]?.hold ?? SHIPS[ship?.type]?.capacity ?? 0;

/** Population cap: the world's size, its type's own room, and any habitats built. */
export function popCap(system) {
  if (!system) return 0;
  const base = (PLANET_TYPES[system.type]?.pop ?? 0) + system.size;
  let room = 0;
  for (const key of system.buildings ?? []) room += BUILDINGS[key]?.pop ?? 0;
  return base + room;
}

/** One colony's output, before the era multiplier. */
export function systemYield(system) {
  const out = { energy: 0, alloys: 0, science: 0 };
  if (!system?.colony) return out;
  const base = PLANET_TYPES[system.type]?.yield ?? { energy: 0, alloys: 0, science: 0 };
  const scale = 0.6 + 0.2 * system.size + 0.12 * system.colony.pop;
  for (const resource of RESOURCES) out[resource] += Math.round((base[resource] ?? 0) * scale);
  for (const building of system.buildings ?? []) {
    const yields = BUILDINGS[building]?.yields ?? {};
    for (const resource of RESOURCES) out[resource] += yields[resource] ?? 0;
  }
  return out;
}

/** Everything a seat produces in one turn: gross, upkeep and the era multiplier. */
export function seatYields(state, seatId) {
  const seat = seatOf(state, seatId);
  const raw = { energy: 0, alloys: 0, science: 0 };
  for (const system of state.systems) {
    if (system.owner !== seatId) continue;
    const one = systemYield(system);
    for (const resource of RESOURCES) raw[resource] += one[resource];
  }
  const mul = (ERAS[seat?.era ?? 0] ?? ERAS[0]).mul;
  const upkeep = state.fleets
    .filter((fleet) => fleet.seat === seatId)
    .reduce((sum, fleet) => sum + fleet.ships.reduce((shipSum, ship) => shipSum + (SHIPS[ship.type]?.upkeep ?? 0), 0), 0);
  // Research ships read the world they orbit; a hull under way has no telescope out.
  let research = 0;
  for (const fleet of state.fleets) {
    if (fleet.seat !== seatId || fleet.move) continue;
    const here = systemOf(state, fleet.system);
    for (const ship of fleet.ships) {
      const type = SHIPS[ship.type];
      if (!type?.science) continue;
      research += type.science + researchYield(here);
    }
  }
  const gross = {
    energy: Math.round(raw.energy * mul.energy),
    alloys: Math.round(raw.alloys * mul.alloys),
    science: Math.round((raw.science + research) * mul.science),
  };
  return { gross, upkeep, net: { energy: gross.energy - upkeep, alloys: gross.alloys, science: gross.science } };
}

/**
 * What a seat may put in a colony's queue right now, with its price in alloys and ore. The
 * main base is not in the list: it is not bought but *converted* — the colony ship that lands is
 * broken up into it (see `BUILDINGS.mainbase`).
 */
export function buildOptions(state, seatId, systemId) {
  const seat = seatOf(state, seatId);
  const system = systemOf(state, systemId);
  if (!seat || !system || system.owner !== seatId || !system.colony) return [];
  const out = [];
  const yard = hasShipyard(system);
  for (const [key, ship] of Object.entries(SHIPS)) {
    if ((ship.era ?? 0) > seat.era) continue;
    if (!yard) continue;
    out.push({ kind: 'ship', key, label: ship.label, cost: ship.cost, ore: ship.ore ?? 0, era: ship.era ?? 0, desc: ship.desc });
  }
  for (const [key, building] of Object.entries(BUILDINGS)) {
    if (key === 'mainbase') continue;
    if ((building.era ?? 0) > seat.era) continue;
    if ((system.buildings ?? []).includes(key)) continue;
    out.push({ kind: 'building', key, label: building.label, cost: building.cost, ore: building.ore ?? 0, era: building.era ?? 0, desc: building.desc });
  }
  // The ground army is laid down here too: a colony builds what stands on it.
  for (const [key, unit] of Object.entries(GROUND)) {
    if ((unit.era ?? 0) > seat.era) continue;
    out.push({ kind: 'unit', key, label: unit.label, cost: unit.cost, ore: unit.ore ?? 0, era: unit.era ?? 0, desc: unit.desc });
  }
  return out;
}

/**
 * True when the seat has a main base, the science bank and the era's milestones allow the next
 * era. The base is the **only** door: a captain with no base has nowhere to advance from
 * (the owner, 2026-12-01), and the milestones are counted on that base's own world.
 */
export function canAdvance(state, seatId) {
  const seat = seatOf(state, seatId);
  if (!seat || !seat.alive) return { ok: false, why: 'No seat.' };
  const next = ERAS[seat.era + 1];
  if (!next) return { ok: false, why: 'Already at the last era.' };
  const base = mainBaseOf(state, seatId);
  if (!base) return { ok: false, why: 'No main base — land the colony ship on a world first.' };
  if (seat.stock.science < next.cost) return { ok: false, why: `${next.name} needs ${next.cost} science — the bank holds ${seat.stock.science}.` };
  const missing = eraMilestones(state, seatId).find((milestone) => !milestone.ok);
  if (missing) {
    return { ok: false, why: `${next.name} needs ${missing.label} at the main base — ${missing.have} of ${missing.want} built.` };
  }
  return { ok: true, next, base };
}

/* --------------------------------------------------------------- movement -- */

/**
 * Travel is a straight line between any two worlds, priced by distance — the owner asked
 * for exactly that (translated): *"you can fly from any planet to any planet, but the
 * number of turns we lose travelling is directly proportional to the length of the
 * distance"*. A **relay gate** is the exception that makes the map a network: two linked
 * gates are one turn apart whatever the distance, so a long crossing is cut short through
 * the relays (`findPath` prices both kinds of leg and picks the cheaper route).
 *
 * It grew with the galaxy (see `GALAXY`): the worlds sit 20 % farther apart, and so does a
 * turn's reach, so the map has more air without a crossing costing more rounds.
 */
export const TRAVEL_UNITS_PER_TURN = 312;

export const distanceBetween = (a, b) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) : 0);

/** How many turns a hop costs: never less than one, rounded to the nearest whole turn. */
export function travelTurns(state, from, to) {
  const a = systemOf(state, typeof from === 'string' ? from : from?.id);
  const b = systemOf(state, typeof to === 'string' ? to : to?.id);
  if (!a || !b || a.id === b.id) return 0;
  return Math.max(1, Math.round(distanceBetween(a, b) / TRAVEL_UNITS_PER_TURN));
}

/** One hop between two worlds, priced by distance. */
const hopTurns = (a, b) => Math.max(1, Math.round(distanceBetween(a, b) / TRAVEL_UNITS_PER_TURN));

/** Every world can reach every other, priced by distance; the relays are the 1-turn shortcuts. */
export function laneGraph(state) {
  const graph = new Map(state.systems.map((system) => [system.id, []]));
  for (const a of state.systems) {
    for (const b of state.systems) {
      if (a.id === b.id) continue;
      graph.get(a.id).push({ to: b.id, cost: hopTurns(a, b), distance: distanceBetween(a, b), relay: false });
    }
  }
  for (const lane of state.lanes ?? []) {
    const cost = Math.max(1, Math.round(lane.cost ?? RELAY_JUMP_TURNS));
    graph.get(lane.a)?.push({ to: lane.b, cost, relay: true });
    graph.get(lane.b)?.push({ to: lane.a, cost, relay: true });
  }
  return graph;
}

/**
 * The cheapest route from one world to another, and the legs it is flown in.
 *
 * Two kinds of edge: a **sublight hop** from any world to any other, priced by distance,
 * and a **relay jump** between two gate worlds (`state.lanes`), priced at one turn whatever
 * the distance. The route is a list of worlds — the fleet flies it leg by leg, and the map
 * draws it that way — so a distant star is reached through the relay network rather than
 * in one long crawl.
 */
export function findPath(state, from, to) {
  const a = systemOf(state, from);
  const b = systemOf(state, to);
  if (!a || !b) return null;
  if (a.id === b.id) return { path: [a.id], steps: [], cost: 0, distance: 0, relay: false };
  const byId = new Map(state.systems.map((system) => [system.id, system]));
  const lanes = state.lanes ?? [];
  const dist = new Map(state.systems.map((system) => [system.id, Infinity]));
  const prev = new Map();
  const done = new Set();
  dist.set(a.id, 0);
  while (done.size < state.systems.length) {
    let head = null;
    for (const [id, value] of dist) {
      if (done.has(id) || !Number.isFinite(value)) continue;
      if (head === null || value < dist.get(head)) head = id;
    }
    if (head === null || head === b.id) break;
    done.add(head);
    const here = byId.get(head);
    for (const other of state.systems) {
      if (done.has(other.id)) continue;
      const cost = hopTurns(here, other);
      if (dist.get(head) + cost < dist.get(other.id)) {
        dist.set(other.id, dist.get(head) + cost);
        prev.set(other.id, { id: head, cost, relay: false });
      }
    }
    for (const lane of lanes) {
      const other = lane.a === head ? lane.b : lane.b === head ? lane.a : null;
      if (!other || done.has(other) || !byId.has(other)) continue;
      const cost = Math.max(1, Math.round(lane.cost ?? RELAY_JUMP_TURNS));
      if (dist.get(head) + cost < dist.get(other)) {
        dist.set(other, dist.get(head) + cost);
        prev.set(other, { id: head, cost, relay: true });
      }
    }
  }
  if (!Number.isFinite(dist.get(b.id))) return null;
  const path = [b.id];
  const steps = [];
  let cursor = b.id;
  while (cursor !== a.id) {
    const step = prev.get(cursor);
    if (!step) return null;
    steps.unshift({ from: step.id, to: cursor, cost: step.cost, relay: step.relay });
    path.unshift(step.id);
    cursor = step.id;
  }
  return {
    path,
    steps,
    cost: dist.get(b.id),
    distance: distanceBetween(a, b),
    relay: steps.some((step) => step.relay),
  };
}

/** No lanes exist any more; the map draws a journey line instead. */
export const laneBetween = () => null;

/* ----------------------------------------------------------------- orders -- */

/** Why a move is refused, or null when it is legal. */
export function orderProblem(state, seatId, order) {
  const fleet = state.fleets.find((entry) => entry.id === order?.fleet);
  if (!fleet) return 'No such fleet.';
  if (fleet.seat !== seatId) return 'Not your fleet.';
  if (!fleet.ships.length) return 'An empty fleet cannot sail.';
  if (fleet.move) return 'That fleet is already under way.';
  const target = systemOf(state, order.to);
  if (!target) return 'No such star.';
  if (fleet.system === order.to) return 'Already there.';
  if (!findPath(state, fleet.system, order.to)) return 'No such star.';
  return null;
}

/* --------------------------------------------------- flying about a sector -- */

/** How far a hull flies about one sector in a turn: about a sixth of the sector's radius. */
export const STATION_UNITS_PER_TURN = 450 * SECTOR_SCALE * SECTOR_REACH;
/** A station keeps clear of the world and inside the sector's own reach. */
export const STATION_MIN = 300 * SECTOR_SCALE;

/**
 * The world a sector is built around. It is the same arithmetic the battlefield uses, and it lives
 * here because it is a *rule*: a course may not be laid inside the world, so the near band a mark
 * may occupy depends on how big this system's planet is (a size-5 one is 29 280 across).
 */
export const WORLD_RADIUS = Object.freeze({
  base: 377 * SECTOR_SCALE,
  perSize: 71 * SECTOR_SCALE,
});

export function worldRadiusOf(system) {
  const size = Math.max(1, Math.round(Number(system?.size) || 1));
  return Math.round(WORLD_RADIUS.base + size * WORLD_RADIUS.perSize);
}

/** The closest a course may come to the middle of the sector: the world itself, with a margin. */
export function stationFloor(system) {
  return Math.max(STATION_MIN, Math.round(worldRadiusOf(system) * 1.12));
}
export const STATION_MAX = 1900 * SECTOR_SCALE * SECTOR_REACH;

/**
 * Why a peacetime course is refused, or null when it is legal. This is the out-of-combat half
 * of the flight model: a fleet in a sector may be sent to a point in three dimensions, and it
 * flies there over the turns the distance costs — the same "a course is a bearing and a burn"
 * the battle uses, without a fight to spend it in.
 */
/**
 * Pull a mark into the band a course may occupy: clear of the world and inside the sector.
 *
 * A captain points at where the hulls should go, not at the arithmetic of the limits — a click
 * near the planet or out by the rim used to be refused, which made flying feel broken. The mark
 * is nudged along its own bearing instead, and the rule then always agrees.
 */
export function stationMark(point, near = STATION_MIN) {
  const x = Number(point?.x) || 0;
  const y = Number(point?.y) || 0;
  const z = Number(point?.z) || 0;
  const radius = Math.hypot(x, y, z);
  if (!radius) return { x: near + 1, y: 0, z: 0 };
  // One unit of headroom at each limit: rounding the axes separately can land a hair inside it.
  const held = Math.min(STATION_MAX - 1, Math.max(near + 1, radius));
  const scale = held / radius;
  return { x: Math.round(x * scale), y: Math.round(y * scale), z: Math.round(z * scale) };
}

/**
 * Is that point past the rim of a sector? A course cannot end outside `STATION_MAX`, so a mark
 * out there is *out of range* rather than a course the console would quietly shorten — the
 * indicator draws it red and the click refuses it by name.
 */
export function outOfRange(point) {
  return Math.hypot(Number(point?.x) || 0, Number(point?.y) || 0, Number(point?.z) || 0) > STATION_MAX;
}

export function stationProblem(state, seatId, order) {
  const fleet = state.fleets.find((entry) => entry.id === order?.fleet);
  if (!fleet) return 'No such fleet.';
  if (fleet.seat !== seatId) return 'Not your fleet.';
  if (!fleet.ships.length) return 'An empty fleet has nowhere to be.';
  if (fleet.move) return 'That fleet is already under way between stars.';
  const to = order?.to;
  const x = Number(to?.x);
  const y = Number(to?.y ?? 0);
  const z = Number(to?.z);
  if (!Number.isFinite(x) || !Number.isFinite(z)) return 'That is not a point in the sector.';
  const radius = Math.hypot(x, y, z);
  if (radius > STATION_MAX) return 'That mark is outside the sector.';
  // The near limit is the world, not a fixed number: this system's planet is what the mark may not
  // be inside, and a size-5 world reaches 29 280 u across.
  const system = state.systems?.find((entry) => entry.id === fleet.system) ?? null;
  if (radius < stationFloor(system)) return 'That mark is inside the world — pick a point clear of it.';
  return null;
}

/**
 * Where a course points: the flight director's arithmetic. `yaw` 0 is the sector's +z, a positive
 * yaw swings toward +x, and `pitch` lifts the mark above the ecliptic — the same convention the
 * hulls use, so a captain steering with the arrows steers what the battle would fly.
 */
export function coursePoint(from = { x: 0, y: 0, z: 0 }, yaw = 0, pitch = 0, distance = 0) {
  const flat = Math.cos(pitch);
  return {
    x: Math.round((from.x ?? 0) + Math.sin(yaw) * flat * distance),
    y: Math.round((from.y ?? 0) + Math.sin(pitch) * distance),
    z: Math.round((from.z ?? 0) + Math.cos(yaw) * flat * distance),
  };
}

/** The turns a station course costs: never less than one. */
export const stationTurns = (from, to) => {
  const distance = from ? Math.hypot((to.x ?? 0) - (from.x ?? 0), (to.y ?? 0) - (from.y ?? 0), (to.z ?? 0) - (from.z ?? 0)) : Math.hypot(to?.x ?? 0, to?.y ?? 0, to?.z ?? 0);
  return Math.max(1, Math.ceil(distance / STATION_UNITS_PER_TURN));
};

/**
 * The one bearing a **formation** wears: along the course while the fleet is under way,
 * otherwise in toward the world it watches. The heading is taken from the fleet's own mark —
 * its last station if it was parked, otherwise the ring berth it is drawn on — so every hull of
 * a squadron points the same way, as the arena's fleets do, instead of each hull turning in
 * toward its own berth and the formation reading as a scatter.
 */
export function formationYaw({ station = null, course = null, ring = null } = {}) {
  const origin = station ?? ring ?? { x: 0, z: 0 };
  const underWay = Boolean(course) && (Number(course.left) || 0) > 0;
  const aim = underWay ? course.to : { x: 0, z: 0 };
  return Math.atan2((Number(aim?.x) || 0) - (Number(origin.x) || 0), (Number(aim?.z) || 0) - (Number(origin.z) || 0));
}

/**
 * Fly every fleet that is under a station course one turn closer. A fleet is *at* its station
 * only when the course is finished; until then the console draws it gliding between the two.
 */
export function flyStations(state) {
  for (const fleet of state.fleets) {
    const course = fleet.stationMove;
    if (!course) continue;
    course.left = Math.max(0, (course.left ?? 1) - 1);
    if (course.left > 0) continue;
    fleet.station = { x: Math.round(course.to.x), y: Math.round(course.to.y ?? 0), z: Math.round(course.to.z) };
    fleet.stationMove = null;
  }
}
/* ------------------------------------------------------- action economy -- */

/**
 * The turn's action economy (owner, 2026-12-01): every acting resource — **each hull, each
 * colony, the empire** — keeps one pool of action points for the turn, and everything it does
 * is paid from that same pool. A hull's course and its landing share the hull's points; a
 * colony's build and a cancellation share the colony's; an era advance and a refit share the
 * empire's. The pools refill when the turn ends, because resolving the turn clears the order
 * sheet that spent them — and a turn ends only when every living captain has ended theirs.
 */
export const ACTION_POINTS = Object.freeze({ hull: 2, colony: 1, empire: 1 });

/**
 * Every order, the pool it draws from, and what it costs — the rule as a table. A course is
 * paid once by every hull of the fleet, a landing by the colony ship that lands; the others
 * are paid once by the colony or the empire they belong to.
 */
export const ACTION_COSTS = Object.freeze({
  build: { label: 'Lay down', pool: 'colony', ap: 1 },
  cancel: { label: 'Cancel', pool: 'colony', ap: 1 },
  ground: { label: 'Ground order', pool: 'colony', ap: 1 },
  move: { label: 'Course', pool: 'hull', ap: 1 },
  station: { label: 'Station course', pool: 'hull', ap: 1 },
  colonize: { label: 'Land a colony', pool: 'hull', ap: 1 },
  bombard: { label: 'Bombard', pool: 'hull', ap: 1 },
  advance: { label: 'Advance the era', pool: 'empire', ap: 1 },
  refit: { label: 'Refit', pool: 'empire', ap: 1 },
  divert: { label: 'Divert power', pool: 'empire', ap: 1 },
});

/** The empty order sheet: one shape for the server's `pending` and the page's copy. */
export const blankPending = () => ({
  build: [], move: [], colonize: [], bombard: [], ground: [],
  advance: false, cancel: [], refit: [], station: [], divert: false,
});

/** One key per hull of a fleet, stable for the turn: its own id when it carries one. */
export const hullKey = (fleet, ship, index) => ship?.id ?? `${fleet.id}:${index}`;

/**
 * The pools a seat holds this turn, and what its order sheet has already spent from them.
 * `viewFor` hands this to the page so every hull's, every colony's and the empire's remaining
 * actions are printed rather than guessed; a pool that has spent its points shows zero left.
 */
export function actionPools(state, seatId, sheet = state.pending?.[seatId] ?? null) {
  const hulls = {};
  const colonies = {};
  const empire = { left: ACTION_POINTS.empire, total: ACTION_POINTS.empire };
  const fleetOf = (id) => (state.fleets ?? []).find((fleet) => fleet.id === id) ?? null;
  for (const fleet of state.fleets ?? []) {
    if (fleet.seat !== seatId) continue;
    fleet.ships.forEach((ship, index) => {
      hulls[hullKey(fleet, ship, index)] = {
        fleet: fleet.id, index, type: ship.type, label: SHIPS[ship.type]?.label ?? ship.type,
        left: ACTION_POINTS.hull, total: ACTION_POINTS.hull,
      };
    });
  }
  for (const system of state.systems ?? []) {
    if (system.owner !== seatId || !system.colony) continue;
    colonies[system.id] = {
      system: system.id, label: system.name,
      left: ACTION_POINTS.colony, total: ACTION_POINTS.colony,
    };
  }
  const payHull = (key, ap) => {
    const pool = hulls[key];
    if (pool) pool.left = Math.max(0, pool.left - ap);
  };
  if (sheet) {
    for (const build of sheet.build ?? []) {
      const pool = colonies[build.system];
      if (pool) pool.left = Math.max(0, pool.left - ACTION_COSTS.build.ap);
    }
    for (const cancel of sheet.cancel ?? []) {
      const pool = colonies[cancel.system];
      if (pool) pool.left = Math.max(0, pool.left - ACTION_COSTS.cancel.ap);
    }
    for (const kind of ['move', 'station']) {
      for (const course of sheet[kind] ?? []) {
        const fleet = fleetOf(course.fleet);
        if (!fleet) continue;
        fleet.ships.forEach((ship, index) => payHull(hullKey(fleet, ship, index), ACTION_COSTS[kind].ap));
      }
    }
    for (const landing of sheet.colonize ?? []) {
      const fleet = fleetOf(landing.fleet);
      if (!fleet) continue;
      const index = fleet.ships.findIndex((ship) => SHIPS[ship.type]?.colonizer);
      if (index >= 0) payHull(hullKey(fleet, fleet.ships[index], index), ACTION_COSTS.colonize.ap);
    }
    if (sheet.advance) empire.left = Math.max(0, empire.left - ACTION_COSTS.advance.ap);
    for (let index = 0; index < (sheet.refit ?? []).length; index += 1) {
      empire.left = Math.max(0, empire.left - ACTION_COSTS.refit.ap);
    }
  }
  return { points: ACTION_POINTS, hulls, colonies, empire };
}

/**
 * Queue a seat's orders. They are kept, not applied: the map only moves when the turn
 * ends, which is what makes this turn-based rather than a race.
 *
 * Every order is paid from its own resource's pool as the sheet is built; an order whose
 * pool is already spent is left off the sheet and named in `refused`, so the console can
 * tell the captain why the click did not take. A fleet is given one course a turn — a star
 * course and a sector course together would be two bearings at once.
 */
export function queueOrders(state, seatId, orders = {}) {
  const seat = seatOf(state, seatId);
  if (!seat?.alive) return { ok: false, why: 'No seat.' };
  const pending = blankPending();
  const refused = [];
  const spent = { hull: new Map(), colony: new Map(), empire: 0 };
  const leftOf = (pool, key) => ACTION_POINTS[pool]
    - (pool === 'empire' ? spent.empire : (spent[pool].get(key) ?? 0));
  const pay = (pool, key, ap) => {
    if (leftOf(pool, key) < ap) return false;
    if (pool === 'empire') spent.empire += ap;
    else spent[pool].set(key, (spent[pool].get(key) ?? 0) + ap);
    return true;
  };
  const refuse = (kind, why) => refused.push(`${ACTION_COSTS[kind]?.label ?? kind}: ${why}`);
  const labelOf = (fleet) => systemOf(state, fleet.system)?.name ?? 'the fleet';
  const payFleet = (fleet, kind) => {
    const hulls = fleet.ships.map((ship, index) => ({ ship, key: hullKey(fleet, ship, index) }));
    const short = hulls.find((entry) => leftOf('hull', entry.key) < ACTION_COSTS[kind].ap);
    if (short) return `${SHIPS[short.ship.type]?.label ?? 'A hull'} has no action left this turn.`;
    for (const entry of hulls) pay('hull', entry.key, ACTION_COSTS[kind].ap);
    return null;
  };
  const courses = new Set();

  for (const item of Array.isArray(orders.build) ? orders.build : []) {
    const system = systemOf(state, item?.system);
    if (!system || system.owner !== seatId || !system.colony) continue;
    const option = buildOptions(state, seatId, system.id).find((entry) => entry.kind === item.kind && entry.key === item.key);
    if (!option) continue;
    if (system.colony.queue.length >= 3) continue;
    if (!pay('colony', system.id, ACTION_COSTS.build.ap)) {
      refuse('build', `${system.name} has already acted this turn.`);
      continue;
    }
    pending.build.push({
      system: system.id, kind: option.kind, key: option.key, label: option.label,
      cost: option.cost, ore: option.ore ?? 0,
    });
  }
  for (const item of Array.isArray(orders.cancel) ? orders.cancel : []) {
    const index = Number(item?.index);
    const system = systemOf(state, item?.system);
    if (!system || system.owner !== seatId || !Number.isInteger(index) || index < 0) continue;
    if (!pay('colony', system.id, ACTION_COSTS.cancel.ap)) {
      refuse('cancel', `${system.name} has already acted this turn.`);
      continue;
    }
    pending.cancel.push({ system: system.id, index });
  }
  for (const order of Array.isArray(orders.move) ? orders.move : []) {
    if (orderProblem(state, seatId, order)) continue;
    const fleet = state.fleets.find((entry) => entry.id === order.fleet);
    const path = findPath(state, fleet.system, order.to);
    if (!path) continue;
    if (courses.has(fleet.id)) {
      refuse('move', `the fleet at ${labelOf(fleet)} already has a course this turn.`);
      continue;
    }
    const short = payFleet(fleet, 'move');
    if (short) {
      refuse('move', short);
      continue;
    }
    courses.add(fleet.id);
    pending.move.push({ fleet: order.fleet, to: order.to, path: path.path, cost: path.cost, relay: path.relay });
  }
  for (const order of Array.isArray(orders.colonize) ? orders.colonize : []) {
    const fleet = state.fleets.find((entry) => entry.id === order?.fleet);
    if (!fleet || fleet.seat !== seatId) continue;
    const index = fleet.ships.findIndex((ship) => SHIPS[ship.type]?.colonizer);
    if (index < 0) continue;
    const here = systemOf(state, fleet.system);
    if (!here || here.owner !== null || !PLANET_TYPES[here.type]?.habit) continue;
    const key = hullKey(fleet, fleet.ships[index], index);
    if (!pay('hull', key, ACTION_COSTS.colonize.ap)) {
      refuse('colonize', `${SHIPS[fleet.ships[index].type]?.label ?? 'The colony ship'} has no action left this turn.`);
      continue;
    }
    pending.colonize.push({ fleet: fleet.id, system: here.id });
  }
  if (orders.advance && canAdvance(state, seatId).ok) {
    if (!pay('empire', seat.id, ACTION_COSTS.advance.ap)) refuse('advance', 'the empire has already acted this turn.');
    else pending.advance = true;
  }
  // Diverting power is the colony's own skill at the empire's scale: it doubles every shield's regen
  // for the turn, and it is the same one point an era advance or a refit would have spent.
  if (orders.divert) {
    if (!pay('empire', seat.id, ACTION_COSTS.divert.ap)) refuse('divert', 'the empire has already acted this turn.');
    else pending.divert = true;
  }
  // Bombardment: a fleet over a rival colony may hit the ground instead of fighting a fleet — the
  // shield soaks it and the ground fires back (see `bombard`).
  for (const order of Array.isArray(orders.bombard) ? orders.bombard : []) {
    const fleet = state.fleets.find((entry) => entry.id === order?.fleet);
    if (!fleet || fleet.seat !== seatId || fleet.move) continue;
    const target = order?.system ? systemOf(state, order.system) : null;
    if (!target) continue;
    // Either already over the world, or flying to it this very turn: a salvo written with the course
    // is the answer to a colony that would otherwise force a board the moment the fleet arrives.
    const arriving = pending.move.some((course) => course.fleet === fleet.id && course.to === target.id);
    if (fleet.system !== target.id && !arriving) continue;
    if (!target.colony || target.owner === null || target.owner === seatId) continue;
    if (!fleet.ships.some((ship) => isCombatHull(ship.type))) continue;
    // A salvo is not a course: it rides along with the course that brings the fleet, and a world can
    // only be under one salvo a turn.
    if (pending.bombard.some((entry) => entry.fleet === fleet.id)) continue;
    const short = payFleet(fleet, 'bombard');
    if (short) {
      refuse('bombard', short);
      continue;
    }
    // Written with the course, the salvo rides it: the order set is the fleet's own move entry, so
    // the shot leaves the tubes the moment the hulls arrive (see step 4b of `resolveTurn`).
    const course = pending.move.find((entry) => entry.fleet === fleet.id && entry.to === target.id);
    if (course) course.salvo = target.id;
    pending.bombard.push({ fleet: fleet.id, system: target.id });
  }
  // The ground's own orders: a unit is put into a stance for the turn, paid by its colony's action. The
  // stance is cleared when the turn ends, so it is an order, not a permanent upgrade (2026-12-01).
  for (const item of Array.isArray(orders.ground) ? orders.ground : []) {
    const system = systemOf(state, item?.system);
    if (!system || system.owner !== seatId || !system.colony) continue;
    const index = Number(item?.index);
    const unit = Number.isInteger(index) ? (system.ground ?? [])[index] : null;
    if (!unit) continue;
    const known = (GROUND[unit.key]?.skills ?? []).some((skill) => skill.id === item.skill);
    if (!known || !GROUND_STANCES[item.skill]) continue;
    if (!pay('colony', system.id, ACTION_COSTS.ground.ap)) {
      refuse('ground', `${system.name} has already acted this turn.`);
      continue;
    }
    pending.ground.push({ system: system.id, index, skill: item.skill });
  }
  // A refit is bought out of science, one step of one class's path at a time: the class has to
  // exist in the yard's reach (era) and the bank has to hold the price.
  for (const item of Array.isArray(orders.refit) ? orders.refit : []) {
    const type = String(item?.type ?? '');
    if (!SHIPS[type] || (SHIPS[type].era ?? 0) > (seat.era ?? 0)) continue;
    const problem = refitProblem(state, seat.id, type);
    if (problem) continue;
    const next = nextRefit(type, tierFor(state, seatId, type));
    if (!next) continue;
    if (!pay('empire', seat.id, ACTION_COSTS.refit.ap)) {
      refuse('refit', 'the empire has already acted this turn.');
      continue;
    }
    pending.refit.push({ type, index: next.index, cost: next.cost, label: next.label });
  }
  // A peacetime course: where the fleet should sit in this sector, in three dimensions.
  for (const item of Array.isArray(orders.station) ? orders.station : []) {
    if (stationProblem(state, seatId, item)) continue;
    const fleet = state.fleets.find((entry) => entry.id === item.fleet);
    if (!fleet) continue;
    if (courses.has(fleet.id)) {
      refuse('station', `the fleet at ${labelOf(fleet)} already has a course this turn.`);
      continue;
    }
    const short = payFleet(fleet, 'station');
    if (short) {
      refuse('station', short);
      continue;
    }
    courses.add(fleet.id);
    pending.station.push({ fleet: item.fleet, to: { x: Number(item.to.x), y: Number(item.to.y ?? 0), z: Number(item.to.z) } });
  }
  state.pending[seatId] = pending;
  return { ok: true, pending, refused };
}

export const hasOrders = (state, seatId) => Boolean(state.pending?.[seatId]);

/** Apply one seat's queued orders to the state being resolved. */
export function applyOrders(state, seatId, orders) {
  const seat = seatOf(state, seatId);
  if (!seat?.alive) return;
  for (const cancel of orders.cancel ?? []) {
    const system = systemOf(state, cancel.system);
    if (!system?.colony || system.owner !== seatId) continue;
    const [removed] = system.colony.queue.splice(cancel.index, 1);
    if (removed) say(state, seatId, `${system.name}: ${removed.label} cancelled.`);
  }
  for (const build of orders.build ?? []) {
    const system = systemOf(state, build.system);
    if (!system?.colony || system.owner !== seatId) continue;
    if (system.colony.queue.length >= 3) continue;
    system.colony.queue.push({
      kind: build.kind, key: build.key, label: build.label, cost: build.cost,
      ore: build.ore ?? 0, progress: 0, started: state.turn,
    });
    say(state, seatId, `${system.name}: ${build.label} laid down at ${build.cost} alloys and ${build.ore ?? 0} metals.`);
  }
  if (orders.advance) {
    const check = canAdvance(state, seatId);
    if (check.ok) {
      seat.stock.science -= check.next.cost;
      seat.era += 1;
      say(state, seatId, `${seat.name} enters the ${check.next.name} era — ${check.next.blurb}`);
      // A new age opens a yard: one colony ship arrives almost finished.
      const yard = state.systems.find((system) => system.owner === seatId && system.colony && hasShipyard(system));
      if (yard && yard.colony.queue.length < 3) {
        yard.colony.queue.push({
          kind: 'ship', key: 'colony', label: SHIPS.colony.label, cost: SHIPS.colony.cost,
          ore: SHIPS.colony.ore ?? 0, progress: SHIPS.colony.cost - 1, started: state.turn,
        });
      }
    }
  }
  for (const refit of orders.refit ?? []) {
    if (!SHIPS[refit.type] || (SHIPS[refit.type].era ?? 0) > (seat.era ?? 0)) continue;
    const next = nextRefit(refit.type, tierFor(state, seatId, refit.type));
    if (!next || (seat.stock?.science ?? 0) < next.cost) continue;
    seat.stock.science -= next.cost;
    state.dev = state.dev ?? {};
    state.dev[seatId] = state.dev[seatId] ?? {};
    state.dev[seatId][refit.type] = tierFor(state, seatId, refit.type) + 1;
    say(state, seatId, `${SHIPS[refit.type].label}: ${next.label} fitted — ${next.desc}`);
  }
  for (const course of orders.station ?? []) {
    if (stationProblem(state, seatId, course)) continue;
    const fleet = state.fleets.find((entry) => entry.id === course.fleet);
    if (!fleet) continue;
    const turns = stationTurns(fleet.station, course.to);
    fleet.stationMove = { to: course.to, left: turns, total: turns };
    say(state, seatId, `A course is laid in ${systemOf(state, fleet.system)?.name ?? 'the sector'} — ${turns} turn${turns === 1 ? '' : 's'} of flight.`);
  }
  for (const order of orders.move ?? []) {
    if (orderProblem(state, seatId, order)) continue;
    const fleet = state.fleets.find((entry) => entry.id === order.fleet);
    const path = findPath(state, fleet.system, order.to);
    if (!path) continue;
    const costs = path.steps.map((step) => Math.max(1, Math.round(step.cost ?? 1)));
    fleet.move = {
      path: path.path, steps: path.steps, leg: 0, left: costs[0] ?? 1, costEach: costs,
      to: order.to, from: fleet.system, turns: path.cost, departed: state.turn,
      salvo: order.salvo ?? null,
    };
    const way = path.relay ? ' by relay' : '';
    say(state, seatId, `${fleet.ships.length} hull${fleet.ships.length === 1 ? '' : 's'} leave${fleet.ships.length === 1 ? 's' : ''} ${systemOf(state, fleet.system)?.name} for ${systemOf(state, order.to)?.name}${way}.`);
  }
  for (const order of orders.colonize ?? []) {
    const fleet = state.fleets.find((entry) => entry.id === order.fleet);
    if (!fleet || fleet.seat !== seatId) continue;
    const system = systemOf(state, fleet.system);
    if (!system || system.owner !== null || !PLANET_TYPES[system.type]?.habit) continue;
    const shipIndex = fleet.ships.findIndex((ship) => SHIPS[ship.type]?.colonizer);
    if (shipIndex < 0) continue;
    fleet.ships.splice(shipIndex, 1);
    system.owner = seatId;
    system.colony = { pop: 2, progress: 0, queue: [] };
    // The hull is not thrown away where it lands: it is **broken up**, and the materials it was
    // made of are the seat's main base. So the base is laid down already paid for — its price is
    // the colony ship's own — and the landing turn's production raises it in the same resolution
    // (its metals are the hull's, not the bank's, hence `ore: 0` on the item).
    const base = BUILDINGS.mainbase;
    system.colony.queue.push({
      kind: 'building', key: 'mainbase', label: base.label, cost: base.cost, ore: 0,
      progress: base.cost, started: state.turn, from: SHIPS.colony.label,
    });
    say(state, seatId, `${system.name} is settled — the colony ship is broken up for the main base: ${base.cost} alloys of work and ${base.ore} metals.`);
    if (!fleet.ships.length) state.fleets = state.fleets.filter((entry) => entry.id !== fleet.id);
  }
}

/**
 * What this captain is trying to do — the game made completable (the owner, 2026-12-01: *"make the game
 * completable starting with 1 colony ship and making your way through the game achieving goals and
 * objectives of winning aka total destruction"*). The list is the opening order's own path: land the
 * hull, get a mine up, reach Industry, hold three worlds, raise a shield, field an army — and win by
 * being the last civilisation standing. Every item is measured off the state, so the console can print
 * progress rather than promise it.
 */
export function goalsOf(state, seatId) {
  const seat = seatOf(state, seatId);
  const mine = state.systems.filter((system) => system.owner === seatId && system.colony);
  const base = mainBaseOf(state, seatId);
  const rivals = state.seats.filter((entry) => entry.id !== seatId && entry.alive !== false);
  const built = (key) => mine.some((system) => (system.buildings ?? []).includes(key));
  const army = mine.reduce((sum, system) => sum + (system.ground ?? []).length, 0);
  const killed = rivals.filter((entry) => !entry.alive).length;
  return [
    {
      key: 'settle', label: 'Found the main base', done: Boolean(base),
      note: base ? base.name : 'Land the colony ship on a world.',
    },
    {
      key: 'mine', label: 'Raise an alloy mine', done: built('mine') || built('steel'),
      note: 'The mine is what pays for everything after it.',
    },
    {
      key: 'industry', label: 'Reach the Industry era', done: (seat?.era ?? 0) >= 1,
      note: 'Advance at the main base: 120 science and the milestones.',
    },
    {
      key: 'holdings', label: 'Hold three worlds', done: mine.length >= 3,
      have: mine.length, want: 3, note: 'One hull, one world: colony ships are the only door.',
    },
    {
      key: 'shield', label: 'Raise a shield generator', done: built('shieldgen'),
      note: 'A shield is what stops a bombardment from reaching the ground.',
    },
    {
      key: 'army', label: 'Field a ground unit', done: army > 0, have: army, want: 1,
      note: 'The ground answers a fleet overhead; tanks and bombers answer it harder.',
    },
    {
      key: 'victory', label: 'Destroy every rival', done: rivals.length > 0 && killed >= rivals.length,
      have: killed, want: rivals.length, note: 'The last civilisation standing wins the galaxy.',
    },
  ];
}

/**
 * A world changes hands. Used by the instant path and by a tactical battle's outcome, so
 * the political result of a fight is written in exactly one place.
 */
export function claimSystem(state, system, seatId) {
  const previous = system.owner !== null ? seatOf(state, system.owner) : null;
  system.owner = seatId;
  if (system.colony) {
    system.colony.pop = Math.max(1, Math.floor(system.colony.pop / 2));
    system.colony.queue = [];
    system.buildings = system.buildings.slice(0, 1);
  }
  if (system.home !== null && system.home !== seatId) {
    const raided = seatOf(state, system.home);
    if (raided) {
      // A homeworld is a loss, not a death: a civilization dies when it holds **nothing**.
      say(state, seatId, `${system.name} falls — ${raided.name}'s homeworld is taken.`);
      eliminateDone(state);
      return;
    }
  }
  say(state, seatId, previous ? `${system.name} is taken from ${previous.name}.` : `${system.name} is claimed.`);
  eliminateDone(state);
}

/**
 * Write a fought battle back onto the map: the hulls that survived, and the world if it
 * fell. `survivors` is `battleOutcome()` from `tactical-rules.js` — `{ seat: [{type,hp}] }`
 * — so this file needs no opinion about how the fight was played.
 */
export function applyBattleOutcome(state, battle, survivors) {
  const system = systemOf(state, battle.system);
  if (!system) return;
  // Only the hull types that were actually in this fight are written back: a miner or a
  // transport parked in the same system is not in the battle and must keep its cargo. A
  // battle that carries no manifest (a test stub) falls back to matching by type.
  const known = Array.isArray(battle.ships) && battle.ships.length > 0;
  const fought = new Set((battle.ships ?? []).filter((ship) => ship.type !== 'militia').map((ship) => ship.type));
  for (const seat of battle.seats) {
    const fleets = state.fleets.filter((fleet) => fleet.system === battle.system && fleet.seat === seat);
    const remaining = (survivors?.[seat] ?? []).map((ship) => ({ ...ship }));
    for (const fleet of fleets) {
      const keep = [];
      for (const ship of fleet.ships) {
        if (known && !fought.has(ship.type)) {
          keep.push(ship);
          continue;
        }
        const index = remaining.findIndex((other) => other.type === ship.type);
        if (index < 0) continue;
        const [hit] = remaining.splice(index, 1);
        // A survivor keeps everything it was carrying: the fight costs hull, not cargo.
        keep.push({ ...ship, hp: hit.hp });
      }
      fleet.ships = keep;
      fleet.move = null;
    }
    if (remaining.length) {
      let host = fleets[0];
      if (!host) {
        host = { id: `f${state.nextFleet++}`, seat, system: battle.system, ships: [], move: null };
        state.fleets.push(host);
      }
      host.ships.push(...remaining);
    }
  }
  state.fleets = state.fleets.filter((fleet) => fleet.ships.length);
  const [attacker, defender] = battle.seats;
  if (battle.winner === attacker) claimSystem(state, system, attacker);
  else say(state, defender, `${system.name} holds — the attack is broken.`);
}

/**
 * The militia a colony raises for its owner: a battery sized by the world and the people
 * on it. A homeworld (size 5, pop 4) raises 43, which is more than two corvettes can
 * out-fight — taking a capital is a fleet job, not a raid.
 */
export const militiaOf = (system) => (system?.colony ? 10 + system.size * 5 + system.colony.pop * 2 : 0);

/**
 * **Bombardment**: what a fleet overhead can do to a colony, and what the colony does back.
 *
 * The owner asked for the ground to matter (2026-12-01): *"colonies should have shield health to
 * protect the sector against ship bombardments, it regens, and can use a skill to divert power to
 * it"*. So a bombardment meets the **colony shield** first, then the ground army, then the people and
 * the works; and every shot is answered by `groundDefence` plus the militia, which chews into the
 * hulls that fired. A colony whose population is bombed away is gone — the world is left unclaimed,
 * which is what makes a bombardment a way to win rather than a way to annoy.
 *
 * Returns a summary for the log and for the tests; the state is mutated, exactly as the rest of
 * `applyOrders` does.
 */
export function bombard(state, seatId, fleet, system) {
  const ships = fleet.ships.filter((ship) => isCombatHull(ship.type));
  if (!ships.length || !system?.colony) return null;
  // The mark the battle step reads: a world under a salvo is not also a tactical board this turn.
  system.bombarded = seatId;
  // A bomber on the ground flies its sortie *before* the salvo lands, so the shot is already thinner.
  const fired = Math.round(ships.reduce((sum, ship) => sum + (SHIPS[ship.type]?.attack ?? 0), 0) * stanceDenial(system));
  const power = fired;
  const max = colonyShieldMax(system);
  const held = colonyShieldOf(system);
  const soaked = Math.min(held, power);
  system.shield = held - soaked;
  let left = power - soaked;
  const summary = { system: system.id, owner: system.owner, power, soaked, ground: 0, people: 0, returnFire: 0, razed: false, hullsLost: 0 };

  // The shield is what stands between a fleet and the ground; while it holds, the ground is untouched.
  if (soaked) say(state, seatId, `${system.name}: the colony shield takes ${soaked} of ${power} — ${system.shield}/${max} still up.`);

  // Then the army, cheapest first: a bombardment kills the units that are in the way, and a screening
  // unit turns part of the salvo aside before it lands.
  const ground = system.ground ?? [];
  const screen = stanceSoak(system);
  while (left > 0 && ground.length) {
    const order = ground.map((unit, index) => ({ unit, index, hp: GROUND[unit.key]?.hp ?? 1 })).sort((a, b) => a.hp - b.hp);
    const target = order[0];
    const bite = Math.min(target.unit.hp ?? target.hp, Math.round(left * screen));
    target.unit.hp = (target.unit.hp ?? target.hp) - bite;
    left -= bite;
    summary.ground += bite;
    if (target.unit.hp <= 0) {
      ground.splice(target.index, 1);
      say(state, seatId, `${system.name}: a ${GROUND[target.unit.key]?.label ?? 'unit'} is destroyed on the ground.`);
    }
  }
  system.ground = ground;

  // What is left falls on the people, and then on the works.
  if (left > 0) {
    const killed = Math.min(system.colony.pop, Math.ceil(left / 12));
    system.colony.pop -= killed;
    summary.people = killed;
    left -= killed * 12;
    if (killed) say(state, seatId, `${system.name}: the bombardment kills ${killed} population.`);
  }
  if (left > 0) {
    const works = system.buildings.filter((key) => key !== 'mainbase');
    if (works.length) {
      const lost = works[works.length - 1];
      system.buildings = system.buildings.filter((key) => key !== lost);
      system.colony.queue = [];
      say(state, seatId, `${system.name}: ${BUILDINGS[lost]?.label ?? lost} is bombed out.`);
    }
  }

  // The ground fires back at the ships that are firing at it.
  const defence = groundDefence(system) + militiaOf(system);
  if (defence > 0) {
    let hurts = defence;
    summary.returnFire = defence;
    while (hurts > 0 && fleet.ships.length) {
      const target = fleet.ships.reduce((a, b) => ((a.hp ?? 0) <= (b.hp ?? 0) ? a : b));
      const bite = Math.min(target.hp ?? 0, hurts);
      target.hp = (target.hp ?? 0) - bite;
      hurts -= bite;
      if (target.hp <= 0) {
        fleet.ships.splice(fleet.ships.indexOf(target), 1);
        summary.hullsLost += 1;
        say(state, seatId, `${system.name}: the ground’s fire takes a ${SHIPS[target.type]?.label ?? 'hull'} out of orbit.`);
      }
    }
    say(state, seatId, `${system.name}: the ground answers with ${defence} — ${summary.hullsLost} hull${summary.hullsLost === 1 ? '' : 's'} lost.`);
  }

  // A colony with nobody left is a dead colony: the world is unclaimed and the sector is empty.
  if (system.colony.pop <= 0) {
    const razed = seatOf(state, system.owner);
    summary.razed = true;
    system.colony = null;
    system.ground = [];
    system.buildings = [];
    system.shield = 0;
    system.owner = null;
    say(state, seatId, `${system.name} is bombed flat — ${razed?.name ?? 'its colony'} holds nothing there any more.`);
    eliminateDone(state);
  }
  if (!fleet.ships.length) state.fleets = state.fleets.filter((entry) => entry.id !== fleet.id);
  return summary;
}

/**
 * One battle in one system, resolved in rounds.
 *
 * Both sides fire at once with the attack their living hulls carry; the defender adds
 * the colony's militia, which soaks damage before hulls do. Damage kills the cheapest
 * hull first, so a screen of corvettes dies before the cruiser behind them. Eight rounds
 * at most; whoever still has hulls holds the star. The fleets are mutated in place.
 */
export function resolveBattle(rng, attackers, defenders, militia = 0) {
  const report = { rounds: 0, attackerLost: 0, defenderLost: 0, militiaLeft: militia };
  const live = (fleets) => fleets.flatMap((fleet) => fleet.ships.map((ship) => ({ fleet, ship })));
  const attackOf = (fleets) => fleets.reduce((sum, fleet) => sum + fleet.ships.reduce((s, ship) => s + (SHIPS[ship.type]?.attack ?? 0), 0), 0);
  const countOf = (fleets) => fleets.reduce((sum, fleet) => sum + fleet.ships.length, 0);
  let militiaLeft = militia;
  const prune = (fleets) => fleets.filter((fleet) => fleet.ships.length);

  const before = countOf(attackers);
  const beforeDefenders = countOf(defenders);
  const sides = [
    { fleets: attackers.slice(), isDefender: false },
    { fleets: defenders.slice(), isDefender: true },
  ];
  // A side is still in the fight while it has hulls — or, for the defender, while its
  // colony batteries can still fire.
  const standing = (side) => side.fleets.length > 0 || (side.isDefender && militiaLeft > 0);

  for (let round = 0; round < 8; round += 1) {
    if (!standing(sides[0]) || !standing(sides[1])) break;
    report.rounds += 1;
    const volley = [
      attackOf(sides[0].fleets),
      attackOf(sides[1].fleets) + (sides[1].isDefender ? militiaLeft : 0),
    ];
    for (let i = 0; i < 2; i += 1) {
      const target = sides[1 - i];
      let damage = volley[i] + rng.next() * Math.max(1, Math.round(volley[i] * 0.1));
      const order = live(target.fleets).sort((a, b) => a.ship.hp - b.ship.hp
        || (SHIPS[a.ship.type]?.cost ?? 0) - (SHIPS[b.ship.type]?.cost ?? 0));
      for (const entry of order) {
        if (damage <= 0) break;
        const take = Math.min(damage, entry.ship.hp);
        entry.ship.hp -= take;
        damage -= take;
        if (entry.ship.hp <= 0) entry.fleet.ships = entry.fleet.ships.filter((ship) => ship !== entry.ship);
      }
      if (target.isDefender && damage > 0 && militiaLeft > 0) {
        // The batteries are spent soaking, not healed: a gun that fired is a gun gone.
        const soak = Math.min(militiaLeft, damage);
        militiaLeft -= soak;
        damage -= soak;
      }
      target.fleets = prune(target.fleets);
    }
  }

  const attackerAlive = sides[0].fleets.length > 0;
  const defenderAlive = sides[1].fleets.length > 0 || militiaLeft > 0;
  report.attackerLost = before - countOf(attackers);
  report.defenderLost = beforeDefenders - countOf(defenders);
  report.militiaLeft = militiaLeft;
  return {
    attackerWins: attackerAlive && !defenderAlive,
    defenceHolds: !attackerAlive && defenderAlive,
    militiaLeft,
    report,
  };
}

/* ------------------------------------------------------------ turn engine -- */

const clone = (value) => JSON.parse(JSON.stringify(value));

/**
 * The metals loop, once a turn. A **yard** takes what the seat's transports land there; a
 * **miner** cuts its belt into its own hold; and a **transport** loads from the seat's own
 * miners in the same system. A miner never lands its own ore — only a transport can — so a
 * distant belt is worth nothing until the haulers reach it, which is what makes the
 * transport a unit and not an ornament.
 */
function runIndustry(state) {
  for (const system of state.systems) {
    const parked = state.fleets.filter((fleet) => fleet.system === system.id && !fleet.move
      && fleet.ships.length && seatOf(state, fleet.seat)?.alive);
    if (!parked.length) continue;
    if (hasShipyard(system)) {
      for (const fleet of parked) {
        const seat = seatOf(state, fleet.seat);
        if (system.owner !== fleet.seat) continue; // a yard takes its owner's ore, not a visitor's
        let landed = 0;
        for (const ship of fleet.ships) {
          if (!SHIPS[ship.type]?.capacity) continue;
          landed += Math.max(0, Math.round(ship.cargo ?? 0));
          ship.cargo = 0;
        }
        if (landed) seat.stock.metals = Math.max(0, Math.round(seat.stock.metals ?? 0)) + landed;
      }
    }
    for (const fleet of parked) {
      for (const ship of fleet.ships) {
        const type = SHIPS[ship.type];
        if (!type?.hold) continue;
        const space = type.hold - Math.max(0, Math.round(ship.cargo ?? 0));
        const cut = Math.min(space, miningYield(system));
        if (cut > 0) ship.cargo = Math.max(0, Math.round(ship.cargo ?? 0)) + cut;
      }
    }
    for (const fleet of parked) {
      for (const ship of fleet.ships) {
        const type = SHIPS[ship.type];
        if (!type?.capacity) continue;
        let space = type.capacity - Math.max(0, Math.round(ship.cargo ?? 0));
        if (space <= 0) continue;
        for (const other of parked) {
          if (other.seat !== fleet.seat) continue;
          for (const miner of other.ships) {
            if (!SHIPS[miner.type]?.hold) continue;
            const load = Math.min(space, Math.max(0, Math.round(miner.cargo ?? 0)));
            if (load <= 0) continue;
            miner.cargo = Math.max(0, Math.round(miner.cargo ?? 0)) - load;
            ship.cargo = Math.max(0, Math.round(ship.cargo ?? 0)) + load;
            space -= load;
            if (space <= 0) break;
          }
          if (space <= 0) break;
        }
      }
    }
  }
}

/**
 * Put a finished queue item into the world: a building stands on its world, or a hull leaves the
 * yard and joins (or forms) the fleet parked there. Split out of the production step so the one
 * rule about what a finished item *becomes* has one home — and one call site the tests can use.
 */
export function completeBuild(state, seat, system, item) {
  if (item.kind === 'building') {
    system.buildings.push(item.key);
    // A generator is a shield, not just a number: a colony that raises one gets the whole bubble at once.
    if (item.key === 'shieldgen') system.shield = colonyShieldMax(system);
    say(state, seat.id, `${system.name}: ${BUILDINGS[item.key]?.label ?? item.key} is online.`);
    return;
  }
  if (item.kind === 'unit') {
    const unit = GROUND[item.key];
    system.ground = [...(system.ground ?? []), { key: item.key, hp: unit?.hp ?? 1 }];
    say(state, seat.id, `${system.name}: a ${unit?.label ?? item.key} rolls off the line.`);
    return;
  }
  const ship = SHIPS[item.key];
  let yard = state.fleets.find((entry) => entry.seat === seat.id && entry.system === system.id && !entry.move);
  if (!yard) {
    yard = { id: `f${state.nextFleet++}`, seat: seat.id, system: system.id, ships: [], move: null };
    state.fleets.push(yard);
  }
  const carries = (ship.hold ?? ship.capacity ?? 0) > 0;
  yard.ships.push(carries ? { type: item.key, hp: ship.hull, cargo: 0 } : { type: item.key, hp: ship.hull });
  say(state, seat.id, `${system.name}: ${ship.label} leaves the yard.`);
}

/**
 * One turn, in a fixed order — this is the whole game clock:
 *
 * 1. the orders the captains queued (builds, cancellations, era advances, fleet moves);
 * 2. production and growth: alloys fill the front of each queue, population grows;
 * 3. industry: a yard takes the ore transports land, miners cut their belts, haulers load;
 * 4. fleets sail one leg of their route (relay jumps included);
 * 5. battles in every system that holds two flags, with a colony's militia on the ground;
 * 6. the rivals make their own decisions for the next turn;
 * 7. victory is checked and the turn counter advances.
 *
 * The sheet is cleared for every seat on the way through, which is also what refills every
 * action pool: a hull, a colony and the empire each start the new turn whole, and the turn
 * only got here because every living human seat had ended theirs (`ready`).
 */
export function resolveTurn(state, { aiFor = null } = {}) {
  const next = clone(state);
  const rng = makeRng(next.seed * 31 + next.turn * 9973);
  // Encounters are this turn's news: the previous list has already been played out.
  next.encounters = [];
  // A salvo is one turn's business: the mark that keeps a bombarded world off the tactical board is
  // cleared here, so the same world can be fought over next turn.
  for (const system of next.systems) system.bombarded = null;
  // The sheet is cleared as it is applied, so the flags that act *during* the turn are read first.
  const diverting = new Set();
  // A salvo lands **after the fleets sail** (step 4b): a captain may write "fly there and bombard" in
  // one turn, which is the only way to answer a colony before its militia drags him onto a board.
  const salvos = [];
  for (const seat of next.seats) {
    if (!seat.alive) continue;
    const orders = next.pending?.[seat.id];
    if (orders) {
      if (orders.divert) diverting.add(seat.id);
      for (const order of orders.bombard ?? []) salvos.push({ seat: seat.id, ...order });
        // Ground stances apply for this turn only: every unit starts the new turn as it was, undug.
        for (const system of next.systems) for (const unit of system.ground ?? []) unit.stance = null;
        for (const order of orders.ground ?? []) {
          const system = systemOf(next, order.system);
          const unit = system?.ground?.[order.index];
          if (unit && GROUND_STANCES[order.skill]) unit.stance = order.skill;
        }
      applyOrders(next, seat.id, orders);
    }
    next.pending[seat.id] = blankPending();
    next.ready[seat.id] = false;
  }

  // 2 — production, queues, population.
  for (const seat of next.seats) {
    if (!seat.alive) continue;
    const yields = seatYields(next, seat.id);
    seat.stock.energy += yields.net.energy;
    seat.stock.alloys += yields.net.alloys;
    seat.stock.science += yields.net.science;
    if (seat.stock.energy < 0) {
      const shortfall = -seat.stock.energy;
      seat.stock.energy = 0;
      const sacrifice = next.fleets.filter((fleet) => fleet.seat === seat.id && fleet.ships.length).at(-1);
      if (sacrifice) {
        sacrifice.ships.pop();
        say(next, seat.id, `${seat.name} cannot pay the fleet — a hull is mothballed (${shortfall} energy short).`);
      }
    }
    for (const system of next.systems) {
      if (system.owner !== seat.id || !system.colony) continue;
      const cap = popCap(system);
      if (system.colony.pop < cap && next.turn % 2 === 0) system.colony.pop += 1;
      // The colony shield regrows every turn, and a captain who spent the empire's action on
      // `divert` doubles that regrowth for the turn (the owner, 2026-12-01).
      const shieldMax = colonyShieldMax(system);
      if (shieldMax) {
        const rate = diverting.has(seat.id) ? COLONY_SHIELD.divert : COLONY_SHIELD.regen;
        system.shield = Math.min(shieldMax, colonyShieldOf(system) + Math.max(1, Math.round(shieldMax * rate)));
      }
      const queue = system.colony.queue;
      if (!queue.length) continue;
      const item = queue[0];
      const output = systemYield(system).alloys + 4;
      item.progress = (item.progress ?? 0) + output;
      if (item.progress < item.cost) continue;
      // Alloys are the work; metals are the material. A hull or a base waits at the head
      // of the queue until a transport has landed what it needs at a yard.
      const ore = Math.max(0, Math.round(item.ore ?? 0));
      const banked = Math.max(0, Math.round(seat.stock.metals ?? 0));
      if (banked < ore) {
        item.progress = item.cost;
        if (!item.blocked) {
          item.blocked = true;
          say(next, seat.id, `${system.name}: ${item.label} waits for ${ore - banked} more metals — land ore at a yard.`);
        }
        continue;
      }
      item.blocked = false;
      seat.stock.metals = banked - ore;
      queue.shift();
      completeBuild(next, seat, system, item);
    }
  }

  // 3 — industry: ore is landed at yards, cut from belts, and loaded into transports.
  runIndustry(next);

  // 4 — fleets sail, and the ones already in a sector fly their own course about it.
  const arrivals = [];
  for (const fleet of next.fleets) {
    if (!fleet.move) continue;
    fleet.move.left -= 1;
    if (fleet.move.left > 0) continue;
    fleet.move.leg += 1;
    fleet.system = fleet.move.path[fleet.move.leg];
    if (fleet.move.leg >= fleet.move.path.length - 1) {
      // A salvo written with the course lands on arrival, before the battle step can open a board.
      if (fleet.move.salvo && fleet.move.salvo === fleet.system) arrivals.push({ seat: fleet.seat, fleet: fleet.id });
      fleet.move = null;
    } else fleet.move.left = Math.max(1, fleet.move.costEach?.[fleet.move.leg] ?? 1);
  }
  flyStations(next);

  // 4b — the salvos: every bombarding fleet that is over its target now hits the ground. A world under
  // a salvo is marked, so the battle step below does not also open a board over it.
  for (const salvo of [...salvos, ...arrivals]) {
    const fleet = next.fleets.find((entry) => entry.id === salvo.fleet);
    if (!fleet || fleet.seat !== salvo.seat) continue;
    const world = systemOf(next, fleet.system);
    if (!world?.colony || world.owner === null || world.owner === salvo.seat) continue;
    bombard(next, salvo.seat, fleet, world);
  }

  // 5 — battles.
  for (const system of next.systems) {
    const present = fleetsAt(next, system.id);
    // Only hulls that fight fly a flag: a parked miner or hauler neither starts a battle
    // nor keeps one standing after the warships are gone.
    const fighting = present.filter((fleet) => fleet.ships.some((ship) => isCombatHull(ship.type)));
    const flags = [...new Set(fighting.map((fleet) => fleet.seat))];
    const intruder = system.owner !== null ? flags.find((seat) => seat !== system.owner) : null;
    // A salvo already fired at this world this turn *is* the meeting: the captain who wrote
    // `bombard` chose the ground over the board, so no tactical battle is opened here (2026-12-01).
    if (system.bombarded) continue;
    if (flags.length < 2 && !(intruder !== null && system.colony)) continue;
    const bySeat = new Map();
    for (const fleet of present) {
      if (!bySeat.has(fleet.seat)) bySeat.set(fleet.seat, []);
      bySeat.get(fleet.seat).push(fleet);
    }
    const defenderSeat = system.owner !== null ? system.owner : flags[0];
    const attackerSeat = flags.find((seat) => seat !== defenderSeat);
    if (attackerSeat === undefined) continue;
    const defenders = bySeat.get(defenderSeat) ?? [];
    const attackers = bySeat.get(attackerSeat) ?? [];

    // A captain at the table fights this one by hand: the meeting is queued as a battle
    // the server will open, and nothing is decided until it is played out.
    if (seatOf(next, attackerSeat)?.human || seatOf(next, defenderSeat)?.human) {
      next.encounters.push({
        system: system.id,
        systemName: system.name,
        attacker: attackerSeat,
        defender: defenderSeat,
        militia: system.owner === defenderSeat ? militiaOf(system) : 0,
      });
      say(next, null, `Contact at ${system.name} — the fleets are in the same space.`);
      continue;
    }

    const battle = resolveBattle(rng, attackers, defenders, system.owner === defenderSeat ? militiaOf(system) : 0);
    const total = attackers.reduce((sum, fleet) => sum + fleet.ships.length, 0) + defenders.reduce((sum, fleet) => sum + fleet.ships.length, 0);
    say(next, null, `Battle at ${system.name}: ${total} hulls over ${battle.report.rounds} round(s), ${battle.report.attackerLost + battle.report.defenderLost} lost.`);
    if (battle.attackerWins) claimSystem(next, system, attackerSeat);
    else if (battle.defenceHolds) say(next, defenderSeat, `${system.name} holds — the attack is broken.`);
    next.fleets = next.fleets.filter((fleet) => fleet.ships.length);
  }

  // 6 — the rivals think about the next turn.
  for (const seat of next.seats) {
    if (!seat.alive || seat.human) continue;
    const orders = aiFor ? aiFor(next, seat.id, rng) : aiOrders(next, seat.id, rng);
    if (orders) queueOrders(next, seat.id, orders);
  }

  // 7 — victory and the clock.
  const winner = victoryCheck(next);
  if (winner !== null) {
    next.winner = winner;
    next.wonOn = next.turn;
    say(next, winner, `${seatOf(next, winner)?.name ?? 'A seat'} wins the galaxy on turn ${next.turn}.`);
  }
  next.turn += 1;
  return next;
}

/* --------------------------------------------------------------- victory -- */

/**
 * A seat is out when it holds **no world at all** *and* has no colony ship left to found one:
 * one lost homeworld is a bad turn, not the end, and a captain still holding a colony ship in
 * orbit has a base ahead of them. Hulls in the void are not a civilization either — a captain
 * with ships and no way to land them is already lost.
 */
export function eliminateDone(state) {
  for (const seat of state.seats) {
    if (!seat.alive) continue;
    const held = state.systems.filter((system) => system.owner === seat.id).length;
    if (held > 0) continue;
    const canStillLand = state.fleets
      .filter((fleet) => fleet.seat === seat.id)
      .some((fleet) => fleet.ships.some((ship) => SHIPS[ship.type]?.colonizer));
    if (canStillLand) continue;
    seat.alive = false;
    say(state, seat.id, `${seat.name}'s last world is gone — the civilization is ended.`);
  }
}

/**
 * Victory is **one civilization left standing**: every rival must be wiped off the map, not
 * merely pushed off its homeworld. The owner's rule (2026-11-30): a player wins by completely
 * destroying the civilization of every player but one, and the game takes up to four players.
 */
export function victoryCheck(state) {
  eliminateDone(state);
  const alive = state.seats.filter((seat) => seat.alive);
  if (state.seats.length > 1 && alive.length === 1) return alive[0].id;
  return null;
}

/** How strong a seat looks from outside: what an enemy may be shown. */
export function seatStrength(state, seatId) {
  const fleets = state.fleets.filter((fleet) => fleet.seat === seatId);
  const hulls = fleets.reduce((sum, fleet) => sum + fleet.ships.length, 0);
  const attack = fleets.reduce((sum, fleet) => sum + fleetPower(fleet), 0);
  const systems = state.systems.filter((system) => system.owner === seatId).length;
  return { hulls, attack, systems, fleets: fleets.length };
}

/* --------------------------------------------------------------------- ai -- */

/**
 * A rival that plays the captain's own game with a rival's patience: settle what is
 * empty, keep one yard busy, take a star when its hulls outweigh the militia, and buy
 * the next era whenever the bank allows it.
 */
export function aiOrders(state, seatId, rng = makeRng(1)) {
  const seat = seatOf(state, seatId);
  if (!seat?.alive) return null;
  const orders = { build: [], move: [], colonize: [], advance: false, cancel: [] };
  const mine = state.systems.filter((system) => system.owner === seatId && system.colony);
  // Before there is a world there is a colony ship: it lands on ground that can hold a base.
  // (The opening is one colony ship, so a rival that skipped this would never have a base.)
  for (const fleet of state.fleets.filter((entry) => entry.seat === seatId && !entry.move)) {
    const here = systemOf(state, fleet.system);
    if (!here) continue;
    // A fleet that *carries* a colony ship lands it — the order spends that one hull and the rest
    // of the fleet stays in orbit, so a hauler that was laid down alongside it is no objection.
    if (!fleet.ships.some((ship) => SHIPS[ship.type]?.colonizer)) continue;
    if (here.owner === null && PLANET_TYPES[here.type]?.habit) {
      orders.colonize.push({ fleet: fleet.id, system: here.id });
      continue;
    }
    const empty = state.systems
      .filter((system) => system.owner === null && PLANET_TYPES[system.type]?.habit && system.id !== here.id)
      .map((system) => ({ system, path: findPath(state, here.id, system.id) }))
      .filter((entry) => entry.path)
      .sort((a, b) => a.path.cost - b.path.cost || a.system.size - b.system.size);
    if (empty[0]) orders.move.push({ fleet: fleet.id, to: empty[0].system.id });
  }
  if (!mine.length) return orders;
  if (canAdvance(state, seatId).ok) orders.advance = true;

  const yard = mine
    .filter((system) => hasShipyard(system))
    .sort((a, b) => (b.size + b.colony.pop) - (a.size + a.colony.pop))[0];
  if (yard && yard.colony.queue.length < 2) {
    const wantsColony = mine.length < 3 && rng.next() < 0.8;
    const hullsOf = (kind) => state.fleets
      .filter((fleet) => fleet.seat === seatId)
      .reduce((sum, fleet) => sum + fleet.ships.filter((ship) => ship.type === kind).length, 0);
    const shortOre = Math.max(0, Math.round(seat.stock.metals ?? 0)) < 40;
    const key = shortOre && hullsOf('miner') < 1 ? 'miner'
      : shortOre && hullsOf('transport') < 1 ? 'transport'
        : wantsColony ? 'colony'
          : seat.era >= 3 ? 'titan' : seat.era >= 2 ? 'dreadnought' : seat.era >= 1 ? 'cruiser' : 'corvette';
    orders.build.push({ system: yard.id, kind: 'ship', key });
  }

  // A colony without a yard is a dead end for hulls: Industry gives it one, so the rival
  // can lay keels there instead of queueing everything at the capital.
  if (seat.era >= 1) {
    const bare = mine.find((system) => !hasShipyard(system) && system.colony.queue.length < 1);
    if (bare) orders.build.push({ system: bare.id, kind: 'building', key: 'shipyard' });
  }

  for (const fleet of state.fleets.filter((entry) => entry.seat === seatId && !entry.move)) {
    const here = systemOf(state, fleet.system);
    if (!here) continue;
    // A colony ship was already spoken for above (it lands, or flies to ground that can hold it).
    if (fleet.ships.some((ship) => SHIPS[ship.type]?.colonizer)) continue;
    if (!fleetPower(fleet)) continue;    // A mining rig, a hauler or a lab is a working hull, not a warship: it stays on
    // station, because sending the belt's only transport to raid a star stops the yard.
    if (fleet.ships.some((ship) => SHIPS[ship.type]?.hold
      || SHIPS[ship.type]?.capacity
      || SHIPS[ship.type]?.science)) continue;
    const targets = state.systems
      .filter((system) => system.id !== here.id)
      .map((system) => {
        const path = findPath(state, here.id, system.id);
        if (!path) return null;
        const defence = system.owner === seatId ? null : militiaOf(system) + fleetsAt(state, system.id)
          .filter((other) => other.seat !== seatId)
          .reduce((sum, other) => sum + fleetPower(other), 0);
        const value = system.owner === null
          ? (PLANET_TYPES[system.type]?.habit ? 40 + system.size * 6 : 0)
          : 30 + system.size * 4 + militiaOf(system);
        return { system, path, defence, value };
      })
      .filter(Boolean)
      .filter((target) => target.defence !== null && target.defence <= fleetPower(fleet) * 1.25)
      .sort((a, b) => (b.value / (b.path.cost + 1)) - (a.value / (a.path.cost + 1)) || a.system.id.localeCompare(b.system.id));
    if (targets[0]) orders.move.push({ fleet: fleet.id, to: targets[0].system.id });
  }
  return orders;
}

/* -------------------------------------------------------------------- view -- */

/**
 * The state as one seat may see it: its own stock, queues and hulls in full, a rival's
 * colony as a name and a flag, and rival fleets as a strength figure rather than a
 * manifest. A war is played on what a captain can see, not on the server's memory.
 */
export function viewFor(state, seatId) {
  const mine = (id) => id === seatId;
  const { encounters, battleQueue, battle, ...rest } = state;
  return {
    ...rest,
    you: seatId,
    seats: state.seats.map((seat) => ({
      ...seat,
      stock: mine(seat.id) ? seat.stock : null,
      era: seat.era,
    })),
    systems: state.systems.map((system) => (system.owner !== null && !mine(system.owner)
      ? {
        ...system,
        colony: system.colony ? { pop: system.colony.pop, queue: [], progress: 0, hidden: true } : null,
        buildings: [],
      }
      : system)),
    fleets: state.fleets.map((fleet) => (mine(fleet.seat)
      ? fleet
      : { id: fleet.id, seat: fleet.seat, system: fleet.system, move: fleet.move, ships: [], strength: fleetPower(fleet), hulls: fleet.ships.length })),
    pending: mine(state.pending?.[seatId] ? seatId : -1) ? { [seatId]: state.pending[seatId] } : {},
    // The action pools of this seat's own resources, spent down by the sheet above: each
    // hull, each colony and the empire has one pool a turn, and every order draws on it.
    actions: actionPools(state, seatId),
    // The path the captain is on, measured off the state: settle, mine, era, holdings, shield, army, win.
    goals: goalsOf(state, seatId),
    ready: Object.fromEntries(state.seats.map((seat) => [seat.id, Boolean(state.ready?.[seat.id])])),
    // A battle is the business of the two captains fighting it, and a WEGO round is secret
    // until both sides seal it: the rival's written orders never leave the server.
    battle: battle && battle.seats?.includes(seatId)
      ? {
        ...battle,
        plans: Object.fromEntries((battle.seats ?? []).map((key) => {
          const plan = battle.plans?.[key] ?? { orders: [], spent: 0 };
          return [key, key === seatId
            ? plan
            : { orders: plan.orders.map(() => ({ kind: 'sealed' })), spent: plan.spent }];
        })),
      }
      : null,
    openEncounters: encounters?.length ?? 0,
  };
}

