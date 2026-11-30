/**
 * Marking hulls with the mouse.
 *
 * The owner: *"i want to operate resources via clicking on them in 3d space also marking a couple
 * resources by dragging the mouse and once marked they are in swarm mode flying exactly alike
 * unless given separate orders"*. This module is the arithmetic of that sentence and nothing else:
 * which hulls a rubber band caught, and where each hull of a swarm flies so the group keeps its
 * shape. It has no DOM and no three.js, so a test can call it.
 */

/** The rubber band's rectangle, in any order of corners, as `{ left, top, right, bottom }`. */
export function boxOf(from, to) {
  return {
    left: Math.min(from.x, to.x),
    top: Math.min(from.y, to.y),
    right: Math.max(from.x, to.x),
    bottom: Math.max(from.y, to.y),
  };
}

/**
 * The hulls a rubber band caught. `points` is `{ id, x, y }` in the same space as the box —
 * screen pixels — and a hull counts when its centre is inside, which is what a captain means by
 * "the ones I dragged over".
 */
export function hullsInBox(points = [], box = null) {
  if (!box) return [];
  return points
    .filter((point) => point.x >= box.left && point.x <= box.right && point.y >= box.top && point.y <= box.bottom)
    .map((point) => point.id);
}

/**
 * Where every hull of a swarm flies when the captain marks one point.
 *
 * *"flying exactly alike"* is a translation, not a rendezvous: each hull is given the lead hull's
 * own displacement, so they all turn to the same bearing and burn the same number of points and
 * the formation keeps its shape. Sending every hull to the mark itself would make them converge
 * on one spot and fly into each other.
 *
 * `limit` keeps every mark inside the engagement sphere: the same displacement, scaled back only
 * for the hull that would have left it.
 */
export function swarmMarks(marked = [], mark = null, limit = 0) {
  if (!mark || !marked.length) return [];
  const lead = marked[0];
  const dx = mark.x - lead.x;
  const dy = mark.y - lead.y;
  const dz = mark.z - lead.z;
  const fit = (point) => {
    const radius = Math.hypot(point.x, point.y, point.z);
    if (!limit || radius <= limit) return { x: Math.round(point.x), y: Math.round(point.y), z: Math.round(point.z) };
    const scale = limit / radius;
    return { x: Math.round(point.x * scale), y: Math.round(point.y * scale), z: Math.round(point.z * scale) };
  };
  return marked.map((hull) => ({
    id: hull.id,
    to: fit({ x: Number(hull.x) + dx, y: Number(hull.y) + dy, z: Number(hull.z) + dz }),
  }));
}
