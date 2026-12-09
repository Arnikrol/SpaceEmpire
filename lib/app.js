/**
 * The HTTP surface, as a factory.
 *
 * `server.js` is the launcher; this is the part the tests can start on a port of their
 * own with a throwaway data directory. Every rule it applies — a seat is proved by its
 * token, a turn resolves only when every human seat has ended theirs, a body is capped —
 * is exercised end to end from here.
 */
import http from 'node:http';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createStore } from './game-store.js';
import { lanAddresses, readPublishedUrl } from './net.js';
import {
  MODULES, SHIPS, applyBattleOutcome, levelUp, levelUpProblem, militiaOf, placeModule, placeOp,
  queueOrders, resolveTurn, seatOf, viewFor,
} from '../public/empire-rules.js';
import { ensureFields } from '../public/fields-rules.js';
import { techOf } from '../public/progression.js';
import { battleAiPlan, battleOutcome, clearBattlePlan, commitBattleRound, createBattle, queueBattleOrder, resolveBattlePhase, resolveBattleRound } from '../public/tactical-rules.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultPublic = path.join(here, '..', 'public');

const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
});

/** The binary art a year-long immutable cache exists for; a rewritten JSON beside it must revalidate (2026-12-09). */
const IMMUTABLE_EXTENSIONS = Object.freeze(new Set(['.glb', '.gltf', '.bin', '.png', '.jpg', '.jpeg', '.webp', '.ktx2']));

/**
 * The `cache-control` one response deserves (the arena's loading lesson, applied here).
 *
 * The 100 MB-scale art is what the year-long immutable cache exists for — but only the **binary** art: a JSON the
 * editor rewrites (`manifest.json`, a surface map, the terrain overrides) must revalidate, or the game keeps drawing
 * yesterday's world. A query string (`?cache-bust=1`) never changes the rule — the file's own extension decides.
 */
export function cacheControlFor(name) {
  const text = String(name ?? '').split('?')[0].split('#')[0].replace(/\\/g, '/');
  if (!text.includes('/models/')) return 'no-cache';
  const dot = text.lastIndexOf('.');
  const extension = dot === -1 ? '' : text.slice(dot).toLowerCase();
  return IMMUTABLE_EXTENSIONS.has(extension) ? 'public, max-age=31536000, immutable' : 'no-cache';
}

const send = (res, status, body, type = 'application/json; charset=utf-8') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const fail = (res, status, error) => send(res, status, { ok: false, error });

/**
 * The galaxy table as the editor saves it: `{ s0: { x, y, z, name, type, size }, … }`, checked down to
 * the fields a star has. A row that is not an object, or that says nothing, is dropped; positions are
 * clamped to the ball a galaxy is thrown into, so a click that lands off the map cannot fling a star
 * out of reach.
 */
function cleanGalaxy(raw) {
  const kinds = new Set(['terran', 'ocean', 'barren', 'volcanic', 'ice', 'gas']);
  const clean = {};
  if (!raw || typeof raw !== 'object') return clean;
  for (const [id, value] of Object.entries(raw).slice(0, 64)) {
    if (!/^s\d{1,3}$/.test(id) || !value || typeof value !== 'object') continue;
    const row = {};
    for (const axis of ['x', 'y', 'z']) {
      const parsed = Number(value[axis]);
      if (Number.isFinite(parsed)) row[axis] = Math.round(Math.max(-1_400, Math.min(1_400, parsed)));
    }
    if (row.x === undefined && row.y === undefined && row.z === undefined && !value.name && !value.type && value.size === undefined) continue;
    const name = String(value.name ?? '').replace(/\s+/g, ' ').trim();
    if (name) row.name = name.slice(0, 24);
    if (kinds.has(value.type)) row.type = value.type;
    const size = Math.round(Number(value.size));
    if (Number.isFinite(size) && size >= 1 && size <= 8) row.size = size;
    if (Object.keys(row).length) clean[id] = row;
  }
  return clean;
}

/** The machines allowed to write the workbench's table — the ones sitting at this keyboard. */
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

/** The folders an uploaded model may land in, so a header cannot walk out of `public/models`. */
const ASSET_GROUPS = new Set(['terrains', 'buildings', 'ships', 'bships', 'planets', 'ground', 'stations', 'props']);

/** Raw bytes of a body, capped — an uploaded model is big, and a huge one is an attack. */
function readBytes(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * A patch of the manifest, checked field by field: `terrains` (planet kind → list of files), `buildings`
 * (key → file), `ships` (class → file) and `nose` (class → degrees). Only the fields present in the patch
 * change; a value that is not the right shape is refused rather than written, so a bad click cannot
 * leave the game without its art. Returns the merged manifest, or null when the patch is not usable.
 */
function mergeManifest(manifest, patch) {
  if (!patch || typeof patch !== 'object') return null;
  const next = JSON.parse(JSON.stringify(manifest));
  const file = (value) => {
    const text = String(value ?? '').replace(/\\/g, '/').trim();
    return /^[a-z0-9_-]+\/[a-z0-9._-]+\.glb$/i.test(text) && !text.includes('..') ? text : null;
  };
  const kinds = new Set(['terran', 'ocean', 'barren', 'volcanic', 'ice', 'gas']);
  let touched = false;
  if (patch.terrains && typeof patch.terrains === 'object') {
    next.terrains = { ...(next.terrains ?? {}) };
    for (const [kind, list] of Object.entries(patch.terrains)) {
      if (!kinds.has(kind) || !Array.isArray(list)) continue;
      const rows = [];
      for (const entry of list.slice(0, 8)) {
        const path = file(entry);
        if (path && !rows.includes(path)) rows.push(path);
      }
      next.terrains[kind] = rows;
      touched = true;
    }
  }
  for (const group of ['buildings', 'ships']) {
    if (!patch[group] || typeof patch[group] !== 'object') continue;
    next[group] = { ...(next[group] ?? {}) };
    for (const [key, value] of Object.entries(patch[group]).slice(0, 64)) {
      if (!/^[a-z0-9_-]{1,24}$/i.test(key)) continue;
      if (value === null) {
        delete next[group][key];
        touched = true;
        continue;
      }
      const path = file(value);
      if (!path) continue;
      next[group][key] = path;
      touched = true;
    }
  }
  if (patch.nose && typeof patch.nose === 'object') {
    next.nose = { ...(next.nose ?? {}) };
    for (const [key, value] of Object.entries(patch.nose).slice(0, 64)) {
      if (!/^[a-z0-9_-]{1,24}$/i.test(key)) continue;
      const degrees = Number(value);
      if (!Number.isFinite(degrees)) continue;
      next.nose[key] = Math.round(degrees) % 360;
      touched = true;
    }
  }
  return touched ? next : null;
}

/** A file-name-safe word for a map, so a name typed by hand cannot walk out of its folder. */
const slug = (value) => String(value ?? '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);

/**
 * A map as the editor saves it: Tiled's own JSON, checked down to the numbers it is allowed to carry.
 *
 * The editor writes maps Tiled can open (`type: 'map'`, `orientation: 'orthogonal'`, one tileset with
 * named tiles and one `tilelayer` per layer), so the shape is Tiled's, and everything that is not one of
 * those fields is dropped rather than stored. A cell is a gid: 0 is empty, `n` is the (n−1)th tile of the
 * palette. Returns null when the body is not a map at all.
 */
function cleanMap(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const width = Math.round(Number(raw.width));
  const height = Math.round(Number(raw.height));
  // A surface map is a planet's whole tile grid: the editor paints 1 920 a side on a map a hundred times the area
  // of the first pass, so the cap is a sanity limit rather than a design one — four thousand a side is sixteen
  // million cells, and past that the JSON is the problem, not the planet.
  if (!(width >= 1 && width <= 4096 && height >= 1 && height <= 4096)) return null;
  const tilewidth = Math.min(256, Math.max(4, Math.round(Number(raw.tilewidth) || 32)));
  const tileheight = Math.min(256, Math.max(4, Math.round(Number(raw.tileheight) || tilewidth)));
  const palette = Array.isArray(raw.tilesets?.[0]?.tiles) ? raw.tilesets[0].tiles : [];
  const tiles = [];
  for (const [index, tile] of palette.slice(0, 64).entries()) {
    const label = String(tile?.properties?.find?.((prop) => prop?.name === 'terrain')?.value ?? tile?.name ?? `tile ${index + 1}`)
      .replace(/\s+/g, ' ').trim().slice(0, 32);
    const colour = /^#[0-9a-f]{6}$/i.test(String(tile?.properties?.find?.((prop) => prop?.name === 'colour')?.value ?? ''))
      ? String(tile.properties.find((prop) => prop.name === 'colour').value).toLowerCase()
      : null;
    const top = Math.round(Number(tile?.properties?.find?.((prop) => prop?.name === 'height')?.value));
    const row = { id: index, properties: [{ name: 'terrain', type: 'string', value: label }] };
    if (colour) row.properties.push({ name: 'colour', type: 'string', value: colour });
    if (Number.isFinite(top) && top > 0) row.properties.push({ name: 'height', type: 'int', value: Math.min(9, top) });
    tiles.push(row);
  }
  const layers = [];
  for (const layer of (Array.isArray(raw.layers) ? raw.layers : []).slice(0, 24)) {
    if (!layer || typeof layer !== 'object') continue;
    const data = Array.isArray(layer.data) ? layer.data : [];
    const cells = new Array(width * height).fill(0);
    for (let i = 0; i < cells.length; i += 1) {
      const gid = Math.round(Number(data[i]));
      cells[i] = Number.isFinite(gid) && gid > 0 && gid <= tiles.length + 1 ? gid : 0;
    }
    layers.push({
      id: layers.length + 1,
      name: String(layer.name ?? `layer ${layers.length + 1}`).replace(/\s+/g, ' ').trim().slice(0, 40) || `layer ${layers.length + 1}`,
      type: 'tilelayer',
      visible: layer.visible !== false,
      opacity: 1,
      width,
      height,
      data: cells,
    });
  }
  if (!layers.length) return null;
  return {
    type: 'map',
    version: '1.10',
    tiledversion: '1.12.2',
    class: '',
    orientation: 'orthogonal',
    renderorder: 'right-down',
    infinite: false,
    width,
    height,
    tilewidth,
    tileheight,
    nextlayerid: layers.length + 1,
    nextobjectid: 1,
    properties: [{ name: 'game', type: 'string', value: 'space-empire' }],
    tilesets: [{
      firstgid: 1,
      name: 'terrains',
      tilewidth,
      tileheight,
      tilecount: tiles.length,
      columns: tiles.length,
      margin: 0,
      spacing: 0,
      tiles,
    }],
    layers,
  };
}

/** Read a JSON body, capped: an order sheet is small and a huge body is an attack. */
function readJson(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Body is not JSON.'));
      }
    });
    req.on('error', reject);
  });
}

/** True when every human seat that is still alive has ended its turn. */
const allReady = (state) => state.seats
  .filter((seat) => seat.human && seat.alive)
  .every((seat) => Boolean(state.ready?.[seat.id]));

export function createApp({ dataDir, publicDir = defaultPublic, publicUrlFile = null, port = null } = {}) {
  /**
   * The galaxy table the map editor writes (`models/galaxy-overrides.json`). It is read fresh for every
   * new match, so a star moved in the editor is where the *next* game finds it — a match already under
   * way keeps the galaxy it was dealt.
   */
  const galaxyTable = () => {
    const file = path.join(publicDir, 'models', 'galaxy-overrides.json');
    if (!existsSync(file)) return {};
    try {
      return JSON.parse(readFileSync(file, 'utf8'))?.systems ?? {};
    } catch {
      return {};
    }
  };
  const store = createStore({ dir: dataDir, galaxy: galaxyTable });

  /**
   * The orbital economy needs the sector's fields and banks on the state before a turn is
   * resolved or a platform is anchored. They are generated per **owned** system only, and only
   * once (the state keeps them), so a match pays for its own sky, not the galaxy's.
   */
  const hydrate = (state) => {
    for (const system of state.systems ?? []) {
      if (system.owner !== null || (system.fieldOps ?? []).length) ensureFields(state, system);
    }
    return state;
  };

  const answerFor = (game, seat) => ({
    ok: true,
    id: game.id,
    seat,
    turn: game.state.turn,
    winner: game.state.winner,
    ready: game.state.ready,
    battle: game.state.battle && game.state.battle.seats?.includes(seat) ? game.state.battle : null,
    state: viewFor(hydrate(game.state), seat),
  });

  const resolveIfReady = (game) => {
    if (game.state.winner !== null || !allReady(game.state)) return false;
    hydrate(game.state);
    game.state = resolveTurn(game.state);
    // A meeting that involves a captain is fought by hand, between the turns.
    openNextBattle(game);
    store.put(game);
    return true;
  };

  /** Take the first queued encounter and open it as a battle the seats can play. */
  function openNextBattle(game) {
    const state = game.state;
    if (state.battle) return;
    const next = state.encounters?.shift?.();
    state.encounters = state.encounters ?? [];
    if (!next) return;
    const system = state.systems.find((entry) => entry.id === next.system);
    if (!system) return;
    const fleetsOf = (seat) => state.fleets.filter((fleet) => fleet.system === system.id && fleet.seat === seat);
    const battle = createBattle({
      id: `b${state.turn}-${system.id}`,
      system,
      attackerSeat: next.attacker,
      defenderSeat: next.defender,
      attackers: fleetsOf(next.attacker),
      defenders: fleetsOf(next.defender),
      militia: next.militia ?? militiaOf(system),
      names: Object.fromEntries(state.seats.map((seat) => [seat.id, seat.name])),
      tech: { [next.attacker]: techOf(state, next.attacker), [next.defender]: techOf(state, next.defender) },
      rng: () => 0.5,
    });
    state.battle = battle;
    if (battle.done) finishBattle(game);
  }

  /** Write a decided battle back to the map, then let the next one open. */
  function finishBattle(game) {
    const state = game.state;
    const battle = state.battle;
    if (!battle?.done) return;
    applyBattleOutcome(state, battle, battleOutcome(battle));
    state.battle = null;
    openNextBattle(game);
  }

  /**
   * Let the machine play its side of the round. A rival is not a captain: it writes its plan
   * and seals it at once, blind to what the human wrote — that is the whole WEGO bargain.
   */
  /**
 * A fight one side cannot shoot in is not a battle — it is a bombardment. When a fleet arrives over a
 * colony whose only defence is the ground, or an unarmed fleet is caught, the round plays itself out
 * with `resolveBattlePhase` so the captain never has to open a tactical board to watch militia die.
 * (The ground's own answer is `bombard`, which is an order a captain writes; this is what happens when
 * nobody writes one.)
 */
function settleOneSidedBattles(game) {
  const state = game.state;
  let guard = 0;
  while (state.battle && !state.battle.done && guard < 12) {
    const battle = state.battle;
    const armed = battle.seats.filter((seat) => (battle.ships ?? [])
      .some((ship) => ship.seat === seat && ship.hp > 0 && (SHIPS[ship.type]?.attack ?? 0) > 0));
    if (armed.length === battle.seats.length) break;
    state.battle = resolveBattlePhase(battle, () => Math.random());
    guard += 1;
  }
  if (state.battle?.done) finishBattle(game);
}

function runBattleAi(game) {
    const state = game.state;
    let guard = 0;
    while (state.battle && !state.battle.done && guard < 8) {
      const battle = state.battle;
      const seat = battle.seats.find((key) => seatOf(state, key)?.human === false && !battle.ready?.[key]);
      if (seat === undefined) break;
      state.battle = battleAiPlan(battle, seat, () => Math.random()).battle;
      const committed = commitBattleRound(state.battle, seat);
      if (committed.ok) state.battle = committed.battle;
      guard += 1;
      if (state.battle.done) break;
      if (state.battle.seats.every((key) => state.battle.ready?.[key])) {
        state.battle = resolveBattleRound(state.battle, () => Math.random());
        guard += 1;
        break;
      }
    }
    if (state.battle?.done) finishBattle(game);
  }

  async function api(req, res, url) {
    const parts = url.pathname.split('/').filter(Boolean); // ['api', 'games', id, action]
    if (parts[1] === 'health') {
      return send(res, 200, { ok: true, service: 'space-empire', games: store.size, uptimeMs: Math.round(process.uptime() * 1000) });
    }
    if (parts[1] === 'net') {
      // The page builds its invite link from this: a live tunnel first, because a LAN
      // address is not something a friend on another network can open.
      const file = publicUrlFile ?? ((process.env.PUBLIC_URL_FILE ?? '').trim() || path.join(here, '..', 'data', 'public-url.json'));
      const published = (process.env.PUBLIC_URL ?? '').trim() || readPublishedUrl(file);
      return send(res, 200, {
        ok: true,
        port: port ?? server.address()?.port ?? null,
        publicUrl: published || null,
        lan: lanAddresses(),
      });
    }
    if (parts[1] === 'dev') {
      // The editor's own two endpoints (`Editor3D`'s asset shelf): one takes the bytes of a new model,
      // the other registers it — and any other change to the manifest — so an asset is *in the game*.
      if (parts[2] === 'assets') {
        // Every model on disk, so the editor can show a file that is not in a slot yet — that is what
        // "create one and add it to the game" starts from.
        if (req.method !== 'GET') return fail(res, 405, 'The asset list is a GET.');
        const files = [];
        for (const group of ASSET_GROUPS) {
          const dir = path.join(publicDir, 'models', group);
          if (!existsSync(dir)) continue;
          for (const name of (await readdir(dir)).filter((entry) => entry.toLowerCase().endsWith('.glb')).sort()) {
            files.push(`${group}/${name}`);
          }
        }
        return send(res, 200, { ok: true, files, groups: [...ASSET_GROUPS] });
      }
      if (parts[2] === 'asset') {
        if (req.method !== 'POST') return fail(res, 405, 'An asset is POSTed.');
        if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return fail(res, 403, 'Assets upload only from this machine.');
        const group = String(req.headers['x-group'] ?? '').toLowerCase();
        if (!ASSET_GROUPS.has(group)) return fail(res, 400, `Which group? One of ${[...ASSET_GROUPS].join(', ')}.`);
        const name = slug(req.headers['x-name'] ?? '');
        if (!name) return fail(res, 400, 'A model needs a file name.');
        const body = await readBytes(req, 64 * 1024 * 1024);
        // A .glb starts with the ASCII magic `glTF`; anything else is not a model and is not written.
        if (body.length < 12 || body.subarray(0, 4).toString('latin1') !== 'glTF') {
          return fail(res, 400, 'That is not a GLB (it does not start with glTF).');
        }
        const dir = path.join(publicDir, 'models', group);
        await mkdir(dir, { recursive: true });
        const file = path.join(dir, `${name}.glb`);
        await writeFile(file, body);
        return send(res, 200, { ok: true, file: `${group}/${name}.glb`, bytes: body.length });
      }
      if (parts[2] === 'manifest') {
        const file = path.join(publicDir, 'models', 'manifest.json');
        if (req.method === 'GET') {
          if (!existsSync(file)) return fail(res, 404, 'There is no manifest.');
          return send(res, 200, { ok: true, manifest: JSON.parse(await readFile(file, 'utf8')) });
        }
        if (req.method !== 'POST') return fail(res, 405, 'The manifest is GET or POST.');
        if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return fail(res, 403, 'The manifest saves only from this machine.');
        const body = await readJson(req, 512 * 1024);
        let manifest = {};
        if (existsSync(file)) {
          try {
            manifest = JSON.parse(await readFile(file, 'utf8'));
          } catch {
            return fail(res, 500, 'The manifest is not JSON.');
          }
        }
        const merged = mergeManifest(manifest, body ?? {});
        if (!merged) return fail(res, 400, 'That is not a manifest patch.');
        await writeFile(file, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
        return send(res, 200, {
          ok: true,
          terrains: Object.values(merged.terrains ?? {}).reduce((sum, list) => sum + list.length, 0),
          buildings: Object.keys(merged.buildings ?? {}).length,
          ships: Object.keys(merged.ships ?? {}).length,
          file: 'public/models/manifest.json',
        });
      }
      // The galaxy editor's own table (`public/galaxy-editor.html`, and the 3D map editor's galaxy mode).
      // A star moved or renamed here is where the *next* match deals it — see `createApp`'s galaxyTable.
      if (parts[2] === 'galaxy') {
        const file = path.join(publicDir, 'models', 'galaxy-overrides.json');
        if (req.method === 'GET') {
          let systems = {};
          if (existsSync(file)) {
            try {
              systems = JSON.parse(await readFile(file, 'utf8'))?.systems ?? {};
            } catch {
              systems = {};
            }
          }
          return send(res, 200, { ok: true, systems });
        }
        if (req.method === 'POST') {
          if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return fail(res, 403, 'The galaxy saves only from this machine.');
          const body = await readJson(req, 512 * 1024);
          const clean = cleanGalaxy(body?.systems ?? body);
          await writeFile(file, `${JSON.stringify({ systems: clean }, null, 2)}\n`, 'utf8');
          return send(res, 200, { ok: true, systems: Object.keys(clean).length, file: 'public/models/galaxy-overrides.json' });
        }
        return fail(res, 405, 'The galaxy table is GET or POST.');
      }
      // The editor's own table (`Editor3D`'s map tools). A map is one JSON file under
      // `public/models/maps/`, written by name, and only from this machine — the same rule the terrain
      // workbench and the arena's flame editor use.
      if (parts[2] === 'map' || parts[2] === 'maps') {
        const dir = path.join(publicDir, 'models', 'maps');
        if (req.method === 'GET') {
          const names = existsSync(dir)
            ? (await readdir(dir)).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort()
            : [];
          if (parts[2] === 'maps') return send(res, 200, { ok: true, maps: names });
          const name = slug(parts[3] ?? url.searchParams.get('name') ?? '');
          if (!name) return fail(res, 400, 'Which map?');
          const file = path.join(dir, `${name}.json`);
          if (!existsSync(file)) return fail(res, 404, `No map called ${name}.`);
          let map = null;
          try {
            map = JSON.parse(await readFile(file, 'utf8'));
          } catch {
            return fail(res, 500, 'That map file is not JSON.');
          }
          return send(res, 200, { ok: true, name, map });
        }
        if (req.method === 'POST') {
          if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return fail(res, 403, 'Maps save only from this machine.');
          const body = await readJson(req, 16 * 1024 * 1024);
          const map = cleanMap(body?.map ?? body);
          if (!map) return fail(res, 400, 'That is not a map: width, height, layers and a palette are required.');
          const name = slug(body?.name ?? map.name ?? 'map');
          await mkdir(dir, { recursive: true });
          // A surface map is a planet's whole tile grid — 1 920 × 1 920 cells is four million numbers, and pretty
          // printing turns 7 MB into 40. The file is still plain Tiled JSON, just not indented.
          await writeFile(path.join(dir, `${name}.json`), `${JSON.stringify(map)}\n`, 'utf8');
          return send(res, 200, { ok: true, name, file: `public/models/maps/${name}.json`, cells: map.layers.length * map.width * map.height });
        }
        return fail(res, 405, 'Maps are GET or POST.');
      }
      // The golden ground: the moulded terrain (heights, look, brush settings) and the model placement one map was
      // authored with, kept once as `public/models/maps/golden.json` and applied to every planet. It is deliberately
      // *not* run through `cleanMap` — it is not a tile grid, it is what the grid is painted from.
      if (parts[2] === 'golden') {
        const dir = path.join(publicDir, 'models', 'maps');
        const file = path.join(dir, 'golden.json');
        if (req.method === 'GET') {
          if (!existsSync(file)) return fail(res, 404, 'No golden source has been captured yet.');
          let golden = null;
          try {
            golden = JSON.parse(await readFile(file, 'utf8'));
          } catch {
            return fail(res, 500, 'The golden source file is not JSON.');
          }
          return send(res, 200, { ok: true, golden });
        }
        if (req.method === 'POST') {
          if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) return fail(res, 403, 'The golden source saves only from this machine.');
          const body = await readJson(req, 32 * 1024 * 1024);
          const golden = body?.golden ?? body;
          if (!golden || typeof golden !== 'object' || !golden.terrain) return fail(res, 400, 'A golden source needs a `terrain`.');
          await mkdir(dir, { recursive: true });
          await writeFile(file, `${JSON.stringify(golden)}\n`, 'utf8');
          return send(res, 200, {
            ok: true,
            file: 'public/models/maps/golden.json',
            name: golden.name ?? null,
            props: Array.isArray(golden.props) ? golden.props.length : 0,
          });
        }
        return fail(res, 405, 'The golden source is GET or POST.');
      }
      // The editor's own fit table (`Editor3D`'s terrain workbench). The game reads the file the
      // same way it reads any other static file; only the workbench needs an endpoint to *write* it,
      // and that is refused from anywhere but this machine — the rule the arena's flame editor uses.
      if (parts[2] !== 'terrain') return fail(res, 404, 'No such endpoint.');
      const file = path.join(publicDir, 'models', 'terrain-overrides.json');
      if (req.method === 'GET') {
        let table = {};
        if (existsSync(file)) {
          try {
            table = JSON.parse(await readFile(file, 'utf8'));
          } catch {
            table = {};
          }
        }
        return send(res, 200, { ok: true, terrains: table.terrains ?? {}, buildings: table.buildings ?? {} });
      }
      if (req.method === 'POST') {
        if (!LOOPBACK.has(req.socket.remoteAddress ?? '')) {
          return fail(res, 403, 'The terrain editor saves only from this machine.');
        }
        const body = await readJson(req, 256 * 1024);
        const clean = { terrains: {}, buildings: {} };
        for (const group of ['terrains', 'buildings']) {
          const rows = body?.[group];
          if (!rows || typeof rows !== 'object') continue;
          for (const [key, value] of Object.entries(rows)) {
            if (!value || typeof value !== 'object') continue;
            const row = {};
            for (const field of ['scale', 'yaw', 'pitch', 'lift']) {
              const number = Number(value[field]);
              if (Number.isFinite(number) && number !== 0 && !(field === 'scale' && number === 1)) row[field] = number;
            }
            if (value.axis === 'longest') row.axis = 'longest';
            const tileX = Math.round(Number(value.tileX));
            const tileZ = Math.round(Number(value.tileZ));
            if (Number.isFinite(tileX) && Number.isFinite(tileZ) && tileX >= 1 && tileZ >= 1 && tileX * tileZ > 1 && tileX <= 8 && tileZ <= 8) {
              row.tileX = tileX;
              row.tileZ = tileZ;
            }
            if (Array.isArray(value.pieces) && value.pieces.length) {
              const pieces = [];
              for (const piece of value.pieces.slice(0, 64)) {
                const entry = {};
                for (const field of ['u', 'v', 'yaw']) {
                  const number = Number(piece?.[field]);
                  if (Number.isFinite(number) && number !== 0) entry[field] = Math.round(number * 1000) / 1000;
                }
                if (piece?.mirrorX) entry.mirrorX = true;
                if (piece?.mirrorZ) entry.mirrorZ = true;
                pieces.push(entry);
              }
              if (pieces.length > 1) row.pieces = pieces;
            }
            if (Object.keys(row).length) clean[group][key] = row;
          }
        }
        await writeFile(file, `${JSON.stringify(clean, null, 2)}\n`, 'utf8');
        return send(res, 200, {
          ok: true,
          terrains: Object.keys(clean.terrains).length,
          buildings: Object.keys(clean.buildings).length,
          file: 'public/models/terrain-overrides.json',
        });
      }
      return fail(res, 405, 'The terrain table is GET or POST.');
    }
    if (parts[1] !== 'games') return fail(res, 404, 'No such endpoint.');

    if (parts.length === 2 && req.method === 'GET') return send(res, 200, { ok: true, games: store.list() });

    if (parts.length === 2 && req.method === 'POST') {
      const body = await readJson(req);
      const created = store.create(body);
      return send(res, 201, {
        ok: true, id: created.id, seat: created.seat, token: created.token,
        turn: created.state.turn, state: viewFor(created.state, created.seat),
      });
    }

    const id = parts[2];
    const action = parts[3];
    const game = store.get(id);
    if (!game) return fail(res, 404, 'No such game.');

    if (action === 'join' && req.method === 'POST') {
      const body = await readJson(req);
      const joined = store.join(id, body);
      if (joined.error) return fail(res, joined.status ?? 400, joined.error);
      return send(res, 200, {
        ok: true, id: joined.id, seat: joined.seat, token: joined.token,
        turn: joined.state.turn, state: viewFor(joined.state, joined.seat),
      });
    }

    // Everything below acts as a seat, and a seat is proved by its token.
    const presented = req.headers['x-seat-token'] ?? url.searchParams.get('token');
    const seat = store.seatOf(game, url.searchParams.get('seat') ?? '', String(presented ?? ''));
    if (seat === null) return fail(res, 401, 'That seat is not yours.');

    if (!action && req.method === 'GET') return send(res, 200, answerFor(game, seat));

    if (action === 'spot' && req.method === 'POST') {
      // Where the capital stands is the captain's choice on the ground, and it outlives the tab: the
      // world keeps the spot, so a reloaded console still draws the base where it was set down.
      if (game.state.winner !== null) return fail(res, 409, 'The match is over.');
      const body = await readJson(req);
      const system = game.state.systems.find((entry) => entry.id === body?.system);
      if (!system || system.owner !== seat) return fail(res, 400, 'That world is not yours.');
      if (!(system.buildings ?? []).includes('mainbase')) return fail(res, 400, 'There is no main base on that world yet.');
      const x = Math.round(Number(body?.x));
      const z = Math.round(Number(body?.z));
      if (!Number.isFinite(x) || !Number.isFinite(z)) return fail(res, 400, 'A spot needs an x and a z.');
      if (system.baseSpot) return fail(res, 409, 'That base’s spot is already set.');
      system.baseSpot = { x, z };
      store.put(game);
      return send(res, 200, answerFor(game, seat));
    }

    if (action === 'build' && req.method === 'POST') {
      // One purchase, one anchor: a module on a berth, a platform on a field, a scoop in a bank.
      // The rules decide; the console only prints the sentence that comes back.
      if (game.state.winner !== null) return fail(res, 409, 'The match is over.');
      if (game.state.battle) return fail(res, 409, 'A battle is waiting — finish it first.');
      const body = await readJson(req);
      const system = game.state.systems.find((entry) => entry.id === body?.system);
      if (!system) return fail(res, 400, 'That world is not on the map.');
      ensureFields(game.state, system);
      const order = { system: system.id, key: body?.key, field: body?.field, bank: body?.bank };
      const result = MODULES[body?.key]?.where === 'berth'
        ? placeModule(game.state, seat, order)
        : placeOp(game.state, seat, order);
      if (!result.ok) return fail(res, 400, result.why);
      store.put(game);
      return send(res, 200, answerFor(game, seat));
    }

    if (action === 'level' && req.method === 'POST') {
      // The station's development ladder is one rung at a time, paid in full.
      if (game.state.winner !== null) return fail(res, 409, 'The match is over.');
      const body = await readJson(req);
      const problem = levelUpProblem(game.state, seat, body?.system);
      if (problem) return fail(res, 400, problem);
      levelUp(game.state, seat, body.system);
      store.put(game);
      return send(res, 200, answerFor(game, seat));
    }

    if (action === 'orders' && req.method === 'POST') {
      if (game.state.winner !== null) return fail(res, 409, 'The match is over.');
      if (game.state.ready?.[seat]) return fail(res, 409, 'You have ended your turn — undo it first.');
      const body = await readJson(req);
      const queued = queueOrders(game.state, seat, body.orders ?? body);
      if (!queued.ok) return fail(res, 400, queued.why);
      store.put(game);
      // An order the action pools could not pay for is left off the sheet, with the reason
      // beside it, so the console can say why the click did not take.
      return send(res, 200, { ...answerFor(game, seat), refused: queued.refused });
    }

    if (action === 'end-turn' && req.method === 'POST') {
      if (game.state.winner !== null) return fail(res, 409, 'The match is over.');
      if (game.state.battle) return fail(res, 409, 'A battle is waiting — finish it first.');
      const body = await readJson(req);
      if (body.undo) {
        game.state.ready[seat] = false;
        store.put(game);
        return send(res, 200, answerFor(game, seat));
      }
      game.state.ready[seat] = true;
      const resolved = resolveIfReady(game);
      if (game.state.battle) runBattleAi(game);
      store.put(game);
      return send(res, 200, { ...answerFor(game, seat), resolved });
    }

    if (action === 'battle' && req.method === 'POST') {
      const battle = game.state.battle;
      if (!battle) return fail(res, 409, 'No battle is waiting.');
      if (!battle.seats.includes(seat)) return fail(res, 403, 'That fight is not yours.');
      if (battle.done) {
        finishBattle(game);
        return send(res, 200, answerFor(game, seat));
      }
      const body = await readJson(req);
      // WEGO: `order` writes one line of the round, `commit` seals it, `clear` throws it away.
      if (body.clear) {
        const cleared = clearBattlePlan(battle, seat);
        if (!cleared.ok) return fail(res, 400, cleared.why);
        game.state.battle = cleared.battle;
      } else if (body.commit || body.end) {
        const committed = commitBattleRound(battle, seat);
        if (!committed.ok) return fail(res, 400, committed.why);
        game.state.battle = committed.battle;
      } else {
        const result = queueBattleOrder(battle, seat, body.order ?? body.action ?? body);
        if (!result.ok) return fail(res, 400, result.why);
        game.state.battle = result.battle;
      }
      runBattleAi(game);
      // Alternating turns: the captain who is up resolves their phase the moment they seal it, and
      // the rival's phase is played straight after theirs — never at the same time.
      for (let guard = 0; guard < 6 && game.state.battle && !game.state.battle.done; guard += 1) {
        const active = game.state.battle;
        if (active.upNow === undefined || !active.ready?.[active.upNow]) break;
        game.state.battle = resolveBattlePhase(active, () => Math.random());
        runBattleAi(game);
      }
      if (game.state.battle && !game.state.battle.done
        && game.state.battle.upNow === undefined
        && game.state.battle.seats.every((key) => game.state.battle.ready?.[key])) {
        game.state.battle = resolveBattleRound(game.state.battle, () => Math.random());
      }
      // The last round is handed back even when it decided the fight: the captain should see
      // the round that ended it before the galaxy takes over.
      const lastRound = game.state.battle?.done ? game.state.battle : null;
      finishBattle(game);
      store.put(game);
      return send(res, 200, { ...answerFor(game, seat), battle: game.state.battle ?? lastRound });
    }

    if (req.method === 'DELETE' && seat === 0) {
      store.remove(id);
      return send(res, 200, { ok: true, removed: id });
    }

    return fail(res, 404, 'No such action.');
  }

  async function statics(req, res, url) {
    const relative = decodeURIComponent(url.pathname) === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.join(publicDir, relative);
    if (!file.startsWith(publicDir)) return fail(res, 403, 'Outside the public folder.');
    // `HEAD` is what the asset editor asks before it tries to load a model: the answer is the same, minus
    // the bytes.
    if (req.method === 'HEAD') {
      if (!existsSync(file) || !statSync(file).isFile()) return fail(res, 404, 'Not found.');
      const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, { 'content-type': type, 'content-length': statSync(file).size, 'cache-control': 'no-cache' });
      return res.end();
    }
    if (!existsSync(file) || !statSync(file).isFile()) {
      // A single-page shell: anything unknown that is not a file goes to the lobby.
      if (path.extname(relative)) return fail(res, 404, 'Not found.');
      return sendFile(res, path.join(publicDir, 'index.html'));
    }
    return sendFile(res, file);
  }

  async function sendFile(res, file) {
    const body = await readFile(file);
    const type = MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
    res.writeHead(200, {
      'content-type': type,
      'content-length': body.length,
      'cache-control': cacheControlFor(file),
    });
    res.end(body);
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    const run = url.pathname.startsWith('/api/') ? api(req, res, url) : statics(req, res, url);
    run.catch((error) => {
      process.stderr.write(`request failed: ${req.method} ${url.pathname} — ${error?.message ?? error}\n`);
      if (!res.headersSent) fail(res, 500, 'The server could not answer that.');
      else res.end();
    });
  });

  return { server, store };
}
