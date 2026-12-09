/**
 * Asteroid fields and nebula banks — the geography the orbital economy is built on.
 *
 * The sector is already generated: `sectorTerrain()` lays up to three thousand stones in one of
 * four shapes and eight to fourteen gas banks, seeded by the system's own id and type. This file
 * does not generate a second sector; it **groups** what is already there into the places a
 * captain can build on:
 *
 *   - a **field** is a clump of stones, and it is what a mining platform anchors to;
 *   - a **bank** is a nebula sphere, and it is what a gas scoop drinks from.
 *
 * Pure arithmetic: no DOM, no clock, no `Math.random()`. The same system gives the same fields,
 * in the same order, in node and in the browser.
 */

import { SECTOR, sectorTerrain } from './tactical-rules.js';

/** A field is a clump, not a stone: three at the very least, or it is scenery. */
export const FIELD_MIN_STONES = 3;
/** How much ore one point of a field's richness holds, and what a platform bin holds. */
export const FIELD_RESERVE_PER_RICHNESS = 220;

const gap = (a, b) => Math.hypot((a.x ?? 0) - (b.x ?? 0), (a.y ?? 0) - (b.y ?? 0), (a.z ?? 0) - (b.z ?? 0));

/** A stone's field reach, exactly as the battle reads it: `4.6 ×` its own radius. */
export const fieldReachOf = (rock) => Math.max(0, Number(rock?.r) || 0) * SECTOR.fieldReach;

/**
 * Group the sector's stones into fields.
 *
 * A spatial hash keeps this linear: each stone is offered to the first unclaimed clump within
 * reach, and a clump that gathers three stones or more becomes a place. Stones are taken in
 * generation order, so a system's fields never shuffle between two runs.
 */
export function fieldsOf(system) {
  const terrain = sectorTerrain(system);
  const rocks = terrain.rocks ?? [];
  if (!rocks.length) return [];
  const biggest = rocks.reduce((max, rock) => Math.max(max, Number(rock.r) || 0), 0);
  const reach = Math.max(1, biggest * SECTOR.fieldReach);
  const cell = Math.max(1, Math.round(reach * 2));
  const buckets = new Map();
  const keyOf = (point) => `${Math.floor((point.x ?? 0) / cell)},${Math.floor((point.y ?? 0) / cell)},${Math.floor((point.z ?? 0) / cell)}`;
  for (const rock of rocks) {
    const key = keyOf(rock);
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(rock);
  }
  const claimed = new Set();
  const fields = [];
  for (const anchor of rocks) {
    if (claimed.has(anchor.id)) continue;
    const own = fieldReachOf(anchor);
    // The clump: every unclaimed stone within this anchor's own reach, found through the hash.
    const group = [];
    const span = Math.ceil((own * 2) / cell) + 1;
    const bx = Math.floor(anchor.x / cell);
    const by = Math.floor(anchor.y / cell);
    const bz = Math.floor(anchor.z / cell);
    for (let ix = bx - span; ix <= bx + span; ix += 1) {
      for (let iy = by - span; iy <= by + span; iy += 1) {
        for (let iz = bz - span; iz <= bz + span; iz += 1) {
          const bucket = buckets.get(`${ix},${iy},${iz}`);
          if (!bucket) continue;
          for (const rock of bucket) {
            if (claimed.has(rock.id) || group.includes(rock)) continue;
            if (gap(rock, anchor) <= Math.max(own, fieldReachOf(rock))) group.push(rock);
          }
        }
      }
    }
    if (group.length < FIELD_MIN_STONES) continue;
    for (const rock of group) claimed.add(rock.id);
    const centre = group.reduce((sum, rock) => ({
      x: sum.x + (rock.x ?? 0) / group.length,
      y: sum.y + (rock.y ?? 0) / group.length,
      z: sum.z + (rock.z ?? 0) / group.length,
    }), { x: 0, y: 0, z: 0 });
    const spread = group.reduce((max, rock) => Math.max(max, gap(rock, centre)), 0);
    const meanRadius = group.reduce((sum, rock) => sum + (Number(rock.r) || 0), 0) / group.length;
    const richness = 1
      + (group.length >= 40 ? 1 : 0)
      + (meanRadius >= biggest * 0.7 ? 1 : 0);
    fields.push({
      id: `${system.id}:field-${fields.length + 1}`,
      kind: 'field',
      x: Math.round(centre.x),
      y: Math.round(centre.y),
      z: Math.round(centre.z),
      spread: Math.round(spread),
      stones: group.length,
      richness: Math.max(1, Math.min(3, richness)),
      reserve: Math.max(1, Math.min(3, richness)) * FIELD_RESERVE_PER_RICHNESS,
      surveyed: [],
      // A handful of stones, so the view can draw the clump without asking the terrain again.
      marks: group.slice(0, 24).map((rock) => ({ x: Math.round(rock.x), y: Math.round(rock.y), z: Math.round(rock.z), r: Math.round(rock.r) })),
    });
  }
  // The biggest places first: a captain's eye should land on the field worth taking.
  return fields.sort((a, b) => b.stones - a.stones || a.id.localeCompare(b.id));
}

/** The gas banks of a sector, each with the density a scoop's output is read off. */
export function banksOf(system) {
  const terrain = sectorTerrain(system);
  const banks = terrain.nebulas ?? [];
  if (!banks.length) return [];
  const radii = banks.map((bank) => Number(bank.r) || 0).sort((a, b) => a - b);
  const median = radii[Math.floor(radii.length / 2)] ?? 0;
  const biggest = radii[radii.length - 1] ?? 0;
  return banks.map((bank) => {
    const radius = Number(bank.r) || 0;
    const density = 1 + (radius >= median ? 1 : 0) + (radius >= biggest * 0.9 ? 1 : 0);
    return {
      id: `${system.id}:bank-${bank.id.split('-').pop()}`,
      kind: 'bank',
      x: Math.round(bank.x),
      y: Math.round(bank.y),
      z: Math.round(bank.z),
      r: Math.round(radius),
      density: Math.max(1, Math.min(3, density)),
    };
  });
}

/**
 * Make sure one system's fields and banks exist on the state. Called when a sector is opened, when
 * a game is loaded, and by the tests — never inside `resolveTurn`, which must stay cheap and must
 * not depend on the battle's terrain generator.
 */
export function ensureFields(state, system) {
  if (!system) return system;
  if (!Array.isArray(system.fields) || !system.fields.length) system.fields = fieldsOf(system);
  if (!Array.isArray(system.banks) || !system.banks.length) system.banks = banksOf(system);
  if (!Array.isArray(system.fieldOps)) system.fieldOps = [];
  if (!Array.isArray(system.gasOps)) system.gasOps = [];
  return system;
}

/** Every system of a state, with its fields and banks made real. */
export function ensureAllFields(state) {
  for (const system of state?.systems ?? []) ensureFields(state, system);
  return state;
}
