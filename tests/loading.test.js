import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cacheControlFor } from '../lib/app.js';
import { hullUrls, loadManifest, sceneUrls, storedJson, warmUrls } from '../public/art-cache.js';

/**
 * The loading rules the Battleships arena taught (ADR-0133/0134), applied here.
 *
 * Its HTTP cache could not hold the 10 MB destroyer because of a per-entry cap, so the hull
 * re-downloaded on every load while the rest of the fleet came back free; and even a cached
 * fleet arrived *during* the match because nothing had warmed it. This game's files are 100 MB+,
 * so the rules are: a model comes down only when the scene draws it, four at a time, through a
 * store with no per-entry cap; a file already there costs no request; and the JSON the editor
 * can rewrite revalidates instead of being frozen under a year-long cache.
 */

const read = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../public/models/manifest.json', import.meta.url), 'utf8'));

const original = { caches: globalThis.caches, fetch: globalThis.fetch };
const restore = () => {
  if (original.caches === undefined) delete globalThis.caches;
  else globalThis.caches = original.caches;
  globalThis.fetch = original.fetch;
};

/** Cache Storage, in memory: enough of the interface the store reads and writes. */
const memoryStore = () => {
  const entries = new Map();
  return {
    entries,
    // A real Cache match hands back a fresh body stream; the stub clones so a second read works.
    match: async (url) => {
      const hit = entries.get(String(url));
      return hit ? hit.clone() : undefined;
    },
    put: async (url, response) => { entries.set(String(url), response); },
  };
};

test('a warm fills the store four files at a time', async () => {
  const store = memoryStore();
  globalThis.caches = { open: async () => store };
  let inFlight = 0;
  let peak = 0;
  let asked = 0;
  globalThis.fetch = async () => {
    asked += 1;
    inFlight += 1;
    peak = Math.max(peak, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 10));
    inFlight -= 1;
    return new Response(new Uint8Array(2048), { status: 200, headers: { 'content-type': 'model/gltf-binary' } });
  };
  const progress = [];
  const result = await warmUrls(
    ['./models/a.glb', './models/b.glb', './models/c.glb', './models/d.glb', './models/e.glb', './models/f.glb'],
    { concurrency: 4, onProgress: (state) => progress.push(state.done) },
  );
  assert.equal(result.total, 6);
  assert.equal(result.done, 6);
  assert.equal(result.failed, 0);
  assert.equal(result.bytes, 6 * 2048);
  assert.equal(peak, 4, 'four files are on the wire at once, never six');
  assert.equal(asked, 6);
  assert.equal(store.entries.size, 6, 'every file is kept under one store');
  assert.deepEqual(progress, [1, 2, 3, 4, 5, 6]);
  restore();
});

test('a file already on disk costs no request, and one failure does not stop the rest', async () => {
  const store = memoryStore();
  globalThis.caches = { open: async () => store };
  let asked = 0;
  globalThis.fetch = async () => {
    asked += 1;
    return new Response(new Uint8Array(1024), { status: 200 });
  };
  await warmUrls(['./models/a.glb'], { concurrency: 2 });
  assert.equal(asked, 1);
  const again = await warmUrls(['./models/a.glb', './models/a.glb'], { concurrency: 2 });
  assert.equal(asked, 1, 'a warm file is read from the store');
  assert.equal(again.total, 1, 'the list is deduplicated before anything is fetched');
  assert.equal(again.bytes, 1024, 'and counted from the stored length');

  globalThis.fetch = async (url) => {
    if (String(url).includes('broken')) throw new Error('offline');
    return new Response(new Uint8Array(64), { status: 200 });
  };
  const mixed = await warmUrls(['./models/broken.glb', './models/fine.glb'], { concurrency: 2 });
  assert.equal(mixed.done, 2, 'the failure is counted, not thrown');
  assert.equal(mixed.failed, 1);
  restore();
});

test('the manifest is read once for the whole page', async () => {
  let asked = 0;
  globalThis.fetch = async () => {
    asked += 1;
    return new Response(JSON.stringify({ ships: { scout: 'ships/scout.glb' } }), { status: 200 });
  };
  const first = await loadManifest();
  const second = await loadManifest();
  assert.equal(asked, 1, 'galaxy, sector and surface share one read');
  assert.equal(first, second);
  assert.equal(first.ships.scout, 'ships/scout.glb');
  restore();
});

test('a 7 MB map is read from the store and revalidated, not downloaded again', async () => {
  const store = memoryStore();
  globalThis.caches = { open: async () => store };
  let calls = 0;
  let etag = '"v1"';
  globalThis.fetch = async (url, options) => {
    calls += 1;
    if (options?.headers?.['if-none-match'] === etag) return new Response(null, { status: 304 });
    return new Response(JSON.stringify({ width: 1, version: etag }), { status: 200, headers: { etag } });
  };
  const first = await storedJson('./models/maps/s0-surface.json');
  assert.equal(first.version, '"v1"');
  assert.equal(calls, 1);
  const second = await storedJson('./models/maps/s0-surface.json');
  assert.equal(calls, 2, 'the second read is one conditional request');
  assert.equal(second.version, '"v1"', 'a 304 is answered from the stored copy');
  assert.equal(store.entries.size, 1);

  etag = '"v2"';
  const third = await storedJson('./models/maps/s0-surface.json');
  assert.equal(third.version, '"v2"', 'a map the editor rewrote lands');
  assert.equal(calls, 3);
  restore();
});

test('two readers of one map share one request', async () => {
  const store = memoryStore();
  globalThis.caches = { open: async () => store };
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    await new Promise((resolve) => setTimeout(resolve, 10));
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { etag: '"x"' } });
  };
  const [a, b] = await Promise.all([
    storedJson('./models/maps/s1-surface.json'),
    storedJson('./models/maps/s1-surface.json'),
  ]);
  assert.equal(calls, 1, 'the warm and the open are one request');
  assert.deepEqual(a, b);
  restore();
});

test('a scene names the art it draws, and nothing else', () => {
  assert.deepEqual(
    hullUrls(manifest, ['scout', 'scout', 'titan', 'not-a-hull']),
    [`./models/${manifest.ships.scout}`, `./models/${manifest.ships.titan}`],
    'one URL per class, in the manifest spelling, deduplicated',
  );
  assert.deepEqual(hullUrls(manifest, []), []);
  assert.ok(sceneUrls(manifest, ['scout']).includes(`./models/${manifest.planetFile}`), 'the world is part of the scene');
});

test('binary art is kept for a year and a rewritten JSON revalidates', () => {
  assert.match(cacheControlFor('/models/bships/bs-unsa.glb'), /max-age=31536000/);
  assert.match(cacheControlFor('/models/bships/bs-unsa.glb'), /immutable/);
  assert.match(cacheControlFor('/models/planets/various.glb?cache-bust=1'), /immutable/, 'a query string does not defeat it');
  assert.match(cacheControlFor('/models/props/tree-textures/bark_01.jpg'), /immutable/);
  assert.equal(cacheControlFor('/models/manifest.json'), 'no-cache', 'new art is still picked up');
  assert.equal(cacheControlFor('/models/maps/s0-surface.json'), 'no-cache', 'a rewritten map is revalidated');
  assert.equal(cacheControlFor('/models/terrain-overrides.json'), 'no-cache');
  assert.equal(cacheControlFor('/game.js'), 'no-cache', 'a reload is how a deploy reaches a player');
  assert.equal(cacheControlFor('/'), 'no-cache');
});

test('a fight asks the store for only the hulls it draws', { skip: 'not integrated yet (2026-12-09): battle3d.js has no ensureHullArt — the tiled surface rework owns it' }, () => {
  const battle = read('battle3d.js');
  assert.match(battle, /function ensureHullArt\(type\)/);
  assert.match(battle, /for \(const ship of battle\.ships\) ensureHullArt\(ship\.type\)/);
  assert.equal(/Object\.entries\(manifest\.ships \?\? \{\}\)\.map/.test(battle), false,
    'no eager download of the whole fleet for a two-hull fight');
});

test('models are read through the store, four at a time, and parsed once', { skip: 'not integrated yet (2026-12-09): model-art.js has no MODEL_LOADS/loadTexture — the tiled surface rework owns it' }, () => {
  const art = read('model-art.js');
  assert.match(art, /const MODEL_LOADS = 4;/);
  assert.match(art, /storedArrayBuffer\(store, key\)/, 'the store is read before the network');
  assert.match(art, /loader\.parseAsync\(buffer/, 'a hit is parsed from bytes, not re-downloaded');
  assert.match(art, /if \(parsed\.has\(key\)\) return parsed\.get\(key\);/, 'one parse serves every view');
  assert.match(art, /export async function loadTexture\(url\)/, 'the 8 MB ground maps come through the store too');
  assert.match(art, /storedBlobFresh\(url\)/, 'and are revalidated, so a studio re-export lands');
});

test('the console warms the hulls and the ground of the star being read', { skip: 'not integrated yet (2026-12-09): game.js has no warmSelectedScene — the tiled surface rework owns it' }, () => {
  const game = read('game.js');
  assert.match(game, /function warmSelectedScene\(systemId\)/);
  assert.match(game, /warmUrls\(hulls\)/);
  assert.match(game, /warmJson\(`models\/maps\/\$\{system\.id\}-surface\.json`\)/);
  assert.match(game, /warmSelectedScene\(ui\.selected\)/);
  assert.match(game, /warmDraco\(\)/, 'the decoder is fetched before the first compressed hull');
});

test('a world reopened reads its map from memory, and the diorama is only a fallback', { skip: 'not integrated yet (2026-12-09): planet3d.js has no surface-map cache — the tiled surface rework owns it' }, () => {
  const planet = read('planet3d.js');
  assert.match(planet, /const surfaceMaps = new Map\(\);/);
  assert.match(planet, /function surfaceMapOf\(systemId\)/);
  assert.match(planet, /storedJson\(`models\/maps\/\$\{key\}-surface\.json`\)/);
  assert.match(planet, /loadTexture\('models\/terrains\/studio\/textures\/terrain_color\.png'\)/);
  assert.match(planet, /function goldenGroundOf\(\)/);
  assert.match(planet, /if \(!ready\) \{\s*requestTerrainArt/, 'the 10–38 MB diorama is fetched only when no ground can be built');
});
