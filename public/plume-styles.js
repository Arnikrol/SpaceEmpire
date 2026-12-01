/**
 * Three photoreal rocket plumes, and the one shader that draws them.
 *
 * Ported from the Battleships arena (`starship-tactics/public/plume-styles.js`, ADR-0155), because
 * the owner asked SpaceEmpire to *"use the flame animation from battleships"* (2026-12-01): the
 * same geometry, the same anchors and the same `plume-thrust.js` throttle curve — and now the
 * flame that **moves**, licks travelling aft on the clock and shock diamonds standing in the gas.
 *
 * The shipped flame was the Starfury's painted art (ADR-0155): two crossed fins and a
 * hot centre card, textured, normal-blended. It answers the throttle through
 * `plume-thrust.js`, and **that contract does not change here** — every style is drawn
 * on the same geometry, at the same anchor, scaled by the same curve. A style is a
 * *look*, not a mechanic. `?plume=art` brings the painted flame back.
 *
 * Each style is a real engine's exhaust, not a colour filter:
 *
 * - `merlin` — kerolox, Merlin 1D on the Falcon 9. **Blue**, at the owner's word (2026-11-25): a
 *   white-blue heart into vivid azure with a deep navy tip, dense gas and the standing
 *   **Mach diamonds** a sea-level kerolox plume shows just aft of the nozzle. The engine and
 *   its numbers are unchanged — this is the same flame with its temperature ramp recoloured,
 *   and the orange it shipped with is one edit away (`#ffd166` / `#ff8a1e` / `#4a1d08`).
 * - `rs25` — hydrolox, the RS-25 on the Shuttle and SLS. Nearly colourless: a white
 *   heart with a pale blue body and a violet fringe, faint and clean, with almost no
 *   soot — the engine that is famously hard to see in daylight.
 * - `raptor` — methalox, Raptor on Starship. A white core into blue-violet, translucent,
 *   with strong shock diamonds and a violet halo.
 *
 * The shader computes the cone from the art's own UVs (x 0 at the bell, 1 at the tip;
 * |2y − 1| across the fin, radial on the hot centre card), so it needs no texture: a
 * temperature gradient, a soft edge, an axial turbulence that licks with the clock and one
 * finer octave for grain, and diamond bands. Additive blending under the arena's bloom is
 * what makes gas read as light.
 *
 * **This is the first revision, restored.** The owner picked these three looks when they
 * were first shown (2026-11-25) and asked for them back after a day of tuning — the finer
 * octaves, the streamwise filaments and the painted-map hybrid of the later passes are
 * gone, because each one traded the flame he approved for detail he did not ask to see.
 * What stays is what he asked for explicitly: the blue kerolox as the shipped default, and the
 * 80 % smaller size wobble (`PLUME_WOBBLE` in the arena), which is a mechanic, not a look.
 */
const VERTEX = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const FRAGMENT = `
uniform float uTime;
uniform float uThrust;
uniform float uOpacity;
uniform vec3 uCore;
uniform vec3 uMid;
uniform vec3 uTip;
uniform float uAlpha;
uniform float uCoreBoost;
uniform float uDiamond;
uniform float uDiamondFreq;
uniform float uGrain;
uniform float uSoot;
uniform float uPart;
varying vec2 vUv;

void main() {
  // The art's own UVs are the flame's coordinates: x is the axis, 0 at the bell and 1
  // at the tip, and y runs across the fin. Reading them (not the vertex position) keeps
  // the gradient intact on the flat two-triangle strips and survives any bell scale.
  float ax = clamp(vUv.x, 0.0, 1.0);
  // The fins are ribbons: across is the distance from the ribbon's centre line. The hot
  // centre card is one disc, so it takes the radial distance from its middle instead.
  float finAcross = abs(vUv.y * 2.0 - 1.0);
  float discAcross = length(vUv * 2.0 - 1.0);
  float r = mix(finAcross, discAcross, uPart);
  // The silhouette is where "blurry" lives: a 68 %-wide ramp from the fin's centre line to
  // its edge has no readable border at any resolution. The gas now holds full density to 62 %
  // and lets go of it by the edge — a 38 % rim — and the heart is cut tighter for the same
  // reason. Measured on a 450x345 crop of the editor, the 25 %->75 % edge ramp narrowed from
  // 4.09 to 3.21 px (-21 %). A tighter rim than this (1.0 -> 0.78) measured 3.16 px: no gain,
  // and the flame reads fatter, so 0.62 is where the sharpness stops paying.
  float body = smoothstep(1.0, 0.62, r);
  float core = smoothstep(0.46, 0.08, r);
  // A flame is not a still image: the licks travel aft, faster than the hull.
  float lick = 0.78 + 0.16 * sin(ax * 24.0 - uTime * 11.0 + sin(r * 9.0 + uTime * 5.0) * 1.4)
                    + 0.05 * sin(ax * 83.0 - uTime * 37.0 + r * 21.0);
  lick = mix(lick, 1.0, uGrain * 0.5);
  // Standing shock diamonds, brightest on the axis just aft of the nozzle.
  float diamond = pow(max(0.0, cos(ax * uDiamondFreq * 3.14159265 + 0.7)), 12.0);
  diamond *= (1.0 - smoothstep(0.0, 0.62, ax)) * uDiamond * core;
  // Temperature: white heart, coloured body, sooty tip. The heart is kept small, or the
  // whole plume clips to white under the arena's bloom and the engine loses its colour.
  vec3 color = mix(uMid, uCore, core * 0.75);
  color = mix(color, uTip, smoothstep(0.45, 1.0, ax) * (0.55 + uSoot));
  color += uCore * diamond * 1.4;
  color *= 0.7 + 0.35 * uThrust;
  float alpha = (body * (1.0 - smoothstep(0.30, 1.0, ax)) * uAlpha + core * uCoreBoost + diamond) * lick;
  alpha *= uOpacity * (0.55 + 0.45 * uThrust);
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(color, alpha);
}
`;

/**
 * The three new finds, each a real engine and its real flame. `alpha` is how opaque the
 * gas is (hydrolox is nearly clear), `diamond` is how hard the shock cones read,
 * `grain` how much the licks move and `soot` how dark the far end goes.
 */
export const PLUME_STYLES = Object.freeze({
  merlin: Object.freeze({
    label: 'Kerolox — Merlin 1D (Falcon 9)',
    // Blue at the owner's request (2026-11-25). Everything that makes it kerolox — the dense
    // alpha, the grain, the sea-level diamond band — is untouched; only the ramp is blue.
    core: '#e8f3ff',
    mid: '#1f7bff',
    tip: '#0b1f80',
    alpha: 0.9,
    coreBoost: 0.5,
    diamond: 0.8,
    diamondFreq: 22,
    grain: 0.6,
    soot: 0.55,
  }),
  rs25: Object.freeze({
    label: 'Hydrolox — RS-25 (Shuttle / SLS)',
    core: '#cfe4ff',
    mid: '#7fb6ff',
    tip: '#3b49ff',
    alpha: 0.38,
    coreBoost: 0.7,
    diamond: 0.32,
    diamondFreq: 26,
    grain: 0.25,
    soot: 0,
  }),
  raptor: Object.freeze({
    label: 'Methalox — Raptor (Starship)',
    core: '#c9d4ff',
    mid: '#7c6bff',
    tip: '#4a20c8',
    alpha: 0.6,
    coreBoost: 0.65,
    diamond: 0.9,
    diamondFreq: 30,
    grain: 0.45,
    soot: 0.12,
  }),
});

/** Names the URL may use, including the propellant's name. */
const ALIASES = Object.freeze({
  merlin: 'merlin', kerolox: 'merlin', kerosene: 'merlin',
  rs25: 'rs25', hydrolox: 'rs25', ssme: 'rs25',
  raptor: 'raptor', methalox: 'raptor', methane: 'raptor',
  starfury: 'starfury', art: 'starfury', painted: 'starfury',
});

/** The painted flame the game flew until 2026-11-25; still selectable with `?plume=art`. */
export const ART_STYLE = Object.freeze({
  key: 'starfury',
  label: 'Starfury art (painted)',
  procedural: false,
});

/**
 * The shipped default: **the blue kerolox** — the owner's word on 2026-11-25, after he asked
 * for it to be blue and then to "implement kerolox in the new version in the game". The order
 * he flew them in that day: kerolox (orange) → hydrolox → back to revision 1 → kerolox (blue).
 */
export const DEFAULT_STYLE = 'merlin';

/**
 * Resolve one style key. **Kerolox is the shipped flame** (blue, 2026-11-25); hydrolox and
 * methalox stay one parameter away, and `?plume=art` returns the painted Starfury art.
 */
export function plumeStyle(name) {
  const key = ALIASES[String(name ?? '').trim().toLowerCase()];
  if (key === 'starfury') return ART_STYLE;
  if (!key) return plumeStyle(DEFAULT_STYLE);
  return Object.freeze({ key, ...PLUME_STYLES[key], procedural: true });
}

/** `?plume=merlin|kerolox|rs25|hydrolox|raptor|methalox|art`; no parameter is kerolox. */
export function plumeStyleFrom(search = '') {
  try {
    return plumeStyle(new URLSearchParams(search).get('plume') ?? '');
  } catch {
    return plumeStyle(DEFAULT_STYLE);
  }
}

/**
 * One material for one half of one plume. `outer` is the gas, `inner` the hot heart;
 * both share the shader and differ in how much of the shape is read as core.
 */
export function createPlumeMaterial(THREE, style, part = 'outer') {
  const inner = part === 'inner';
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uThrust: { value: 1 },
      uOpacity: { value: 1 },
      uCore: { value: new THREE.Color(style.core) },
      uMid: { value: new THREE.Color(style.mid) },
      uTip: { value: new THREE.Color(style.tip) },
      uAlpha: { value: inner ? style.alpha * 0.75 : style.alpha },
      uCoreBoost: { value: inner ? style.coreBoost * 1.4 : style.coreBoost * 0.3 },
      uDiamond: { value: style.diamond },
      uDiamondFreq: { value: style.diamondFreq },
      uGrain: { value: style.grain },
      uSoot: { value: style.soot },
      uPart: { value: inner ? 1 : 0 },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
  });
}

/** Drive one plume material: the clock and the throttle, both cosmetic to the scale. */
export function tickPlumeMaterial(material, time, thrust) {
  if (!material?.uniforms) return;
  if (material.uniforms.uTime) material.uniforms.uTime.value = time;
  if (material.uniforms.uThrust) material.uniforms.uThrust.value = thrust;
}
