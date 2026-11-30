import test from 'node:test';
import assert from 'node:assert/strict';
import { planFlight, stepFlight, attitudeTo, shortWay, FLIGHT_PLAN } from '../public/flight-model.js';

/** Fly a plan to the end, a sixtieth of a second at a time, and keep every pose. */
function fly(flight, dt = 1 / 60) {
  const poses = [stepFlight(flight, dt)];
  for (let i = 0; i < 600 && !poses[poses.length - 1].done; i += 1) poses.push(stepFlight(flight, dt));
  return poses;
}

test('a course across the bow is a swing before it is a thrust', () => {
  // The hull is parked nose-along +z and the mark is dead astern: the jets must come round first.
  const flight = planFlight({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -30000 }, { yaw: 0, pitch: 0 });
  assert.equal(flight.phase, 'turn');
  assert.ok(Math.abs(flight.swing - Math.PI) < 1e-6);
  const first = stepFlight(flight, 1 / 60);
  assert.equal(first.throttle, 0, 'the drive stays cold until the nose is on the bearing');
  assert.equal(first.x, 0);
  assert.notEqual(first.roll, 0, 'a hull banks into its swing');
  const poses = fly(flight);
  // The nose is on the bearing well before the hull is halfway: the swing is priced first.
  const half = poses[Math.floor(poses.length / 2)];
  assert.ok(Math.abs(shortWay(half.yaw, Math.PI)) < 0.02, `nose is on the bearing by mid-flight, got ${half.yaw}`);
});

test('the profile opens to a peak at the midpoint and brakes onto the mark', () => {
  const flight = planFlight({ x: 0, y: 0, z: 0 }, { x: 40000, y: 0, z: 0 }, attitudeTo({ x: 0, y: 0, z: 0 }, { x: 40000, y: 0, z: 0 }));
  assert.equal(flight.phase, 'run', 'a hull already pointed at its mark does not swing');
  const poses = fly(flight);
  const throttles = poses.map((pose) => pose.throttle);
  assert.ok(Math.max(...throttles) > 0.9, `full impulse is reached, got ${Math.max(...throttles)}`);
  assert.ok(throttles[0] < 0.1, 'the drive spools from a cold bell');
  assert.ok(poses[poses.length - 1].throttle === 0 && poses[poses.length - 1].done, 'it arrives stopped');
  const peakAt = throttles.indexOf(Math.max(...throttles));
  assert.ok(Math.abs(peakAt / poses.length - 0.5) < 0.15, 'the peak is at the midpoint, not at the end');
  const last = poses[poses.length - 1];
  assert.ok(Math.abs(last.x - 40000) < 1e-6 && Math.abs(last.z) < 1e-6, 'the hull ends exactly on the mark');
});

test('the flight lasts the profile it promised, and a longer course is not a longer wait', () => {
  const near = planFlight({ x: 0, y: 0, z: 0 }, { x: 9000, y: 0, z: 0 }, { yaw: Math.PI / 2 });
  const far = planFlight({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -114000 }, { yaw: 0 });
  assert.ok(near.time >= FLIGHT_PLAN.min && near.time < FLIGHT_PLAN.max, `short hop is quick, got ${near.time}`);
  assert.ok(Math.abs(far.time - FLIGHT_PLAN.max) < 1e-9, `a cross-sector course is capped, got ${far.time}`);
  const nearPoses = fly(near);
  assert.ok(Math.abs(nearPoses.length / 60 - (near.time + near.turn)) < 0.1, 'the whole manoeuvre is swing plus run');
});

test('the pitch is climbed as well as the yaw swung, so a mark above the plane is reached', () => {
  const flight = planFlight({ x: 0, y: 0, z: 0 }, { x: 0, y: 20000, z: 20000 }, { yaw: 0, pitch: 0 });
  const poses = fly(flight);
  const last = poses[poses.length - 1];
  assert.ok(Math.abs(last.y - 20000) < 1e-6, `the hull climbs to the mark, got ${last.y}`);
  assert.ok(last.pitch > 0.7, `the nose points up the climb, got ${last.pitch}`);
});

test('a hull already on its mark flies nowhere and lands at once', () => {
  const flight = planFlight({ x: 500, y: 0, z: 500 }, { x: 500, y: 0, z: 500 }, { yaw: 1 });
  assert.equal(flight.phase, 'done');
  assert.equal(stepFlight(flight, 1 / 60).done, true);
});
