/**
 * What a world's ground carries — ore in the rock, timber in the trees, water at the shore.
 *
 * The surface map is a place, not a painting, so its three resources answer where a thing may stand: an
 * alloy mine has to sit on an outcrop and claims it, a water refinery has to sit at the water's edge, and
 * every work costs timber that only a felled tree pays (the owner, 2026-12-04: *"photorealistic trees grass
 * rock formations rocks with alloys for mines placements cutting down trees for wood water purification
 * plants near water sources"*). The rules are here, apart from the scene, so they can be checked in node.
 */

/** How much timber a felled plant gives, by species: a broadleaf is a roof, a bush is a bundle of kindling. */
export const TIMBER = Object.freeze({
  stock: 24,
  per: Object.freeze({ conifer: 6, broadleaf: 7, palm: 3, snag: 2, bush: 1 }),
});

/** The timber a plant of this species is worth. Anything that is not a plant is worth nothing. */
export function timberOf(species) {
  return TIMBER.per[species] ?? 0;
}

/**
 * What each work costs in timber. The capital arrived with the colony ship and is free; everything the
 * colony raises afterwards is built out of the wood it cuts, so a town is a thing the captain makes.
 */
export const WOOD_COST = Object.freeze({
  mainbase: 0, mine: 6, steel: 8, water: 4, power: 8, reactor: 5, lab: 6, habitat: 10, station: 10, shipyard: 12, shieldgen: 10,
});

export function woodCostOf(key) {
  return WOOD_COST[key] ?? 0;
}

/**
 * How close a mine has to stand to the outcrop it works, as a multiple of the outcrop's own footprint — the
 * mine's pad and the rock overlap, which is what "on the ore" looks like from the air.
 */
export const ORE_REACH = 2.2;

/** The works that are put *on* an outcrop rather than merely near one: both mines, and nothing else. */
export function needsOre(key) {
  return key === 'mine' || key === 'steel';
}

/**
 * The outcrop a mine may claim at this point: the nearest one in reach that nobody has claimed yet, or
 * `null` when there is no ore under the pointer.
 */
export function oreNear(point, nodes = [], reach = ORE_REACH) {
  let best = null;
  let bestDistance = Infinity;
  for (const node of nodes) {
    if (!node || node.claimed) continue;
    const distance = Math.hypot(point.x - node.x, point.z - node.z);
    if (distance > node.r * reach || distance >= bestDistance) continue;
    best = node;
    bestDistance = distance;
  }
  return best;
}

/**
 * How close a water refinery has to stand to water, as a share of the map's own span. Sampled on rings
 * around the point rather than by distance to a shoreline: the ground is a height field, so "is this wet"
 * is a question the caller answers with the same `groundAt` the rest of the surface uses.
 */
export const WATER_REACH = 0.006;

/**
 * The nearest water within `reach` of a point, in map units, or `null` if the point stands dry. The rings
 * widen with the reach so a refinery on a lake shore and one on a coast are both answered, and the cheapest
 * answer is the first ring that finds water.
 */
export function waterNear(point, reach, isWet, { rings = 4, spokes = 12 } = {}) {
  for (let ring = 1; ring <= rings; ring += 1) {
    const radius = (reach * ring) / rings;
    for (let spoke = 0; spoke < spokes; spoke += 1) {
      const angle = (spoke / spokes) * Math.PI * 2;
      if (isWet(point.x + Math.cos(angle) * radius, point.z + Math.sin(angle) * radius)) return radius;
    }
  }
  return null;
}

/** A tree is remembered by where it stands, so a rebuild of the pool knows not to plant it again. */
export function fellKey(x, z) {
  return `${Math.round(x)}|${Math.round(z)}`;
}
