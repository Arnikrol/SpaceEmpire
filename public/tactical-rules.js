/**
 * SpaceEmpire — a battle in one system, with the Battleships arena's mechanics.
 *
 * The owner asked for the *Battleships* fight, flown by point and click instead of keys
 * (translated): *"implement the battleship mechanics from the current battleship game,
 * but instead of using keys and thrust to fly in 3D space let's have point and click …
 * with ship rotation and shields front rear right left, with all the skills from
 * battleships, and make sure it is 3D similar to how it is in battleships."*
 *
 * So the mechanics are the arena's own, ported rather than reinvented:
 *
 * - **Four shield faces** — fore, aft, port and starboard — each with its own charge, and
 *   the face that bears is decided by the **target's rotation** relative to the shooter.
 *   A shot the face absorbs touches nothing behind it.
 * - **Four parts** — weapons, engines, steering, hull — each its own pool. Kill the guns
 *   and a hull cannot fire; kill the drive and it cannot make way; kill the steering and
 *   it cannot come about; only the hull pool ends a ship. Damage reaches a part **only
 *   through the shields**.
 * - **The weapon books** — the fighter's pulse repeater, swarm rockets and seeker missile,
 *   the warship's ion burst, pulse lance, plasma barrage and photon torpedo, the
 *   destroyer's five with the mass driver and the singularity lance — with the arena's own
 *   damage, accuracy, drain and pierce, each on its own cooldown.
 * - **The verbs** — route power, evasive manoeuvre, brace and the helm's boost — plus the
 *   damage-control crew, all spending the same pool the guns do.
 *
 * What changes for a turn-based game: the arena's seconds become **rounds** (a gun's clock
 * is its seconds ÷ 3, rounded), every skill has an **action-point price** from one pool per
 * side, and the round is resolved **WEGO**: both sides write their orders blind, then the
 * round is played out tick by tick with momentum, lead times and a recorded timeline the page
 * replays. Pure: no DOM, no clock, no network — the server owns the battle and the page only
 * paints it.
 */
import { SHIPS, isCombatHull, STATION_MAX, worldRadiusOf } from './empire-rules.js';
import { SECTOR_REACH, SECTOR_SCALE } from './scale.js';
export { SECTOR_SCALE };
import { hullTechOf } from './progression.js';

/**
 * The owner, 2026-11-30 (tenth pass): *"make the map for each planet 20 x current size scale
 * planets and asteroid and nebula placed in similar manner as in battleship map"*.
 *
 * So a sector is twenty times the half-arena it was: **one factor**, and every length below is
 * written against it — the map, the world, the belt, the banks, the hulls, the guns and the
 * speeds. Percentages, clocks and action points are not lengths and stay exactly as they were
 * (ADR-0189): a tenth of the hull is a tenth of the hull at any size.
 */


/* ------------------------------------------------------------------ faces -- */

/** Four faces, one quadrant each. The vertical axis is not a face, exactly as in the arena. */
export const SHIELD_FACES = Object.freeze(['fore', 'aft', 'port', 'starboard']);

export const FACE_LABELS = Object.freeze({
  fore: 'Fore', aft: 'Aft', port: 'Port', starboard: 'Starboard',
});

/** Four parts of one target: what a captain aims at, not one hit box. */
export const PART_KEYS = Object.freeze(['weapons', 'engines', 'steering', 'hull']);

export const PART_LABELS = Object.freeze({
  weapons: 'Weapons', engines: 'Engines', steering: 'Steering', hull: 'Hull',
});

/** What each part is worth, as a share of the hull's own points (the arena's split). */
export const PART_SHARES = Object.freeze({ weapons: 0.3, engines: 0.3, steering: 0.2 });

/* ------------------------------------------------------------------ books -- */

/**
 * The arena's guns, unchanged in the numbers that matter: `damage`, `acc` (percent),
 * `drain` (burns a face's charge) and `pierce` (goes straight through a face).
 *
 * Turn-based additions: `ap` is what a shot costs from the pool, `cooldown` is the
 * arena's clock in seconds divided by three because a round stands for about three
 * seconds, and `reach` is in battle units — the weak guns bear from farther out and the
 * heavy ones have to close, which is the arena's own reach ladder.
 */
export const WEAPONS = Object.freeze({
  'pulse-repeater': Object.freeze({
    id: 'pulse-repeater', label: 'Pulse repeater', class: 'fighter',
    damage: 9, acc: 92, drain: 0, pierce: 0, seconds: 5.5, ap: 0, cooldown: 1, lead: 1, reach: 1335 * SECTOR_SCALE,
    use: 'The clock you live on: cheap, quick, and it reaches further than anything else.',
  }),
  'swarm-rockets': Object.freeze({
    id: 'swarm-rockets', label: 'Swarm rockets', class: 'fighter',
    damage: 11, acc: 84, drain: 8, pierce: 0, seconds: 7.5, ap: 0, cooldown: 2, lead: 2, reach: 1178 * SECTOR_SCALE,
    use: 'Anti-capital opener: its drain strips a thick face before the rest of your book lands.',
  }),
  'seeker-missile': Object.freeze({
    id: 'seeker-missile', label: 'Seeker missile', class: 'fighter',
    damage: 12, acc: 74, drain: 0, pierce: 0, seconds: 6.5, ap: 0, cooldown: 1, lead: 2, reach: 1257 * SECTOR_SCALE,
    use: "The light hull's punch: slower to reload than the repeater, but it lands harder.",
  }),
  'ion-burst': Object.freeze({
    id: 'ion-burst', label: 'Ion burst', class: 'warship',
    damage: 12, acc: 95, drain: 14, pierce: 0, seconds: 15, ap: 0, cooldown: 3, lead: 2, reach: 1296 * SECTOR_SCALE,
    use: 'Shield breaker: 14 drain strips a face in one shot, so send it in ahead of the torpedo.',
  }),
  'pulse-lance': Object.freeze({
    id: 'pulse-lance', label: 'Pulse lance', class: 'warship',
    damage: 14, acc: 86, drain: 0, pierce: 0, seconds: 10, ap: 0, cooldown: 2, lead: 1, reach: 1178 * SECTOR_SCALE,
    use: 'The capital workhorse: the fastest and most accurate gun a warship carries.',
  }),
  'plasma-barrage': Object.freeze({
    id: 'plasma-barrage', label: 'Plasma barrage', class: 'warship',
    damage: 15, acc: 78, drain: 4, pierce: 0, seconds: 15, ap: 0, cooldown: 3, lead: 2, reach: 1100 * SECTOR_SCALE,
    use: 'Sustained pressure: decent damage and a light drain on a cheaper clock than the torpedo.',
  }),
  'photon-torpedo': Object.freeze({
    id: 'photon-torpedo', label: 'Photon torpedo', class: 'warship',
    damage: 19, acc: 66, drain: 0, pierce: 0, seconds: 20, ap: 0, cooldown: 4, lead: 3, reach: 1021 * SECTOR_SCALE,
    use: 'The heavy hit — fire it when the face is thin.',
  }),
  'mass-driver': Object.freeze({
    id: 'mass-driver', label: 'Mass driver', class: 'destroyer',
    damage: 20, acc: 70, drain: 0, pierce: 6, seconds: 30, ap: 0, cooldown: 5, lead: 3, reach: 943 * SECTOR_SCALE,
    use: 'Armour answer: pierce 6 ignores the face, so it finishes a hull once that face is down.',
  }),
  'singularity-lance': Object.freeze({
    id: 'singularity-lance', label: 'Singularity lance', class: 'destroyer',
    damage: 23, acc: 52, drain: 10, pierce: 8, seconds: 40, ap: 0, cooldown: 7, lead: 4, reach: 864 * SECTOR_SCALE,
    use: 'Alpha strike: the hardest hit in the book, with pierce and drain — make it count.',
  }),
  // The signature guns: a hull only carries one because of what it *is* (its class skill) or
  // what it has become (a refit on its development path), never because it is a size class.
  'strike-wing': Object.freeze({
    id: 'strike-wing', label: 'Strike wing', class: 'destroyer',
    damage: 8, acc: 90, drain: 0, pierce: 0, seconds: 8, ap: 0, cooldown: 1, lead: 1, reach: 1500 * SECTOR_SCALE,
    use: 'A carrier’s wing: small, quick, and it reaches further than any gun in the book.',
  }),
  'spinal-lance': Object.freeze({
    id: 'spinal-lance', label: 'Spinal lance', class: 'destroyer',
    damage: 30, acc: 60, drain: 6, pierce: 10, seconds: 45, ap: 0, cooldown: 6, lead: 5, reach: 1600 * SECTOR_SCALE,
    use: 'A gun the hull is built around: it fires late in the round and it fires through faces.',
  }),
});

/** The class books, in the arena's order: weakest to strongest, left to right. */
export const CLASS_GUNS = Object.freeze({
  fighter: Object.freeze(['pulse-repeater', 'swarm-rockets', 'seeker-missile']),
  warship: Object.freeze(['ion-burst', 'pulse-lance', 'plasma-barrage', 'photon-torpedo']),
  destroyer: Object.freeze(['ion-burst', 'plasma-barrage', 'photon-torpedo', 'mass-driver', 'singularity-lance']),
});

/**
 * Where each gun is bolted on (Battlestar Galactica Deadlock's rule, which the arena leaves out):
 * a **turret** answers any bearing, a **fore** mount has to have the target ahead, and a
 * **broadside** battery only bears to port or starboard. A captain who wants the barrage to
 * speak has to bring the hull round first — which is what makes facing a decision and not just
 * a shield.
 */
export const WEAPON_MOUNTS = Object.freeze({
  'pulse-repeater': 'turret',
  'swarm-rockets': 'fore',
  'seeker-missile': 'turret',
  'ion-burst': 'turret',
  'pulse-lance': 'fore',
  'plasma-barrage': 'broadside',
  'photon-torpedo': 'fore',
  'mass-driver': 'fore',
  'singularity-lance': 'fore',
  'strike-wing': 'turret',
  'spinal-lance': 'fore',
});

/** The mount of a gun, `turret` when the book does not say — a turret never refuses a bearing. */
export const mountOf = (weaponId) => WEAPON_MOUNTS[weaponId] ?? 'turret';

/**
 * Does this gun bear on a point? `bearingFace(ship, point)` is the face of the *shooter* that
 * the point lies on, so the test is the mount itself: a fore gun wants `fore`, a broadside
 * battery wants `port` or `starboard`, and a turret always answers.
 */
/**
 * What a manoeuvre costs in the pool: the course itself, plus the swing.
 *
 * The owner asked for a heading-then-mark gesture where *"the bigger the angle the higher the AP
 * cost"* — so the swing is priced in bands rather than by the centimetre: a nudge inside 30° rides
 * along with the burn, 90° costs one point more, 150° two, and a come-about three. A manoeuvre is
 * never cheaper than the course alone.
 */
/** How far one point of thrust carries a hull at this sector's scale. */
const THRUST_PER_POINT = 110 * SECTOR_SCALE;

export function maneuverAp(angleRad, distance) {
  const swing = Math.abs(Number(angleRad) || 0);
  const reach = Math.max(0, Number(distance) || 0);
  const burn = Math.max(1, Math.ceil(reach / THRUST_PER_POINT));
  const surcharge = swing <= Math.PI / 6 ? 0 : swing <= Math.PI / 2 ? 1 : swing <= (5 * Math.PI) / 6 ? 2 : 3;
  return burn + surcharge;
}
export function bearsOn(ship, weaponId, point) {
  const mount = mountOf(weaponId);
  if (mount === 'turret') return true;
  const face = bearingFace(ship, point);
  if (mount === 'broadside') return face === 'port' || face === 'starboard';
  return face === mount;
}

/** The gun's arc in words, for the panel. */
export const ARC_LABELS = Object.freeze({
  turret: 'turret · any bearing',
  fore: 'fore arc — the target must be ahead',
  broadside: 'broadside — port or starboard',
});

/* ------------------------------------------------------------------ verbs -- */

/**
 * The arena's defensive verbs and the helm's boost, priced in action points. There is no
 * `fire` verb — a gun is fired by picking the gun, exactly as in the arena.
 */
export const VERBS = Object.freeze({
  route: Object.freeze({
    id: 'route', label: 'Route power', ap: 1, cooldown: 4,
    desc: 'Moves 55 % of a face in; the other three pay thirds.',
    use: 'Use when one face is about to take a volley: pick it, then click the face on the ring.',
  }),
  evade: Object.freeze({
    id: 'evade', label: 'Evasive manoeuvre', ap: 2, cooldown: 6,
    desc: 'Enemy accuracy −26, −2.5 more per unit of speed, capped at 45.',
    use: 'Use to break a firing solution while you close or run.',
  }),
  brace: Object.freeze({
    id: 'brace', label: 'Brace shields', ap: 1, cooldown: 0,
    desc: "Halves the hull damage of the next hit that lands.",
    use: 'Use just before a heavy volley lands.',
  }),
  boost: Object.freeze({
    id: 'boost', label: 'Boost', ap: 1, cooldown: 6,
    desc: 'The helm surges: every point flies twice as far for three rounds.',
    use: 'The only skill that adds speed — close the range or break away.',
  }),
  repair: Object.freeze({
    id: 'repair', label: 'Damage control', ap: 2, cooldown: 4,
    desc: 'The crew patches one part for 25 % of its pool.',
    use: 'Pick the part you cannot fight without, then send the crew.',
  }),
});

/** How long each verb holds, in rounds. */
export const VERB_ROUNDS = Object.freeze({ evade: 3, boost: 3 });
export const ROUTE_SHARE = 0.55;

/* ------------------------------------------------------------------ table -- */

/**
 * What a hull is worth in a fight. `shield` is the hull's whole reserve across four faces
 * (so a corvette's face is 16), `armor` is a flat subtraction after the face, `speed` sets
 * what an evasive manoeuvre is worth, and `rank` sizes the target for accuracy.
 */
export const BATTLE_HULLS = Object.freeze({
  scout: { class: 'fighter', shield: 32, armor: 1, speed: 200, rank: 0, initiative: 3, label: 'Scout', reach: 1335 * SECTOR_SCALE },
  corvette: { class: 'fighter', shield: 64, armor: 2, speed: 170, rank: 1, initiative: 2, label: 'Corvette', reach: 1335 * SECTOR_SCALE },
  colony: { class: 'warship', shield: 24, armor: 1, speed: 130, rank: 1, initiative: 1, label: 'Colony ship', reach: 1335 * SECTOR_SCALE },
  miner: { class: 'fighter', shield: 30, armor: 1, speed: 150, rank: 1, initiative: 1, label: 'Asteroid miner', reach: 1335 * SECTOR_SCALE },
  transport: { class: 'warship', shield: 44, armor: 1, speed: 160, rank: 1, initiative: 1, label: 'Transport', reach: 1296 * SECTOR_SCALE },
  research: { class: 'fighter', shield: 26, armor: 1, speed: 210, rank: 0, initiative: 3, label: 'Research ship', reach: 1335 * SECTOR_SCALE },
  cruiser: { class: 'warship', shield: 132, armor: 3, speed: 140, rank: 2, initiative: 1, label: 'Cruiser', reach: 1296 * SECTOR_SCALE },
  frigate: { class: 'fighter', shield: 84, armor: 2, speed: 190, rank: 1, initiative: 2, label: 'Frigate', reach: 1335 * SECTOR_SCALE },
  carrier: { class: 'destroyer', shield: 200, armor: 4, speed: 120, rank: 3, initiative: 0, label: 'Carrier', reach: 1500 * SECTOR_SCALE },
  battleship: { class: 'destroyer', shield: 330, armor: 6, speed: 100, rank: 3, initiative: 0, label: 'Battleship', reach: 1600 * SECTOR_SCALE },
  dreadnought: { class: 'destroyer', shield: 240, armor: 5, speed: 110, rank: 3, initiative: 0, label: 'Dreadnought', reach: 1296 * SECTOR_SCALE },
  titan: { class: 'destroyer', shield: 380, armor: 7, speed: 100, rank: 3, initiative: 0, label: 'Titan', reach: 1296 * SECTOR_SCALE },
  militia: { class: 'warship', shield: 60, armor: 2, speed: 0, rank: 2, initiative: 0, label: 'Colony batteries', reach: 1296 * SECTOR_SCALE },
});

/**
 * The arena's size law, kept as a ruler: a fighter is one unit long, a warship three and a
 * destroyer six (Battleships ADR-0074). A hull is drawn at its **class's** length, so two
 * fighters read as equals and a destroyer reads as a capital whatever art it wears.
 */
export const CLASS_SIZE = Object.freeze({ fighter: 1, warship: 3, destroyer: 6 });

/** One fighter, in arena units. Six of these are the 252 the map was tuned around. */
export const HULL_UNIT = 42 * SECTOR_SCALE;

/** How long a hull is drawn: fighter 840, warship 2 520, destroyer 5 040. */
export const hullLengthOf = (type) => HULL_UNIT * (CLASS_SIZE[BATTLE_HULLS[type]?.class] ?? CLASS_SIZE.fighter);

/** The pool every side draws on, every round: thrust and shields share it. */
export const BATTLE = Object.freeze({
  apPerRound: 6,
  apCap: 12,
  /**
   * The sphere a sector *is*: ten times the old arena (`SECTOR_REACH`), big enough to hold a star,
   * fields of stone and banks of gas with room between them. A captain flies anywhere inside it.
   */
  arenaRadius: 2435 * SECTOR_SCALE * SECTOR_REACH,
  /**
   * The zone a *fight* is fought in: the old arena, unchanged. Two fleets that meet deploy 29 000
   * apart at most and the guns reach across that, so a bigger sector must not stretch an
   * engagement — a round's thrust and a gun's reach are the same numbers they always were.
   */
  zoneRadius: 2435 * SECTOR_SCALE,
  /** WEGO: a round is resolved in this many equal ticks, after both sides have committed. */
  ticksPerRound: 6,
  /**
   * One action point of thrust adds this much velocity over the whole round, delivered
   * across its six ticks along the nose. Half of it is therefore carried in the first
   * tick and all of it by the last, which is what makes a burn a curve instead of a jab.
   */
  thrustPerPoint: 110 * SECTOR_SCALE,
  /** A helm point buys one round of the class's swing; 60° is the warship's budget. */
  turnDegrees: 60,
  /** How much of the nose–drift angle the drive closes each tick: the turn radius. */
  vector: 0.55,
  /** Turning costs a point of the pool about the same as a point of thrust. */
  turnAp: 1,
  /** Nose already within this many degrees of the mark: no turn to pay for. */
  turnSlack: 6,
  /** No hull flies faster than this, however many points it burns. */
  maxSpeed: 118 * SECTOR_SCALE,
  /** The helm trims the drift between rounds: momentum carries, but it bleeds off. */
  driftDecay: 0.8,
  /**
   * Aiming at a spot this far from where the target ends up costs 1 point of accuracy. It is a
   * length, so it scales with the map: 47 on the old 620-unit sector, 185 on the half-arena
   * one, 3 700 on the twenty-times one.
   */
  driftPerAccuracy: 185 * SECTOR_SCALE,
  /** …and no manoeuvre may cost more than this much accuracy. */
  driftPenaltyCap: 40,
  /** A brace halves the hull damage of the next hit that lands (the arena's 1/2). */
  braceNumerator: 1,
  braceDenominator: 2,
  /** Evasion: the arena's 26 points, plus 2.5 a unit of speed, capped at 45. */
  evadePenalty: 26,
  evadePerSpeed: 2.5,
  evadeCap: 45,
  /** A capital shooting a hull two ranks below aims 22 points worse (the arena's rule). */
  sizeAccPenalty: 22,
  /** A face drips back this share of its bank each round, never above its bank. */
  faceRegen: 0.1,
  /** The damage-control crew patches a quarter of a part's pool. */
  repairShare: 0.25,
  /** How many rounds of no damage at all before the fight is decided on the board. */
  quietRounds: 8,
  /** No face is ever smaller than this, whatever the hull's reserve divides to. */
  minFaceBank: 4,
});

/* ------------------------------------------------------------------- helm -- */

/**
 * How fast each class can swing its nose: degrees per tick. The arena's own bands, read
 * off its flight profiles (fighter 1.6, warship 0.6, destroyer 0.24), scaled to a round.
 * Held at a speed, this is the hull's **turn radius**: `speed ÷ rate`. A fighter at full
 * tilt turns inside 450 units; a destroyer needs more than 1100, so a capital commits to
 * its arc the way a ship of the line always did.
 */
export const TURN_PER_TICK = Object.freeze({ fighter: 15, warship: 10, destroyer: 6 });

/** Radians of nose swing per tick, from the hull's class. */
export const turnRateOf = (ship) => {
  const degrees = TURN_PER_TICK[BATTLE_HULLS[ship?.type]?.class] ?? TURN_PER_TICK.warship;
  return (degrees * Math.PI) / 180;
};

/** What one helm point buys in a whole round: the class's swing across all its ticks. */
export const turnBudgetOf = (ship) => turnRateOf(ship) * BATTLE.ticksPerRound;

/** The circle a hull can hold at `speed`, in units: `r = v / ω`. */
export const turnRadiusOf = (ship, speed = 0) => {
  const rate = turnRateOf(ship);
  return rate > 0 ? Math.max(0, Number(speed) || 0) / rate : Infinity;
};

/**
 * The reach a course is priced by: one point carries a hull `thrustPerPoint` a tick for the
 * round. The flight itself sums the per-tick push, so the last tick carries a little beyond
 * this figure — the price is rounded up to whole points either way.
 */
export const courseReach = (points = 1) => (
  (BATTLE.thrustPerPoint * Math.max(1, Number(points) || 1) * BATTLE.ticksPerRound) / 2
);

/* ---------------------------------------------------------------- the sector -- */

/**
 * The sector the fight happens in: the one world the galaxy put here, asteroid fields and gas
 * banks across a sphere ten times the old one (`SECTOR_REACH`), and the system's star on the edge
 * of it. Everything still flies in three dimensions.
 *
 * The crash law is the arena's own: a hull that flies into a body pays a tenth of its hull at
 * a reference speed of thirty, half again as much at full tilt, and a world hits harder than a
 * boulder because a world is not a boulder. Kinetic, so the shields never stop it — you hit the
 * rock with the hull. A rock breaks on the second impact; a world never does.
 */
export const SECTOR = Object.freeze({
  /** The world: a size-1 planet is 17 920 across, a size-5 one 29 280. */
  planetRadius: 377 * SECTOR_SCALE,
  planetPerSize: 71 * SECTOR_SCALE,
  // The volume is ten times the old arena, and the sky is filled with stone and gas until half of
  // it is taken — but no stone starts closer to the world than half its distance to the star
  // (2026-12-01).
  rocks: 3_000,
  rockRadius: { min: 150 * SECTOR_SCALE, max: 300 * SECTOR_SCALE },
  /**
   * A stone is never a rival to the world it orbits (the owner's rule, 2026-12-01): the largest is
   * this share of the world's own radius, so a size-1 world gets small boulders and a size-5 giant
   * gets big ones — and no asteroid ever draws bigger than the planet beside it.
   */
  rockShare: 0.42,
  /**
   * A stone's field reads this many of its own radii out, so a clump is a place in the sky rather
   * than a handful of specks: it is what a captain means by "the field over there". It is wide
   * because the stones are world-sized (see `rockShare`): a field is a good twenty to thirty
   * thousand units across, whichever world it lies off.
   */
  fieldReach: 4.6,
  /**
   * The owner's rule (2026-12-01): fill the empty sky, but leave **half** of the sector open water
   * for a fight. Measured in courses — see `sectorOpenShare` — so half of the ways through the
   * sector cross neither gas nor a field, and half do not.
   */
  openShare: 0.5,
  /** How many courses the gauge counts. The same chords for the same system, every time. */
  probes: 480,
  /** Half the way to the sun, at least: near space is the world's, not the belt's. */
  beltFloorShare: 0.5,
  /** And no further out than this share of the shell, so the rim stays open water. */
  beltCeilShare: 0.96,
  /**
   * Four shapes a system's stone can take, picked by the system's own seed: a tilted ring with
   * gaps in it, a handful of separate clumps, a broken stream, or a thin scatter with one knot.
   * Two worlds are meant to read as two places, not the same map with the stones moved about.
   */
  topographies: ['belt', 'clusters', 'stream', 'sparse'],
  /** A few giants among the pebbles: a landmark a course is laid round — as big as its world allows. */
  giantShare: 0.06,
  giantScale: 3.6,
  nebulas: { min: 8, max: 14 },
  nebulaRadius: { min: 2_000 * SECTOR_SCALE, max: 3_200 * SECTOR_SCALE },
  /** Banks keep this much clear of each other, so they read as places, not as one fog. */
  nebulaGap: 1_400 * SECTOR_SCALE,
  /**
   * The system's star, on the edge of the arena: far enough out that a course cannot reach it
   * (the board ends well inside), big enough to light the sector and to read as a sun.
   */
  star: { distance: 0.9, radius: 2_000 * SECTOR_SCALE },
  /** The deployment lanes stay clear, so nobody opens the fight inside a rock. */
  lane: {
    inner: 511 * SECTOR_SCALE,
    outer: 1_571 * SECTOR_SCALE,
    z: 1_178 * SECTOR_SCALE,
    y: 668 * SECTOR_SCALE,
  },
  crashShare: 0.1,
  crashReference: 118 * SECTOR_SCALE,
  crashFloor: 0.5,
  crashCeil: 1.5,
  worldHardness: 1.6,
  rockHits: 2,
  /** Two hulls that touch: a share of the closing speed each, kinetic like a rock. */
  bumpShare: 0.05,
  /** A crossing contact bounces with this much of its approach given back. */
  restitution: 0.5,
});

/** How fat each hull is for a collision or a gas bank, in arena units. */
export const SHIP_RADIUS = Object.freeze({
  scout: 55 * SECTOR_SCALE,
  corvette: 71 * SECTOR_SCALE,
  colony: 102 * SECTOR_SCALE,
  cruiser: 118 * SECTOR_SCALE,
  frigate: 86 * SECTOR_SCALE,
  carrier: 134 * SECTOR_SCALE,
  battleship: 150 * SECTOR_SCALE,
  dreadnought: 157 * SECTOR_SCALE,
  militia: 118 * SECTOR_SCALE,
});
export const shipRadiusOf = (ship) => SHIP_RADIUS[ship?.type] ?? 20 * SECTOR_SCALE;

/** A body's radius: a rock carries `r` for the renderer, a world carries `radius`. */
export const bodyRadiusOf = (body) => Math.max(0, Number(body?.radius ?? body?.r ?? 0));

const hashSeed = (text) => {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
};

/** A deterministic stream: the same world seed is the same battlefield on every machine. */
const stream = (seed) => () => {
  seed = (seed + 0x6d2b79f5) >>> 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

/** A point in the engagement sphere, biased outward so the middle stays flyable. */
function spherePoint(roll, radius) {
  const u = roll() * 2 - 1;
  const theta = roll() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  const r = radius * (0.42 + 0.58 * Math.cbrt(roll()));
  return { x: Math.cos(theta) * s * r, y: u * r, z: Math.sin(theta) * s * r };
}

/** A point in a ball, even by volume — the way the gauge samples the space a course may cross. */
function ballPoint(roll, radius) {
  const u = roll() * 2 - 1;
  const theta = roll() * Math.PI * 2;
  const s = Math.sqrt(Math.max(0, 1 - u * u));
  const r = radius * Math.cbrt(roll());
  return { x: Math.cos(theta) * s * r, y: u * r, z: Math.sin(theta) * s * r };
}

/** How far a point lies from the segment a→b. */
function segmentGap(a, b, point) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const length2 = dx * dx + dy * dy + dz * dz;
  const t = length2 > 0
    ? Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy + (point.z - a.z) * dz) / length2))
    : 0;
  return Math.hypot(a.x + dx * t - point.x, a.y + dy * t - point.y, a.z + dz * t - point.z);
}

/** How far out a stone's field reads: its own radius, times the rules' reach. */
const fieldReachOf = (rock) => Math.max(0, Number(rock?.r) || 0) * SECTOR.fieldReach;

/** The courses the gauge counts: the same chords for the same system, on every machine. */
function openProbes(key, count) {
  const roll = stream(hashSeed(`${key}|open`));
  const probes = [];
  for (let index = 0; index < count; index += 1) {
    probes.push({ a: ballPoint(roll, STATION_MAX), b: ballPoint(roll, STATION_MAX) });
  }
  return probes;
}

/**
 * Is a course free for combat — no stone's field between the two ends? A gas bank is **not** a wall: the owner's rule
 * (2026-12-02) is *"nebulas shouldnt have a hitbox it just should detect once the ship is inside it since then it can not
 * be targeted by enemies"*, so a course may be laid through a bank and it is the bank's sensors, not its surface, that
 * matter (`insideNebula`, `lineInNebula`).
 */
export function courseOpen(terrain, a, b) {
  return !(terrain?.rocks ?? []).some((rock) => !rock.destroyed && segmentGap(a, b, rock) <= fieldReachOf(rock));
}

/**
 * What share of the sector is open water: the fraction of courses through the space a captain may
 * fly in that miss every stone's field. The owner's rule is that this is half — the rest of the sky
 * is filled, and no more (`SECTOR.openShare`).
 */
export function sectorOpenShare(terrain, count = SECTOR.probes) {
  const probes = openProbes(terrain?.key ?? 'sector', count);
  const open = probes.filter(({ a, b }) => courseOpen(terrain, a, b)).length;
  return open / probes.length;
}

const inLane = (point) => {
  const box = SECTOR.lane;
  const x = Math.abs(point.x);
  return x >= box.inner && x <= box.outer && Math.abs(point.z) <= box.z && Math.abs(point.y) <= box.y;
};

/** How far a point is from the deployment box — zero inside it, the gap outside it. */
const distanceToLane = (point) => {
  const box = SECTOR.lane;
  const dx = Math.max(0, Math.abs(point.x) - box.outer, box.inner - Math.abs(point.x));
  const dy = Math.max(0, Math.abs(point.y) - box.y);
  const dz = Math.max(0, Math.abs(point.z) - box.z);
  return Math.hypot(dx, dy, dz);
};

/**
 * The furniture of one sector, generated from the system's own id so both captains — and the
 * rival's blind plan — agree about where the rocks are. Nothing here is random per call.
 */
export function sectorTerrain(system = {}) {
  const key = `${system.id ?? 'sector'}|${system.type ?? ''}`;
  const roll = stream(hashSeed(key));
  const size = Math.max(1, Math.min(5, Number(system.size) || 1));
  // The world's size is a rule, not a battlefield constant: `worldRadiusOf` in `empire-rules`
  // owns it, so the near limit a course may not cross and the planet drawn here agree.
  const radius = worldRadiusOf({ size });
  const clear = radius + 90 * SECTOR_SCALE;
  const rocks = [];
  const nebulas = [];

  // The gauge: a fixed set of courses through the space a captain may fly in, each of them either
  // open water or closed by gas or a stone's field. Bodies close courses as they are laid, so the
  // fill below always knows exactly how much of the sector is still open, and stops at the share
  // the owner asked for instead of guessing a number of stones.
  const probes = openProbes(key, SECTOR.probes);
  const openCourses = probes.map(() => true);
  let open = probes.length;
  const close = (body, reach) => {
    for (let index = 0; index < probes.length; index += 1) {
      if (!openCourses[index] || segmentGap(probes[index].a, probes[index].b, body) > reach) continue;
      openCourses[index] = false;
      open -= 1;
    }
  };

  // The star first: every other body is placed clear of it, and it is what the sector is lit by.
  // Its bearing comes from the seed, so the same system always has its sun in the same place.
  const starRadius = Math.round(SECTOR.star.radius);
  const azimuth = roll() * Math.PI * 2;
  // A star in the plane of its worlds, give or take: high enough that the sector is lit across the
  // belt, low enough that a captain looking at his world has the sun in the same frame.
  const elevation = 0.05 + roll() * 0.16;
  const starDistance = BATTLE.arenaRadius * SECTOR.star.distance;
  const star = {
    type: 'star',
    x: Math.round(Math.cos(azimuth) * Math.cos(elevation) * starDistance),
    y: Math.round(Math.sin(elevation) * starDistance),
    z: Math.round(Math.sin(azimuth) * Math.cos(elevation) * starDistance),
    r: starRadius,
  };
  // Nothing may be laid where the star is: a rock inside a sun is not a rock.
  const starClear = starRadius * 1.35;
  const awayFromStar = (point) => Math.hypot(point.x - star.x, point.y - star.y, point.z - star.z) > starClear;

  // The belt lies between the world and its star, and never round the world: the owner's rule
  // (2026-12-01) is that no stone starts closer than half the way out to the sun, so a sector's
  // near space is empty and the fields are somewhere a course is laid *to*.
  const beltFloor = starDistance * SECTOR.beltFloorShare;
  const beltCeil = BATTLE.arenaRadius * SECTOR.beltCeilShare;
  const bandSpan = beltCeil - beltFloor;
  /** The biggest a stone may be on this world: a share of its radius, never a rival to it. */
  const stoneCeiling = Math.round(radius * SECTOR.rockShare);
  // The field keeps its spread of sizes on a small world too: the range narrows with the ceiling
  // rather than piling every boulder up against it.
  const stoneMax = Math.min(SECTOR.rockRadius.max, stoneCeiling);
  const stoneMin = Math.min(SECTOR.rockRadius.min, Math.round(stoneMax * 0.55));

  /** A stone, if it is allowed there: in the band, out of the star, out of the lanes. */
  const stone = (point) => {
    if (rocks.length >= SECTOR.rocks) return false;
    const distance = Math.hypot(point.x, point.y, point.z);
    if (distance < beltFloor + 2 || distance > beltCeil) return false;
    if (!awayFromStar(point)) return false;
    if (inLane(point)) return false;
    // A belt is a spread of sizes, not a rack of identical boulders: two in five stones are
    // pebbles you can thread between, the rest are the boulders that decide a course — and now and
    // then a giant, which is a place rather than an obstacle. None of them outgrows the world.
    const giant = roll() < SECTOR.giantShare;
    const r = Math.min(stoneCeiling, Math.round((stoneMin + roll() * (stoneMax - stoneMin))
      * (giant ? SECTOR.giantScale : roll() < 0.4 ? 0.45 : 1)));
    const gap = Math.hypot(point.x - star.x, point.y - star.y, point.z - star.z);
    if (gap < starClear + r) return false;
    const rock = {
      id: `rock-${rocks.length}`, x: Math.round(point.x), y: Math.round(point.y), z: Math.round(point.z), r,
    };
    rocks.push(rock);
    close(rock, fieldReachOf(rock));
    return true;
  };
  /** A point anywhere in the belt: the band is a shell, so any bearing and any radius in it. */
  const inBand = () => spherePoint(roll, beltFloor + roll() * bandSpan);

  // The topography: the system's own seed picks one of four, so no two worlds read as one map.
  const kind = SECTOR.topographies[Math.floor(roll() * SECTOR.topographies.length) % SECTOR.topographies.length];

  if (kind === 'belt') {
    // A ring: a plane tilted off the ecliptic, stones along a few arcs with empty sky between them.
    const tilt = (roll() - 0.5) * 0.55;
    const spin = roll() * Math.PI * 2;
    const ringRadius = beltFloor + bandSpan * (0.2 + roll() * 0.5);
    const thickness = ringRadius * 0.045;
    const turn = (x, y, z) => {
      const lifted = { y: y * Math.cos(tilt) - z * Math.sin(tilt), z: y * Math.sin(tilt) + z * Math.cos(tilt) };
      return { x: x * Math.cos(spin) + lifted.z * Math.sin(spin), y: lifted.y, z: -x * Math.sin(spin) + lifted.z * Math.cos(spin) };
    };
    const arcs = 5 + Math.floor(roll() * 5);
    for (let arc = 0; arc < arcs; arc += 1) {
      const start = roll() * Math.PI * 2;
      const span = 0.3 + roll() * 0.85;
      const count = 8 + Math.floor(roll() * 15);
      for (let index = 0; index < count; index += 1) {
        const angle = start + (index / count) * span;
        const rr = ringRadius + (roll() * 2 - 1) * thickness;
        const point = { x: Math.cos(angle) * rr, y: (roll() * 2 - 1) * thickness, z: Math.sin(angle) * rr };
        stone(turn(point.x, point.y, point.z));
      }
    }
  } else if (kind === 'stream') {
    // A broken stream: debris torn along an orbit, following the belt's curve rather than cutting
    // across the middle of the system, with stones missing where the stream broke.
    const from = inBand();
    const to = inBand();
    const fromLength = Math.hypot(from.x, from.y, from.z) || 1;
    const toLength = Math.hypot(to.x, to.y, to.z) || 1;
    const fromDir = { x: from.x / fromLength, y: from.y / fromLength, z: from.z / fromLength };
    const toDir = { x: to.x / toLength, y: to.y / toLength, z: to.z / toLength };
    const span = fromLength * Math.acos(Math.max(-1, Math.min(1,
      fromDir.x * toDir.x + fromDir.y * toDir.y + fromDir.z * toDir.z))) || fromLength;
    const count = 90 + Math.floor(roll() * 70);
    for (let index = 0; index < count; index += 1) {
      const t = roll();
      const bend = { x: fromDir.x * (1 - t) + toDir.x * t, y: fromDir.y * (1 - t) + toDir.y * t, z: fromDir.z * (1 - t) + toDir.z * t };
      const bendLength = Math.hypot(bend.x, bend.y, bend.z) || 1;
      const rr = fromLength * (1 - t) + toLength * t + (roll() * 2 - 1) * span * 0.02;
      // A stream is a ribbon, not a line: the stones sit within a width of the curve, thickest along
      // its middle.
      const spread = span * (0.02 + roll() * 0.05);
      const jitter = () => (roll() * 2 - 1) ** 3 * spread;
      stone({
        x: (bend.x / bendLength) * rr + jitter(),
        y: (bend.y / bendLength) * rr + jitter() * 0.7,
        z: (bend.z / bendLength) * rr + jitter(),
      });
    }
  } else if (kind === 'sparse') {
    // Thin air and one knot: a handful of loners across the whole band, and a single small field.
    const loners = 70 + Math.floor(roll() * 55);
    for (let index = 0; index < loners; index += 1) stone(inBand());
    const knot = inBand();
    const spread = beltFloor * (0.03 + roll() * 0.04);
    const count = 14 + Math.floor(roll() * 16);
    for (let index = 0; index < count; index += 1) {
      stone({
        x: knot.x + (roll() * 2 - 1) * spread,
        y: knot.y + (roll() * 2 - 1) * spread * 0.7,
        z: knot.z + (roll() * 2 - 1) * spread,
      });
    }
  } else {
    // Clumps: a few separate fields, far apart, each its own size and its own density.
    const fields = 7 + Math.floor(roll() * 6);
    for (let field = 0; field < fields; field += 1) {
      const centre = inBand();
      const spread = beltFloor * (0.02 + roll() * 0.05);
      const count = 14 + Math.floor(roll() * 17);
      for (let index = 0; index < count; index += 1) {
        stone({
          x: centre.x + (roll() * 2 - 1) * spread,
          y: centre.y + (roll() * 2 - 1) * spread * 0.7,
          z: centre.z + (roll() * 2 - 1) * spread,
        });
      }
    }
  }

  // The gas first, because a bank is the big brush: a sphere of sky a hundred thousand across, laid
  // off the world and off the lanes, filling the room the stone cannot — near space has no stone in
  // it, but gas may drift there.
  const banks = SECTOR.nebulas.min + Math.floor(roll() * (SECTOR.nebulas.max - SECTOR.nebulas.min + 1));
  for (let index = 0; index < banks; index += 1) {
    let r = Math.round(SECTOR.nebulaRadius.min + roll() * (SECTOR.nebulaRadius.max - SECTOR.nebulaRadius.min));
    let centre = null;
    // A bank that will not fit at full size is laid smaller: the sector keeps its places to hide
    // even when the world is a size-5 giant and the shell is crowded.
    for (const share of [1, 0.82, 0.66, 0.52, 0.4]) {
      r = Math.round((SECTOR.nebulaRadius.min + roll() * (SECTOR.nebulaRadius.max - SECTOR.nebulaRadius.min)) * share);
      // The bank must fit between the world and the shell at *some* radius, or there is no place
      // for it; inside that band it is placed anywhere, so the banks fill the volume.
      const low = radius + r + 30 * SECTOR_SCALE;
      const high = BATTLE.arenaRadius * 0.86 - r;
      for (let tries = 0; tries < 240 && !centre && high > low; tries += 1) {
        const point = spherePoint(roll, low + roll() * (high - low));
        const distance = Math.hypot(point.x, point.y, point.z);
        // A bank sits off the world and off its neighbour: two banks are two places. It also stays
        // inside the shell, so the rim of the arena is never permanently blind — a fight that drifts
        // into a bank at the wall can neither shoot nor be shot and never ends.
        if (distance + r > BATTLE.arenaRadius * 0.9) continue;
        if (!awayFromStar({ x: point.x, y: point.y, z: point.z })) continue;
        // A bank around a deployment line would open every fight with both fleets blind, so the
        // whole sphere is kept out of the lanes, not just its centre.
        if (distanceToLane(point) < r) continue;
        if (nebulas.some((bank) => Math.hypot(point.x - bank.x, point.y - bank.y, point.z - bank.z) < bank.r + r + SECTOR.nebulaGap * 0.6)) continue;
        centre = point;
      }
      if (centre) break;
    }
    if (!centre) continue;
    const bank = { id: `nebula-${index}`, x: Math.round(centre.x), y: Math.round(centre.y), z: Math.round(centre.z), r };
    nebulas.push(bank);
    // A bank closes no course: it is a place to hide, not a wall (`courseOpen`). Only its own spacing keeps it clear of
    // its neighbours, so the fog reads as separate places.
  }

  // Then the fill, which is the owner's rule rather than a shape: half the sky is open water and
  // half is taken, measured in courses. Stones go where the fields already are — a clump thickens
  // before a new one is born — and only now and then into open sky, so the map grows fuller without
  // turning into gravel. The loop stops the moment the gauge reads the share, so a busy sector is
  // never packed past it.
  const openTarget = Math.round(probes.length * SECTOR.openShare);
  for (let guard = 0; open > openTarget && rocks.length < SECTOR.rocks && guard < 12_000; guard += 1) {
    // A field thickens before a new one is born — but only while there is stone left to spare. A bank no longer closes
    // courses (`courseOpen`), so the whole half-empty sky is filled by stones now, and clumping all the way to the cap
    // would run out of stone with the gauge still short. Toward the end the fill spreads into open sky, which closes
    // more courses for the same number of stones.
    const spare = 1 - rocks.length / SECTOR.rocks;
    const anchor = rocks.length && roll() < 0.72 * spare ? rocks[Math.floor(roll() * rocks.length)] : null;
    if (!anchor) {
      stone(inBand());
    } else {
      const spread = fieldReachOf(anchor) * (1.05 + roll() * 1.5);
      stone({
        x: anchor.x + (roll() * 2 - 1) * spread,
        y: anchor.y + (roll() * 2 - 1) * spread * 0.7,
        z: anchor.z + (roll() * 2 - 1) * spread,
      });
    }
  }

  return { planet: { type: system.type ?? 'barren', size, x: 0, y: 0, z: 0, radius }, star, rocks, nebulas, kind, key };
}

/** Is this point inside a gas bank? A bank is a blackout for sensors and for guns. */
export const insideNebula = (terrain, point, pad = 0) => (terrain?.nebulas ?? [])
  .some((bank) => Math.hypot(point.x - bank.x, point.y - bank.y, point.z - bank.z) <= bank.r + pad);

/** Does the segment a→b cross a bank? A bank swallows a shot whole, whatever it was aimed at. */
export function lineInNebula(terrain, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const dz = b.z - a.z;
  const length2 = dx * dx + dy * dy + dz * dz;
  for (const bank of terrain?.nebulas ?? []) {
    const t = length2 > 0
      ? Math.max(0, Math.min(1, ((bank.x - a.x) * dx + (bank.y - a.y) * dy + (bank.z - a.z) * dz) / length2))
      : 0;
    const px = a.x + dx * t;
    const py = a.y + dy * t;
    const pz = a.z + dz * t;
    if (Math.hypot(px - bank.x, py - bank.y, pz - bank.z) <= bank.r) return true;
  }
  return false;
}

/** The body a hull is inside of, if any: the world first, then the belt, then the star. */
export function bodyUnder(terrain, ship) {
  if (!terrain || !ship) return null;
  const radius = shipRadiusOf(ship);
  const planet = terrain.planet;
  if (planet && Math.hypot(ship.x - planet.x, ship.y - planet.y, ship.z - planet.z) < bodyRadiusOf(planet) + radius) {
    return { body: planet, world: true, name: 'the planet' };
  }
  for (const rock of terrain.rocks ?? []) {
    if (rock.destroyed) continue;
    if (Math.hypot(ship.x - rock.x, ship.y - rock.y, ship.z - rock.z) < rock.r + radius) {
      return { body: rock, world: false, name: 'an asteroid' };
    }
  }
  const star = terrain.star;
  if (star && Math.hypot(ship.x - star.x, ship.y - star.y, ship.z - star.z) < bodyRadiusOf(star) + radius) {
    return { body: star, world: true, name: 'the star' };
  }
  return null;
}

/**
 * The first body a moving hull meets along a tick, not merely the one it ends inside of. The
 * hull is a sphere of `radius` swept along the segment `from → to`, and each body is a sphere,
 * so the contact is the earliest root of `|from + (to − from)t − centre|² = (body + hull)²`.
 * That is what stops a fast hull clipping through a pebble between two sampled positions, and
 * the preview and the resolver both use it, so the ghost stops where the hull will.
 */
export function sweptBodyHit(terrain, from, to, radius = 0) {
  if (!terrain || !from || !to) return null;
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dz = to.z - from.z;
  const length2 = dx * dx + dy * dy + dz * dz;
  let best = null;
  const probe = (body, world, name) => {
    const reach = bodyRadiusOf(body) + radius;
    const ox = from.x - body.x;
    const oy = from.y - body.y;
    const oz = from.z - body.z;
    const outside = ox * ox + oy * oy + oz * oz - reach * reach;
    const along = ox * dx + oy * dy + oz * dz;
    let t = 0;
    if (outside > 0) {
      if (length2 <= 0) return;
      const discriminant = along * along - length2 * outside;
      if (discriminant < 0) return;
      t = (-along - Math.sqrt(discriminant)) / length2;
      if (t < 0 || t > 1) return;
    } else if (along >= 0) {
      // Already on the face or inside it and moving out: that is the bounce leaving, not a hit.
      return;
    }
    const px = from.x + dx * t;
    const py = from.y + dy * t;
    const pz = from.z + dz * t;
    let nx = px - body.x;
    let ny = py - body.y;
    let nz = pz - body.z;
    const span = Math.hypot(nx, ny, nz);
    if (span < 1e-9) {
      // A hull starting at a body's centre has no normal of its own; hit it the way it came in.
      nx = -dx;
      ny = -dy;
      nz = -dz;
      const back = Math.hypot(nx, ny, nz) || 1;
      nx /= back;
      ny /= back;
      nz /= back;
    } else {
      nx /= span;
      ny /= span;
      nz /= span;
    }
    if (!best || t < best.t) {
      best = {
        body,
        world,
        name,
        t,
        point: { x: body.x + nx * reach, y: body.y + ny * reach, z: body.z + nz * reach },
        normal: { x: nx, y: ny, z: nz },
      };
    }
  };
  if (terrain.planet) probe(terrain.planet, true, 'the planet');
  for (const rock of terrain.rocks ?? []) {
    if (!rock.destroyed) probe(rock, false, 'an asteroid');
  }
  if (terrain.star) probe(terrain.star, true, 'the star');
  return best;
}

/**
 * The first moment two hulls touch during a tick: both are spheres moved from where they began
 * the tick to where they ended it, and the gap is `d0 + (vOne − vTwo)t`. The earliest root of
 * `|gap| = rOne + rTwo` is the contact, with the positions and the normal at that instant.
 * Two hulls that cross in one tick without either ending on the other are exactly what the
 * discrete test misses.
 */
export function sweptShipHit(one, two, fromOne, fromTwo) {
  if (!one || !two || !fromOne || !fromTwo) return null;
  const reach = shipRadiusOf(one) + shipRadiusOf(two);
  const dx = fromOne.x - fromTwo.x;
  const dy = fromOne.y - fromTwo.y;
  const dz = fromOne.z - fromTwo.z;
  const rx = (one.x - fromOne.x) - (two.x - fromTwo.x);
  const ry = (one.y - fromOne.y) - (two.y - fromTwo.y);
  const rz = (one.z - fromOne.z) - (two.z - fromTwo.z);
  const a = rx * rx + ry * ry + rz * rz;
  const b = 2 * (dx * rx + dy * ry + dz * rz);
  const c = dx * dx + dy * dy + dz * dz - reach * reach;
  // Already touching at the tick's start: the discrete rule owns that contact, not the sweep.
  if (c <= 0 || a <= 0) return null;
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;
  const t = (-b - Math.sqrt(discriminant)) / (2 * a);
  if (t < 0 || t > 1) return null;
  const gx = dx + rx * t;
  const gy = dy + ry * t;
  const gz = dz + rz * t;
  const span = Math.hypot(gx, gy, gz) || 1;
  return {
    t,
    reach,
    normal: { x: -gx / span, y: -gy / span, z: -gz / span },
    one: {
      x: fromOne.x + (one.x - fromOne.x) * t,
      y: fromOne.y + (one.y - fromOne.y) * t,
      z: fromOne.z + (one.z - fromOne.z) * t,
    },
    two: {
      x: fromTwo.x + (two.x - fromTwo.x) * t,
      y: fromTwo.y + (two.y - fromTwo.y) * t,
      z: fromTwo.z + (two.z - fromTwo.z) * t,
    },
  };
}

/* ----------------------------------------------------------------- helpers -- */

const clone = (value) => JSON.parse(JSON.stringify(value));
const fail = (why) => ({ ok: false, why });
const gapOf = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

/* --------------------------------------------------------------- geometry -- */

/**
 * The face of `target` that bears on `shooter`, from the target's own rotation. Forward is
 * `(sin yaw, cos yaw)` in the battle plane, so a hull turned to face its enemy shows its
 * fore face and a hull running away shows its aft.
 */
/**
 * A hull's attitude is three-dimensional: `yaw` about the vertical and `pitch` above the
 * ecliptic, in the same convention the arena flies — yaw 0 points down +z, and pitch lifts the
 * nose. These four helpers are the whole frame of a ship: where its nose points, which way is
 * up, which way is starboard, and how to get back to (yaw, pitch) from a direction.
 */
export function forwardOf(ship) {
  const yaw = Number(ship?.yaw) || 0;
  const pitch = Number(ship?.pitch) || 0;
  const cos = Math.cos(pitch);
  return { x: Math.sin(yaw) * cos, y: Math.sin(pitch), z: Math.cos(yaw) * cos };
}

export function upOf(ship) {
  const yaw = Number(ship?.yaw) || 0;
  const pitch = Number(ship?.pitch) || 0;
  const sin = Math.sin(pitch);
  return { x: -Math.sin(yaw) * sin, y: Math.cos(pitch), z: -Math.cos(yaw) * sin };
}

/** Starboard is up × forward, so (forward, up, starboard) is a right-handed frame. */
export function starboardOf(ship) {
  const yaw = Number(ship?.yaw) || 0;
  return { x: Math.cos(yaw), y: 0, z: -Math.sin(yaw) };
}

/** The attitude that points a nose down `vector`. */
export function attitudeOf(vector) {
  const head = unit(vector);
  return { yaw: Math.atan2(head.x, head.z), pitch: Math.asin(Math.max(-1, Math.min(1, head.y))) };
}

/**
 * Which shield face a shot meets, solved in the hull's own frame: the bearing of the shooter is
 * taken in 3D and read as an azimuth around the hull's long axis, so a hull that has pitched its
 * nose up presents its **fore** face to a gun below it. A shot that comes from dead overhead has
 * no azimuth at all, and there the pitch decides: nose up shows the fore, nose down the aft.
 */
export function bearingFace(target, shooter) {
  const forward = forwardOf(target);
  const starboard = starboardOf(target);
  const up = upOf(target);
  const dx = shooter.x - target.x;
  const dy = (shooter.y ?? 0) - (target.y ?? 0);
  const dz = shooter.z - target.z;
  const ahead = dx * forward.x + dy * forward.y + dz * forward.z;
  const across = dx * starboard.x + dy * starboard.y + dz * starboard.z;
  const above = dx * up.x + dy * up.y + dz * up.z;
  if (Math.hypot(ahead, across) < Math.abs(above) * 0.5) {
    // Straight above or below: the face that is turned up is the one being shot at.
    return forward.y >= 0 ? 'fore' : 'aft';
  }
  const azimuth = Math.atan2(across, ahead);
  const quarter = Math.PI / 4;
  if (Math.abs(azimuth) <= quarter) return 'fore';
  if (Math.abs(azimuth) >= Math.PI - quarter) return 'aft';
  return azimuth > 0 ? 'starboard' : 'port';
}

/** The yaw that points a hull at a place. */
export const yawToward = (ship, point) => Math.atan2(point.x - ship.x, point.z - ship.z);

/** The angle between two directions, in radians. */
export function angleBetween(a, b) {
  const one = unit(a);
  const two = unit(b);
  return Math.acos(Math.max(-1, Math.min(1, one.x * two.x + one.y * two.y + one.z * two.z)));
}

const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});

/** Rodrigues: rotate `v` about the unit axis `axis` by `angle` radians. */
function spin(v, axis, angle) {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const turn = cross(axis, v);
  const along = axis.x * v.x + axis.y * v.y + axis.z * v.z;
  return unit({
    x: v.x * cos + turn.x * sin + axis.x * along * (1 - cos),
    y: v.y * cos + turn.y * sin + axis.y * along * (1 - cos),
    z: v.z * cos + turn.z * sin + axis.z * along * (1 - cos),
  });
}

/** Rotate `from` toward `to` by at most `maxAngle` radians, on the short great circle. */
export function rotateToward(from, to, maxAngle) {
  const one = unit(from);
  const two = unit(to);
  const angle = angleBetween(one, two);
  if (angle <= maxAngle || angle < 1e-6) return two;
  const sin = Math.sin(angle);
  if (Math.abs(sin) > 1e-6) {
    const a = Math.sin((1 - maxAngle / angle) * angle) / sin;
    const b = Math.sin((maxAngle / angle) * angle) / sin;
    return unit({ x: one.x * a + two.x * b, y: one.y * a + two.y * b, z: one.z * a + two.z * b });
  }
  // Antiparallel: the great circle is undefined, so pick one and swing along it — half a turn is
  // still half a turn, and a hull does not come about instantly because the mark is astern.
  let axis = unit(cross(one, { x: 0, y: 1, z: 0 }));
  if (!axis.x && !axis.y && !axis.z) axis = unit(cross(one, { x: 1, y: 0, z: 0 }));
  return spin(one, axis, maxAngle);
}

/* ---------------------------------------------------------------- pricing -- */

/**
 * What one shot costs a shielded target — the arena's own arithmetic, ported whole:
 * pierce goes straight through, drain burns the generator, the rest is stopped by the
 * bearing face, and whatever is left meets the armour.
 */
export function priceShot({ weapon, damage, shield = 0, armor = 0 }) {
  const amount = Math.max(0, Number(damage) || 0);
  const pierced = Math.min(amount, Math.max(0, Number(weapon?.pierce) || 0));
  const drain = Math.max(0, Number(weapon?.drain) || 0);
  let remaining = amount - pierced;
  let bank = Math.max(0, Number(shield) || 0);
  const before = bank;
  let absorbed = 0;
  if (drain > 0) {
    absorbed = Math.min(bank, drain);
    bank -= absorbed;
  }
  const soaked = Math.min(bank, remaining);
  bank -= soaked;
  remaining -= soaked;
  absorbed += soaked;
  return Object.freeze({
    absorbed,
    dealt: Math.max(0, remaining + pierced - Math.max(0, Number(armor) || 0)),
    shield: bank,
    breached: before > 0 && bank <= 0,
  });
}

/** How hard a shot is to land: accuracy, worse against a smaller hull, worse into a dodge. */
export function hitChance(weapon, attacker, target) {
  const rankGap = Math.max(0, (attacker?.rank ?? 0) - (target?.rank ?? 0) - 1);
  const dodge = (target?.evade ?? 0) > 0
    ? Math.min(BATTLE.evadeCap, BATTLE.evadePenalty + BATTLE.evadePerSpeed * ((target?.speed ?? 0) / 10))
    : 0;
  const chance = (weapon?.acc ?? 90) - rankGap * BATTLE.sizeAccPenalty - dodge;
  return Math.max(5, Math.min(95, Math.round(chance)));
}

/* ------------------------------------------------------------------ ships -- */

const faceBank = (shield) => Math.max(BATTLE.minFaceBank, Math.round((Number(shield) || 0) / SHIELD_FACES.length));

const partsFor = (type) => {
  const hull = Math.max(1, Math.round(SHIPS[type]?.hull ?? 20));
  const pool = (share) => Math.max(1, Math.round(hull * share));
  return {
    weapons: { value: pool(PART_SHARES.weapons), max: pool(PART_SHARES.weapons) },
    engines: { value: pool(PART_SHARES.engines), max: pool(PART_SHARES.engines) },
    steering: { value: pool(PART_SHARES.steering), max: pool(PART_SHARES.steering) },
    hull: { value: hull, max: hull },
  };
};

function makeShip(seat, type, index, place, facing, tech = 0) {
  const stats = BATTLE_HULLS[type] ?? BATTLE_HULLS.corvette;
  const arms = SHIPS[type] ?? SHIPS.corvette;
  // The hull's development path: its signature skill and every refit it has taken, added to
  // the class's own numbers. This is the only place a refit becomes a number in a fight.
  const refit = hullTechOf(type, tech);
  const bank = faceBank(stats.shield + refit.shield);
  const faces = {};
  for (const face of SHIELD_FACES) faces[face] = { value: bank, bank };
  const book = type === 'militia' ? ['ion-burst'] : (CLASS_GUNS[stats.class] ?? CLASS_GUNS.fighter);
  const guns = [...book, ...refit.guns];
  return {
    id: `${seat}-${type}-${index}`,
    seat,
    type,
    label: stats.label,
    shipClass: stats.class,
    rank: stats.rank,
    initiative: stats.initiative,
    attack: arms.attack ?? 0,
    armor: stats.armor + refit.armor,
    speed: stats.speed + refit.speed,
    reach: stats.reach,
    tier: Math.max(0, Math.min(3, Math.floor(Number(tech) || 0))),
    yaw: facing,
    pitch: 0,
    faces,
    parts: partsFor(type),
    guns: [...guns],
    cooldowns: {},
    verbs: {},
    braced: false,
    evade: 0,
    boost: 0,
    /** WEGO: a hull keeps its momentum between rounds, in units per tick. */
    velocity: { x: 0, y: 0, z: 0 },
    x: place.x,
    y: place.y,
    z: place.z,
  };
}

/** A ship's current hull points: the hull part is the ship's life, as in the arena. */
export const hullOf = (ship) => Math.max(0, Math.round(ship?.parts?.hull?.value ?? 0));
export const maxHullOf = (ship) => Math.max(1, Math.round(ship?.parts?.hull?.max ?? 1));

/**
 * A hull laid out for display, not for a fight: the sector view draws the same ships the
 * battle would, so a captain sees the faces and the parts he will be spending.
 */
export function dressHull(type, { id, seat = 'neutral', x = 0, y = 0, z = 0, yaw = 0, pitch = 0, hull = null, tech = 0 } = {}) {
  const ship = makeShip(seat, type, 0, { x, y, z }, yaw, tech);
  ship.pitch = pitch;
  if (id) ship.id = id;
  if (typeof hull === 'number' && hull > 0 && hull < ship.parts.hull.max) {
    const share = hull / ship.parts.hull.max;
    ship.parts.hull.value = Math.max(1, Math.round(hull));
    for (const part of PART_KEYS) {
      if (part === 'hull') continue;
      ship.parts[part].value = Math.max(1, Math.round(ship.parts[part].max * share));
    }
    for (const face of SHIELD_FACES) ship.faces[face].value = Math.max(0, Math.round(ship.faces[face].bank * share));
  }
  return ship;
}

/**
 * A battle from the fleets that met: attackers on one arc pointing in, defenders on the
 * other, and a colony's batteries at the middle. Every hull opens the fight bow-on to the
 * middle, so the first round is about the shields rather than about a scramble.
 */
export function createBattle({ id, system, attackerSeat, defenderSeat, attackers = [], defenders = [], militia = 0, names = {}, tech = {}, rng = () => 0.5 }) {
  const ships = [];
  const terrain = sectorTerrain(system);
  // The lines form up well out from the world — on the half-arena map a line 120 clear of the
  // planet's face is a line that flies into it on its first burn.
  const hullTypes = (fleets) => fleets
    .flatMap((fleet) => fleet.ships.map((ship) => ship.type))
    .filter((type) => isCombatHull(type));
  const line = (fleets, seat, sign) => {
    const hulls = hullTypes(fleets);
    const base = Math.round(Math.max(terrain.planet.radius + 260 * SECTOR_SCALE, BATTLE.zoneRadius * 0.4));
    hulls.forEach((type, index) => {
      // The spacing is in hull radii, not in a number: a line 150 apart was roomy when a cruiser
      // was 30 wide, and it is a collision on the half-arena map.
      const spread = (index - (hulls.length - 1) / 2) * 590 * SECTOR_SCALE;
      const depth = base + (index % 2) * 90 * SECTOR_SCALE + rng() * 40 * SECTOR_SCALE;
      ships.push(makeShip(seat, type, index, {
        x: Math.round(sign * depth),
        y: Math.round(spread * 0.35),
        z: Math.round(spread),
      }, sign < 0 ? Math.PI / 2 : -Math.PI / 2, tech?.[seat]?.[type] ?? 0));
    });
  };
  line(attackers, attackerSeat, -1);
  line(defenders, defenderSeat, 1);
  if (militia > 0) {
    // The batteries stand in orbit, not at the world's centre: a hull inside the planet can never
    // be reached, and a fight whose last defender is unreachable never ends.
    const stand = terrain.planet.radius + 80 * SECTOR_SCALE;
    const battery = makeShip(defenderSeat, 'militia', 0, { x: 0, y: 0, z: Math.round(stand) }, -Math.PI / 2);
    battery.parts.hull = { value: militia, max: militia };
    ships.push(battery);
  }
  const seats = [attackerSeat, defenderSeat];
  // The sector is the world the galaxy put here: one planet, a belt and two gas banks. A hull
  // that the belt would have spawned inside is nudged to the rock's face before the first round.
  for (const ship of ships) {
    const clash = bodyUnder(terrain, ship);
    if (!clash) continue;
    const normal = unit({ x: ship.x - clash.body.x, y: ship.y - clash.body.y, z: ship.z - clash.body.z });
    const push = bodyRadiusOf(clash.body) + shipRadiusOf(ship) + 8 * SECTOR_SCALE;
    // A hull sitting exactly on a body's centre has no face to be pushed to: +x is as good a
    // bearing as any. A hull merely *level* with it keeps its own bearing — the fallback is for
    // the degenerate case, not for every zero component.
    const face = normal.x || normal.y || normal.z ? normal : { x: 1, y: 0, z: 0 };
    ship.x = Math.round(clash.body.x + face.x * push);
    ship.y = Math.round(clash.body.y + face.y * push);
    ship.z = Math.round(clash.body.z + face.z * push);
  }
  const battle = {
    id,
    system: system.id,
    systemName: system.name,
    /** The world under the fight, drawn at the middle of the arena. */
    world: { type: terrain.planet.type, radius: terrain.planet.radius, y: 0 },
    terrain,
    round: 1,
    /** WEGO: nobody is "up" — both sides write their round at the same time. */
    upNow: attackerSeat,
  active: attackerSeat,
    ap: { [attackerSeat]: BATTLE.apPerRound, [defenderSeat]: BATTLE.apPerRound },
    seats,
    names: { [attackerSeat]: names[attackerSeat] ?? 'Attacker', [defenderSeat]: names[defenderSeat] ?? 'Defender' },
    owner: defenderSeat,
    /** The round being written, one order list per seat, and how much of the pool each has spent. */
    plans: {
      [attackerSeat]: { orders: [], spent: 0 },
      [defenderSeat]: { orders: [], spent: 0 },
    },
    ready: { [attackerSeat]: false, [defenderSeat]: false },
    /** The last resolved round's frames, for the page to replay. */
    frames: [],
    ships,
    log: [{
      round: 1,
      text: `${system.name}: ${names[attackerSeat] ?? 'the attack'} falls on ${hullTypes(defenders).length ? `${names[defenderSeat] ?? 'the defence'}'s fleet` : 'the colony batteries'}.`,
    }],
    done: Boolean(!ships.some((ship) => ship.seat === attackerSeat) || !ships.some((ship) => ship.seat === defenderSeat)),
    winner: null,
  };
  if (battle.done) battle.winner = battle.ships.some((ship) => ship.seat === attackerSeat) ? attackerSeat : defenderSeat;
  return battle;
}

/* ----------------------------------------------------------------- queries -- */

export const battleShipOf = (battle, id) => battle.ships.find((ship) => ship.id === id) ?? null;
export const battleShipsOf = (battle, seat) => battle.ships.filter((ship) => ship.seat === seat);
export const battleSeats = (battle) => [...new Set(battle.ships.map((ship) => ship.seat))].sort();
export const battleApOf = (battle, seat) => battle.ap?.[seat] ?? 0;

/** What a hull can still do, from its parts: no guns, no shot; no drive, no way; no jets, no turn. */
export function capabilities(ship) {
  return Object.freeze({
    fire: (ship?.parts?.weapons?.value ?? 0) > 0,
    thrust: (ship?.parts?.engines?.value ?? 0) > 0,
    steer: (ship?.parts?.steering?.value ?? 0) > 0,
    alive: hullOf(ship) > 0,
  });
}

/** A gun is ready when its clock has run out and the hull still has guns. */
export function gunReady(ship, weaponId) {
  if (!WEAPONS[weaponId]) return false;
  if (!capabilities(ship).fire) return false;
  return (ship.cooldowns?.[weaponId] ?? 0) <= 0;
}

/** `Colony batteries` → `Colony batteries'`, `Hull` → `Hull's`: a name in a log line. */
const possessive = (label = '') => (/s$/i.test(label) ? `${label}'` : `${label}'s`);

/* ------------------------------------------------------------------- plan -- */

/**
 * A course to a mark is priced by how far the mark is: one point of thrust carries a hull
 * `courseReach(1)` units, so a near mark costs one point and a far one three — the same
 * three-point ceiling a written burn has. A mark off the nose also needs the helm, which is
 * one more point.
 */
export function coursePoints(ship, to) {
  const gap = Math.hypot((to?.x ?? 0) - ship.x, (to?.y ?? 0) - ship.y, (to?.z ?? 0) - ship.z);
  return Math.max(1, Math.min(3, Math.ceil(gap / courseReach(1))));
}

/** Does flying at that mark need the nose swung first? */
export function courseNeedsTurn(ship, to) {
  const toward = { x: (to?.x ?? 0) - ship.x, y: (to?.y ?? 0) - ship.y, z: (to?.z ?? 0) - ship.z };
  return angleBetween(forwardOf(ship), toward) > (BATTLE.turnSlack * Math.PI) / 180;
}

/** What one order costs from the pool. The client shows it, the server charges it. */
export function battleOrderCost(order) {
  if (!order) return 0;
  if (order.kind === 'fire') return 0;
  if (order.kind === 'thrust') return Math.max(1, Math.min(3, Math.round(Number(order.points) || 1)));
  if (order.kind === 'move') {
    return Math.max(1, Math.min(3, Math.round(Number(order.points) || 1))) + (order.turn ? 1 : 0);
  }
  if (order.kind === 'turn') return 1;
  return VERBS[order.kind]?.ap ?? 1;
}

/** The round being written by one seat. */
export const battlePlanOf = (battle, seat) => battle?.plans?.[seat] ?? { orders: [], spent: 0 };

/** The point a shooter should aim at to hit a moving hull with a given gun. */
export function leadPoint(ship, target, weapon) {
  const ticks = Math.max(0, (weapon?.lead ?? 1) - 1);
  const v = target?.velocity ?? { x: 0, y: 0, z: 0 };
  return {
    x: target.x + v.x * ticks,
    y: target.y + v.y * ticks,
    z: target.z + v.z * ticks,
  };
}

/** Whether a gun reaches the lead point of this target, which is what the server prices. */
export function gunReaches(ship, target, weapon) {
  if (!ship || !target || !weapon) return false;
  return gapOf(ship, leadPoint(ship, target, weapon)) <= weapon.reach;
}

const unit = (dir) => {
  const length = Math.hypot(dir.x, dir.y, dir.z);
  if (!length) return { x: 0, y: 0, z: 0 };
  return { x: dir.x / length, y: dir.y / length, z: dir.z / length };
};

const clampSpeed = (velocity) => {
  const speed = Math.hypot(velocity.x, velocity.y, velocity.z);
  if (speed <= BATTLE.maxSpeed) return velocity;
  const scale = BATTLE.maxSpeed / speed;
  return { x: velocity.x * scale, y: velocity.y * scale, z: velocity.z * scale };
};

/* ------------------------------------------------------------------ flight -- */

/**
 * The helm one hull has written into this round, as a single flight: the last mark it was
 * given, the points of thrust it will burn, and the swing its class allows. A course is a
 * *curve* — each tick the nose swings toward the mark at the class's rate, the drive vectors
 * the drift toward the nose, and the burn is spread across the ticks — so a hull that comes
 * about flies an arc instead of snapping to a new heading.
 */
export function flightPlanOf(ship, orders = []) {
  const moves = orders.filter((order) => order.kind === 'move');
  const turns = orders.filter((order) => order.kind === 'turn');
  const thrusts = orders.filter((order) => order.kind === 'thrust');
  const points = [...moves, ...thrusts].reduce((sum, order) => (
    sum + Math.max(1, Math.min(3, Math.round(Number(order.points) || 1)))
  ), 0);
  const move = moves.at(-1) ?? null;
  const turn = turns.at(-1) ?? null;
  const bearing = move
    ? { x: (move.to?.x ?? 0) - ship.x, y: (move.to?.y ?? 0) - ship.y, z: (move.to?.z ?? 0) - ship.z }
    : turn?.forward ?? null;
  const helm = turns.length + moves.filter((order) => order.turn).length;
  return Object.freeze({
    points,
    bearing: bearing && (bearing.x || bearing.y || bearing.z) ? unit(bearing) : null,
    turnPerTick: helm > 0 ? (turnBudgetOf(ship) * helm) / BATTLE.ticksPerRound : 0,
    boost: (ship.boost ?? 0) > 0 || orders.some((order) => order.kind === 'boost'),
  });
}

/** The part of a flight that changes tick by tick. */
function makeFlight(ship, plan) {
  return {
    ...plan,
    forward: forwardOf(ship),
    velocity: { ...(ship.velocity ?? { x: 0, y: 0, z: 0 }) },
    yaw: Number(ship.yaw) || 0,
    pitch: Number(ship.pitch) || 0,
  };
}

/**
 * Fly one tick: swing the nose, vector the drift behind it, burn, and move. The nose is the
 * promise; the drift lags it by a share each tick, which is exactly the turn radius.
 */
function flyTick(ship, flight) {
  // Collisions and the shell write back onto the hull's velocity between ticks: the flight
  // takes the hull's own number as the truth every tick.
  if (ship.velocity) flight.velocity = { ...ship.velocity };
  const caps = capabilities(ship);
  if (flight.bearing && flight.turnPerTick > 0 && caps.steer) {
    flight.forward = rotateToward(flight.forward, flight.bearing, flight.turnPerTick);
    ({ yaw: flight.yaw, pitch: flight.pitch } = attitudeOf(flight.forward));
  }
  if (flight.points > 0 && caps.thrust) {
    const speed = Math.hypot(flight.velocity.x, flight.velocity.y, flight.velocity.z);
    if (speed > 0) {
      const dir = rotateToward(flight.velocity, flight.forward, angleBetween(flight.velocity, flight.forward) * BATTLE.vector);
      flight.velocity = { x: dir.x * speed, y: dir.y * speed, z: dir.z * speed };
    }
    const push = (BATTLE.thrustPerPoint * flight.points * (flight.boost ? 2 : 1)) / BATTLE.ticksPerRound;
    flight.velocity = clampSpeed({
      x: flight.velocity.x + flight.forward.x * push,
      y: flight.velocity.y + flight.forward.y * push,
      z: flight.velocity.z + flight.forward.z * push,
    });
  }
  ship.x += flight.velocity.x;
  ship.y += flight.velocity.y;
  ship.z += flight.velocity.z;
  ship.yaw = flight.yaw;
  ship.pitch = flight.pitch;
  ship.velocity = { ...flight.velocity };
  return flight;
}

/** The shell is a wall: the outward part of a drift is taken off and the hull slides along it. */
function holdInsideSphere(ship) {
  const radius = Math.hypot(ship.x, ship.y, ship.z);
  if (radius <= BATTLE.zoneRadius) return 0;
  const scale = BATTLE.zoneRadius / radius;
  ship.x *= scale;
  ship.y *= scale;
  ship.z *= scale;
  const normal = { x: ship.x / BATTLE.zoneRadius, y: ship.y / BATTLE.zoneRadius, z: ship.z / BATTLE.zoneRadius };
  const v = ship.velocity ?? { x: 0, y: 0, z: 0 };
  const outward = v.x * normal.x + v.y * normal.y + v.z * normal.z;
  if (outward > 0) {
    ship.velocity = { x: v.x - normal.x * outward, y: v.y - normal.y * outward, z: v.z - normal.z * outward };
  }
  return outward;
}

/** The flight rounds the hull's place tick by tick, so the ghost rounds it too. */
const roundPlace = (ship) => {
  ship.x = Math.round(ship.x);
  ship.y = Math.round(ship.y);
  ship.z = Math.round(ship.z);
};

/** One course's ticks, ending where the resolver has to end it: on the face of a body. */
function projectFlight(battle, ship, flight, steps) {
  const probe = { ...ship, velocity: { ...flight.velocity } };
  const path = [];
  for (let step = 1; step <= steps; step += 1) {
    const start = { x: probe.x, y: probe.y, z: probe.z };
    flyTick(probe, flight);
    holdInsideSphere(probe);
    flight.velocity = { ...probe.velocity };
    roundPlace(probe);
    // The tick is a swept segment, not two samples: a body the hull would have met between
    // the start and the end stops the ghost on its face too.
    const under = bodyUnder(battle.terrain, probe);
    const contact = under ? null : sweptBodyHit(battle.terrain, start, probe, shipRadiusOf(probe));
    const clash = under ?? (contact ? { body: contact.body, world: contact.world, name: contact.name } : null);
    if (clash) {
      const hitPoint = contact ? contact.point : null;
      const normal = hitPoint
        ? contact.normal
        : unit({ x: probe.x - clash.body.x, y: probe.y - clash.body.y, z: probe.z - clash.body.z });
      const face = bodyRadiusOf(clash.body) + shipRadiusOf(ship);
      path.push({
        x: Math.round(hitPoint ? hitPoint.x : clash.body.x + normal.x * face),
        y: Math.round(hitPoint ? hitPoint.y : clash.body.y + normal.y * face),
        z: Math.round(hitPoint ? hitPoint.z : clash.body.z + normal.z * face),
        yaw: flight.yaw,
        pitch: flight.pitch,
        crash: clash.name,
      });
      break;
    }
    path.push({ x: probe.x, y: probe.y, z: probe.z, yaw: flight.yaw, pitch: flight.pitch });
  }
  return path;
}

/**
 * Where a hull will be over this round if it flies the orders it has queued: the nose swings
 * toward the mark at the class's rate, the drive vectors the drift toward it, every burn pushes
 * **along the nose**, momentum carries, and the path stops dead at the face of the first rock or
 * world it would fly into — because that is what the resolver will do to it.
 */
export function predictPath(battle, shipId, steps = BATTLE.ticksPerRound) {
  const ship = battleShipOf(battle, shipId);
  if (!ship) return [];
  const orders = battlePlanOf(battle, ship.seat).orders.filter((order) => order.ship === shipId);
  return projectFlight(battle, ship, makeFlight(ship, flightPlanOf(ship, orders)), steps);
}

/**
 * What a course to `to` would fly, before it is written — the same arithmetic as the flight,
 * so a drag preview is the promise. `points` overrides the automatic price.
 */
export function predictCourse(battle, shipId, to, points = null, steps = BATTLE.ticksPerRound) {
  const ship = battleShipOf(battle, shipId);
  if (!ship) return [];
  const existing = battlePlanOf(battle, ship.seat).orders.filter((order) => order.ship === shipId);
  const order = {
    kind: 'move',
    ship: shipId,
    to: { x: Number(to?.x) || 0, y: Number(to?.y) || 0, z: Number(to?.z) || 0 },
    points: Math.max(1, Math.min(3, Math.round(Number(points ?? coursePoints(ship, to)) || 1))),
    turn: courseNeedsTurn(ship, to),
    forward: unit({ x: (to?.x ?? 0) - ship.x, y: (to?.y ?? 0) - ship.y, z: (to?.z ?? 0) - ship.z }),
  };
  return projectFlight(battle, ship, makeFlight(ship, flightPlanOf(ship, [...existing, order])), steps);
}

/**
 * Write one order into the round. Nothing moves yet: both sides commit and the round is then
 * resolved tick by tick, which is the point of the WEGO layer — you are aiming at where the
 * enemy *will* be, not at where he is standing.
 */
export function queueBattleOrder(battle, seat, order) {
  if (!battle || battle.done) return fail('The battle is over.');
  if (!battle.seats.includes(seat)) return fail('You are not in this fight.');
  if (battle.ready?.[seat]) return fail('This round is already committed.');
  const kind = String(order?.kind ?? '');
  const next = clone(battle);
  const plan = next.plans[seat] ??= { orders: [], spent: 0 };
  const ap = BATTLE.apPerRound - plan.spent;
  const ship = battleShipOf(next, order?.ship);
  if (!ship || ship.seat !== seat) return fail('Not your ship.');
  if (hullOf(ship) <= 0) return fail('That hull is lost.');
  const caps = capabilities(ship);
  // A course is priced by how far the mark is, plus a point for the helm when the nose is off it.
  const cost = kind === 'move'
    ? coursePoints(ship, order.to) + (courseNeedsTurn(ship, order.to) ? 1 : 0)
    : battleOrderCost({ ...order, kind });
  if (!Number.isFinite(cost)) return fail('No such order.');
  if (ap < cost) return fail(`That costs ${cost} and ${ap} remain.`);

  if (kind === 'thrust') {
    // A drive pushes along the nose, as the arena's own throttle does. The helm decides where
    // that is; a burn is just how hard.
    if (!caps.thrust) return fail('The drive is gone — that hull cannot make way.');
    plan.orders.push({ kind, ship: ship.id, points: cost });
  } else if (kind === 'turn') {
    if (!caps.steer) return fail('The attitude jets are gone — that hull cannot come about.');
    const wanted = order.forward
      ? unit({ x: Number(order.forward.x) || 0, y: Number(order.forward.y) || 0, z: Number(order.forward.z) || 0 })
      : (order.to && (order.to.yaw !== undefined || order.to.pitch !== undefined))
        ? forwardOf({ yaw: order.to.yaw, pitch: order.to.pitch })
        : unit({
          x: (order.toward?.x ?? 0) - ship.x,
          y: (order.toward?.y ?? ship.y) - ship.y,
          z: (order.toward?.z ?? 0) - ship.z,
        });
    if (!wanted.x && !wanted.y && !wanted.z) return fail('Point the nose at something to come about.');
    plan.orders.push({ kind, ship: ship.id, forward: wanted });
  } else if (kind === 'move') {
    // The pointer's order: swing the nose at the mark (as far as one point of helm allows) and
    // burn for it. Inertia is not cancelled — the burn only shapes it — so a hull pointed at a
    // rock still meets the rock.
    if (!caps.thrust) return fail('The drive is gone — that hull cannot make way.');
    const to = { x: Number(order.to?.x) || 0, y: Number(order.to?.y) || 0, z: Number(order.to?.z) || 0 };
    if (Math.hypot(to.x, to.y, to.z) > BATTLE.zoneRadius) return fail('That mark is outside the engagement zone.');
    const forward = unit({ x: to.x - ship.x, y: to.y - ship.y, z: to.z - ship.z });
    if (!forward.x && !forward.y && !forward.z) return fail('That mark is where the hull is already lying.');
    plan.orders.push({
      kind, ship: ship.id, to, forward, points: Math.max(1, Math.min(3, cost - (courseNeedsTurn(ship, to) ? 1 : 0))), turn: courseNeedsTurn(ship, to),
    });
  } else if (kind === 'fire') {
    if (!caps.fire) return fail('The guns are gone — that hull cannot fire.');
    const weapon = WEAPONS[order.weapon];
    if (!weapon) return fail('That hull carries no such gun.');
    if (!ship.guns.includes(weapon.id)) return fail(`A ${ship.label.toLowerCase()} carries no ${weapon.label.toLowerCase()}.`);
    if (!gunReady(ship, weapon.id)) return fail(`${weapon.label} is still reloading (${ship.cooldowns?.[weapon.id] ?? 0} round(s)).`);
    if (plan.orders.some((o) => o.kind === 'fire' && o.ship === ship.id && o.weapon === weapon.id)) {
      return fail(`${weapon.label} is already in this round's plan.`);
    }
    const target = battleShipOf(next, order.target);
    if (!target || target.seat === seat) return fail('Pick an enemy to fire at.');
    if (hullOf(target) <= 0) return fail('That hull is already lost.');
    // A gas bank is a blackout for sensors on both sides of it (the arena's nebula rule).
    if (insideNebula(battle.terrain, ship, shipRadiusOf(ship))) {
      return fail('A hull inside a gas bank has nothing on its glass — fly clear before you shoot.');
    }
    if (insideNebula(battle.terrain, target, shipRadiusOf(target))) {
      return fail(`${target.label} is lost in a gas bank — there is nothing to shoot at.`);
    }
    const aim = leadPoint(ship, target, weapon);
    if (gapOf(ship, aim) > weapon.reach) {
      return fail(`${weapon.label} reaches ${weapon.reach} — by the time it lands the target is ${Math.round(gapOf(ship, aim))} away.`);
    }
    if (lineInNebula(battle.terrain, ship, aim)) return fail('The gas bank swallows that shot — there is no line through it.');
    // Deadlock's arc rule: a gun fires where it is bolted. A hull whose nose is elsewhere has to
    // come about before the fore gun or the broadside can speak.
    if (!bearsOn(ship, weapon.id, aim)) {
      return fail(`${weapon.label}: ${ARC_LABELS[mountOf(weapon.id)]} — bring the hull round to bear.`);
    }
    const part = PART_KEYS.includes(order.part) ? order.part : 'hull';
    plan.orders.push({ kind, ship: ship.id, weapon: weapon.id, target: target.id, part });
  } else if (kind === 'brace') {
    if (ship.braced) return fail('That hull is already braced.');
    plan.orders.push({ kind, ship: ship.id });
  } else if (kind === 'evade' || kind === 'boost' || kind === 'route' || kind === 'repair') {
    const verb = VERBS[kind];
    if ((ship.verbs?.[kind] ?? 0) > 0) return fail(`${verb.label} is on its clock (${ship.verbs[kind]} round(s)).`);
    if (kind === 'boost' && !caps.thrust) return fail('The drive is gone — there is nothing to surge.');
    if (kind === 'route') {
      const face = SHIELD_FACES.includes(order.face) ? order.face : null;
      if (!face) return fail('Pick a face to route power into.');
      if (!SHIELD_FACES.some((key) => key !== face && ship.faces[key].value > 0)) return fail('There is no charge elsewhere to move.');
      plan.orders.push({ kind, ship: ship.id, face });
    } else if (kind === 'repair') {
      const part = PART_KEYS.includes(order.part) ? order.part : 'hull';
      const pool = ship.parts[part];
      if (!pool || pool.value >= pool.max) return fail(`The ${PART_LABELS[part].toLowerCase()} is already whole.`);
      plan.orders.push({ kind, ship: ship.id, part });
    } else {
      plan.orders.push({ kind, ship: ship.id });
    }
  } else {
    return fail('No such order.');
  }

  plan.spent += cost;
  next.ap[seat] = BATTLE.apPerRound - plan.spent;
  return { ok: true, battle: next, spent: cost, remaining: next.ap[seat] };
}

/** Throw the written round away. Nothing has happened yet, so this is free. */
export function clearBattlePlan(battle, seat) {
  if (!battle || battle.done) return fail('The battle is over.');
  if (battle.ready?.[seat]) return fail('This round is already committed.');
  const next = clone(battle);
  next.plans[seat] = { orders: [], spent: 0 };
  next.ap[seat] = BATTLE.apPerRound;
  return { ok: true, battle: next };
}

/** Seal the round. When every seat has sealed it, the round resolves. */
export function commitBattleRound(battle, seat) {
  if (!battle || battle.done) return fail('The battle is over.');
  if (!battle.seats.includes(seat)) return fail('You are not in this fight.');
  if (battle.ready?.[seat]) return fail('This round is already committed.');
  const next = clone(battle);
  next.ready[seat] = true;
  const everyone = next.seats.every((key) => next.ready[key]);
  return { ok: true, battle: next, resolved: everyone };
}

/* --------------------------------------------------------------- resolution -- */

/**
 * A fight is decided the moment one side has no hull left — or when the guns have gone quiet:
 * if eight whole rounds pass without a single point of damage, neither side can hurt the other
 * any more, and the board is awarded to whoever still holds the most of their ship.
 */
function settle(battle) {
  const alive = (seat) => battle.ships.some((ship) => ship.seat === seat && hullOf(ship) > 0);
  const attackerHas = alive(battle.seats[0]);
  const defenderHas = alive(battle.seats[1]);
  if (attackerHas && defenderHas) {
    if ((battle.quiet ?? 0) >= BATTLE.quietRounds) {
      const strength = (seat) => battle.ships
        .filter((ship) => ship.seat === seat && hullOf(ship) > 0)
        .reduce((sum, ship) => sum
          + hullOf(ship) / maxHullOf(ship)
          + SHIELD_FACES.reduce((faces, face) => faces + (ship.faces[face].value / Math.max(1, ship.faces[face].bank)), 0) / SHIELD_FACES.length, 0);
      const mine = strength(battle.seats[0]);
      const theirs = strength(battle.seats[1]);
      battle.done = true;
      battle.winner = mine >= theirs ? battle.seats[0] : battle.seats[1];
      battle.log.push({
        round: battle.round,
        text: `${battle.quietRounds} rounds without a hit — the guns have gone quiet, and the board goes to ${battle.names?.[battle.winner] ?? `seat ${battle.winner}`}.`,
      });
      return battle;
    }
    return battle;
  }
  battle.done = true;
  battle.winner = attackerHas ? battle.seats[0] : battle.seats[1];
  battle.log.push({
    round: battle.round,
    text: attackerHas ? `${battle.systemName} holds — the attack is broken.` : `${battle.systemName} falls.`,
  });
  return battle;
}

/** Apply one verb — the effects all land before the first tick, like a helm order. */
function applyVerb(battle, ship, order) {
  if (order.kind === 'brace') {
    ship.braced = true;
    battle.log.push({ round: battle.round, text: `${ship.label} braces — the next hit's hull damage is halved.` });
    return;
  }
  if (order.kind === 'evade') {
    ship.evade = VERB_ROUNDS.evade;
    ship.verbs.evade = VERBS.evade.cooldown;
    battle.log.push({ round: battle.round, text: `${ship.label} begins an evasive run — harder to hit for ${VERB_ROUNDS.evade} rounds.` });
    return;
  }
  if (order.kind === 'boost') {
    ship.boost = VERB_ROUNDS.boost;
    ship.verbs.boost = VERBS.boost.cooldown;
    battle.log.push({ round: battle.round, text: `${ship.label} boosts — every point flies twice as far for ${VERB_ROUNDS.boost} rounds.` });
    return;
  }
  if (order.kind === 'route') {
    const face = order.face;
    const donors = SHIELD_FACES.filter((key) => key !== face && ship.faces[key].value > 0);
    const bonus = Math.round((ship.faces[face].value * ROUTE_SHARE) / Math.max(1, donors.length)) || 1;
    let moved = 0;
    for (const key of donors) {
      const take = Math.min(ship.faces[key].value, bonus);
      ship.faces[key].value -= take;
      moved += take;
    }
    ship.faces[face].value = Math.min(ship.faces[face].bank, ship.faces[face].value + moved);
    ship.verbs.route = VERBS.route.cooldown;
    battle.log.push({ round: battle.round, text: `${ship.label} routes power into the ${FACE_LABELS[face].toLowerCase()} face — ${Math.round(ship.faces[face].value)} of ${ship.faces[face].bank}.` });
    return;
  }
  if (order.kind === 'repair') {
    const pool = ship.parts[order.part];
    const healed = Math.min(pool.max - pool.value, Math.max(1, Math.round(pool.max * BATTLE.repairShare)));
    pool.value += healed;
    ship.verbs.repair = VERBS.repair.cooldown;
    battle.log.push({ round: battle.round, text: `${ship.label} patches its ${PART_LABELS[order.part].toLowerCase()} for ${healed}.` });
  }
}

/**
 * Resolve one shot at the tick it lands. The face that bears is the one the target is showing
 * *then*, and the aim is where the shooter thought the target would go — a hull that manoeuvred
 * out of that spot is harder to hit, which is what makes simultaneous planning a real decision.
 */
function resolveShot(battle, order, aim, rng) {
  const ship = battleShipOf(battle, order.ship);
  const target = battleShipOf(battle, order.target);
  const weapon = WEAPONS[order.weapon];
  if (!ship || !target || hullOf(ship) <= 0 || hullOf(target) <= 0) {
    return { from: order.ship, to: order.target, weapon: order.weapon, hit: false, skipped: true };
  }
  ship.cooldowns[weapon.id] = weapon.cooldown;
  const distance = gapOf(ship, target);
  if (insideNebula(battle.terrain, ship, shipRadiusOf(ship))) {
    battle.log.push({ round: battle.round, text: `${ship.label} fires ${weapon.label} blind from inside the bank — nothing to see, nothing to hit.` });
    return { from: ship.id, to: target.id, weapon: weapon.id, hit: false, blind: true, tick: null };
  }
  if (insideNebula(battle.terrain, target, shipRadiusOf(target))) {
    battle.log.push({ round: battle.round, text: `${ship.label}'s ${weapon.label} finds only gas — ${target.label} is inside the bank.` });
    return { from: ship.id, to: target.id, weapon: weapon.id, hit: false, hidden: true };
  }
  if (lineInNebula(battle.terrain, ship, aim)) {
    battle.log.push({ round: battle.round, text: `The bank swallows ${ship.label}'s ${weapon.label} before it reaches ${target.label}.` });
    return { from: ship.id, to: target.id, weapon: weapon.id, hit: false, swallowed: true };
  }
  if (distance > weapon.reach) {
    battle.log.push({ round: battle.round, text: `${ship.label}'s ${weapon.label} reaches for ${target.label} and finds nothing — out of range at ${Math.round(distance)}.` });
    return { from: ship.id, to: target.id, weapon: weapon.id, hit: false, outOfRange: true, distance: Math.round(distance) };
  }
  const drift = Math.hypot(target.x - aim.x, target.y - aim.y, target.z - aim.z);
  const penalty = Math.min(BATTLE.driftPenaltyCap, Math.round(drift / BATTLE.driftPerAccuracy));
  const face = bearingFace(target, ship);
  const chance = Math.max(5, Math.min(95, hitChance(weapon, ship, target) - penalty));
  const landed = rng() * 100 < chance;
  if (!landed) {
    battle.log.push({
      round: battle.round,
      text: `${ship.label} fires ${weapon.label} at ${target.label} — wide (${chance} %; it moved ${Math.round(drift)} off the aim).`,
    });
    return { from: ship.id, to: target.id, weapon: weapon.id, hit: false, chance, drift: Math.round(drift) };
  }
  const priced = priceShot({ weapon, damage: weapon.damage, shield: target.faces[face].value, armor: target.armor });
  target.faces[face].value = priced.shield;
  let dealt = priced.dealt;
  if (target.braced && dealt > 0) dealt = Math.round((dealt * BATTLE.braceNumerator) / BATTLE.braceDenominator);
  const pool = target.parts[order.part] ?? target.parts.hull;
  const before = pool.value;
  pool.value = Math.max(0, before - dealt);
  const destroyed = before > 0 && pool.value <= 0;
  if (target.braced) target.braced = false;

  const bits = [`${weapon.label} on ${possessive(target.label)} ${PART_LABELS[order.part].toLowerCase()}`];
  bits.push(priced.absorbed
    ? `${priced.absorbed} soaked by the ${FACE_LABELS[face].toLowerCase()} face`
    : `nothing left on the ${FACE_LABELS[face].toLowerCase()} face`);
  if (weapon.pierce) bits.push(`pierce ${weapon.pierce}`);
  if (weapon.drain) bits.push(`drain ${weapon.drain}`);
  if (dealt > 0) bits.push(`${dealt} through`);
  if (priced.breached) bits.push('the face is breached');
  if (destroyed) bits.push(`${PART_LABELS[order.part].toLowerCase()} destroyed`);
  if (hullOf(target) <= 0) bits.push('the hull is lost');
  battle.log.push({ round: battle.round, text: `${ship.label} fires ${bits.join(', ')}.` });

  return {
    from: ship.id, to: target.id, weapon: weapon.id, hit: true, face, chance,
    dealt, absorbed: priced.absorbed, breached: priced.breached, destroyed, drift: Math.round(drift),
  };
}

/**
 * A hull that flies into a body pays for it: kinetic, so the shields never stop it. The arena
 * charges a tenth of the hull at a reference speed of thirty — half again at full tilt — and a
 * world costs half as much again as a boulder. The hull is set down on the face it hit and the
 * inward part of its momentum is given back with the arena's restitution. A rock breaks on the
 * second impact; a world never does.
 */
function crashInto(battle, ship, clash, speed, tick) {
  const body = clash.body;
  const normal = unit({ x: ship.x - body.x, y: ship.y - body.y, z: ship.z - body.z });
  if (!normal.x && !normal.y && !normal.z) return null;
  const face = bodyRadiusOf(body) + shipRadiusOf(ship);
  const scale = Math.max(SECTOR.crashFloor, Math.min(SECTOR.crashCeil, speed / SECTOR.crashReference));
  const damage = Math.max(1, Math.round(maxHullOf(ship) * SECTOR.crashShare * scale * (clash.world ? SECTOR.worldHardness : 1)));
  ship.parts.hull.value = Math.max(0, ship.parts.hull.value - damage);
  ship.x = Math.round(body.x + normal.x * face);
  ship.y = Math.round(body.y + normal.y * face);
  ship.z = Math.round(body.z + normal.z * face);
  const v = ship.velocity ?? { x: 0, y: 0, z: 0 };
  const inward = v.x * normal.x + v.y * normal.y + v.z * normal.z;
  if (inward < 0) {
    const kick = (1 + SECTOR.restitution) * inward;
    ship.velocity = clampSpeed({ x: v.x - normal.x * kick, y: v.y - normal.y * kick, z: v.z - normal.z * kick });
  }
  if (!clash.world) {
    body.hits = (body.hits ?? 0) + 1;
    if (body.hits >= SECTOR.rockHits) body.destroyed = true;
  }
  const broke = !clash.world && body.destroyed;
  battle.log.push({
    round: battle.round,
    text: `${ship.label} strikes ${clash.name}: ${damage} hull damage${broke ? ', and the asteroid shatters' : ''}.`,
  });
  return {
    kind: 'crash', tick, at: { x: ship.x, y: ship.y, z: ship.z }, ship: ship.id, damage, world: clash.world, broke,
  };
}

/** Everything solid in the sector, once per tick, after the hulls have flown. */
function resolveCollisions(battle, tick, starts = null) {
  const events = [];
  for (const ship of battle.ships) {
    if (hullOf(ship) <= 0) continue;
    const speed = Math.hypot(ship.velocity?.x ?? 0, ship.velocity?.y ?? 0, ship.velocity?.z ?? 0);
    let clash = bodyUnder(battle.terrain, ship);
    if (!clash && starts) {
      // The hull did not end inside the body — but the line it flew may have crossed one.
      // Put it on the face first, so the crash is priced and bounced at the contact point.
      const start = starts.get(ship.id);
      const contact = start ? sweptBodyHit(battle.terrain, start, ship, shipRadiusOf(ship)) : null;
      if (contact) {
        ship.x = contact.point.x;
        ship.y = contact.point.y;
        ship.z = contact.point.z;
        clash = { body: contact.body, world: contact.world, name: contact.name };
      }
    }
    if (!clash) continue;
    const hit = crashInto(battle, ship, clash, speed, tick);
    if (hit) events.push(hit);
  }
  for (let a = 0; a < battle.ships.length; a += 1) {
    for (let b = a + 1; b < battle.ships.length; b += 1) {
      const one = battle.ships[a];
      const two = battle.ships[b];
      if (hullOf(one) <= 0 || hullOf(two) <= 0) continue;
      const reach = shipRadiusOf(one) + shipRadiusOf(two);
      let gap = gapOf(one, two);
      let normal = null;
      if (gap >= reach && starts) {
        // Two hulls can cross inside one tick without either ending on the other: the sweep
        // finds the instant they touched, and the round ends them there, touching.
        const startOne = starts.get(one.id);
        const startTwo = starts.get(two.id);
        const contact = startOne && startTwo ? sweptShipHit(one, two, startOne, startTwo) : null;
        if (contact) {
          // A skin of two units keeps the rounded contact points apart, so the next tick sees
          // the bounce leaving rather than the same contact again.
          const skin = 2;
          one.x = contact.one.x - contact.normal.x * skin;
          one.y = contact.one.y - contact.normal.y * skin;
          one.z = contact.one.z - contact.normal.z * skin;
          two.x = contact.two.x + contact.normal.x * skin;
          two.y = contact.two.y + contact.normal.y * skin;
          two.z = contact.two.z + contact.normal.z * skin;
          normal = contact.normal;
          gap = reach + skin * 2;
        }
      }
      if (!normal && !(gap < reach)) continue;
      if (gap < 1 && !normal) continue;
      normal ??= unit({ x: two.x - one.x, y: two.y - one.y, z: two.z - one.z });
      const push = Math.max(0, (reach - gap) / 2);
      one.x = Math.round(one.x - normal.x * push);
      one.y = Math.round(one.y - normal.y * push);
      one.z = Math.round(one.z - normal.z * push);
      two.x = Math.round(two.x + normal.x * push);
      two.y = Math.round(two.y + normal.y * push);
      two.z = Math.round(two.z + normal.z * push);
      const va = one.velocity ?? { x: 0, y: 0, z: 0 };
      const vb = two.velocity ?? { x: 0, y: 0, z: 0 };
      const na = va.x * normal.x + va.y * normal.y + va.z * normal.z;
      const nb = vb.x * normal.x + vb.y * normal.y + vb.z * normal.z;
      const closing = Math.abs(nb - na);
      const scale = Math.max(SECTOR.crashFloor, Math.min(SECTOR.crashCeil, closing / SECTOR.crashReference));
      const damage = Math.max(1, Math.round(Math.min(maxHullOf(one), maxHullOf(two)) * SECTOR.bumpShare * scale));
      one.parts.hull.value = Math.max(0, one.parts.hull.value - damage);
      two.parts.hull.value = Math.max(0, two.parts.hull.value - damage);
      // Equal hulls: the normal part of the approach is swapped, less what the bounce eats.
      const e = SECTOR.restitution;
      const afterA = ((1 - e) * na + (1 + e) * nb) / 2;
      const afterB = ((1 + e) * na + (1 - e) * nb) / 2;
      one.velocity = clampSpeed({ x: va.x + normal.x * (afterA - na), y: va.y + normal.y * (afterA - na), z: va.z + normal.z * (afterA - na) });
      two.velocity = clampSpeed({ x: vb.x + normal.x * (afterB - nb), y: vb.y + normal.y * (afterB - nb), z: vb.z + normal.z * (afterB - nb) });
      battle.log.push({ round: battle.round, text: `${one.label} and ${two.label} collide: ${damage} hull damage each.` });
      events.push({
        kind: 'bump', tick, at: { x: Math.round((one.x + two.x) / 2), y: Math.round((one.y + two.y) / 2), z: Math.round((one.z + two.z) / 2) }, ships: [one.id, two.id], damage,
      });
    }
  }
  return events;
}

/**
 * Play the sealed round out tick by tick. Momentum carries every hull, the shots land at their
 * own lead times in initiative order, and the whole round is recorded as frames so the page
 * can replay it — that replay is half the reason for the WEGO layer.
 */
/**
 * One captain's phase, then the turn passes.
 *
 * The owner asked for alternating turns — *"first my turn, then the opponent's, then the next"* —
 * instead of WEGO's simultaneous round. The tick engine is untouched: a phase resolves the same
 * round with every *other* plan emptied, so nothing the rival has not written yet can take part.
 * The turn then goes to the next living seat, whose pool is whole again.
 */
export function resolveBattlePhase(battle, rng = () => 0.5) {
  if (!battle || battle.done) return battle;
  const seat = battle.upNow ?? battle.seats[0];
  const solo = clone(battle);
  for (const other of solo.seats) {
    if (other !== seat) { solo.plans[other] = { orders: [], spent: 0 }; }
    solo.ready[other] = true;
  }
  solo.ready[seat] = true;
  const resolved = resolveBattleRound(solo, rng);
  // The turn walks the table in seat order and steps over a captain whose hulls are gone.
  const index = resolved.seats.indexOf(seat);
  let nextIndex = index;
  for (let step = 1; step <= resolved.seats.length; step += 1) {
    const candidate = (index + step) % resolved.seats.length;
    const alive = resolved.ships.some((ship) => ship.seat === resolved.seats[candidate] && hullOf(ship) > 0);
    if (alive || step === resolved.seats.length) { nextIndex = candidate; break; }
  }
  const next = resolved.seats[nextIndex] ?? seat;
  return {
    ...resolved,
    upNow: next,
    active: next,
    // The engine already counts each resolution as a round; a phase is one of those, so the
    // counter is left to it rather than double-stepped here.
    round: resolved.round,
    ready: {},
    plans: Object.fromEntries(resolved.seats.map((key) => [key, { orders: [], spent: 0 }])),
    ap: { ...resolved.ap, [next]: BATTLE.apPerRound },
  };
}
export function resolveBattleRound(battle, rng = () => 0.5) {
  if (!battle || battle.done) return battle;
  if (!battle.seats.every((seat) => battle.ready?.[seat])) return battle;
  const next = clone(battle);
  const ticks = BATTLE.ticksPerRound;
  const orders = [];
  for (const seat of next.seats) {
    for (const order of battlePlanOf(next, seat).orders) orders.push({ ...order, seat });
  }

  // The crew and the shields work before the first tick. The helm and the drive are flown
  // tick by tick from here on, so a course bends instead of snapping to a new heading.
  const flights = new Map();
  // The verbs are recorded for the replay: the page turns each into the same action the arena
  // plays (a brace rolls flat, an evade slips, the shield answers a route or a repair).
  const actions = [];
  for (const ship of next.ships) {
    if (hullOf(ship) <= 0) continue;
    for (const order of orders.filter((o) => o.ship === ship.id && ['brace', 'evade', 'boost', 'route', 'repair'].includes(o.kind))) {
      applyVerb(next, ship, order);
      actions.push({ ship: ship.id, kind: order.kind, face: order.face ?? null, part: order.part ?? null });
    }
    const plan = flightPlanOf(ship, orders.filter((o) => o.ship === ship.id));
    const swing = Math.round((plan.turnPerTick * ticks * 180) / Math.PI);
    if (plan.points > 0) {
      next.log.push({
        round: next.round,
        text: `${ship.label} burns ${plan.points} point(s)${swing > 0 ? `, ${swing}° of helm` : ''}.`,
      });
    } else if (swing > 0) {
      next.log.push({ round: next.round, text: `${ship.label} comes about ${swing}°.` });
    }
    flights.set(ship.id, makeFlight(ship, plan));
  }

  // The aim is taken from what the shooter knew when he wrote the order.
  const shots = orders.filter((o) => o.kind === 'fire').map((order) => {
    const ship = battleShipOf(next, order.ship);
    const target = battleShipOf(next, order.target);
    const weapon = WEAPONS[order.weapon];
    const aim = ship && target ? leadPoint(ship, target, weapon) : { x: 0, y: 0, z: 0 };
    return { order, aim, tick: Math.max(1, Math.min(ticks, weapon.lead ?? 1)) };
  });

  const frames = [];
  const hullBefore = next.ships.reduce((sum, ship) => sum + hullOf(ship), 0);
  for (let tick = 1; tick <= ticks; tick += 1) {
    const starts = new Map();
    for (const ship of next.ships) {
      if (hullOf(ship) <= 0) continue;
      const flight = flights.get(ship.id);
      if (!flight) continue;
      starts.set(ship.id, { x: ship.x, y: ship.y, z: ship.z });
      flyTick(ship, flight);
      // The engagement zone is a sphere: a hull can be held out by its climb as well as by its
      // run, which is what lets a fight happen above and below the ecliptic. The outward part of
      // the drift is taken off — the hull **slides along the shell** rather than stopping dead,
      // because a hull pinned at the edge with no way back can never rejoin the fight.
      const outward = holdInsideSphere(ship);
      flight.velocity = { ...ship.velocity };
      if (outward > 6 * SECTOR_SCALE) {
        next.log.push({ round: next.round, text: `${ship.label} reaches the edge of the engagement zone and slides along it.` });
      }
      roundPlace(ship);
    }
    // Rock, world, and hull against hull: the sector is solid, and it is solid in three
    // dimensions. Each hull's whole tick is swept, so a fast crossing cannot pass through.
    const events = resolveCollisions(next, tick, starts);
    // Initiative decides who gets the shot off first inside one tick, so a gun killed early
    // in a tick never fires.
    const due = shots
      .filter((entry) => entry.tick === tick)
      .sort((a, b) => {
        const first = battleShipOf(next, a.order.ship)?.initiative ?? 0;
        const second = battleShipOf(next, b.order.ship)?.initiative ?? 0;
        return second - first || String(a.order.ship).localeCompare(String(b.order.ship));
      });
    const landed = [];
    for (const shot of due) {
      const order = shot.order;
      const shooter = battleShipOf(next, order.ship);
      if (!shooter || hullOf(shooter) <= 0) {
        landed.push({ from: order.ship, to: order.target, weapon: order.weapon, hit: false, skipped: true, tick });
        continue;
      }
      landed.push({ ...resolveShot(next, order, shot.aim, rng), tick });
    }
    frames.push({
      tick,
      ships: next.ships.map((ship) => ({
        id: ship.id, x: ship.x, y: ship.y, z: ship.z, yaw: ship.yaw, pitch: ship.pitch ?? 0, hull: hullOf(ship),
      })),
      shots: landed,
      events,
    });
  }
  // Initiative order inside a tick: the faster hulls shoot first, so a killed gun may not fire.
  // The verbs landed before tick 1, so they travel on the first frame.
  if (frames.length && actions.length) frames[0].actions = actions;
  next.frames = frames;
  // The quiet clock: a round that moved no hull points worth counting is one step closer to the
  // board. A piercing gun at a full face deals a single point a round, and a fight decided by that
  // trickle is not a fight — it is a stalemate with paperwork.
  const hullTotal = (state) => state.ships.reduce((sum, ship) => sum + hullOf(ship), 0);
  const room = next.ships.reduce((sum, ship) => sum + maxHullOf(ship), 0);
  next.quiet = Math.abs(hullBefore - hullTotal(next)) >= room * 0.02 ? 0 : (next.quiet ?? 0) + 1;

  next.round += 1;
  next.plans = {};
  next.ready = {};
  for (const seat of next.seats) {
    next.plans[seat] = { orders: [], spent: 0 };
    next.ready[seat] = false;
    next.ap[seat] = BATTLE.apPerRound;
  }
  next.active = null;
  for (const ship of next.ships) {
    // The helm trims the drift between rounds: momentum carries, but it bleeds off.
    if (ship.velocity) {
      ship.velocity = {
        x: Math.round(ship.velocity.x * BATTLE.driftDecay * 10) / 10,
        y: Math.round(ship.velocity.y * BATTLE.driftDecay * 10) / 10,
        z: Math.round(ship.velocity.z * BATTLE.driftDecay * 10) / 10,
      };
      if (Math.hypot(ship.velocity.x, ship.velocity.y, ship.velocity.z) < 0.5) ship.velocity = { x: 0, y: 0, z: 0 };
    }
    for (const key of Object.keys(ship.cooldowns ?? {})) {
      if (ship.cooldowns[key] > 0) ship.cooldowns[key] -= 1;
    }
    for (const key of Object.keys(ship.verbs ?? {})) {
      if (ship.verbs[key] > 0) ship.verbs[key] -= 1;
    }
    ship.evade = Math.max(0, (ship.evade ?? 0) - 1);
    ship.boost = Math.max(0, (ship.boost ?? 0) - 1);
    for (const face of SHIELD_FACES) {
      const entry = ship.faces[face];
      const drip = Math.max(1, Math.round(entry.bank * BATTLE.faceRegen));
      entry.value = Math.min(entry.bank, entry.value + drip);
    }
  }
  next.log.push({ round: next.round, text: `Round ${next.round} — both pools are full, the guns cool, the faces recharge.` });
  return settle(next);
}

/** What each side walks away with: surviving hull types and their remaining hit points. */
export function battleOutcome(battle) {
  const out = {};
  for (const seat of battle.seats ?? []) out[seat] = [];
  for (const ship of battle.ships ?? []) {
    if (ship.type === 'militia') continue;
    if (hullOf(ship) <= 0) continue;
    (out[ship.seat] ??= []).push({ type: ship.type, hp: hullOf(ship) });
  }
  return out;
}

/* ----------------------------------------------------------------------- ai -- */

/** Would this course put the hull inside a body this round? */
function courseHitsBody(battle, ship, dir, points) {
  const head = unit(dir);
  if (!head.x && !head.y && !head.z) return false;
  const travel = BATTLE.thrustPerPoint * Math.max(1, points) * BATTLE.ticksPerRound;
  const end = { x: ship.x + head.x * travel, y: ship.y + head.y * travel, z: ship.z + head.z * travel };
  return Boolean(sweptBodyHit(battle.terrain, ship, end, shipRadiusOf(ship)));
}

/**
 * The mark to fly at this round: short of the enemy by the hull's own reach, so a captain
 * arrives in guns instead of overshooting — along the tangent of the first body in the way, so
 * a world is flown round rather than orbited.
 */
function closingMark(battle, ship, enemy) {
  const toward = unit({ x: enemy.x - ship.x, y: enemy.y - ship.y, z: enemy.z - ship.z });
  if (!toward.x && !toward.y && !toward.z) return null;
  const reach = Math.max(0, ...ship.guns.map((key) => WEAPONS[key]?.reach ?? 0));
  const gap = gapOf(ship, enemy);
  // Never aim outside the shell: a mark past the edge is a course the helm cannot write, and a
  // rival that kept trying was pinned at the wall for the rest of the fight.
  const room = Math.max(0, BATTLE.zoneRadius * 0.92 - Math.hypot(ship.x, ship.y, ship.z));
  const want = Math.min(gap - reach * 0.7, courseReach(2), Math.max(40 * SECTOR_SCALE, room));
  if (!(want > 0)) return null;
  const block = bodyUnder(battle.terrain, { ...ship, x: ship.x + toward.x * want, y: ship.y + toward.y * want, z: ship.z + toward.z * want })
    ? firstBodyAlong(battle.terrain, ship, enemy)
    : null;
  let head = toward;
  if (block) {
    const toBody = unit({ x: block.x - ship.x, y: block.y - ship.y, z: block.z - ship.z });
    const span = Math.hypot(block.x - ship.x, block.y - ship.y, block.z - ship.z);
    const stand = bodyRadiusOf(block) + shipRadiusOf(ship) + 60 * SECTOR_SCALE;
    if (span <= stand) {
      // Inside the body's clearance: push straight off it, still leaning at the enemy.
      head = unit({ x: toward.x - toBody.x * 2, y: toward.y - toBody.y * 2, z: toward.z - toBody.z * 2 });
    } else {
      // The tangent of the clearance sphere on the side already being flown.
      const axis = unit({
        x: toBody.y * toward.z - toBody.z * toward.y,
        y: toBody.z * toward.x - toBody.x * toward.z,
        z: toBody.x * toward.y - toBody.y * toward.x,
      });
      const angle = Math.asin(Math.min(0.98, stand / span));
      const rotate = (value) => {
        const cos = Math.cos(value);
        const sin = Math.sin(value);
        const cross = {
          x: axis.y * toward.z - axis.z * toward.y,
          y: axis.z * toward.x - axis.x * toward.z,
          z: axis.x * toward.y - axis.y * toward.x,
        };
        const along = axis.x * toward.x + axis.y * toward.y + axis.z * toward.z;
        return unit({
          x: toward.x * cos + cross.x * sin + axis.x * along * (1 - cos),
          y: toward.y * cos + cross.y * sin + axis.y * along * (1 - cos),
          z: toward.z * cos + cross.z * sin + axis.z * along * (1 - cos),
        });
      };
      const left = rotate(angle);
      const right = rotate(-angle);
      const far = (dir) => Math.hypot(ship.x + dir.x * span - block.x, ship.y + dir.y * span - block.y, ship.z + dir.z * span - block.z);
      head = far(left) >= far(right) ? left : right;
    }
  }
  return { x: ship.x + head.x * want, y: ship.y + head.y * want, z: ship.z + head.z * want };
}

/** The first solid body the segment from `ship` toward `goal` runs into, if any. */
function firstBodyAlong(terrain, ship, goal) {
  const span = Math.hypot(goal.x - ship.x, goal.y - ship.y, goal.z - ship.z);
  const head = unit({ x: goal.x - ship.x, y: goal.y - ship.y, z: goal.z - ship.z });
  const step = 24 * SECTOR_SCALE;
  for (let walked = step; walked <= span; walked += step) {
    const point = { x: ship.x + head.x * walked, y: ship.y + head.y * walked, z: ship.z + head.z * walked };
    const clash = bodyUnder(terrain, { ...ship, ...point });
    if (clash) return clash.body;
  }
  return null;
}

/** How fast the hull is closing on a target, along the line between them. */
function closingSpeed(ship, target) {
  const toward = unit({ x: target.x - ship.x, y: target.y - ship.y, z: target.z - ship.z });
  const v = ship.velocity ?? { x: 0, y: 0, z: 0 };
  const w = target.velocity ?? { x: 0, y: 0, z: 0 };
  return (v.x - w.x) * toward.x + (v.y - w.y) * toward.y + (v.z - w.z) * toward.z;
}

/**
 * A rival captain writing his round blind, exactly as a captain does: the best gun that is
 * loaded and in reach at the aim point, then the helm to close or to bring a thicker face
 * round, then a brace with what is left. He never reads the other side's plan.
 */
export function battleAiPlan(battle, seat, rng = () => 0.5) {
  const actions = [];
  let working = battle;
  const push = (order) => {
    const result = queueBattleOrder(working, seat, order);
    if (result.ok) {
      working = result.battle;
      actions.push(order);
    }
    return result.ok;
  };
  const ap = () => BATTLE.apPerRound - battlePlanOf(working, seat).spent;
  const mine = () => working.ships.filter((ship) => ship.seat === seat && hullOf(ship) > 0);
  const enemies = () => working.ships.filter((ship) => ship.seat !== seat && hullOf(ship) > 0);
  const nearest = (ship) => enemies()
    .map((enemy) => ({ enemy, gap: gapOf(ship, enemy) }))
    .sort((a, b) => a.gap - b.gap)[0] ?? null;

  // 0. A hull inside a gas bank is blind and cannot be shot at. The only order worth writing is
  //    out of the bank — otherwise the rival sits in the fog for the rest of the fight.
  for (const ship of mine()) {
    const bank = (working.terrain?.nebulas ?? []).find((entry) => Math.hypot(ship.x - entry.x, ship.y - entry.y, ship.z - entry.z) <= entry.r + shipRadiusOf(ship));
    if (!bank) continue;
    const out = unit({ x: ship.x - bank.x, y: ship.y - bank.y, z: ship.z - bank.z });
    const reach = bank.r + shipRadiusOf(ship) + 120 * SECTOR_SCALE;
    const mark = {
      x: Math.max(-BATTLE.zoneRadius * 0.9, Math.min(BATTLE.zoneRadius * 0.9, bank.x + out.x * reach)),
      y: Math.max(-BATTLE.zoneRadius * 0.9, Math.min(BATTLE.zoneRadius * 0.9, bank.y + out.y * reach)),
      z: Math.max(-BATTLE.zoneRadius * 0.9, Math.min(BATTLE.zoneRadius * 0.9, bank.z + out.z * reach)),
    };
    push({ kind: 'move', ship: ship.id, to: { x: Math.round(mark.x), y: Math.round(mark.y), z: Math.round(mark.z) } });
  }

  // 1. Guns first: the heaviest loaded gun that reaches the lead point, at one **nominated**
  //    target for the whole fleet — chip damage spread over four hulls is regrowth, not damage,
  //    and the faces recharge every round.
  const focus = enemies().sort((a, b) => hullOf(a) - hullOf(b))[0] ?? null;
  for (const ship of mine()) {
    for (const weaponId of [...ship.guns].sort((a, b) => (WEAPONS[b]?.damage ?? 0) - (WEAPONS[a]?.damage ?? 0))) {
      const weapon = WEAPONS[weaponId];
      if (!weapon || !gunReady(ship, weaponId)) continue;
      const near = nearest(ship);
      const aimed = focus && gapOf(ship, leadPoint(ship, focus, weapon)) <= weapon.reach ? focus : near?.enemy;
      if (!aimed) continue;
      const aim = leadPoint(ship, aimed, weapon);
      if (gapOf(ship, aim) > weapon.reach) continue;
      // The gun's mount decides whether it can speak at all: a rival that fires its fore gun at a
      // target on its flank wastes the shot, so it holds the trigger and turns instead.
      if (!bearsOn(ship, weaponId, aim)) continue;
      const part = aimed.parts.weapons.value > 0 ? 'weapons' : 'hull';
      push({ kind: 'fire', ship: ship.id, weapon: weaponId, target: aimed.id, part });
    }
  }

  // 2. Close with whatever still has a drive, when nothing could reach — flying at a mark short
  //    of the enemy, which is the pointer's own order, and spending the whole pool on it. A rival
  //    that hoards points for a brace while the enemy is out of reach never closes, and a fight
  //    that never closes never ends.
  for (const ship of mine()) {
    const near = nearest(ship);
    if (!near) break;
    const longest = Math.max(...ship.guns.map((key) => WEAPONS[key]?.reach ?? 0), 0);
    if (near.gap <= longest * 0.85) continue;
    const budget = turnBudgetOf(ship);
    for (let attempt = 0; attempt < 3 && ap() >= 1; attempt += 1) {
      const mark = closingMark(working, ship, near.enemy);
      if (!mark) break;
      const toMark = { x: mark.x - ship.x, y: mark.y - ship.y, z: mark.z - ship.z };
      if (angleBetween(forwardOf(ship), toMark) > budget) {
        if (ap() < 2) break;
        push({ kind: 'turn', ship: ship.id, toward: { x: near.enemy.x, y: near.enemy.y, z: near.enemy.z } });
      }
      if (!push({ kind: 'move', ship: ship.id, to: { x: Math.round(mark.x), y: Math.round(mark.y), z: Math.round(mark.z) } })) break;
    }
  }

  // 3. A thin face turned to the enemy is worth a point of helm.
  for (const ship of mine()) {
    if (ap() < 1) break;
    const near = nearest(ship);
    if (!near) break;
    const face = bearingFace(ship, near.enemy);
    if (face !== 'fore' && ship.faces.fore.value > ship.faces[face].value + 4) {
      push({ kind: 'turn', ship: ship.id, toward: { x: near.enemy.x, z: near.enemy.z } });
    }
  }

  // 4. Spend what is left on a brace for the hull that will be hit first.
  const exposed = mine().filter((ship) => !ship.braced).sort((a, b) => hullOf(a) - hullOf(b))[0];
  if (exposed && ap() >= VERBS.brace.ap) push({ kind: 'brace', ship: exposed.id });

  return { plan: battlePlanOf(working, seat), battle: working, actions };
}

/** Play a whole battle with no captain at the table, for the instant path. */
export function autoplayBattle(battle, rng = () => 0.5, maxRounds = 80) {
  let working = battle;
  for (let round = 0; round < maxRounds && !working.done; round += 1) {
    for (const seat of working.seats) {
      working = battleAiPlan(working, seat, rng).battle;
      const committed = commitBattleRound(working, seat);
      if (committed.ok) working = committed.battle;
      if (working.done) break;
    }
    if (working.done) break;
    working = resolveBattleRound(working, rng);
  }
  return working;
}

