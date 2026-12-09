/**
 * The surface mode: a colony of **people** living on the ground the planet map draws.
 *
 * The owner's word (2026-12-04): *"stwórz do gry space empire tryb gry na powierzchni planety"* — the planet is no longer
 * only a place a capital stands on, it is a place a colony has to *live*: settlers who eat and drink, buildings that
 * need staff, seams that need a miner, and skills that make one colonist worth more than another. This module is that
 * mode as arithmetic, in the same spirit as `empire-rules.js` and `surface-resources.js`: the view draws it, the tests
 * hold it, and the turn is one pure function.
 *
 * **A colonist is a person, not a counter.** Every one of them has a role, a rank, a health and a morale that the turn
 * moves; a role carries one **passive** (always on, in the building it works) and one **active** (an order with a
 * cooldown), and at rank 3 the colonist chooses a **specialisation** — one of two branches, each a stronger, narrower
 * version of the role. A settler with no role yet is the raw material: the barracks trains them into one.
 *
 * **A building is a place of work.** It carries its slots (which role, how many), what it yields a turn, what it eats
 * (energy, water) and what it must stand near — water for the purifier, an ore seam for a mine — so the surface's own
 * map is what decides where the colony can grow, exactly as `surface-resources.js` decides where a mine may stand.
 * Staffing is a share: nobody in the slots is half output, the right role is all of it, and a settler in the wrong place
 * is a little more than nothing.
 *
 * Pure: no three.js, no DOM, no clock. `advance` mutates the colony it is given and returns the turn's log, the way the
 * game's own state machine does.
 */

const clamp = (value, low, high) => (value < low ? low : value > high ? high : value);

/** A hash of two integers, so a colony of a given seed is the same colony every time it is founded. */
function hash2(x, y, seed = 0) {
  let h = (x * 374_761_393 + y * 668_265_263 + seed * 2_147_483_647) | 0;
  h = (h ^ (h >>> 13)) * 1_274_126_177;
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296;
}

/* ---------------------------------------------------------------------------------------------- buildings ---- */

/**
 * What the surface mode can raise, and what each one is for.
 *
 * `slots` is the work: which role fills it, how many, and — where a building is *run* by one trade — the whole roster a
 * captain wants there. `yields` is per turn at full staff, before skills; `upkeep` is what it draws each turn (`energy`,
 * `water`); `near` is the ground it must stand on (`water` within the shore reach, `ore` on a seam); `housing` is how
 * many colonists it beds, and `regen` how much health it gives them back a turn.
 *
 * Costs are in the game's own currencies — alloys and the surface's timber — so the mode is built out of the resources
 * the planet already has rather than a second economy bolted beside it.
 */
export const SURFACE_BUILDINGS = Object.freeze({
  mainbase: {
    label: 'Main base',
    cost: 0, wood: 0,
    housing: 6, regen: 1,
    slots: [{ role: 'engineer', count: 1 }],
    yields: { energy: 2 },
    desc: 'The colony ship, unfolded: six beds, a workshop and the seat of the colony. It can train a settler if no barracks stands yet.',
    trains: true,
  },
  barracks: {
    label: 'Barracks',
    cost: 30, wood: 10,
    housing: 6, regen: 2,
    slots: [{ role: 'medic', count: 1 }, { role: 'guard', count: 2 }],
    yields: {},
    desc: 'Beds, a sick bay and a yard: +6 housing, colonists heal 2 a turn here, a settler can be trained into any role, and the guards it beds are the colony’s garrison.',
    trains: true,
  },
  hydro: {
    label: 'Hydroponic farm',
    cost: 25, wood: 6,
    slots: [{ role: 'botanist', count: 2 }],
    yields: { food: 6 },
    upkeep: { water: 1, energy: 1 },
    desc: 'Lamps and racks: 6 food a turn, for 1 water and 1 energy. A botanist runs it; two run it properly.',
  },
  purifier: {
    label: 'Water works',
    cost: 20, wood: 4,
    near: 'water',
    slots: [{ role: 'engineer', count: 1 }],
    yields: { water: 8 },
    upkeep: { energy: 1 },
    desc: 'Intake, filter and tank: 8 water a turn for 1 energy. It must stand at the water’s edge, like the refinery’s own rule.',
  },
  power: {
    label: 'Power plant',
    cost: 35, wood: 8,
    slots: [{ role: 'engineer', count: 1 }],
    yields: { energy: 6 },
    desc: 'A reactor and its switchgear: 6 energy a turn. An engineer gets more out of it, and an overload gets a great deal more out of it once.',
  },
  mine: {
    label: 'Alloy mine',
    cost: 30, wood: 6,
    near: 'ore',
    slots: [{ role: 'geologist', count: 2 }],
    yields: { alloys: 2 },
    upkeep: { energy: 1 },
    desc: 'A shaft on a seam: 2 alloys a turn for 1 energy. It must stand on an outcrop — the map’s own ore, not a number.',
  },
  clinic: {
    label: 'Clinic',
    cost: 35, wood: 6,
    era: 1,
    housing: 2, regen: 3,
    slots: [{ role: 'medic', count: 1 }],
    yields: {},
    desc: 'A ward: 3 health a turn to everyone in the colony, and a surgeon works properly here.',
  },
  workshop: {
    label: 'Workshop',
    cost: 30, wood: 10,
    era: 1,
    slots: [{ role: 'engineer', count: 1 }],
    yields: {},
    tools: 0.15,
    desc: 'Tools and spares: every building in the colony works 15 % harder while it stands.',
  },
});

/** The five works the owner named, in the order they are worth raising on a new world. */
export const MODE_BUILDINGS = Object.freeze(['barracks', 'hydro', 'purifier', 'power', 'mine']);

/* ----------------------------------------------------------------------------------------------- colonists ---- */

/**
 * The trades a colonist can hold, each with the one building it is for, a passive that is always on, an active that is
 * an order, and two branches to choose between at rank 3.
 *
 * The passive is written as an effect object the turn reads, so a skill is data and not a `switch` in the code:
 * `food`, `water`, `energy`, `alloys`, `science` are flat adds to the building it works; `regen` is health a turn to the
 * whole colony; `defence` is what the garrison adds; `timber` is what the axe is worth; `build` is a share off a
 * building's price. The active is a `skill` the same effects are applied through, once, for a turn, then a cooldown.
 */
export const COLONIST_ROLES = Object.freeze({
  settler: {
    label: 'Settler',
    job: null,
    passive: null,
    active: null,
    branches: {},
    desc: 'A colonist off the ship: no trade yet. The barracks (or the base) trains them into one, and until then they eat, drink and haul.',
  },
  botanist: {
    label: 'Botanist',
    job: 'hydro',
    passive: { id: 'greenThumb', label: 'Green thumb', effects: { food: 2 }, desc: '+2 food from the farm they work: lamps and nutrient are a craft, not a switch.' },
    active: { id: 'bumperCrop', label: 'Bumper crop', cooldown: 3, effects: { foodFactor: 2 }, desc: 'The farm doubles its food for one turn.' },
    branches: {
      grower: { label: 'Grower', effects: { food: 2, blightWard: true }, desc: 'Hardier stock: +2 more food a farm, and blight never takes a harvest of theirs.' },
      pathologist: { label: 'Pathologist', effects: { regen: 1, blightWard: true }, desc: 'Reads a blight before it spreads: the whole colony is warded, and everyone heals 1 more a turn.' },
    },
    desc: 'Runs the hydroponics: the colony eats because of them.',
  },
  engineer: {
    label: 'Engineer',
    job: 'power',
    passive: { id: 'liveWire', label: 'Live wire', effects: { energy: 1 }, desc: '+1 energy from the plant they work.' },
    active: { id: 'overload', label: 'Overload', cooldown: 4, effects: { energyFactor: 1.5, selfHealth: -1 }, desc: 'Runs the plant past its rating for a turn: half again the energy, and a day of their own health.' },
    branches: {
      powerEngineer: { label: 'Power engineer', effects: { energy: 2, brownoutWard: true }, desc: '+2 more energy, and a dust storm never browns the colony out.' },
      builder: { label: 'Builder', effects: { build: 0.2 }, desc: 'Cuts a fifth off what the colony builds and repairs, and raises it a turn sooner.' },
    },
    desc: 'Runs the plant, the water works and the spares: without one the colony is dark.',
  },
  geologist: {
    label: 'Geologist',
    job: 'mine',
    passive: { id: 'veinSense', label: 'Vein sense', effects: { alloys: 1 }, desc: '+1 alloy from the seam they work: they know which way the vein runs.' },
    active: { id: 'deepDrill', label: 'Deep drill', cooldown: 4, effects: { alloysFactor: 2 }, desc: 'Takes a second cut under the shaft: the mine doubles for a turn.' },
    branches: {
      driller: { label: 'Driller', effects: { alloys: 2 }, desc: 'The deep seam: +2 more alloys a mine.' },
      assayer: { label: 'Assayer', effects: { science: 1, rareFind: true }, desc: 'Grades every load: +1 science a mine, and now and then something the lab has never seen.' },
    },
    desc: 'Works the ore on the map: the colony’s alloys come out of their shaft.',
  },
  medic: {
    label: 'Medic',
    job: 'barracks',
    passive: { id: 'triage', label: 'Triage', effects: { regen: 2 }, desc: 'Everyone in the colony heals 2 a turn while a medic stands.' },
    active: { id: 'stabilise', label: 'Stabilise', cooldown: 5, effects: { saveOne: true }, desc: 'Pulls one colonist back from the edge: nobody dies this turn.' },
    branches: {
      surgeon: { label: 'Surgeon', effects: { regen: 2, saveOne: true }, desc: 'Heals 2 more a turn, and an injury is a bad week rather than a career.' },
      epidemiologist: { label: 'Epidemiologist', effects: { plagueWard: true, regen: 1 }, desc: 'A plague never crosses their colony’s line.' },
    },
    desc: 'Keeps the colony alive: health, injuries and the fevers a new world brings.',
  },
  guard: {
    label: 'Guard',
    job: 'barracks',
    passive: { id: 'watch', label: 'Watch', effects: { defence: 4 }, desc: '+4 ground defence while garrisoned: a landing meets them first.' },
    active: { id: 'volley', label: 'Volley', cooldown: 2, effects: { defenceFactor: 1.5 }, desc: 'Half again the ground’s answer for a turn — the infantry’s own Dig in.' },
    branches: {
      marksman: { label: 'Marksman', effects: { defence: 3, landing: 1.25 }, desc: 'Takes the ramp: what does land takes a quarter more.' },
      commander: { label: 'Commander', effects: { defence: 2, command: true }, desc: 'Every two guards count as one more: the garrison fights as a unit.' },
    },
    desc: 'Holds the world: what the ground answers a bombarding fleet with.',
  },
  scout: {
    label: 'Scout',
    job: null,
    passive: { id: 'pathfinder', label: 'Pathfinder', effects: { timber: 1, eyes: 1 }, desc: 'Fells a tree for one more timber, and finds the ground a new colony needs.' },
    active: { id: 'recon', label: 'Recon', cooldown: 3, effects: { recon: true }, desc: 'Walks out and back: the country within a day’s march is charted — seams, water and shelter.' },
    branches: {
      cartographer: { label: 'Cartographer', effects: { science: 1, eyes: 1 }, desc: 'A finished map is worth a science a turn to a colony that has never seen the country.' },
      hunter: { label: 'Hunter', effects: { food: 2, injuryRisk: 0.1 }, desc: '+2 food from the country — and a bad week with the fauna now and then.' },
    },
    desc: 'No building: works the map itself, and the country around the colony.',
  },
});

/** The order the palette shows them in, settlers last (they are what is trained, not what is built). */
export const COLONIST_ORDER = Object.freeze(['botanist', 'engineer', 'geologist', 'medic', 'guard', 'scout', 'settler']);

/**
 * Ranks: the experience a colonist needs, what the rank is called, and what it buys.
 *
 * A rank is **not** a multiplier on everything. It is a point of maximum health, a small share of everything the colonist
 * touches, and at the third rank the right to specialise — which is where a colony stops having "a botanist" and starts
 * having *the* botanist.
 */
export const RANKS = Object.freeze([
  { rank: 1, xp: 0, label: 'Recruit' },
  { rank: 2, xp: 25, label: 'Adept' },
  { rank: 3, xp: 60, label: 'Specialist' },
  { rank: 4, xp: 110, label: 'Veteran' },
  { rank: 5, xp: 180, label: 'Master' },
]);

/** The rank a colonist's experience has earned. */
export function rankFor(xp) {
  let rank = 1;
  for (const step of RANKS) if (xp >= step.xp) rank = step.rank;
  return rank;
}

/** What a rank is worth: a share of the colonist's output, and a point of health. */
export const RANK_BONUS = Object.freeze({ output: 0.05, health: 1 });

/** What one colonist eats and drinks a turn, and what a shortfall costs. */
export const NEEDS = Object.freeze({
  food: 1,
  water: 1,
  starve: { health: 2, morale: 12 },
  thirst: { health: 3, morale: 15 },
  /** Morale a turn with every need met, and the morale the colony starts at. */
  content: 3,
  start: 60,
});

/** What a new colonist costs the colony: the food and water a body takes to raise, and the bed it needs. */
export const RECRUIT = Object.freeze({ food: 8, water: 8, energy: 4, health: 10 });

/** What the barracks charges to make a settler a tradesman: a week of rations and a kit. */
export const TRAINING = Object.freeze({ food: 6, water: 6, alloys: 5, xp: 10 });

/** A colony that has had nobody in it for this many turns is a ruin, not a colony. */
export const ABANDONED = 3;

const NAMES = Object.freeze([
  'Abeo', 'Adaeze', 'Anneke', 'Aroha', 'Bartosz', 'Bilal', 'Caihong', 'Chiara', 'Dagny', 'Dawit',
  'Eilish', 'Emeka', 'Farida', 'Fen', 'Goran', 'Hana', 'Imani', 'Ingrid', 'Jarek', 'Junia',
  'Kaito', 'Kalani', 'Lena', 'Lior', 'Maja', 'Mateo', 'Nadia', 'Nuru', 'Oskar', 'Priya',
  'Quentin', 'Rafa', 'Rudo', 'Sanne', 'Sefu', 'Tadeusz', 'Tama', 'Uma', 'Viktor', 'Wanjiru',
  'Ximena', 'Yara', 'Yusuf', 'Zaria', 'Zofia', 'Zuri',
]);

const SURNAMES = Object.freeze([
  'Achterberg', 'Adeyemi', 'Baran', 'Boateng', 'Chen', 'Dimitrov', 'Eriksen', 'Farkas', 'Ferreira', 'Garcia',
  'Haddad', 'Horvath', 'Ibrahim', 'Ito', 'Jansen', 'Kaur', 'Kowalski', 'Laurent', 'Lindqvist', 'Mensah',
  'Mwangi', 'Nakamura', 'Novak', 'Okafor', 'Olsen', 'Pereira', 'Rossi', 'Sato', 'Silva', 'Sokolov',
  'Tanaka', 'Toure', 'Varga', 'Weber', 'Yilmaz', 'Zhang',
]);

/** A colonist, named and rolled from the colony's own seed: the same seed is the same crew. */
export function newColonist({ role = 'settler', rank = 1, xp = 0, health = null, seed = 0, index = 0 } = {}) {
  const first = NAMES[Math.floor(hash2(index, 11, seed) * NAMES.length) % NAMES.length];
  const last = SURNAMES[Math.floor(hash2(index, 23, seed) * SURNAMES.length) % SURNAMES.length];
  const step = RANKS.find((entry) => entry.rank === rank) ?? RANKS[0];
  const maxHealth = Math.round(RECRUIT.health + (rank - 1) * RANK_BONUS.health);
  return {
    id: `c${index + 1}`,
    name: `${first} ${last}`,
    role,
    branch: null,
    rank,
    xp: Math.max(xp, step.xp),
    health: health ?? maxHealth,
    maxHealth,
    morale: NEEDS.start,
    assignment: null,
    cooldowns: {},
    /** What the active skill is doing to the colony this turn, if anything. */
    pending: null,
    alive: true,
  };
}

/**
 * One colony on one world: its people, its works and its stores.
 *
 * A world's colony starts from the ship that landed on it — six settlers, the capital they unfolded, and the stores the
 * hull carried — which is what makes the first turn a decision: dig in, or plant a farm before the water runs out.
 */
export function createColony({ id = 'colony', name = 'Colony', seed = 0, buildings = null, settlers = 6 } = {}) {
  const works = buildings ?? ['mainbase'];
  const colony = {
    id,
    name,
    seed,
    turn: 0,
    colonists: [],
    buildings: works.map((key) => ({ id: `${key}-1`, key, built: true })),
    stores: { food: 30, water: 30, energy: 8, alloys: 30, science: 0, timber: 24 },
    morale: NEEDS.start,
    /** Set when the colony is founded from a landing: the hull's own stores are already in `stores`. */
    log: [],
    lastLog: [],
    abandoned: 0,
  };
  for (let index = 0; index < settlers; index += 1) {
    colony.colonists.push(newColonist({ role: 'settler', seed, index }));
  }
  return colony;
}

/* -------------------------------------------------------------------------------------------------- rules ---- */

/** The colony's living colonists. */
export const living = (colony) => (colony.colonists ?? []).filter((colonist) => colonist.alive);

/** How many beds the works hold: the room the colony may grow into. */
export function housingOf(colony) {
  return (colony.buildings ?? []).reduce((sum, work) => sum + (SURFACE_BUILDINGS[work.key]?.housing ?? 0), 0);
}

/** How many beds are taken. */
export const populationOf = (colony) => living(colony).length;

/** Every colonist holding a trade of this role, whether or not they are at work. */
export const tradesmenOf = (colony, role) => living(colony).filter((colonist) => colonist.role === role);

/** The work a colonist is assigned to, or `null`. */
export function workOf(colony, colonist) {
  if (!colonist?.assignment) return null;
  return (colony.buildings ?? []).find((work) => work.id === colonist.assignment) ?? null;
}

/**
 * A skill's effects on the colony, from a role's passive and a branch: passive effects always apply while the colonist
 * is alive, branch effects once a branch is chosen, and rank adds a share to the output effects.
 */
export function effectsOf(colonist) {
  const role = COLONIST_ROLES[colonist?.role];
  if (!role) return {};
  const effects = { ...(role.passive?.effects ?? {}) };
  const branch = colonist.branch ? role.branches?.[colonist.branch] : null;
  for (const [key, value] of Object.entries(branch?.effects ?? {})) {
    if (typeof value === 'number' && typeof effects[key] === 'number') effects[key] += value;
    else effects[key] = value;
  }
  // Rank is a share of *production*, applied where a number is a yield and not a flag.
  const share = 1 + (colonist.rank - 1) * RANK_BONUS.output;
  for (const key of ['food', 'water', 'energy', 'alloys', 'science']) {
    if (typeof effects[key] === 'number') effects[key] *= share;
  }
  return effects;
}

/**
 * How hard a work is working, 0.5 … 1 plus skills: nobody in its slots is half, the right trade is all of it, and a
 * settler standing in a tradesman's place is worth a little more than the empty slot. The medic's and the engineer's
 * passives are colony-wide where their role says so; everything else is measured at the work itself.
 */
export function staffingOf(colony, work) {
  const spec = SURFACE_BUILDINGS[work.key];
  if (!spec?.slots?.length) return { share: 1, crew: [] };
  const crew = living(colony).filter((colonist) => colonist.assignment === work.id);
  let score = 0;
  let slots = 0;
  for (const slot of spec.slots) {
    for (let seat = 0; seat < slot.count; seat += 1) {
      slots += 1;
      const held = crew.filter((colonist) => colonist.role === slot.role)[seat] ?? null;
      if (held) score += 1;
      else if (crew[seat] && crew[seat].role === 'settler') score += 0.4;
    }
  }
  return { share: 0.5 + 0.5 * clamp(score / Math.max(1, slots), 0, 1), crew };
}

/** The colony-wide passives, gathered once a turn: who is healing it, warding it, or making its tools. */
export function colonyEffects(colony) {
  const effects = { regen: 0, defence: 0, timber: 0, science: 0, build: 0, eyes: 0 };
  for (const colonist of living(colony)) {
    const own = effectsOf(colonist);
    const at = workOf(colony, colonist);
    // A medic heals the colony from anywhere; a guard defends it from the barracks; a scout works the map; a builder
    // works the yard. Everything else is worth only at the work it is assigned to (see `yieldOf`).
    if (colonist.role === 'medic') effects.regen += own.regen ?? 0;
    if (colonist.role === 'guard' && at?.key === 'barracks') effects.defence += own.defence ?? 0;
    if (colonist.role === 'scout') {
      effects.timber += own.timber ?? 0;
      effects.science += own.science ?? 0;
      effects.eyes = Math.max(effects.eyes, own.eyes ?? 0);
    }
    if (own.build) effects.build += own.build;
    if (own.plagueWard) effects.plagueWard = true;
    if (own.blightWard) effects.blightWard = true;
    if (own.brownoutWard) effects.brownoutWard = true;
    if (own.saveOne) effects.saveOne = true;
    if (own.command) effects.command = true;
    if (own.landing) effects.landing = Math.max(effects.landing ?? 1, own.landing);
    if (own.rareFind) effects.rareFind = true;
  }
  if (effects.command) effects.defence += Math.floor(tradesmenOf(colony, 'guard').length / 2);
  for (const work of colony.buildings ?? []) {
    effects.build += SURFACE_BUILDINGS[work.key]?.tools ?? 0;
  }
  return effects;
}

/**
 * What one work yields this turn: its own table, scaled by how well it is staffed, by the tools and by the morale of
 * the colony, plus what its crew's own passives add — and a botanist's bumper crop or a geologist's deep drill doubles
 * the lot for the turn it is ordered.
 */
export function yieldOf(colony, work, morale = colony.morale) {
  const spec = SURFACE_BUILDINGS[work.key];
  if (!spec?.yields) return { food: 0, water: 0, energy: 0, alloys: 0, science: 0 };
  const { share, crew } = staffingOf(colony, work);
  const tools = 1 + (colonyEffects(colony).build ?? 0) * 0.5;
  const spirit = 0.8 + clamp(morale, 0, 100) / 250;
  const out = { food: 0, water: 0, energy: 0, alloys: 0, science: 0 };
  for (const [key, base] of Object.entries(spec.yields)) {
    out[key] = base * share * tools * spirit;
  }
  const factors = { food: 1, water: 1, energy: 1, alloys: 1, science: 1 };
  for (const colonist of crew) {
    const own = effectsOf(colonist);
    // Only the role the work is for is worth its passive there: a botanist's green thumb is nothing in a mine.
    if (COLONIST_ROLES[colonist.role]?.job !== work.key) continue;
    for (const key of ['food', 'water', 'energy', 'alloys', 'science']) {
      out[key] += own[key] ?? 0;
      factors[key] *= own[`${key}Factor`] ?? 1;
    }
  }
  for (const key of Object.keys(out)) out[key] *= factors[key];
  for (const key of Object.keys(out)) out[key] = Math.round(out[key] * 10) / 10;
  return out;
}

/* ------------------------------------------------------------------------------------------------- orders ---- */

/** Is there a bed for one more colonist? */
export const roomFor = (colony) => populationOf(colony) < housingOf(colony);

/**
 * Take one more colonist off the racks: a settler, fed and watered by the colony's stores, into a free bed. The capital
 * can always do it; a barracks makes it cheaper in practice (more beds), which is what makes the barracks worth raising
 * before a farm.
 */
export function recruit(colony) {
  if (!roomFor(colony)) return { ok: false, why: 'there is no bed free — raise a barracks' };
  const stores = colony.stores;
  if (stores.food < RECRUIT.food || stores.water < RECRUIT.water || stores.energy < RECRUIT.energy) {
    return { ok: false, why: 'the stores are too thin to raise a colonist' };
  }
  stores.food -= RECRUIT.food;
  stores.water -= RECRUIT.water;
  stores.energy -= RECRUIT.energy;
  const colonist = newColonist({ role: 'settler', seed: colony.seed, index: colony.colonists.length });
  colony.colonists.push(colonist);
  return { ok: true, colonist };
}

/** Is a settler allowed to train here: the work that trains, standing. */
export const canTrain = (colony) => (colony.buildings ?? []).some((work) => SURFACE_BUILDINGS[work.key]?.trains);

/**
 * Raise a work: the colony pays its alloys and its timber out of its own stores, and the work stands. A world can only
 * raise what it has ground for — a mine on a seam, a water works at the shore — which is the map's rule, not this
 * table's; `surface-resources.js` is where that is settled, and the panel asks it before it offers the button.
 *
 * A work is a *place*, so a world may hold several farms and several mines: the id carries the count.
 */
export function raise(colony, key) {
  const spec = SURFACE_BUILDINGS[key];
  if (!spec) return { ok: false, why: 'the colony has no such work' };
  const stores = colony.stores;
  if (stores.alloys < (spec.cost ?? 0) || stores.timber < (spec.wood ?? 0)) {
    return { ok: false, why: 'the stores cannot pay for it' };
  }
  stores.alloys -= spec.cost ?? 0;
  stores.timber -= spec.wood ?? 0;
  const count = (colony.buildings ?? []).filter((work) => work.key === key).length + 1;
  const work = { id: `${key}-${count}`, key, built: true };
  colony.buildings.push(work);
  return { ok: true, work };
}

/** What the colony may raise now: every work it can pay for, with the price it would pay. */
export function buildable(colony) {
  return Object.entries(SURFACE_BUILDINGS)
    .filter(([key]) => key !== 'mainbase')
    .map(([key, spec]) => ({
      key,
      label: spec.label,
      cost: spec.cost ?? 0,
      wood: spec.wood ?? 0,
      era: spec.era ?? 0,
      affordable: colony.stores.alloys >= (spec.cost ?? 0) && colony.stores.timber >= (spec.wood ?? 0),
      desc: spec.desc,
    }));
}

/**
 * Make a settler a tradesman. Costs a kit out of the stores, and needs a work that trains — the capital's own workshop
 * at the start, a barracks after it.
 */
export function train(colony, colonistId, role) {
  const colonist = living(colony).find((entry) => entry.id === colonistId);
  if (!colonist) return { ok: false, why: 'no such colonist' };
  if (colonist.role !== 'settler') return { ok: false, why: 'they already have a trade' };
  if (!COLONIST_ROLES[role] || role === 'settler') return { ok: false, why: 'that is not a trade' };
  if (!canTrain(colony)) return { ok: false, why: 'nowhere to train — raise a barracks' };
  const stores = colony.stores;
  if (stores.alloys < TRAINING.alloys || stores.food < TRAINING.food || stores.water < TRAINING.water) {
    return { ok: false, why: 'the stores cannot kit a tradesman' };
  }
  stores.alloys -= TRAINING.alloys;
  stores.food -= TRAINING.food;
  stores.water -= TRAINING.water;
  colonist.role = role;
  colonist.xp += TRAINING.xp;
  colonist.rank = rankFor(colonist.xp);
  colonist.maxHealth = Math.round(RECRUIT.health + (colonist.rank - 1) * RANK_BONUS.health);
  return { ok: true, colonist };
}

/** A colonist may specialise at the third rank, once, and never un-choose. */
export function specialise(colony, colonistId, branch) {
  const colonist = living(colony).find((entry) => entry.id === colonistId);
  if (!colonist) return { ok: false, why: 'no such colonist' };
  const role = COLONIST_ROLES[colonist.role];
  if (!role?.branches?.[branch]) return { ok: false, why: 'that is not a branch of their trade' };
  if (colonist.rank < 3) return { ok: false, why: 'a specialist’s branch opens at the third rank' };
  if (colonist.branch) return { ok: false, why: 'they have already chosen' };
  colonist.branch = branch;
  return { ok: true, colonist };
}

/** Put a colonist on a work, or `unassign` them with `null`. A work's slots are not enforced here: the staffing rule is. */
export function assign(colony, colonistId, workId) {
  const colonist = living(colony).find((entry) => entry.id === colonistId);
  if (!colonist) return { ok: false, why: 'no such colonist' };
  if (workId && !(colony.buildings ?? []).some((work) => work.id === workId)) return { ok: false, why: 'no such work' };
  colonist.assignment = workId ?? null;
  return { ok: true, colonist };
}

/**
 * Order an active skill: the colonist spends this turn doing it, the effect is read by `advance`, and the cooldown counts
 * down from the turn after. An order that is on cooldown, or from a settler, is refused with the reason.
 */
export function orderSkill(colony, colonistId) {
  const colonist = living(colony).find((entry) => entry.id === colonistId);
  if (!colonist) return { ok: false, why: 'no such colonist' };
  const active = COLONIST_ROLES[colonist.role]?.active;
  if (!active) return { ok: false, why: 'a settler has no skill to order' };
  const ready = colonist.cooldowns?.[active.id] ?? 0;
  if (ready > 0) return { ok: false, why: `${active.label} is ready in ${ready} turn${ready === 1 ? '' : 's'}` };
  colonist.pending = active.id;
  colonist.cooldowns[active.id] = active.cooldown + 1;
  return { ok: true, active };
}

/** An event the turn can bring, and what wards it. */
export const EVENTS = Object.freeze({
  blight: {
    label: 'Blight',
    text: 'A blight takes the racks.',
    effects: { foodFactor: 0.4, morale: 8 },
    warded: 'blightWard',
  },
  dustStorm: {
    label: 'Dust storm',
    text: 'A dust storm grounds the colony.',
    effects: { energyFactor: 0.3, morale: 6 },
    warded: 'brownoutWard',
  },
  plague: {
    label: 'Fever',
    text: 'A fever goes through the barracks.',
    effects: { health: 3 },
    warded: 'plagueWard',
  },
  quake: {
    label: 'Quake',
    text: 'The ground moves under the works.',
    effects: { health: 2, alloys: 6 },
    warded: null,
  },
  fauna: {
    label: 'Fauna',
    text: 'Something big comes out of the wood.',
    effects: { health: 2, timberLoss: 6 },
    warded: null,
  },
});

/* --------------------------------------------------------------------------------------------------- turn ---- */

/**
 * One turn of the colony: the works produce, the stores pay for them, every colonist eats and drinks, the shortfall is
 * taken out of their health and the colony's spirit, the day's experience is awarded, ranks and branches open, and the
 * ones who cannot be saved are buried.
 *
 * Returns the turn's log — the lines a console prints — so the mode can be read without a UI. `event` forces an event
 * (a test's or the story's own hand); left out, one is rolled off the colony's seed and its turn.
 */
export function advance(colony, { event = null, roll = null } = {}) {
  const log = [];
  const effects = colonyEffects(colony);
  const before = { ...colony.stores };
  const stores = colony.stores;

  // The day's event, if any: the story's hand, or the seed's.
  const name = event ?? pickEvent(colony, roll);
  const brought = name ? EVENTS[name] : null;
  const warded = Boolean(brought?.warded && effects[brought.warded]);
  if (brought && !warded) log.push(`${brought.label}: ${brought.text}`);
  if (brought && warded) log.push(`${brought.label} — warded by the colony’s own trade.`);

  // Production: every work at its own staffing and skills.
  const produced = { food: 0, water: 0, energy: 0, alloys: 0, science: 0 };
  let energyDraw = 0;
  let waterDraw = 0;
  for (const work of colony.buildings ?? []) {
    const spec = SURFACE_BUILDINGS[work.key];
    if (!spec) continue;
    const out = yieldOf(colony, work);
    for (const [key, value] of Object.entries(out)) produced[key] += value;
    energyDraw += spec.upkeep?.energy ?? 0;
    waterDraw += spec.upkeep?.water ?? 0;
  }
  // The day's active orders: a botanist's crop, an engineer's overload, a geologist's drill.
  for (const colonist of living(colony)) {
    if (!colonist.pending) continue;
    const active = COLONIST_ROLES[colonist.role]?.active;
    if (!active || active.id !== colonist.pending) continue;
    const at = workOf(colony, colonist);
    for (const [key, value] of Object.entries(active.effects ?? {})) {
      if (key.endsWith('Factor') && at) {
        const target = key.slice(0, -'Factor'.length);
        const base = Object.entries(SURFACE_BUILDINGS[at.key]?.yields ?? {}).find(([k]) => k === target);
        if (base) produced[target] += base[1] * (value - 1);
        log.push(`${colonist.name}: ${active.label} on the ${SURFACE_BUILDINGS[at.key].label.toLowerCase()}.`);
      } else if (key === 'selfHealth') {
        colonist.health += value;
        log.push(`${colonist.name} pays for ${active.label.toLowerCase()} with a day of health.`);
      }
    }
    colonist.pending = null;
    for (const [key, value] of Object.entries(active.effects ?? {})) {
      if (key === 'recon') colony.recon = true;
      if (key === 'saveOne') colony.saveOne = true;
    }
  }

  // A storm that is not warded takes the plant down to a third; a blight takes the racks.
  if (brought && !warded && brought.effects.foodFactor) produced.food *= brought.effects.foodFactor;
  if (brought && !warded && brought.effects.energyFactor) produced.energy *= brought.effects.energyFactor;

  // Energy is paid first: a colony that cannot power a work does not run it.
  const energyShort = Math.max(0, energyDraw - (stores.energy + produced.energy));
  const brownout = energyShort > 0;
  if (brownout) {
    const share = energyDraw > 0 ? Math.max(0, (stores.energy + produced.energy) / energyDraw) : 1;
    produced.food *= share;
    produced.water *= share;
    produced.alloys *= share;
    log.push(`Brownout: the works run at ${Math.round(share * 100)} % — raise a plant.`);
  }

  // Food and water first, then the rest of the stores. A hydro farm drinks water and a mine eats energy, so both are
  // drawn here — a colony that cannot pay for its farm eats its stores instead.
  stores.food = Math.max(0, stores.food + produced.food);
  stores.water = Math.max(0, stores.water + produced.water - waterDraw);
  stores.energy = Math.max(0, stores.energy + produced.energy - energyDraw);
  stores.alloys += produced.alloys;
  stores.science += produced.science;

  // Every colonist eats and drinks.
  const mouths = living(colony).length * NEEDS.food;
  const thirst = living(colony).length * NEEDS.water;
  const ate = Math.min(stores.food, mouths);
  const drank = Math.min(stores.water, thirst);
  stores.food -= ate;
  stores.water -= drank;
  const hungry = ate < mouths - 1e-6;
  const thirsty = drank < thirst - 1e-6;
  if (hungry) {
    colony.morale -= NEEDS.starve.morale;
    log.push(`The stores are short of food: ${Math.round(mouths - ate)} rations missing.`);
  }
  if (thirsty) {
    colony.morale -= NEEDS.thirst.morale;
    log.push(`The tanks are dry: ${Math.round(thirst - drank)} water missing.`);
  }
  if (!hungry && !thirsty) colony.morale += NEEDS.content;

  // Health: the shortfall, the event, the medic and the beds.
  for (const colonist of living(colony)) {
    let delta = 0;
    if (hungry) delta -= NEEDS.starve.health;
    if (thirsty) delta -= NEEDS.thirst.health;
    if (brought && !warded && brought.effects.health) delta -= brought.effects.health;
    if (!hungry && !thirsty) delta += effects.regen;
    // The beds heal too, but only a colonist actually living in a work with beds.
    const home = workOf(colony, colonist);
    if (home && !hungry && !thirsty) delta += SURFACE_BUILDINGS[home.key]?.regen ?? 0;
    colonist.health = Math.min(colonist.maxHealth, colonist.health + delta);
    // Experience: a colonist at work learns; one who is idle does not.
    if (home) colonist.xp += 4;
    // A rank opens, and the branch with it.
    const rank = rankFor(colonist.xp);
    if (rank > colonist.rank) {
      colonist.rank = rank;
      colonist.maxHealth = Math.round(RECRUIT.health + (rank - 1) * RANK_BONUS.health);
      colonist.health = colonist.maxHealth;
      const label = RANKS.find((entry) => entry.rank === rank)?.label ?? 'Adept';
      log.push(`${colonist.name} is promoted: ${label}.`);
    }
  }

  // Deaths: nobody at or under nothing survives it — unless a medic has stabilised the colony this turn.
  for (const colonist of living(colony)) {
    if (colonist.health > 0) continue;
    if (colony.saveOne || effects.saveOne) {
      colonist.health = 1;
      colony.saveOne = false;
      log.push(`${colonist.name} was stabilised at the last moment.`);
      continue;
    }
    colonist.alive = false;
    colonist.health = 0;
    colonist.assignment = null;
    log.push(`${colonist.name} is dead.`);
  }

  // Cooldowns, and the day's forced effects.
  for (const colonist of colony.colonists ?? []) {
    for (const key of Object.keys(colonist.cooldowns ?? {})) {
      colonist.cooldowns[key] = Math.max(0, colonist.cooldowns[key] - 1);
    }
  }
  colony.recon = false;
  colony.saveOne = false;
  colony.morale = clamp(colony.morale, 0, 100);
  if (brought && !warded && brought.effects.timberLoss) stores.timber = Math.max(0, stores.timber - brought.effects.timberLoss);
  if (brought && !warded && brought.effects.alloys) stores.alloys = Math.max(0, stores.alloys - brought.effects.alloys);

  // The day's balance, printed once.
  log.push(
    `Turn ${colony.turn + 1}: +${Math.round(produced.food)} food, +${Math.round(produced.water)} water, `
    + `+${Math.round(produced.energy)} energy, +${Math.round(produced.alloys)} alloys · `
    + `${living(colony).length}/${housingOf(colony)} beds · morale ${Math.round(colony.morale)}.`,
  );

  colony.turn += 1;
  colony.abandoned = living(colony).length ? 0 : colony.abandoned + 1;
  colony.lastLog = log;
  colony.log = [...(colony.log ?? []), ...log].slice(-60);
  return log;
}

/** The event the seed and the turn bring, or `null` for a quiet day. Most days are quiet. */
export function pickEvent(colony, roll = null) {
  const chance = roll ?? hash2(colony.turn, 7, colony.seed);
  if (chance > 0.22) return null;
  const names = Object.keys(EVENTS);
  const pick = names[Math.floor(hash2(colony.turn, 13, colony.seed) * names.length) % names.length];
  return pick ?? null;
}

/**
 * A colony as data: what a `localStorage` slot, a save file or the console carries. Everything a colony is is plain
 * values — people, works, stores, a turn number and a log — so a colony leaves and comes back exactly as it was, and the
 * surface mode survives leaving the planet or reloading the page.
 */
export function serializeColony(colony) {
  if (!colony) return null;
  return {
    version: 1,
    id: colony.id,
    name: colony.name,
    seed: colony.seed,
    turn: colony.turn,
    morale: colony.morale,
    stores: { ...colony.stores },
    buildings: (colony.buildings ?? []).map((work) => ({ ...work })),
    colonists: (colony.colonists ?? []).map((colonist) => ({
      ...colonist,
      cooldowns: { ...(colonist.cooldowns ?? {}) },
    })),
    log: [...(colony.log ?? [])],
    lastLog: [...(colony.lastLog ?? [])],
    abandoned: colony.abandoned ?? 0,
  };
}

/** A saved colony, or `null` when the slot holds something that is not one (an older version, another world). */
export function restoreColony(saved, id = null) {
  if (!saved || typeof saved !== 'object') return null;
  if (saved.version !== 1 || !Array.isArray(saved.colonists) || !Array.isArray(saved.buildings)) return null;
  if (id && saved.id !== id) return null;
  return { ...serializeColony(saved) };
}

/**
 * The colony as a console reads it: who is alive, what they are, what the works are doing and what is in the stores.
 * This is the mode's own `surface()` — one call that says whether the colony is thriving, or dying.
 */
export function colonySummary(colony) {
  if (!colony) return null;
  const works = (colony.buildings ?? []).map((work) => ({
    id: work.id,
    key: work.key,
    label: SURFACE_BUILDINGS[work.key]?.label ?? work.key,
    staffing: Math.round(staffingOf(colony, work).share * 100) / 100,
    yields: yieldOf(colony, work),
    crew: living(colony).filter((colonist) => colonist.assignment === work.id).map((colonist) => colonist.name),
  }));
  return {
    id: colony.id,
    name: colony.name,
    turn: colony.turn,
    population: populationOf(colony),
    housing: housingOf(colony),
    morale: Math.round(colony.morale),
    stores: { ...colony.stores },
    works,
    colonists: (colony.colonists ?? []).map((colonist) => ({
      id: colonist.id,
      name: colonist.name,
      role: colonist.role,
      label: COLONIST_ROLES[colonist.role]?.label ?? colonist.role,
      branch: colonist.branch,
      rank: colonist.rank,
      xp: colonist.xp,
      health: Math.round(colonist.health),
      maxHealth: colonist.maxHealth,
      assignment: colonist.assignment,
      alive: colonist.alive,
      ready: Object.entries(colonist.cooldowns ?? {}).map(([id, turns]) => ({ id, turns })),
    })),
    effects: colonyEffects(colony),
    lastLog: colony.lastLog ?? [],
  };
}
