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
export function fitModel(source, length) {
  if (!source) return null;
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
 * art, `scale` multiplies the fitted size, `lift` raises it, and `axis: 'longest'` fits by the longest
 * axis instead of the footprint. `pitch` is applied first, so a model authored lying down is measured
 * as it will be drawn.
 */
export function fitTerrain(source, size, {
  pitchDeg = 0, yaw = 0, scale = 1, lift = 0, axis = 'footprint',
} = {}) {
  if (!source) return null;
  const art = source.clone(true);
  if (pitchDeg) art.rotation.x = (pitchDeg * Math.PI) / 180;
  if (yaw) art.rotation.y = yaw;
  if (pitchDeg || yaw) art.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(art);
  const width = box.max.x - box.min.x;
  const depth = box.max.z - box.min.z;
  const extent = axis === 'longest' ? Math.max(width, box.max.y - box.min.y, depth) : Math.max(width, depth);
  const fitted = (Number(size) || 1) / (extent || 1);
  const finalScale = fitted * (Number(scale) || 1);
  art.scale.setScalar(finalScale);
  const middle = box.getCenter(new THREE.Vector3());
  // The art scales about its own origin, so the fitted box's centre and floor scale with it.
  art.position.set(-middle.x * finalScale, -box.min.y * finalScale + (Number(lift) || 0), -middle.z * finalScale);
  const wrapper = new THREE.Group();
  wrapper.add(art);
  return wrapper;
}
