import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CollisionWorld,
  SpatialHash,
  obbOBB,
  obbSphere,
  rayEllipsoid,
  rayOBB,
  raySphere,
  resolveCollisionPair,
  shieldRadiiForBox,
  sphereSphere,
} from '../public/collision.js';

/**
 * The arena's collision layer is pure arithmetic so it can be pinned here:
 * no WebGL, no DOM, no three.js. `public/arena.html` feeds it the live ship
 * transforms and does the visual part; these tests own the numbers.
 *
 * The anti-tunnelling case is the first section on purpose. A laser at 720 u/s
 * crosses 12 units in one 60 fps frame, which is longer than a fighter's hull —
 * a distance test between frames can never see that hit. A swept ray can.
 */

const near = (actual, expected, epsilon = 1e-6) => {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} !== ${expected} ± ${epsilon}`);
};

const vec = (x, y, z) => ({ x, y, z });
const identity = { x: 0, y: 0, z: 0, w: 1 };
const yaw = (radians) => ({ x: 0, y: Math.sin(radians / 2), z: 0, w: Math.cos(radians / 2) });

test('a swept ray catches a thin hull its endpoints both miss', () => {
  const previous = vec(0, 0, 0);
  const direction = vec(1, 0, 0);
  const hull = {
    center: vec(5, 0, 0),
    halfExtents: vec(0.12, 1, 1),
    quaternion: identity,
  };
  const hit = rayOBB(previous, direction, 20, hull.center, hull.halfExtents, hull.quaternion);
  assert.ok(hit, 'the segment passes through the plate even though neither end is inside it');
  near(hit.distance, 4.88, 1e-6);
  near(hit.point.x, 4.88, 1e-6);
  near(hit.normal.x, -1, 1e-6);
  assert.equal(hit.inside, false);

  // A point test at either end (the naive frame-to-frame check) sees nothing.
  const end = vec(12, 0, 0);
  assert.equal(raySphere(previous, direction, 0.0001, hull.center, 0.12), null);
  assert.equal(raySphere(end, direction, 0.0001, hull.center, 0.12), null);
});

test('ray/sphere returns the exact entry point, normal and distance', () => {
  const hit = raySphere(vec(0, 0, 0), vec(1, 0, 0), 100, vec(5, 0, 0), 1);
  assert.ok(hit);
  near(hit.distance, 4);
  assert.deepEqual(hit.point, vec(4, 0, 0));
  assert.deepEqual(hit.normal, vec(-1, 0, 0));
  assert.equal(raySphere(vec(0, 4, 0), vec(1, 0, 0), 100, vec(5, 0, 0), 1), null);
  assert.equal(raySphere(vec(0, 0, 0), vec(-1, 0, 0), 100, vec(5, 0, 0), 1), null,
    'a target behind the ray is not a hit');

  // A bolt that starts inside a capital hull's broad-phase sphere must still be
  // a candidate: the exit may be further than this frame's travel.
  const inside = raySphere(vec(5, 0, 0), vec(1, 0, 0), 0.5, vec(5, 0, 0), 40);
  assert.ok(inside);
  assert.equal(inside.inside, true);
  assert.equal(inside.distance, 0);
  assert.deepEqual(inside.point, vec(5, 0, 0));
});

test('ray/OBB is the low-poly hull: face normal and entry point in world space', () => {
  const hit = rayOBB(vec(0, 0, 0), vec(1, 0, 0), 100, vec(10, 0, 0), vec(1, 2, 3), identity);
  assert.ok(hit);
  near(hit.distance, 9);
  assert.deepEqual(hit.point, vec(9, 0, 0));
  assert.deepEqual(hit.normal, vec(-1, 0, 0));
  assert.equal(hit.face, '-x');

  const above = rayOBB(vec(0, 9, 0), vec(1, 0, 0), 100, vec(10, 0, 0), vec(1, 2, 3), identity);
  assert.equal(above, null);
});

test('a rotated OBB is entered where the hull actually is', () => {
  const box = { center: vec(10, 0, 0), half: vec(1, 1, 1), quaternion: yaw(Math.PI / 4) };
  const hit = rayOBB(vec(0, 0, 0), vec(1, 0, 0), 100, box.center, box.half, box.quaternion);
  assert.ok(hit);
  near(hit.distance, 10 - Math.SQRT2, 1e-6);
  near(hit.point.x, 10 - Math.SQRT2, 1e-6);
});

test('ray/ellipsoid is the shield shell, and a rotated shield still answers', () => {
  const hit = rayEllipsoid(vec(-5, 0, 0), vec(1, 0, 0), 100, vec(0, 0, 0), vec(2, 1, 1), identity);
  assert.ok(hit);
  near(hit.distance, 3);
  assert.deepEqual(hit.point, vec(-2, 0, 0));
  assert.deepEqual(hit.normal, vec(-1, 0, 0));

  // Rotate the (3,1,1) ellipsoid a quarter turn: its long axis now faces the ray's
  // origin across one unit instead of three.
  const rotated = rayEllipsoid(vec(-5, 0, 0), vec(1, 0, 0), 100, vec(0, 0, 0), vec(3, 1, 1), yaw(Math.PI / 2));
  assert.ok(rotated);
  near(rotated.distance, 4, 1e-6);
  near(rotated.point.x, -1, 1e-6);

  assert.equal(rayEllipsoid(vec(-5, 0, 5), vec(1, 0, 0), 100, vec(0, 0, 0), vec(2, 1, 1), identity), null);
});

test('the shield ellipsoid encloses every hull-box corner', () => {
  for (const half of [vec(3.34, 1.44, 7.32), vec(0.5, 0.3, 2), vec(12, 4, 18)]) {
    const radii = shieldRadiiForBox(half);
    for (const x of [-half.x, half.x]) {
      for (const y of [-half.y, half.y]) {
        for (const z of [-half.z, half.z]) {
          const value = (x / radii.x) ** 2 + (y / radii.y) ** 2 + (z / radii.z) ** 2;
          assert.ok(value < 1, `corner ${x},${y},${z} sits outside (${value})`);
        }
      }
    }
  }
});

test('sphere/sphere gives the push normal and penetration depth', () => {
  const manifold = sphereSphere(vec(0, 0, 0), 1, vec(1.5, 0, 0), 1);
  assert.ok(manifold);
  near(manifold.depth, 0.5);
  assert.deepEqual(manifold.normal, vec(1, 0, 0));
  assert.equal(sphereSphere(vec(0, 0, 0), 1, vec(3, 0, 0), 1), null);
  const same = sphereSphere(vec(0, 0, 0), 1, vec(0, 0, 0), 1);
  assert.ok(same);
  near(same.depth, 2);
});

test('OBB/OBB separates two rotated hulls on the shallowest axis', () => {
  const a = { center: vec(0, 0, 0), halfExtents: vec(1, 1, 1), quaternion: identity };
  const b = { center: vec(1.5, 0, 0), halfExtents: vec(1, 1, 1), quaternion: identity };
  const manifold = obbOBB(a, b);
  assert.ok(manifold);
  near(manifold.depth, 0.5);
  assert.deepEqual(manifold.normal, vec(1, 0, 0));

  const apart = obbOBB(a, { ...b, center: vec(3, 0, 0) });
  assert.equal(apart, null);

  // A long hull turned 90° is hit across its narrow side, not its length.
  const long = { center: vec(0, 0, 0), halfExtents: vec(0.5, 0.5, 4), quaternion: yaw(Math.PI / 2) };
  const cross = obbOBB(long, { center: vec(1, 0, 0), halfExtents: vec(1, 0.5, 0.5), quaternion: identity });
  assert.ok(cross);
  near(cross.depth, 1);
  near(Math.hypot(cross.normal.x, cross.normal.y, cross.normal.z), 1);
});

test('the impact direction picks the bounce face, not the shallowest axis', () => {
  const a = { center: vec(0, 0, 0), halfExtents: vec(2, 1.4, 6.6), quaternion: identity };
  const b = { center: vec(0, 0, -5), halfExtents: vec(2, 1.4, 6.6), quaternion: yaw(Math.PI) };
  const relative = vec(0, 0, 40); // b is flying at a, nose first
  const manifold = obbOBB(a, b, relative);
  assert.ok(manifold);
  near(Math.abs(manifold.normal.z), 1, 1e-6, 'the normal is the flight axis');
  near(manifold.normal.z, -1, 1e-6, 'pointing from a to b');
  near(manifold.depth, 8.2, 1e-6, 'the length-wise penetration, not the 2.8-unit height');
});

test('OBB/sphere is how a hull meets a rock', () => {
  const hull = { center: vec(0, 0, 0), halfExtents: vec(1, 1, 4), quaternion: identity };
  const manifold = obbSphere(hull, vec(0, 0, 5.5), 2);
  assert.ok(manifold);
  near(manifold.depth, 0.5);
  assert.deepEqual(manifold.normal, vec(0, 0, 1));
  assert.equal(obbSphere(hull, vec(0, 0, 7), 2), null, 'clear of the nose');
});

test('an impulse reverses and dampens the approach, adds spin and pushes apart', () => {
  const a = {
    position: vec(0, 0, 0),
    velocity: vec(10, 0, 0),
    angular: vec(0, 0, 0),
  };
  const b = {
    position: vec(1.5, 0, 0),
    velocity: vec(0, 0, 0),
    angular: vec(0, 0, 0),
  };
  const before = sphereSphere(a.position, 1, b.position, 1);
  const result = resolveCollisionPair(a, b, before, { restitution: 0.5, friction: 0.2 });
  assert.ok(result);
  near(a.velocity.x, 2.5, 1e-6);
  near(b.velocity.x, 7.5, 1e-6);
  assert.ok(a.position.x < 0, 'the pair is pushed apart');
  assert.ok(b.position.x > 1.5);
  assert.ok(Math.abs(a.angular.z) > 1e-6 || Math.abs(b.angular.z) > 1e-6, 'contact torque');

  const ship = { position: vec(0, 0, 0), velocity: vec(10, 0, 0), angular: vec(0, 0, 0) };
  const rock = { position: vec(1.5, 0, 0), velocity: vec(0, 0, 0) };
  const bounce = sphereSphere(ship.position, 1, rock.position, 1);
  resolveCollisionPair(ship, rock, bounce, { restitution: 0.4, staticB: true });
  near(ship.velocity.x, -4, 1e-6, 'an asteroid reverses the ship');
  assert.deepEqual(rock.velocity, vec(0, 0, 0), 'and never moves');
});

test('a spatial hash is used only past the 50-object threshold', () => {
  const world = new CollisionWorld({ cellSize: 10, hashThreshold: 50 });
  for (let i = 0; i < 50; i += 1) {
    world.addBody({ id: `b${i}`, kind: 'rock', position: vec(i * 100, 0, 0), radius: 1 });
  }
  world.candidatesForSegment(vec(0, 0, 0), vec(1, 0, 0), 10, 0);
  assert.equal(world.stats().hashActive, false, '50 objects stay on the linear path');

  world.addBody({ id: 'b50', kind: 'rock', position: vec(5, 0, 0), radius: 1 });
  const candidates = world.candidatesForSegment(vec(0, 0, 0), vec(1, 0, 0), 10, 1);
  const stats = world.stats();
  assert.equal(stats.hashActive, true, '51 objects cross the threshold');
  assert.ok(candidates.some((body) => body.id === 'b50'));
  assert.ok(candidates.length < 51, 'the hash narrows the candidate list');
  assert.ok(stats.candidates < 51);
});

test('the hash answers segment and sphere queries without duplicates', () => {
  const hash = new SpatialHash(8);
  hash.insert('a', vec(0, 0, 0), 2);
  hash.insert('b', vec(3, 0, 0), 2);
  hash.insert('c', vec(100, 0, 0), 2);
  assert.deepEqual([...hash.querySegment(vec(-20, 0, 0), vec(1, 0, 0), 30, 0)].sort(), ['a', 'b']);
  assert.deepEqual([...hash.querySphere(vec(60, 0, 0), 60)].sort(), ['a', 'b', 'c']);
  assert.equal(hash.queryAABB(vec(200, 0, 0), vec(220, 0, 0)).size, 0);
});

test('the world feeds the live bolt list only nearby bodies', () => {
  const world = new CollisionWorld({ cellSize: 16, hashThreshold: 2 });
  world.addBody({ id: 'ship:enemy', kind: 'ship', position: vec(30, 0, 0), radius: 6 });
  world.addBody({ id: 'rock:1', kind: 'rock', position: vec(10, 0, 0), radius: 3 });
  world.addBody({ id: 'rock:2', kind: 'rock', position: vec(-100, 0, 0), radius: 3 });
  const nearBodies = world.candidatesForSegment(vec(0, 0, 0), vec(1, 0, 0), 34, 0.2);
  assert.deepEqual(nearBodies.map((body) => body.id).sort(), ['rock:1', 'ship:enemy']);

  world.updateBody('rock:1', { position: vec(200, 0, 0) });
  const moved = world.candidatesForSegment(vec(0, 0, 0), vec(1, 0, 0), 34, 0.2);
  assert.deepEqual(moved.map((body) => body.id), ['ship:enemy']);
});
