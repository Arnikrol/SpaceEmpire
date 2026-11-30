/**
 * The rock's maps, computed off the main thread.
 *
 * `computeRockMaps()` is 775 ms of pure arithmetic on a 512x512 grid and it does not
 * need a frame, a canvas or the scene — so it runs here, and the arena awaits it while
 * the loader badge is still up. The result is transferred, not copied: three
 * Uint8ClampedArrays and the albedo's linear average, byte-identical to the in-page
 * fallback because it is the same function (`rock-maps.js`).
 */
import { computeRockMaps } from './rock-maps.js';

self.onmessage = () => {
  const maps = computeRockMaps();
  self.postMessage(maps, [maps.albedo.buffer, maps.normal.buffer, maps.roughness.buffer]);
};
