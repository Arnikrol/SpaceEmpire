/**
 * Earth's own landforms, sculpted into the one map the planet repeats.
 *
 * The owner, 2026-12-04: *"in some sections of the map reorganize the current map based on earth topography"*. The
 * planet's plan is a good island but it is an island of noise: broad highlands, scattered lakes, a coast. What it has
 * none of is the *shapes* a world's surface actually takes — a collision belt with snow on it, a graben with a chain of
 * lakes in its floor, a river that runs from the hills to a delta, a tableland cut by a gorge, fjords where a coast
 * drowns, a volcano with a crater. Those are what make a shot read as a country rather than as a relief map.
 *
 * **A section is an offset, not a stamp.** Every feature here *adds* a smooth field to the ground that is already
 * there — it lifts the country into a range, drops it into a trough, cuts a channel through it — instead of replacing
 * the heights with a shape of its own. The noise the plan already has rides on top of the offset, so a lifted range is
 * made of the same crags, spurs and gullies as the lowland it rose out of, and a section can never show as the clean
 * edge of a decal. That is the whole trick, and it is why the sculptors below are pure arithmetic on a height.
 *
 * Six sections, each named for the part of Earth it is drawn from:
 *
 *  - **the fold belt** (Himalaya, Andes): a range where two plates meet, with a tableland behind the crest and snow on
 *    the highest ground — the palette already paints rock on the flanks and snow above the snow line.
 *  - **the rift** (East African Rift): two escarpments with a trough between them and a chain of lakes in the floor,
 *    each lake below the water line so it fills with the same sea the coast does.
 *  - **the great river** (Nile, Amazon): a channel that rises in the hills and falls to a mouth, in a floodplain, with
 *    a delta fan of distributaries where it meets the sea.
 *  - **the mesa country** (Colorado, the Sahara's edges): a tableland at the dry band's own height, stepped into buttes
 *    and cut by a winding gorge.
 *  - **the fjords** (Norway, Chile): narrow, deep, steep-walled inlets drown a coast.
 *  - **the cone** (Fuji, Etna): a single stratovolcano with a crater, standing on the plain.
 *
 * Everything is measured in map units and in the grid's own heights (0…1, sea at `seaLevel`), so a section is the same
 * shape at 192 or 1023 samples a side, and a feature too narrow for the grid is widened to the grid rather than lost.
 * A **keep** disc — the capital's own country — is never touched: whatever the captain built a colony on stays the
 * ground it was built on.
 *
 * Pure: no three.js, no DOM, no clock. `heights` is a `Float32Array` of (resolution + 1)² samples, row-major, row 0 at
 * the map's −z edge, exactly as `planet3d.js` reads it.
 */

const clamp = (value, low, high) => (value < low ? low : value > high ? high : value);
const smoothstep = (edge0, edge1, value) => {
  const t = clamp((value - edge0) / Math.max(1e-9, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};
const mix = (a, b, t) => a + (b - a) * t;

/** A hash of two integers, the same one the field uses: the sculpt is the same world every time it is read. */
function hash2(x, y, seed = 0) {
  let h = (x * 374_761_393 + y * 668_265_263 + seed * 2_147_483_647) | 0;
  h = (h ^ (h >>> 13)) * 1_274_126_177;
  return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296;
}

/** Value noise on the hashed lattice: the sub-peaks of a ridge and the wander of a canyon are made of it. */
function noise2(x, y, seed = 0) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = smoothstep(0, 1, x - xi);
  const ty = smoothstep(0, 1, y - yi);
  const a = hash2(xi, yi, seed);
  const b = hash2(xi + 1, yi, seed);
  const c = hash2(xi, yi + 1, seed);
  const d = hash2(xi + 1, yi + 1, seed);
  return mix(mix(a, b, tx), mix(c, d, tx), ty);
}

/** Ridged noise: sharp crests rather than the rounded lumps plain noise gives. */
function ridged2(x, y, seed = 0) {
  return Math.pow(1 - Math.abs(noise2(x, y, seed) * 2 - 1), 1.6);
}

/**
 * Three octaves of ridged noise: what a *range* is made of. One octave gives a lump, three give peaks standing on
 * shoulders standing on spurs, which is the difference between a hill and a mountain on the glass.
 */
function rangeNoise(x, y, seed = 0) {
  let sum = 0;
  let amplitude = 0.55;
  let frequency = 1;
  let norm = 0;
  for (let octave = 0; octave < 3; octave += 1) {
    sum += ridged2(x * frequency, y * frequency, seed + octave * 17) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2.3;
  }
  return sum / norm;
}

/**
 * The nearest point of a polyline: the distance to it, how far along it that point is (0 at the first point, 1 at the
 * last) and which side of it the sample falls on. Every line-shaped section — the river, the gorge, the inlets — is some
 * function of these three numbers.
 */
function nearestOnPath(path, x, z) {
  const lengths = [];
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    const length = Math.hypot(path[index][0] - path[index - 1][0], path[index][1] - path[index - 1][1]);
    lengths.push(length);
    total += length;
  }
  let best = { d: Infinity, t: 0, side: 1 };
  let walked = 0;
  for (let index = 1; index < path.length; index += 1) {
    const [ax, az] = path[index - 1];
    const [bx, bz] = path[index];
    const dx = bx - ax;
    const dz = bz - az;
    const length2 = dx * dx + dz * dz || 1;
    const u = clamp(((x - ax) * dx + (z - az) * dz) / length2, 0, 1);
    const px = ax + dx * u;
    const pz = az + dz * u;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.d) {
      const side = Math.sign(dx * (z - az) - dz * (x - ax)) || 1;
      best = { d, t: (walked + lengths[index - 1] * u) / (total || 1), side };
    }
    walked += lengths[index - 1];
  }
  return best;
}

/** A point a given share of the way along a polyline. */
function pointOnPath(path, t) {
  const lengths = [];
  let total = 0;
  for (let index = 1; index < path.length; index += 1) {
    const length = Math.hypot(path[index][0] - path[index - 1][0], path[index][1] - path[index - 1][1]);
    lengths.push(length);
    total += length;
  }
  let wanted = clamp(t, 0, 1) * total;
  for (let index = 1; index < path.length; index += 1) {
    if (wanted > lengths[index - 1]) {
      wanted -= lengths[index - 1];
      continue;
    }
    const share = lengths[index - 1] ? wanted / lengths[index - 1] : 0;
    const [ax, az] = path[index - 1];
    const [bx, bz] = path[index];
    return { x: mix(ax, bx, share), z: mix(az, bz, share) };
  }
  return { x: path.at(-1)[0], z: path.at(-1)[1] };
}

/** The box that holds a set of points, grown by `pad`. */
function boxOf(points, pad) {
  let x0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let z1 = -Infinity;
  for (const [x, z] of points) {
    x0 = Math.min(x0, x);
    z0 = Math.min(z0, z);
    x1 = Math.max(x1, x);
    z1 = Math.max(z1, z);
  }
  return [x0 - pad, z0 - pad, x1 + pad, z1 + pad];
}

/**
 * Walk the grid, calling back with the sample's index, its map position and its height. Features only ever touch the
 * samples inside their own box, so a sculpt costs a small share of the grid rather than the whole of it.
 */
function forSamples(heights, resolution, span, bounds, visit) {
  const stride = resolution + 1;
  const step = span / resolution;
  const ix0 = Math.max(0, Math.floor((bounds[0] + span / 2) / step));
  const ix1 = Math.min(resolution, Math.ceil((bounds[2] + span / 2) / step));
  const iy0 = Math.max(0, Math.floor((bounds[1] + span / 2) / step));
  const iy1 = Math.min(resolution, Math.ceil((bounds[3] + span / 2) / step));
  for (let iy = iy0; iy <= iy1; iy += 1) {
    const z = iy * step - span / 2;
    for (let ix = ix0; ix <= ix1; ix += 1) {
      const index = iy * stride + ix;
      visit(index, ix * step - span / 2, z, heights[index]);
    }
  }
}

/**
 * The country a section is about to be drawn on: the mean height of the ground inside its own box. Every raised section
 * is measured against this — *lift this country to the crest*, not *set these samples to the crest* — which is what keeps
 * the plan's own crags and hollows inside the shape it becomes.
 */
function countryOf(heights, resolution, span, bounds, context) {
  let sum = 0;
  let count = 0;
  forSamples(heights, resolution, span, bounds, (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    sum += value;
    count += 1;
  });
  return count ? sum / count : (context.seaLevel + 1) / 2;
}

/**
 * The six sections, in map units of a `span`-wide map (x east, z south; the centre of the map is 0, 0).
 *
 * The placements are chosen against a terran plan's own country — its land is the west and the north, its sea the east
 * — so the range sharpens the highland that is already there, the river runs down a coastal lowland, and the fjords
 * drown a coast that already faces open water. Each height is a *height to lift the country to*, not one to set it at.
 */
export const TOPOGRAPHY = Object.freeze([
  {
    name: 'the fold belt',
    earth: 'Himalaya, Andes',
    kind: 'ridge',
    from: [-14_000_000, -21_000_000],
    to: [22_000_000, -18_000_000],
    width: 3_600_000,
    crest: 0.95,
    // The tableland behind the crest: the Tibetan plateau's own trick, a high flat behind the range.
    plateau: 0.63,
    plateauWidth: 3_400_000,
    plateauSide: -1,
    seed: 11,
  },
  {
    name: 'the rift',
    earth: 'East African Rift',
    kind: 'rift',
    from: [-13_000_000, 9_000_000],
    to: [-8_000_000, 29_000_000],
    width: 2_000_000,
    escarpment: 2_400_000,
    drop: 0.12,
    lakes: 4,
    lakeRadius: 1_700_000,
    seed: 23,
  },
  {
    name: 'the great river',
    earth: 'Nile, Amazon',
    kind: 'river',
    path: [
      [9_500_000, -10_000_000], [9_000_000, -5_000_000], [7_400_000, 0], [5_600_000, 5_000_000],
      [4_400_000, 11_000_000], [3_400_000, 17_000_000], [2_600_000, 22_500_000],
    ],
    width: 1_200_000,
    floodplain: 3_600_000,
    sourceBed: 0.56,
    delta: 3_200_000,
    seed: 37,
  },
  {
    name: 'the mesa country',
    earth: 'Colorado, the Sahara’s edges',
    kind: 'mesa',
    centre: [-19_000_000, 20_000_000],
    radius: 7_500_000,
    top: 0.615,
    canyon: [[-26_000_000, 24_000_000], [-19_000_000, 21_000_000], [-13_000_000, 16_500_000]],
    canyonWidth: 1_100_000,
    canyonDepth: 0.14,
    seed: 53,
  },
  {
    name: 'the fjords',
    earth: 'Norway, Chile',
    kind: 'fjords',
    inlets: [
      { from: [6_400_000, -12_200_000], to: [-900_000, -11_800_000], width: 800_000 },
      { from: [5_800_000, -7_800_000], to: [-1_400_000, -7_000_000], width: 760_000 },
      { from: [5_600_000, -3_400_000], to: [-1_100_000, -2_300_000], width: 720_000 },
    ],
    seed: 71,
  },
  {
    name: 'the cone',
    earth: 'Fuji, Etna',
    kind: 'cone',
    centre: [-13_000_000, -11_000_000],
    radius: 5_500_000,
    height: 0.26,
    crater: 0.45,
    seed: 89,
  },
]);

/** A collision belt: the country lifted into a crest, with a tableland behind it and foothills in front. */
function sculptRidge(heights, resolution, span, feature, context) {
  const { from, to, width, crest, plateau, plateauWidth, plateauSide, seed } = feature;
  const axis = [from, to];
  const bounds = boxOf(axis, width * 2.4 + plateauWidth);
  const country = countryOf(heights, resolution, span, bounds, context);
  const lift = Math.max(0.02, crest - country);
  const table = Math.max(0.01, plateau - country);
  let touched = 0;
  forSamples(heights, resolution, span, bounds, (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    const { d, t, side } = nearestOnPath(axis, x, z);
    // The ends of a belt taper out: a range that stops at a point stops as a shoulder, not as a disc with a rim.
    const ends = smoothstep(0, 0.07, t) * (1 - smoothstep(0.93, 1, t));
    if (ends <= 0) return;
    // The crest wanders along the belt and breaks into peaks, which is what a fold belt looks like from above. The
    // ridges of a fold belt run *along* it — long parallel crests with saddles between them — so the noise that shapes
    // the lift is stretched along the axis and squeezed across it.
    const along = noise2(t * 7, 0.5, seed);
    const peak = rangeNoise(t * 26, (d / width) * 2.6, seed + 1);
    const belt = Math.exp(-((d / width) ** 2));
    let offset = lift * ends * belt * (0.55 + 0.45 * peak) * (0.82 + 0.18 * along);
    // Foothills: the last of the range, out where the crest has faded.
    offset += lift * 0.16 * ends * Math.exp(-((d / (width * 1.9)) ** 2)) * (1 - belt) * (0.5 + 0.5 * peak);
    if (plateau > 0 && side === (plateauSide ?? -1) && d > width * 0.7) {
      const behind = smoothstep(width * 0.7, width * 2, d) * (1 - smoothstep(plateauWidth, plateauWidth * 1.8, d));
      offset = Math.max(offset, table * behind * ends);
    }
    if (offset <= 1e-4) return;
    touched += 1;
    heights[index] = clamp(value + offset, 0, 1);
  });
  return touched;
}

/** A graben: two escarpments, a trough between them, and a chain of lakes standing in the floor. */
function sculptRift(heights, resolution, span, feature, context) {
  const { from, to, width, escarpment, drop, lakes, lakeRadius, seed } = feature;
  const axis = [from, to];
  let touched = 0;
  forSamples(heights, resolution, span, boxOf(axis, escarpment + width * 4), (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    const { d } = nearestOnPath(axis, x, z);
    if (d > escarpment + width * 3) return;
    // The faults: the ground steps up on both sides of the trough, and the escarpment wanders with the country's noise.
    const at = escarpment * (0.82 + 0.36 * noise2(x / 6_000_000, z / 6_000_000, seed));
    const shoulder = Math.exp(-(((d - at) / (width * 0.7)) ** 2)) * 0.05;
    const trough = Math.exp(-((d / width) ** 2)) * drop;
    const next = clamp(value + shoulder - trough, 0, 1);
    if (Math.abs(next - value) > 1e-4) touched += 1;
    heights[index] = next;
  });
  // The lakes: each one a basin under the water line, with a soft shore, so the sea fills it and a beach rings it.
  for (let lake = 0; lake < lakes; lake += 1) {
    const t = lakes > 1 ? 0.14 + (lake * 0.72) / (lakes - 1) : 0.5;
    const centre = pointOnPath(axis, t);
    const radius = lakeRadius * (0.7 + hash2(lake, 3, seed) * 0.6);
    const floor = context.seaLevel - 0.03;
    forSamples(heights, resolution, span, boxOf([[centre.x, centre.z]], radius * 1.8), (index, x, z, value) => {
      if (context.protectedAt(x, z)) return;
      // A lake is not a disc: its shore wanders with the same noise as the country around it.
      const d = Math.hypot(x - centre.x, z - centre.z) / radius;
      const basin = 1 - smoothstep(0.45, 1, d + (noise2(x / 1_400_000, z / 1_400_000, seed + lake) - 0.5) * 0.45);
      if (basin <= 0) return;
      heights[index] = mix(value, Math.min(value, floor), basin);
      touched += 1;
    });
  }
  return touched;
}

/** A river in its floodplain, and the delta fan it builds where it meets the sea. */
function sculptRiver(heights, resolution, span, feature, context) {
  const { path, width, floodplain, sourceBed, delta } = feature;
  const mouth = path.at(-1);
  const approach = pointOnPath(path, 0.94);
  let touched = 0;
  forSamples(heights, resolution, span, boxOf(path, floodplain + width * 2), (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    const { d, t } = nearestOnPath(path, x, z);
    if (d > floodplain + width * 2) return;
    // The bed falls from the hills to the sea: a river is a gradient, not a trench at one height.
    const bed = mix(sourceBed, context.seaLevel - 0.02, Math.pow(t, 1.3));
    // The floodplain eases the ground down toward the bed, so the river runs in a valley rather than a slot; then the
    // channel cuts the last of it. Both are blends, so the banks keep the plan's own texture.
    const plain = 1 - smoothstep(width, floodplain, d);
    const eased = mix(value, Math.min(value, bed + 0.06), plain * 0.75);
    const channel = 1 - smoothstep(width * 0.3, width, d);
    const next = clamp(mix(eased, Math.min(eased, bed), channel), 0, 1);
    if (next < value - 1e-4) touched += 1;
    heights[index] = next;
  });
  // The delta: a fan of silt built out past the mouth, cut by three distributaries — the shape a river makes when it
  // stops being one river and becomes a dozen.
  const bearing = Math.atan2(mouth[1] - approach.z, mouth[0] - approach.x);
  forSamples(heights, resolution, span, boxOf([[mouth[0], mouth[1]]], delta * 1.6), (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    const dx = x - mouth[0];
    const dz = z - mouth[1];
    const d = Math.hypot(dx, dz);
    if (d > delta * 1.5) return;
    const angle = Math.atan2(dz, dx);
    const off = Math.abs(((angle - bearing + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    const arc = 1 - smoothstep(0.62, 1.1, off);
    if (arc <= 0) return;
    const reach = (1 - smoothstep(0, delta * 1.4, d)) * arc;
    const fan = context.seaLevel + 0.004 + 0.016 * reach;
    let next = mix(value, Math.max(value, fan), reach);
    // Each distributary is a lane of water across the fan.
    for (const spread of [-0.5, 0, 0.5]) {
      const lane = Math.abs(((angle - bearing - spread + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * Math.max(1, d);
      const cut = (1 - smoothstep(width * 0.4, width * 1.2, lane)) * arc;
      next = mix(next, Math.min(next, context.seaLevel - 0.014), cut);
    }
    heights[index] = clamp(next, 0, 1);
    if (next > value + 1e-4) touched += 1;
  });
  return touched;
}

/** A tableland at the dry band's height, stepped into buttes, cut by a gorge. */
function sculptMesa(heights, resolution, span, feature, context) {
  const { centre, radius, top, canyon, canyonWidth, canyonDepth, seed } = feature;
  const bounds = boxOf([centre], radius * 1.4);
  const country = countryOf(heights, resolution, span, bounds, context);
  const lift = Math.max(0.01, top - country);
  let touched = 0;
  forSamples(heights, resolution, span, bounds, (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    const bearing = Math.atan2(z - centre[1], x - centre[0]);
    // The outline is not a circle: a tableland has a ragged edge, and it is drawn by the country's own noise.
    const ragged = 0.82 + 0.35 * noise2(Math.cos(bearing) * 2 + 7, Math.sin(bearing) * 2 + 7, seed);
    const d = Math.hypot(x - centre[0], z - centre[1]) / (radius * ragged);
    if (d > 1.2) return;
    // Terraces: a plateau is not a dome, it is a stack of steps, and its edge falls off in three of them. Its surface
    // is rubble and shallow washes, not a billiard table, so the lift carries the country's own noise as well.
    const steps = Math.round((1 - smoothstep(0.55, 1.05, d)) * 3) / 3;
    if (steps <= 0) return;
    const rubble = 0.62 + 0.38 * noise2(x / 1_600_000, z / 1_600_000, seed + 2);
    const offset = lift * steps * rubble;
    if (offset <= 1e-4) return;
    touched += 1;
    heights[index] = clamp(value + offset, 0, 1);
  });
  // The gorge, cut down through the plateau to a floor of its own.
  forSamples(heights, resolution, span, boxOf(canyon, canyonWidth * 4), (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    const { d } = nearestOnPath(canyon, x, z);
    const gorge = 1 - smoothstep(canyonWidth * 0.45, canyonWidth * 1.7, d);
    if (gorge <= 0) return;
    const floor = country + Math.max(0, lift - canyonDepth) + (noise2(x / 2_000_000, z / 2_000_000, seed) - 0.5) * 0.02;
    const cut = mix(value, Math.min(value, floor), gorge);
    if (cut < value - 1e-4) touched += 1;
    heights[index] = cut;
  });
  return touched;
}

/**
 * Fjords: narrow inlets drowned by the sea, with walls that do not soften.
 *
 * A fjord is a *drowned valley in a coast*, not a canal inland: the ground the inlet runs into has to be coastal — near
 * the water line — or the same carve would dig a lake into the middle of the continent. So the rule asks the grid first,
 * and the carve eases to nothing as the valley climbs.
 */
function sculptFjords(heights, resolution, span, feature, context) {
  const low = context.seaLevel + 0.22;
  const high = context.seaLevel + 0.42;
  let touched = 0;
  for (const inlet of feature.inlets) {
    const line = [[inlet.from[0], inlet.from[1]], [inlet.to[0], inlet.to[1]]];
    const width = inlet.width;
    forSamples(heights, resolution, span, boxOf(line, width * 4), (index, x, z, value) => {
      if (context.protectedAt(x, z)) return;
      // A fjord drowns a coast: it will not be cut into high ground, but a coastal hill is exactly where one runs.
      const coastal = 1 - smoothstep(low, high, value);
      if (coastal <= 0) return;
      const { d, t } = nearestOnPath(line, x, z);
      if (d > width * 3.4) return;
      // The sea gets into the valley and stays; the head of the inlet is where it stops and the valley climbs away.
      const bed = context.seaLevel - 0.02 - 0.03 * smoothstep(0, 1, t);
      const depth = (1 - smoothstep(0.58, 1, t)) * coastal * (1 - smoothstep(width * 0.9, width * 2.2, d));
      const next = mix(value, Math.min(value, bed), depth);
      if (Math.abs(next - value) > 1e-4) touched += 1;
      heights[index] = next;
    });
  }
  return touched;
}

/** A stratovolcano: a cone with a crater, standing on whatever ground is already there. */
function sculptCone(heights, resolution, span, feature, context) {
  const { centre, radius, height, crater, seed } = feature;
  let touched = 0;
  forSamples(heights, resolution, span, boxOf([centre], radius * 1.25), (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    const dx = x - centre[0];
    const dz = z - centre[1];
    const d = Math.hypot(dx, dz) / radius;
    if (d > 1.2) return;
    // A volcano is round in plan and furrowed in profile: the radius breathes with the bearing, the flank falls to
    // nothing at its foot, and the crater is a pit in the summit.
    const bearing = Math.atan2(dz, dx);
    const reach = 1 + (noise2(Math.cos(bearing) * 1.6 + 4, Math.sin(bearing) * 1.6 + 4, seed) - 0.5) * 0.3;
    const flank = Math.exp(-Math.pow((d * reach) * 2.1, 1.7)) * (1 - smoothstep(0.85, 1.2, d));
    // Radial gullies down the flanks, and a summit that is a little off centre — a cone of ash has both. The gullies
    // are indexed by the *bearing as a point on the circle*, not by the angle itself: an angle jumps at ±π, and a noise
    // read across that jump draws a seam of radial spokes down the cone.
    const gullies = 0.8 + 0.2 * noise2(Math.cos(bearing) * 5 + 3, Math.sin(bearing) * 5 + 3, seed + 3);
    const pit = Math.exp(-Math.pow(d * 6.5, 2)) * height * crater;
    const offset = height * flank * gullies - pit * flank;
    if (Math.abs(offset) <= 1e-4) return;
    touched += 1;
    heights[index] = clamp(value + offset, 0, 1);
  });
  return touched;
}

/**
 * A dune sea: long parallel crests, each with a steep lee side, wandering with the country's own noise.
 *
 * An erg is not a field of hills — it is *lines*, and that is what makes a desert read as a desert from the air. The
 * dunes run on a bearing, their spacing is a slow noise rather than a fixed wavelength, and the crest is sharp on the
 * downwind side and long on the upwind one, which is the asymmetry a sand sea actually has.
 */
function sculptDunes(heights, resolution, span, feature, context) {
  const { centre, radius, bearing = 0.6, spacing = 3_200_000, height = 0.055, seed } = feature;
  const cos = Math.cos(bearing);
  const sin = Math.sin(bearing);
  let touched = 0;
  forSamples(heights, resolution, span, boxOf([centre], radius), (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    const dx = x - centre[0];
    const dz = z - centre[1];
    const d = Math.hypot(dx, dz) / radius;
    if (d > 1) return;
    // The edge is a soft skirt, so an erg does not end in a wall.
    const skirt = 1 - smoothstep(0.6, 1, d + (noise2(x / 7_000_000, z / 7_000_000, seed) - 0.5) * 0.25);
    if (skirt <= 0) return;
    // Across the bearing the dunes repeat; along it they wander, and a second, longer set crosses the first — which is
    // what a sand sea looks like from the air: crests, and crests across the crests.
    const across = (dx * cos + dz * sin) / spacing;
    const along = (-dx * sin + dz * cos) / (spacing * 5);
    const wander = (noise2(along, 0.5, seed) - 0.5) * 0.6 + (noise2(across * 0.3, 2.5, seed + 1) - 0.5) * 0.3;
    const phase = (across + wander) % 1;
    const wave = Math.pow(Math.sin(Math.PI * clamp(phase, 0, 1)), 2.4);
    const cross = (dx * -sin + dz * cos) / (spacing * 2.7);
    const secondary = 0.5 + 0.5 * Math.sin(cross * Math.PI * 2 + noise2(across, 1.5, seed + 9) * 3);
    const grain = 0.55 + 0.45 * noise2(across * 12, along * 30, seed + 3);
    const offset = height * skirt * (wave * (0.7 + 0.3 * secondary) + secondary * 0.45) * grain;
    if (offset <= 1e-4) return;
    touched += 1;
    heights[index] = clamp(value + offset, 0, 1);
  });
  return touched;
}

/**
 * A wadi: a dry riverbed braided across the sand, with a playa — a salt pan — where it ends in a flat basin.
 *
 * The bed itself is *below* the sand around it and stays above the water line: a wadi is where water goes when it comes,
 * not where it stands. The playa is the flat white floor of the basin, so the palette's shore band paints it and the
 * colony finds a building site in the middle of a desert.
 */
function sculptWadi(heights, resolution, span, feature, context) {
  const { path, width, bank, playa, playaRadius, seed } = feature;
  const mouth = pointOnPath(path, 1);
  let touched = 0;
  forSamples(heights, resolution, span, boxOf(path, playaRadius + bank * 2), (index, x, z, value) => {
    if (context.protectedAt(x, z)) return;
    const { d, t } = nearestOnPath(path, x, z);
    if (d > bank + width * 3) return;
    // The bed: a channel a few banks wide, worn down to a floor a little above the sea.
    const floor = context.seaLevel + 0.012 + 0.03 * (1 - t);
    const channel = 1 - smoothstep(width * 0.4, width, d);
    const worn = mix(value, Math.min(value, floor + 0.012), (1 - smoothstep(width, bank, d)) * 0.85);
    const cut = mix(worn, Math.min(worn, floor), channel);
    // Braiding: two or three threads of deeper sand across the bed, and bars between them.
    const braid = Math.sin(d / (width * 0.55) + t * 11 + noise2(x / 900_000, z / 900_000, seed) * 2) * 0.5 + 0.5;
    const next = clamp(mix(cut, Math.min(cut, floor - 0.01), channel * braid * 0.7), 0, 1);
    if (Math.abs(next - value) > 1e-4) touched += 1;
    heights[index] = next;
  });
  // The playa: the basin the wadi ends in, flattened to a pan that is salt-white and just above the water.
  for (const [cx, cz] of [[mouth.x, mouth.z]]) {
    const floor = context.seaLevel + 0.008;
    forSamples(heights, resolution, span, boxOf([[cx, cz]], playaRadius * 1.6), (index, x, z, value) => {
      if (context.protectedAt(x, z)) return;
      const d = Math.hypot(x - cx, z - cz) / playaRadius;
      const pan = 1 - smoothstep(0.25, 1.15, d + (noise2(x / 2_200_000, z / 2_200_000, seed + 5) - 0.5) * 0.35);
      if (pan <= 0) return;
      const next = mix(value, floor + (noise2(x / 700_000, z / 700_000, seed + 7) - 0.5) * 0.004, pan * 0.9);
      if (Math.abs(next - value) > 1e-4) touched += 1;
      heights[index] = clamp(next, 0, 1);
    });
  }
  void playa;
  return touched;
}

/**
 * An oasis: a shallow basin whose floor sits *under* the water line, so the same sea that fills the coast fills it, with a
 * ring of damp ground around it that keeps the palms up.
 */
function sculptOasis(heights, resolution, span, feature, context) {
  const { centres, radius, depth = 0.045, seed } = feature;
  let touched = 0;
  for (const [cx, cz] of centres) {
    const reach = radius * (0.7 + hash2(Math.round(cx), Math.round(cz), seed) * 0.6);
    const floor = context.seaLevel - depth;
    forSamples(heights, resolution, span, boxOf([[cx, cz]], reach * 1.8), (index, x, z, value) => {
      if (context.protectedAt(x, z)) return;
      const d = Math.hypot(x - cx, z - cz) / reach;
      // Not a disc: a hollow with a wandering shore, and a damp ring around it.
      const basin = 1 - smoothstep(0.45, 1, d + (noise2(x / 1_200_000, z / 1_200_000, seed + 2) - 0.5) * 0.4);
      if (basin <= 0) return;
      const damp = 1 - smoothstep(1, 1.6, d);
      const target = mix(value, Math.min(value, floor), basin) - damp * 0.012;
      if (Math.abs(target - value) > 1e-4) touched += 1;
      heights[index] = clamp(target, 0, 1);
    });
  }
  return touched;
}

const SCULPTORS = Object.freeze({
  ridge: sculptRidge,
  rift: sculptRift,
  river: sculptRiver,
  mesa: sculptMesa,
  fjords: sculptFjords,
  cone: sculptCone,
  dunes: sculptDunes,
  wadi: sculptWadi,
  oasis: sculptOasis,
});

/**
 * The desert's own set: **mountains, water and sand** in one country, which is the surface the owner asked for on
 * 2026-12-04 — *"a mix of mountains water and desert with resources to harvest"*.
 *
 * A fold belt gives the ranges (and the snow line the palette draws), a mesa country gives the stone tables, a dune sea
 * covers the lowland with crests, a wadi braids across it to a salt pan, and two oasis basins put water — and the only
 * palms — in the middle of the sand. The ore is not a section: it is the seam fields `foliage-field.js` plants, and a
 * desert is asked for more of them.
 */
export const DESERT_TOPOGRAPHY = Object.freeze([
  {
    name: 'the range',
    earth: 'Atlas, Zagros',
    kind: 'ridge',
    from: [-16_000_000, -20_000_000],
    to: [18_000_000, -16_000_000],
    width: 5_000_000,
    crest: 0.95,
    plateau: 0.66,
    plateauWidth: 4_000_000,
    plateauSide: -1,
    seed: 131,
  },
  {
    name: 'the dune sea',
    earth: 'Erg Chebbi, Rub’ al Khali',
    kind: 'dunes',
    centre: [2_000_000, 9_000_000],
    radius: 17_000_000,
    bearing: 0.62,
    spacing: 2_600_000,
    height: 0.105,
    seed: 137,
  },
  {
    name: 'the wadi',
    earth: 'Wadi Rum, the Draa',
    kind: 'wadi',
    path: [
      [16_000_000, -13_000_000], [12_000_000, -4_000_000], [9_000_000, 4_000_000],
      [7_000_000, 12_000_000], [6_000_000, 19_000_000],
    ],
    width: 1_900_000,
    bank: 3_600_000,
    playa: 1,
    playaRadius: 5_600_000,
    seed: 139,
  },  {
    name: 'the mesas',
    earth: 'Monument Valley',
    kind: 'mesa',
    centre: [-18_000_000, 14_000_000],
    radius: 8_500_000,
    top: 0.62,
    canyon: [[-25_000_000, 18_000_000], [-18_000_000, 14_500_000], [-11_000_000, 10_000_000]],
    canyonWidth: 1_300_000,
    canyonDepth: 0.15,
    seed: 149,
  },
  {
    name: 'the oases',
    earth: 'Siwa, Al-Ahsa',
    kind: 'oasis',
    centres: [[-9_000_000, -2_000_000], [13_000_000, 24_000_000]],
    radius: 3_400_000,
    depth: 0.05,
    seed: 151,
  },
  {
    name: 'the cone',
    earth: 'Jebel Marra',
    kind: 'cone',
    centre: [-9_000_000, 24_000_000],
    radius: 5_000_000,
    height: 0.24,
    crater: 0.4,
    seed: 157,
  },
]);

/** The sections a world of this surface type is sculpted with: a desert is sand, water and stone; anything else is Earth's temperate set. */
export const topographyFor = (type) => (type === 'desert' ? DESERT_TOPOGRAPHY : TOPOGRAPHY);

/**
 * Sculpt the six sections into a height grid, in place, and say what was built.
 *
 * `keep` is a list of `{ x, z, radius }` discs the sculpt never enters — a colony's own country, so a world that is
 * reorganised under a captain does not move the ground his capital stands on. The sections are applied in the order they
 * are listed, so a river that runs to the sea is not cut in two by a tableland placed after it.
 *
 * The last pass is the one that makes a section look like ground rather than like a shape: **three octaves of ridged
 * noise, scaled by how far the section moved the sample**. A crest gets crags, a flank gets spurs and gullies, a
 * tableland gets rubble — and the country a section fades into, which it barely moved, keeps the plan's own texture
 * untouched. `grain` scales it, and 0 turns it off (a plan already rough at the sample scale does not want more).
 */
export function sculptTopography(heights, resolution, {
  span = 60_000_000, seaLevel = 0.26, keep = [], features = TOPOGRAPHY, grain = 0.45,
} = {}) {  if (!heights?.length || !resolution) return { applied: [], span };
  const step = span / resolution;
  const discs = (keep ?? []).filter((disc) => disc && Number.isFinite(disc.x) && Number.isFinite(disc.z));
  const context = {
    seaLevel,
    step,
    protectedAt(x, z) {
      for (const disc of discs) {
        if (Math.hypot(x - disc.x, z - disc.z) <= (disc.radius ?? 0)) return true;
      }
      return false;
    },
  };
  const before = Float32Array.from(heights);
  const applied = [];
  for (const feature of features) {
    const sculpt = SCULPTORS[feature.kind];
    if (!sculpt) continue;
    const samples = sculpt(heights, resolution, span, feature, context);
    applied.push({ name: feature.name, earth: feature.earth, kind: feature.kind, samples });
  }
  if (grain > 0) {
    const stride = resolution + 1;
    // The grain's own wavelength: three samples at the fine end, so a sculpt never carries a bump the grid cannot draw.
    const fine = Math.max(1, step * 3);
    for (let iy = 0; iy <= resolution; iy += 1) {
      const z = iy * step - span / 2;
      for (let ix = 0; ix <= resolution; ix += 1) {
        const index = iy * stride + ix;
        const change = heights[index] - before[index];
        const weight = Math.min(0.055, Math.abs(change) * 0.8);
        if (weight < 0.0015) continue;
        const x = ix * step - span / 2;
        const bumps = rangeNoise(x / fine, z / fine, 29) - 0.47;
        heights[index] = clamp(heights[index] + bumps * weight * grain, 0, 1);
      }
    }
  }
  return { applied, span };
}
