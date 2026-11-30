/**
 * The throttle, as the engine flame shows it.
 *
 * The helm's gear is the only thing a captain can see about thrust, and a plume
 * that draws the same torch at a quarter impulse as at full is a lie the eye
 * catches at once: the ship looks like it is straining when it is barely moving.
 * So the plume is proportional to the drive — **length first** (a throttled-down
 * drive is a shorter cone before it is a thinner one), then girth, then the light
 * it throws back over the hull.
 *
 * Idle is not an absence: ALL STOP still keeps a pilot flame lit at the bell, and
 * full impulse is exactly the cone the hull's anchor measured, so nothing here
 * can make a flame longer than the design allows. Pure numbers, so the curve is
 * testable in node without a renderer.
 */
/** The floor a stopped drive keeps: a lit bell, at 28 % of the designed cone. */
export const PLUME_IDLE = 0.28;
/** The floor a stopped drive keeps in width and mouth size. */
export const PLUME_GIRTH = 0.62;
/** The floor a stopped drive keeps in the light it throws. */
export const PLUME_LIGHT = 0.18;
/**
 * How much wider than the designed cone a full-impulse flame draws.
 *
 * The owner, 2026-11-21: *"give more girth to the flames, they seem small"*. The length is
 * still exactly the cone the hull's anchor measured — a longer torch read as bolted on — but
 * the width at full impulse is 40 % over the anchor. The widening is proportional to the
 * throttle: a parked drive keeps the same pilot flame it had, and the flare grows as the
 * gear opens, so the width now says something the length alone already said.
 */
export const PLUME_WIDTH = 1.4;

const clamp01 = (value) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

/**
 * @param {number} thrust 0 at all stop, 1 at full impulse (a boost may exceed it)
 * @returns {{thrust:number, drive:number, girth:number, light:number}} multipliers
 *   for the flame's length, its width, and its light
 */
export function plumeFor(thrust) {
  const t = clamp01(thrust);
  return {
    thrust: t,
    drive: PLUME_IDLE + (1 - PLUME_IDLE) * t,
    girth: (PLUME_GIRTH + (1 - PLUME_GIRTH) * t) * (1 + (PLUME_WIDTH - 1) * t),
    light: PLUME_LIGHT + (1 - PLUME_LIGHT) * t,
  };
}
