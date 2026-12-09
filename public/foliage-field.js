/**
 * Where the world's life stands, as arithmetic — the half of the foliage that a test can hold without a browser.
 *
 * The owner, 2026-12-02: *"improve the map make them photorealistic with foliage rocks formation for resources water and
 * trees"*. A forest cannot be stored on a sixty-million-unit map (the old scatter held 3 500 plants — one tree per
 * 37 000 units a side, so a town shot was bare ground), so it is **a rule over a grid**: a cell either holds a plant or
 * does not, by a hash of its own coordinates, forever. This module is that rule; `foliage.js` is the drawing of it.
 *
 * A wood is not a speckled plain, either. `clusterAt` is a slow value noise over the world — the same number in JS and
 * in `surface-art.js`'s ground shader — and it decides *where the cover is*: dense woods on its high ground, meadow and
 * scree in its hollows. That is what makes the wide shot read as a landscape of woods and fields instead of noise.
 *
 * Pure: no three.js, no DOM, no clock.
 */

/** A tile gid, as `planet3d.js` paints them: 1 plains, 2 grass, 3 sand, 4 rock, 5 mountain, 6 water, 7 ice, 8 lava. */
export const WATER_GIDS = new Set([6]);
export const BARREN_GIDS = new Set([8, 9]);
export const ROCKY_GIDS = new Set([4, 5]);

/**
 * The art scale of everything that stands *on* a planet — buildings, ground units, trees, stones, ore.
 *
 * The owner, 2026-12-02: *"wszystkie drzewa resource budynki wyskalujmy 30 krotnie do góry … mają być większe w stosunku
 * do mapy powierzchni planety"*. The surface is sixty million units across and a building was forty-six thousand: from
 * the view the owner plays at, a town was a speck. Everything on the ground is drawn `ART_SCALE` times larger than it
 * was, and the field's slots and wavelengths grow with it, so a wood is still a wood standing in front of a town —
 * only the land under them is the same sixty million units it always was.
 */
export const ART_SCALE = 30;

/** How the field is laid out. `cell` is the width of one slot; the pool caps how many of each thing may be drawn. */
export const FIELD = Object.freeze({
  /** One tree slot per 3 600 units — three and a half metres, which is what a wood actually stands at. */
  cell: 3_600 * ART_SCALE,
  grassCell: 1_100 * ART_SCALE,
  rockCell: 26_000 * ART_SCALE,
  /** Pools: what may be drawn at once. A forest of nine thousand trees is one draw call, so this is the whole cost. */
  trees: 7_000,
  bushes: 5_000,
  tufts: 9_000,
  boulders: 2_400,
  outcrops: 160,
  /** The pool's radius, from the eye's distance to what it is looking at. */
  near: 26_000 * ART_SCALE,
  far: 2_000_000 * ART_SCALE,
  reach: 1.35,
  /** Each layer stops where it stops being worth a triangle: a tree at a million units is a pixel. */
  treeFar: 760_000 * ART_SCALE,
  rockFar: 1_500_000 * ART_SCALE,
  /** How much of the pool's radius is spent thinning out, so the wood has a horizon instead of a cut edge. */
  fade: 0.5,
  /** Slots iterated per axis, at most. The grid coarsens with distance so a rebuild stays a few milliseconds. */
  steps: 96,
  /** The wavelength of the cover: a wood is a kilometre or two across, a grove a few hundred metres. */
  woodScale: 1_100_000 * ART_SCALE,
  groveScale: 320_000 * ART_SCALE,
});

/** A hash of two integers: the field's only source of chance, so a cell is the same cell forever. */
export function hash2(x, y, seed = 0) {
  let h = (x * 374_761_393 + y * 668_265_263 + seed * 2_147_483_647) | 0;
  h = (h ^ (h >>> 13)) * 1_274_126_177;
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296;
}

/** Three hashes from one cell, which is all a species needs. */
export const rollOf = (cx, cz) => [hash2(cx, cz, 7), hash2(cx, cz, 13), hash2(cx, cz, 29)];

const smooth = (t) => t * t * (3 - 2 * t);

/** Value noise on the world grid, 0..1. The same shape the ground shader draws, so the paint and the wood agree. */
export function noiseAt(x, z, seed = 0) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const sx = smooth(x - xi);
  const sz = smooth(z - zi);
  const a = hash2(xi, zi, seed);
  const b = hash2(xi + 1, zi, seed);
  const c = hash2(xi, zi + 1, seed);
  const d = hash2(xi + 1, zi + 1, seed);
  return (a * (1 - sx) + b * sx) * (1 - sz) + (c * (1 - sx) + d * sx) * sz;
}

/**
 * The cover of the land, 0 (bare) to 1 (close wood): two octaves of value noise, a slow one for the country and a
 * quicker one for the groves inside it. Everything green reads it — the tree density here, the ground's own tint in
 * `surface-art.js` — so a stand of trees and the darker floor under it are the same place.
 */
export function clusterAt(x, z) {
  const country = noiseAt(x / FIELD.woodScale, z / FIELD.woodScale, 3);
  const grove = noiseAt(x / FIELD.groveScale, z / FIELD.groveScale, 11);
  return Math.min(1, Math.max(0, country * 0.62 + grove * 0.38));
}

/** How wooded a point is, once the noise is shaped into a decision: bare below 0.38, close wood above 0.72. */
export function woodAt(x, z) {
  return smooth(Math.min(1, Math.max(0, (clusterAt(x, z) - 0.38) / 0.34)));
}

/** Where a formation is: a slow noise of its own, so ore comes in fields and not as a sprinkle. */
export function formationAt(x, z) {
  return noiseAt(x / 780_000, z / 780_000, 71);
}

/**
 * What grows where: a world's whole ecology, as one pure rule.
 *
 * Water and lava hold nothing. A frozen or sandy shore keeps palms and scrub. High ground keeps conifers and the odd
 * snag. A slope gets stones instead of trees, and a stone field is where an ore outcrop shows. The world's own `life`
 * share thins the *plants* (a terran keeps a wood, a barren world a handful) and leaves stone alone, because stone is
 * not alive. `wood` is `woodAt` at the same point: the cover decides whether a cell is in a wood or in a meadow. `dry`
 * is 0..1 for an arid world: the firs go, the grass thins to a quarter, and the dead wood outlasts the living.
 */
export function densityFor(ground, species, life = 1, wood = 0.55, dry = 0) {
  const { land, slope, tile } = ground;
  if (land <= 0.012) return 0;
  const barren = BARREN_GIDS.has(tile);
  const rocky = ROCKY_GIDS.has(tile);
  const sandy = tile === 3;
  const frozen = tile === 7;
  const high = land > 0.78;
  const steep = slope > 0.42;
  const arid = Math.max(0, Math.min(1, dry));
  const dryness = DRY_FACTORS[species] ?? 1;
  const plant = (value) => Math.max(0, Math.min(1, value * life * (1 - arid * (1 - dryness))));
  switch (species) {
    case 'conifer':
      if (barren || frozen || sandy || steep) return 0;
      return plant((0.06 + wood * 0.92) * (0.34 + (1 - land) * 0.5 - slope * 0.5));
    case 'broadleaf':
      if (barren || frozen || sandy || steep) return 0;
      return plant((0.04 + wood * 0.9) * (0.42 + (1 - land) * 0.5 - slope * 0.45) * (high ? 0.3 : 1));
    case 'palm':
      if (barren || frozen) return 0;
      return plant(sandy ? 0.2 : (land < 0.05 ? 0.1 : 0));
    case 'snag':
      if (barren) return plant(0.03);
      if (frozen || sandy) return 0;
      return plant(high || steep ? 0.09 : 0.015 + (1 - wood) * 0.03);
    case 'bush':
      if (barren) return plant(0.04);
      if (frozen) return plant(0.02);
      return plant((0.18 + wood * 0.62 + (1 - wood) * 0.3) * (1 - slope * 0.4));
    case 'tuft':
      if (barren || frozen || sandy) return 0;
      return plant((0.9 - wood * 0.35) * (1 - slope * 0.7));
    case 'boulder':
      if (frozen || sandy) return 0.07;
      return Math.min(0.9, 0.1 + slope * 0.62 + (rocky ? 0.42 : 0) + (1 - wood) * 0.12);
    case 'ore':
      if (frozen) return 0;
      return rocky ? 0.05 : (slope > 0.2 ? 0.014 : 0.003);
    default:
      return 0;
  }
}

/**
 * The pool's radius, from how far the eye is from what it is looking at. A town shot needs a few hundred thousand
 * units of wood; a shot from orbit needs none, and the pool must not grow past what a frame can draw.
 */
export function reachFor(distance) {
  return Math.max(FIELD.near, Math.min(FIELD.far, distance * FIELD.reach));
}

/**
 * How much of a plant survives a desert (2026-12-04, the desert world): dead wood outlasts the living wood, scrub
 * outlasts the broadleaf, and palms keep their shore. The numbers are the shares `densityFor` multiplies by when the
 * view is told the world is dry — a table, so the panel and the tests read the same rule the field applies.
 */
export const DRY_FACTORS = Object.freeze({
  conifer: 0,
  broadleaf: 0.15,
  palm: 1,
  snag: 0.55,
  bush: 0.6,
  tuft: 0.25,
  boulder: 1,
  ore: 1,
});

/**
 * The map's ore seats standing on every tile of a tiled world: a seam is a fact about the land, so the ore repeats
 * with it. A one-tile world is the seats themselves, untouched.
 */
export function oreSeatCopies(seats, world) {
  if (!world || (world.tilesX ?? 1) === 1 && (world.tilesZ ?? 1) === 1) return seats.map((seat) => ({ ...seat }));
  const copies = [];
  for (const seat of seats) {
    for (const { ix, iz } of world.tiles()) {
      const at = world.toWorld(seat.x, seat.z, ix, iz);
      copies.push({ ...seat, x: at.x, z: at.z });
    }
  }
  return copies;
}

/**
 * The grid stride for a rebuild. Every slot is walkable, but a slot is 3 600 units and the pool can reach two million,
 * so past a point the walk has to skip: `stride` keeps one rebuild at most `steps` slots per axis. The skipped slots
 * are the far ones — a tree two kilometres away is a speck — so the near wood stays whole.
 */
export function strideFor(radius, cell = FIELD.cell) {
  return Math.max(1, Math.ceil(radius / (cell * FIELD.steps)));
}

/**
 * How much of a slot survives at `away` from the eye: everything close, then a fall to nothing at the pool's rim. This
 * is what gives the wood a horizon, and what keeps the far half of the disc from eating the pool the near half needs.
 */
export function edgeAt(away, radius) {
  const fade = radius * FIELD.fade;
  const t = Math.min(1, Math.max(0, (radius - away) / Math.max(1, fade)));
  return smooth(t);
}
