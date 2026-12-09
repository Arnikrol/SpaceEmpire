/**
 * The game's own art store, and the warm-up that puts the next map on disk before it is opened.
 *
 * The lessons are the Battleships arena's (ADR-0133/0134), where the HTTP cache was not enough:
 * `destroyer.glb` sat just over the browser's per-entry cap and re-downloaded on every load while
 * the rest of the fleet came back free, and even a cached fleet arrived *during* the match. This
 * game's files are far past any cap — the planet set is 105 MB and the biggest hull 127 MB — so
 * the same two rules hold here:
 *
 * - **Cache Storage** keeps every model under one name, with no per-entry cap. A model file name
 *   is immutable by rule (`manifest.json` names a different file for new art), so a hit is a disk
 *   read and a miss is one fetch that also fills the store.
 * - **The next map is warmed while the captain is still choosing.** The console hands the store
 *   the hulls of the fleet in the selected system and the world's surface map, four files at a
 *   time, so opening a sector or a planet costs a disk read rather than a download.
 *
 * A missing store (plain http on a LAN, or a browser that refuses one) is not an error: every
 * read falls back to the network, and every failure is counted rather than thrown.
 */

/** One name for the art store; the warm-up and the loader read it through this module. */
export const ART_CACHE = 'space-empire-art-v1';

/** Four at once: enough to fill a connection without starving the main thread. */
export const ART_WARM_CONCURRENCY = 4;

/** A read that has not arrived by now is not going to; the map may open on its fallback art. */
export const ART_WARM_TIMEOUT_MS = 120000;

/** The manifest every view reads: named once, so the loaders cannot disagree about the path. */
export const MANIFEST_URL = './models/manifest.json';

/** An absolute URL, so a warm and a load of one file share one cache entry. */
export function artUrl(url) {
  const text = String(url ?? '');
  try {
    return new URL(text, globalThis.location?.href ?? 'http://localhost/').href;
  } catch {
    return text;
  }
}

/** The store, or `null` where Cache Storage is unavailable (plain http on a LAN). */
export async function artStore() {
  if (typeof caches === 'undefined') return null;
  try {
    return await caches.open(ART_CACHE);
  } catch {
    return null;
  }
}

/** A URL already on disk, as a blob, or `null`. A cache miss is not an error. */
export async function cachedBlob(store, url) {
  if (!store) return null;
  try {
    const hit = await store.match(artUrl(url));
    return hit ? await hit.blob() : null;
  } catch {
    return null;
  }
}

/**
 * Network reads already on their way, so a warm and a load of one file are one request. The blob
 * is shared rather than the response: a response body can only be read once, a blob many times.
 */
const inFlight = new Map();

async function fetchBlob(url, { signal = null, timeoutMs = ART_WARM_TIMEOUT_MS } = {}) {
  const key = artUrl(url);
  if (!signal && inFlight.has(key)) return inFlight.get(key);
  const own = signal ? null : new AbortController();
  const timer = own ? setTimeout(() => own.abort(), timeoutMs) : null;
  const job = (async () => {
    try {
      // `force-cache` keeps the HTTP cache in play for the small files; the big ones live in the
      // store below, so a miss here is one request however the browser treats its own cap.
      const response = await fetch(key, { cache: 'force-cache', signal: signal ?? own.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.blob();
    } finally {
      if (timer) clearTimeout(timer);
    }
  })();
  if (!signal) {
    inFlight.set(key, job);
    job.then(() => inFlight.delete(key), () => inFlight.delete(key));
  }
  return job;
}

/**
 * Read a URL **through the store**: a hit is a disk read, a miss is one fetch that also fills it.
 * A store failure must never cost the art, so the write is best effort and the blob is returned
 * either way.
 */
export async function storedBlob(store, url, { signal = null, timeoutMs = ART_WARM_TIMEOUT_MS } = {}) {
  const hit = await cachedBlob(store, url);
  if (hit) return hit;
  const blob = await fetchBlob(url, { signal, timeoutMs });
  if (store) {
    const response = new Response(blob, {
      headers: {
        'content-type': blob.type || 'application/octet-stream',
        'content-length': String(blob.size),
      },
    });
    store.put(artUrl(url), response).catch(() => {});
  }
  return blob;
}

/** The same, as the bytes a model parser wants. */
export async function storedArrayBuffer(store, url, options) {
  const blob = await storedBlob(store, url, options);
  return blob ? blob.arrayBuffer() : null;
}

/** The queue both warmers share: `concurrency` workers on one deduplicated list. */
async function runPool(urls, { onProgress = null, concurrency = ART_WARM_CONCURRENCY, work }) {
  const queue = [...new Set((urls ?? []).map(artUrl).filter(Boolean))];
  const total = queue.length;
  let done = 0;
  let failed = 0;
  let bytes = 0;
  const report = () => onProgress?.({ done, total, failed, bytes });
  if (total === 0) {
    report();
    return { done, total, failed, bytes };
  }
  const worker = async () => {
    for (;;) {
      const url = queue.shift();
      if (!url) return;
      try {
        // Read the size first: `bytes += await …` would read `bytes` before the wait and let two
        // workers overwrite each other's count.
        const size = await work(url);
        bytes += size;
      } catch {
        failed += 1;
      } finally {
        done += 1;
        report();
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, worker));
  return { done, total, failed, bytes };
}

/**
 * Fill the store for a list of URLs, `concurrency` at a time, reporting after each. Best effort on
 * purpose: a failure is counted and the rest carry on, because a missing file must never keep a
 * captain out of a map.
 */
export async function warmUrls(urls, { onProgress = null, concurrency = ART_WARM_CONCURRENCY, timeoutMs = ART_WARM_TIMEOUT_MS } = {}) {
  const store = await artStore();
  return runPool(urls, {
    onProgress,
    concurrency,
    work: async (url) => {
      const already = store ? await store.match(url) : null;
      if (already) return Number(already.headers.get('content-length') ?? 0) || 0;
      const blob = await storedBlob(store, url, { timeoutMs });
      return blob.size;
    },
  });
}

/**
 * JSON under `models/` that the **editor rewrites** — a world's surface map is 7 MB and the file
 * keeps its name, so it is kept in the store under that name *with its ETag* and revalidated on
 * every read: an unchanged map answers `304` and the stored copy is read from disk, a rewritten
 * one replaces it. The browser's own HTTP cache is not enough here for the same reason the models
 * are not: the map is a large entry, and a store has no per-entry cap.
 *
 * Offline, the last copy is served rather than nothing.
 */
const freshInFlight = new Map();

/** One read per file even when the warm and the open ask together. */
function singleFlight(url, run) {
  const key = artUrl(url);
  if (freshInFlight.has(key)) return freshInFlight.get(key);
  const job = run(key);
  freshInFlight.set(key, job);
  job.then(() => freshInFlight.delete(key), () => freshInFlight.delete(key));
  return job;
}

async function readFresh(key, { timeoutMs = ART_WARM_TIMEOUT_MS, read }) {
  const store = await artStore();
  const hit = store ? await store.match(key) : null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = {};
    const etag = hit?.headers?.get('etag');
    if (etag) headers['if-none-match'] = etag;
    const response = await fetch(key, { cache: 'no-store', headers, signal: controller.signal });
    if (response.status === 304 && hit) return await read(hit);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    // Clone before the body is read: a store failure must never cost the file.
    if (store) store.put(key, response.clone()).catch(() => {});
    return await read(response);
  } catch (error) {
    if (hit) return await read(hit);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export function storedJson(url, options) {
  return singleFlight(url, (key) => readFresh(key, { ...options, read: (response) => response.json() }));
}

/** A blob (a texture) the editor rewrites under the same name: revalidated, like the maps. */
export function storedBlobFresh(url, options) {
  return singleFlight(url, (key) => readFresh(key, { ...options, read: (response) => response.blob() }));
}

/** Read a JSON file through the store, best effort: used by the console to warm the next world. */
export async function warmJson(url, options) {
  try {
    return await storedJson(url, options);
  } catch {
    return null;
  }
}

/**
 * One manifest, read once a page: every view asks the same loader, so a captain crossing galaxy,
 * sector and surface costs one 7 KB request instead of one per view.
 */
let manifestPromise = null;
export function loadManifest() {
  manifestPromise ??= fetch(MANIFEST_URL, { cache: 'no-store' })
    .then((answer) => (answer.ok ? answer.json() : null))
    .catch(() => null);
  // A failed read is not remembered: the next view may be on a network that works.
  manifestPromise.then((manifest) => { if (!manifest) manifestPromise = null; });
  return manifestPromise;
}

/** The art files a list of hull classes wears, in the manifest's own spelling. */
export function hullUrls(manifest, types = []) {
  const urls = [];
  const seen = new Set();
  for (const type of types) {
    const file = manifest?.ships?.[type];
    if (!file) continue;
    const url = `./models/${file}`;
    if (seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}

/** Every URL a scene draws on: its hulls, then the world every one of them flies over. */
export function sceneUrls(manifest, types = []) {
  const urls = hullUrls(manifest, types);
  if (manifest?.planetFile) urls.push(`./models/${manifest.planetFile}`);
  return urls;
}

/**
 * The Draco decoder, fetched once so the first compressed hull does not wait for a CDN. The
 * modules themselves are already imported by the page; only the decoder is fetched lazily.
 */
export const DRACO_URLS = Object.freeze([
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js',
  'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/libs/draco/gltf/draco_decoder.wasm',
]);

let dracoWarmed = null;
export function warmDraco() {
  if (dracoWarmed) return dracoWarmed;
  dracoWarmed = (async () => {
    let warmed = 0;
    await Promise.all(DRACO_URLS.map(async (url) => {
      try {
        const response = await fetch(url, { cache: 'force-cache' });
        if (response.ok) warmed += 1;
        await response.arrayBuffer().catch(() => {});
      } catch { /* a cold CDN is not an error */ }
    }));
    return warmed;
  })();
  return dracoWarmed;
}
