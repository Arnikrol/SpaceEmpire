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
import { SECTOR_SCALE } from './scale.js';

/**
 * The scene is the arena at `SECTOR_SCALE`; the drive is the arena's own table drawn at six times
 * that again. Speeds and acceleration scale by the same number, so every trajectory has exactly
 * the shape the arena gives it — the same five-second spool, the same drift, the same banked swing
 * — while a course across a sector is flown in the few seconds a captain will watch.
 */
export const FLIGHT_SCALE = SECTOR_SCALE * 6;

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
  yawRate: 0.55,
  pitchRate: 1.16,
  rollRate: 1.64,
  /** How fast a commanded rate is reached: no snap, no drift when the command centres. */
  helmResponse: 4.5,
  /** A course is flown at an attitude, not a heading: the nose may climb or dive to the mark. */
  pitchLimit: 1.35,
  /** How much bank a hull lays into a commanded yaw (radians per rad/s), and its ceiling. */
  bankPerYaw: 1.05,
  bankMax: 0.6,
  /** The autopilot's own numbers: how close is "there", and how much room it gives a rock. */
  arrive: 800,
  clearance: 1.7,
  /** The slowest the cockpit will fly the last stretch: a course ends in seconds, never in a crawl. */
  creep: 700,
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

/** Which gear the autopilot cruises in for the distance it still has to fly. */
export function gearForDistance(distance) {
  if (distance > 26000) return 5;
  if (distance > 12000) return 4;
  if (distance > 4500) return 3;
  if (distance > 1200) return 2;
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

/**
 * Plan a flight from where a hull is parked to the mark it was given.
 *
 * `attitude` is the hull's own nose, so a course laid across its bow is a swing before it is a
 * thrust. `profile` is the class band; `bodies` are the rocks and the world the autopilot has to
 * fly around, each `{ x, y, z, r }`; `hullRadius` is how much room the hull itself takes.
 */
export function planFlight(from, to, attitude = {}, { profile = CLASS_PROFILE.fighter, bodies = [], hullRadius = 0 } = {}) {
  const start = { x: from.x ?? 0, y: from.y ?? 0, z: from.z ?? 0 };
  const end = { x: to.x ?? 0, y: to.y ?? 0, z: to.z ?? 0 };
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
    hits: 0,
    lastHit: null,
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
    // A mark that hugs the body is not something to fly *round*: it is the place to be.
    if (toBody < surface + 2 * FLIGHT.arrive) continue;
    const rel = { x: body.x - flight.x, y: body.y - flight.y, z: body.z - flight.z };
    const ahead = rel.x * dir.x + rel.y * dir.y + rel.z * dir.z;
    if (ahead <= 0 || ahead > span) continue;
    const closest = { x: rel.x - dir.x * ahead, y: rel.y - dir.y * ahead, z: rel.z - dir.z * ahead };
    const gap = Math.hypot(closest.x, closest.y, closest.z);
    const need = (body.r ?? 0) * FLIGHT.clearance + hull * 1.2 + FLIGHT.arrive;
    // Once committed to a rock, a hull stays committed until the corridor is properly clear.
    if (gap >= need * (flight.avoiding ? 0.62 : 1)) continue;
    const depth = need - gap;
    if (depth > deepest) {
      deepest = depth;
      // The orbit may never be wider than the gap left to the mark, or a course laid beside a
      // world could only ever circle it.
      blocking = { body, need: Math.max(surface + 2 * FLIGHT.arrive, Math.min(need, toBody - FLIGHT.arrive)) };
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
 * Advance a flight by `dt` seconds: the arena's drive, the arena's mass, and the arena's rocks.
 *
 * `world` is `{ wallRadius }` — the shell a course may not cross — and the flight carries its own
 * `bodies`. The return value is the pose the view draws: position, attitude, bank, throttle, gear.
 */
export function stepFlight(flight, dt, { wallRadius = 0 } = {}) {
  if (flight.phase === 'done') return poseOf(flight);
  const step = Math.max(0, Math.min(Number(dt) || 0, 0.1));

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
  if (facing > 0.75) wanted = Math.max(wanted, Math.min(top, closing));
  let along = along0;
  const rate = wanted > along ? FLIGHT.accelForward : FLIGHT.accelBrake;
  along += Math.sign(wanted - along) * Math.min(Math.abs(wanted - along), rate * step);

  flight.vx = nose.x * along + lateral.x;
  flight.vy = nose.y * along + lateral.y;
  flight.vz = nose.z * along + lateral.z;
  flight.x += flight.vx * step;
  flight.y += flight.vy * step;
  flight.z += flight.vz * step;
  flight.speed = Math.hypot(flight.vx, flight.vy, flight.vz);
  flight.throttle = clamp01(Math.abs(along) / Math.max(1e-6, FLIGHT.maxSpeed * flight.profile.speed));

  contact(flight, wallRadius);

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
  }
  return poseOf(flight);
}

/**
 * Rocks are solid and the shell is a wall — the arena's own two rules, on the same impulse model it
 * uses: the hull is pushed out of the penetration, and the part of its velocity going *into* the
 * body is reversed and damped, so a glancing hit slides along the rock and a square one rebounds.
 */
function contact(flight, wallRadius) {
  const hull = flight.hullRadius ?? 0;
  if (wallRadius > 0 && hull > 0) {
    const radius = Math.hypot(flight.x, flight.y, flight.z);
    const limit = Math.max(1, wallRadius - hull);
    if (radius > limit) {
      const scale = limit / radius;
      flight.x *= scale;
      flight.y *= scale;
      flight.z *= scale;
      const outward = { x: flight.x / limit, y: flight.y / limit, z: flight.z / limit };
      const pushing = flight.vx * outward.x + flight.vy * outward.y + flight.vz * outward.z;
      if (pushing > 0) {
        flight.vx -= outward.x * pushing;
        flight.vy -= outward.y * pushing;
        flight.vz -= outward.z * pushing;
      }
      flight.hits += 1;
    }
  }
  for (const body of flight.bodies ?? []) {
    const reach = (body.r ?? 0) + hull;
    const dx = flight.x - body.x;
    const dy = flight.y - body.y;
    const dz = flight.z - body.z;
    const distance = Math.hypot(dx, dy, dz);
    if (!(distance < reach) || distance < 1e-6) continue;
    const normal = { x: dx / distance, y: dy / distance, z: dz / distance };
    // Back out to the surface: nothing ever stays inside a rock.
    flight.x = body.x + normal.x * reach;
    flight.y = body.y + normal.y * reach;
    flight.z = body.z + normal.z * reach;
    const approach = flight.vx * normal.x + flight.vy * normal.y + flight.vz * normal.z;
    if (approach < 0) {
      const restitution = 1.45;
      flight.vx -= normal.x * approach * restitution;
      flight.vy -= normal.y * approach * restitution;
      flight.vz -= normal.z * approach * restitution;
      flight.lastHit = { speed: -approach, body: body.id ?? null };
      flight.hits += 1;
    }
  }
}

function poseOf(flight) {
  return {
    x: flight.x,
    y: flight.y,
    z: flight.z,
    yaw: flight.yaw,
    pitch: flight.pitch,
    roll: flight.roll,
    speed: flight.speed,
    throttle: flight.throttle,
    gear: FLIGHT_GEARS[flight.gear]?.name ?? 'FULL IMP',
    hits: flight.hits,
    done: flight.phase === 'done',
  };
}
