/**
 * The rock's three maps, as pixels — no three.js, no DOM, no canvas.
 *
 * This is the noise and the craters that used to live inside `asteroid-visuals.js`,
 * lifted out for one reason: **it is the most expensive thing the arena does at boot
 * and none of it needs a frame.** Measured on the live page, one call is **775 ms**
 * of blocked main thread — the first second of a match ran at 17 fps and the relay's
 * first tick stalled 795 ms behind it. The same pixels, computed in a worker
 * (`rock-maps-worker.js`), cost the page nothing.
 *
 * Pure on purpose: typed arrays in, typed arrays out, so the worker and the in-page
 * fallback produce byte-identical maps and the tests can call it in node.
 *
 * The three maps: height is fBm + craters; the normal map is its central gradient,
 * wrapped at the edges; roughness rides the same grain. The textures are periodic, so
 * albedo/normal/roughness tile around a sphere without a visible seam.
 */
export const TEXTURE_SIZE = 512;

function hash2(x, y, seed) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 69069);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Value noise on a wrapping lattice, so the generated maps tile. */
function periodicNoise(x, y, period, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const wrap = (n) => ((n % period) + period) % period;
  const a = hash2(wrap(xi), wrap(yi), seed);
  const b = hash2(wrap(xi + 1), wrap(yi), seed);
  const c = hash2(wrap(xi), wrap(yi + 1), seed);
  const d = hash2(wrap(xi + 1), wrap(yi + 1), seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

/**
 * Periodic fBm, shared with the planets: a texture that tiles in u wraps around a
 * sphere without a seam.
 */
export function periodicFbm(u, v, baseFrequency, octaves, seed) {
  let sum = 0;
  let amplitude = 0.55;
  let frequency = baseFrequency;
  let total = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += amplitude * periodicNoise(u * frequency, v * frequency, frequency, seed + octave * 17);
    total += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / total;
}

/**
 * The three 512² maps and the albedo's own linear average.
 *
 * `average` is the mean of the albedo in **linear** light, and it exists because a
 * rock drawn as a 2D impostor must be as dark as the rock the mesh shows (ADR-0126):
 * tinting a sprite with the instance colour alone makes every far rock a white star.
 */
export function computeRockMaps() {
  const size = TEXTURE_SIZE;
  const height = new Float32Array(size * size);
  const albedo = new Uint8ClampedArray(size * size * 4);
  const roughness = new Uint8ClampedArray(size * size * 4);
  let seed = 0x9e3779b9;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const craters = [];
  for (let i = 0; i < 64; i += 1) {
    craters.push({
      x: random() * size,
      y: random() * size,
      radius: 3 + random() * 20,
      depth: 0.36 + random() * 0.4,
    });
  }

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const v = y / size;
      let h = periodicFbm(u, v, 5, 5, 11) * 0.46
        + periodicFbm(u, v, 14, 4, 37) * 0.28
        + periodicFbm(u, v, 46, 3, 71) * 0.18
        + periodicFbm(u, v, 140, 2, 401) * 0.08;
      let craterDark = 0;
      let craterRim = 0;
      for (const crater of craters) {
        let dx = Math.abs(x - crater.x);
        let dy = Math.abs(y - crater.y);
        dx = Math.min(dx, size - dx);
        dy = Math.min(dy, size - dy);
        const distance = Math.hypot(dx, dy) / crater.radius;
        if (distance > 1.45) continue;
        if (distance < 1) {
          const bowl = (distance * distance - 1) * 0.4 * crater.depth;
          h += bowl;
          craterDark = Math.max(craterDark, (1 - distance) * 0.34 * crater.depth);
        }
        const rim = Math.exp(-(((distance - 1.04) / 0.12) ** 2)) * 0.13 * crater.depth;
        h += rim;
        craterRim = Math.max(craterRim, rim * 1.2);
      }
      height[y * size + x] = h;

      const patch = periodicFbm(u, v, 2.6, 4, 307);
      const grit = periodicFbm(u, v, 110, 2, 101);
      const speck = periodicFbm(u, v, 260, 1, 503) > 0.74 ? 0.05 : 0;
      const basalt = Math.max(0, Math.min(1, (periodicFbm(u, v, 5.5, 4, 701) - 0.48) * 3.4));
      // Dark rock, hard light (owner, 2026-11-29: "like in real space"). Real asteroid
      // albedo runs 0.05–0.25 in linear light, which is far darker than the clay-grey
      // this used to be; the game keeps a little of it back so a rock still reads
      // against the sky, but the spread is wide so a field is a range of greys, not one
      // tone. The craters darken far more than the flat ground, which is most of what
      // makes a surface look like a surface.
      const shade = Math.max(0.03, 0.1 + patch * 0.2 + h * 0.2 + grit * 0.08 + speck - craterDark + craterRim)
        * (1 - basalt * 0.34);
      const warm = periodicFbm(u, v, 3, 3, 211) - 0.5;
      const vein = Math.max(0, periodicFbm(u, v, 7, 3, 809) - 0.63) * 2.2;
      const r = Math.min(255, 255 * shade * (1.08 + warm * 0.2 + vein * 0.22));
      const g = Math.min(255, 255 * shade * (0.9 + warm * 0.08 + vein * 0.06));
      const b = Math.min(255, 255 * shade * (0.74 - warm * 0.05 + vein * 0.01));
      const offset = (y * size + x) * 4;
      albedo[offset] = r;
      albedo[offset + 1] = g;
      albedo[offset + 2] = b;
      albedo[offset + 3] = 255;

      const rough = Math.max(0, Math.min(255, 255 * (0.94 + grit * 0.06 + craterDark * 0.06)));
      roughness[offset] = rough;
      roughness[offset + 1] = rough;
      roughness[offset + 2] = rough;
      roughness[offset + 3] = 255;
    }
  }

  const normal = new Uint8ClampedArray(size * size * 4);
  const strength = 7.5;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const left = height[y * size + ((x - 1 + size) % size)];
      const right = height[y * size + ((x + 1) % size)];
      const up = height[((y - 1 + size) % size) * size + x];
      const down = height[((y + 1) % size) * size + x];
      const nx = (left - right) * strength;
      const ny = (down - up) * strength;
      const length = Math.hypot(nx, ny, 1);
      const offset = (y * size + x) * 4;
      normal[offset] = ((nx / length) * 0.5 + 0.5) * 255;
      normal[offset + 1] = ((ny / length) * 0.5 + 0.5) * 255;
      normal[offset + 2] = ((1 / length) * 0.5 + 0.5) * 255;
      normal[offset + 3] = 255;
    }
  }

  const average = [0, 0, 0];
  for (let offset = 0; offset < albedo.length; offset += 4) {
    average[0] += albedo[offset];
    average[1] += albedo[offset + 1];
    average[2] += albedo[offset + 2];
  }
  const pixels = albedo.length / 4;
  const linear = (channel) => {
    const srgb = channel / pixels / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return { size, albedo, normal, roughness, average: average.map(linear) };
}

/**
 * The maps computed in a worker, with a synchronous fallback for a page that has no
 * workers (or a test): identical bytes either way, because it is the same function.
 */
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
