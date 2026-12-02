/**
 * The terrain table: what the **editor** writes and the planet map reads.
 *
 * A downloaded ground arrives at whatever scale and orientation its author left it in. The fit in
 * `model-art.js` already handles the common case, but a particular file may sit better turned, a
 * little higher, or a little larger — and that is a number, not a code change. Each row is small and
 * absolute: `scale` multiplies the fitted size, `yaw` and `pitch` are degrees, `lift` is map units on
 * the y axis, `axis` is which extent is fitted to the map (`footprint` or `longest`).
 *
 * The table lives at `models/terrain-overrides.json` and is served like any other file, so the game
 * reads it without an endpoint; only the editor writes it, and it does that through the game's
 * `POST /api/dev/terrain` (loopback only). The editor is its own project — `Editor3D`, on `:5173` —
 * and the game carries no authoring tools of its own.
 */

/** The numbers a row may carry, in the order the editor shows them. */
export const OVERRIDE_FIELDS = Object.freeze(['scale', 'yaw', 'pitch', 'lift', 'axis', 'tileX', 'tileZ']);

/**
 * The ground is **not** squashed: the owner's word on the fifty-times map was *"i want you to retain
 * the topography of the map just scale it"* (2026-12-01), so the world is the same shape in bigger
 * units — relief, base, hulls and camera distances all grew by the same fifty. This stays as the
 * one place a future squashing factor would be set, and as the default `fitOptions` gives.
 */
export const MAP_RELIEF = 1;

const AXES = new Set(['footprint', 'longest']);

/**
 * One row, cleaned: only the known fields, only finite numbers, and only when it would actually
 * change something. Anything else is `null` — a row that says "as authored" is no row at all.
 */
export function normalizeOverride(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const row = {};
  for (const key of ['scale', 'yaw', 'pitch', 'lift']) {
    const value = Number(raw[key]);
    if (Number.isFinite(value) && value !== 0 && !(key === 'scale' && value === 1)) row[key] = value;
  }
  if (AXES.has(raw.axis)) row.axis = raw.axis;
  // A tiled ground: how many copies sit edge to edge in x and z. `[1, 1]` is "no tiling" — no row.
  const tileX = Math.round(Number(raw.tileX));
  const tileZ = Math.round(Number(raw.tileZ));
  if (Number.isFinite(tileX) && Number.isFinite(tileZ) && tileX >= 1 && tileZ >= 1 && tileX * tileZ > 1 && tileX <= 8 && tileZ <= 8) {
    row.tileX = tileX;
    row.tileZ = tileZ;
  }
  // A hand-placed layout from the map editor: each piece is the ground again at `u` widths and `v`
  // depths from the first, turned by `yaw` degrees and mirrored on either axis.
  if (Array.isArray(raw.pieces) && raw.pieces.length) {
    const pieces = [];
    for (const piece of raw.pieces.slice(0, 64)) {
      const entry = {};
      for (const key of ['u', 'v', 'yaw']) {
        const value = Number(piece?.[key]);
        if (Number.isFinite(value) && value !== 0) entry[key] = Math.round(value * 1000) / 1000;
      }
      if (piece?.mirrorX) entry.mirrorX = true;
      if (piece?.mirrorZ) entry.mirrorZ = true;
      pieces.push(entry);
    }
    if (pieces.length > 1) row.pieces = pieces;
  }
  return Object.keys(row).length ? row : null;
}

/** The whole table: `{ terrains: { 'models/terrains/terran.glb': row }, buildings: { … } }`. */
export function normalizeTable(raw) {
  const table = { terrains: {}, buildings: {} };
  for (const group of ['terrains', 'buildings']) {
    const rows = raw?.[group];
    if (!rows || typeof rows !== 'object') continue;
    for (const [key, value] of Object.entries(rows)) {
      const row = normalizeOverride(value);
      if (row) table[group][key] = row;
    }
  }
  return table;
}

/** Read the table once, at boot. A missing file is simply an empty table. */
export async function loadTerrainOverrides() {
  try {
    const response = await fetch('models/terrain-overrides.json', { cache: 'no-store' });
    if (!response.ok) return { terrains: {}, buildings: {} };
    return normalizeTable(await response.json());
  } catch {
    return { terrains: {}, buildings: {} };
  }
}

/**
 * The row for one slot, from a table already in hand (`{}` when there is none).
 *
 * The manifest names files relative to `models/` (`terrains/terran.glb`) while the view's own slot
 * list carries the served path (`models/terrains/terran.glb`); both spellings find the same row, so a
 * save from the workbench lands in the game without either side having to know the other's habit.
 */
export function overrideFor(table, group, key) {
  if (!table?.[group] || !key) return null;
  const rows = table[group];
  const bare = String(key).replace(/^\.?\/?/, '').replace(/^models\//, '');
  return rows[key] ?? rows[bare] ?? rows[`models/${bare}`] ?? null;
}

/** A row as `fitTerrain` options, so the view and the workbench agree on what a number means. */
export function fitOptions(row, { pitch = 0, squash = MAP_RELIEF } = {}) {
  return {
    pitchDeg: pitch + (Number(row?.pitch) || 0),
    yaw: ((Number(row?.yaw) || 0) * Math.PI) / 180,
    scale: Number(row?.scale) || 1,
    lift: Number(row?.lift) || 0,
    axis: row?.axis === 'longest' ? 'longest' : 'footprint',
    tile: [Math.max(1, Math.round(Number(row?.tileX) || 1)), Math.max(1, Math.round(Number(row?.tileZ) || 1))],
    pieces: Array.isArray(row?.pieces) && row.pieces.length > 1 ? row.pieces : null,
    squash,
  };
}
