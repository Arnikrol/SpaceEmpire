import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BATTLE_HULLS, CLASS_SIZE, HULL_UNIT, hullLengthOf } from '../public/tactical-rules.js';

/**
 * The manifest is a promise the page makes about files on disk. A name in it that is not
 * there costs a 404 on every load and silently falls back to procedural art, which is how
 * the arena once shipped missing hulls for days — so the promise is checked here. A class whose
 * art has not been downloaded yet is allowed to be absent *only* in the `ships/<class>.glb` slots
 * that `models/CREDITS.md` names a downloadable model for: that is a known gap, not a typo.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const models = path.join(here, '..', 'public', 'models');
const manifest = JSON.parse(readFileSync(path.join(models, 'manifest.json'), 'utf8'));

test('every hull the manifest names is present art, or a slot waiting for its file', () => {
  const hulls = Object.entries(manifest.ships ?? {});
  assert.ok(hulls.length >= 5, 'a hull per ship type');
  // A class with no art yet is a *wanted* slot: the manifest names the file it will have, and the
  // view draws that class procedurally until it lands (models/CREDITS.md lists one CC-BY model per
  // slot). Anything else that is missing must be a broken path, and fails here.
  const wanted = [];
  for (const [type, file] of hulls) {
    const full = path.join(models, file);
    if (!existsSync(full)) {
      assert.ok(file.startsWith('ships/'), `${type} → ${file} is missing, and a missing file is only allowed in the wanted ships/ slots`);
      wanted.push(type);
      continue;
    }
    assert.ok(statSync(full).size > 1000, `${type} → ${file} is too small to be art`);
    const head = readFileSync(full).subarray(0, 4).toString('latin1');
    assert.equal(head, 'glTF', `${type} → ${file} is not a .glb`);
  }
  // The credits file is the other half of the promise: every wanted slot names a model to download.
  const credits = readFileSync(path.join(models, 'CREDITS.md'), 'utf8');
  for (const type of wanted) assert.match(credits, new RegExp(`ships/${type}\\.glb`), `${type} has a model to download in CREDITS.md`);
});

test('every hull the manifest names is drawn at its class size, the arena\'s 1 : 3 : 6 ruler', () => {
  const sizes = new Map();
  for (const type of Object.keys(manifest.ships ?? {})) {
    const stats = BATTLE_HULLS[type];
    assert.ok(stats, `${type} is a hull the rules know`);
    assert.ok(CLASS_SIZE[stats.class], `${type}'s class has a size`);
    assert.equal(hullLengthOf(type), HULL_UNIT * CLASS_SIZE[stats.class], `${type} is drawn at its class size`);
    if (sizes.has(stats.class)) assert.equal(hullLengthOf(type), sizes.get(stats.class), `two ${stats.class} hulls are drawn alike`);
    sizes.set(stats.class, hullLengthOf(type));
  }
  assert.equal(hullLengthOf('dreadnought') / hullLengthOf('scout'), 6, 'a destroyer is six fighters long');
  assert.equal(manifest.hullLength, undefined, 'the manifest sets no per-file length');
});

test('every planet type has a mesh to be built from, in one file that exists', () => {
  const file = manifest.planetFile;
  assert.ok(file, 'the planet file is named');
  const full = path.join(models, file);
  assert.ok(existsSync(full), `${file} is missing`);
  assert.equal(readFileSync(full).subarray(0, 4).toString('latin1'), 'glTF');

  for (const type of ['terran', 'ocean', 'barren', 'volcanic', 'ice', 'gas']) {
    const meshes = manifest.planets?.[type];
    assert.ok(Array.isArray(meshes) && meshes.length >= 1, `${type} names at least one mesh`);
    for (const name of meshes) assert.match(name, /\w/, `${type} → ${name}`);
  }
});

test('the planet meshes the manifest names are really inside that file', () => {
  const buffer = readFileSync(path.join(models, manifest.planetFile));
  const jsonLength = buffer.readUInt32LE(12);
  const gltf = JSON.parse(buffer.subarray(20, 20 + jsonLength).toString('utf8'));
  const materials = new Set((gltf.materials ?? []).map((material) => material.name));
  for (const [type, meshes] of Object.entries(manifest.planets ?? {})) {
    for (const name of meshes) {
      assert.ok(materials.has(name), `${type} → "${name}" is not a material in ${manifest.planetFile}`);
    }
  }
});
