/**
 * Turn a Procedural Terrains export into a tile the game can repeat.
 *
 * The studio (`https://procedural-terrains.com`) exports a GLB board plus baked colour and normal maps. The game does
 * not need the 30 MB mesh: it needs the **height grid** the mesh was built from, and the two baked maps. This reads
 * the GLB's own buffers — no three.js, no dependencies — bins the vertices into a square height grid, and writes
 * `heightmap.json` beside the textures.
 *
 * Usage: node tools/studio-tile.mjs <terrain.glb> [grid]
 *
 * The grid defaults to 1024 — the studio mesh is 1024 × 1024, and the world it becomes is far bigger than the old
 * 512-square board could shape. `heightmap.json` is generated, not committed (see .gitignore).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const file = process.argv[2] ?? 'public/models/terrains/studio/terrain.glb';
const wanted = Number(process.argv[3]) || 1_024;
const buffer = readFileSync(file);

if (buffer.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB (bad magic)');
const version = buffer.readUInt32LE(4);
const total = buffer.readUInt32LE(8);
let offset = 12;
let json = null;
let bin = null;
while (offset < total) {
  const length = buffer.readUInt32LE(offset);
  const type = buffer.readUInt32LE(offset + 4);
  const chunk = buffer.subarray(offset + 8, offset + 8 + length);
  if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
  if (type === 0x004e4942) bin = chunk;
  offset += 8 + length + ((4 - (length % 4)) % 4);
}
if (!json || !bin) throw new Error('GLB has no JSON or BIN chunk');

const accessor = (index) => json.accessors[index];
const componentSize = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const readVec3 = (index) => {
  const acc = accessor(index);
  const view = json.bufferViews[acc.bufferView];
  const start = (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  const stride = view.byteStride ?? componentSize[acc.componentType] * 3;
  const out = new Float32Array(acc.count * 3);
  for (let i = 0; i < acc.count; i += 1) {
    const at = start + i * stride;
    out[i * 3] = bin.readFloatLE(at);
    out[i * 3 + 1] = bin.readFloatLE(at + 4);
    out[i * 3 + 2] = bin.readFloatLE(at + 8);
  }
  return out;
};

// Every mesh primitive with a POSITION becomes part of the board: the studio's tile export is one mesh, but a
// preset with side skirts and a base slab has more, and only the top surface carries the relief.
let best = null;
for (const mesh of json.meshes ?? []) {
  for (const primitive of mesh.primitives ?? []) {
    const index = primitive.attributes?.POSITION;
    if (index === undefined) continue;
    const positions = readVec3(index);
    const acc = accessor(index);
    const span = Math.max(
      acc.max[0] - acc.min[0],
      acc.max[2] - acc.min[2],
    );
    if (!best || positions.length / 3 > best.positions.length / 3) best = { positions, min: acc.min, max: acc.max, span };
  }
}
if (!best) throw new Error('no POSITION accessor found');

// The height grid: the studio's own mesh density, capped so the file stays small.
const GRID = Math.min(wanted, Math.max(64, Math.round(Math.sqrt(best.positions.length / 3))));
const heights = new Float32Array(GRID * GRID);
const counts = new Uint16Array(GRID * GRID);
const { min, max } = best;
const spanX = max[0] - min[0] || 1;
const spanZ = max[2] - min[2] || 1;
for (let i = 0; i < best.positions.length; i += 3) {
  const x = (best.positions[i] - min[0]) / spanX;
  const z = (best.positions[i + 2] - min[2]) / spanZ;
  const y = best.positions[i + 1];
  const ix = Math.min(GRID - 1, Math.max(0, Math.floor(x * GRID)));
  const iz = Math.min(GRID - 1, Math.max(0, Math.floor(z * GRID)));
  const at = iz * GRID + ix;
  heights[at] += y;
  counts[at] += 1;
}
let lowest = Infinity;
let highest = -Infinity;
for (let i = 0; i < heights.length; i += 1) {
  if (counts[i]) heights[i] /= counts[i];
  if (heights[i] < lowest) lowest = heights[i];
  if (heights[i] > highest) highest = heights[i];
}
// Normalise to 0–1 and fill any hole with its neighbour: a tile must be a complete grid.
const heightRange = highest - lowest || 1;
for (let iz = 0; iz < GRID; iz += 1) {
  for (let ix = 0; ix < GRID; ix += 1) {
    const at = iz * GRID + ix;
    if (!counts[at]) {
      const left = heights[iz * GRID + Math.max(0, ix - 1)];
      const up = heights[Math.max(0, iz - 1) * GRID + ix];
      heights[at] = Number.isFinite(left) && left ? left : up || 0;
    }
    heights[at] = (heights[at] - lowest) / heightRange;
  }
}

const out = {
  source: 'procedural-terrains.com',
  version,
  grid: GRID,
  lowest,
  highest,
  // Two bytes a sample, base64: the same form the golden source uses.
  heights: (() => {
    const bytes = new Uint8Array(heights.length * 2);
    for (let i = 0; i < heights.length; i += 1) {
      const value = Math.round(Math.min(1, Math.max(0, heights[i])) * 65535);
      bytes[i * 2] = value & 255;
      bytes[i * 2 + 1] = value >> 8;
    }
    return Buffer.from(bytes).toString('base64');
  })(),
};
const target = path.join(path.dirname(file), 'heightmap.json');
writeFileSync(target, `${JSON.stringify(out)}\n`, 'utf8');
console.log(`wrote ${target}: ${GRID}x${GRID} samples, relief ${(highest - lowest).toFixed(1)} studio units`);
