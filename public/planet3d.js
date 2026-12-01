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
import { PLANET_TYPES, SEAT_COLOURS } from './empire-rules.js';
import { fitTerrain, loadModel } from './model-art.js';

/** Where a downloaded ground would be: the manifest's `terrains` slots name one file per type. */
const TERRAIN_SLOTS = Object.freeze({
  terran: 'models/terrains/terran.glb',
  ocean: 'models/terrains/ocean.glb',
  barren: 'models/terrains/barren.glb',
  volcanic: 'models/terrains/volcanic.glb',
  ice: 'models/terrains/ice.glb',
  gas: 'models/terrains/gas.glb',
});

/** The ground's own size, in units: 200 tiles of 30 u — a strategy map, not a diorama. */
export const TERRAIN = Object.freeze({ size: 6_000, cells: 200, seaLevel: 0.42, relief: 780 });

const SCALE = TERRAIN.size;
const CELLS = TERRAIN.cells;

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

export function createPlanetView({ canvas, container, onCount = null } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x060a12, 1);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x0a1424, 0.00006);
  const camera = new THREE.PerspectiveCamera(48, 1, 2, 40_000);

  /**
   * The sector's camera, worn here too (golden source): right drag orbits, middle drag slides the
   * view, the wheel dollies toward the pointer, and the left button is the editor's hand.
   */
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.zoomToCursor = true;
  controls.zoomSpeed = 1.8;
  controls.minDistance = 260;
  controls.maxDistance = 14_000;
  controls.maxPolarAngle = Math.PI * 0.47;
  controls.mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };

  scene.add(new THREE.AmbientLight(0x93a7c4, 1.15));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.3);
  sun.position.set(SCALE * 0.55, SCALE * 0.9, SCALE * 0.35);
  scene.add(sun);
  const fill = new THREE.HemisphereLight(0x9fc3ff, 0x1b2a1f, 0.6);
  scene.add(fill);

  const ground = new THREE.Group();
  const unitsGroup = new THREE.Group();
  const baseGroup = new THREE.Group();
  scene.add(ground, unitsGroup, baseGroup);

  /** Everything the ground's own ray can be tested against (the mesh and the sea). */
  const pickTargets = [];
  const units = [];
  let terrain = null;
  let water = null;
  let grid = null;
  /** The downloaded ground, when a `models/terrains/*.glb` has been dropped in. */
  let art = null;
  /** Which open() asked for the art on screen, so a slow load cannot paint over a newer world. */
  let artToken = 0;
  /** One load per planet type per session: a world revisited is instant. */
  const artCache = new Map();
  let open = false;
  let armed = null;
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
    water.position.y = 1.5;
    water.name = 'sea';
    ground.add(water);
    pickTargets.push(water);

    // The coast has to read from above: a grid of thin lines every 300 u.
    grid = new THREE.GridHelper(SCALE, 20, 0x2b4460, 0x1a2c40);
    grid.position.y = 2.5;
    ground.add(grid);
  }

  /**
   * A downloaded ground takes over from the procedural one: `models/terrains/<type>.glb`, fitted to
   * the same six thousand units and dropped so its lowest point sits on y = 0. The height field and
   * its sea step aside — the art brings its own — and the ground ray now tests the art, so placing a
   * hull still lands it on the terrain under the pointer.
   */
  function applyTerrainArt(source) {
    if (art) {
      ground.remove(art);
      art = null;
    }
    art = fitTerrain(source, SCALE);
    ground.add(art);
    if (terrain) terrain.visible = false;
    if (water) water.visible = false;
    if (grid) grid.visible = false;
    pickTargets.length = 0;
    art.traverse((child) => { if (child.isMesh) pickTargets.push(child); });
  }

  /** Ask for this planet type's downloaded ground, and fall back to the height field if absent. */
  function requestTerrainArt(type) {
    const slot = TERRAIN_SLOTS[type];
    artToken += 1;
    if (!slot) return;
    const token = artToken;
    if (!artCache.has(type)) artCache.set(type, loadModel(slot));
    artCache.get(type).then((source) => {
      // A slow download must not paint over a world the captain has already left.
      if (!source || token !== artToken || !open) return;
      applyTerrainArt(source);
    });
  }

  /** The main base: a walled yard with a tower, in the seat's colour, on the flattest shelf. */
  function buildBase(seat = 0) {
    for (const child of [...baseGroup.children]) {
      baseGroup.remove(child);
      child.geometry?.dispose?.();
      child.material?.dispose?.();
    }
    const tint = new THREE.Color(SEAT_COLOURS[seat % SEAT_COLOURS.length]);
    const pad = new THREE.Mesh(new THREE.CylinderGeometry(150, 170, 16, 8), new THREE.MeshStandardMaterial({ color: 0x2b3444, roughness: 0.8 }));
    pad.position.set(0, 8, 0);
    const dome = new THREE.Mesh(new THREE.SphereGeometry(70, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: tint, emissive: tint.clone().multiplyScalar(0.25), roughness: 0.5 }));
    dome.position.set(0, 16, 0);
    const tower = new THREE.Mesh(new THREE.CylinderGeometry(22, 34, 150, 8), new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.6 }));
    tower.position.set(-70, 75, 60);
    const mast = new THREE.Mesh(new THREE.ConeGeometry(16, 60, 6), new THREE.MeshStandardMaterial({ color: tint, emissive: tint.clone().multiplyScalar(0.4) }));
    mast.position.set(-70, 180, 60);
    const light = new THREE.PointLight(tint.getHex(), 2.2, 900);
    light.position.set(0, 200, 0);
    baseGroup.add(pad, dome, tower, mast, light);
    baseGroup.position.set(0, 30, 0);
  }

  /** A hull on the ground: a class-coloured marker with a shadow, so a crowd still reads. */
  function unitMesh(type, seat = 0) {
    const group = new THREE.Group();
    const tint = new THREE.Color(SEAT_COLOURS[seat % SEAT_COLOURS.length]);
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(16, 40, 4, 8), new THREE.MeshStandardMaterial({ color: tint, emissive: tint.clone().multiplyScalar(0.2), roughness: 0.55 }));
    body.position.y = 34;
    const fin = new THREE.Mesh(new THREE.BoxGeometry(6, 26, 44), new THREE.MeshStandardMaterial({ color: 0xdbe4f0, roughness: 0.5 }));
    fin.position.y = 40;
    const shade = new THREE.Mesh(new THREE.CircleGeometry(22, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 }));
    shade.rotation.x = -Math.PI / 2;
    shade.position.y = 1.5;
    group.add(body, fin, shade);
    group.userData.type = type;
    return group;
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

  /** Place a hull on the ground; `type` is a hull class, the seat is whose colours it wears. */
  function place(type, point) {
    if (!point) return null;
    const mesh = unitMesh(type, owner);
    mesh.position.set(point.x, Math.max(point.y, 4), point.z);
    unitsGroup.add(mesh);
    const unit = { type, seat: owner, x: Math.round(point.x), y: Math.round(point.y), z: Math.round(point.z) };
    mesh.userData.unit = unit;
    units.push(unit);
    onCount?.(units.length);
    return unit;
  }

  canvas.addEventListener('pointermove', () => {});
  canvas.addEventListener('pointerup', (event) => {
    if (!open || event.button !== 0 || !armed) return;
    const point = groundPoint(event.clientX, event.clientY);
    if (point) place(armed, point);
  });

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
      if (water) water.material.opacity = 0.66 + Math.sin(clock.elapsedTime * 0.7) * 0.05;
      for (const mesh of unitsGroup.children) mesh.rotation.y += delta * 0.35;
      renderer.render(scene, camera);
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    /** Show one world. `system` is the map's own record — its id seeds the ground. */
    open(system, { seat = 0 } = {}) {
      open = true;
      owner = seat;
      armed = null;
      const seed = String(system?.id ?? 'world').split('').reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7) + (Number(system?.size) || 1) * 13;
      buildGround(seed);
      buildBase(seat);
      // A dropped-in terrain for this planet type replaces the height field once it has loaded.
      if (art) {
        ground.remove(art);
        art = null;
      }
      requestTerrainArt(system?.type ?? 'terran');
      // The base stands *on* the ground, not inside it: the shelf's own height, not a constant.
      baseGroup.position.set(0, heightAt(0, 0) + 4, 0);
      resize();
      // The opening shot: three-quarters high, the base in the middle of the frame.
      camera.position.set(SCALE * 0.42, SCALE * 0.46, SCALE * 0.52);
      controls.target.set(0, 30, 0);
      controls.update();
      return { seed };
    },
    close() {
      open = false;
      armed = null;
      controls.target.set(0, 30, 0);
    },
    get isOpen() { return open; },
    /** Arm the editor with a class; the next click on the ground places one. */
    arm(type) {
      armed = type || null;
      return armed;
    },
    get armed() { return armed; },
    addUnit(type, point = null) {
      const spot = point ?? { x: (Math.random() - 0.5) * SCALE * 0.35, y: 40, z: (Math.random() - 0.5) * SCALE * 0.35 };
      return place(type, spot);
    },
    undo() {
      const mesh = unitsGroup.children.at(-1);
      if (!mesh) return null;
      unitsGroup.remove(mesh);
      units.pop();
      onCount?.(units.length);
      return mesh.userData.unit ?? null;
    },
    units: () => units.map((unit) => ({ ...unit })),
    groundPoint,
    /** Where the eye is — the same reading the other two views give. */
    view() {
      return {
        eye: camera.position.toArray().map((value) => Math.round(value)),
        target: controls.target.toArray().map((value) => Math.round(value)),
        distance: Math.round(camera.position.distanceTo(controls.target)),
        units: units.length,
      };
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
