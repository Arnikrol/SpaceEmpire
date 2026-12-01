/**
 * Collision arithmetic for the arena — no three.js, no DOM, so `node --test`
 * can own the numbers. `public/arena.html` supplies live ship transforms and
 * turns the results into VFX; everything here is pure and reusable.
 *
 * Layers, nearest first:
 *   shield  an oriented ellipsoid, checked before the hull
 *   hull    an OBB (the low-poly collision mesh)
 *   rock    a sphere; the procedural asteroid field
 *
 * Coordinates are plain `{ x, y, z }`; a quaternion is `{ x, y, z, w }`.
 */

const EPS = 1e-9;

export const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });
export const copy = (v) => ({ x: v.x, y: v.y, z: v.z });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y, z: a.z + b.z });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
export const scale = (v, s) => ({ x: v.x * s, y: v.y * s, z: v.z * s });
export const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
export const cross = (a, b) => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const lengthSq = (v) => dot(v, v);
export const length = (v) => Math.sqrt(lengthSq(v));

export function normalize(v) {
  const len = length(v);
  if (len < EPS) return vec(0, 0, 0);
  return scale(v, 1 / len);
}

/** Rotate `v` by a unit quaternion. */
export function rotate(q, v) {
  const tx = 2 * (q.y * v.z - q.z * v.y);
  const ty = 2 * (q.z * v.x - q.x * v.z);
  const tz = 2 * (q.x * v.y - q.y * v.x);
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  };
}

export const inverseRotate = (q, v) => rotate({ x: -q.x, y: -q.y, z: -q.z, w: q.w }, v);

/**
 * Ray/sphere. `direction` is normalised here; `maxDistance` is in world units.
 * Returns the entry point, its outward normal and the distance along the ray.
 */
export function raySphere(origin, direction, maxDistance, center, radius) {
  const dir = normalize(direction);
  const oc = sub(origin, center);
  const b = dot(oc, dir);
  const c = dot(oc, oc) - radius * radius;
  const disc = b * b - c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  let t = -b - root;
  if (t >= 0) {
    if (t > maxDistance) return null;
    const point = add(origin, scale(dir, t));
    return {
      distance: t,
      point,
      normal: normalize(sub(point, center)),
      inside: false,
    };
  }
  // The origin is inside the sphere. A segment that leaves the sphere after
  // `maxDistance` still touches it, so the broad phase must not reject it —
  // capital hulls carry a bounding sphere larger than a close shot's travel.
  const exit = -b + root;
  if (exit < 0) return null;
  return {
    distance: 0,
    point: copy(origin),
    normal: normalize(scale(dir, -1)),
    inside: true,
  };
}

/**
 * Ray/ellipsoid (the shield shell). The ellipsoid is oriented by `quaternion`;
 * the normal is the true surface gradient, not the radial direction, so a long
 * hull's shield reflects a shot correctly at the ends.
 */
export function rayEllipsoid(origin, direction, maxDistance, center, radii, quaternion = { x: 0, y: 0, z: 0, w: 1 }) {
  const dir = normalize(direction);
  const localOrigin = inverseRotate(quaternion, sub(origin, center));
  const localDir = inverseRotate(quaternion, dir);
  const rx = Math.max(radii.x, EPS);
  const ry = Math.max(radii.y, EPS);
  const rz = Math.max(radii.z, EPS);
  const ox = localOrigin.x / rx;
  const oy = localOrigin.y / ry;
  const oz = localOrigin.z / rz;
  const dx = localDir.x / rx;
  const dy = localDir.y / ry;
  const dz = localDir.z / rz;
  const a = dx * dx + dy * dy + dz * dz;
  if (a < EPS) return null;
  const b = 2 * (ox * dx + oy * dy + oz * dz);
  const c = ox * ox + oy * oy + oz * oz - 1;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const root = Math.sqrt(disc);
  let t = (-b - root) / (2 * a);
  let inside = false;
  if (t < 0) {
    t = (-b + root) / (2 * a);
    inside = t >= 0;
  }
  if (t < 0 || t > maxDistance) return null;
  const localPoint = add(localOrigin, scale(localDir, t));
  const localNormal = normalize({
    x: localPoint.x / (rx * rx),
    y: localPoint.y / (ry * ry),
    z: localPoint.z / (rz * rz),
  });
  return {
    distance: t,
    point: add(center, rotate(quaternion, localPoint)),
    normal: normalize(rotate(quaternion, localNormal)),
    inside,
  };
}

/**
 * Ray/OBB, the narrow-phase hull. Returns the entry point, the outward normal,
 * the local face (`+x`, `-z`, …) and whether the ray started inside the box.
 * A ray whose two endpoints are outside the box still reports the hit between
 * them — that is the anti-tunnelling guarantee.
 */
export function rayOBB(origin, direction, maxDistance, center, halfExtents, quaternion = { x: 0, y: 0, z: 0, w: 1 }) {
  const dirWorld = normalize(direction);
  const localOrigin = inverseRotate(quaternion, sub(origin, center));
  const localDir = inverseRotate(quaternion, dirWorld);
  const half = halfExtents;

  let near = -Infinity;
  let far = Infinity;
  let nearAxis = 0;
  let farAxis = 0;
  const min = [-half.x, -half.y, -half.z];
  const max = [half.x, half.y, half.z];
  const o = [localOrigin.x, localOrigin.y, localOrigin.z];
  const d = [localDir.x, localDir.y, localDir.z];

  for (let axis = 0; axis < 3; axis += 1) {
    if (Math.abs(d[axis]) < 1e-8) {
      if (o[axis] < min[axis] || o[axis] > max[axis]) return null;
      continue;
    }
    let t1 = (min[axis] - o[axis]) / d[axis];
    let t2 = (max[axis] - o[axis]) / d[axis];
    if (t1 > t2) [t1, t2] = [t2, t1];
    if (t1 > near) {
      near = t1;
      nearAxis = axis;
    }
    if (t2 < far) {
      far = t2;
      farAxis = axis;
    }
    if (near > far) return null;
  }
  if (far < 0) return null;

  const inside = near < 0;
  const t = inside ? far : near;
  if (t < 0 || t > maxDistance) return null;

  const axis = inside ? farAxis : nearAxis;
  const sign = inside
    ? (d[axis] >= 0 ? 1 : -1)
    : (d[axis] >= 0 ? -1 : 1);
  const localNormal = vec(0, 0, 0);
  if (axis === 0) localNormal.x = sign;
  else if (axis === 1) localNormal.y = sign;
  else localNormal.z = sign;
  const face = `${sign > 0 ? '+' : '-'}${['x', 'y', 'z'][axis]}`;
  return {
    distance: t,
    point: add(origin, scale(dirWorld, t)),
    normal: normalize(rotate(quaternion, localNormal)),
    face,
    inside,
  };
}

/**
 * Radii of an axis-aligned ellipsoid that encloses the whole hull box. Scaling
 * each half extent by √3 puts every box corner exactly on the ellipsoid; the
 * margin keeps the shield a surface in front of the paint. Without this the
 * ellipsoid cuts through the box at its corners, and a shot that enters the
 * corner would reach the hull before the shield that is supposed to stop it.
 */
export function shieldRadiiForBox(halfExtents, margin = 0.15) {
  const k = Math.sqrt(3) * 1.03;
  return {
    x: halfExtents.x * k + margin,
    y: halfExtents.y * k + margin,
    z: halfExtents.z * k + margin,
  };
}

/** Sphere/sphere broad phase: normal points from `a` to `b`. */
export function sphereSphere(aPosition, aRadius, bPosition, bRadius) {
  const delta = sub(bPosition, aPosition);
  const distance = length(delta);
  const depth = aRadius + bRadius - distance;
  if (depth <= 0) return null;
  return {
    normal: distance < EPS ? vec(1, 0, 0) : scale(delta, 1 / distance),
    depth,
    distance,
  };
}

/**
 * OBB/sphere, used for a hull against an asteroid. The normal points from the
 * box toward the sphere. A sphere centre inside the box is pushed out through
 * the nearest face rather than through zero.
 */
export function obbSphere(box, sphereCenter, sphereRadius) {
  const local = inverseRotate(box.quaternion, sub(sphereCenter, box.center));
  const half = box.halfExtents;
  const clamped = {
    x: Math.max(-half.x, Math.min(half.x, local.x)),
    y: Math.max(-half.y, Math.min(half.y, local.y)),
    z: Math.max(-half.z, Math.min(half.z, local.z)),
  };
  const delta = sub(local, clamped);
  const distanceSq = lengthSq(delta);
  const inside = Math.abs(local.x) <= half.x
    && Math.abs(local.y) <= half.y
    && Math.abs(local.z) <= half.z;
  if (inside) {
    // The centre is inside the box: choose the nearest face.
    const gaps = [
      { axis: 'x', gap: half.x - Math.abs(local.x), sign: local.x >= 0 ? 1 : -1 },
      { axis: 'y', gap: half.y - Math.abs(local.y), sign: local.y >= 0 ? 1 : -1 },
      { axis: 'z', gap: half.z - Math.abs(local.z), sign: local.z >= 0 ? 1 : -1 },
    ].sort((a, b) => a.gap - b.gap);
    const nearest = gaps[0];
    const localNormal = vec(0, 0, 0);
    localNormal[nearest.axis] = nearest.sign;
    return {
      normal: normalize(rotate(box.quaternion, localNormal)),
      depth: sphereRadius + nearest.gap,
      distance: 0,
    };
  }
  if (distanceSq > sphereRadius * sphereRadius) return null;
  const distance = Math.sqrt(distanceSq);
  const localNormal = distance < EPS ? vec(0, 1, 0) : scale(delta, 1 / distance);
  return {
    normal: normalize(rotate(box.quaternion, localNormal)),
    depth: sphereRadius - distance,
    distance,
  };
}

const AXES = [
  { x: 1, y: 0, z: 0 },
  { x: 0, y: 1, z: 0 },
  { x: 0, y: 0, z: 1 },
];

/**
 * OBB/OBB via the 15-axis separating-axis test. The returned normal points from
 * `a` to `b`; `depth` is how deep they overlap. `null` means the hulls are clear.
 *
 * `preferred` (usually the pair's relative velocity) picks, among the axes that
 * already overlap, the one closest to the direction of impact. Minimum overlap
 * alone is wrong for two long hulls meeting nose to nose: the shallowest axis
 * is their length, so it would push them apart sideways and never reverse the
 * approach. The SAT test still rejects any pair with a separating axis.
 */
export function obbOBB(a, b, preferred = null) {
  const axesA = AXES.map((axis) => rotate(a.quaternion, axis));
  const axesB = AXES.map((axis) => rotate(b.quaternion, axis));
  const delta = sub(b.center, a.center);
  const halfA = [a.halfExtents.x, a.halfExtents.y, a.halfExtents.z];
  const halfB = [b.halfExtents.x, b.halfExtents.y, b.halfExtents.z];
  const candidates = [...axesA, ...axesB];
  for (const axisA of axesA) {
    for (const axisB of axesB) {
      const axis = cross(axisA, axisB);
      if (lengthSq(axis) > 1e-10) candidates.push(normalize(axis));
    }
  }

  const hasPreferred = preferred && lengthSq(preferred) > 1e-8;
  let best = Infinity;
  let bestAxis = null;
  let bestScore = -1;
  for (const axis of candidates) {
    let radiusA = 0;
    let radiusB = 0;
    for (let i = 0; i < 3; i += 1) {
      radiusA += Math.abs(dot(axis, axesA[i])) * halfA[i];
      radiusB += Math.abs(dot(axis, axesB[i])) * halfB[i];
    }
    const distance = dot(axis, delta);
    const overlap = radiusA + radiusB - Math.abs(distance);
    if (overlap <= 0) return null;
    if (hasPreferred) {
      const score = Math.abs(dot(axis, preferred));
      if (score > bestScore) {
        bestScore = score;
        best = overlap;
        bestAxis = axis;
      }
    } else if (overlap < best) {
      best = overlap;
      bestAxis = axis;
    }
  }
  if (!bestAxis) return null;
  if (dot(bestAxis, delta) < 0) bestAxis = scale(bestAxis, -1);
  else if (lengthSq(delta) < 1e-10 && hasPreferred && dot(bestAxis, preferred) > 0) {
    bestAxis = scale(bestAxis, -1);
  }
  return { normal: bestAxis, depth: best, distance: 0 };
}

/**
 * Impulse resolution for one overlapping pair. Positions are corrected first
 * (a percentage of the penetration, with a small slop), then the relative
 * velocity along the normal is reversed and dampened. The tangential part gets
 * friction and a contact torque, which is the "slight spin" a bounce should
 * carry. `staticB` is how an asteroid is modelled: infinite mass, never moves.
 */
export function resolveCollisionPair(a, b, manifold, {
  restitution = 0.45,
  friction = 0.2,
  correction = 0.8,
  slop = 0.005,
  torque = 0.9,
  maxSpin = 2.4,
  staticA = false,
  staticB = false,
} = {}) {
  if (!manifold || manifold.depth <= 0) return null;
  const inverseA = staticA ? 0 : 1;
  const inverseB = staticB ? 0 : 1;
  const inverseSum = inverseA + inverseB;
  if (inverseSum === 0) return null;

  const normal = manifold.normal;
  const push = Math.max(manifold.depth - slop, 0) / inverseSum * correction;
  if (a.position) {
    a.position.x -= normal.x * push * inverseA;
    a.position.y -= normal.y * push * inverseA;
    a.position.z -= normal.z * push * inverseA;
  }
  if (b.position) {
    b.position.x += normal.x * push * inverseB;
    b.position.y += normal.y * push * inverseB;
    b.position.z += normal.z * push * inverseB;
  }

  if (!a.velocity || !b.velocity) return { normal, depth: manifold.depth, push, impulse: 0, spin: 0 };

  const relative = sub(b.velocity, a.velocity);
  const approach = dot(relative, normal);
  if (approach > 0) return { normal, depth: manifold.depth, push, impulse: 0, spin: 0 };

  const impulse = -(1 + restitution) * approach / inverseSum;
  a.velocity.x -= normal.x * impulse * inverseA;
  a.velocity.y -= normal.y * impulse * inverseA;
  a.velocity.z -= normal.z * impulse * inverseA;
  b.velocity.x += normal.x * impulse * inverseB;
  b.velocity.y += normal.y * impulse * inverseB;
  b.velocity.z += normal.z * impulse * inverseB;

  const after = sub(b.velocity, a.velocity);
  const tangent = sub(after, scale(normal, dot(after, normal)));
  let tangentImpulse = 0;
  if (lengthSq(tangent) > 1e-12) {
    const tangentUnit = normalize(tangent);
    const jt = -dot(after, tangentUnit) / inverseSum;
    const clamped = Math.max(-friction * impulse, Math.min(friction * impulse, jt));
    tangentImpulse = clamped;
    if (a.velocity) {
      a.velocity.x -= tangentUnit.x * clamped * inverseA;
      a.velocity.y -= tangentUnit.y * clamped * inverseA;
      a.velocity.z -= tangentUnit.z * clamped * inverseA;
    }
    if (b.velocity) {
      b.velocity.x += tangentUnit.x * clamped * inverseB;
      b.velocity.y += tangentUnit.y * clamped * inverseB;
      b.velocity.z += tangentUnit.z * clamped * inverseB;
    }
  }

  // Contact torque: a glancing blow spins the hull; a dead-centre hit still
  // gets a small, stable nudge so a bounce never reads as a frozen freeze-frame.
  const speed = -approach;
  let spinAxis = normalize(cross(normal, relative));
  if (lengthSq(spinAxis) < 1e-8) spinAxis = normalize(cross(normal, { x: 0, y: 1, z: 0 }));
  if (lengthSq(spinAxis) < 1e-8) spinAxis = { x: 1, y: 0, z: 0 };
  const spin = Math.min(maxSpin, speed * 0.035 * torque);
  const spinVector = scale(spinAxis, spin);
  if (a.angular) {
    a.angular.x += spinVector.x;
    a.angular.y += spinVector.y;
    a.angular.z += spinVector.z;
  }
  if (b.angular && !staticB) {
    b.angular.x -= spinVector.x;
    b.angular.y -= spinVector.y;
    b.angular.z -= spinVector.z;
  }

  return {
    normal,
    depth: manifold.depth,
    push,
    impulse,
    tangentImpulse,
    spin,
    relativeSpeed: speed,
  };
}

const CELL = (value, size) => Math.floor(value / size);

/**
 * An exact integer key for a cell, with no allocation. The arena's cells sit
 * inside ±511 of the origin at the 20-unit cell (±10 220 units), and the old
 * template string allocated one key per cell per rebuild — about 5 500 strings
 * every frame once the belt and the swarms are solid. Anything outside the
 * window still gets a string, so the key is never ambiguous.
 */
const KEY_BIAS = 512;
const KEY_SPAN = 1024;
const cellKey = (ix, iy, iz) => (
  ix >= -KEY_BIAS && ix < KEY_BIAS
  && iy >= -KEY_BIAS && iy < KEY_BIAS
  && iz >= -KEY_BIAS && iz < KEY_BIAS
    ? ((ix + KEY_BIAS) * KEY_SPAN + (iy + KEY_BIAS)) * KEY_SPAN + (iz + KEY_BIAS)
    : `${ix},${iy},${iz}`
);

/** Uniform-grid broad phase. One Set of ids per occupied cell. */
export class SpatialHash {
  constructor(cellSize = 20) {
    this.cellSize = Math.max(0.5, cellSize);
    this.cells = new Map();
    this.count = 0;
  }

  clear() {
    this.cells.clear();
    this.count = 0;
  }

  key(ix, iy, iz) {
    return cellKey(ix, iy, iz);
  }

  insert(id, position, radius = 0) {
    const size = this.cellSize;
    const minX = CELL(position.x - radius, size);
    const minY = CELL(position.y - radius, size);
    const minZ = CELL(position.z - radius, size);
    const maxX = CELL(position.x + radius, size);
    const maxY = CELL(position.y + radius, size);
    const maxZ = CELL(position.z + radius, size);
    for (let ix = minX; ix <= maxX; ix += 1) {
      for (let iy = minY; iy <= maxY; iy += 1) {
        for (let iz = minZ; iz <= maxZ; iz += 1) {
          const key = this.key(ix, iy, iz);
          let bucket = this.cells.get(key);
          if (!bucket) {
            bucket = new Set();
            this.cells.set(key, bucket);
          }
          bucket.add(id);
        }
      }
    }
    this.count += 1;
  }

  queryAABB(min, max) {
    const size = this.cellSize;
    const found = new Set();
    for (let ix = CELL(min.x, size); ix <= CELL(max.x, size); ix += 1) {
      for (let iy = CELL(min.y, size); iy <= CELL(max.y, size); iy += 1) {
        for (let iz = CELL(min.z, size); iz <= CELL(max.z, size); iz += 1) {
          const bucket = this.cells.get(this.key(ix, iy, iz));
          if (bucket) for (const id of bucket) found.add(id);
        }
      }
    }
    return found;
  }

  querySphere(center, radius) {
    return this.queryAABB(
      { x: center.x - radius, y: center.y - radius, z: center.z - radius },
      { x: center.x + radius, y: center.y + radius, z: center.z + radius },
    );
  }

  querySegment(origin, direction, maxDistance, padding = 0) {
    const dir = normalize(direction);
    const end = add(origin, scale(dir, maxDistance));
    return this.queryAABB(
      {
        x: Math.min(origin.x, end.x) - padding,
        y: Math.min(origin.y, end.y) - padding,
        z: Math.min(origin.z, end.z) - padding,
      },
      {
        x: Math.max(origin.x, end.x) + padding,
        y: Math.max(origin.y, end.y) + padding,
        z: Math.max(origin.z, end.z) + padding,
      },
    );
  }
}

/**
 * The live body set. Bodies carry their own collision volumes; the world only
 * answers "who could possibly be near this segment/sphere". At 50 bodies and
 * fewer a linear scan is faster than maintaining a grid; past that the hash
 * takes over, which is the arena's normal state (two hulls + 64 rocks).
 *
 * A body marked `static` never moves — the belt, the worlds and their swarms —
 * so it is hashed **once** into `staticHash`, and the per-frame rebuild only
 * walks the handful of bodies that actually move. Rebuilding all 510 every frame
 * was the single biggest cost in the fight loop (measured: ~1.4 ms of inserts and
 * ~1.6 ms of GC per frame, ADR-0097).
 */
export class CollisionWorld {
  constructor({ cellSize = 20, hashThreshold = 50 } = {}) {
    this.hashThreshold = hashThreshold;
    this.hash = new SpatialHash(cellSize);
    this.staticHash = new SpatialHash(cellSize);
    this.bodies = new Map();
    this.hashActive = false;
    this.staticActive = false;
    this.dirty = true;
    this.staticDirty = true;
    this.queryCount = 0;
    this.candidateCount = 0;
  }

  addBody(body) {
    this.bodies.set(body.id, body);
    if (body.static) this.staticDirty = true;
    else this.dirty = true;
    return body;
  }

  updateBody(id, patch = {}) {
    const body = this.bodies.get(id);
    if (!body) return null;
    Object.assign(body, patch);
    if (body.static) this.staticDirty = true;
    else this.dirty = true;
    return body;
  }

  removeBody(id) {
    const body = this.bodies.get(id);
    if (!body) return;
    this.bodies.delete(id);
    if (body.static) this.staticDirty = true;
    else this.dirty = true;
  }

  clear() {
    this.bodies.clear();
    this.dirty = true;
    this.staticDirty = true;
  }

  rebuild() {
    this.hash.clear();
    let dynamic = 0;
    for (const body of this.bodies.values()) if (!body.static) dynamic += 1;
    this.hashActive = dynamic > this.hashThreshold;
    if (this.hashActive) {
      for (const body of this.bodies.values()) {
        if (!body.static) this.hash.insert(body.id, body.position, body.radius ?? 0);
      }
    }
    this.dirty = false;
  }

  rebuildStatic() {
    this.staticHash.clear();
    let fixed = 0;
    for (const body of this.bodies.values()) if (body.static) fixed += 1;
    this.staticActive = fixed > this.hashThreshold;
    if (this.staticActive) {
      for (const body of this.bodies.values()) {
        if (body.static) this.staticHash.insert(body.id, body.position, body.radius ?? 0);
      }
    }
    this.staticDirty = false;
  }

  refresh() {
    if (this.dirty) this.rebuild();
    if (this.staticDirty) this.rebuildStatic();
  }

  /** Union of the two partitions' answers, each id once. */
  gather(ids, found, seen) {
    for (const id of ids) {
      if (seen.has(id)) continue;
      seen.add(id);
      const body = this.bodies.get(id);
      if (body) found.push(body);
    }
  }

  /** Static bodies through the hash, or every static body when the hash is idle. */
  staticCandidates(ids, found, seen) {
    if (this.staticActive) this.gather(ids, found, seen);
    else for (const body of this.bodies.values()) if (body.static) this.gather([body.id], found, seen);
  }

  /** Movers through the hash, or every mover when the hash is idle. */
  dynamicCandidates(ids, found, seen) {
    if (this.hashActive) this.gather(ids, found, seen);
    else for (const body of this.bodies.values()) if (!body.static) this.gather([body.id], found, seen);
  }

  candidatesForSphere(center, radius) {
    this.refresh();
    this.queryCount += 1;
    if (!this.hashActive && !this.staticActive) return [...this.bodies.values()];
    const found = [];
    const seen = new Set();
    this.staticCandidates(this.staticActive ? this.staticHash.querySphere(center, radius) : [], found, seen);
    this.dynamicCandidates(this.hashActive ? this.hash.querySphere(center, radius) : [], found, seen);
    this.candidateCount += found.length;
    return found;
  }

  candidatesForSegment(origin, direction, maxDistance, padding = 0) {
    this.refresh();
    this.queryCount += 1;
    if (!this.hashActive && !this.staticActive) return [...this.bodies.values()];
    const found = [];
    const seen = new Set();
    this.staticCandidates(
      this.staticActive ? this.staticHash.querySegment(origin, direction, maxDistance, padding) : [],
      found,
      seen,
    );
    this.dynamicCandidates(
      this.hashActive ? this.hash.querySegment(origin, direction, maxDistance, padding) : [],
      found,
      seen,
    );
    this.candidateCount += found.length;
    return found;
  }

  stats() {
    return {
      bodies: this.bodies.size,
      hashActive: this.hashActive,
      staticActive: this.staticActive,
      cells: this.hash.cells.size,
      staticCells: this.staticHash.cells.size,
      threshold: this.hashThreshold,
      queries: this.queryCount,
      candidates: this.candidateCount,
    };
  }
}
