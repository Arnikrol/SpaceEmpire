/**
 * The planet, from the ground: a 3D terrain the size of a strategy map.
 *
 * The sector view is the space *around* a world; this is the world itself — a height field six
 * thousand units across (the scale of an Age of Empires map: two hundred tiles a side), a sea, a
 * sun, the seat's **main base** on the flattest ground near the middle, and an editor palette that
 * places hulls on the ground by clicking it. The owner's ask (2026-12-01), as a first pass: a terrain
 * map with the base on it and the ability to add units; what the units then *do* on the ground is
 * the next iteration.
 *
 * Everything here is client-side and seeded by the world's own id, so a world looks the same each
 * time it is opened and no server round-trip is needed to walk on it.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { BUILDINGS, GROUND, PLANET_TYPES, SEAT_COLOURS } from './empire-rules.js';
import { applyGroundDetail, fitModel, fitTerrain, loadModel } from './model-art.js';
import { fitOptions, loadTerrainOverrides, overrideFor } from './terrain-overrides.js';
import { studioModel } from './resource-render.js';
import { createGroundMaterial, createWaterMaterial, makeGroundAtlas } from './surface-art.js';
import { createFoliage } from './foliage.js';
import { ART_SCALE } from './foliage-field.js';
import { buildSurface, colourAt, flatEnough, SURFACE_TYPES, typeOf as surfaceTypeOf } from './surface-map.js';

/** Where a downloaded ground would be: the manifest's `terrains` slots name the files per type. */
const TERRAIN_SLOTS = Object.freeze({
  terran: ['models/terrains/low-poly-island.glb', 'models/terrains/hero-mountain.glb', 'models/terrains/3d-terrain-hill.glb', 'models/terrains/terran-2.glb'],
  ocean: ['models/terrains/chromatic-hot-springs-terrain.glb'],
  barren: [
    'models/terrains/032864-1595-overview-mars-hirise.glb',
    'models/terrains/red-sculpted-plains-terrain.glb',
    'models/terrains/rocky-desert-v2-terrain.glb',
    'models/terrains/barren.glb', 'models/terrains/barren-2.glb', 'models/terrains/barren-3.glb',
  ],
  volcanic: ['models/terrains/brimstone-valley-terrain.glb', 'models/terrains/volcanic.glb', 'models/terrains/volcanic-2.glb'],
  ice: [
    'models/terrains/rocky-glacier-snowy-landscape-terrain.glb',
    'models/terrains/snowy-mountain-v2-terrain.glb',
    'models/terrains/snowy-mountain-terrain.glb',
    'models/terrains/mount-kirkjufell-iceland.glb',
    'models/terrains/ice.glb', 'models/terrains/ice-2.glb', 'models/terrains/ice-3.glb',
  ],
  gas: [],
});

/** The structures the editor can place on the ground. More keys here appear in its palette. */
const BUILDING_SLOTS = Object.freeze({
  mainbase: 'models/buildings/mainbase.glb',
  power: 'models/buildings/thermal-power-plant-cooling-tower.glb',
  water: 'models/buildings/poseidon-colony-chemical-refinery.glb',
  mine: 'models/stations/space-station-asteroid-mining-facility.glb',
  steel: 'models/stations/space-station-asteroid-mining-facility.glb',
  station: 'models/stations/freeport-space-station.glb',
  shieldgen: 'models/stations/i-s-f-space-station.glb',
  shipyard: 'models/stations/space-station-modules.glb',
});

/** The ground army's art: a unit stands on the world as its own model, not a coloured capsule. */
const GROUND_SLOTS = Object.freeze({
  infantry: 'models/ground/polish-soldier.glb',
  car: 'models/ground/ural-4320-soviet-army-truck.glb',
  tank: 'models/ground/m1a2-abrams.glb',
  plane: 'models/ground/northrop-grumman-b-2-spirit-stealth-bomber.glb',
});

/**
 * The ground's own size, in units. It started at 6 000 (200 tiles of 30 u); the owner found the world far
 * too small for a planet (2026-12-01: *"all of the maps are wayy too small lets scale them to 50 times their
 * current size"*), which made it 300 000, and then wanted room for a real campaign on it (*"lets make planet
 * surface map 20 times current size in game and editor"*) — so it is **6 000 000 across**, four hundred
 * times the first pass.
 *
 * Everything the map carries grew with it by the same factor (`MAP_GROWTH` below): its relief, the sea plane, the
 * grid and the camera's reach. That is the point — the owner's next word was *"i want you to retain the topography
 * of the map just scale it"*, so the world is the same world measured in bigger units, not a flat one. What stands
 * **on** it grew by its own factor and then stopped (`BUILD_SCALE`), so the bigger world is room for more towns.
 *
 * The mesh keeps `cells: 400`, so the twenty-times map is the same number of triangles as before: the whole
 * noise field is stretched, which is exactly "the same country, twenty times the room between towns".
 *
 * The owner's next word (2026-12-01): *"make them 100 times bigger by that i mean units remain same size, maps
 * mesh gets bigger so we have bigger map to play on"*. Once more the world grew and nothing standing on it did:
 * the ground is **60 000 000 across** — ten times each side, a hundred times the room — and the relief grew with
 * it (13% of the span, as it always was), so the same country is measured in bigger units rather than flattened.
 */
export const TERRAIN = Object.freeze({ size: 60_000_000, cells: 400, seaLevel: 0.42, relief: 7_800_000 });

const SCALE = TERRAIN.size;
const CELLS = TERRAIN.cells;

/**
 * A thousand: fifty from the first pass, twenty from the second. Every **size of the world** is written as a
 * multiple of it — its relief, the height of the sea plane and the grid, the camera's reach — so the map can grow
 * again in one line.
 *
 * What stands *on* the world does not use it. The owner's rule (2026-12-01): *"odetnij rozmiar bazy od map groths
 * żadne budynki niepowinny być z tym powiązane"*.
 */
export const MAP_GROWTH = 1_000;

/**
 * The unit the things standing on the ground are measured in — **two hundred**, four times the fifty they were
 * when the world was six million units across. The rule below still holds in spirit (a capital is a fixed size, not
 * a share of the world), but at sixty million units the old fifty put a capital at a twentieth of a per cent of the
 * map: the owner's own words were *"none of the units have actual 3d models"* — they were there, ten pixels wide,
 * from any camera that showed more than one town. Four times bigger keeps a capital the share of the frame it had on
 * the old world, and the world still holds two and a half times the room between towns it used to.
 *
 * What stands *on* the world still does not use `MAP_GROWTH`. The owner's rule (2026-12-01): *"odetnij rozmiar bazy od
 * map groths żadne budynki niepowinny być z tym powiązane"*. It does use `ART_SCALE`, though: the owner's 2026-12-02
 * word was *"mają być większe w stosunku do mapy powierzchni planety"* — everything that stands on the ground is thirty
 * times what it was, because the ground itself is sixty million units across and a town was a speck on it.
 */
export const BUILD_SCALE = 200 * ART_SCALE;

/** How big a capital's footprint is on the ground, and how big any other building's is. */
export const BASE_SIZE = 520 * BUILD_SCALE;
export const BUILDING_SIZE = 230 * BUILD_SCALE;

/**
 * A hull parked on the ground, and the depth of the ring the blockade sits on: a capital is 26 000
 * across, so a hull overhead is drawn at `ORBIT_HULL` length, `ORBIT_HEIGHT` up — three capitals up,
 * close enough to read from the ground, far enough that the world still looks like a world.
 */
export const HULL_GROUND = 5_000 * ART_SCALE;
const ORBIT_HULL = 9_000 * ART_SCALE;
const ORBIT_HEIGHT = 90_000 * ART_SCALE;
/**
 * A ground unit is a vehicle on the map, not a monument — but it has to *read* as one. At `46 * BUILD_SCALE`
 * (2 300 units) a tank on the sixty-million-unit world the owner has now is six pixels at the town shot, which is
 * why he reported that *"none of the units have actual 3d models"*: they were there and invisible. Three times the
 * footprint made the Abrams legible beside its capital; the owner's 2026-12-02 request is *"making units and
 * resources 2x their current size"*, so the same footprint is doubled again.
 */
export const UNIT_SIZE = 46 * BUILD_SCALE * 3 * 2;

/**
 * How far the capital shot reaches, in map units — the same framing the first pass had on its 6 000
 * unit map (`SCALE * 0.98`), measured in the bigger units. The opening look is the whole map from above;
 * this is what a middle click asks for.
 */
const OPEN_REACH = Math.max(SCALE * 0.012, BASE_SIZE * 2.4);

/**
 * The golden ground: the one terrain every planet is drawn from, and the tile map painted on it.
 *
 * The owner, 2026-12-01: *"all maps should look similar to draa thats the bbest looking so far"* and then
 * *"none of the units have actual 3d models nor does this map look like the one i told you to use"*. The surface
 * used to be the downloaded diorama art — a bath toy stretched over sixty million units — so the authored ground
 * (heights from `models/maps/golden.json`, colours from `<system>-surface.json`) is what the world is built from
 * now, and the diorama only stands in when no golden ground has been captured.
 *
 * The capital shot followed the world's size, which at sixty million units framed the whole planet and left the
 * capital a sub-pixel speck — `OPEN_REACH` is a region now, so the base and the army are in frame when the middle
 * click asks for them. The surface itself opens at its far stop, where the whole map is the subject.
 */
const worldGround = { heights: null, resolution: 0, seaLevel: 0.26, tiles: null, width: 0, height: 0, golden: null, forSystem: null, foliage: null, palette: null, water: null, snow: 0.9, trees: 1, surface: null };

/** The detail atlas, built once a session: six 256-square tiles of generated grain on one 1024-square canvas. */
let groundAtlas = null;

/**
 * The studio board: a terrain authored in `https://procedural-terrains.com` and exported here as a height grid plus
 * its baked colour and normal maps (`tools/studio-tile.mjs` reads the GLB). The planet repeats it as **tiles** —
 * mirrored, so every board meets its neighbour — which is the owner's *"usable tiles we can connect for the big
 * diverse map for each planet"*, without changing the world's scale.
 */
const studioBoard = { heights: null, grid: 0, low: 0, high: 1, colour: null, normal: null, load: null };


/** Read the studio board once a session: its grid, its colour and its normal map. */
async function loadStudioBoard() {
  if (studioBoard.load) return studioBoard.load;
  studioBoard.load = (async () => {
    try {
      const answer = await fetch('models/terrains/studio/heightmap.json').then((res) => (res.ok ? res.json() : null));
      if (!answer?.heights) return false;
      const grid = Number(answer.grid) || Math.round(Math.sqrt((answer.heights.length * 3) / 4));
      const heights = decodeGoldenHeights(answer.heights);
      if (!heights?.length) return false;
      const loader = new THREE.TextureLoader();
      const [colour, normal] = await Promise.all([
        loader.loadAsync('models/terrains/studio/textures/terrain_color.png').catch(() => null),
        loader.loadAsync('models/terrains/studio/textures/terrain_normal.png').catch(() => null),
      ]);
      const sorted = Array.from(heights).sort((a, b) => a - b);
      const low = sorted[Math.floor(sorted.length * 0.02)] ?? 0;
      const high = sorted[Math.floor(sorted.length * 0.98)] ?? 1;
      studioBoard.low = low;
      studioBoard.high = Math.max(low + 0.01, high);
      studioBoard.heights = heights;
      studioBoard.grid = grid;
      studioBoard.colour = colour;
      studioBoard.normal = normal;
      if (colour) {
        colour.wrapS = THREE.MirroredRepeatWrapping;
        colour.wrapT = THREE.MirroredRepeatWrapping;
        colour.colorSpace = THREE.SRGBColorSpace;
        colour.anisotropy = 8;
      }
      if (normal) {
        normal.wrapS = THREE.MirroredRepeatWrapping;
        normal.wrapT = THREE.MirroredRepeatWrapping;
        normal.colorSpace = THREE.NoColorSpace;
        normal.anisotropy = 8;
      }
      return true;
    } catch {
      return false;
    }
  })();
  return studioBoard.load;
}

/** The surfaces built this session, by world identity. */
const surfaceCache = new Map();

/**
 * One world's own ground: the studio board read through the world's own symmetry, in the world's own colours, with at
 * least half its land flat enough to build on (`surface-map.js`). A world is built once a session and cached by its
 * identity, so coming back to it is instant and its ground never changes under the colony standing on it.
 */
function surfaceFor(system) {
  const key = `${system?.id ?? 'world'}|${system?.type ?? 'terran'}|${system?.size ?? 1}`;
  if (surfaceCache.has(key)) return surfaceCache.get(key);
  if (!studioBoard.heights?.length || !studioBoard.grid) return null;
  const surface = buildSurface({ board: studioBoard.heights, grid: studioBoard.grid, system });
  surfaceCache.set(key, surface);
  return surface;
}


/** How steep the ground is at a sample of the height grid, as the rise across one sample. */
/** How steep the ground is at a sample of the height grid, as the rise across one sample. */
function boardSlope(heights, stride, ix, iy, resolution) {
  const left = heights[iy * stride + Math.max(0, ix - 1)] ?? 0;
  const right = heights[iy * stride + Math.min(resolution, ix + 1)] ?? 0;
  const up = heights[Math.max(0, iy - 1) * stride + ix] ?? 0;
  const down = heights[Math.min(resolution, iy + 1) * stride + ix] ?? 0;
  return Math.hypot(right - left, down - up) * 0.5;
}

/** The same ten tiles the editor paints with (`TILE_PALETTE`, one-based gids), as the colours the ground takes. */
const TILE_COLOURS = Object.freeze({
  1: '#6f8f4a', 2: '#4e7a35', 3: '#c9ae6a', 4: '#7a7d82', 5: '#55585e',
  6: '#2f5f8f', 7: '#a9c6d8', 8: '#a3411f', 9: '#4a4038', 10: '#9a8f7a',
});

/** A height grid as the golden source stores it: sixteen bits a sample, base64. */
function decodeGoldenHeights(base64) {
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    const heights = new Float32Array(bytes.length / 2);
    for (let index = 0; index < heights.length; index += 1) {
      heights[index] = (bytes[index * 2] | (bytes[index * 2 + 1] << 8)) / 65_535;
    }
    return heights;
  } catch {
    return null;
  }
}

/** The tile a point of the map is painted with, or 0 where nothing is painted. */
function tileGidAt(u, v) {
  const { tiles, width, height } = worldGround;
  if (!tiles?.length || !width || !height) return 0;
  const x = Math.min(width - 1, Math.max(0, Math.floor(u * width)));
  const z = Math.min(height - 1, Math.max(0, Math.floor(v * height)));
  return tiles[z * width + x] ?? 0;
}

/**
 * Read the world's own ground: the surface built for this world (or the golden plan where no studio board is loaded) and
 * the planet's tile map. Returns whether there is a ground to build from, which is what decides if the diorama art is
 * used at all.
 */
async function loadWorldGround(system) {
  const systemId = typeof system === 'string' ? system : system?.id;
  if (!systemId) return false;
  const [mapAnswer, goldenAnswer] = await Promise.all([
    fetch(`models/maps/${systemId}-surface.json`).then((res) => (res.ok ? res.json() : null)).catch(() => null),
    worldGround.golden
      ? Promise.resolve({ golden: worldGround.golden })
      : fetch('api/dev/golden').then((res) => (res.ok ? res.json() : null)).catch(() => null),
    loadStudioBoard().catch(() => false),
  ]);
  const golden = goldenAnswer?.golden ?? null;
  const surface = surfaceFor(typeof system === 'string' ? { id: system } : system);
  if (surface) {
    const type = surfaceTypeOf(surface.type);
    worldGround.heights = surface.heights;
    worldGround.resolution = surface.resolution;
    worldGround.seaLevel = surface.seaLevel;
    worldGround.palette = surface.palette;
    worldGround.water = surface.water;
    worldGround.snow = type.snow;
    worldGround.trees = type.trees ?? 1;
    worldGround.surface = surface;
    worldGround.studio = true;
  } else if (golden?.terrain?.heights) {
    worldGround.golden = golden;
    worldGround.heights = decodeGoldenHeights(golden.terrain.heights);
    worldGround.resolution = Number(golden.terrain.params?.resolution) || Math.round(Math.sqrt(worldGround.heights?.length ?? 0)) - 1;
    worldGround.seaLevel = Number(golden.terrain.seaLevel ?? golden.terrain.params?.seaLevel ?? golden.terrain.look?.seaLevel ?? 0.26);
    worldGround.palette = SURFACE_TYPES.terran.palette;
    worldGround.snow = SURFACE_TYPES.terran.snow;
    worldGround.trees = 1;
    worldGround.surface = null;
    worldGround.studio = false;
  }
  const map = mapAnswer?.map ?? mapAnswer ?? null;
  if (map?.layers?.[0]?.data?.length) {
    worldGround.tiles = map.layers[0].data;
    worldGround.width = map.width;
    worldGround.height = map.height;
  }
  worldGround.forSystem = systemId;
  worldGround.foliage = Array.isArray(golden?.foliage) ? golden.foliage : worldGround.foliage;
  return Boolean(worldGround.heights?.length);
}

/** A small deterministic noise: value noise on a hashed lattice, three octaves. */
function makeNoise(seed) {
  const hash = (x, y) => {
    let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const smooth = (t) => t * t * (3 - 2 * t);
  const value = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const tx = smooth(x - xi);
    const ty = smooth(y - yi);
    const a = hash(xi, yi);
    const b = hash(xi + 1, yi);
    const c = hash(xi, yi + 1);
    const d = hash(xi + 1, yi + 1);
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };
  return (x, y) => {
    let sum = 0;
    let amp = 0.6;
    let freq = 1;
    let norm = 0;
    for (let octave = 0; octave < 4; octave += 1) {
      sum += value(x * freq, y * freq) * amp;
      norm += amp;
      amp *= 0.5;
      freq *= 2.1;
    }
    return sum / norm;
  };
}

/** A small deterministic hash, so a world's id names its variant of a shared terrain set. */
export function hashOf(text) {
  let hash = 2166136261;
  for (const ch of String(text)) {
    hash ^= ch.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash | 0;
}

/** The height field: a seeded island with a flat shelf in the middle for the base. */
function heightField(seed) {
  const noise = makeNoise(seed);
  const heights = new Float32Array((CELLS + 1) * (CELLS + 1));
  for (let iy = 0; iy <= CELLS; iy += 1) {
    for (let ix = 0; ix <= CELLS; ix += 1) {
      const u = ix / CELLS;
      const v = iy / CELLS;
      // A radial falloff keeps the map an island: sea at the rim, ground in the middle.
      const dx = u * 2 - 1;
      const dy = v * 2 - 1;
      // Land fills most of the map — a strategy map is ground with coasts, not a pebble in a sea.
      const edge = Math.max(0, 1 - Math.hypot(dx, dy) * 0.78);
      const rise = noise(u * 3.2, v * 3.2) * 0.75 + noise(u * 9, v * 9) * 0.25;
      // A shelf around the middle, so the base has somewhere flat to stand.
      const shelf = Math.max(0, 1 - Math.hypot(dx, dy) * 2.6);
      const height = (rise * edge + shelf * 0.22) * TERRAIN.relief;
      heights[iy * (CELLS + 1) + ix] = height;
    }
  }
  return heights;
}

const COLORS = Object.freeze({
  deep: new THREE.Color('#0b2b46'),
  sea: new THREE.Color('#12456b'),
  shore: new THREE.Color('#c2b280'),
  grass: new THREE.Color('#3f7d4e'),
  high: new THREE.Color('#6b6f52'),
  rock: new THREE.Color('#7d7f86'),
  snow: new THREE.Color('#e8eef5'),
});

/** The ground's colour by height and slope: what the eye calls water, sand, grass, rock, snow. */
function groundColour(height, slope, out) {
  const sea = TERRAIN.seaLevel * TERRAIN.relief;
  if (height < sea - 60) return out.copy(COLORS.deep);
  if (height < sea) return out.copy(COLORS.sea).lerp(COLORS.shore, 0.15);
  const rise = (height - sea) / (TERRAIN.relief - sea);
  if (rise < 0.06) return out.copy(COLORS.shore);
  if (rise < 0.55) return out.copy(COLORS.grass).lerp(COLORS.high, rise / 0.55);
  if (rise < 0.8 || slope > 0.6) return out.copy(COLORS.rock);
  return out.copy(COLORS.snow);
}

export function createPlanetView({ canvas, container, onCount = null, onBase = null, onBaseClick = null, onGround = null, onLeave = null, onRefuse = null, onPlaced = null } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, logarithmicDepthBuffer: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x060a12, 1);
  // A photographic eye: ACES rolls the highlights off instead of clipping them, which is what makes a sunlit coast
  // and a water glint read as light rather than as white paint.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = false;

  const scene = new THREE.Scene();
  // A fog tuned for a 300 000-unit map would be invisible on a 6 000 000-unit one: the density scales with
  // the map's own size, so the horizon reads the same as it always did.
  scene.fog = new THREE.FogExp2(0x0a1424, 0.0000012 * (300_000 / SCALE));
  // The near plane has to be smaller than the closest the eye may come to the ground (300 units), or the capital it
  // flies down to is clipped away; the logarithmic depth buffer is what makes 100 → 400 000 000 safe — the far plane
  // follows the world, which grew ten times a side.
  const camera = new THREE.PerspectiveCamera(48, 1, 100, SCALE * 6.7);

  /**
   * The sector's camera, worn here too (golden source): right drag orbits, middle drag slides the
   * view, the wheel dollies toward the pointer, and the left button is the editor's hand.
   */
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.zoomToCursor = true;
  controls.zoomSpeed = 1.8;
  // The near stop is measured against a capital, not against the map: a base is 26 000 units across, so the eye
  // has to be able to come down to a few hundred and still see it.
  controls.minDistance = 300 * ART_SCALE;
  // The far stop is the world's, so the opening look still frames the whole planet — and the world is what grew,
  // so this is a share of the span rather than a number that has to be edited every time the map does.
  controls.maxDistance = SCALE * (400_000 / 6_000_000) * (MAP_GROWTH / 50);
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
  controls.addEventListener('start', () => { touched = true; });
  /**
   * How far the opening look leans off the pole, as a share of the distance. Straight down is the shot — the whole
   * ground in frame — but an exact pole leaves the orbit without an azimuth, so the eye leans a few degrees towards
   * the side the sector held.
   */
  const OPEN_LEAN = 0.06;
  /**
   * The wheel dollies toward the pointer, and over a six-million-unit world the point it orbits drifts off the
   * ground as the eye comes down — after forty notches the eye was 37 000 units *inside* the hill and the capital
   * it aimed at was out of frame. At the end of a wheel gesture the orbit point steps back onto the ground under
   * it, which is where the captain meant to look. One raycast per gesture, never per frame.
   */
  let zooming = false;
  /**
   * The far stop is a door, not a wall: the wheel that keeps pulling away once the whole planet is in frame
   * leaves the surface and the galaxy map takes over — and on the galaxy's near stop the same wheel comes back
   * (the owner, 2026-12-01: *"you go to galaxy map by scrolling away from the planet surface and vice versa,
   * maximum current view is [the] breakpoint to switch to another map"*).
   */
  canvas.addEventListener('wheel', (event) => {
    zooming = true;
    if (event.deltaY > 0 && onLeave && camera.position.distanceTo(controls.target) >= controls.maxDistance - 1) onLeave();
  }, { passive: true });
  /**
   * The pixels-per-unit of the ground under the eye. The same arithmetic the galaxy and the sector use, so ten pixels
   * of drag slides the same distance on the glass whichever map it is on.
   */
  function worldPerPixel() {
    const distance = camera.position.distanceTo(controls.target);
    const height = canvas.clientHeight || 1;
    return (2 * distance * Math.tan((camera.fov * Math.PI) / 360)) / height;
  }

  /** Drag the eye and its target across the screen together — the middle button's work, as on the other two maps. */
  function panCamera(dx, dy) {
    const perPixel = worldPerPixel();
    if (!perPixel) return;
    const shift = new THREE.Vector3(-dx * perPixel, dy * perPixel, 0).applyQuaternion(camera.quaternion);
    camera.position.add(shift);
    controls.target.add(shift);
  }

  /**
   * The middle button, gesture for gesture as on the galaxy and the sector: a hold slides the view across the screen,
   * a click with no drag puts it back on the capital shot. The owner, 2026-12-02: *"map controlls for
   * planet surface should be consistent with galaxy and sector controls"*.
   */
  const panDrag = { active: false, moved: false, lastX: 0, lastY: 0 };
  canvas.addEventListener('pointerdown', (event) => {
    zooming = false;
    if (!open || event.button !== 1) return;
    panDrag.active = true;
    panDrag.moved = false;
    panDrag.lastX = event.clientX;
    panDrag.lastY = event.clientY;
    canvas.setPointerCapture?.(event.pointerId);
    event.preventDefault();
  });
  canvas.addEventListener('pointermove', (event) => {
    if (!panDrag.active) return;
    const dx = event.clientX - panDrag.lastX;
    const dy = event.clientY - panDrag.lastY;
    panDrag.lastX = event.clientX;
    panDrag.lastY = event.clientY;
    if (Math.abs(dx) + Math.abs(dy) > 1) panDrag.moved = true;
    panCamera(dx, dy);
    event.preventDefault();
  });
  canvas.addEventListener('pointerup', (event) => {
    if (event.button !== 1 || !panDrag.active) return;
    panDrag.active = false;
    touched = true;
    if (!panDrag.moved) capitalShot();
  });
  controls.addEventListener('end', () => {
    if (!zooming) return;
    zooming = false;
    const lift = heightAt(controls.target.x, controls.target.z) - controls.target.y;
    if (Math.abs(lift) > 1_000) {
      controls.target.y += lift;
      camera.position.y += lift;
      controls.update();
    }
  });

  scene.add(new THREE.AmbientLight(0x93a7c4, 1.15));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.3);
  sun.position.set(SCALE * 0.55, SCALE * 0.9, SCALE * 0.35);
  scene.add(sun);
  // A cool fill from the other side: on a map this size the eye is often looking at the shaded face
  // of a hill, and with one sun that face reads as mud.
  const fill = new THREE.HemisphereLight(0x9fc3ff, 0x1b2a1f, 0.6);
  scene.add(fill);
  const rim = new THREE.DirectionalLight(0xbfd4ff, 0.9);
  rim.position.set(-SCALE * 0.6, SCALE * 0.45, -SCALE * 0.5);
  scene.add(rim);

  const ground = new THREE.Group();
  const unitsGroup = new THREE.Group();
  const baseGroup = new THREE.Group();
  const buildingsGroup = new THREE.Group();
  // The world's own things, not the editor's: what the colony has actually built and fielded, the
  // hulls of a rival fleet overhead, and the tracers between them.
  const societyGroup = new THREE.Group();
  const skyGroup = new THREE.Group();
  const shotsGroup = new THREE.Group();
  scene.add(ground, unitsGroup, buildingsGroup, baseGroup, societyGroup, skyGroup, shotsGroup);

  /** Everything the ground's own ray can be tested against (the mesh and the sea). */
  const pickTargets = [];
  const units = [];
  const buildings = [];
  /**
   * Where nothing else may stand: every capital, structure and unit already on the ground. A
   * footprint is a circle — the ground is a height field, not a mesh of walls — and it is what makes
   * a tank refuse a spot a building already owns, and a mine refuse a spot a tank is parked on.
   */
  const footprints = [];
  /** The colony's own works and army claim ground too, separately — the editor's list is not rebuilt. */
  const colonyFootprints = [];
  /** The colony's own works and army, and the rival fleet overhead — with the key they were laid out for. */
  const society = { buildings: [], units: [], hostiles: 0, bombarded: null, key: '' };
  /** Hulls in orbit: `{ mesh, angle, radius, colour }`. */
  const sky = [];
  /** Tracers in flight: `{ mesh, from, to, t, speed, spark }`. */
  const shots = [];
  /** Where the ground fires from — the colony's units and the capital itself. */
  const defenders = [];
  /** The manifest's ship slots, read once, so a parked hull or a hull overhead is the real art. */
  let hullSlotsReady = null;
  let fireTimer = 0;
  /** The world last opened and what it was opened with, so a capital set down can re-ring the colony. */
  let lastWorld = { system: null, extras: {} };
  /** Where the capital stands on this world, if the editor has put it somewhere. */
  const placed = { base: null };
  let terrain = null;
  let water = null;
  let grid = null;
  /** The placement ghost: the disc that says green here, red there. Built the first time something is armed. */
  let ghost = null;
  /** The living world: the forest, the scrub and the stones near the eye, from `foliage.js`. */
  let life = null;
  /** The downloaded ground, when a `models/terrains/*.glb` has been dropped in. */
  let art = null;
  /** Which file that ground came from — the workbench's key for its row. */
  let artSlot = null;
  /** Which open() asked for the art on screen, so a slow load cannot paint over a newer world. */
  let artToken = 0;
  /** One load per planet type per session: a world revisited is instant. */
  const artCache = new Map();
  /** The workbench's table: how each downloaded ground wants to be turned, sized and lifted. */
  const overridesReady = loadTerrainOverrides();
  let overrides = { terrains: {}, buildings: {} };
  overridesReady.then((table) => { overrides = table; });
  let open = false;
  let armed = null;
  /** Has the captain moved the eye since this world opened? Then the overview must not re-aim it. */
  let touched = false;
  let owner = 0;
  let running = true;

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();

  /** One world's ground: heights, colours and slope normals, seeded by the world's id. */
  function buildGround(seed) {
    for (const child of [...ground.children]) {
      ground.remove(child);
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
    pickTargets.length = 0;
    if (worldGround.heights?.length) {
      buildGroundFromWorld();
      return;
    }
    const heights = heightField(seed);
    const geometry = new THREE.PlaneGeometry(SCALE, SCALE, CELLS, CELLS);
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.attributes.position;
    const colours = new Float32Array(position.count * 3);
    const colour = new THREE.Color();
    const sea = TERRAIN.seaLevel * TERRAIN.relief;
    for (let index = 0; index < position.count; index += 1) {
      // PlaneGeometry is laid out row by row, west to east: the same order the field was built in.
      const height = heights[index] ?? sea;
      position.setY(index, height - sea);
      const ix = index % (CELLS + 1);
      const iy = Math.floor(index / (CELLS + 1));
      const along = heights[iy * (CELLS + 1) + Math.min(CELLS, ix + 1)] ?? height;
      const up = heights[Math.min(CELLS, iy + 1) * (CELLS + 1) + ix] ?? height;
      const slope = Math.min(1, (Math.abs(along - height) + Math.abs(up - height)) / 90);
      groundColour(height, slope, colour);
      colours[index * 3] = colour.r;
      colours[index * 3 + 1] = colour.g;
      colours[index * 3 + 2] = colour.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    geometry.computeVertexNormals();
    const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.94, metalness: 0.02, flatShading: false });
    terrain = new THREE.Mesh(geometry, material);
    terrain.name = 'ground';
    ground.add(terrain);
    pickTargets.push(terrain);

    const seaGeometry = new THREE.PlaneGeometry(SCALE, SCALE);
    seaGeometry.rotateX(-Math.PI / 2);
    water = new THREE.Mesh(seaGeometry, new THREE.MeshStandardMaterial({
      color: 0x1d5c86, transparent: true, opacity: 0.72, roughness: 0.22, metalness: 0.35,
    }));
    water.position.y = 1.5 * MAP_GROWTH;
    water.name = 'sea';
    ground.add(water);
    pickTargets.push(water);

    // The coast has to read from above: a grid of thin lines, forty of them a side now the map is four
    // hundred times the first pass.
    grid = new THREE.GridHelper(SCALE, 40, 0x2b4460, 0x1a2c40);
    grid.position.y = 2.5 * MAP_GROWTH;
    ground.add(grid);
  }

  /**
   * The ground the owner authored, at world scale: the golden heights lifted by five per cent of the span, every
   * vertex painted with the tile the planet's map puts there, and the sea at the water line. Same contract as the
   * procedural ground — one geometry, vertex colours, pushed onto `pickTargets` — so `heightAt` and the pointer
   * keep working, and the capital stands on the ground it was placed on.
   */
  function buildGroundFromWorld() {
    const { heights, resolution, seaLevel } = worldGround;
    const stride = resolution + 1;
    const relief = SCALE * 0.05;
    const geometry = new THREE.PlaneGeometry(SCALE, SCALE, resolution, resolution);
    geometry.rotateX(-Math.PI / 2);
    const position = geometry.attributes.position;
    const colours = new Float32Array(position.count * 3);
    const colour = new THREE.Color();
    const field = new Float32Array(position.count);
    for (let index = 0; index < position.count; index += 1) {
      const ix = index % stride;
      const iy = Math.floor(index / stride);
      const u = ix / resolution;
      const v = iy / resolution;
      // The plan sets the land; a studio board, where one is loaded, adds its crag on top.
      const sample = heights[index] ?? seaLevel;
      field[index] = sample;
      position.setY(index, (sample - seaLevel) * relief);
      if (worldGround.palette) {
        colour.set(colourAt(worldGround.palette, sample, boardSlope(heights, stride, ix, iy, resolution), seaLevel, worldGround.snow));
        // How far this sample sits from the ground around it: hollows shade, spurs catch the light.
        const around = (heights[iy * stride + Math.max(0, ix - 2)] + heights[iy * stride + Math.min(resolution, ix + 2)]
          + heights[Math.max(0, iy - 2) * stride + ix] + heights[Math.min(resolution, iy + 2) * stride + ix]) / 4;
        const hollow = Math.min(1, Math.max(-1, (sample - around) * 18));
        // A hashed wobble, so a band of one height is not a contour line.
        let hash = Math.imul(ix * 73_856_093 ^ iy * 19_349_663, 83_492_791) >>> 0;
        hash = (hash ^ (hash >>> 13)) >>> 0;
        const wobble = 1 + ((hash % 1000) / 1000 - 0.5) * 0.07;
        colour.multiplyScalar((1 + hollow * 0.16) * wobble);
      } else {
        const gid = tileGidAt(u, v);
        colour.set(TILE_COLOURS[gid] ?? TILE_COLOURS[1]);
      }
      // A touch of shading by height, so a plain still reads as ground rather than a printed sheet.
      const rise = Math.min(1, Math.max(0, (sample - seaLevel) / 0.35));
      colour.multiplyScalar(0.82 + rise * 0.28);
      colours[index * 3] = colour.r;
      colours[index * 3 + 1] = colour.g;
      colours[index * 3 + 2] = colour.b;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    geometry.setAttribute('aColour', new THREE.BufferAttribute(colours, 3));
    // The tile each vertex paints with, as an attribute: the ground's detail texture is chosen per pixel from it.
    const tileIndex = new Float32Array(position.count);
    const DETAIL_BY_GID = { 1: 0, 2: 0, 3: 1, 4: 2, 5: 2, 6: 1, 7: 3, 8: 2, 9: 4, 10: 5 };
    for (let index = 0; index < position.count; index += 1) {
      const ix = index % stride;
      const iy = Math.floor(index / stride);
      tileIndex[index] = DETAIL_BY_GID[tileGidAt(ix / resolution, iy / resolution)] ?? 0;
    }
    geometry.setAttribute('aTile', new THREE.BufferAttribute(tileIndex, 1));
    geometry.computeVertexNormals();
    groundAtlas = groundAtlas ?? makeGroundAtlas();
    const groundMaterial = createGroundMaterial(groundAtlas);
    if (studioBoard.colour) {
      groundMaterial.uniforms.uColourMap.value = studioBoard.colour;
      groundMaterial.uniforms.uNormalMap.value = studioBoard.normal ?? studioBoard.colour;
      // The studio board is a *tiling* surface, not one enormous painting: at one board across sixty million units
      // its baked grain is forty kilometres a texel and invisible at the town shot. Repeating it (mirrored, so the
      // seams meet) puts real soil and stone under the detail atlas without changing the world's size.
      groundMaterial.uniforms.uTileSpan.value = SCALE / 120;
      groundMaterial.uniforms.uTint.value = 1.12;
      // The atlas is the near-field grain: one cell every 26 000 units, so it still has texels to spare
      // when the eye comes down to a 300-unit shot.
      groundMaterial.uniforms.uTileScale.value = SCALE / 2_300;
      // The fade is measured from the camera, not from the map: the baked grain is for the town shot, and only a
      // shot from orbit should smooth it back to the planet's own tile colour.
      groundMaterial.uniforms.uFade.value = SCALE * 0.035;
    }
    // How green the world is, for the ground shader's cover: a terran keeps woods, a barren or volcanic world none, and a
    // wood is painted only where the tiles are green anyway.
    groundMaterial.uniforms.uWood.value = Math.max(0, Math.min(1, worldGround.trees ?? 1));
    terrain = new THREE.Mesh(geometry, groundMaterial);
    terrain.name = 'ground';
    ground.add(terrain);
    pickTargets.push(terrain);

    const seaGeometry = new THREE.PlaneGeometry(SCALE, SCALE);
    seaGeometry.rotateX(-Math.PI / 2);
    // The height grid as a texture, so the sea knows how deep it is at every point and paints a shore. Eight bits a
    // sample: a float texture needs an extension to be filtered linearly, and where it is missing the shore band comes
    // out in cells — a sawtooth along every coast. A byte texture is filtered everywhere, and a twelfth of a sample is
    // far finer than a shore band needs.
    const samples = new Uint8Array(field.length);
    for (let index = 0; index < field.length; index += 1) {
      samples[index] = Math.max(0, Math.min(255, Math.round((field[index] ?? 0) * 255)));
    }
    const heightTexture = new THREE.DataTexture(samples, resolution + 1, resolution + 1, THREE.RedFormat, THREE.UnsignedByteType);
    heightTexture.magFilter = THREE.LinearFilter;
    heightTexture.minFilter = THREE.LinearFilter;
    heightTexture.needsUpdate = true;
    water = new THREE.Mesh(seaGeometry, createWaterMaterial({
      heightTexture, relief, seaLevel, span: SCALE,
      shallow: worldGround.water?.shallow ?? 0x3fb5c8,
      deep: worldGround.water?.deep ?? 0x0a2a4a,
      // A volcanic world's sea is lava: slower, glowing from below, and without a lace of white foam.
      glow: worldGround.surface?.type === 'volcanic' ? 1 : 0,
    }));
    water.position.y = 0;
    water.name = 'sea';
    ground.add(water);
    pickTargets.push(water);

    // A studio landscape is its own survey: the grid sat across the lakes and read as a net thrown over the water.
    if (!worldGround.studio) {
      grid = new THREE.GridHelper(SCALE, 32, 0x24384e, 0x16263a);
      grid.position.y = relief * 0.004;
      ground.add(grid);
    }
    plantLife();
  }

  /**
   * The world's own ground at any point, for the living field: the height under (x, z), how far up the land it is, how
   * steep it is, and which tile the map paints there. Bilinear over the height grid, so a tree stands on the slope it
   * looks like it is standing on rather than on a stepped sample.
   */
  function groundAt(x, z) {
    const source = worldGround.heights;
    const resolution = worldGround.resolution;
    if (!source?.length || !resolution) return null;
    const stride = resolution + 1;
    const fx = ((x + SCALE / 2) / SCALE) * resolution;
    const fz = ((z + SCALE / 2) / SCALE) * resolution;
    if (fx < 0 || fz < 0 || fx > resolution || fz > resolution) return null;
    const x0 = Math.floor(fx);
    const z0 = Math.floor(fz);
    const x1 = Math.min(resolution, x0 + 1);
    const z1 = Math.min(resolution, z0 + 1);
    const tx = fx - x0;
    const tz = fz - z0;
    const at = (ix, iz) => source[iz * stride + ix] ?? worldGround.seaLevel;
    const sample = (at(x0, z0) * (1 - tx) + at(x1, z0) * tx) * (1 - tz)
      + (at(x0, z1) * (1 - tx) + at(x1, z1) * tx) * tz;
    // The slope over a few samples rather than one, or the noise in the board reads as a cliff.
    const step = Math.max(2, Math.round(resolution / 180));
    const run = 2 * step * (SCALE / resolution);
    const relief = SCALE * 0.05;
    const lift = (ix, iz) => (at(Math.min(resolution, Math.max(0, ix)), Math.min(resolution, Math.max(0, iz))) - sample) * relief;
    const slope = Math.min(2, Math.hypot(lift(x0 + step, z0) - lift(x0 - step, z0), lift(x0, z0 + step) - lift(x0, z0 - step)) / run);
    const land = (sample - worldGround.seaLevel) / Math.max(1e-6, 1 - worldGround.seaLevel);
    return {
      y: (sample - worldGround.seaLevel) * relief,
      land,
      slope,
      tile: worldGround.studio ? tileGidAt(x / SCALE + 0.5, z / SCALE + 0.5) : 0,
    };
  }

  /**
   * The living world: forest, scrub, grass, stones and ore outcrops, from `foliage.js`. It is not a list of plants —
   * it is a rule over the ground near the eye, refilled as the view moves, which is what a sixty-million-unit map
   * needs: the old scatter put one tree in every 37 000 units, and a town shot showed bare ground.
   */
  function plantLife() {
    if (life) {
      ground.remove(life.group);
      life.dispose();
      life = null;
    }
    const share = Math.max(0, Math.min(1, worldGround.trees ?? 1));
    if (!share || !worldGround.heights?.length) return;
    life = createFoliage({ span: SCALE, capital: BASE_SIZE, groundAt, life: share });
    ground.add(life.group);
    life.update(camera.position, controls.target, 0);
  }

  /**
   * A downloaded ground takes over from the procedural one: `models/terrains/<type>.glb`, fitted to
   * the same six thousand units and dropped so its lowest point sits on y = 0. The height field and
   * its sea step aside — the art brings its own — and the ground ray now tests the art, so placing a
   * hull still lands it on the terrain under the pointer.
   */
  function applyTerrainArt(source, slot = null, table = overrides) {
    // The golden ground wins: it *is* the map the owner painted, and a diorama stretched over sixty million
    // units is the bath toy he asked to be rid of. The art stands in only when no golden ground was captured.
    if (worldGround.heights?.length) return;
    if (art) {
      ground.remove(art);
      art = null;
    }
    art = fitTerrain(source, SCALE, fitOptions(overrideFor(table, 'terrains', slot)));
    artSlot = slot;
    // The map is fifty times the model's own footprint, so every texel covers fifty times the ground:
    // a tiled grain every 2 000 units keeps the surface from reading as a smear up close.
    applyGroundDetail(art, { tiles: Math.round(SCALE / 1_000), strength: 0.28 });
    ground.add(art);
    if (terrain) terrain.visible = false;
    if (water) water.visible = false;
    if (grid) grid.visible = false;
    pickTargets.length = 0;
    art.traverse((child) => { if (child.isMesh) pickTargets.push(child); });
    // The art's hills are not the height field's: whatever already stands on this world steps onto
    // the ground that is drawn now, and the untouched overview follows the capital up the hill.
    if (open) {
      reseat();
      if (!touched) overviewShot();
    }
  }

  /** Everything standing on the world takes its height from whichever ground is drawn now. */
  function reseat() {
    const base = baseGroup.position;
    // A ground that arrives after the map opened moves the capital; the eye that is orbiting it moves with it, or
    // it keeps looking at a spot the hill has since grown over.
    const wasAt = base.clone();
    base.y = heightAt(base.x, base.z) + 4 * BUILD_SCALE;
    if (placed.base) placed.base.y = Math.round(base.y);
    const moved = base.clone().sub(wasAt);
    if (moved.lengthSq() > 0) {
      camera.position.add(moved);
      controls.target.add(moved);
    }
    units.forEach((unit, index) => {
      const mesh = unitsGroup.children[index];
      if (!mesh) return;
      mesh.position.y = heightAt(mesh.position.x, mesh.position.z) + 4 * BUILD_SCALE;
      unit.y = Math.round(mesh.position.y);
    });
    buildings.forEach((entry, index) => {
      const group = buildingsGroup.children[index];
      if (!group) return;
      group.position.y = heightAt(group.position.x, group.position.z) + 2 * BUILD_SCALE;
      entry.y = Math.round(group.position.y);
    });
    // The colony's own works and army stand on the ground as drawn too, and so does the ring the
    // blockade holds; the gunners are re-read, or a salvo would be answered from under the hill.
    for (const group of societyGroup.children) {
      group.position.y = heightAt(group.position.x, group.position.z) + 2 * BUILD_SCALE;
    }
    for (const hull of sky) {
      hull.centre.copy(baseGroup.position);
      hull.mesh.position.y = hull.centre.y + hull.height;
    }
    collectDefenders();
  }

  /**
   * The surface's opening look: down on the world from the wheel's far stop — the highest the eye can be before the
   * next notch hands the view back to the sector (the owner, 2026-12-02: *"camera on planet surface should start from
   * a look from above highest it can be before switching camera"*). The whole ground is in frame, and every zoom
   * comes down onto it. `direction` keeps the compass the sector handed over.
   */
  function overviewShot(direction = null) {
    const { x, y, z } = baseGroup.position;
    const distance = controls.maxDistance;
    const lean = new THREE.Vector3(direction?.x ?? 0, 0, direction?.z ?? 0);
    if (lean.lengthSq() < 1e-6) lean.set(0, 0, 1);
    lean.normalize().multiplyScalar(distance * OPEN_LEAN);
    camera.position.set(
      x + lean.x,
      y + distance * Math.sqrt(1 - OPEN_LEAN * OPEN_LEAN),
      z + lean.z,
    );
    controls.target.set(x, y, z);
    controls.update();
  }

  /** The capital's own framing: high three-quarters on it, a screenful of the world around it — the middle click. */
  function capitalShot() {
    const { x, y, z } = baseGroup.position;
    camera.position.set(x + OPEN_REACH * 0.42, y + OPEN_REACH * 0.78, z + OPEN_REACH * 0.74);
    controls.target.set(x, y, z);
    controls.update();
  }

  /**
   * Ask for this planet type's downloaded ground, and fall back to the height field if absent. A world
   * with variants (three terrans, three ices…) picks one by its own id, then falls through the list —
   * so two worlds of the same type look different, and a missing file never breaks the map.
   */
  function requestTerrainArt(type, seedKey = '') {
    const slots = TERRAIN_SLOTS[type] ?? [];
    artToken += 1;
    if (!slots.length) return;
    const token = artToken;
    const pick = [...slots].sort()[Math.abs(hashOf(seedKey)) % slots.length] ?? slots[0];
    const order = [pick, ...slots.filter((slot) => slot !== pick)];
    const attempt = (index) => {
      if (index >= order.length || token !== artToken || !open) return;
      const slot = order[index];
      if (!artCache.has(slot)) artCache.set(slot, loadModel(slot));
      artCache.get(slot).then(async (source) => {
        // A slow download must not paint over a world the captain has already left.
        if (!source) {
          attempt(index + 1);
          return;
        }
        if (token !== artToken || !open) return;
        applyTerrainArt(source, slot, await overridesReady);
      });
    };
    attempt(0);
  }

  /**
   * The main base, drawn: the downloaded structure if `models/buildings/mainbase.glb` is there, else
   * the procedural yard the view has always drawn (a pad, a dome, a tower and a mast). Both are
   * placed the same way — `placeBuilding` owns where it stands.
   */
  function buildBase(seat = 0) {
    for (const child of [...baseGroup.children]) {
      baseGroup.remove(child);
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
    const tint = new THREE.Color(SEAT_COLOURS[seat % SEAT_COLOURS.length]);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(150 * BUILD_SCALE, 170 * BUILD_SCALE, 16 * BUILD_SCALE, 8), new THREE.MeshStandardMaterial({ color: 0x2b3444, roughness: 0.8 }));
    pad.position.set(0, 8, 0);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(70 * BUILD_SCALE, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: tint, emissive: tint.clone().multiplyScalar(0.25), roughness: 0.5 }));
    dome.position.set(0, 16, 0);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(22 * BUILD_SCALE, 34 * BUILD_SCALE, 150 * BUILD_SCALE, 8), new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.6 }));
    tower.position.set(-70, 75, 60);
    const mast = new THREE.Mesh(new THREE.ConeGeometry(16 * BUILD_SCALE, 60 * BUILD_SCALE, 6), new THREE.MeshStandardMaterial({ color: tint, emissive: tint.clone().multiplyScalar(0.4) }));
    mast.position.set(-70, 180, 60);
    const light = new THREE.PointLight(tint.getHex(), 2.2, 900 * BUILD_SCALE);
    light.position.set(0, 200, 0);
    baseGroup.add(pad, dome, tower, mast, light);
    baseGroup.position.set(0, 30, 0);
    baseGroup.userData.procedural = true;
  }

  /** Put the base art in a downloaded structure's place once its file has loaded. */
  function applyBaseArt(source, table = overrides) {
    for (const child of [...baseGroup.children]) {
      baseGroup.remove(child);
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
    // A structure is fitted by its footprint — a base is a floor plan, not a long axis — and set on
    // its own ground line, so whatever the author's units were, it stands on the terrain. The ring
    // of the downloaded station is authored in the XY plane: laid into XZ it reads as a round base.
    const wrapper = fitTerrain(source, BASE_SIZE, fitOptions(overrideFor(table, 'buildings', BUILDING_SLOTS.mainbase), { pitch: -90, squash: 1 }));
    baseGroup.add(wrapper);
    baseGroup.userData.procedural = false;
  }

  /**
   * Stand the base somewhere: the editor's whole reason to exist. A world has **one** capital, so
   * placing it again moves it — never a second one — and the ground's own height puts it on the hill
   * instead of in it.
   */
  function placeBuilding(key, point) {
    if (!point) return null;
    // A capital is set down once. From then on the world has a spot, and clicking it opens the base
    // menu instead of moving it — the owner's rule (2026-12-01).
    if (key === 'mainbase' && placed.base) return null;
    const spot = footprintOf(key === 'mainbase' ? 'base' : 'building', key);
    const label = BUILDINGS[key]?.label ?? key;
    const fit = fitAt({ ...spot, flat: true }, point);
    if (!fit.ok) {
      onRefuse?.(`No room: ${fit.why} — ${label} needs flat ground of its own.`);
      return null;
    }
    const y = Math.max(heightAt(point.x, point.z), point.y ?? 0);
    if (key === 'mainbase') {
      baseGroup.visible = true;
      baseGroup.position.set(point.x, y, point.z);
      placed.base = { key, x: Math.round(point.x), y: Math.round(y), z: Math.round(point.z) };
      footprints.push({ x: point.x, z: point.z, r: spot.r, what: spot.what });
      onBase?.(placed.base);
      // The colony's ring is drawn round the capital, so it moves with it.
      if (lastWorld.system) layoutWorld(lastWorld.system, lastWorld.extras);
      return placed.base;
    }
    const slot = BUILDING_SLOTS[key];
    const group = new THREE.Group();
    group.userData.type = key;
    group.position.set(point.x, y, point.z);
    buildingsGroup.add(group);
    const entry = { key, seat: owner, x: Math.round(point.x), y: Math.round(y), z: Math.round(point.z) };
    buildings.push(entry);
    footprints.push({ x: point.x, z: point.z, r: spot.r, what: spot.what });
    if (slot) {
      if (!artCache.has(slot)) artCache.set(slot, loadModel(slot));
      artCache.get(slot).then((source) => {
        if (!source) return;
        group.add(fitTerrain(source, BUILDING_SIZE));
      });
    } else {
      // A structure with no downloaded file still gets a face: the studio's kit, the same shape its
      // palette tile shows, so a lab is a lab and not a grey box.
      group.add(kitBuilding(key));
    }
    onCount?.(units.length);
    onPlaced?.(label);
    return entry;
  }

  /** A hull on the ground: a class-coloured marker with a shadow, so a crowd still reads. */
  function unitMesh(type, seat = 0) {
    const group = new THREE.Group();
    const tint = new THREE.Color(SEAT_COLOURS[seat % SEAT_COLOURS.length]);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(26 * BUILD_SCALE, 64 * BUILD_SCALE, 4, 8), new THREE.MeshStandardMaterial({ color: tint, emissive: tint.clone().multiplyScalar(0.2), roughness: 0.55 }));
    body.position.y = 58;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(9 * BUILD_SCALE, 40 * BUILD_SCALE, 66 * BUILD_SCALE), new THREE.MeshStandardMaterial({ color: 0xdbe4f0, roughness: 0.5 }));
    fin.position.y = 66;
    const shade = new THREE.Mesh(new THREE.CircleGeometry(34 * BUILD_SCALE, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 }));
    shade.rotation.x = -Math.PI / 2;
    shade.position.y = 1.5;
    group.add(body, fin, shade);
    group.userData.type = type;
    return group;
  }

  /**
   * The army's own art, when the manifest has a model for the unit: a tank stands on the ground as the
   * tank the owner downloaded. A unit with no file still gets a face — the studio's kit, the same
   * shapes the palette's tiles show — and only the moment before a model has loaded is a coloured
   * capsule. It is sized to `UNIT_SIZE`, the footprint the map lays a crowd of them out at.
   */
  function dressUnit(group, type) {
    group.add(unitMesh(group.userData.type ?? type, owner));
    const slot = GROUND_SLOTS[type];
    if (!slot) {
      const kit = studioModel('unit', type);
      kit.scale.setScalar(UNIT_SIZE / 2);
      group.clear();
      group.add(kit);
      group.userData.procedural = true;
      return;
    }
    loadModel(slot).then((source) => {
      if (!source || group.userData.disposed) return;
      const model = fitTerrain(source, UNIT_SIZE, { axis: 'footprint' });
      group.clear();
      group.add(model);
      group.userData.procedural = false;
    }).catch(() => {});
  }

  /** The manifest's ship slots, read once, so a hull parked on the ground or overhead is its own art. */
  function shipSlots() {
    if (!hullSlotsReady) {
      hullSlotsReady = fetch('./models/manifest.json', { cache: 'no-store' })
        .then((answer) => (answer.ok ? answer.json() : null))
        .catch(() => null)
        .then((table) => table?.ships ?? null);
    }
    return hullSlotsReady;
  }

  /** A hull class parked on the ground: its downloaded art at `HULL_GROUND`, or the class marker. */
  function dressHull(group, type) {
    group.add(unitMesh(type, owner));
    shipSlots().then((slots) => {
      const file = slots?.[type];
      if (!file) return;
      const slot = `models/${file}`;
      if (!artCache.has(slot)) artCache.set(slot, loadModel(slot));
      artCache.get(slot).then((source) => {
        if (!source || group.userData.disposed) return;
        group.clear();
        group.add(fitModel(source, HULL_GROUND));
        group.userData.procedural = false;
      });
    });
  }

  /** A structure with no downloaded file still gets a face: the studio's kit, at building size. */
  function kitBuilding(key) {
    const kit = studioModel('building', key);
    kit.scale.setScalar(BUILDING_SIZE / 2);
    return kit;
  }

  /** How much ground a thing claims, and the name to say when that ground is taken. */
  function footprintOf(kind, key) {
    if (kind === 'base') return { r: BASE_SIZE * 0.42, what: 'the capital' };
    if (kind === 'building') return { r: BUILDING_SIZE * 0.52, what: BUILDINGS[key]?.label ?? key };
    if (kind === 'unit') return { r: UNIT_SIZE * 0.55, what: GROUND[key]?.label ?? key };
    return { r: HULL_GROUND * 0.45, what: key };
  }

  /**
   * Is this spot clear? Every capital, structure, hull and unit already on the ground owns a circle,
   * and two of them may not share it — the owner's rule (2026-12-01): *"units with collision for
   * buildings and vehicles"*. A height field has no walls, so the circle **is** the collision.
   */
  function clashAt(point, radius) {
    for (const other of [...footprints, ...colonyFootprints]) {
      if (Math.hypot(point.x - other.x, point.z - other.z) < radius + other.r) return other;
    }
    return null;
  }

  /** Put a group on the ground at a point — standing on the surface, not sunk into it. */
  function stand(group, point, yaw = 0) {
    group.position.set(point.x, heightAt(point.x, point.z) + 2 * BUILD_SCALE, point.z);
    group.rotation.y = yaw;
    return group;
  }

  /** Empty a group and throw away only the kit's geometry: downloaded art is shared with the cache. */
  function clearGroup(group) {
    for (const child of [...group.children]) {
      group.remove(child);
      let owned = false;
      child.traverse((node) => { if (node.userData?.procedural) owned = true; });
      if (owned) child.traverse((node) => node.geometry?.dispose?.());
    }
  }

  /**
   * Stand the colony's own things on its ground: every work it has built in a ring around the
   * capital, its ground army outside them. The owner's ask (2026-12-01): *"the whole society with the
   * available models"* — what the colony has is what stands on the world, not only what the editor
   * paints. Their circles go into the colony's footprints, so the palette cannot drop a mine on a
   * tank either.
   */
  function layoutSociety(built = [], army = []) {
    const centre = baseGroup.visible ? baseGroup.position : new THREE.Vector3(0, 0, 0);
    const works = built.filter((key) => key !== 'mainbase' && BUILDINGS[key]);
    works.forEach((key, index) => {
      const angle = (index / Math.max(1, works.length)) * Math.PI * 2 + 0.4;
      const radius = BASE_SIZE * 0.92;
      const point = { x: centre.x + Math.cos(angle) * radius, z: centre.z + Math.sin(angle) * radius };
      const group = new THREE.Group();
      group.userData.type = key;
      const slot = BUILDING_SLOTS[key];
      if (slot) {
        if (!artCache.has(slot)) artCache.set(slot, loadModel(slot));
        artCache.get(slot).then((source) => {
          if (source) group.add(fitTerrain(source, BUILDING_SIZE));
        });
      } else {
        group.add(kitBuilding(key));
      }
      stand(group, point, -angle + Math.PI / 2);
      societyGroup.add(group);
      const spot = footprintOf('building', key);
      colonyFootprints.push({ x: point.x, z: point.z, r: spot.r, what: spot.what });
      society.buildings.push({ key, x: Math.round(point.x), z: Math.round(point.z) });
    });
    army.slice(0, 14).forEach((entry, index) => {
      const key = entry?.key ?? entry;
      if (!GROUND[key]) return;
      const angle = (index / Math.max(1, army.length)) * Math.PI * 2 - Math.PI / 2;
      const radius = BASE_SIZE * 1.3;
      const point = { x: centre.x + Math.cos(angle) * radius, z: centre.z + Math.sin(angle) * radius };
      const group = new THREE.Group();
      group.userData.type = key;
      dressUnit(group, key);
      stand(group, point, -angle + Math.PI / 2);
      societyGroup.add(group);
      const spot = footprintOf('unit', key);
      colonyFootprints.push({ x: point.x, z: point.z, r: spot.r, what: spot.what });
      society.units.push({ key, x: Math.round(point.x), z: Math.round(point.z) });
    });
  }

  /**
   * Where the ground fires from: every fielded unit that can shoot, and the capital itself. Read off
   * the scene each time it changes, so a ground that arrives later and lifts the colony carries the
   * gunners with it.
   */
  function collectDefenders() {
    defenders.length = 0;
    for (const group of societyGroup.children) {
      const key = group.userData.type;
      if ((GROUND[key]?.attack ?? 0) > 0) defenders.push(group.position.clone().add(new THREE.Vector3(0, UNIT_SIZE * 0.5, 0)));
    }
    if (baseGroup.visible) defenders.push(baseGroup.position.clone().add(new THREE.Vector3(0, 4 * BUILD_SCALE, 0)));
  }

  /**
   * A rival fleet overhead: one hull per ship, in a slow ring above the capital, so a captain standing
   * on the ground can see who has come. The seats' own colours fly under them as a lamp.
   */
  function layoutSky(hostiles = [], bombarded = null) {
    const centre = baseGroup.visible ? baseGroup.position : new THREE.Vector3(0, 0, 0);
    const hulls = [];
    for (const fleet of hostiles) {
      for (const ship of fleet?.ships ?? []) hulls.push({ type: ship?.type ?? 'cruiser', seat: fleet.seat ?? 0 });
    }
    // A salvo recorded on the world with the fleet already gone still shows the hull that fired it.
    if (!hulls.length && bombarded !== null && bombarded !== undefined) hulls.push({ type: 'cruiser', seat: bombarded });
    const shown = hulls.slice(0, 8);
    shown.forEach((hull, index) => {
      const group = new THREE.Group();
      group.userData.type = hull.type;
      group.add(unitMesh(hull.type, hull.seat ?? 0));
      shipSlots().then((slots) => {
        const file = slots?.[hull.type];
        if (!file) return;
        const slot = `models/${file}`;
        if (!artCache.has(slot)) artCache.set(slot, loadModel(slot));
        artCache.get(slot).then((source) => {
          if (!source || group.userData.disposed) return;
          group.clear();
          group.add(fitModel(source, ORBIT_HULL));
          const tint = new THREE.Color(SEAT_COLOURS[(hull.seat ?? 0) % SEAT_COLOURS.length]);
          const lamp = new THREE.Mesh(
            new THREE.SphereGeometry(ORBIT_HULL * 0.06, 12, 10),
            new THREE.MeshBasicMaterial({ color: tint, transparent: true, opacity: 0.9 }),
          );
          lamp.position.y = -ORBIT_HULL * 0.2;
          group.add(lamp);
        });
      });
      const angle = (index / Math.max(1, shown.length)) * Math.PI * 2;
      const radius = ORBIT_HEIGHT * 0.55;
      group.position.set(centre.x + Math.cos(angle) * radius, centre.y + ORBIT_HEIGHT, centre.z + Math.sin(angle) * radius);
      group.rotation.y = -angle + Math.PI / 2;
      skyGroup.add(group);
      sky.push({ mesh: group, angle, radius, height: ORBIT_HEIGHT, centre: centre.clone() });
      society.hostiles += 1;
    });
  }

  /**
   * A shot: a dart of light from a shooter to a target. The owner's ask (2026-12-01) was *"with arrows
   * when they fight"* — a hit with no shot is a number changing somewhere off screen, and on a world
   * the shot is what says who is firing at whom.
   */
  function fireShot(from, to, colour, speed = 200_000) {
    if (shots.length >= 48) return null;
    const material = new THREE.MeshBasicMaterial({
      color: colour, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const mesh = new THREE.Mesh(new THREE.ConeGeometry(260, 1_600, 6), material);
    const heading = to.clone().sub(from);
    const travel = Math.max(1, heading.length());
    mesh.position.copy(from);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), heading.normalize());
    shotsGroup.add(mesh);
    shots.push({ mesh, material, from: from.clone(), to: to.clone(), t: 0, travel, speed });
    return mesh;
  }

  /** The ground answers a bombardment: tracers up from the army, and the salvo coming down. */
  function stepShots(delta) {
    const bombarded = society.bombarded !== null && society.bombarded !== undefined;
    fireTimer -= delta;
    if (bombarded && fireTimer <= 0 && sky.length && defenders.length) {
      fireTimer = 0.55;
      const hull = sky[Math.floor(Math.random() * sky.length)];
      const from = defenders[Math.floor(Math.random() * defenders.length)];
      const at = hull.mesh.position;
      fireShot(from, at, 0x7ef9d0);
      fireShot(at, defenders[Math.floor(Math.random() * defenders.length)], 0xff8a5c, 160_000);
    }
    for (let index = shots.length - 1; index >= 0; index -= 1) {
      const shot = shots[index];
      shot.t = Math.min(1, shot.t + (shot.speed * delta) / shot.travel);
      shot.mesh.position.lerpVectors(shot.from, shot.to, shot.t);
      if (shot.t < 1) continue;
      shotsGroup.remove(shot.mesh);
      shot.mesh.geometry.dispose();
      shot.material.dispose();
      shots.splice(index, 1);
    }
  }

  /** The blockade keeps its ring: a hull overhead drifts, it does not hang. */
  function orbitSky(delta) {
    for (const hull of sky) {
      hull.angle += delta * 0.06;
      hull.mesh.position.set(
        hull.centre.x + Math.cos(hull.angle) * hull.radius,
        hull.centre.y + hull.height,
        hull.centre.z + Math.sin(hull.angle) * hull.radius,
      );
      hull.mesh.rotation.y = -hull.angle + Math.PI / 2;
    }
  }

  /**
   * Lay the world's own things out — its works, its army, who is overhead — once per change. The
   * editor's own footprints are left alone; the colony's are cleared and re-stamped.
   */
  function layoutWorld(system, { ground: army = [], built = [], hostiles = [], bombarded = null } = {}) {
    const key = JSON.stringify({
      world: system?.id ?? null,
      built,
      army: army.map((entry) => entry?.key ?? entry),
      hostiles: hostiles.map((fleet) => `${fleet.seat}:${(fleet.ships ?? []).map((ship) => ship?.type ?? ship).join(',')}`),
      bombarded: bombarded ?? null,
      base: placed.base ? `${placed.base.x},${placed.base.z}` : null,
    });
    if (key === society.key) return false;
    society.key = key;
    clearGroup(societyGroup);
    clearGroup(skyGroup);
    clearGroup(shotsGroup);
    shots.length = 0;
    society.buildings.length = 0;
    society.units.length = 0;
    society.hostiles = 0;
    society.bombarded = bombarded ?? null;
    defenders.length = 0;
    colonyFootprints.length = 0;
    sky.length = 0;
    fireTimer = 0;
    layoutSociety(built, army);
    layoutSky(hostiles, bombarded ?? null);
    collectDefenders();
    return true;
  }

  /** The ground's height at a point on the map: a ray dropped from high above it. */
  function heightAt(x, z) {
    raycaster.set(new THREE.Vector3(x, SCALE, z), new THREE.Vector3(0, -1, 0));
    scene.updateMatrixWorld(true);
    const hit = raycaster.intersectObjects(pickTargets, false)[0];
    return hit ? hit.point.y : 0;
  }

  /** Where the ground is under the pointer, or null when the ray misses the world. */
  function groundPoint(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    scene.updateMatrixWorld(true);
    const hit = raycaster.intersectObjects(pickTargets, false)[0];
    return hit ? { x: hit.point.x, y: hit.point.y, z: hit.point.z } : null;
  }

  /** The height-grid cell a point of the map falls in: the plane is laid out row by row, west to east. */
  function cellOf(x, z) {
    const { resolution } = worldGround;
    if (!worldGround.heights?.length || !resolution) return null;
    const ix = Math.round(((x + SCALE / 2) / SCALE) * resolution);
    const iy = Math.round(((z + SCALE / 2) / SCALE) * resolution);
    if (ix < 0 || iy < 0 || ix > resolution || iy > resolution) return null;
    return { ix, iy };
  }

  /**
   * Is there a foundation's worth of ground here? The owner's rule (2026-12-02): *"we can place buildings only on flat
   * surface"* — the same limit the surface was planned to, so the map guarantees places to build and the click refuses
   * the ones it does not have.
   */
  function flatGroundAt(x, z) {
    if (!worldGround.heights?.length) return true;
    const cell = cellOf(x, z);
    if (!cell) return false;
    return flatEnough(worldGround.heights, worldGround.resolution, cell.ix, cell.iy, worldGround.seaLevel);
  }

  /** Dry land — a hull can park on a slope, so a vehicle only needs ground above the water line. */
  function dryGroundAt(x, z) {
    if (!worldGround.heights?.length) return true;
    const cell = cellOf(x, z);
    if (!cell) return false;
    return (worldGround.heights[cell.iy * (worldGround.resolution + 1) + cell.ix] ?? 0) > worldGround.seaLevel + 0.002;
  }

  /** What arming a palette entry puts on the ground: how much of it, and whether it needs it flat. */
  function armingOf(type) {
    if (!type) return null;
    if (type.startsWith('building:')) {
      const key = type.slice('building:'.length);
      const spot = footprintOf(key === 'mainbase' ? 'base' : 'building', key);
      return { ...spot, flat: true, label: key === 'mainbase' ? 'the capital' : (BUILDINGS[key]?.label ?? key) };
    }
    const key = type.startsWith('unit:') ? type.slice('unit:'.length) : type;
    const spot = footprintOf(GROUND[key] ? 'unit' : 'hull', key);
    return { ...spot, flat: false, label: GROUND[key]?.label ?? key };
  }

  /** Does something of this footprint fit here, and if not, why not? Shared by the click and the ghost. */
  function fitAt(spot, point) {
    if (!dryGroundAt(point.x, point.z)) return { ok: false, why: 'that ground is under water' };
    if (spot.flat && !flatGroundAt(point.x, point.z)) return { ok: false, why: 'that ground is too steep' };
    const clash = clashAt(point, spot.r);
    if (clash) return { ok: false, why: `${clash.what} already has that ground` };
    return { ok: true, why: '' };
  }

  /**
   * The placement ghost: a disc under the pointer in the footprint the click will claim, **green** where the thing fits
   * and **red** where it does not — the owner's *"it should have a glow red where we cant place and green where we can"*.
   */
  function ensureGhost() {
    if (ghost) return ghost;
    const group = new THREE.Group();
    group.name = 'placement-ghost';
    const disc = new THREE.Mesh(new THREE.CircleGeometry(1, 48), new THREE.MeshBasicMaterial({
      color: 0x4ad06a, transparent: true, opacity: 0.36, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    }));
    disc.rotation.x = -Math.PI / 2;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 64), new THREE.MeshBasicMaterial({
      color: 0x4ad06a, transparent: true, opacity: 0.95, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    }));
    ring.rotation.x = -Math.PI / 2;
    // A building's footprint is a few thousand units on a world sixty million across: the true circle is the answer, but
    // it is two pixels of it from the town shot. The halo is the same answer, drawn big enough to read.
    const halo = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 64), new THREE.MeshBasicMaterial({
      color: 0x4ad06a, transparent: true, opacity: 0.8, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    }));
    halo.rotation.x = -Math.PI / 2;
    const glow = new THREE.Mesh(new THREE.CircleGeometry(0.9, 48), new THREE.MeshBasicMaterial({
      color: 0x4ad06a, transparent: true, opacity: 0.18, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
    }));
    glow.rotation.x = -Math.PI / 2;
    group.add(disc, ring, glow, halo);
    group.renderOrder = 4;
    group.visible = false;
    ground.add(group);
    ghost = { group, disc, ring, halo, glow };
    return ghost;
  }

  function hideGhost() {
    if (ghost) ghost.group.visible = false;
  }

  function updateGhost(clientX, clientY) {
    const spot = armingOf(armed);
    if (!open || !spot) {
      hideGhost();
      return;
    }
    const point = groundPoint(clientX, clientY);
    if (!point) {
      hideGhost();
      return;
    }
    const fit = fitAt(spot, point);
    const view = ensureGhost();
    view.group.visible = true;
    view.group.position.set(point.x, point.y + 3 * BUILD_SCALE, point.z);
    view.group.scale.setScalar(spot.r);
    // The halo never falls below a share of the distance to the eye, so a foundation reads as a ring at any zoom.
    const near = camera.position.distanceTo(controls.target);
    const haloScale = Math.max(2.4, (near * 0.05) / Math.max(1, spot.r));
    view.halo.scale.setScalar(haloScale);
    view.glow.scale.setScalar(haloScale);
    const colour = fit.ok ? 0x4ad06a : 0xd8453a;
    view.disc.material.color.setHex(colour);
    view.ring.material.color.setHex(colour);
    view.halo.material.color.setHex(colour);
    view.glow.material.color.setHex(colour);
  }

  /** Place a hull or a ground unit on the map; the seat is whose colours the marker wears. */
  function place(type, point) {
    if (!point) return null;
    const isUnit = Boolean(GROUND[type]);
    const spot = footprintOf(isUnit ? 'unit' : 'hull', type);
    const fit = fitAt({ ...spot, flat: false }, point);
    if (!fit.ok) {
      onRefuse?.(`No room: ${fit.why} — ${GROUND[type]?.label ?? type} needs ground to stand on.`);
      return null;
    }
    const mesh = new THREE.Group();
    mesh.userData.type = type;
    mesh.position.set(point.x, Math.max(point.y, 4 * BUILD_SCALE), point.z);
    if (isUnit) dressUnit(mesh, type);
    else dressHull(mesh, type);
    unitsGroup.add(mesh);
    const unit = { type, seat: owner, x: Math.round(point.x), y: Math.round(point.y), z: Math.round(point.z) };
    mesh.userData.unit = unit;
    // The circle this thing claims: the palette will not drop another on top of it, and `undo` takes
    // it back with the mesh.
    const footprint = { x: point.x, z: point.z, r: spot.r, what: spot.what };
    mesh.userData.footprint = footprint;
    footprints.push(footprint);
    units.push(unit);
    onCount?.(units.length);
    onPlaced?.(spot.what);
    return unit;
  }

  /**
   * Is the capital under the pointer? The ring has a hole, and a click into the hole still means
   * "the base", so a miss on the meshes falls back to the ray's distance from its centre.
   */
  function baseUnder(clientX, clientY) {
    if (!baseGroup.visible) return false;
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    scene.updateMatrixWorld(true);
    if (raycaster.intersectObject(baseGroup, true).length) return true;
    const centre = baseGroup.position.clone();
    centre.y += 40;
    return raycaster.ray.distanceToPoint(centre) < BASE_SIZE * 0.42;
  }

  canvas.addEventListener('pointerup', (event) => {
    if (!open || event.button !== 0) return;
    // With the palette put away the left button belongs to the world: the capital opens its menu,
    // bare ground puts the menu away.
    if (!armed) {
      if (baseUnder(event.clientX, event.clientY)) onBaseClick?.();
      else onGround?.();
      return;
    }
    const point = groundPoint(event.clientX, event.clientY);
    if (!point) return;
    // The palette arms a hull (`scout`, `colony`…), a structure (`building:mine`) or a ground unit
    // (`unit:tank`). A unit is a hull on the ground with its own class, so it is the same placement.
    if (armed.startsWith('building:')) placeBuilding(armed.slice('building:'.length), point);
    else place(armed.startsWith('unit:') ? armed.slice('unit:'.length) : armed, point);
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!open || !armed) {
      hideGhost();
      return;
    }
    updateGhost(event.clientX, event.clientY);
  });

  canvas.addEventListener('pointerleave', () => hideGhost());

  function resize() {
    const width = canvas.clientWidth || container.clientWidth || 1;
    const height = canvas.clientHeight || container.clientHeight || 1;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);

  const clock = new THREE.Clock();
  function frame() {
    if (!running) return;
    const delta = Math.min(0.1, clock.getDelta());
    if (open) {
      controls.update();
      // The sea's own clock: the wave shader reads `uTime`, and the swell is what makes water water.
      if (water?.material?.uniforms?.uTime) water.material.uniforms.uTime.value = clock.elapsedTime;
      else if (water) water.material.opacity = 0.66 + Math.sin(clock.elapsedTime * 0.7) * 0.05;
      orbitSky(delta);
      stepShots(delta);
      // The living world follows the eye: forest, scrub, grass and stones are refilled when the view has moved far
      // enough that the pool no longer covers what is on screen.
      life?.update(camera.position, controls.target, clock.elapsedTime);
      // The ghost breathes, so it reads as "this is where it goes" and not as a painted circle.
      if (ghost?.group.visible) {
        ghost.disc.material.opacity = 0.3 + Math.sin(clock.elapsedTime * 3.4) * 0.1;
        ghost.halo.material.opacity = 0.62 + Math.sin(clock.elapsedTime * 3.4) * 0.2;
        ghost.glow.material.opacity = 0.14 + Math.sin(clock.elapsedTime * 3.4) * 0.06;
      }
      renderer.render(scene, camera);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    /** Show one world. `system` is the map's own record — its id seeds the ground. */
    open(system, { seat = 0, base = null, ground: army = [], built = [], hostiles = [], bombarded = null } = {}) {
      open = true;
      touched = false;
      owner = seat;
      armed = null;
      // The capital's spot comes from the room when the caller does not hand one over: a reload must not lose the
      // base, and the overview must find it.
      placed.base = base ? { ...base } : system?.baseSpot ? { ...system.baseSpot } : null;
      lastWorld = { system, extras: { ground: army, built, hostiles, bombarded } };
      // A world's editor is its own: nothing placed on the last world follows us here.
      for (const group of [unitsGroup, buildingsGroup]) {
        for (const child of [...group.children]) group.remove(child);
      }
      units.length = 0;
      buildings.length = 0;
      footprints.length = 0;
      colonyFootprints.length = 0;
      society.key = '';
      onCount?.(0);
      const seed = String(system?.id ?? 'world').split('').reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7) + (Number(system?.size) || 1) * 13;
      buildGround(seed);
      buildBase(seat);
      // The ring stands only where there is a capital: a colony world shows its ground and nothing
      // else until the editor sets one down.
      baseGroup.visible = Boolean(placed.base) || (system?.buildings ?? []).includes('mainbase');
      // A dropped-in terrain for this planet type replaces the height field once it has loaded.
      if (art) {
        ground.remove(art);
        art = null;
      }
      requestTerrainArt(system?.type ?? 'terran', `${system?.id ?? ''}|${system?.type ?? ''}`);
      // The ground the owner authored replaces whatever is up, the moment it arrives: the golden height map and
      // this planet's own tile map. Everything standing is re-seated on it, and the shot is taken again.
      loadWorldGround(system).then((ready) => {
        if (!ready || !open || lastWorld.system?.id !== system?.id) return;
        if (art) {
          ground.remove(art);
          art = null;
        }
        buildGround(seed);
        const spot = placed.base ?? { x: 0, z: 0 };
        baseGroup.position.set(spot.x ?? 0, heightAt(spot.x ?? 0, spot.z ?? 0) + 4 * BUILD_SCALE, spot.z ?? 0);
        layoutWorld(system, lastWorld.extras);
        // A bearing handed over from the sector is the frame the captain asked for, so the ground arriving must not
        // re-frame on top of it.
        if (!touched) overviewShot();
      });
      const home = placed.base ?? { x: 0, z: 0 };
      baseGroup.position.set(home.x ?? 0, heightAt(home.x ?? 0, home.z ?? 0) + 4 * BUILD_SCALE, home.z ?? 0);
      // The downloaded structure, if the owner has dropped one in: `models/buildings/mainbase.glb`.
      const slot = BUILDING_SLOTS.mainbase;
      if (slot) {
        if (!artCache.has(slot)) artCache.set(slot, loadModel(slot));
        artCache.get(slot).then(async (source) => {
          if (!source) return;
          const table = await overridesReady;
          if (open) applyBaseArt(source, table);
        });
      }
      resize();
      // The capital's own circle, then everything the colony has on the ground and whoever is overhead.
      if (baseGroup.visible) footprints.push({ x: baseGroup.position.x, z: baseGroup.position.z, r: BASE_SIZE * 0.42, what: 'the capital' });
      layoutWorld(system, lastWorld.extras);
      overviewShot();
      return { seed, base: placed.base };
    },
    /**
     * Keep the world's own scene in step with the turn: a colony that raised a mine or fielded a tank
     * shows it, a rival fleet arrives overhead — and a salvo already recorded on the world turns the
     * ground's guns on. Called by the console after every render; it lays anything out only when
     * something has actually changed.
     */
    sync(system, extras = {}) {
      lastWorld = { system, extras: { ...lastWorld.extras, ...extras } };
      if (open) layoutWorld(system, lastWorld.extras);
      return Boolean(open);
    },
    close() {
      open = false;
      armed = null;
      hideGhost();
      controls.target.set(0, 30, 0);
    },
    get isOpen() { return open; },
    /** Arm the editor with a class (`scout`) or a structure (`building:mainbase`). */
    arm(type) {
      // A capital whose spot is set cannot be armed again: nothing to move it with.
      if (type === 'building:mainbase' && placed.base) return null;
      armed = type || null;
      if (!armed) hideGhost();
      return armed;
    },
    get armed() { return armed; },
    /** True once the capital has a spot on this world — it cannot be moved after that. */
    get baseLocked() { return Boolean(placed.base); },
    addUnit(type, point = null) {
      const spot = point ?? { x: (Math.random() - 0.5) * SCALE * 0.35, y: 40, z: (Math.random() - 0.5) * SCALE * 0.35 };
      const ground = point ? { ...point, y: heightAt(point.x, point.z) + 4 * BUILD_SCALE } : { ...spot, y: heightAt(spot.x, spot.z) + 4 * BUILD_SCALE };
      return place(type, ground);
    },
    /** Stand the capital (or a later building) at a point — the editor's click. */
    placeBuilding,
    /** Where the capital stands, and every structure placed on this world. */
    base: () => (placed.base ? { ...placed.base } : null),
    /**
     * The ground this world is drawn from: its type, its palette, and how much of its land is buildable. The owner's
     * console probe — the same numbers `tests/surface.test.js` holds the builder to.
     */
    surface: () => (worldGround.surface
      ? {
        type: worldGround.surface.type,
        seed: worldGround.surface.seed,
        flatShare: worldGround.surface.flatShare,
        seaLevel: worldGround.seaLevel,
        resolution: worldGround.resolution,
        trees: worldGround.trees,
        palette: worldGround.palette,
      }
      : null),
    /** Is there a foundation's worth of ground at this point of the map? The click's own rule, for the console. */
    buildable: (x, z) => flatGroundAt(x, z),
    /** What is growing near the eye: the pool's own counts, for the console and the end-to-end tests. */
    foliage: () => (life ? { drawn: life.drawn, ...life.stats() } : null),
    buildings: () => buildings.map((entry) => ({ ...entry })),
    undo() {
      const mesh = unitsGroup.children.at(-1);
      if (!mesh) return null;
      unitsGroup.remove(mesh);
      units.pop();
      // The circle goes with the mesh, or the ground it stood on would be lost to the next click.
      const footprint = mesh.userData.footprint;
      const index = footprint ? footprints.indexOf(footprint) : -1;
      if (index >= 0) footprints.splice(index, 1);
      onCount?.(units.length);
      return mesh.userData.unit ?? null;
    },
    units: () => units.map((unit) => ({ ...unit })),
    /**
     * What the world's own scene holds, for a probe: the colony's works and army, whose hulls are
     * overhead, whether a salvo is on the world, and the tracers in flight.
     */
    society: () => ({
      buildings: society.buildings.map((entry) => ({ ...entry })),
      units: society.units.map((entry) => ({ ...entry })),
      hostiles: society.hostiles,
      bombarded: society.bombarded,
      defenders: defenders.length,
      shots: shots.length,
      footprints: footprints.length + colonyFootprints.length,
      sky: sky.map((hull) => ({
        x: Math.round(hull.mesh.position.x),
        y: Math.round(hull.mesh.position.y),
        z: Math.round(hull.mesh.position.z),
      })),
    }),
    /** The ground as drawn: which file is in use, and the box it occupies — for a probe. */
    ground() {
      if (!art) return { art: false, slot: null, box: null };
      const box = new THREE.Box3().setFromObject(art);
      return {
        art: true,
        slot: artSlot,
        box: {
          min: box.min.toArray().map((value) => Math.round(value)),
          max: box.max.toArray().map((value) => Math.round(value)),
        },
      };
    },
    groundPoint,
    /** The capital's own footprint in world units — for a probe: the world grew, the capital did not. */
    baseBox() {
      if (!baseGroup.visible || !baseGroup.children.length) return null;
      const box = new THREE.Box3().setFromObject(baseGroup);
      const size = new THREE.Vector3();
      box.getSize(size);
      return {
        min: box.min.toArray().map((value) => Math.round(value)),
        max: box.max.toArray().map((value) => Math.round(value)),
        size: size.toArray().map((value) => Math.round(value)),
      };
    },
    /** Is the capital under this pixel? For the click that opens its menu. */
    baseUnder,
    /** Where the eye is — the same reading the other two views give. */
    /**
     * The direction the eye looks **from**, as a unit vector: the bearing the sector and the surface share. The
     * owner, 2026-12-02: *"lets have zoom camera join the map where it exits it so its consistent"* — pulling out of
     * the ground has to arrive over the planet from the side the ground was seen from.
     */
    bearing() {
      const out = camera.position.clone().sub(controls.target);
      if (out.lengthSq() < 1e-6) return null;
      out.normalize();
      return { x: out.x, y: out.y, z: out.z };
    },
    /**
     * Open the eye on the sector's compass, from above the world's far stop: the ground always starts with the whole
     * map in frame, and the bearing only leans that overhead shot towards the side the sector held. The owner,
     * 2026-12-02: *"camera on planet surface should start from a look from above highest it can be before switching
     * camera"*.
     */
    setBearing(direction) {
      if (!direction) return;
      overviewShot(direction);
      // The ground arrives after the view opens, and its arrival re-frames the shot. The opening look is already the
      // frame the captain asked for, so mark the camera as taken and let the shot stand.
      touched = true;
    },
    view() {
      return {
        eye: camera.position.toArray().map((value) => Math.round(value)),
        target: controls.target.toArray().map((value) => Math.round(value)),
        distance: Math.round(camera.position.distanceTo(controls.target)),
        units: units.length,
        buildings: buildings.length,
        base: placed.base ? { ...placed.base } : null,
        baseDrawn: baseGroup.visible,
      };
    },
    /** Give the base a spot from a saved record: the HUD and the ground both need the height. */
    seatBase(spot) {
      if (!spot) return null;
      const y = Math.max(heightAt(spot.x, spot.z), spot.y ?? 0);
      baseGroup.visible = true;
      baseGroup.position.set(spot.x, y, spot.z);
      placed.base = { key: 'mainbase', x: Math.round(spot.x), y: Math.round(y), z: Math.round(spot.z) };
      // The colony's ring is drawn round the capital, so a base given its spot takes it along.
      if (lastWorld.system) layoutWorld(lastWorld.system, lastWorld.extras);
      return placed.base;
    },
    resize,
    dispose() {
      running = false;
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
    },
  };
}

export { PLANET_TYPES };
