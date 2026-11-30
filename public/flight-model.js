/**
 * The course, flown the way the arena flies it.
 *
 * A course used to be a fade: the hull slid to the mark along a smoothed line, nose already
 * pointed the right way and the drive never asked for anything. The Battleships arena is the
 * other way round — the attitude jets swing the nose onto the bearing first, the impulse drive
 * then opens and the hull carries its own mass, and the plume burns exactly as hard as the
 * thrust being asked of it (`plume-thrust.js`). So a course here is three things at once:
 * a rate-limited swing onto the bearing, a triangular speed profile that accelerates to the
 * midpoint and brakes the rest of the way, and a throttle the flame can read.
 *
 * Pure numbers — no renderer, no clock of its own — so `stepFlight` can be handed a `dt` and
 * asserted in node.
 */

/** The drive's own numbers, scaled to a sector that is 30× the arena's board. */
export const FLIGHT_PLAN = Object.freeze({
  /** Units a second the eye reads on a long course. */
  cruise: 26_000,
  /** Even a short hop shows a spool and a coast. */
  min: 1.05,
  /** A cross-sector course is a manoeuvre, not a wait. */
  max: 3.2,
  /** Rad/s the attitude jets swing the nose; a capital hull turns in place before it makes way. */
  turnRate: 4.2,
  /**
   * The longest a swing may take. A mark dead astern is a 180° whip rather than a four-second
   * pirouette — the jets are fast and the drive waits for them.
   */
  turnMax: 0.7,
  /** Radians of bank the hull lays into a swing, per rad/s of yaw. */
  bank: 0.16,
  /** Bank is clamped so a hard swing reads as a lean, not a barrel roll. */
  bankMax: 0.55,
});

const TAU = Math.PI * 2;
const clamp = (value, lo, hi) => (value < lo ? lo : value > hi ? hi : value);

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

/**
 * Plan a flight from where a hull is parked to the mark it was given.
 *
 * `attitude` is the hull's own nose — a course laid across its bow is a swing first, and the
 * turn is priced into the plan so the caller can see how long the whole manoeuvre lasts.
 */
export function planFlight(from, to, attitude = {}, options = {}) {
  const plan = { ...FLIGHT_PLAN, ...options };
  const start = { x: from.x ?? 0, y: from.y ?? 0, z: from.z ?? 0 };
  const end = { x: to.x ?? 0, y: to.y ?? 0, z: to.z ?? 0 };
  const distance = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
  const time = clamp(distance / plan.cruise, plan.min, plan.max);
  const bearing = attitudeTo(start, end);
  const yaw0 = Number(attitude.yaw) || 0;
  const pitch0 = Number(attitude.pitch) || 0;
  const swing = Math.hypot(shortWay(yaw0, bearing.yaw), bearing.pitch - pitch0);
  return {
    from: start,
    to: end,
    distance,
    bearing,
    // Peak and acceleration of a triangular profile: accelerate to the midpoint, brake to the mark.
    time,
    peak: (2 * distance) / time,
    accel: (4 * distance) / time ** 2,
    yaw0,
    pitch0,
    yaw: yaw0,
    pitch: pitch0,
    swing,
    turn: clamp(swing / plan.turnRate, 0, plan.turnMax),
    turnElapsed: 0,
    elapsed: 0,
    phase: distance < 1 ? 'done' : swing > 1e-4 ? 'turn' : 'run',
    x: start.x,
    y: start.y,
    z: start.z,
    roll: 0,
    speed: 0,
    throttle: 0,
    done: distance < 1,
  };
}

/**
 * Advance a flight by `dt` seconds and answer where the hull is now.
 *
 * `turn` — the nose swings onto the bearing at the jets' rate, banked into the swing, and the
 * drive stays cold: a hull does not push until it is pointed. `run` — the profile opens, the
 * bank rolls out, and the throttle is the speed the drive is actually carrying against the
 * profile's peak, which is what the plume draws. A hull that arrives keeps the bearing as its
 * attitude, so the console's own pose agrees with the flight the captain just watched.
 */
export function stepFlight(flight, dt) {
  if (flight.phase === 'done') return poseOf(flight);
  const step = Math.max(0, Math.min(Number(dt) || 0, 0.1));

  if (flight.phase === 'turn') {
    const swingYaw = shortWay(flight.yaw0, flight.bearing.yaw);
    const swingPitch = flight.bearing.pitch - flight.pitch0;
    flight.turnElapsed = Math.min(flight.turn, flight.turnElapsed + step);
    const share = flight.turn > 0 ? flight.turnElapsed / flight.turn : 1;
    flight.yaw = flight.yaw0 + swingYaw * share;
    flight.pitch = flight.pitch0 + swingPitch * share;
    // The lean peaks halfway through the swing and is gone when the nose is on the mark: a
    // hull banks into a turn, it does not fly crooked.
    flight.roll = flight.turn > 0
      ? clamp((-swingYaw / flight.turn) * Math.sin(Math.PI * share) * FLIGHT_PLAN.bank, -FLIGHT_PLAN.bankMax, FLIGHT_PLAN.bankMax)
      : 0;
    flight.speed = 0;
    flight.throttle = 0;
    if (share >= 1) {
      flight.phase = 'run';
      flight.elapsed = 0;
      flight.roll = 0;
    }
    return poseOf(flight);
  }

  const mid = flight.time / 2;
  flight.elapsed = Math.min(flight.time, flight.elapsed + step);
  const t = flight.elapsed;
  const braking = t > mid;
  const travelled = braking
    ? Math.max(0, flight.distance - (flight.accel * (flight.time - t) ** 2) / 2)
    : (flight.accel * t * t) / 2;
  const share = flight.distance > 0 ? Math.min(1, travelled / flight.distance) : 1;
  flight.x = flight.from.x + (flight.to.x - flight.from.x) * share;
  flight.y = flight.from.y + (flight.to.y - flight.from.y) * share;
  flight.z = flight.from.z + (flight.to.z - flight.from.z) * share;
  flight.speed = braking ? flight.accel * (flight.time - t) : flight.accel * t;
  flight.throttle = clamp(flight.speed / Math.max(1e-6, flight.peak), 0, 1);
  if (t >= flight.time) {
    flight.phase = 'done';
    flight.done = true;
    flight.x = flight.to.x;
    flight.y = flight.to.y;
    flight.z = flight.to.z;
    flight.speed = 0;
    flight.throttle = 0;
  }
  return poseOf(flight);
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
    done: flight.phase === 'done',
  };
}
