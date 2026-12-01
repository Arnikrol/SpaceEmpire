import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CLASS_PROFILE, FLIGHT, FLIGHT_GEARS, attitudeTo, gearForDistance, hullBoxOf, noseOf,
  planFlight, shortWay, stepFlight, steerPoint,
} from '../public/flight-model.js';
import { obbSphere } from '../public/collision.js';
import { SECTOR_REACH } from '../public/scale.js';

/**
 * The sector's reach, so a fixture that was written for the old arena still means what it meant:
 * `u(30000)` is "a 30 000 course before the enlargement", flown at the speed and braking the same
 * shape asks for in a sphere ten times as wide.
 */
const u = (value) => value * SECTOR_REACH;

/** Fly a plan to the end, a sixtieth of a second at a time, and keep every pose. */
function fly(flight, world = {}, dt = 1 / 60, limit = 3000) {
  const poses = [stepFlight(flight, dt, world)];
  for (let i = 0; i < limit && !poses[poses.length - 1].done; i += 1) poses.push(stepFlight(flight, dt, world));
  return poses;
}

test('the drive spools: speed climbs at the arena rate and tops out at the gear fraction', () => {
  const flight = planFlight({ x: 0, y: 0, z: 0 }, { x: u(400000), y: 0, z: 0 }, { yaw: Math.PI / 2 });
  // A second of thrust is the arena's own 13 u/s² × the sector scale, not a jump to top speed.
  for (let i = 0; i < 60; i += 1) stepFlight(flight, 1 / 60);
  assert.ok(Math.abs(flight.speed - FLIGHT.accelForward) < FLIGHT.accelForward * 0.05,
    `one second of drive is accelForward, got ${flight.speed}`);
  const poses = fly(flight, {}, 1 / 30, 600);
  const peak = Math.max(...poses.map((pose) => pose.speed));
  assert.ok(peak <= FLIGHT.maxSpeed * 1.001, `never faster than full impulse, got ${peak}`);
  assert.ok(peak > FLIGHT.maxSpeed * FLIGHT_GEARS[3].fraction, 'a long haul reaches the top gears');
});

test('a course laid across the bow is a swing before it is a thrust', () => {
  const flight = planFlight({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: u(-30000) }, { yaw: 0, pitch: 0 });
  const first = stepFlight(flight, 1 / 60);
  assert.equal(first.throttle, 0, 'the drive stays cold until the nose is near the bearing');
  assert.equal(first.x, 0);
  assert.equal(first.y, 0);
  assert.equal(first.z, 0);
  assert.notEqual(first.roll, 0, 'a hull banks into its swing');
  const poses = fly(flight);
  const last = poses[poses.length - 1];
  const mark = u(-30000);
  assert.ok(Math.abs(last.z - mark) < FLIGHT.arrive * 2, `it arrives on the mark, got z=${last.z}`);
  assert.ok(Math.abs(shortWay(last.yaw, Math.PI)) < 0.35, `the nose ends on the bearing, got ${last.yaw}`);
});

test('lateral motion bleeds off instead of being cancelled: the hull carries its mass', () => {
  const flight = planFlight({ x: 0, y: 0, z: 0 }, { x: u(60000), y: 0, z: 0 }, { yaw: Math.PI / 2 });
  // Kick the hull sideways, as a bounce would.
  flight.vz = u(400);
  const before = flight.vz;
  for (let i = 0; i < 30; i += 1) stepFlight(flight, 1 / 60);
  assert.ok(Math.abs(flight.vz) < Math.abs(before) * 0.5, 'lateral speed damps out over half a second');
  assert.ok(Math.abs(flight.vz) > 0, 'but it is not zeroed in a frame');
});

test('the autopilot brakes for the mark and stops on it', () => {
  const target = { x: u(26000), y: u(4000), z: u(-9000) };
  const flight = planFlight({ x: 0, y: 0, z: 0 }, target, attitudeTo({ x: 0, y: 0, z: 0 }, target));
  const poses = fly(flight);
  const last = poses[poses.length - 1];
  assert.equal(last.done, true);
  assert.ok(Math.abs(last.x - target.x) < 0.001 && Math.abs(last.y - target.y) < 0.001
    && Math.abs(last.z - target.z) < 0.001, 'the hull ends exactly on the mark');
  assert.ok(last.speed === 0 && last.throttle === 0, 'and stopped, not still coasting');
  const peak = Math.max(...poses.map((pose) => pose.speed));
  assert.ok(peak > FLIGHT.maxSpeed * 0.3, 'the haul is flown at speed, not at a crawl');
  // Braking is real: the last second before arrival is slower than the middle of the run.
  const half = poses[Math.floor(poses.length * 0.75)];
  assert.ok(half.speed > last.speed);
});

test('a rock on the line is flown round, and the hull still arrives on the mark', () => {
  const target = { x: u(30000), y: 0, z: 0 };
  const body = { id: 'rock-1', x: u(15000), y: 0, z: 0, r: 900 };
  const flight = planFlight({ x: 0, y: 0, z: 0 }, target, { yaw: Math.PI / 2 }, { bodies: [body], hullRadius: 400 });
  const aim = steerPoint(flight);
  assert.ok(Math.abs(aim.z) > 500, `the aim is pushed aside, got z=${aim.z}`);
  const poses = fly(flight, { wallRadius: u(73000) });
  const last = poses[poses.length - 1];
  assert.equal(flight.hits, 0, 'the autopilot cleared the rock without touching it');
  assert.ok(Math.abs(last.x - target.x) < 0.001, 'and still ended on the mark');
});

test('a hull forced inside a rock is set on its skin and slides, never inside it', () => {
  // Nothing in the game can order a hull into a rock — but a ram can push one at it, so the step
  // itself holds the line: the box may not enter the body's skin and the inward drive is dropped.
  const body = { id: 'rock-2', x: 12000, y: 0, z: 0, r: 800 };
  const hull = 300;
  const target = { x: 24000, y: 0, z: 0 };
  const floor = body.r + hull * FLIGHT.bodySkin + FLIGHT.bodyPad;
  const flight = planFlight({ x: 0, y: 0, z: 0 }, target, { yaw: Math.PI / 2 }, { bodies: [body], hullRadius: hull });
  flight.x = 11000;
  flight.vx = 3000;
  stepFlight(flight, 1 / 60);
  const gap = Math.hypot(flight.x - body.x, flight.y - body.y, flight.z - body.z);
  assert.ok(gap >= floor - 1e-6, `the hull is held at the skin, got ${gap} < ${floor}`);
  assert.ok(flight.vx <= 3000 * 1e-3, `the drive into the rock is gone, got ${flight.vx}`);
  assert.equal(flight.hits, 0, 'so nothing is reported: a rock is not something a hull can hit');
  assert.equal(flight.avoiding, true, 'and the instruments say it is steering round something');
  assert.equal(obbSphere(hullBoxOf(flight), { x: body.x, y: body.y, z: body.z }, body.r), null,
    'the hull box itself is outside the rock, not just its centre');
  // And it never gets closer, whatever the helm asks for over the next second.
  let closest = gap;
  for (let frame = 0; frame < 60; frame += 1) {
    stepFlight(flight, 1 / 60, { wallRadius: 73000 });
    closest = Math.min(closest, Math.hypot(flight.x - body.x, flight.y - body.y, flight.z - body.z));
    assert.equal(obbSphere(hullBoxOf(flight), { x: body.x, y: body.y, z: body.z }, body.r), null,
      `frame ${frame}: the box stays out of the rock while it slides`);
  }
  assert.ok(closest >= floor - 1e-6, `it slides along the skin, closest ${closest}`);
});

test('a hull pushed into a rock still flies its course to the mark', () => {
  const body = { id: 'rock-3', x: 12000, y: 0, z: 0, r: 800 };
  const target = { x: 24000, y: 0, z: 0 };
  const flight = planFlight({ x: 0, y: 0, z: 0 }, target, { yaw: Math.PI / 2 }, { bodies: [body], hullRadius: 300 });
  flight.x = 10800;
  flight.vx = 2500;
  const poses = fly(flight, { wallRadius: 73000 }, 1 / 60, 4000);
  const last = poses[poses.length - 1];
  assert.equal(last.done, true, 'the autopilot still finishes the course');
  assert.equal(flight.hits, 0, 'and a rock is flown round, never hit');
  assert.ok(Math.abs(last.x - target.x) < 0.001, 'ending on the mark the captain named');
});

test('the shell of the sector is a wall, not a seam', () => {
  const flight = planFlight({ x: 0, y: 0, z: 0 }, { x: 90000, y: 0, z: 0 }, { yaw: Math.PI / 2 }, { hullRadius: 500 });
  flight.x = 69900;
  flight.vx = 2000;
  stepFlight(flight, 1 / 60, { wallRadius: 70000 });
  assert.ok(Math.hypot(flight.x, flight.y, flight.z) <= 70000 - 500 + 1e-6, 'the hull stays inside the shell');
  assert.ok(flight.vx <= 0.0001, 'the outward part of its velocity is gone');
});

test('two hulls on converging courses ram: the arena solves it once and both bounce', () => {
  // Head-on: the arena's own OBB/OBB manifold and impulse, solved by the lower id only.
  const a = planFlight({ x: 0, y: 0, z: 0 }, { x: u(60000), y: 0, z: 0 }, { yaw: Math.PI / 2 }, { hullRadius: u(400) });
  const b = planFlight({ x: u(30000), y: 0, z: 0 }, { x: u(-60000), y: 0, z: 0 }, { yaw: -Math.PI / 2 }, { hullRadius: u(400) });
  a.id = 'f1-0';
  b.id = 'f1-1';
  a.x = u(2000);
  b.x = u(2700);
  a.vx = u(3000);
  b.vx = u(-3000);
  const hulls = [a, b];
  let rams = 0;
  for (let frame = 0; frame < 30; frame += 1) {
    stepFlight(a, 1 / 60, { hulls });
    stepFlight(b, 1 / 60, { hulls });
    if (a.lastHit?.kind === 'ship' || b.lastHit?.kind === 'ship') rams += 1;
  }
  assert.ok(rams > 0, 'the two hulls met');
  // One solve per pair: the hit is reported by the lower id, and both were thrown apart by it.
  assert.ok(a.hits >= 1, 'the lower id carries the report');
  assert.ok(a.vx < 0, `the head-on hull is thrown back, got ${a.vx}`);
  assert.ok(b.vx > 0, `and the other is thrown the other way, got ${b.vx}`);
  assert.notEqual(b.lastHit?.kind, 'ship', 'the pair is not solved twice');
});

test('a ram leaves the hull tumbling, and the tumble decays', () => {
  const a = planFlight({ x: 0, y: 0, z: 0 }, { x: u(60000), y: 0, z: 0 }, { yaw: Math.PI / 2 }, { hullRadius: u(400) });
  const b = planFlight({ x: u(30000), y: 0, z: 0 }, { x: u(-60000), y: 0, z: 0 }, { yaw: -Math.PI / 2 }, { hullRadius: u(400) });
  a.id = 'f1-0';
  b.id = 'f1-1';
  a.x = u(2000);
  b.x = u(2700);
  a.vx = u(4000);
  b.vx = u(-1000);
  const hulls = [a, b];
  let peakTumble = 0;
  let peakSpin = 0;
  for (let frame = 0; frame < 40; frame += 1) {
    stepFlight(a, 1 / 60, { hulls });
    stepFlight(b, 1 / 60, { hulls });
    peakTumble = Math.max(peakTumble, Math.abs(a.tumble.z));
    peakSpin = Math.max(peakSpin, Math.abs(a.spin.z));
  }
  assert.ok(peakTumble > 0.001, `the contact torque spun the hull, peak tumble ${peakTumble}`);
  assert.ok(peakSpin > 0.001, `the solver left angular velocity behind, peak spin ${peakSpin}`);
  // No more contacts: the two are apart now, so what remains is the spin bleeding off.
  for (let frame = 0; frame < 120; frame += 1) stepFlight(a, 1 / 60, { hulls: [] });
  assert.ok(Math.abs(a.spin.z) < peakSpin * 0.2, 'and the spin bleeds off within two seconds');
});

test('the gears are the arena order, and a short hop is not flown at full impulse', () => {
  assert.deepEqual(FLIGHT_GEARS.map((gear) => gear.name),
    ['FULL REV', 'ALL STOP', '1/4 IMP', '1/2 IMP', '3/4 IMP', 'FULL IMP']);
  assert.equal(gearForDistance(u(40000)), 5);
  assert.equal(gearForDistance(u(15000)), 4);
  assert.equal(gearForDistance(u(6000)), 3);
  assert.equal(gearForDistance(u(600)), 3);
  const near = planFlight({ x: 0, y: 0, z: 0 }, { x: u(5000), y: 0, z: 0 }, { yaw: Math.PI / 2 });
  const far = planFlight({ x: 0, y: 0, z: 0 }, { x: u(50000), y: 0, z: 0 }, { yaw: Math.PI / 2 });
  assert.ok(FLIGHT_GEARS[near.gear].fraction < FLIGHT_GEARS[far.gear].fraction, 'a hop cruises slower than a haul');
  const poses = fly(near);
  assert.ok(poses.every((pose) => pose.gear !== 'FULL IMP'), 'a hop never shows full impulse');
  assert.ok(Math.max(...poses.map((pose) => pose.speed)) <= FLIGHT.maxSpeed * FLIGHT_GEARS[near.gear].fraction * 1.001,
    'and it never exceeds the band it chose');
});

test('a warship is slower and turns wider than a fighter on the same course', () => {
  // On a long haul the class's own top speed binds, so the difference is the drive, not the brake.
  const target = { x: u(200000), y: 0, z: 0 };
  const fighter = planFlight({ x: 0, y: 0, z: 0 }, target, { yaw: Math.PI / 2 }, { profile: CLASS_PROFILE.fighter });
  const warship = planFlight({ x: 0, y: 0, z: 0 }, target, { yaw: Math.PI / 2 }, { profile: CLASS_PROFILE.warship });
  const a = fly(fighter, {}, 1 / 30, 900);
  const b = fly(warship, {}, 1 / 30, 900);
  assert.ok(Math.max(...a.map((p) => p.speed)) > Math.max(...b.map((p) => p.speed)), 'the fighter is faster');
  // And a hull with a slower turn band spends longer swinging onto the same bearing.
  const turnA = planFlight({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: u(-40000) }, { yaw: 0 }, { profile: CLASS_PROFILE.fighter });
  const turnB = planFlight({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: u(-40000) }, { yaw: 0 }, { profile: CLASS_PROFILE.warship });
  for (let i = 0; i < 30; i += 1) {
    stepFlight(turnA, 1 / 60);
    stepFlight(turnB, 1 / 60);
  }
  assert.ok(Math.abs(shortWay(turnA.yaw, Math.PI)) < Math.abs(shortWay(turnB.yaw, Math.PI)),
    'the fighter is round its turn sooner');
});

test('a mark above the plane is a climb: the nose pitches up and the hull gains height', () => {
  const flight = planFlight({ x: 0, y: 0, z: 0 }, { x: 0, y: u(20000), z: u(20000) }, { yaw: 0, pitch: 0 });
  const poses = fly(flight);
  const climbing = poses.find((pose) => pose.throttle > 0.2);
  assert.ok(climbing.pitch > 0.4, `nose up the climb, got ${climbing.pitch}`);
  const last = poses[poses.length - 1];
  assert.ok(Math.abs(last.y - u(20000)) < 0.001, 'and it arrives at the height it was sent to');
});

test('a hull already on its mark flies nowhere', () => {
  const flight = planFlight({ x: 500, y: 0, z: 500 }, { x: 500, y: 0, z: 500 }, { yaw: 1 });
  assert.equal(flight.phase, 'done');
  assert.equal(stepFlight(flight, 1 / 60).done, true);
});

test('every legal course in a sector is flown to its mark, and not one of them touches a rock', () => {
  // The real terrain of a sector: a world in the middle and a belt around it, at the game's own
  // scale. No captain can name a mark inside the world — the order rule refuses it — so the grid
  // is every legal mark a click could make, from five very different parking places.
  const world = { wallRadius: 73050 };
  const bodies = [
    { id: 'world', x: 0, y: 0, z: 0, r: 5000 },
    { id: 'r1', x: 12000, y: 0, z: 9000, r: 700 },
    { id: 'r2', x: -15000, y: 0, z: 14000, r: 900 },
  ];
  const inside = (point) => Math.hypot(point.x, point.y, point.z) < 9000;
  const blocked = (point) => bodies.some((body) => Math.hypot(point.x - body.x, point.y - body.y, point.z - body.z) < body.r + 900);
  let flown = 0;
  let stuck = 0;
  let contacts = 0;
  for (const from of [{ x: 18000, y: 0, z: 0 }, { x: -20000, y: 0, z: 5000 }, { x: 0, y: 0, z: 24000 }]) {
    for (let k = 0; k < 8; k += 1) {
      const angle = (k / 8) * Math.PI * 2;
      for (const distance of [4000, 12000, 30000]) {
        for (const lift of [0, 4000, -4000]) {
          const to = { x: from.x + Math.cos(angle) * distance, y: from.y + lift, z: from.z + Math.sin(angle) * distance };
          if (inside(to) || blocked(to)) continue;
          const flight = planFlight(from, to, { yaw: angle + 1.2, pitch: 0 }, { bodies, hullRadius: 500 });
          for (let i = 0; i < 4000 && !flight.done; i += 1) stepFlight(flight, 1 / 60, world);
          flown += 1;
          if (!flight.done) stuck += 1;
          if (flight.hits) contacts += 1;
        }
      }
    }
  }
  assert.ok(flown > 120, `the grid is wide enough to mean something, got ${flown}`);
  assert.equal(stuck, 0, 'no legal course is left unfinished');
  // The autopilot does not "usually" miss: a rock or a world is impossible to touch.
  assert.equal(contacts, 0, `no course may touch a body, got ${contacts}/${flown}`);
});

test('a mark inside a rock or a world is slid out to its skin, and the course still ends there', () => {
  const rock = { id: 'rock-4', x: 10000, y: 0, z: 0, r: 900 };
  const world = { id: 'world', x: 0, y: 0, z: 24000, r: 3000 };
  const hull = 400;
  // Aimed at the rock's own centre — the worst a click can do.
  const atRock = planFlight({ x: 0, y: 0, z: 0 }, { x: rock.x, y: 0, z: rock.z }, { yaw: Math.PI / 2 }, { bodies: [rock], hullRadius: hull });
  const rockFloor = rock.r + hull * FLIGHT.bodySkin + FLIGHT.bodyPad;
  const toRock = Math.hypot(atRock.to.x - rock.x, atRock.to.y - rock.y, atRock.to.z - rock.z);
  assert.ok(Math.abs(toRock - rockFloor) < 1e-6, `the mark sits on the rock's skin, got ${toRock}`);
  assert.ok(atRock.to.x < rock.x, 'and on the side the course came from');
  const poses = fly(atRock, { wallRadius: 73000 });
  assert.equal(poses[poses.length - 1].done, true, 'so a mark on an asteroid is a course that can be finished');
  assert.equal(atRock.hits, 0, 'flown without touching anything');

  // The same for a world, which is only a much larger body.
  const atWorld = planFlight({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: world.z }, { yaw: 0 }, { bodies: [world], hullRadius: hull });
  const worldFloor = world.r + hull * FLIGHT.bodySkin + FLIGHT.bodyPad;
  const toWorld = Math.hypot(atWorld.to.x - world.x, atWorld.to.y - world.y, atWorld.to.z - world.z);
  assert.ok(Math.abs(toWorld - worldFloor) < 1e-6, `the mark sits on the world's skin, got ${toWorld}`);
  assert.ok(atWorld.to.z < world.z, 'on the near side of it');
  const worldPoses = fly(atWorld, { wallRadius: 73000 }, 1 / 60, 6000);
  assert.equal(worldPoses[worldPoses.length - 1].done, true, 'and that course finishes too');
  assert.equal(atWorld.hits, 0, 'without touching the world');
});

test('the nose vector is the attitude the hull was given', () => {
  const nose = noseOf({ yaw: Math.PI / 2, pitch: 0 });
  assert.ok(Math.abs(nose.x - 1) < 1e-9 && Math.abs(nose.z) < 1e-9 && Math.abs(nose.y) < 1e-9);
});
