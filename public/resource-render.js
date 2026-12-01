/**
 * A render of every thing a menu can offer, before it is chosen.
 *
 * The owner's rule (2026-12-01): *"everything should be represented in a menu by a render of the
 * resource"* — a build list of names is a list of names, and a captain cannot tell a steel mine from
 * a water refinery by reading. So every tile in the planet's palette, every row of the base's build
 * list, every hull card and the hull's own menu carry a **picture** of the thing: the downloaded art
 * when `models/manifest.json` names a file for it (the ships, the main base), and a low-poly studio
 * model built here when it does not (every other structure, and the ground army), because a
 * building with no GLB still has to have a face.
 *
 * One offscreen studio serves them all. Each subject is fitted to the frame, rendered once at
 * 192×144 on a transparent field, kept in memory and in `localStorage` under a versioned key, so a
 * menu opened a second time paints instantly and a reload does not re-render twenty-six models.
 * The pictures are only as good as the light, so the studio carries a studio's light: a key, a cool
 * rim, a hemisphere bounce and a `RoomEnvironment` probe, tone-mapped.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { loadModel } from './model-art.js';

/** The picture's own size. Bigger than any tile draws it, so it stays crisp on a retina screen. */
const SIZE = Object.freeze({ width: 192, height: 144 });

/** Bump when the studio's framing or the art changes: every stored picture is thrown away. */
const VERSION = 'v3';
const STORE = `space-empire.pictures.${VERSION}.`;

const memory = new Map();
const pending = new Map();
let chain = Promise.resolve();

/** One manifest, read once: it names the ships' and the capital's downloaded art. */
let manifestPromise = null;
function manifest() {
  manifestPromise ??= fetch('./models/manifest.json', { cache: 'no-store' })
    .then((answer) => (answer.ok ? answer.json() : null))
    .catch(() => null);
  return manifestPromise;
}

/** Loaded art is shared by every render: a ship opened twice is fetched once. */
const artCache = new Map();
function loadArt(file) {
  if (!file) return Promise.resolve(null);
  if (!artCache.has(file)) artCache.set(file, loadModel(`./models/${file}`));
  return artCache.get(file);
}

/* ------------------------------------------------------------------ studio -- */

/** The studio, built on first use; `null` once we know this browser will not give us WebGL. */
let studio;
function getStudio() {
  if (studio !== undefined) return studio;
  try {
    const canvas = document.createElement('canvas');
    const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
    renderer.setPixelRatio(1);
    renderer.setSize(SIZE.width, SIZE.height, false);
    renderer.setClearAlpha(0);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(30, SIZE.width / SIZE.height, 0.1, 60);
    const key = new THREE.DirectionalLight(0xffffff, 3.2);
    key.position.set(3.4, 5.4, 4.2);
    const rim = new THREE.DirectionalLight(0x8fd8ff, 2.2);
    rim.position.set(-4.2, 2.4, -3.6);
    const bounce = new THREE.HemisphereLight(0x9cc4ff, 0x080f1a, 0.6);
    scene.add(key, rim, bounce);
    const probe = new THREE.PMREMGenerator(renderer);
    scene.environment = probe.fromScene(new RoomEnvironment(), 0.04).texture;
    probe.dispose();

    const shadow = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({ map: shadowTexture(), transparent: true, depthWrite: false, opacity: 0.8 }),
    );
    shadow.rotation.x = -Math.PI / 2;
    shadow.visible = false;
    scene.add(shadow);

    const subject = new THREE.Group();
    scene.add(subject);
    studio = { canvas, renderer, scene, camera, subject, shadow };
  } catch {
    // No WebGL: the menus fall back to their frames and words, never to a broken picture.
    studio = null;
  }
  return studio;
}

/** The soft footprint under a structure or a ground unit, so it stands on something. */
function shadowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(64, 64, 6, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  gradient.addColorStop(0.55, 'rgba(0, 0, 0, 0.32)');
  gradient.addColorStop(1, 'rgba(0, 0, 0, 0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

/* -------------------------------------------------------------------- art -- */

const MAT = {
  steel: new THREE.MeshStandardMaterial({ color: 0x9fb0c6, metalness: 0.62, roughness: 0.42 }),
  pale: new THREE.MeshStandardMaterial({ color: 0xdde7f3, metalness: 0.22, roughness: 0.5 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x36455e, metalness: 0.5, roughness: 0.62 }),
  accent: new THREE.MeshStandardMaterial({ color: 0x4fd1c5, emissive: 0x0e5f5a, metalness: 0.35, roughness: 0.4 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x77d6ff, emissive: 0x1c5a7c, metalness: 0.15, roughness: 0.22 }),
  glow: new THREE.MeshStandardMaterial({ color: 0xffc36b, emissive: 0xff8a2a, emissiveIntensity: 1.5, roughness: 0.35 }),
  track: new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.3, roughness: 0.85 }),
};

function add(group, geometry, material, { x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1 } = {}) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.rotation.set(rx, ry, rz);
  mesh.scale.set(sx, sy, sz);
  group.add(mesh);
  return mesh;
}
const box = (group, w, h, d, material, place) => add(group, new THREE.BoxGeometry(w, h, d), material, place);
const cyl = (group, top, bottom, height, material, place) => add(group, new THREE.CylinderGeometry(top, bottom, height, 18), material, place);
const cone = (group, radius, height, material, place) => add(group, new THREE.ConeGeometry(radius, height, 18), material, place);
const dome = (group, radius, material, place) => add(group, new THREE.SphereGeometry(radius, 22, 12, 0, Math.PI * 2, 0, Math.PI / 2), material, place);
const ring = (group, radius, tube, material, place) => add(group, new THREE.TorusGeometry(radius, tube, 10, 26), material, place);

/**
 * A structure with no downloaded art, built out of a kit of shapes. Each one is the shape a captain
 * would draw on a whiteboard for it: a headframe over a shaft, a furnace with a chimney, tanks and
 * pipes for water, cooling towers for power, a dish for the lab, a ring for the habitat, a gantry
 * for the yard, a coil and a bubble for the shield.
 */
function buildingArt(key) {
  const group = new THREE.Group();
  const pad = (w = 1.9, d = 1.6) => box(group, w, 0.12, d, MAT.dark, { y: 0.06 });
  switch (key) {
    case 'mine': {
      pad();
      for (const [x, z, lean] of [[-0.34, -0.3, 1], [0.34, -0.3, -1], [-0.34, 0.3, 1], [0.34, 0.3, -1]]) {
        box(group, 0.09, 1.2, 0.09, MAT.steel, { x, y: 0.68, z, rz: lean * 0.1 });
      }
      box(group, 0.84, 0.1, 0.8, MAT.steel, { y: 1.27 });
      ring(group, 0.26, 0.05, MAT.accent, { y: 1.4, ry: 0.5 });
      box(group, 0.52, 0.36, 0.46, MAT.pale, { x: 0.58, y: 0.3, z: 0.36 });
      box(group, 1.0, 0.09, 0.24, MAT.steel, { x: -0.1, y: 0.42, z: -0.62, rx: 0.42 });
      cone(group, 0.26, 0.3, MAT.dark, { x: -0.62, y: 0.15, z: 0.3 });
      break;
    }
    case 'steel': {
      pad();
      cyl(group, 0.4, 0.5, 1.1, MAT.steel, { y: 0.67 });
      cyl(group, 0.34, 0.42, 0.14, MAT.pale, { y: 1.28 });
      cyl(group, 0.12, 0.12, 0.62, MAT.dark, { x: 0.42, y: 1.1, z: -0.2 });
      cyl(group, 0.3, 0.3, 0.06, MAT.glow, { y: 0.32, z: 0.44, rx: Math.PI / 2 });
      cyl(group, 0.07, 0.07, 0.9, MAT.steel, { x: -0.56, y: 0.42, rz: Math.PI / 2 });
      cone(group, 0.26, 0.28, MAT.dark, { x: -0.62, y: 0.14, z: 0.42 });
      break;
    }
    case 'water': {
      pad();
      cyl(group, 0.34, 0.34, 0.62, MAT.pale, { x: -0.32, y: 0.43 });
      dome(group, 0.34, MAT.pale, { x: -0.32, y: 0.74, sy: 0.55 });
      cyl(group, 0.3, 0.3, 0.5, MAT.pale, { x: 0.36, y: 0.37, z: 0.18 });
      dome(group, 0.3, MAT.pale, { x: 0.36, y: 0.62, z: 0.18, sy: 0.55 });
      cyl(group, 0.06, 0.06, 1.0, MAT.steel, { x: 0.02, y: 0.3, z: -0.3, rz: Math.PI / 2 });
      cyl(group, 0.05, 0.05, 0.5, MAT.glass, { x: 0.3, y: 0.85, z: -0.34, rx: 0.4 });
      break;
    }
    case 'power': {
      pad();
      box(group, 1.15, 0.45, 0.75, MAT.pale, { y: 0.28 });
      for (const x of [-0.34, 0.34]) {
        cyl(group, 0.26, 0.34, 0.85, MAT.steel, { x, y: 0.72, z: -0.18 });
        ring(group, 0.26, 0.03, MAT.accent, { x, y: 1.14, z: -0.18, rx: Math.PI / 2 });
      }
      box(group, 0.5, 0.08, 0.05, MAT.glow, { y: 0.3, z: 0.39 });
      break;
    }
    case 'reactor': {
      pad(1.5, 1.4);
      cyl(group, 0.58, 0.68, 0.3, MAT.dark, { y: 0.27 });
      dome(group, 0.5, MAT.steel, { y: 0.4 });
      ring(group, 0.42, 0.045, MAT.glow, { y: 0.55, rx: Math.PI / 2 });
      for (let i = 0; i < 3; i += 1) {
        const angle = (i / 3) * Math.PI * 2;
        box(group, 0.08, 0.5, 0.08, MAT.pale, { x: Math.cos(angle) * 0.62, y: 0.35, z: Math.sin(angle) * 0.62 });
      }
      break;
    }
    case 'lab': {
      pad();
      box(group, 1.0, 0.32, 0.9, MAT.dark, { y: 0.22 });
      dome(group, 0.42, MAT.glass, { y: 0.38 });
      cyl(group, 0.05, 0.05, 0.6, MAT.pale, { x: 0.5, y: 0.7, z: -0.2 });
      cyl(group, 0.24, 0.04, 0.1, MAT.accent, { x: 0.5, y: 1.0, z: -0.2, rx: 0.9 });
      box(group, 0.5, 0.22, 0.32, MAT.pale, { x: -0.55, y: 0.24, z: 0.3 });
      break;
    }
    case 'habitat': {
      ring(group, 0.62, 0.11, MAT.pale, { y: 0.75, rx: Math.PI / 2 });
      cyl(group, 0.16, 0.16, 0.55, MAT.steel, { y: 0.75 });
      for (let i = 0; i < 4; i += 1) {
        const angle = (i / 4) * Math.PI * 2 + 0.4;
        box(group, 0.55, 0.05, 0.05, MAT.steel, { x: Math.cos(angle) * 0.3, y: 0.75, z: Math.sin(angle) * 0.3, ry: -angle });
      }
      box(group, 0.9, 0.03, 0.3, MAT.glass, { x: -0.55, y: 1.05, z: 0.1, rz: 0.3 });
      box(group, 0.9, 0.03, 0.3, MAT.glass, { x: 0.55, y: 1.05, z: -0.1, rz: -0.3 });
      break;
    }
    case 'shipyard': {
      pad(2.0, 1.5);
      for (const x of [-0.62, 0.62]) {
        box(group, 0.16, 1.15, 0.16, MAT.steel, { x, y: 0.68, z: -0.2 });
        box(group, 0.3, 0.12, 0.3, MAT.dark, { x, y: 0.12, z: -0.2 });
      }
      box(group, 1.4, 0.1, 0.12, MAT.pale, { y: 1.25, z: -0.2 });
      box(group, 1.1, 0.22, 0.34, MAT.accent, { y: 0.62 });
      cyl(group, 0.05, 0.05, 0.5, MAT.steel, { y: 1.02, z: 0.1 });
      box(group, 0.5, 0.14, 0.34, MAT.pale, { x: 0.1, y: 0.55, z: 0.42 });
      break;
    }
    case 'shieldgen': {
      pad(1.5, 1.4);
      cyl(group, 0.5, 0.62, 0.26, MAT.dark, { y: 0.25 });
      for (let i = 0; i < 4; i += 1) {
        const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
        box(group, 0.09, 0.62, 0.09, MAT.pale, {
          x: Math.cos(angle) * 0.42, y: 0.6, z: Math.sin(angle) * 0.42,
          rx: Math.sin(angle) * 0.28, rz: -Math.cos(angle) * 0.28,
        });
      }
      add(group, new THREE.SphereGeometry(0.2, 20, 12), MAT.glow, { y: 0.9 });
      ring(group, 0.3, 0.035, MAT.accent, { y: 0.9, rx: Math.PI / 3 });
      // The bubble is the point of the building: a faint shell, no depth write, so the emitter reads.
      add(group, new THREE.SphereGeometry(0.62, 24, 16), new THREE.MeshStandardMaterial({
        color: 0x4fd1c5, transparent: true, opacity: 0.13, roughness: 0.1, depthWrite: false, side: THREE.DoubleSide,
      }), { y: 0.72 });
      break;
    }
    case 'station': {
      ring(group, 0.6, 0.1, MAT.pale, { y: 0.8, rx: Math.PI / 2 });
      cyl(group, 0.15, 0.15, 0.7, MAT.steel, { y: 0.8 });
      for (let i = 0; i < 3; i += 1) {
        const angle = (i / 3) * Math.PI * 2;
        box(group, 0.62, 0.06, 0.06, MAT.steel, { x: Math.cos(angle) * 0.33, y: 0.8, z: Math.sin(angle) * 0.33, ry: -angle });
      }
      cyl(group, 0.26, 0.06, 0.1, MAT.accent, { y: 1.22, rx: 0.7 });
      box(group, 0.9, 0.03, 0.34, MAT.glass, { x: 0.5, y: 0.8, z: -0.3, ry: 0.5 });
      break;
    }
    default: {
      // The capital's own stand-in: the pad, the dome, the tower and the mast the planet view draws
      // when `models/buildings/mainbase.glb` is missing.
      pad(2.0, 1.8);
      cyl(group, 0.62, 0.72, 0.16, MAT.dark, { y: 0.16 });
      dome(group, 0.46, MAT.accent, { y: 0.2 });
      cyl(group, 0.1, 0.15, 0.72, MAT.pale, { x: -0.55, y: 0.5, z: 0.4 });
      cone(group, 0.08, 0.22, MAT.accent, { x: -0.55, y: 0.95, z: 0.4 });
      box(group, 0.42, 0.3, 0.36, MAT.pale, { x: 0.6, y: 0.3, z: -0.2 });
      break;
    }
  }
  group.userData.procedural = true;
  return group;
}

/** The ground army, drawn: riflemen in a file, a scout car, a tank, a bomber. */
function unitArt(key) {
  const group = new THREE.Group();
  switch (key) {
    case 'infantry': {
      for (const [x, z, yaw] of [[-0.3, -0.14, 0.35], [0.0, 0.2, -0.25], [0.34, -0.06, 0.12]]) {
        const soldier = new THREE.Group();
        soldier.position.set(x, 0, z);
        soldier.rotation.y = yaw;
        box(soldier, 0.13, 0.3, 0.13, MAT.accent, { y: 0.3 });
        add(soldier, new THREE.SphereGeometry(0.09, 14, 10), MAT.pale, { y: 0.52 });
        box(soldier, 0.07, 0.24, 0.07, MAT.dark, { x: -0.05, y: 0.12 });
        box(soldier, 0.07, 0.24, 0.07, MAT.dark, { x: 0.05, y: 0.12 });
        box(soldier, 0.32, 0.05, 0.05, MAT.steel, { x: 0.14, y: 0.32, rx: 0.12 });
        group.add(soldier);
      }
      break;
    }
    case 'car': {
      box(group, 0.95, 0.18, 0.46, MAT.accent, { y: 0.34 });
      box(group, 0.34, 0.16, 0.4, MAT.dark, { x: -0.18, y: 0.48 });
      box(group, 0.4, 0.05, 0.5, MAT.steel, { x: 0.15, y: 0.45 });
      for (const [x, z] of [[-0.3, -0.26], [0.3, -0.26], [-0.3, 0.26], [0.3, 0.26]]) {
        cyl(group, 0.16, 0.16, 0.12, MAT.track, { x, y: 0.16, z, rx: Math.PI / 2 });
      }
      cyl(group, 0.05, 0.05, 0.55, MAT.steel, { x: 0.28, y: 0.52, rz: -0.15 });
      break;
    }
    case 'tank': {
      for (const z of [-0.28, 0.28]) box(group, 1.05, 0.22, 0.18, MAT.track, { y: 0.16, z });
      box(group, 0.9, 0.26, 0.5, MAT.accent, { y: 0.36 });
      cyl(group, 0.24, 0.28, 0.2, MAT.accent, { y: 0.58 });
      cyl(group, 0.045, 0.045, 0.8, MAT.steel, { x: 0.42, y: 0.6, rz: Math.PI / 2 });
      cyl(group, 0.08, 0.08, 0.06, MAT.pale, { y: 0.7 });
      break;
    }
    case 'plane': {
      add(group, new THREE.CapsuleGeometry(0.11, 0.75, 4, 12), MAT.pale, { rz: Math.PI / 2 });
      box(group, 0.42, 0.04, 0.95, MAT.steel, { y: 0.02 });
      box(group, 0.1, 0.16, 0.34, MAT.accent, { x: -0.42, y: 0.14 });
      box(group, 0.24, 0.03, 0.4, MAT.steel, { x: -0.44, y: 0.12 });
      for (const z of [-0.28, 0.28]) {
        cyl(group, 0.07, 0.09, 0.22, MAT.dark, { x: -0.05, y: -0.06, z });
        add(group, new THREE.SphereGeometry(0.05, 10, 8), MAT.glow, { x: -0.18, y: -0.06, z });
        add(group, new THREE.CapsuleGeometry(0.045, 0.16, 3, 8), MAT.accent, { x: 0.05, y: -0.12, z });
      }
      break;
    }
    default: {
      box(group, 0.4, 0.3, 0.4, MAT.accent, { y: 0.2 });
      cyl(group, 0.05, 0.05, 0.4, MAT.steel, { x: 0.2, y: 0.32, rz: Math.PI / 2 });
      break;
    }
  }
  group.userData.procedural = true;
  return group;
}

/** A hull with no downloaded art: a dart, a fin and an engine, so the tile still reads as a ship. */
function shipArt() {
  const group = new THREE.Group();
  add(group, new THREE.CapsuleGeometry(0.16, 1.5, 4, 12), MAT.pale, { rz: Math.PI / 2 });
  box(group, 0.5, 0.08, 0.7, MAT.steel, { x: -0.1 });
  box(group, 0.3, 0.18, 0.3, MAT.accent, { x: 0.35, y: 0.12 });
  add(group, new THREE.SphereGeometry(0.1, 12, 8), MAT.glow, { x: -1.0 });
  group.userData.procedural = true;
  return group;
}

/**
 * A fresh model of a structure or a ground unit at the studio's own scale — two units across its
 * longest axis, standing on `y = 0` — for a caller that wants to stand it **in a scene** rather than
 * photograph it. The planet map does: the palette's buildings and the ground army are these same
 * shapes, so a tile and the thing it places cannot drift apart. The caller owns the geometry (safe to
 * dispose) but not the materials, which the studio shares.
 */
export function studioModel(kind, key) {
  return kind === 'unit' ? unitArt(key) : buildingArt(key);
}

/* ------------------------------------------------------------------ render -- */

/**
 * The box the **art** fills, measured mesh by mesh.
 *
 * A downloaded hull is not always only the hull: the battleship carries a four-vertex shadow catcher,
 * the research ship a `Skybox` ten times its size, and either one makes the ship a speck in a frame
 * fitted to it. So each mesh is measured on its own and the ones that are not the subject — a flat
 * plane with a handful of vertices, a part named after a shadow or a skybox, a part many times the
 * next and almost none of the vertices — are hidden as well as left out of the box. What comes back
 * is the thing a captain would recognise.
 */
function measure(object) {
  const parts = [];
  object.updateWorldMatrix(true, true);
  object.traverse((node) => {
    if (!node.isMesh || !node.geometry) return;
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    const box = node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld);
    if (box.isEmpty()) return;
    const size = box.getSize(new THREE.Vector3());
    const vertices = node.geometry.attributes?.position?.count ?? 0;
    const names = Array.isArray(node.material)
      ? node.material.map((material) => material?.name ?? '').join(' ')
      : node.material?.name ?? '';
    const flat = Math.min(size.x, size.y, size.z) < size.length() * 1e-4;
    const named = `${node.name} ${names}`;
    const backdrop = /shadow|skybox|backdrop|environment/i.test(named) || (flat && vertices <= 8);
    parts.push({ node, box, span: size.length(), vertices, backdrop });
  });
  let kept = parts.filter((part) => !part.backdrop);
  if (!kept.length) kept = [...parts];
  // A backdrop the author never named: far bigger than the next part, and almost none of the mesh.
  if (kept.length > 1) {
    const total = kept.reduce((sum, part) => sum + part.vertices, 0) || 1;
    const ranked = [...kept].sort((a, b) => b.span - a.span);
    const biggest = ranked[0];
    if (biggest.span > ranked[1].span * 3 && biggest.vertices / total < 0.05) kept = kept.filter((part) => part !== biggest);
  }
  for (const part of parts) if (!kept.includes(part)) part.node.visible = false;
  const box = new THREE.Box3();
  for (const part of kept) box.union(part.box);
  return box.isEmpty() ? new THREE.Box3().setFromObject(object) : box;
}

/** The eight corners of a box. */
function cornersOf(box) {
  const corners = [];
  for (const x of [box.min.x, box.max.x]) {
    for (const y of [box.min.y, box.max.y]) {
      for (const z of [box.min.z, box.max.z]) corners.push(new THREE.Vector3(x, y, z));
    }
  }
  return corners;
}

/** The camera's own axes, so a subject can be measured in the frame it will be drawn in. */
function basisOf(camera) {
  camera.updateMatrixWorld(true);
  return {
    right: new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0),
    up: new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1),
  };
}

/** The eye: three-quarters on, a little above, far enough that a two-unit subject is a screenful. */
const EYE = Object.freeze({ distance: 3.6, azimuth: (40 * Math.PI) / 180, elevation: (26 * Math.PI) / 180 });
/** How much of the frame a subject may fill, in half-width and half-height at the target's distance. */
const FRAME = Object.freeze({ halfWidth: 1.05, halfHeight: 0.79 });

/** The thing itself: downloaded art where the manifest has it, the studio's own kit where it has not. */
async function subjectOf(kind, key, table) {
  if (kind === 'building') {
    if (key === 'mainbase') {
      const source = await loadArt('buildings/mainbase.glb');
      if (source) {
        const art = source.clone(true);
        // The capital's GLB is authored in the XY plane (planet3d lays it into XZ the same way).
        art.rotation.x = -Math.PI / 2;
        return { object: art, ground: true };
      }
    }
    return { object: buildingArt(key), ground: true };
  }
  if (kind === 'unit') return { object: unitArt(key), ground: true };
  // A hull: the manifest's slot, turned by its own nose correction so the bow reads in the frame.
  // Art whose long axis is still z after that (the research ship is authored that way) is turned a
  // further quarter, then everything gets the same three-quarter turn off the broadside.
  const file = table?.ships?.[key];
  const source = file ? await loadArt(file) : null;
  if (!source) return { object: shipArt(), ground: false };
  const art = source.clone(true);
  art.rotation.y = ((Number(table?.nose?.[key]) || 0) * Math.PI) / 180;
  const size = measure(art).getSize(new THREE.Vector3());
  if (size.z > size.x) art.rotation.y += Math.PI / 2;
  art.rotation.y += 0.35;
  return { object: art, ground: false };
}

/** Draw one subject and hand back its picture; `null` when this browser cannot draw one. */
async function render(kind, key) {
  const table = await manifest();
  const { object, ground } = await subjectOf(kind, key, table);
  const studio = getStudio();
  if (!studio) return null;
  const { camera, canvas, renderer, scene, shadow, subject } = studio;

  const target = new THREE.Vector3(0, ground ? 0.38 : 0, 0);
  const flat = EYE.distance * Math.cos(EYE.elevation);
  camera.position.set(flat * Math.cos(EYE.azimuth), EYE.distance * Math.sin(EYE.elevation), flat * Math.sin(EYE.azimuth));
  camera.lookAt(target);

  // Park the art on the frame: centred on the target underfoot, standing on `y = 0` when it is a
  // structure or a ground unit, and then scaled until its **projected** box fills the picture —
  // measuring in the frame handles a hull seen at an angle, which a plain bounding sphere cannot.
  try {
    const box = measure(object);
    const centre = box.getCenter(new THREE.Vector3());
    object.position.set(-centre.x, ground ? -box.min.y : -centre.y, -centre.z);
    object.updateMatrixWorld(true);
    const parked = box.clone().translate(object.position);
    const { right, up } = basisOf(camera);
    let halfWidth = 0;
    let halfHeight = 0;
    for (const corner of cornersOf(parked)) {
      const offset = corner.sub(target);
      halfWidth = Math.max(halfWidth, Math.abs(offset.dot(right)));
      halfHeight = Math.max(halfHeight, Math.abs(offset.dot(up)));
    }
    const filled = Math.min(FRAME.halfWidth / (halfWidth || 1), FRAME.halfHeight / (halfHeight || 1));

    subject.scale.setScalar(filled);
    subject.add(object);
    const footprint = parked.getSize(new THREE.Vector3());
    shadow.visible = ground;
    shadow.scale.set(footprint.x * filled * 1.1, footprint.z * filled * 1.1, 1);
    shadow.position.y = -0.004;

    renderer.render(scene, camera);
    return canvas.toDataURL('image/png');
  } finally {
    // Whatever happened, the studio is left empty for the next subject — and only the kit's own
    // geometry is ours to throw away, since downloaded art shares its geometry with the cache.
    subject.remove(object);
    subject.scale.setScalar(1);
    shadow.visible = false;
    if (object.userData.procedural) object.traverse((node) => node.geometry?.dispose?.());
  }
}

function readStored(id) {
  try {
    return localStorage.getItem(STORE + id);
  } catch {
    return null;
  }
}

function writeStored(id, picture) {
  try {
    localStorage.setItem(STORE + id, picture);
    pruneOlderVersions();
  } catch {
    // A full quota costs a re-render next visit, nothing more.
  }
}

/** One version's pictures is enough: a bump of `VERSION` drops the last one's stored renders. */
let pruned = false;
function pruneOlderVersions() {
  if (pruned) return;
  pruned = true;
  try {
    const prefix = 'space-empire.pictures.';
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key && key.startsWith(prefix) && !key.startsWith(STORE)) localStorage.removeItem(key);
    }
  } catch {
    // Nothing to prune in a browser that has no store.
  }
}

/**
 * One picture per subject, rendered at most once: memory first, then the browser's store, then the
 * studio. Renders are queued, so twenty-six tiles opening together still use one WebGL context.
 */
export function pictureOf(kind, key) {
  const id = `${kind}:${key}`;
  if (memory.has(id)) return Promise.resolve(memory.get(id));
  if (pending.has(id)) return pending.get(id);
  const stored = readStored(id);
  let work;
  if (stored) {
    work = Promise.resolve(stored);
  } else {
    chain = chain.then(() => render(kind, key).catch(() => null));
    work = chain.then((picture) => {
      if (picture) writeStored(id, picture);
      return picture;
    });
  }
  const tracked = work.then((picture) => {
    memory.set(id, picture);
    pending.delete(id);
    return picture;
  }, () => {
    pending.delete(id);
    return null;
  });
  pending.set(id, tracked);
  return tracked;
}

/**
 * Fill every frame under `root` that asks for a picture — `data-picture="ship:scout"`,
 * `"building:steel"`, `"unit:tank"` — with an `<img>` when the render arrives. Safe to call on a
 * menu that was just rebuilt: a frame already painted is skipped, and a frame that has no picture
 * keeps its own background, so the menu never waits on the studio to be usable.
 */
export async function paintPictures(root = document) {
  pruneOlderVersions();
  const frames = [...root.querySelectorAll('[data-picture]')].filter((frame) => !frame.dataset.painted);
  for (const frame of frames) {
    frame.dataset.painted = '1';
    const [kind, ...rest] = String(frame.dataset.picture).split(':');
    const picture = await pictureOf(kind, rest.join(':'));
    if (!picture) {
      frame.classList.add('picture-none');
      continue;
    }
    const image = new Image();
    image.className = 'picture';
    image.alt = '';
    image.decoding = 'async';
    image.src = picture;
    frame.append(image);
  }
}
