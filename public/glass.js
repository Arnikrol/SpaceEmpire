/**
 * What a sector's world covers of the glass.
 *
 * The owner, 2026-12-01: *"for map switch to the planet surface switch when more then 60% of the
 * screen is covered by the planet surface"*. A range is a poor stand-in for that — the wheel zooms
 * at the pointer, so the same planet 27 000 u across is a wall of rock when the eye is aimed at it
 * and a smudge on the edge of the lens when it is not. So the sphere is drawn as the disc it
 * actually projects and the share of the viewport inside that disc is counted.
 *
 * Arithmetic only: no three.js and no DOM, so a test can fly a lens over a viewport and the view
 * has nothing to do but hand over a radius, a distance, a field of view and a size.
 */

/**
 * The share of the glass the world must fill before the surface map opens (the owner's rule).
 * Measured on the disc, so the door is where the planet *looks* like ground.
 */
export const WORLD_SHARE = 0.6;

/**
 * How far out the eye is put when the surface map is left, in world radii: near enough that the
 * world fills the frame (~43% of a 16:9 glass, see `tests/glass.test.js`) and far enough that it
 * is under `WORLD_SHARE`, so the chain is armed the moment the captain is back in the sector.
 */
export const WORLD_STANDOFF = 2.4;

/**
 * The radius the world's disc draws at, in pixels — the tangent cone of a sphere under a lens.
 * A sphere of radius `radius` at distance `away` subtends `tan(theta) = R / sqrt(d^2 - R^2)`, and
 * the lens turns that into pixels against half its height. `Infinity` when the eye is inside the
 * world: it is then the whole of the glass, whatever the arithmetic would say.
 */
export function discPixels({ radius, away, fov, height }) {
  if (!(radius > 0) || !(height > 0) || !(fov > 0)) return 0;
  if (!(away > radius)) return Infinity;
  const spread = radius / Math.sqrt(away * away - radius * radius);
  return (spread / Math.tan((fov * Math.PI) / 360)) * (height / 2);
}

/**
 * How much of the viewport a disc covers, 0 to 1.
 *
 * Counted on a fixed grid rather than taken as the plain area ratio, so a world hanging off the
 * edge of the glass is as much of the screen as it looks rather than the whole of it — a 2 304-point
 * count is wrong by about a percent on a disc this size, which no 60% threshold can notice. A disc
 * wider than the viewport's diagonal is the whole of it, wherever it sits.
 */
export function discShare({ centreX = 0, centreY = 0, radius, width, height, cols = 64, rows = 36 }) {
  if (!(radius > 0) || !(width > 0) || !(height > 0)) return 0;
  if (radius >= Math.hypot(width, height)) return 1;
  let inside = 0;
  for (let row = 0; row < rows; row += 1) {
    const y = (row + 0.5) * (height / rows);
    for (let col = 0; col < cols; col += 1) {
      const x = (col + 0.5) * (width / cols);
      if ((x - centreX) ** 2 + (y - centreY) ** 2 <= radius * radius) inside += 1;
    }
  }
  return inside / (cols * rows);
}
