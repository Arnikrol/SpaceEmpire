/**
 * The world's life: forests, scrub, grass, boulders and ore outcrops, drawn near the eye and nowhere else.
 *
 * The lesson this is built on is the AI repo's own (`docs/research/3d-747-2026-11-12.md`): geometry is not the ceiling
 * of a believable world, surface and *density* are. The old scatter placed 2 600 trees and 900 rocks on a
 * 60 000 000-unit planet — one tree per 37 000 units a side — so a town shot, a million units wide, showed a bare green
 * sheet. A forest cannot be stored: it has to be **a rule**.
 *
 * So every species here is placed by a hash of the cell it stands in, and only the cells within reach of the eye are
 * drawn. The field is deterministic (a cell holds the same tree every time you look at it, from any angle, after any
 * reload), and it follows the camera: move the view and the pool is refilled from the same rule somewhere else.
 *
 * Nothing is a downloaded texture: bark, leaves, grass blades and ore crystals are painted on a canvas at boot, which is
 * the honest ceiling of a build with no packages and no photo assets.
 */
import * as THREE from 'three';

import {
  BARREN_GIDS, FIELD, ROCKY_GIDS, WATER_GIDS, densityFor, edgeAt, formationAt, hash2, rollOf, strideFor, woodAt,
} from './foliage-field.js';

export { BARREN_GIDS, FIELD, ROCKY_GIDS, WATER_GIDS, densityFor, hash2, rollOf };

const clamp = (value, low, high) => (value < low ? low : value > high ? high : value);

/* ------------------------------------------------------------------------------------------------ textures ---- */

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return [canvas, canvas.getContext('2d')];
}

function textureOf(canvas, { repeat = [1, 1], srgb = true } = {}) {
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeat[0], repeat[1]);
  texture.anisotropy = 8;
  if (srgb) texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

const noise = (x, y) => {
  const hash = (ix, iy) => {
    let h = (ix * 374_761_393 + iy * 668_265_263) | 0;
    h = (h ^ (h >>> 13)) * 1_274_126_177;
    return ((h ^ (h >>> 16)) >>> 0) / 4_294_967_296;
  };
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = x - xi;
  const ty = y - yi;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  return (hash(xi, yi) * (1 - sx) + hash(xi + 1, yi) * sx) * (1 - sy)
    + (hash(xi, yi + 1) * (1 - sx) + hash(xi + 1, yi + 1) * sx) * sy;
};

/**
 * Bark: vertical ridges with knots and a lit edge, the thing that makes a trunk a trunk at arm's length. Painted as a
 * *detail* map around 1.0 — the trunk's brown comes from the geometry's vertex colour, and this only carries the grain,
 * because a dark texture multiplied by a dark colour is a black tree.
 */
function makeBarkTexture() {
  const [canvas, ctx] = canvasOf(128, 256);
  const image = ctx.createImageData(128, 256);
  for (let y = 0; y < 256; y += 1) {
    for (let x = 0; x < 128; x += 1) {
      const u = x / 128;
      const v = y / 256;
      const ridge = noise(u * 14, v * 3);
      const fibre = noise(u * 48, v * 9);
      const knot = Math.max(0, 1 - Math.hypot((u - 0.62) % 1, (v - 0.4) % 1) * 9);
      const tone = 0.72 + ridge * 0.36 + fibre * 0.12 - knot * 0.26;
      const at = (y * 128 + x) * 4;
      image.data[at] = clamp(224 * tone, 0, 255);
      image.data[at + 1] = clamp(212 * tone, 0, 255);
      image.data[at + 2] = clamp(196 * tone, 0, 255);
      image.data[at + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return textureOf(canvas, { repeat: [2, 1] });
}

/**
 * A leaf cluster: a lattice of overlapping leaves with gaps, so a low-poly canopy reads as foliage and not as a green
 * shell. Bright, for the same reason as the bark: the species' own green lives in the vertex colour.
 */
function makeLeafTexture() {
  const [canvas, ctx] = canvasOf(256, 256);
  const image = ctx.createImageData(256, 256);
  for (let y = 0; y < 256; y += 1) {
    for (let x = 0; x < 256; x += 1) {
      const u = x / 256;
      const v = y / 256;
      const cellX = Math.floor(u * 9);
      const cellY = Math.floor(v * 11);
      const cx = (cellX + 0.5) / 9 + (hash2(cellX, cellY, 3) - 0.5) * 0.06;
      const cy = (cellY + 0.5) / 11 + (hash2(cellX, cellY, 5) - 0.5) * 0.06;
      const radius = 0.034 + hash2(cellX, cellY, 9) * 0.024;
      const dx = (u - cx) * 1.15;
      const dy = v - cy;
      const inside = Math.hypot(dx, dy) / radius;
      const shade = 0.78 + hash2(cellX, cellY, 11) * 0.34;
      const vein = Math.abs(dx) < radius * 0.12 ? 0.86 : 1;
      // A leaf is bright; the gap behind it is the shadow inside the crown. Both are near 1.0 so the species' own
      // colour comes through the texture rather than being multiplied away by it.
      const tone = inside < 1 ? shade * vein * (1 - inside * 0.2) : 0.52;
      const at = (y * 256 + x) * 4;
      image.data[at] = clamp(tone * 244, 0, 255);
      image.data[at + 1] = clamp(tone * 252, 0, 255);
      image.data[at + 2] = clamp(tone * 226, 0, 255);
      image.data[at + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return textureOf(canvas);
}

/** A grass blade on transparent: five tapered blades in one square, alpha-tested on a crossed pair of quads. */
function makeBladeTexture() {
  const [canvas, ctx] = canvasOf(128, 128);
  ctx.clearRect(0, 0, 128, 128);
  for (let blade = 0; blade < 5; blade += 1) {
    const baseX = 16 + blade * 24 + hash2(blade, 1, 3) * 10;
    const lean = (hash2(blade, 2, 5) - 0.5) * 26;
    const height = 70 + hash2(blade, 3, 7) * 52;
    const width = 5 + hash2(blade, 4, 11) * 4;
    const gradient = ctx.createLinearGradient(baseX, 128, baseX + lean, 128 - height);
    const dry = hash2(blade, 5, 13);
    gradient.addColorStop(0, `rgb(${96 + dry * 34}, ${124 + dry * 30}, 58)`);
    gradient.addColorStop(1, `rgb(${168 + dry * 40}, ${198 + dry * 30}, ${104 + dry * 20})`);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.moveTo(baseX - width / 2, 128);
    ctx.quadraticCurveTo(baseX + lean * 0.4 - width * 0.6, 128 - height * 0.55, baseX + lean, 128 - height);
    ctx.quadraticCurveTo(baseX + lean * 0.4 + width * 0.6, 128 - height * 0.55, baseX + width / 2, 128);
    ctx.closePath();
    ctx.fill();
  }
  return textureOf(canvas);
}

/** Rock: fractured plates with mineral speckle, so a boulder is stone and not a grey ball. A detail map, near 1.0. */
function makeRockTexture() {
  const [canvas, ctx] = canvasOf(128, 128);
  const image = ctx.createImageData(128, 128);
  for (let y = 0; y < 128; y += 1) {
    for (let x = 0; x < 128; x += 1) {
      const u = x / 128;
      const v = y / 128;
      const plate = noise(u * 7, v * 7);
      const seam = Math.abs(noise(u * 13, v * 13) - 0.5) * 2;
      const grit = noise(u * 70, v * 70);
      const speck = hash2(x, y, 17) > 0.975 ? 1.35 : 1;
      const tone = (0.74 + plate * 0.34 - (1 - seam) * 0.24 + grit * 0.12) * speck;
      const at = (y * 128 + x) * 4;
      image.data[at] = clamp(226 * tone, 0, 255);
      image.data[at + 1] = clamp(222 * tone, 0, 255);
      image.data[at + 2] = clamp(214 * tone, 0, 255);
      image.data[at + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return textureOf(canvas);
}

/** Every texture, built once a session. */
let textures = null;
export function foliageTextures() {
  if (textures) return textures;
  textures = {
    bark: makeBarkTexture(),
    leaf: makeLeafTexture(),
    blade: makeBladeTexture(),
    rock: makeRockTexture(),
  };
  return textures;
}

/* ---------------------------------------------------------------------------------------------- materials ---- */

/** The wind: one clock for every leaf, blade and branch, and a phase taken from where the plant stands. */
function swaying(material, { amount = 0.00022, gust = 1 } = {}) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uSwayTime = material.userData.swayClock;
    shader.vertexShader = `uniform float uSwayTime;\n${shader.vertexShader}`.replace(
      '#include <begin_vertex>',
      /* glsl */ `
      #include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 plantAt = vec3(instanceMatrix[3].xyz);
      #else
        vec3 plantAt = vec3(0.0);
      #endif
      float phase = plantAt.x * 0.000017 + plantAt.z * 0.000013;
      float gusting = sin(uSwayTime * ${gust.toFixed(3)} + phase) * 0.62
                    + sin(uSwayTime * ${(gust * 2.37).toFixed(3)} + phase * 2.9) * 0.38;
      float height2 = max(0.0, transformed.y);
      transformed.x += gusting * height2 * ${amount.toFixed(6)};
      transformed.z += gusting * height2 * ${(amount * 0.62).toFixed(6)};
      transformed.y -= abs(gusting) * height2 * ${(amount * 0.22).toFixed(6)};
      `,
    );
  };
  material.customProgramCacheKey = () => `sway:${amount}:${gust}`;
  return material;
}

function clockOf() {
  return { value: 0 };
}

/* ----------------------------------------------------------------------------------------------- geometry ---- */

/**
 * A few primitives welded into one geometry, each with its own transform and its own vertex colour. One material, one
 * instanced draw call per species — which is what lets a forest of four thousand trees cost one call.
 */
function welded(parts) {
  const positions = [];
  const normals = [];
  const colours = [];
  const uvs = [];
  let vertexCount = 0;
  for (const { geometry, matrix, colour, uvScale = [1, 1] } of parts) {
    const source = geometry.index ? geometry.toNonIndexed() : geometry;
    const position = source.attributes.position;
    const normal = source.attributes.normal;
    const uv = source.attributes.uv;
    const tint = new THREE.Color(colour);
    const point = new THREE.Vector3();
    const facing = new THREE.Vector3();
    for (let index = 0; index < position.count; index += 1) {
      point.fromBufferAttribute(position, index);
      if (matrix) point.applyMatrix4(matrix);
      positions.push(point.x, point.y, point.z);
      facing.fromBufferAttribute(normal, index);
      if (matrix) facing.transformDirection(matrix);
      normals.push(facing.x, facing.y, facing.z);
      colours.push(tint.r, tint.g, tint.b);
      if (uv) uvs.push(uv.getX(index) * uvScale[0], uv.getY(index) * uvScale[1]);
      else uvs.push(0, 0);
      vertexCount += 1;
    }
    if (source !== geometry) source.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('color', new THREE.Float32BufferAttribute(colours, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  return merged;
}

/** A cone whose rim is pushed in and out, so a canopy is torn rather than spun on a lathe. */
function raggedCone(radius, height, segments, seed, depth = 0.18) {
  const geometry = new THREE.ConeGeometry(radius, height, segments, 3, true);
  const position = geometry.attributes.position;
  const point = new THREE.Vector3();
  for (let index = 0; index < position.count; index += 1) {
    point.fromBufferAttribute(position, index);
    const ring = Math.round((point.y / height + 0.5) * 3);
    const wobble = 1 + (hash2(index, ring, seed) - 0.5) * depth * 2;
    const ridge = 1 + Math.sin(index * 2.3 + seed) * depth * 0.6;
    point.x *= wobble * ridge;
    point.z *= wobble * ridge;
    point.y += (hash2(index, seed, 3) - 0.5) * height * 0.06;
    position.setXYZ(index, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

/** A sphere pushed about the way a crown of leaves is: lumpy, wider than tall, flat on the underside. */
function canopyBlob(radius, seed) {
  const geometry = new THREE.IcosahedronGeometry(radius, 1);
  const position = geometry.attributes.position;
  const point = new THREE.Vector3();
  for (let index = 0; index < position.count; index += 1) {
    point.fromBufferAttribute(position, index);
    const wobble = 0.78 + hash2(index, seed, 5) * 0.44;
    point.multiplyScalar(wobble);
    point.y = point.y * 0.86 - radius * 0.18;
    position.setXYZ(index, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  return geometry;
}

const shade = (colour, factor) => new THREE.Color(colour).multiplyScalar(factor);

/** The four tree species, each a welded geometry standing on y = 0 with its trunk at the origin. */
function speciesGeometry() {
  const at = (x, y, z, rotation = 0) => new THREE.Matrix4().compose(
    new THREE.Vector3(x, y, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rotation, 0)),
    new THREE.Vector3(1, 1, 1),
  );

  // Conifer: a straight trunk and four skirts of needles, each smaller and darker than the one below.
  const conifer = welded([
    { geometry: new THREE.CylinderGeometry(0.13, 0.22, 2.6, 7), matrix: at(0, 1.3, 0), colour: 0x8a6f52, uvScale: [1, 2] },
    ...[0, 1, 2, 3].map((tier) => ({
      geometry: raggedCone(1.42 - tier * 0.26, 1.9 - tier * 0.22, 8, 11 + tier),
      matrix: at((hash2(tier, 1, 3) - 0.5) * 0.12, 2.1 + tier * 1.02, (hash2(tier, 2, 3) - 0.5) * 0.12, tier * 0.9),
      colour: shade(0x9ccb78, 1.04 - tier * 0.08).getHex(),
      uvScale: [1.6, 1.2],
    })),
  ]);

  // Broadleaf: a forked trunk with four crowns, the top one lightest — sun from above is what a canopy reads by.
  const broadleaf = welded([
    { geometry: new THREE.CylinderGeometry(0.16, 0.3, 2.8, 7), matrix: at(0, 1.4, 0), colour: 0x94795a, uvScale: [1, 2] },
    { geometry: new THREE.CylinderGeometry(0.07, 0.12, 1.5, 5), matrix: at(0.42, 2.4, 0.18, 0.7).multiply(new THREE.Matrix4().makeRotationZ(-0.5)), colour: 0x8b7052, uvScale: [1, 1] },
    ...[
      [0, 3.35, 0, 1.32, 0x93bf74],
      [-0.78, 3.0, 0.42, 0.95, 0x7cab5f],
      [0.72, 2.95, -0.36, 0.88, 0x84b366],
      [0.12, 4.06, 0.16, 0.78, 0xa8cd85],
    ].map(([x, y, z, radius, colour], index) => ({
      geometry: canopyBlob(radius, 31 + index),
      matrix: at(x, y, z, index * 1.7),
      colour,
      uvScale: [2.4, 2.4],
    })),
  ]);

  // Palm: a leaning trunk of stacked segments and six fronds falling away from the crown.
  const palmParts = [];
  for (let segment = 0; segment < 5; segment += 1) {
    palmParts.push({
      geometry: new THREE.CylinderGeometry(0.12 - segment * 0.012, 0.16 - segment * 0.012, 1.1, 6),
      matrix: at(segment * 0.19, 0.55 + segment * 1.02, 0, 0).multiply(new THREE.Matrix4().makeRotationZ(-0.13)),
      colour: 0xb59a72,
      uvScale: [1, 1],
    });
  }
  for (let frond = 0; frond < 7; frond += 1) {
    const angle = (frond / 7) * Math.PI * 2;
    const frondMatrix = new THREE.Matrix4()
      .makeRotationY(angle)
      .multiply(new THREE.Matrix4().makeTranslation(0, 5.35, 0.75))
      .multiply(new THREE.Matrix4().makeRotationX(-0.95));
    palmParts.push({
      geometry: new THREE.ConeGeometry(0.34, 2.5, 4, 1, true),
      matrix: frondMatrix,
      colour: frond % 2 ? 0x93bf74 : 0xa3cb84,
      uvScale: [1.4, 1.4],
    });
  }
  const palm = welded(palmParts);

  // A dead snag: a trunk and three bare branches, which is what a wood has at its edge.
  const snag = welded([
    { geometry: new THREE.CylinderGeometry(0.1, 0.26, 3.4, 6), matrix: at(0, 1.7, 0), colour: 0x9d8672, uvScale: [1, 2] },
    ...[0, 1, 2].map((branch) => ({
      geometry: new THREE.CylinderGeometry(0.04, 0.09, 1.3, 5),
      matrix: at(0, 2.1 + branch * 0.55, 0, branch * 2.1)
        .multiply(new THREE.Matrix4().makeRotationZ(0.9 - branch * 0.25)),
      colour: 0x9a8471,
      uvScale: [1, 1],
    })),
  ]);

  // A bush: two low lumps, no trunk.
  const bush = welded([
    { geometry: canopyBlob(0.92, 47), matrix: at(0, 0.62, 0), colour: 0x8bb96a, uvScale: [2, 2] },
    { geometry: canopyBlob(0.62, 53), matrix: at(0.52, 0.44, 0.3), colour: 0x7aa85c, uvScale: [2, 2] },
  ]);

  return { conifer, broadleaf, palm, snag, bush };
}

/** A boulder: a lumpy rock, faceted so the light catches the planes. */
function boulderGeometry() {
  const geometry = new THREE.IcosahedronGeometry(1, 1);
  const position = geometry.attributes.position;
  const point = new THREE.Vector3();
  for (let index = 0; index < position.count; index += 1) {
    point.fromBufferAttribute(position, index);
    const squash = 0.62 + hash2(index, 3, 19) * 0.5;
    point.multiplyScalar(squash);
    point.y *= 0.72;
    position.setXYZ(index, point.x, point.y, point.z);
  }
  geometry.computeVertexNormals();
  // The material takes its colour per vertex: without the attribute a boulder is drawn black, not grey.
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(
    new Array(position.count * 3).fill(1), 3,
  ));
  return geometry;
}

/** An ore outcrop: a shoulder of stone with a seam of crystals breaking out of it. */
function outcropGeometry() {
  return {
    rock: welded([
      { geometry: boulderGeometry(), matrix: new THREE.Matrix4().makeScale(1.5, 1.05, 1.3), colour: 0x9d9a92, uvScale: [2, 2] },
      { geometry: boulderGeometry(), matrix: new THREE.Matrix4().makeTranslation(0.95, -0.18, 0.5).multiply(new THREE.Matrix4().makeScale(0.8, 0.6, 0.75)), colour: 0x8d8a83, uvScale: [2, 2] },
      { geometry: boulderGeometry(), matrix: new THREE.Matrix4().makeTranslation(-0.82, -0.24, -0.42).multiply(new THREE.Matrix4().makeScale(0.66, 0.48, 0.6)), colour: 0x95928a, uvScale: [2, 2] },
    ]),
    crystal: null,
  };
}

/** Crossed quads for a grass tuft: two planes at right angles, alpha-tested against a blade texture. */
function tuftGeometry() {
  const plane = new THREE.PlaneGeometry(1, 1, 1, 1);
  plane.translate(0, 0.5, 0);
  const other = plane.clone();
  other.rotateY(Math.PI / 2);
  return welded([
    { geometry: plane, matrix: null, colour: 0xffffff, uvScale: [1, 1] },
    { geometry: other, matrix: null, colour: 0xffffff, uvScale: [1, 1] },
  ]);
}

/* --------------------------------------------------------------------------------------------------- field ---- */


/**
 * The living world. `groundAt(x, z)` answers `{ y, land, slope, tile }` for a point of the map (or `null` off it), and
 * the field turns that into trees, scrub, grass, stones and ore — near the eye, by a rule that never changes.
 */
export function createFoliage({ span, capital = 104_000, groundAt, life = 1 }) {
  const group = new THREE.Group();
  group.name = 'living-world';
  const textures = foliageTextures();
  const clock = clockOf();

  const leafMaterial = swaying(new THREE.MeshStandardMaterial({
    map: textures.leaf, vertexColors: true, roughness: 0.82, metalness: 0.0,
  }), { amount: 0.00026, gust: 1 });
  const barkMaterial = swaying(new THREE.MeshStandardMaterial({
    map: textures.bark, vertexColors: true, roughness: 0.95, metalness: 0.0,
  }), { amount: 0.00016, gust: 0.8 });
  const rockMaterial = new THREE.MeshStandardMaterial({
    map: textures.rock, vertexColors: true, roughness: 0.94, metalness: 0.03, flatShading: true,
  });
  const bladeMaterial = swaying(new THREE.MeshStandardMaterial({
    map: textures.blade, alphaTest: 0.42, side: THREE.DoubleSide, vertexColors: true, roughness: 0.78,
  }), { amount: 0.0009, gust: 1.5 });
  const crystalMaterial = new THREE.MeshStandardMaterial({
    color: 0xffffff, vertexColors: true, roughness: 0.16, metalness: 0.35,
    emissive: new THREE.Color(0x3a2410), emissiveIntensity: 1,
  });
  // The sway reads its clock from the material, so one object is the clock for every plant.
  for (const material of [leafMaterial, barkMaterial, rockMaterial, bladeMaterial]) material.toneMapped = false;
  leafMaterial.userData.swayClock = clock;
  barkMaterial.userData.swayClock = clock;
  bladeMaterial.userData.swayClock = clock;

  const geometry = speciesGeometry();
  const boulder = boulderGeometry();
  const outcrop = outcropGeometry();
  // The crystals are three leaning shards; the material takes its colour per instance.
  outcrop.crystal = welded([0, 1, 2].map((shard) => ({
    geometry: new THREE.ConeGeometry(0.26 - shard * 0.05, 1.7 - shard * 0.34, 5),
    matrix: new THREE.Matrix4().makeTranslation((shard - 1) * 0.36, 0.84 - shard * 0.12, (shard % 2) * 0.3)
      .multiply(new THREE.Matrix4().makeRotationZ((shard - 1) * 0.36)),
    colour: 0xffffff,
  })));
  const tuft = tuftGeometry();

  const POOLS = {
    conifer: [geometry.conifer, leafMaterial, FIELD.trees],
    broadleaf: [geometry.broadleaf, leafMaterial, FIELD.trees],
    palm: [geometry.palm, leafMaterial, 500],
    snag: [geometry.snag, barkMaterial, 800],
    bush: [geometry.bush, leafMaterial, FIELD.bushes],
    boulder: [boulder, rockMaterial, FIELD.boulders],
    oreRock: [outcrop.rock, rockMaterial, FIELD.outcrops],
    oreCrystal: [outcrop.crystal, crystalMaterial, FIELD.outcrops],
    tuft: [tuft, bladeMaterial, FIELD.tufts],
  };
  const pools = {};
  for (const [name, [geometryOfPool, material, capacity]] of Object.entries(POOLS)) {
    const mesh = new THREE.InstancedMesh(geometryOfPool, material, capacity);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.name = `foliage-${name}`;
    mesh.count = 0;
    group.add(mesh);
    pools[name] = { mesh, capacity, used: 0 };
  }

  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();
  const focus = new THREE.Vector3();
  let built = null;
  let drawn = 0;

  /**
   * How likely this square is to hold a species. One function is the world's whole ecology: water and lava hold
   * nothing, a frozen or sandy coast keeps palms and scrub, high ground keeps conifers and snags, and a slope gets
   * stones instead of trees. `wood` is how close the cover is here — a meadow keeps a handful, a wood fills up.
   */
  function densityOf(ground, species, wood) {
    return densityFor(ground, species, life, wood);
  }

  function place(pool, x, z, y, size, spin, colour, tilt = 0) {
    if (pool.used >= pool.capacity) return false;
    dummy.position.set(x, y, z);
    dummy.rotation.set(tilt * 0.14, spin, tilt * 0.8);
    dummy.scale.setScalar(size);
    dummy.updateMatrix();
    pool.mesh.setMatrixAt(pool.used, dummy.matrix);
    if (colour !== null) {
      // The instance colour is a *multiplier* on the species' own albedo, so its channels are read straight into linear
      // space: `setHex` would convert sRGB to linear and square the green away, which is what made a forest black.
      tint.setRGB(((colour >> 16) & 255) / 255, ((colour >> 8) & 255) / 255, (colour & 255) / 255, THREE.LinearSRGBColorSpace);
      pool.mesh.setColorAt(pool.used, tint);
    }
    pool.used += 1;
    return true;
  }

  const inside = (x, z) => Math.abs(x) <= span / 2 && Math.abs(z) <= span / 2;

  /**
   * Walk one layer of the field: the slots of a grid around the eye, skipping so far out that one rebuild stays a few
   * milliseconds, and keeping the pool fair — every slot is offered the same share of its capacity, so the wood fills
   * the whole disc evenly instead of eating the pool in the first corner it walks into.
   */
  function sweep({ cell, radius, capacity, mean, seed }, visit) {
    const from = Math.floor((focus.x - radius) / cell);
    const to = Math.floor((focus.x + radius) / cell);
    const fromZ = Math.floor((focus.z - radius) / cell);
    const toZ = Math.floor((focus.z + radius) / cell);
    const stride = strideFor(radius, cell);
    const columns = Math.floor((to - from) / stride) + 1;
    const rows = Math.floor((toZ - fromZ) / stride) + 1;
    const share = Math.min(1, (capacity * 0.92) / Math.max(1, columns * rows * mean));
    for (let cz = fromZ; cz <= toZ; cz += stride) {
      for (let cx = from; cx <= to; cx += stride) {
        if (hash2(cx, cz, seed) > share) continue;
        const slot = { cx, cz, cell, radius };
        slot.x = (cx + 0.15 + hash2(cx, cz, seed + 3) * 0.7) * cell;
        slot.z = (cz + 0.15 + hash2(cx, cz, seed + 7) * 0.7) * cell;
        if (!inside(slot.x, slot.z)) continue;
        slot.away = Math.hypot(slot.x - focus.x, slot.z - focus.z);
        if (slot.away > radius) continue;
        slot.edge = edgeAt(slot.away, radius);
        if (slot.edge < 0.02) continue;
        slot.ground = groundAt(slot.x, slot.z);
        if (!slot.ground) continue;
        visit(slot);
      }
    }
  }

  /** Refill the pools from the slots within reach of the eye — the whole of the field's work. */
  function rebuild(radius) {
    for (const pool of Object.values(pools)) pool.used = 0;

    // The species' own green, as an albedo: the leaf texture is a bright detail map over it, so these are mid-greens and
    // not the near-blacks a texture times a dark colour used to make.
    const leafPalette = [0xc4d4ae, 0xd8e0c0, 0xb4c8a0, 0xe2e8cc, 0xccd8b0, 0xbfd2a4];

    // The wood: a slot is three and a half metres, so a stand of trees is a place and not a speckle. Each layer stops at
    // its own distance — a tree at a million units is a pixel and a blade of grass at a hundred thousand is nothing.
    sweep({ cell: FIELD.cell, radius: Math.min(radius, FIELD.treeFar), capacity: FIELD.trees, mean: 0.3, seed: 401 },
      ({ cx, cz, x, z, ground, edge, cell }) => {
        // How wooded this square is: the same noise the ground is tinted by, so the wood and its darker floor agree.
        const wood = woodAt(x, z);
        const conifer = densityOf(ground, 'conifer', wood) * edge;
        const broadleaf = densityOf(ground, 'broadleaf', wood) * edge;
        const tree = hash2(cx, cz, 101);
        if (tree < Math.max(conifer, broadleaf)) {
          const species = hash2(cx, cz, 103) < (conifer / Math.max(1e-6, conifer + broadleaf)) ? 'conifer' : 'broadleaf';
          const colour = leafPalette[Math.floor(hash2(cx, cz, 109) * leafPalette.length) % leafPalette.length];
          // The local geometry stands about six units tall, so a tree is a scale of a sixtieth of a capital and not a
          // fifth: at a fifth a tree would be a hundred thousand units — a mountain. One in twenty is an old giant.
          const giant = hash2(cx, cz, 121) < 0.05 ? 1.5 : 1;
          const size = capital * (0.016 + hash2(cx, cz, 107) * 0.019) * giant;
          place(pools[species], x, z, ground.y, size, hash2(cx, cz, 113) * Math.PI * 2, colour,
            (hash2(cx, cz, 127) - 0.5) * 0.5);
          // A tree carries a bush or two, and a wood floor is not lawn.
          if (hash2(cx, cz, 131) < 0.34) {
            place(pools.bush, x + (hash2(cx, cz, 137) - 0.5) * cell * 0.6,
              z + (hash2(cx, cz, 139) - 0.5) * cell * 0.6, ground.y,
              capital * (0.012 + hash2(cx, cz, 149) * 0.01), hash2(cx, cz, 151) * 9, 0xc8d6b0);
          }
        }
        if (hash2(cx, cz, 157) < densityOf(ground, 'palm', wood) * edge) {
          place(pools.palm, x, z, ground.y, capital * 0.021, hash2(cx, cz, 163) * 7, 0xcadcae);
        }
        if (hash2(cx, cz, 167) < densityOf(ground, 'snag', wood) * edge) {
          place(pools.snag, x, z, ground.y, capital * 0.024, hash2(cx, cz, 173) * 7, 0xd8ccbc);
        }
        if (hash2(cx, cz, 179) < densityOf(ground, 'bush', wood) * edge) {
          place(pools.bush, x, z, ground.y, capital * (0.012 + hash2(cx, cz, 181) * 0.012),
            hash2(cx, cz, 191) * 7, 0xc0d0a8);
        }
      });

    // Grass: a finer grid, much closer to the eye, because a blade is only worth drawing where one can be seen. A tuft
    // is a metre tall, so past a hundred thousand units it is a pixel: the ring stops there whatever the pool reaches.
    sweep({
      cell: FIELD.grassCell, radius: Math.min(radius, FIELD.near * 4.5), capacity: FIELD.tufts, mean: 0.34, seed: 61,
    }, ({ cx, cz, x, z, ground, edge }) => {
      if (hash2(cx, cz, 63) > densityOf(ground, 'tuft', woodAt(x, z)) * edge) return;
      place(pools.tuft, x, z, ground.y, capital * (0.007 + hash2(cx, cz, 193) * 0.008),
        hash2(cx, cz, 197) * 40, 0x93b56a);
    });

    // Stones and ore: a coarser grid, which is what makes a formation read as one place and not as gravel.
    sweep({ cell: FIELD.rockCell, radius: Math.min(radius, FIELD.rockFar), capacity: FIELD.boulders, mean: 0.62, seed: 299 },
      ({ cx, cz, x, z, ground, edge }) => {
        const wood = woodAt(x, z);
        if (hash2(cx, cz, 199) < densityOf(ground, 'boulder', wood) * edge * 0.6) {
          // A boulder is one of a group: three or four stones of the same shoulder, which is what a formation looks
          // like from the air rather than gravel sprinkled on a field.
          const size = capital * (0.05 + hash2(cx, cz, 211) * 0.09);
          const stones = 2 + Math.floor(hash2(cx, cz, 213) * 3);
          for (let stone = 0; stone < stones; stone += 1) {
            const spread = FIELD.rockCell * (0.1 + stone * 0.12);
            place(pools.boulder,
              x + (hash2(cx, cz, 233 + stone) - 0.5) * spread,
              z + (hash2(cx, cz, 239 + stone) - 0.5) * spread,
              ground.y, size * (1 - stone * 0.2), hash2(cx, cz, 241 + stone) * 21,
              stone ? 0xc6c8cc : 0xd8dade, (hash2(cx, cz, 251 + stone) - 0.5) * 0.6);
          }
          return;
        }
        // An ore outcrop: a shoulder of stone with a seam of crystals, in a field of them and nowhere else.
        const rich = formationAt(x, z) > 0.56 ? 1 : 0.06;
        if (hash2(cx, cz, 257) < densityOf(ground, 'ore', wood) * rich * edge) {
          const size = capital * (0.07 + hash2(cx, cz, 263) * 0.045);
          const spin = hash2(cx, cz, 269) * Math.PI * 2;
          place(pools.oreRock, x, z, ground.y, size, spin, null);
          const ore = [0xffb347, 0x7fd4ff, 0xff7f9c, 0xb6ff8f][Math.floor(hash2(cx, cz, 271) * 4) % 4];
          place(pools.oreCrystal, x, z, ground.y, size, spin, ore);
        }
      });

    for (const pool of Object.values(pools)) {
      pool.mesh.count = pool.used;
      pool.mesh.instanceMatrix.needsUpdate = true;
      if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
    }
    drawn = Object.values(pools).reduce((sum, pool) => sum + pool.used, 0);
    built = { x: focus.x, z: focus.z, radius };
  }
  /** Is the view far enough from where the pool was built that it has to move? */
  function stale(radius) {
    if (!built) return true;
    const moved = Math.hypot(focus.x - built.x, focus.z - built.z);
    return moved > radius * 0.08 || Math.abs(radius - built.radius) > radius * 0.15;
  }

  return {
    group,
    /**
     * Called every frame: wind the clock, and rebuild the pool when the eye has moved far enough. `eye` and `target` are
     * the camera's own vectors; what the field follows is the ground under the target, not the lens.
     */
    update(eye, target, elapsed = 0) {
      clock.value = elapsed;
      focus.set(target?.x ?? 0, 0, target?.z ?? 0);
      const distance = eye && target ? eye.distanceTo(target) : FIELD.near;
      const radius = clamp(distance * FIELD.reach, FIELD.near, FIELD.far);
      if (stale(radius)) rebuild(radius);
      return drawn;
    },
    /** What is in the pool, for the console and the tests. */
    stats() {
      return {
        radius: Math.round(built?.radius ?? 0),
        ...Object.fromEntries(Object.entries(pools).map(([name, pool]) => [name, pool.used])),
      };
    },
    get drawn() { return drawn; },
    dispose() {
      for (const pool of Object.values(pools)) {
        pool.mesh.geometry.dispose();
        pool.mesh.dispose();
        group.remove(pool.mesh);
      }
    },
  };
}


