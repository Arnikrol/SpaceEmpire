/**
 * The terrain table: what the workbench (`terrain-editor.html`) writes and the planet map reads.
 *
 * A downloaded ground arrives at whatever scale and orientation its author left it in. The fit in
 * `model-art.js` already handles the common case, but a particular file may sit better turned, a
 * little higher, or a little larger — and that is a number, not a code change. Each row is small and
 * absolute: `scale` multiplies the fitted size, `yaw` and `pitch` are degrees, `lift` is map units on
 * the y axis, `axis` is which extent is fitted to the map (`footprint` or `longest`).
 *
 * The table lives at `models/terrain-overrides.json` and is served like any other file, so the game
 * reads it without an endpoint; only the workbench needs one to write it (loopback only).
 */

/** The numbers a row may carry, in the order the editor shows them. */
export const OVERRIDE_FIELDS = Object.freeze(['scale', 'yaw', 'pitch', 'lift', 'axis']);

/**
 * The ground is squashed vertically when the map grows (fifty times wide, 2026-12-01). A downloaded
 * terrain is fitted to the *footprint*, so scaling the map up would otherwise raise its mountains
 * fifty-fold into cliffs a hundred kilometres tall. Twelve-to-one keeps a continent's proportions —
 * nine kilometres of relief across three hundred — instead of a billiard table or a wall.
 */
export const MAP_RELIEF = 1 / 12;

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
    squash,
  };
}
