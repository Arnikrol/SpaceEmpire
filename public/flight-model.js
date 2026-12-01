/**
 * The arena's flight, ported whole: a drive that spools, a hull that carries its mass, attitude
 * jets that swing it, and rocks that stop it.
 *
 * The Battleships arena flies a ship with three numbers and one rule. The numbers are its
 * acceleration along the nose (13 u/s²), the damping that bleeds off anything lateral (2.4/s) and
 * the rate its jets swing the hull (roll 1.64, pitch 1.16, yaw 0.55 rad/s, eased at 4.5/s). The
 * rule is that a hull never changes direction without turning: the helm commands a *rate*, the
 * hull leans into it, and only then does the nose pull the velocity round.
 *
 * SpaceEmpire's sector is the arena at `SECTOR_SCALE` — 2435 × 30 units of radius — so every
 * length and speed here is the arena's own multiplied by that scale. The time constants and the
 * angular rates are untouched, which is what keeps the *motion* identical: the same spool to full
 * impulse, the same heavy drift, the same banked turn.
 *
 * The one difference is the helm. There is no stick: a captain names a point in the sector and the
 * autopilot flies the arena's physics to it — the nose swings onto the bearing on the attitude
 * jets, the drive opens to the fastest speed that still brakes in what is left, and the mark's own
 * altitude is respected, because a course is a point in three dimensions, not a lane.
 *
 * Pure numbers, no renderer, so every claim here is a test in `tests/flight-model.test.js`.
 */
import { SECTOR_REACH, SECTOR_SCALE } from './scale.js';
import { obbOBB, obbSphere, resolveCollisionPair, sphereSphere, vec } from './collision.js';

/**
 * The scene is the arena at `SECTOR_SCALE`; the drive is the arena's own table drawn at six times
 * that again, and at the sector's reach again on top (`SECTOR_REACH`): the sphere a sector gives a
 * captain is ten times the old one, so the drive is ten times faster and every trajectory keeps
 * exactly the shape the arena gives it — the same five-second spool, the same drift, the same
 * banked swing — while a course across a sector still takes the few seconds a captain will watch.
 */
export const FLIGHT_SCALE = SECTOR_SCALE * 6 * SECTOR_REACH;

/**
 * The arena's own flight table (`FLIGHT` and `FLIGHT_BASE` in `arena.html`), with its two lengths
 * scaled. `maxSpeed` 66 and `accelForward` 13 are the arena's numbers; the jet rates are radians a
 * second and are the same numbers the arena flies.
 */
export const FLIGHT = Object.freeze({
  maxSpeed: 66 * FLIGHT_SCALE,
  accelForward: 13 * FLIGHT_SCALE,
  accelBrake: 9 * FLIGHT_SCALE,
  /** Anything not along the nose bleeds off at this rate — the arena's `lateralDamping`. */
  lateralDamping: 2.4,
  // The rates carry the sector's reach too: a trajectory is a shape, and a hull that crossed the
  // old arena in five seconds cannot be given ten times the speed and the same turn rate — its
  // turns would then be a hundred times wider and no course could be laid anywhere near its mark.
  // Speed, thrust and the helm all scale together, so the shape is the arena's, at any size.
  yawRate: 0.55 * SECTOR_REACH,
  pitchRate: 1.16 * SECTOR_REACH,
  rollRate: 1.64 * SECTOR_REACH,
  /** How fast a commanded rate is reached: no snap, no drift when the command centres. */
  helmResponse: 4.5 * SECTOR_REACH,
  /** A course is flown at an attitude, not a heading: the nose may climb or dive to the mark. */
  pitchLimit: 1.35,
  /** How much bank a hull lays into a commanded yaw (radians per rad/s), and its ceiling. */
  bankPerYaw: 1.05,
  bankMax: 0.6,
  /** The autopilot's own numbers: how close is "there", and how much room it gives a rock. */
  arrive: 800 * SECTOR_REACH,
  clearance: 1.7,
  /**
   * The skin a body is *held* at, whatever the helm does. The steering aim keeps a wide corridor
   * (`clearance`), but a curved course can still cut a corner, so this is the floor under it: the
   * swept radius of the hull's own box (its corner is `hypot(0.9, 0.45, 0.45) ≈ 1.1` hull radii from
   * the centre) plus a pad, and a hull is never allowed inside it. Rocks and worlds are therefore
   * not *usually* missed — they are impossible to touch, which is what an autopilot is for.
   */
  bodySkin: 1.15,
  bodyPad: 80,
  /** The slowest the cockpit will fly the last stretch: a course ends in seconds, never in a crawl. */
  creep: 700 * SECTOR_REACH,
  /**
   * The arena's contact numbers, in its own units: ship against ship is a springier, more glancing
   * bounce than ship against rock, and a hit past these speeds is a *bump* worth a spark and a
   * shake. The thresholds are the arena's (`> 0.25` and `> 0.5` of its units a second), scaled with
   * everything else — so the same nibble that would not have made the arena flinch does not here.
   */
  bumpShip: 0.25 * FLIGHT_SCALE,
  bumpRock: 0.5 * FLIGHT_SCALE,
  shipBounce: Object.freeze({ restitution: 0.55, friction: 0.18, torque: 0.7 }),
  rockBounce: Object.freeze({ restitution: 0.5, friction: 0.25, torque: 0.5 }),
  /** How fast a hull's tumble bleeds off after a hit, and how hard a bump can spin it (arena rad/s). */
  tumbleDecay: 2.4,
  maxTumble: 2.4,
});

/**
 * The impulse gears, in the arena's order and with its fractions. The autopilot selects one by the
 * distance left; the console's flight strip prints the one it is using.
 */
export const FLIGHT_GEARS = Object.freeze([
  Object.freeze({ name: 'FULL REV', fraction: -0.25 }),
  Object.freeze({ name: 'ALL STOP', fraction: 0 }),
  Object.freeze({ name: '1/4 IMP', fraction: 0.25 }),
  Object.freeze({ name: '1/2 IMP', fraction: 0.5 }),
  Object.freeze({ name: '3/4 IMP', fraction: 0.75 }),
  Object.freeze({ name: 'FULL IMP', fraction: 1 }),
]);

/**
 * Which gear the autopilot cruises in for the distance it still has to fly. The bands are lengths,
 * so they carry the sector's reach with them: a hop that used to be a half-second dash is still a
 * half-second dash in a sector ten times as wide.
 */
export function gearForDistance(distance) {
  const d = Number(distance) / SECTOR_REACH;
  if (d > 26000) return 5;
  if (d > 12000) return 4;
  if (d > 4500) return 3;
  if (d > 1200) return 2;
  return 3;
}

/** A class's flight identity, as the arena's class band expresses it. */
export const CLASS_PROFILE = Object.freeze({
  fighter: Object.freeze({ speed: 1, turn: 1, pitch: 1 }),
  warship: Object.freeze({ speed: 0.86, turn: 0.7, pitch: 0.78 }),
  destroyer: Object.freeze({ speed: 0.74, turn: 0.52, pitch: 0.62 }),
});

const TAU = Math.PI * 2;
const clamp = (value, lo, hi) => (value < lo ? lo : value > hi ? hi : value);
const clamp01 = (value) => clamp(Number.isFinite(value) ? value : 0, 0, 1);

/** The short way round from one angle to another, in `(-π, π]`. */
export function shortWay(from, to) {
  let delta = (to - from + Math.PI) % TAU;
  if (delta < 0) delta += TAU;
  return delta - Math.PI;
}

/** The attitude whose nose points from `from` at `to`: yaw about the vertical, pitch above it. */
export function attitudeTo(from, to) {
  const dx = (to.x ?? 0) - (from.x ?? 0);
  const dy = (to.y ?? 0) - (from.y ?? 0);
  const dz = (to.z ?? 0) - (from.z ?? 0);
  return { yaw: Math.atan2(dx, dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
}

/** The nose a hull with this attitude points down, unit length — the arena's `forwardOf`. */
export function noseOf(flight) {
  const cos = Math.cos(flight.pitch);
  return { x: Math.sin(flight.yaw) * cos, y: Math.sin(flight.pitch), z: Math.cos(flight.yaw) * cos };
}

/** How far a hull's centre must stay from a body's centre: the body, the hull's own box, a pad. */
const bodyFloor = (body, hull) => (body.r ?? 0) + hull * FLIGHT.bodySkin + FLIGHT.bodyPad;

/**
 * A mark a hull can actually sit on: one that a rock or a world has swallowed is slid out to the
 * body's skin, along the line it was named from. A captain may click the asteroid; the course still
 * ends beside it instead of circling a point it can never reach.
 */
export function holdClear(point, bodies = [], hullRadius = 0, from = null) {
  let out = { x: point.x, y: point.y, z: point.z };
  if (!bodies.length || hullRadius <= 0) return out;
  for (const body of bodies) {
    const floor = bodyFloor(body, hullRadius);
    let dx = out.x - body.x;
    let dy = out.y - body.y;
    let dz = out.z - body.z;
    let distance = Math.hypot(dx, dy, dz);
    if (distance >= floor) continue;
    if (distance < 1e-6) {
      // The mark is the body's own centre: push it out along the course it was named from.
      dx = (from?.x ?? 0) - body.x;
      dy = (from?.y ?? 0) - body.y;
      dz = (from?.z ?? 0) - body.z;
      distance = Math.hypot(dx, dy, dz);
      if (distance < 1e-6) {
        dx = 0;
        dy = 1;
        dz = 0;
        distance = 1;
      }
    }
    out = {
      x: body.x + (dx / distance) * floor,
      y: body.y + (dy / distance) * floor,
      z: body.z + (dz / distance) * floor,
    };
  }
  return out;
}

/**
 * Plan a flight from where a hull is parked to the mark it was given.
 *
 * `attitude` is the hull's own nose, so a course laid across its bow is a swing before it is a
 * thrust. `profile` is the class band; `bodies` are the rocks and the world the autopilot has to
 * fly around, each `{ x, y, z, r }`; `hullRadius` is how much room the hull itself takes.
 */
export function planFlight(from, to, attitude = {}, { profile = CLASS_PROFILE.fighter, bodies = [], hullRadius = 0, hullLength = 0 } = {}) {
  const start = { x: from.x ?? 0, y: from.y ?? 0, z: from.z ?? 0 };
  // A mark inside a rock or a world is not a place a hull can be: it is slid out to the skin.
  const end = holdClear({ x: to.x ?? 0, y: to.y ?? 0, z: to.z ?? 0 }, bodies, hullRadius, start);
  const distance = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
  const arrived = distance <= FLIGHT.arrive;
  return {
    from: start,
    to: end,
    distance,
    initial: distance,
    bearing: attitudeTo(start, end),
    yaw: Number(attitude.yaw) || 0,
    pitch: Number(attitude.pitch) || 0,
    roll: 0,
    rateYaw: 0,
    ratePitch: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    x: start.x,
    y: start.y,
    z: start.z,
    speed: 0,
    throttle: 0,
    gear: gearForDistance(distance),
    profile,
    bodies,
    hullRadius,
    // The hull's own frame, so a contact is solved against the shape the captain sees: an
    // OBB box as long as the model and as wide as its collision radius, not a single sphere.
    hullLength: hullLength > 0 ? hullLength : Math.max(1, hullRadius * 2),
    spin: { x: 0, y: 0, z: 0 },
    tumble: { x: 0, y: 0, z: 0 },
    hits: 0,
    lastHit: null,
    lastHitAt: 0,
    phase: arrived ? 'done' : 'run',
    done: arrived,
  };
}

/**
 * The autopilot's aim point: the mark itself, unless a rock stands on the line to it — then the aim
 * is a point on the clearance circle around that rock, half a radian round the hull's side of it, so
 * the hull banks and flies *around* the obstacle instead of into it. That is how a captain flies a
 * course past an asteroid without the collision being the thing that turned him.
 *
 * The choice has hysteresis: once a hull is going round a rock it keeps it as its business until the
 * corridor is comfortably clear, so the aim cannot flap between the mark and the sidestep.
 */
export function steerPoint(flight) {
  const to = flight.to;
  const span = Math.hypot(to.x - flight.x, to.y - flight.y, to.z - flight.z);
  if (span < 1) return { x: to.x, y: to.y, z: to.z };
  const dir = {
    x: (to.x - flight.x) / span,
    y: (to.y - flight.y) / span,
    z: (to.z - flight.z) / span,
  };
  let blocking = null;
  let deepest = 0;
  const hull = flight.hullRadius ?? 0;
  for (const body of flight.bodies ?? []) {
    const surface = (body.r ?? 0) + hull;
    const toBody = Math.hypot(to.x - body.x, to.y - body.y, to.z - body.z);
    // A mark that sits on the body's skin *is* the place to be: `holdClear` puts a mark inside a
    // body there, and a hull sent to it must not try to fly round the body it is bound for.
    if (toBody <= bodyFloor(body, hull) + FLIGHT.bodyPad) continue;
    const rel = { x: body.x - flight.x, y: body.y - flight.y, z: body.z - flight.z };
    const ahead = rel.x * dir.x + rel.y * dir.y + rel.z * dir.z;
    if (ahead <= 0 || ahead > span) continue;
    const closest = { x: rel.x - dir.x * ahead, y: rel.y - dir.y * ahead, z: rel.z - dir.z * ahead };
    const gap = Math.hypot(closest.x, closest.y, closest.z);
    // The corridor is a share of the stone's own size, not of a fixed length: a giant needs a wide
    // berth and a pebble does not, and neither may depend on how far the mark happens to be.
    const need = Math.max(bodyFloor(body, hull) + FLIGHT.bodyPad, (body.r ?? 0) * FLIGHT.clearance + hull * 1.2);
    // Once committed to a rock, a hull stays committed until the corridor is properly clear.
    if (gap >= need * (flight.avoiding ? 0.62 : 1)) continue;
    const depth = need - gap;
    if (depth > deepest) {
      deepest = depth;
      // The orbit may never be wider than the gap left to the mark, or a course laid beside a
      // world could only ever circle it.
      const room = Math.max(need * 0.5, toBody - FLIGHT.arrive);
      blocking = { body, need: Math.max(surface + FLIGHT.bodyPad * 2, Math.min(need, room)) };
    }
  }
  flight.avoiding = Boolean(blocking);
  if (!blocking) return { x: to.x, y: to.y, z: to.z };

  // Fly the clearance circle: from where the hull is around the rock, half a radian along the short
  // arc toward the mark. The tangent of an orbit always clears the rock, whatever the approach.
  const { body, need } = blocking;
  let around = {
    x: flight.x - body.x,
    y: flight.y - body.y,
    z: flight.z - body.z,
  };
  let radius = Math.hypot(around.x, around.y, around.z);
  if (radius < 1e-3) {
    around = { x: -dir.z, y: 0, z: dir.x };
    radius = 1;
  }
  around = { x: around.x / radius, y: around.y / radius, z: around.z / radius };
  const reach = Math.hypot(to.x - body.x, to.y - body.y, to.z - body.z) || 1;
  const home = {
    x: (to.x - body.x) / reach,
    y: (to.y - body.y) / reach,
    z: (to.z - body.z) / reach,
  };
  let axis = {
    x: around.y * home.z - around.z * home.y,
    y: around.z * home.x - around.x * home.z,
    z: around.x * home.y - around.y * home.x,
  };
  const axisLength = Math.hypot(axis.x, axis.y, axis.z);
  if (axisLength < 1e-4) axis = { x: 0, y: 1, z: 0 };
  else axis = { x: axis.x / axisLength, y: axis.y / axisLength, z: axis.z / axisLength };
  const step = 0.5;
  const cos = Math.cos(step);
  const sin = Math.sin(step);
  // Rodrigues: the bearing swung toward the mark about the axis they share.
  const tangent = {
    x: axis.y * around.z - axis.z * around.y,
    y: axis.z * around.x - axis.x * around.z,
    z: axis.x * around.y - axis.y * around.x,
  };
  const swung = {
    x: around.x * cos + tangent.x * sin,
    y: around.y * cos + tangent.y * sin,
    z: around.z * cos + tangent.z * sin,
  };
  return {
    x: body.x + swung.x * need,
    y: body.y + swung.y * need,
    z: body.z + swung.z * need,
  };
}

/**
 * The helm: command a rate toward the bearing, ease into it, and lean the hull into the turn — the
 * arena's `flightSteer`, with the autopilot in place of the stick.
 */
function steer(flight, bearing, dt) {
  const ease = 1 - Math.exp(-FLIGHT.helmResponse * dt);
  const { turn, pitch: pitchBand } = flight.profile;
  const yawWanted = clamp(shortWay(flight.yaw, bearing.yaw) / 0.4, -FLIGHT.yawRate * turn, FLIGHT.yawRate * turn);
  const pitchWanted = clamp(
    (bearing.pitch - flight.pitch) / 0.4,
    -FLIGHT.pitchRate * pitchBand,
    FLIGHT.pitchRate * pitchBand,
  );
  flight.rateYaw += (yawWanted - flight.rateYaw) * ease;
  flight.ratePitch += (pitchWanted - flight.ratePitch) * ease;
  flight.yaw += flight.rateYaw * dt;
  flight.pitch = clamp(flight.pitch + flight.ratePitch * dt, -FLIGHT.pitchLimit, FLIGHT.pitchLimit);
  // The lean is the turn: a hull banks into its swing and levels out when it is on the bearing.
  flight.roll = clamp(-flight.rateYaw * FLIGHT.bankPerYaw, -FLIGHT.bankMax, FLIGHT.bankMax);
}

/**
 * Set a hull down on a body's skin if a step ever put it inside one. This is not the collision
 * solver — that is for hull against hull — it is the autopilot's guarantee: a rock or a world is
 * something a course flies *around*, never something it bounces off. The inward part of the
 * velocity is dropped and the rest kept, so a hull that is pushed into a rock slides along it.
 */
function holdOff(flight) {
  const bodies = flight.bodies ?? [];
  const hull = flight.hullRadius ?? 0;
  if (!bodies.length || hull <= 0) return;
  for (const body of bodies) {
    const floor = bodyFloor(body, hull);
    const dx = flight.x - body.x;
    const dy = flight.y - body.y;
    const dz = flight.z - body.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance >= floor) continue;
    // At the body's own centre there is no radial to push along; the nose is the way out.
    const normal = distance > 1e-6
      ? { x: dx / distance, y: dy / distance, z: dz / distance }
      : noseOf(flight);
    flight.x = body.x + normal.x * floor;
    flight.y = body.y + normal.y * floor;
    flight.z = body.z + normal.z * floor;
    const inward = flight.vx * normal.x + flight.vy * normal.y + flight.vz * normal.z;
    if (inward < 0) {
      flight.vx -= normal.x * inward;
      flight.vy -= normal.y * inward;
      flight.vz -= normal.z * inward;
    }
    flight.avoiding = true;
  }
}

/**
 * Advance a flight by `dt` seconds: the arena's drive, the arena's mass, and the arena's rocks.
 *
 * `world` is `{ wallRadius }` — the shell a course may not cross — and the flight carries its own
 * `bodies`. The return value is the pose the view draws: position, attitude, bank, throttle, gear.
 */
export function stepFlight(flight, dt, { wallRadius = 0, hulls = [] } = {}) {
  if (flight.phase === 'done') return poseOf(flight);
  const step = Math.max(0, Math.min(Number(dt) || 0, 0.1));
  flight.flown = (flight.flown ?? 0) + step;
  flight.lastHit = null;
  flight.bumpCooldown = Math.max(0, (flight.bumpCooldown ?? 0) - step);

  const aim = steerPoint(flight);
  flight.bearing = attitudeTo(flight, aim);
  steer(flight, flight.bearing, step);

  const remaining = Math.hypot(flight.to.x - flight.x, flight.to.y - flight.y, flight.to.z - flight.z);
  const full = FLIGHT.maxSpeed * flight.profile.speed;
  // The cruise band is chosen for the leg, so a short hop is not flown at full impulse and a haul
  // is; braking still overrides it, and the strip prints the band the drive is on.
  flight.gear = gearForDistance(remaining);
  const top = full * FLIGHT_GEARS[flight.gear].fraction;

  // The drive: along the nose only, the lateral part bleeding off — the arena's `flightDrive`.
  const nose = noseOf(flight);
  const along0 = flight.vx * nose.x + flight.vy * nose.y + flight.vz * nose.z;
  const bleed = Math.exp(-FLIGHT.lateralDamping * step);
  const lateral = {
    x: (flight.vx - nose.x * along0) * bleed,
    y: (flight.vy - nose.y * along0) * bleed,
    z: (flight.vz - nose.z * along0) * bleed,
  };

  // Brake for the mark: the fastest speed from which the drive can still stop in what is left —
  // and the drive is only asked for while the nose is near the bearing, so a hull that has to
  // swing wide bleeds its speed instead of carving a circle around the mark forever. On the last
  // stretch the cockpit keeps a healthy closing speed, so a course ends in seconds, not in a creep.
  const error = Math.hypot(shortWay(flight.yaw, flight.bearing.yaw), flight.bearing.pitch - flight.pitch);
  const facing = clamp(Math.cos(error), 0, 1);
  const braking = Math.sqrt(2 * FLIGHT.accelBrake * Math.max(0, remaining - FLIGHT.arrive));
  const closing = Math.max(remaining * 2.2, FLIGHT.creep);
  let wanted = Math.min(top, braking) * facing;
  // The last stretch keeps a healthy closing speed, but never one the drive cannot still stop:
  // `braking` is exactly the fastest a hull can be going and still halt on the mark, so asking for
  // more is how a course used to sail past its own mark and come back for it.
  if (facing > 0.75) wanted = Math.max(wanted, Math.min(top, closing, Math.max(braking, FLIGHT.creep)));
  let along = along0;
  const rate = wanted > along ? FLIGHT.accelForward : FLIGHT.accelBrake;
  along += Math.sign(wanted - along) * Math.min(Math.abs(wanted - along), rate * step);

  flight.vx = nose.x * along + lateral.x;
  flight.vy = nose.y * along + lateral.y;
  flight.vz = nose.z * along + lateral.z;
  flight.x += flight.vx * step;
  flight.y += flight.vy * step;
  flight.z += flight.vz * step;
  // The autopilot's hard floor: a body is never entered, whatever the helm or a nudge did. The hull
  // is set down on the skin and the inward part of its velocity is dropped, so it slides along the
  // rock instead of bouncing off it — the collision solver stays underneath for hull against hull.
  holdOff(flight);
  flight.speed = Math.hypot(flight.vx, flight.vy, flight.vz);
  flight.throttle = clamp01(Math.abs(along) / Math.max(1e-6, FLIGHT.maxSpeed * flight.profile.speed));

  contact(flight, wallRadius, hulls);

  // A bump leaves the hull tumbling: the solver's contact torque spins it, and the spin bleeds off
  // the way the arena's angular damping does, so a scrape is a wobble and a crash is a tumble.
  if (flight.spin) {
    const decay = Math.exp(-FLIGHT.tumbleDecay * step);
    flight.tumble.x = (flight.tumble.x + flight.spin.x * step) * decay;
    flight.tumble.y = (flight.tumble.y + flight.spin.y * step) * decay;
    flight.tumble.z = (flight.tumble.z + flight.spin.z * step) * decay;
    flight.spin.x *= decay;
    flight.spin.y *= decay;
    flight.spin.z *= decay;
    const limit = FLIGHT.maxTumble;
    for (const axis of ['x', 'y', 'z']) {
      flight.tumble[axis] = clamp(flight.tumble[axis], -limit * 2, limit * 2);
      flight.spin[axis] = clamp(flight.spin[axis], -limit, limit);
    }
  }

  if (Math.hypot(flight.to.x - flight.x, flight.to.y - flight.y, flight.to.z - flight.z) <= FLIGHT.arrive) {
    flight.phase = 'done';
    flight.done = true;
    flight.x = flight.to.x;
    flight.y = flight.to.y;
    flight.z = flight.to.z;
    flight.vx = 0;
    flight.vy = 0;
    flight.vz = 0;
    flight.speed = 0;
    flight.throttle = 0;
    flight.roll = 0;
    flight.spin = { x: 0, y: 0, z: 0 };
    flight.tumble = { x: 0, y: 0, z: 0 };
  }
  return poseOf(flight);
}

/**
 * A hull's own box, in the arena's shape: a quaternion frame plus half extents. The long axis is
 * the nose (+x), so a glancing hit near the bow spins the ship, just as the arena's OBB does.
 */
function hullBox(flight) {
  const hull = Math.max(1, flight.hullRadius ?? 1);
  // The box fits *inside* the hull's own sphere, because that sphere is what the autopilot flies
  // clear of: a box longer than the sphere would clip rocks the course had already avoided.
  return {
    center: { x: flight.x, y: flight.y, z: flight.z },
    halfExtents: { x: hull * 0.9, y: hull * 0.45, z: hull * 0.45 },
    quaternion: quaternionOf(flight),
  };
}

/** The collision box a flight is solved with, for tests and for the view's contact probe. */
export const hullBoxOf = (flight) => hullBox(flight);

/** The rotation that takes a box's own +x onto the hull's nose, as a quaternion. */
function quaternionOf(flight) {
  const forward = noseOf(flight);
  // axis = (+x) × forward, and the angle between them.
  const axis = { x: 0, y: forward.z, z: -forward.y };
  const angle = Math.acos(Math.max(-1, Math.min(1, forward.x)));
  const axisLength = Math.hypot(axis.x, axis.y, axis.z);
  if (axisLength < 1e-6) return forward.x >= 0 ? { x: 0, y: 0, z: 0, w: 1 } : { x: 0, y: 1, z: 0, w: 0 };
  const half = Math.sin(angle / 2) / axisLength;
  return { x: axis.x * half, y: axis.y * half, z: axis.z * half, w: Math.cos(angle / 2) };
}

/** A flight seen as a collision body: the arena's solver moves these three objects directly. */
const bodyOf = (flight) => ({
  position: { x: flight.x, y: flight.y, z: flight.z },
  velocity: { x: flight.vx, y: flight.vy, z: flight.vz },
  angular: flight.spin,
});

/** Write the solver's answer back onto the flight. */
function applyBody(flight, body) {
  flight.x = body.position.x;
  flight.y = body.position.y;
  flight.z = body.position.z;
  flight.vx = body.velocity.x;
  flight.vy = body.velocity.y;
  flight.vz = body.velocity.z;
  flight.speed = Math.hypot(flight.vx, flight.vy, flight.vz);
}

/**
 * Rocks, the shell and the other hulls are solid, and they are solved with **the arena's own
 * collision code**, not an approximation of it: `collision.js` is the module the Battleships arena
 * flies with (`obbSphere` for a hull against a rock, `obbOBB` for hull against hull, and
 * `resolveCollisionPair` for the impulse, the friction and the contact torque that makes a bump
 * spin a ship). The numbers are the arena's too — a ship-to-ship hit is springier and more glancing
 * than a rock, and the thresholds that decide what counts as a bump at all are the arena's.
 *
 * `others` are the courses being flown beside this one, so two hulls on converging courses actually
 * meet. A pair is solved once, by the hull with the smaller id, and both are moved by it.
 */
function contact(flight, wallRadius, others = []) {
  const hull = flight.hullRadius ?? 0;
  const body = bodyOf(flight);
  const box = hullBox(flight);
  let bumped = null;

  // The shell: a boundary, not a body. The arena has no outer wall — SpaceEmpire's sector does —
  // so this stays a clamp with the outward part of the velocity removed, and it is reported like
  // any other contact so the view can shake on it.
  if (wallRadius > 0 && hull > 0) {
    const radius = Math.hypot(body.position.x, body.position.y, body.position.z);
    const limit = Math.max(1, wallRadius - hull);
    if (radius > limit) {
      const press = limit / radius;
      body.position.x *= press;
      body.position.y *= press;
      body.position.z *= press;
      const outward = { x: body.position.x / limit, y: body.position.y / limit, z: body.position.z / limit };
      const pushing = body.velocity.x * outward.x + body.velocity.y * outward.y + body.velocity.z * outward.z;
      if (pushing > 0) {
        body.velocity.x -= outward.x * pushing;
        body.velocity.y -= outward.y * pushing;
        body.velocity.z -= outward.z * pushing;
      }
      bumped = {
        kind: 'world',
        speed: Math.abs(pushing),
        normal: outward,
        point: { ...body.position },
      };
    }
  }

  // Rocks: OBB against sphere, the arena's `obbSphere`.
  for (const rock of flight.bodies ?? []) {
    const sphere = { x: rock.x, y: rock.y, z: rock.z };
    if (!sphereSphere(body.position, hull + (rock.r ?? 0), sphere, 0)) continue;
    const manifold = obbSphere(box, sphere, rock.r ?? 0);
    if (!manifold) continue;
    const staticBody = { position: sphere, velocity: vec(0, 0, 0) };
    const result = resolveCollisionPair(body, staticBody, manifold, { ...FLIGHT.rockBounce, staticB: true });
    if (result && result.relativeSpeed > (bumped?.speed ?? 0)) {
      bumped = {
        kind: 'rock',
        id: rock.id ?? null,
        speed: result.relativeSpeed,
        normal: manifold.normal,
        point: {
          x: sphere.x + manifold.normal.x * (rock.r ?? 0),
          y: sphere.y + manifold.normal.y * (rock.r ?? 0),
          z: sphere.z + manifold.normal.z * (rock.r ?? 0),
        },
      };
    }
  }

  // Other hulls: broad sphere, then OBB against OBB with the impact direction as the preference.
  for (const other of others) {
    if (!other || other === flight || other.phase === 'done') continue;
    if (String(other.id) < String(flight.id)) continue; // one solve per pair, by the lower id
    const otherHull = other.hullRadius ?? 0;
    if (!sphereSphere(body.position, hull + otherHull, { x: other.x, y: other.y, z: other.z }, 0)) continue;
    const otherBody = bodyOf(other);
    const relative = {
      x: otherBody.velocity.x - body.velocity.x,
      y: otherBody.velocity.y - body.velocity.y,
      z: otherBody.velocity.z - body.velocity.z,
    };
    const manifold = obbOBB(box, hullBox(other), relative);
    if (!manifold) continue;
    const result = resolveCollisionPair(body, otherBody, manifold, FLIGHT.shipBounce);
    if (!result) continue;
    applyBody(other, otherBody);
    if (result.relativeSpeed > (bumped?.speed ?? 0)) {
      bumped = {
        kind: 'ship',
        id: other.id ?? null,
        speed: result.relativeSpeed,
        normal: manifold.normal,
        point: {
          x: (body.position.x + otherBody.position.x) / 2,
          y: (body.position.y + otherBody.position.y) / 2,
          z: (body.position.z + otherBody.position.z) / 2,
        },
      };
    }
  }

  applyBody(flight, body);
  if (!bumped) return;
  // The arena rate-limits its bump feedback (`flight.bump = 0.22`), because a hull resting against
  // a rock would otherwise spark sixty times a second. Contact still counts; the *report* is what
  // the cooldown guards.
  if ((flight.bumpCooldown ?? 0) > 0) return;
  const floor = bumped.kind === 'ship' ? FLIGHT.bumpShip : FLIGHT.bumpRock;
  if (bumped.speed <= floor) return;
  flight.bumpCooldown = 0.22;
  flight.hits += 1;
  flight.lastHit = bumped;
  flight.lastHitAt = flight.flown ?? 0;
}

function poseOf(flight) {
  return {
    x: flight.x,
    y: flight.y,
    z: flight.z,
    yaw: flight.yaw,
    pitch: flight.pitch,
    // The bank is the turn; the tumble is what a hit left behind. A captain sees both.
    roll: flight.roll + (flight.tumble?.z ?? 0),
    speed: flight.speed,
    throttle: flight.throttle,
    gear: FLIGHT_GEARS[flight.gear]?.name ?? 'FULL IMP',
    hits: flight.hits,
    lastHit: flight.lastHit,
    done: flight.phase === 'done',
  };
}
