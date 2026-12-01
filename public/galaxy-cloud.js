/**
 * The cloud a galaxy is made of, for the star map.
 *
 * The owner's ask (2026-12-01): the worlds sit *inside* the galaxy, "slightly enshrouded in
 * galaxy cloud — nebula-like but as realistic as possible, compare with some universe
 * pictures". A photograph of a galaxy reads as three things at once, and this file builds
 * them in that order:
 *
 * 1. **Gas** — broad, faint, and mostly cold: blue-white reflection nebulae, violet where it
 *    thins, with a few magenta H II regions and one or two teal O III knots. Drawn with the
 *    sector's own fractal-noise shader (`nebula-art.js`), at a whisper of its density,
 *    because this gas is seen from outside and from far away.
 * 2. **Light** — a handful of bright knots where stars are being born, additive and small,
 *    which is what makes a field of dust look lit instead of painted.
 * 3. **Dust** — the part everyone forgets: real galaxies are read by what is *missing* from
 *    them. Long, dark, brown-black lanes cross the light, blended normally so they take light
 *    away rather than add it. Without these the map is a fog; with them it is a galaxy.
 *
 * Everything is seeded from the map's own seed, so one galaxy is one sky and two galaxies
 * are two skies. Nothing here is drawn from the game state — the cloud is weather, not rules.
 */

import * as THREE from 'three';
import { createNebulaBankField } from './nebula-art.js';

/**
 * Nebula colours, in the order a real disc shows them: reflection blue first because it is
 * most of what an optical photograph catches, then the hydrogen-alpha pink of a star-forming
 * region, then the teal of doubly ionised oxygen, and last the warm gold of dust lit from
 * inside.
 */
const GALAXY_PALETTES = Object.freeze([
  [0x070c18, 0x1f3a63, 0x8fb8ff],
  [0x120810, 0x51182f, 0xff7f9e],
  [0x05100f, 0x0f4a4c, 0x74e6d6],
  [0x100c06, 0x4f3616, 0xffc489],
]);

/** Where the stars are thickest there is no gas left cold: the bulge glows like a lamp. */
const CORE_PALETTE = Object.freeze([0x1a1408, 0x8f6b35, 0xfff2d8]);

const DUST_TINT = 0x0a0b12;

/** A small deterministic stream, so a galaxy's weather is the seed's weather. */
function seeded(seed) {
  let state = ((Number(seed) || 1) * 2654435761) >>> 0 || 88172645;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

/** A soft round wash with a few knots and holes: cloud is weather, not a clean disc. */
function glowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const wash = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  wash.addColorStop(0, 'rgba(255,255,255,0.82)');
  wash.addColorStop(0.4, 'rgba(255,255,255,0.3)');
  wash.addColorStop(0.76, 'rgba(255,255,255,0.09)');
  wash.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = wash;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

/**
 * A dust lane: a long soft bar, ragged along its length and with brighter gaps cut through
 * it, so it crosses the gas in strands rather than as a clean smudge.
 */
function laneTexture(random) {
  const width = 256;
  const height = 128;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  // Along the bar: brightest in the middle, faded at both ends, so a lane has a beginning
  // and an end instead of stopping on a straight edge.
  for (let x = 0; x < width; x += 1) {
    const along = 1 - Math.abs((x / (width - 1)) * 2 - 1);
    const wobble = 0.72 + 0.28 * Math.sin(x * 0.11) * Math.cos(x * 0.037);
    const density = Math.pow(along, 1.4) * wobble;
    if (density <= 0.01) continue;
    const band = ctx.createLinearGradient(0, 0, 0, height);
    band.addColorStop(0, 'rgba(255,255,255,0)');
    band.addColorStop(0.5, `rgba(255,255,255,${(density * 0.9).toFixed(3)})`);
    band.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = band;
    ctx.fillRect(x, 0, 1, height);
  }
  // Ragged edges: bite a few gaps out of the lane so it is dust, not a painted stripe.
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 18; i += 1) {
    const x = width * (0.08 + random() * 0.84);
    const y = height * random();
    const r = height * (0.08 + random() * 0.3);
    const gap = ctx.createRadialGradient(x, y, 0, x, y, r);
    gap.addColorStop(0, `rgba(0,0,0,${(0.4 + random() * 0.6).toFixed(2)})`);
    gap.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = gap;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.globalCompositeOperation = 'source-over';
  return canvas;
}

const textureOf = (canvas) => {
  const texture = new THREE.CanvasTexture(canvas);
  texture.needsUpdate = true;
  return texture;
};

/**
 * Build one galaxy's cloud.
 *
 * `systems` is used only to hang a few small banks at the shoulder of every fourth world —
 * that is what puts a planet *inside* the weather instead of in front of it — and never to
 * change a rule: no bank here is a body, a blackout or an obstacle.
 */
export function createGalaxyCloud({ seed = 1, systems = [], radius = 1_080 } = {}) {
  const random = seeded(seed);
  const group = new THREE.Group();
  group.name = 'galaxy-cloud';

  const glow = textureOf(glowTexture());
  const lane = textureOf(laneTexture(random));

  // --- 1. the gas -----------------------------------------------------------------------
  // Three tiers, because a galaxy's gas is three sizes at once: broad faint sheets the whole
  // disc lies in, the arms' own banks, and small bright patches — which are the only part
  // that gives a photograph its texture. Gas gathers along two arms rather than lying in a
  // uniform haze, so the disc reads as structure without a ruler-drawn spiral.
  const banks = [];
  const armBase = random() * Math.PI * 2;
  const armOf = (index) => armBase + (index % 2) * Math.PI + (random() - 0.5) * 0.9;

  // The sheets: almost nothing on their own, everything together.
  for (let index = 0; index < 3; index += 1) {
    const angle = armBase + index * 2.1;
    banks.push({
      id: `sheet-${index}`,
      x: Math.cos(angle) * radius * 0.4,
      y: (random() - 0.5) * radius * 0.1,
      z: Math.sin(angle) * radius * 0.4,
      r: radius * (0.62 + random() * 0.22),
      opacity: 0.16,
    });
  }
  // The arms.
  for (let index = 0; index < 10; index += 1) {
    const angle = armOf(index);
    const distance = radius * (0.24 + random() * 0.95);
    banks.push({
      id: `arm-${index}`,
      x: Math.cos(angle) * distance,
      y: (random() - 0.5) * radius * 0.14,
      z: Math.sin(angle) * distance,
      r: radius * (0.2 + random() * 0.24),
      opacity: 0.34 + random() * 0.12,
    });
  }
  // The bright patches: small, dense, and the reason the field has texture at all.
  for (let index = 0; index < 16; index += 1) {
    const angle = armOf(index);
    const distance = radius * (0.3 + random() * 0.95);
    banks.push({
      id: `patch-${index}`,
      x: Math.cos(angle) * distance,
      y: (random() - 0.5) * radius * 0.12,
      z: Math.sin(angle) * distance,
      r: radius * (0.08 + random() * 0.11),
      opacity: 0.5 + random() * 0.2,
      palette: GALAXY_PALETTES[index % 3],
    });
  }
  // The bulge: three overlapping banks at the middle, warm and thicker than the arms, which is
  // what a photograph shows as one bright core rather than a hole between the arms.
  for (let index = 0; index < 3; index += 1) {
    banks.push({
      id: `core-${index}`,
      x: (random() - 0.5) * radius * 0.14,
      y: (random() - 0.5) * radius * 0.05,
      z: (random() - 0.5) * radius * 0.14,
      r: radius * (0.24 + random() * 0.12),
      opacity: 0.42,
      palette: CORE_PALETTE,
    });
  }
  // A world here and there sits at the shoulder of a bank, so the map reads as a galaxy the
  // planets are *in*: never on the world (that would wash it out), always within a cloud's rim.
  systems.forEach((system, index) => {
    if (index % 4 !== 0) return;
    const angle = random() * Math.PI * 2;
    const apart = radius * (0.14 + random() * 0.12);
    banks.push({
      id: `shroud-${system.id ?? index}`,
      x: system.x + Math.cos(angle) * apart,
      y: system.y + (random() - 0.5) * radius * 0.06,
      z: system.z + Math.sin(angle) * apart,
      r: radius * (0.12 + random() * 0.1),
      opacity: 0.3,
    });
  });

  const gas = createNebulaBankField(banks, { palettes: GALAXY_PALETTES, opacity: 0.35 });
  group.add(gas.group);

  // --- 2. the light ---------------------------------------------------------------------
  // Bright knots: a few small additive sparks on the arms, the star-forming regions a
  // photograph shows as white-hot points inside a nebula. They are what makes the gas read
  // as lit from within rather than as a tint.
  const knots = [];
  for (let index = 0; index < 12; index += 1) {
    const angle = armOf(index);
    const distance = radius * (0.26 + random() * 1.0);
    const material = new THREE.SpriteMaterial({
      map: glow,
      color: index % 3 === 0 ? 0xffe0c6 : 0xdce8ff,
      transparent: true,
      opacity: 0.3 + random() * 0.25,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.set(Math.cos(angle) * distance, (random() - 0.5) * radius * 0.1, Math.sin(angle) * distance);
    const scale = radius * (0.04 + random() * 0.07);
    sprite.scale.set(scale, scale, 1);
    sprite.userData.pulse = random() * Math.PI * 2;
    sprite.userData.base = material.opacity;
    group.add(sprite);
    knots.push(sprite);
  }

  // --- 3. the dust ----------------------------------------------------------------------
  // Normal blending, near-black, long: the lanes that cross a galaxy's light. Drawn a little
  // above the disc so they are not all edge-on, and never so thick that a world is hidden.
  const dust = [];
  for (let index = 0; index < 8; index += 1) {
    const angle = armBase + random() * Math.PI * 2;
    const distance = radius * (0.18 + random() * 0.9);
    const material = new THREE.SpriteMaterial({
      map: lane,
      color: DUST_TINT,
      transparent: true,
      opacity: 0.2 + random() * 0.16,
      blending: THREE.NormalBlending,
      depthWrite: false,
    });
    const sprite = new THREE.Sprite(material);
    sprite.position.set(Math.cos(angle) * distance, (random() - 0.5) * radius * 0.1, Math.sin(angle) * distance);
    const length = radius * (0.5 + random() * 0.6);
    sprite.scale.set(length, length * (0.16 + random() * 0.12), 1);
    sprite.material.rotation = random() * Math.PI;
    sprite.userData.pulse = random() * Math.PI * 2;
    sprite.userData.base = material.opacity;
    group.add(sprite);
    dust.push(sprite);
  }

  return {
    group,
    /** The banks' sheets drift; the knots breathe. Dust does not move: lanes are structure. */
    update(dt, camera) {
      gas.update(dt, camera);
      for (const sprite of knots) {
        sprite.material.opacity = sprite.userData.base * (0.82 + 0.18 * Math.sin(camera ? performance.now() * 0.0002 + sprite.userData.pulse : 0));
      }
    },
    dispose() {
      gas.dispose();
      glow.dispose();
      lane.dispose();
      for (const sprite of [...knots, ...dust]) sprite.material.dispose();
      group.clear();
    },
  };
}
