/**
 * The belt, exactly as the Battleships arena draws it.
 *
 * Ported from `Battleships/starship-tactics/public/asteroid-visuals.js`, whose art the
 * owner asked to have *"exactly as in battleships"*. Everything that decides the look is
 * that file's, unchanged: the same four geometry variants displaced by the same 3D fBm
 * field, the same 512² albedo/normal/roughness maps (`rock-maps.js`, computed in a worker
 * because it is 775 ms of arithmetic), the same PBR constants — `roughness 1`,
 * `metalness 0`, `normalScale 1.7`, `envMapIntensity 0.22`, two turns of the periodic maps
 * — and the same per-rock tint, squash and random attitude.
 *
 * What is *not* ported is the arena's performance machinery: cubic buckets, coarse
 * proxies and instanced capacity planning exist because that belt is 12 127 rocks over a
 * 4 870-unit map. Here the belt is 39–42 stones, so one `InstancedMesh` per variant is
 * four draw calls and the whole belt is 42 × 952 triangles.
 *
 * One thing is deliberately different: a rock's drawn radius is **exactly** the collision
 * radius the rules give it (`rock.r`), because in this game a hull pays for what it hits.
 * The arena's size growth is applied by `sectorTerrain` instead, where the rules can see it.
 */

import * as THREE from 'three';
import { TEXTURE_SIZE, computeRockMaps } from './rock-maps.js';

export const ASTEROID_VARIANTS = 4;
export { TEXTURE_SIZE };

/** The arena's maps are periodic, and one turn of them on a 180-unit boulder is a soap bar. */
export const ROCK_MAP_REPEAT = 2;

const ASTEROID_SEGMENTS = Object.freeze([28, 18]);

function hash3(x, y, z, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h ^= Math.imul(seed, 69069);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function noise3(x, y, z, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const xf = x - xi;
  const yf = y - yi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const w = zf * zf * (3 - 2 * zf);
  const at = (dx, dy, dz) => hash3(xi + dx, yi + dy, zi + dz, seed);
  const x00 = at(0, 0, 0) + (at(1, 0, 0) - at(0, 0, 0)) * u;
  const x10 = at(0, 1, 0) + (at(1, 1, 0) - at(0, 1, 0)) * u;
  const x01 = at(0, 0, 1) + (at(1, 0, 1) - at(0, 0, 1)) * u;
  const x11 = at(0, 1, 1) + (at(1, 1, 1) - at(0, 1, 1)) * u;
  const y0 = x00 + (x10 - x00) * v;
  const y1 = x01 + (x11 - x01) * v;
  return y0 + (y1 - y0) * w;
}

function fbm3(x, y, z, seed, octaves = 4) {
  let sum = 0;
  let amplitude = 0.55;
  let frequency = 1;
  let total = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += amplitude * noise3(x * frequency, y * frequency, z * frequency, seed + octave * 31);
    total += amplitude;
    amplitude *= 0.5;
    frequency *= 2.05;
  }
  return sum / total;
}

/** A displaced sphere: broad lumps, then detail, then ridges. The arena's own field. */
function displaceRock(variant, [widthSegments, heightSegments]) {
  const geometry = new THREE.SphereGeometry(1, widthSegments, heightSegments);
  const position = geometry.attributes.position;
  const seed = 100 + variant * 37;
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    const length = Math.hypot(x, y, z) || 1;
    const nx = x / length;
    const ny = y / length;
    const nz = z / length;
    const broad = fbm3(nx * 1.55 + 3.1, ny * 1.55, nz * 1.55, seed, 4);
    const detail = fbm3(nx * 5.8, ny * 5.8, nz * 5.8 + 4.4, seed + 21, 3);
    const ridges = Math.abs(fbm3(nx * 3.6, ny * 3.6 + 7.7, nz * 3.6, seed + 9, 3) - 0.5) * 2;
    const radius = 1 + (broad - 0.5) * 0.62 + (detail - 0.5) * 0.22 + ridges * 0.15;
    position.setXYZ(i, nx * radius, ny * radius, nz * radius);
  }
  position.needsUpdate = true;
  return geometry;
}

function furthestVertex(geometry) {
  const position = geometry.attributes.position;
  let longest = 0;
  for (let i = 0; i < position.count; i += 1) {
    longest = Math.max(longest, Math.hypot(position.getX(i), position.getY(i), position.getZ(i)));
  }
  return longest || 1;
}

/** Scale the rock to a unit bounding radius, so its drawn size *is* its collision size. */
function normaliseRock(geometry) {
  const longest = furthestVertex(geometry);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i += 1) {
    position.setXYZ(i, position.getX(i) / longest, position.getY(i) / longest, position.getZ(i) / longest);
  }
  position.needsUpdate = true;
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * The three maps as textures. `DataTexture`, not a canvas: the arena measured its first
 * cut at 146.9 ms in one callback pushing the same bytes through `putImageData`.
 */
function createRockMaps(maxAnisotropy, pixels = null) {
  const size = TEXTURE_SIZE;
  const source = pixels ?? computeRockMaps();

  const texture = (bytes, colorSpace) => {
    const map = new THREE.DataTexture(new Uint8Array(bytes), size, size, THREE.RGBAFormat);
    map.wrapS = THREE.RepeatWrapping;
    map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = maxAnisotropy;
    map.magFilter = THREE.LinearFilter;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.generateMipmaps = true;
    if (colorSpace) map.colorSpace = colorSpace;
    map.needsUpdate = true;
    return map;
  };

  const albedoMap = texture(source.albedo, THREE.SRGBColorSpace);
  albedoMap.repeat.set(ROCK_MAP_REPEAT, ROCK_MAP_REPEAT);
  const normalMap = texture(source.normal, THREE.NoColorSpace);
  normalMap.repeat.set(ROCK_MAP_REPEAT, ROCK_MAP_REPEAT);
  const roughnessMap = texture(source.roughness, THREE.NoColorSpace);
  roughnessMap.repeat.set(ROCK_MAP_REPEAT, ROCK_MAP_REPEAT);
  return { albedoMap, normalMap, roughnessMap, average: source.average };
}

/** The maps, off the main thread when the page has workers. Identical bytes either way. */
export function rockMapsPixels({ timeoutMs = 8000 } = {}) {
  return new Promise((resolve) => {
    let worker = null;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (worker) worker.terminate();
      resolve(value);
    };
    try {
      worker = new Worker(new URL('./rock-maps-worker.js', import.meta.url), { type: 'module' });
    } catch {
      finish(computeRockMaps());
      return;
    }
    const timer = setTimeout(() => finish(computeRockMaps()), timeoutMs);
    worker.onmessage = (event) => {
      clearTimeout(timer);
      finish(event.data);
    };
    worker.onerror = () => {
      clearTimeout(timer);
      finish(computeRockMaps());
    };
    worker.postMessage('maps');
  });
}

/**
 * The rock art, built once and shared by every belt in the session: four variants, one
 * material, the arena's numbers. Space rock is not plastic — no metal, a fully matte
 * surface and very little environment light are what give it a terminator.
 */
export function createRockArt(maxAnisotropy = 1, pixels = null) {
  const maps = createRockMaps(maxAnisotropy, pixels);
  const material = new THREE.MeshStandardMaterial({
    map: maps.albedoMap,
    normalMap: maps.normalMap,
    roughnessMap: maps.roughnessMap,
    color: 0xffffff,
    metalness: 0,
    roughness: 1,
    normalScale: new THREE.Vector2(1.7, 1.7),
    envMapIntensity: 0.22,
  });
  const geometries = [];
  for (let variant = 0; variant < ASTEROID_VARIANTS; variant += 1) {
    geometries.push(normaliseRock(displaceRock(variant, ASTEROID_SEGMENTS)));
  }
  return { material, geometries, maps };
}

/** A deterministic stream per rock, so the same sector is the same boulders everywhere. */
function rockRandom(text) {
  let seed = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    seed ^= text.charCodeAt(index);
    seed = Math.imul(seed, 16777619);
  }
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

/**
 * Turn the rules' rocks into the arena's picture: one instanced mesh per variant, each
 * stone wearing the arena's squash, tint and random attitude, scaled so that its drawn
 * bounding radius is exactly `rock.r`.
 */
export function buildBelt(rocks, art, { anisotropy = 1 } = {}) {
  const group = new THREE.Group();
  group.name = 'asteroid-belt';
  const { material, geometries } = art;
  const buckets = Array.from({ length: ASTEROID_VARIANTS }, () => []);
  const pieces = [];
  const dummy = new THREE.Object3D();

  for (const [index, rock] of (rocks ?? []).entries()) {
    if (rock.destroyed) continue;
    const random = rockRandom(String(rock.id ?? index));
    const height = 0.78 + random() * 0.32;
    // The arena's own growth is `scale × max(1, height)`; here that product is the
    // radius the rules collide with, so a big rock looks big and hits big.
    const scale = Math.abs(Number(rock.r) || 1) / Math.max(1, height);
    const warmth = 0.62 + random() * 0.43;
    pieces.push({
      rock,
      variant: index % ASTEROID_VARIANTS,
      scale,
      height,
      rotation: new THREE.Quaternion(random() - 0.5, random() - 0.5, random() - 0.5, random() - 0.5).normalize(),
      tint: [warmth, warmth * (0.92 + random() * 0.05), warmth * (0.82 + random() * 0.07)],
    });
  }

  for (const piece of pieces) buckets[piece.variant].push(piece);
  const tint = new THREE.Color();
  buckets.forEach((bucket, variant) => {
    if (!bucket.length) return;
    const mesh = new THREE.InstancedMesh(geometries[variant], material, bucket.length);
    mesh.instanceMatrix.setUsage(THREE.StaticDrawUsage);
    bucket.forEach((piece, slot) => {
      dummy.position.set(piece.rock.x, piece.rock.y, piece.rock.z);
      dummy.quaternion.copy(piece.rotation);
      dummy.scale.set(piece.scale, piece.scale * piece.height, piece.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(slot, dummy.matrix);
      tint.setRGB(piece.tint[0], piece.tint[1], piece.tint[2]);
      mesh.setColorAt(slot, tint);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.frustumCulled = false;
    // Shared for the session: the material and the four geometries outlive any one scene, so
    // whoever clears this group must take it out of the graph without disposing it.
    mesh.userData.shared = true;
    group.add(mesh);
  });
  void anisotropy;
  return group;
}
