/**
 * SpaceEmpire — the hull development paths.
 *
 * Similar games give every hull class its own identity and its own ladder: *Sins of a Solar
 * Empire* levels a capital ship and makes you choose an ability each level, *Stellaris* pays
 * for ship techs out of research, *Battlefleet Gothic* sells each class a handful of refits.
 * SpaceEmpire does the same thing in one table: each class owns a **signature skill** (what it
 * is for, and the only class that plays that way) and a **path of three refits**, bought with
 * science, that make that hull better at being itself.
 *
 * Nothing here touches the DOM or a clock. The server spends the science, the battle reads the
 * tiers with `hullTech`, and the console draws the path from `PATH_OF`.
 */

/**
 * What a refit is worth in a fight. Every field is additive and every one is applied in
 * `makeShip`, so a tier can never quietly mean something the battle does not do.
 */
const refit = (label, cost, effect, desc) => Object.freeze({ label, cost, effect: Object.freeze(effect), desc });

/**
 * The class ladder. `skill` is the hull's signature — named, described, and the reason to buy
 * that class — and `refits` are the three steps of its development path.
 */
export const PATHS = Object.freeze({
  scout: Object.freeze({
    skill: Object.freeze({
      label: 'Recon suite',
      desc: 'Eyes before guns: the scout sees the fight first and slips the first shot.',
      effect: Object.freeze({ armor: 1 }),
      use: 'Every point of armour it carries is a point of every hit it survives.',
    }),
    refits: Object.freeze([
      refit('Sensor mast', 40, { shield: 12 }, 'A bigger array and a bigger shield ring to keep it alive.'),
      refit('Chaff launchers', 90, { armor: 1, speed: 20 }, 'Chaff blinds a lock: +1 armour and a faster hull.'),
      refit('Deep scan', 180, { shield: 20, speed: 20 }, 'Long-range plot, fed to the whole fleet: +20 shield, +20 speed.'),
    ]),
  }),
  corvette: Object.freeze({
    skill: Object.freeze({
      label: 'Wolf pack',
      desc: 'Built to hunt in threes: cheap, quick, and never alone.',
      effect: Object.freeze({ speed: 10 }),
      use: 'The extra speed is evasion as much as reach — a corvette that closes faster lives longer.',
    }),
    refits: Object.freeze([
      refit('Gunnery drill', 50, { armor: 1 }, 'A trained crew gets the shot off: +1 armour and a steadier hull.'),
      refit('Reinforced spine', 110, { shield: 24 }, 'A corvette that can take one more hit is a corvette that lands one more.'),
      refit('Pack leaders', 220, { shield: 24, gun: 'swarm-rockets' }, 'The pack answers one call: +24 shield and the rockets of a leader.'),
    ]),
  }),
  frigate: Object.freeze({
    skill: Object.freeze({
      label: 'Point defence',
      desc: 'A screen for the line: the frigate shoots down what the capitals cannot dodge.',
      effect: Object.freeze({ shield: 20 }),
      use: 'Its shields are its job — fly it between the enemy and the hull you cannot lose.',
    }),
    refits: Object.freeze([
      refit('PD grid', 60, { shield: 24 }, 'A wider grid of interceptors: +24 shield.'),
      refit('Flak battery', 130, { armor: 2 }, 'Fragmentation shells for close work: +2 armour.'),
      refit('Screen doctrine', 260, { shield: 30, speed: 20 }, 'The escort that arrives first: +30 shield, +20 speed.'),
    ]),
  }),
  cruiser: Object.freeze({
    skill: Object.freeze({
      label: 'Broadside drill',
      desc: 'The line’s workhorse: it turns its whole flank into a battery and keeps firing.',
      effect: Object.freeze({ armor: 1 }),
      use: 'The cruiser is the hull you measure the enemy by — the drill keeps it in the line.',
    }),
    refits: Object.freeze([
      refit('Belt armour', 80, { armor: 2 }, 'A second belt over the vitals: +2 armour.'),
      refit('Lance capacitors', 170, { shield: 30 }, 'Bigger capacitors feed bigger faces: +30 shield.'),
      refit('Heavy broadside', 320, { gun: 'plasma-barrage' }, 'The flank battery is rebuilt around the barrage gun.'),
    ]),
  }),
  carrier: Object.freeze({
    skill: Object.freeze({
      label: 'Strike wing',
      desc: 'A flight deck in a hull: the wing is the weapon, and the hull stays out of reach.',
      effect: Object.freeze({ gun: 'strike-wing' }),
      use: 'Its wing reaches further than any gun in the book — keep the carrier behind the line.',
    }),
    refits: Object.freeze([
      refit('Second deck', 180, { shield: 30 }, 'A second deck means a second sortie: +30 shield keeps the deck flying.'),
      refit('Armoured hangar', 340, { armor: 2 }, 'The hangar is the vitals: +2 armour over it.'),
      refit('Wing commanders', 600, { gun: 'strike-wing', shield: 40 }, 'Veteran wing commanders fly two sorties a round.'),
    ]),
  }),
  battleship: Object.freeze({
    skill: Object.freeze({
      label: 'Spinal mount',
      desc: 'The whole hull is built around one gun: a spinal lance that ends fights.',
      effect: Object.freeze({ gun: 'spinal-lance' }),
      use: 'It fires slowly and it fires through faces — write the shot a round before you need it.',
    }),
    refits: Object.freeze([
      refit('Recoil trusses', 240, { armor: 2 }, 'The trusses that hold the mount hold the hull: +2 armour.'),
      refit('Capacitor banks', 420, { shield: 50 }, 'The banks that charge the lance also feed the faces: +50 shield.'),
      refit('Second lance', 760, { gun: 'spinal-lance' }, 'A second mount along the spine, for the second target.'),
    ]),
  }),
  dreadnought: Object.freeze({
    skill: Object.freeze({
      label: 'Siege barrage',
      desc: 'A fleet in one hull: everything a line needs, in one armour box.',
      effect: Object.freeze({ armor: 1 }),
      use: 'The dreadnought is the anchor — the barrage is what makes the anchor bite.',
    }),
    refits: Object.freeze([
      refit('Siege armour', 200, { armor: 2 }, 'Plates meant to sit under fire: +2 armour.'),
      refit('Reactor refit', 400, { shield: 40 }, 'A reactor that can feed the faces and the guns: +40 shield.'),
      refit('Mass drivers', 700, { gun: 'mass-driver' }, 'Kinetic batteries for the close work the lances cannot do.'),
    ]),
  }),
  titan: Object.freeze({
    skill: Object.freeze({
      label: 'Fleet command',
      desc: 'The last age’s answer: a hull the size of a shipyard, and a staff to match.',
      effect: Object.freeze({ shield: 40 }),
      use: 'A titan is a fleet in one hull — it should never be the last thing you have.',
    }),
    refits: Object.freeze([
      refit('Command deck', 320, { shield: 50 }, 'A staff that keeps the faces turning: +50 shield.'),
      refit('Titan plate', 640, { armor: 3 }, 'The thickest plate the yards can lay: +3 armour.'),
      refit('Singularity core', 1100, { gun: 'singularity-lance' }, 'The core the lance was designed around.'),
    ]),
  }),
});

/** The classes that carry a path at all: a miner's development is its cargo hold, not a tree. */
export const PATH_CLASSES = Object.freeze(Object.keys(PATHS));

/** How many refits a class can take. */
export const MAX_TIER = 3;

/**
 * The refits a hull class has actually taken: `hullTechOf('cruiser', 2)` is the sum of the
 * first two refits of the cruiser's path, and the class's own signature skill.
 */
export function hullTechOf(type, tier = 0) {
  const path = PATHS[type];
  if (!path) return { armor: 0, shield: 0, speed: 0, guns: [] };
  const steps = Math.max(0, Math.min(MAX_TIER, Math.floor(Number(tier) || 0)));
  const out = {
    armor: path.skill.effect.armor ?? 0,
    shield: path.skill.effect.shield ?? 0,
    speed: path.skill.effect.speed ?? 0,
    guns: path.skill.effect.gun ? [path.skill.effect.gun] : [],
  };
  for (let index = 0; index < steps; index += 1) {
    const effect = path.refits[index].effect;
    out.armor += effect.armor ?? 0;
    out.shield += effect.shield ?? 0;
    out.speed += effect.speed ?? 0;
    if (effect.gun) out.guns.push(effect.gun);
  }
  return out;
}

/** The tier a seat has bought for a class, 0 when the game has never heard of it. */
export const tierFor = (state, seat, type) => {
  const dev = state?.dev?.[seat];
  const tier = Number(dev?.[type] ?? 0);
  return Number.isFinite(tier) ? Math.max(0, Math.min(MAX_TIER, Math.floor(tier))) : 0;
};

/** Every class's tier for a seat, as `createBattle` wants it. */
export function techOf(state, seat) {
  const dev = state?.dev?.[seat] ?? {};
  const out = {};
  for (const type of PATH_CLASSES) out[type] = tierFor(state, seat, type);
  return out;
}

/** The next refit a class could take, or null when the path is finished. */
export function nextRefit(type, tier = 0) {
  const path = PATHS[type];
  if (!path) return null;
  const steps = Math.max(0, Math.min(MAX_TIER, Math.floor(Number(tier) || 0)));
  if (steps >= MAX_TIER) return null;
  return { index: steps, ...path.refits[steps] };
}

/** Why a refit cannot be bought, or null when it can. */
export function refitProblem(state, seat, type, science = state?.seats?.[seat]?.stock?.science ?? state?.seats?.[seat]?.science) {
  const path = PATHS[type];
  if (!path) return 'That hull has no development path.';
  const tier = tierFor(state, seat, type);
  const next = nextRefit(type, tier);
  if (!next) return 'That path is finished.';
  if ((Number(science) || 0) < next.cost) return `That refit costs ${next.cost} science.`;
  return null;
}
