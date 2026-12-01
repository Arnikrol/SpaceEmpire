import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formationYaw, newGame, outOfRange, STATION_MAX, STATION_MIN, stationFloor, stationMark, stationProblem, worldRadiusOf,
} from '../public/empire-rules.js';

test('a click where the captain points is nudged into the band a course may occupy', () => {
  // Inside the world: pushed out along its own bearing.
  const inside = stationMark({ x: 100, y: 0, z: 0 });
  assert.equal(Math.round(Math.hypot(inside.x, inside.y, inside.z)), STATION_MIN + 1);
  assert.equal(inside.z, 0, 'the bearing is kept');
  // Beyond the sector: pulled in onto the rim.
  const outside = stationMark({ x: STATION_MAX * 1.2, y: 0, z: 20000 });
  assert.equal(Math.round(Math.hypot(outside.x, outside.y, outside.z)), STATION_MAX - 1);
  // Already legal: untouched.
  const fine = { x: 20000, y: 4000, z: -9000 };
  assert.deepEqual(stationMark(fine), fine);
  // Dead centre has no bearing to keep: it is put on the near rim.
  assert.deepEqual(stationMark({ x: 0, y: 0, z: 0 }), { x: STATION_MIN + 1, y: 0, z: 0 });
});

test('the nudged mark always satisfies the rule that refuses a bad one', () => {
  const state = newGame({ seed: 3, seats: ['Me', 'Rival'], human: [true, false] });
  const fleet = state.fleets.find((entry) => entry.seat === 0 && entry.ships.length);
  const floor = stationFloor(state.systems.find((entry) => entry.id === fleet.system));
  for (const point of [{ x: 0, y: 0, z: 0 }, { x: 500, y: 900, z: -300 }, { x: STATION_MAX * 1.5, y: 0, z: 0 }, { x: 12000, y: 0, z: -15000 }]) {
    const to = stationMark(point, floor);
    assert.equal(stationProblem(state, 0, { fleet: fleet.id, to }), null, `a click at ${JSON.stringify(point)} flies`);
  }
});

test('a mark the pointer lays inside the world is refused by name, not nudged out of it', () => {
  const state = newGame({ seed: 3, seats: ['Me', 'Rival'], human: [true, false] });
  const fleet = state.fleets.find((entry) => entry.seat === 0 && entry.ships.length);
  const system = state.systems.find((entry) => entry.id === fleet.system);
  const reach = worldRadiusOf(system);
  const floor = stationFloor(system);
  assert.ok(floor > STATION_MIN, "the near limit follows this system's planet, not a fixed number");
  // Just above the planet's own surface: the fixed near limit let this through and the autopilot
  // then spent a minute grinding along the ground, so it is refused while it is still a mark.
  const hug = { x: reach - 500, y: 0, z: 0 };
  assert.match(stationProblem(state, 0, { fleet: fleet.id, to: hug }), /inside the world/);
  // The clamp used for every other mark lifts that same click out to the near band.
  const lifted = stationMark(hug, floor);
  assert.equal(Math.round(Math.hypot(lifted.x, lifted.y, lifted.z)), floor + 1);
  // A point clear of the planet flies.
  const clear = { x: Math.round(reach * 1.4), y: 0, z: 0 };
  assert.equal(stationProblem(state, 0, { fleet: fleet.id, to: clear }), null);
});

test('a mark past the rim is out of range, and one on the rim is not', () => {
  // The indicator draws the point the pointer is on, not the nudged one: a mark beyond the rim
  // has to be readable as "cannot fly there", so the rule is asked about the raw point.
  assert.equal(outOfRange({ x: STATION_MAX, y: 0, z: 0 }), false);
  assert.equal(outOfRange({ x: STATION_MAX + 1, y: 0, z: 0 }), true);
  assert.equal(outOfRange({ x: 0, y: 0, z: -(STATION_MAX + 500) }), true);
  // Height counts: a mark straight up is as far out as one across the plane.
  assert.equal(outOfRange({ x: 0, y: STATION_MAX + 10, z: 0 }), true);
  assert.equal(outOfRange({ x: 0, y: 0, z: 0 }), false);
  // The very same points are refused by the rule that protects the order path.
  const state = newGame({ seed: 3, seats: ['Me', 'Rival'], human: [true, false] });
  const fleet = state.fleets.find((entry) => entry.seat === 0 && entry.ships.length);
  assert.match(
    stationProblem(state, 0, { fleet: fleet.id, to: { x: 0, y: 0, z: -(STATION_MAX + 500) } }),
    /outside the sector/,
  );
});

test('a course straight up or straight down is a legal course: space has three dimensions', () => {
  const state = newGame({ seed: 3, seats: ['Me', 'Rival'], human: [true, false] });
  const fleet = state.fleets.find((entry) => entry.seat === 0 && entry.ships.length);
  // Over the world, far above the plane and directly under it: both are points in the sector.
  for (const to of [{ x: 0, y: 40000, z: 0 }, { x: 0, y: -32000, z: 0 }, { x: 12000, y: 30000, z: 0 }]) {
    assert.equal(stationProblem(state, 0, { fleet: fleet.id, to }), null, `a mark at ${JSON.stringify(to)} flies`);
  }
});

test('a formation wears one heading: its course while under way, the world while it waits', () => {
  // Parked on the +x side of the world: the whole fleet faces in toward it.
  assert.equal(formationYaw({ station: { x: 1000, z: 0 } }), -Math.PI / 2);
  // Never parked, drawn on the +z ring: the same rule, from the ring berth.
  assert.equal(formationYaw({ ring: { x: 0, z: 1000 } }), Math.PI);
  // Under way from the +x station to a +z mark: the heading is the course, not the world.
  assert.equal(formationYaw({ station: { x: 1000, z: 0 }, course: { to: { x: 0, z: 1000 }, left: 2, total: 3 } }), -Math.PI / 4);
  // A fleet that has never been parked still leaves from its ring berth, not from its own mark
  // (which would read as a course of zero length and turn the fleet north).
  assert.equal(formationYaw({ ring: { x: 0, z: 1000 }, course: { to: { x: 1000, z: 0 }, left: 1, total: 1 } }), (3 * Math.PI) / 4);
});
