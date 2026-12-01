/**
 * Loading and normalising downloaded models.
 *
 * A `.glb` from Sketchfab carries its author's units: one ship is 6 centimetres long and
 * the next is eleven kilometres. Rather than tune a scale per file, every model is
 * measured on load and scaled so its **longest axis** matches the length the game wants,
 * then centred on its own origin. Anything the author did with units or offsets is
 * corrected once, here.
 */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';

const loader = new GLTFLoader();
// Most of the hull art is Draco-compressed (the Battleships fleet), so the decoder comes from
// the same CDN pin three itself is loaded from — no build step, one more request.
const draco = new DRACOLoader();
draco.setDecoderPath('https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/');
loader.setDRACOLoader(draco);

export function loadModel(url) {
  return new Promise((resolve) => {
    loader.load(url, (gltf) => resolve(gltf.scene), undefined, () => resolve(null));
  });
}

/** A clone scaled and centred to `length` along its longest axis, ready to place. */
export function fitModel(source, length) {  if (!source) return null;
  const art = source.clone(true);
  const box = new THREE.Box3().setFromObject(art);
  const size = box.getSize(new THREE.Vector3());
  const longest = Math.max(size.x, size.y, size.z) || 1;
  const scale = (Number(length) || 1) / longest;
  art.scale.setScalar(scale);

  const centre = box.getCenter(new THREE.Vector3());
  art.position.sub(centre.multiplyScalar(scale));

  const wrapper = new THREE.Group();
  wrapper.add(art);
  return wrapper;
}

/** How long a model is drawn, from its longest axis, before it is fitted. */
export function modelExtent(source) {
  if (!source) return 0;
  const box = new THREE.Box3().setFromObject(source);
  const size = box.getSize(new THREE.Vector3());
  return Math.max(size.x, size.y, size.z);
}

/**
 * A terrain fitted to a square of ground: scaled by its **footprint** (not its longest axis, which
 * for a mountain range is the diagonal) and dropped so its lowest point sits on `y = 0`.
 *
 * The options are the workbench's vocabulary (`terrain-overrides.js`): `pitchDeg` and `yaw` turn the
 * art, `scale` multiplies the fitted size, `squash` multiplies the *height* alone, `lift` raises it,
 * `axis: 'longest'` fits by the longest axis instead of the footprint, and `tile` repeats the model
 * edge to edge in x and z — a ground authored as a wide strip is copied alongside itself until it
 * covers as much country as the square ones (the owner, 2026-12-01: *"copy paste the existing fragment
 * and connect them untill it reaches size of other maps"*). Copies share geometry and material, so a
 * tiled ground costs draw calls, not memory.
 */
export function fitTerrain(source, size, {
  pitchDeg = 0, yaw = 0, scale = 1, squash = 1, lift = 0, axis = 'footprint', tile = [1, 1], tileOverlap = 0.15, pieces = null,
} = {}) {
  if (!source) return null;
  const art = source.clone(true);
  if (pitchDeg) art.rotation.x = (pitchDeg * Math.PI) / 180;
  if (yaw) art.rotation.y = yaw;
  if (pitchDeg || yaw) art.updateMatrixWorld(true);
  const block = new THREE.Group();
  block.add(art);
  /** One material twin per original, so a mirrored copy is not drawn inside-out. */
  const twins = new Map();
  const mirrorSafe = (copy) => {
    copy.traverse((node) => {
      if (!node.isMesh || !node.material) return;
      const swap = (material) => {
        if (!material) return material;
        if (!twins.has(material)) {
          const twin = material.clone();
          twin.side = THREE.DoubleSide;
          twins.set(material, twin);
        }
        return twins.get(material);
      };
      node.material = Array.isArray(node.material) ? node.material.map(swap) : swap(node.material);
    });
  };
  const own = new THREE.Box3().setFromObject(art);
  const width = own.max.x - own.min.x;
  const depth = own.max.z - own.min.z;
  // A hand-placed layout (`pieces`, the map editor's own row) wins over the automatic grid: each piece
  // is the ground again, placed at `u` widths and `v` depths from the first, turned and mirrored as
  // the captain arranged it.
  if (Array.isArray(pieces) && pieces.length) {
    for (const [index, piece] of pieces.entries()) {
      if (!index) continue;
      const copy = art.clone(true);
      const turn = ((Number(piece?.yaw) || 0) * Math.PI) / 180;
      if (turn) copy.rotation.y = turn;
      if (piece?.mirrorX) copy.scale.x *= -1;
      if (piece?.mirrorZ) copy.scale.z *= -1;
      copy.position.x = (Number(piece?.u) || 0) * width;
      copy.position.z = (Number(piece?.v) || 0) * depth;
      if (piece?.mirrorX || piece?.mirrorZ) mirrorSafe(copy);
      block.add(copy);
    }
  } else if (tile[0] > 1 || tile[1] > 1) {
    const tileX = Math.max(1, Math.round(Number(tile[0]) || 1));
    const tileZ = Math.max(1, Math.round(Number(tile[1]) || 1));
    const stepX = width * (1 - Math.min(0.4, Math.max(0, Number(tileOverlap) || 0)));
    const stepZ = depth * (1 - Math.min(0.4, Math.max(0, Number(tileOverlap) || 0)));
    // A few per cent of overlap buries each copy's own raised rim under its neighbour's ground, and
    // alternate copies are **mirrored** about the seam they share, so the ground either side of it has
    // the same heights: a copy-pasted ground joins without a cliff.
    for (let ix = 0; ix < tileX; ix += 1) {
      for (let iz = 0; iz < tileZ; iz += 1) {
        if (!ix && !iz) continue;
        const copy = art.clone(true);
        const flipX = ix % 2 === 1;
        const flipZ = iz % 2 === 1;
        if (flipX) copy.scale.x *= -1;
        if (flipZ) copy.scale.z *= -1;
        copy.position.x = flipX ? own.min.x + ix * stepX + own.max.x : own.min.x + ix * stepX - own.min.x;
        copy.position.z = flipZ ? own.min.z + iz * stepZ + own.max.z : own.min.z + iz * stepZ - own.min.z;
        if (flipX || flipZ) mirrorSafe(copy);
        block.add(copy);
      }
    }
  }
  const box = new THREE.Box3().setFromObject(block);
  const spanX = box.max.x - box.min.x;
  const spanZ = box.max.z - box.min.z;
  const extent = axis === 'longest' ? Math.max(spanX, box.max.y - box.min.y, spanZ) : Math.max(spanX, spanZ);
  const fitted = (Number(size) || 1) / (extent || 1);
  const finalScale = fitted * (Number(scale) || 1);
  const rise = finalScale * (Number(squash) || 1);
  block.scale.set(finalScale, rise, finalScale);
  const middle = box.getCenter(new THREE.Vector3());
  // The block scales about its own origin, so the fitted box's centre and floor scale with it.
  block.position.set(-middle.x * finalScale, -box.min.y * rise + (Number(lift) || 0), -middle.z * finalScale);
  const wrapper = new THREE.Group();
  wrapper.add(block);
  return wrapper;
}

/**
 * A tiled grain for a ground that has grown much bigger than its texture.
 *
 * A downloaded terrain carries one colour map for the whole model. Stretch that model over three
 * hundred thousand units (the map is fifty times its first pass) and every texel covers fifty times
 * the ground, so at a captain's distance the surface is a smear. This adds a small noise tile,
 * repeated every `tile` units, multiplied into the diffuse — cheap, and enough to read as ground
 * again at any zoom. The tile is generated here, so there is nothing to download.
 */
let detailTexture = null;
function groundDetail() {
  if (detailTexture) return detailTexture;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  const hash = (x, y) => {
    let h = Math.imul(x * 374761393 + y * 668265263, 1274126177);
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const smooth = (t) => t * t * (3 - 2 * t);
  const lattice = (x, y) => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const tx = smooth(x - xi);
    const ty = smooth(y - yi);
    const a = hash(xi & 255, yi & 255);
    const b = hash((xi + 1) & 255, yi & 255);
    const c = hash(xi & 255, (yi + 1) & 255);
    const d = hash((xi + 1) & 255, (yi + 1) & 255);
    return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
  };
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      // Four octaves on a wrapping lattice, so the tile is seamless.
      let value = 0;
      let amp = 0.55;
      let freq = 4;
      for (let octave = 0; octave < 4; octave += 1) {
        value += lattice((x / size) * freq, (y / size) * freq) * amp;
        amp *= 0.5;
        freq *= 2;
      }
      const grey = Math.round(255 * Math.min(1, value / 1.02));
      const index = (y * size + x) * 4;
      image.data[index] = grey;
      image.data[index + 1] = grey;
      image.data[index + 2] = grey;
      image.data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  detailTexture = new THREE.CanvasTexture(canvas);
  detailTexture.wrapS = THREE.RepeatWrapping;
  detailTexture.wrapT = THREE.RepeatWrapping;
  detailTexture.colorSpace = THREE.NoColorSpace;
  detailTexture.anisotropy = 4;
  return detailTexture;
}

/**
 * Multiply a mesh range's own colour by the tiled grain. `tiles` is how often the tile repeats across
 * the model's UV space; a ground fitted to `size` units wants roughly one tile every 1 500 units.
 */
export function applyGroundDetail(art, { tiles = 200, strength = 0.22 } = {}) {
  if (!art) return art;
  const map = groundDetail();
  art.traverse((node) => {
    if (!node.isMesh) return;
    const materials = Array.isArray(node.material) ? node.material : [node.material];
    for (const material of materials) {
      if (!material?.map || material.userData.groundDetail) continue;
      material.userData.groundDetail = true;
      material.onBeforeCompile = (shader) => {
        shader.uniforms.detailMap = { value: map };
        shader.uniforms.detailTiles = { value: tiles };
        shader.uniforms.detailStrength = { value: strength };
        shader.fragmentShader = shader.fragmentShader
          .replace('void main() {', 'uniform sampler2D detailMap;\nuniform float detailTiles;\nuniform float detailStrength;\nvoid main() {')
          .replace('#include <map_fragment>', '#include <map_fragment>\n  float grain = texture2D(detailMap, vMapUv * detailTiles).r;\n  diffuseColor.rgb *= 1.0 - detailStrength + grain * detailStrength * 2.0;');
      };
      material.needsUpdate = true;
    }
  });
  return art;
}




