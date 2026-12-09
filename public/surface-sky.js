/**
 * The sky over a world's ground, and the air that hides the map's edge.
 *
 * The surface map is a square of ground — six million units across — in a world that does not end at it. Looking
 * past the rim with nothing above or beyond it showed the void, so the map read as a tray floating in space rather
 * than as a place (the owner, 2026-12-04: *"for planet surface maps i want you to add sky and fog after the edges
 * of the map"*). Every type therefore carries its own sky, and the ground fades into **the same colour the sky has
 * at the horizon**: one colour at the meeting point, so the rim of the map is never a line on the screen.
 */

export const SKY_TYPES = Object.freeze({
  terran: { zenith: '#2f6fb8', horizon: '#bcd7ea', beneath: '#8fa7b4' },
  ocean: { zenith: '#2a6fb0', horizon: '#c3dcec', beneath: '#93aebc' },
  barren: { zenith: '#4a5468', horizon: '#bfae95', beneath: '#9e8f7c' },
  volcanic: { zenith: '#2a1a1e', horizon: '#9c5140', beneath: '#6a352c' },
  ice: { zenith: '#5f86ad', horizon: '#dfeaf2', beneath: '#aebfca' },
  gas: { zenith: '#4b3a6b', horizon: '#b3a0cc', beneath: '#8a7aa6' },
  // A desert world's sky: a pale, hot zenith and a horizon of blown sand, so the dunes and the air are one colour.
  desert: { zenith: '#5f8fb9', horizon: '#e6d3ae', beneath: '#bda684' },
});

/**
 * Where the air starts and finishes swallowing the ground, as a share of the map's own span. A camera over the
 * middle of the map is half a span from the far rim, so the air has to be opaque before that: at 0.5 a span the rim
 * is already gone, while the shot from the far stop — the whole planet in frame — still reads as a world with a
 * horizon rather than a sheet of paint.
 */
export const AIR = Object.freeze({ near: 0.08, far: 0.5 });

/**
 * One world's sky: its three colours, and the air that goes with them. `air.colour` is the horizon colour by
 * construction — the ground and the sea fade into exactly the band of sky they meet.
 */
export function skyFor(type) {
  const sky = SKY_TYPES[type] ?? SKY_TYPES.terran;
  return { ...sky, air: { near: AIR.near, far: AIR.far, colour: sky.horizon } };
}
