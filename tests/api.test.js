import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApp } from '../lib/app.js';
import { BATTLE } from '../public/tactical-rules.js';
import { generateGalaxy } from '../public/empire-rules.js';

/**
 * The turn API, over real HTTP on a port of its own.
 *
 * A turn-based game is a promise about **when** things happen: orders are kept until the
 * turn ends, a seat cannot move another seat's fleets, and a two-captain match waits for
 * both. Each is a test below, against the same server the browser talks to.
 */

const start = async ({ publicDir = null } = {}) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'space-empire-'));
  const { server, store } = createApp({ dataDir: dir, publicDir: publicDir ?? undefined, publicUrlFile: path.join(dir, 'public-url.json') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  const call = async (pathname, { method = 'GET', body = null, token = null, headers = null, raw = false } = {}) => {
    const response = await fetch(`${base}${pathname}`, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { 'x-seat-token': token } : {}), ...(headers ?? {}) },
      body: body === null ? undefined : (raw ? body : JSON.stringify(body)),
    });
    const json = await response.json().catch(() => ({}));
    return { status: response.status, json, raw: response };
  };
  const close = async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  };
  return { base, dir, store, call, close };
};

test('the shell, the health probe and the game list answer without a seat', async () => {
  const api = await start();
  try {
    const index = await fetch(`${api.base}/`);
    assert.equal(index.status, 200);
    assert.match(index.headers.get('content-type'), /text\/html/);
    assert.match(await index.text(), /SPACE<span>EMPIRE<\/span>/);

    const script = await fetch(`${api.base}/empire-rules.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get('content-type'), /javascript/);

    const health = await api.call('/api/health');
    assert.equal(health.json.ok, true);
    assert.equal(health.json.service, 'space-empire');

    const list = await api.call('/api/games');
    assert.deepEqual(list.json.games, [], 'a fresh server holds no games');
  } finally {
    await api.close();
  }
});

test('a game is created with a seat, a token and a map nobody else may act on', async () => {
  const api = await start();
  try {
    const created = await api.call('/api/games', { method: 'POST', body: { name: 'Arkad', rivals: 1, seed: 7 } });
    assert.equal(created.status, 201);
    const { id, seat, token, state } = created.json;
    assert.equal(seat, 0);
    assert.equal(typeof token, 'string');
    assert.ok(token.length >= 20, 'a token is not guessable');
    assert.equal(state.systems.length, 26);
    assert.equal(state.seats.length, 2);
    // The opening (2026-12-01): one colony ship per seat, over its own unclaimed world. The main
    // base exists only once that hull lands.
    assert.equal(state.fleets.filter((fleet) => fleet.seat === seat).length, 1, 'one fleet');
    assert.deepEqual(state.fleets[0].ships.map((ship) => ship.type), ['colony'], 'one colony ship');
    const home = state.systems.find((system) => system.id === state.seats[0].homeworld);
    assert.equal(home.owner, null, 'the homeworld waits for the landing');
    assert.equal(home.colony ?? null, null, 'no base stands yet');

    // The file is on disk, so a restart resumes rather than forgets.
    const files = readdirSync(api.dir).filter((name) => name.endsWith('.json'));
    assert.deepEqual(files, [`${id}.json`]);

    assert.equal((await api.call(`/api/games/${id}?seat=0`)).status, 401, 'no token, no seat');
    assert.equal((await api.call(`/api/games/${id}?seat=0`, { token: 'x'.repeat(token.length) })).status, 401,
      'a wrong token is refused');
    const mine = await api.call(`/api/games/${id}?seat=0`, { token });
    assert.equal(mine.status, 200);
    assert.equal(mine.json.state.you, 0);
    assert.equal(mine.json.state.seats[1].stock, null, 'the rival’s bank is not sent to me');
  } finally {
    await api.close();
  }
});

test('the colony ship lands, the main base is founded, and orders are kept until the turn ends', async () => {
  const api = await start();
  try {
    const { json } = await api.call('/api/games', { method: 'POST', body: { name: 'Arkad', rivals: 1, seed: 7 } });
    const { id, token, state } = json;
    const home = state.seats[0].homeworld;
    const colony = state.fleets.find((fleet) => fleet.seat === 0);

    // 1 — the landing. Until the turn is ended the world is untouched.
    const landing = await api.call(`/api/games/${id}/orders?seat=0`, {
      method: 'POST', token, body: { orders: { colonize: [{ fleet: colony.id, system: home }] } },
    });
    assert.equal(landing.status, 200);
    assert.equal(landing.json.state.pending[0].colonize.length, 1, 'the landing is on the sheet');
    assert.equal(landing.json.state.systems.find((s) => s.id === home).owner, null, 'and not yet played');
    const landed = await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} });
    assert.equal(landed.json.resolved, true, 'one human seat: ending the turn resolves it');
    assert.equal(landed.json.turn, 2);
    const base = landed.json.state.systems.find((s) => s.id === home);
    assert.equal(base.owner, 0, 'the world is claimed');
    assert.ok(base.buildings.includes('mainbase'), 'and the main base stands on it');

    // 2 — a build is kept, not applied.
    const queued = await api.call(`/api/games/${id}/orders?seat=0`, {
      method: 'POST', token, body: { orders: { build: [{ system: home, kind: 'ship', key: 'colony' }] } },
    });
    assert.equal(queued.status, 200);
    assert.equal(queued.json.state.pending[0].build.length, 1, 'the sheet is stored');
    assert.equal(queued.json.state.systems.find((s) => s.id === home).colony.queue.length, 0, 'the yard has not started');

    const ended = await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} });
    assert.equal(ended.json.resolved, true);
    assert.equal(ended.json.turn, 3);
    const yard = ended.json.state.systems.find((s) => s.id === home).colony.queue;
    assert.equal(yard.length, 1, 'and now the yard is working on it');

    // The next turn begins free: ending it again is a new order sheet, not a bug.
    const next = await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} });
    assert.equal(next.json.resolved, true);
    assert.equal(next.json.turn, 4);
  } finally {
    await api.close();
  }
});

test('an order the action pools cannot pay for is refused, and the sheet keeps what it paid for', async () => {
  const api = await start();
  try {
    const { json } = await api.call('/api/games', { method: 'POST', body: { name: 'Arkad', rivals: 1, seed: 7 } });
    const { id, token, state } = json;
    const home = state.seats[0].homeworld;
    const colony = state.fleets.find((fleet) => fleet.seat === 0);
    await api.call(`/api/games/${id}/orders?seat=0`, {
      method: 'POST', token, body: { orders: { colonize: [{ fleet: colony.id, system: home }] } },
    });
    const landed = await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} });
    assert.equal(landed.json.turn, 2, 'the landing founded the base');
    assert.equal(typeof landed.json.state.actions?.colonies?.[home]?.left, 'number',
      'the view carries the colony pool');

    // Two builds at one colony in one sheet: the colony has one action, so one is laid down.
    const queued = await api.call(`/api/games/${id}/orders?seat=0`, {
      method: 'POST', token,
      body: { orders: { build: [{ system: home, kind: 'ship', key: 'scout' }, { system: home, kind: 'ship', key: 'corvette' }] } },
    });
    assert.equal(queued.status, 200);
    assert.equal(queued.json.state.pending[0].build.length, 1, 'the accepted build is on the sheet');
    assert.equal(queued.json.refused.length, 1, 'the other is refused with a reason');
    assert.match(queued.json.refused[0], /already acted this turn/);
    assert.equal(queued.json.state.actions.colonies[home].left, 0, 'and the colony’s pool is spent');
    assert.equal(queued.json.state.actions.empire.left, 1, 'the empire has not acted');
  } finally {
    await api.close();
  }
});

test('ending a turn can be undone before the other captain is ready', async () => {
  const api = await start();
  try {
    const { json } = await api.call('/api/games', { method: 'POST', body: { name: 'Arkad', rivals: 1, seed: 3 } });
    const { id, token } = json;
    const joined = await api.call(`/api/games/${id}/join`, { method: 'POST', body: { name: 'Friend' } });
    assert.equal(joined.status, 200);
    assert.equal(joined.json.seat, 1);

    const first = await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} });
    assert.equal(first.json.resolved, false, 'two humans: the turn waits');
    assert.equal(first.json.turn, 1, 'and the clock has not moved');

    // A captain who has ended their turn cannot keep adding to it.
    const late = await api.call(`/api/games/${id}/orders?seat=0`, {
      method: 'POST', token, body: { orders: { build: [] } },
    });
    assert.equal(late.status, 409, 'orders are closed once the turn is ended');

    const undone = await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: { undo: true } });
    assert.equal(undone.json.ready['0'], false, 'the end of the turn is undone');

    // Both ready: the turn resolves once, on the second captain's press.
    await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} });
    const second = await api.call(`/api/games/${id}/end-turn?seat=1`, { method: 'POST', token: joined.json.token, body: {} });
    assert.equal(second.json.resolved, true);
    assert.equal(second.json.turn, 2);
    assert.equal(second.json.ready['0'], false, 'and both seats start the new turn free');
  } finally {
    await api.close();
  }
});

test('a friend with the room code takes the free seat and nothing else', async () => {
  const api = await start();
  try {
    const { json } = await api.call('/api/games', { method: 'POST', body: { name: 'Arkad', rivals: 2, seed: 5 } });
    const { id, token } = json;
    const first = await api.call(`/api/games/${id}/join`, { method: 'POST', body: { name: 'Friend' } });
    const second = await api.call(`/api/games/${id}/join`, { method: 'POST', body: { name: 'Third' } });
    assert.equal(first.json.seat, 1);
    assert.equal(second.json.seat, 2);
    assert.match(second.json.state.log.find((entry) => entry.turn === 1).text, /Arkad vs Friend vs Third/,
      'the opening briefing names the captains who actually took the seats');
    assert.equal((await api.call(`/api/games/${id}/join`, { method: 'POST', body: { name: 'Late' } })).status, 409,
      'a full table takes no more captains');
    assert.notEqual(first.json.token, second.json.token, 'each seat has its own token');

    // The host's token cannot act as the guest's seat.
    const stolen = await api.call(`/api/games/${id}/orders?seat=1`, {
      method: 'POST', token, body: { orders: { build: [] } },
    });
    assert.equal(stolen.status, 401);
  } finally {
    await api.close();
  }
});

test('a malformed request is refused without taking the server with it', async () => {
  const api = await start();
  try {
    const created = await api.call('/api/games', { method: 'POST', body: { name: 'Arkad', rivals: 1, seed: 7 } });
    const { id, token } = created.json;
    const bad = await fetch(`${api.base}/api/games/${id}/orders?seat=0`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-seat-token': token },
      body: '{not json',
    });
    assert.equal(bad.status, 500, 'a broken body is an error, not a crash');
    assert.equal((await api.call('/api/health')).json.ok, true, 'and the server still answers');
    assert.equal((await api.call('/api/games/NOPE')).status, 404);
  } finally {
    await api.close();
  }
});

test('the match ends on the wire when a captain wins', async () => {
  const api = await start();
  try {
    const { json } = await api.call('/api/games', { method: 'POST', body: { name: 'Arkad', rivals: 1, seed: 7 } });
    const { id, token } = json;
    // Reach into the save the way a long match would: the rival's homeworld falls.
    const game = api.store.get(id);
    const seat = 0;
    for (const system of game.state.systems) if (system.home === 1) system.owner = seat;
    game.state.seats[1].alive = false;
    api.store.put(game);

    const ended = await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} });
    assert.equal(ended.json.winner, seat, 'the winner is on the wire');
    assert.equal(ended.json.state.winner, seat, 'and in the state the console renders');
    assert.equal((await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} })).status, 409,
      'a finished match takes no more turns');
  } finally {
    await api.close();
  }
});

test('the game says how it can be reached, and invents no public address', async () => {
  const api = await start();
  try {
    const net = await api.call('/api/net');
    assert.equal(net.json.ok, true);
    assert.equal(net.json.publicUrl, null, 'no tunnel was started for this test');
    assert.ok(Array.isArray(net.json.lan), 'the LAN list is always an array');
    assert.equal(net.json.port, Number(new URL(api.base).port), 'and the port is the one actually serving');
  } finally {
    await api.close();
  }
});
test('a meeting with a captain becomes a battle they play by hand, not a dice roll', async () => {
  const api = await start();
  try {
    const { json } = await api.call('/api/games', { method: 'POST', body: { name: 'Arkad', rivals: 1, seed: 21 } });
    const { id, token } = json;
    // Reach into the save the way a long match would: both bases founded, and a war fleet over
    // the rival's homeworld (the opening only hands out a colony ship).
    const game = api.store.get(id);
    const rivalHome = game.state.systems.find((system) => system.home === 1);
    for (const home of [game.state.systems.find((system) => system.home === 0), rivalHome]) {
      home.owner = home.home;
      home.colony = { pop: 4, progress: 0, queue: [] };
      home.buildings = ['mainbase'];
    }
    game.state.fleets.push({ id: 'raid', seat: 0, system: rivalHome.id, ships: [{ type: 'corvette', hp: 24 }], move: null });
    api.store.put(game);

    const ended = await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} });
    const battle = ended.json.battle;
    assert.ok(battle, 'the contact opened a battle on the wire');
    assert.equal(battle.system, rivalHome.id);
    assert.equal(battle.seats[0], 0);
    assert.equal(battle.upNow, battle.seats[0], 'alternating turns: the attacker is up first');
  assert.equal(battle.active, battle.upNow, 'and the console shows the same captain');
    assert.equal(battle.ap[0], 6, 'one pool, six points');
    assert.equal(battle.round, 1);
    assert.equal(rivalHome.owner, 1, 'the world has not changed hands yet');

    // A battle blocks the turn: the fight comes first.
    const blocked = await api.call(`/api/games/${id}/end-turn?seat=0`, { method: 'POST', token, body: {} });
    assert.equal(blocked.status, 409);

    const shooter = battle.ships.find((ship) => ship.seat === 0);
    assert.ok(shooter.guns.length, 'the hull carries a book of guns');
    assert.ok(shooter.faces.fore, 'and four shield faces');
    // The colony batteries always sit at the middle of the arena, so a burn to the middle
    // puts the hull in range whatever depth it was laid out at.
    const target = battle.ships.find((ship) => ship.seat === 1 && ship.type === 'militia')
      ?? battle.ships.find((ship) => ship.seat === 1);
    assert.ok(target, 'there is something to shoot at');

    const burned = await api.call(`/api/games/${id}/battle?seat=0`, {
      method: 'POST', token: token, body: { order: { kind: 'thrust', ship: shooter.id, dir: { x: -shooter.x, y: -shooter.y, z: -shooter.z }, points: 2 } },
    });
    assert.equal(burned.status, 200, burned.json.error);
    assert.ok(burned.json.battle.ap[0] < 6, 'the burn came out of the one pool');
    assert.equal(burned.json.battle.ships.find((ship) => ship.id === shooter.id).x, shooter.x, 'nothing has moved yet');

    const sealed = await api.call(`/api/games/${id}/battle?seat=0`, { method: 'POST', token: token, body: { commit: true } });
    assert.equal(sealed.status, 200, sealed.json.error);
    // The rival sealed its own plan the moment the round opened, so committing resolves it.
    const resolved = sealed.json.battle;
    assert.ok(resolved, 'the round played out');
    assert.ok(resolved.round >= 2, 'a new round');
    // Alternating turns: the captain's phase resolved, then the rival's phase played out straight
    // after it, and the table came back to seat 0.
    assert.equal(resolved.upNow, resolved.seats[0], 'the turn came back round the table');
    assert.equal(resolved.frames.length, BATTLE.ticksPerRound, 'and left a timeline to replay');
    const moved = resolved.ships.find((ship) => ship.id === shooter.id);
    const speed = Math.hypot(moved.velocity.x, moved.velocity.y, moved.velocity.z);
    assert.ok(speed > 0 || moved.x !== shooter.x || moved.z !== shooter.z,
      `the hull is moving now (speed ${Math.round(speed)} u/s)`);

    // A second round: seal it empty and let the round play out. It may finish the fight, in
    // which case the server still hands back the round that decided it so it can be watched.
    const passed = await api.call(`/api/games/${id}/battle?seat=0`, { method: 'POST', token: token, body: { commit: true } });
    assert.equal(passed.status, 200, passed.json.error);
    const after = api.store.get(id).state;
    assert.ok(passed.json.battle, 'the round came back either way');
    assert.ok(passed.json.battle.round >= 2);
    assert.equal(passed.json.battle.frames.length, BATTLE.ticksPerRound, 'with a timeline');
    if (after.battle) {
      assert.equal(after.battle.done, false, 'the fight is still on');
    } else {
      assert.equal(passed.json.battle.done, true, 'the round decided the fight');
      assert.ok(Array.isArray(after.encounters), 'and no contact is left pending');
      const owner = api.store.get(id).state.systems.find((system) => system.id === rivalHome.id).owner;
      assert.ok(owner === 1 || owner === 0, 'the world belongs to somebody');
    }
  } finally {
    await api.close();
  }
});
test('the editor\u2019s fit table has a door to save to, on this machine only', async () => {
  const publicDir = mkdtempSync(path.join(tmpdir(), 'space-empire-public-'));
  mkdirSync(path.join(publicDir, 'models'), { recursive: true });
  const file = path.join(publicDir, 'models', 'terrain-overrides.json');
  writeFileSync(file, '{"terrains":{},"buildings":{}}\n');
  const api = await start({ publicDir });
  try {
    const empty = await api.call('/api/dev/terrain');
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.json, { ok: true, terrains: {}, buildings: {} });

    const saved = await api.call('/api/dev/terrain', {
      method: 'POST',
      body: {
        terrains: { 'terrains/ice.glb': { scale: 1.2, yaw: 15, axis: 'longest', junk: 'no' } },
        buildings: { 'buildings/mainbase.glb': { pitch: -12 } },
      },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.terrains, 1);
    assert.equal(saved.json.buildings, 1);

    const table = JSON.parse(readFileSync(file, 'utf8'));
    assert.deepEqual(table.terrains['terrains/ice.glb'], { scale: 1.2, yaw: 15, axis: 'longest' }, 'unknown fields are dropped');
    assert.deepEqual(table.buildings['buildings/mainbase.glb'], { pitch: -12 });

    // A row that changes nothing is not a row: back to "as the author left it".
    await api.call('/api/dev/terrain', {
      method: 'POST',
      body: { terrains: { 'terrains/ice.glb': { scale: 1, lift: 0 } }, buildings: {} },
    });
    const cleared = await api.call('/api/dev/terrain');
    assert.deepEqual(cleared.json.terrains, {}, 'a no-op row is dropped');
    assert.equal(cleared.status, 200);

    const missing = await api.call('/api/dev/nope');
    assert.equal(missing.status, 404);
  } finally {
    await api.close();
    rmSync(publicDir, { recursive: true, force: true });
  }
});

test('the map editor saves a Tiled map into the game, on this machine only', async () => {
  const publicDir = mkdtempSync(path.join(tmpdir(), 'space-empire-public-'));
  mkdirSync(path.join(publicDir, 'models'), { recursive: true });
  const api = await start({ publicDir });
  try {
    assert.deepEqual((await api.call('/api/dev/maps')).json, { ok: true, maps: [] }, 'no maps yet');

    const tiles = [{ id: 0, properties: [{ name: 'terrain', type: 'string', value: 'plains' }, { name: 'colour', type: 'string', value: '#6f8f4a' }] }];
    const map = {
      type: 'map', orientation: 'orthogonal', width: 4, height: 3, tilewidth: 32, tileheight: 32,
      tilesets: [{ firstgid: 1, name: 'terrains', tiles }],
      layers: [{ name: 'ground', type: 'tilelayer', data: [1, 0, 2, 0, 0, 0, 0, 0, 0, 0, 0, 99] }],
      junk: 'dropped',
    };
    const saved = await api.call('/api/dev/map', { method: 'POST', body: { name: 'First Map!!', map } });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.name, 'first-map', 'the name is made file-safe');
    assert.equal(saved.json.cells, 12);

    const file = path.join(publicDir, 'models', 'maps', 'first-map.json');
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(stored.type, 'map', 'the file is Tiled JSON');
    assert.equal(stored.orientation, 'orthogonal');
    assert.equal(stored.layers[0].type, 'tilelayer');
    assert.equal(stored.layers[0].data.length, 12, 'every cell is written');
    assert.equal(stored.layers[0].data[11], 0, 'a gid past the palette is emptied, not kept');
    assert.equal(stored.junk, undefined, 'unknown fields are dropped');
    assert.equal(stored.tilesets[0].tiles[0].properties[0].value, 'plains', 'a tile says what it is');

    assert.deepEqual((await api.call('/api/dev/maps')).json.maps, ['first-map']);
    const back = await api.call('/api/dev/map?name=first-map');
    assert.equal(back.status, 200);
    assert.equal(back.json.map.width, 4);
    assert.equal(back.json.map.layers[0].name, 'ground');

    const bad = await api.call('/api/dev/map', { method: 'POST', body: { name: 'bad', map: { width: 0, height: 0 } } });
    assert.equal(bad.status, 400, 'a map with no size is refused');

    // A planet's surface map is 960 tiles a side on the twenty-times ground: the cap has to be above that.
    const big = await api.call('/api/dev/map', {
      method: 'POST',
      body: {
        name: 'wide',
        map: {
          width: 2048, height: 1, tilewidth: 32, tilesets: [{ tiles }],
          layers: [{ name: 'surface', data: new Array(2048).fill(1) }],
        },
      },
    });
    assert.equal(big.status, 200, 'a two-thousand-tile-wide surface map is accepted');
    const tooBig = await api.call('/api/dev/map', {
      method: 'POST',
      body: { name: 'toobig', map: { width: 4097, height: 1, tilesets: [{ tiles }], layers: [{ name: 's', data: [] }] } },
    });
    assert.equal(tooBig.status, 400, 'past the cap it is refused, so a huge body cannot fill the disk');

    const missing = await api.call('/api/dev/map?name=nope');
    assert.equal(missing.status, 404);

    // The golden ground: one terrain and one model placement every map is painted from. It is not a tile grid, so
    // it is stored as it arrives — heights and all — and refused when it has no terrain.
    const noGolden = await api.call('/api/dev/golden');
    assert.equal(noGolden.status, 404, 'nothing captured yet');
    const golden = { name: 's2-surface', terrain: { params: { resolution: 4, size: 256, seed: 7 }, look: { seaLevel: 0.26 }, heights: 'AAAA' }, props: [{ id: 'town-0-0', x: 0.5, z: 0.5, span: 26_000 }] };
    const savedGolden = await api.call('/api/dev/golden', { method: 'POST', body: { golden } });
    assert.equal(savedGolden.status, 200);
    assert.equal(savedGolden.json.props, 1, 'the answer says how many models came with it');
    const backGolden = await api.call('/api/dev/golden');
    assert.equal(backGolden.status, 200);
    assert.equal(backGolden.json.golden.terrain.heights, 'AAAA', 'the heights round-trip untouched');
    assert.equal(backGolden.json.golden.props[0].span, 26_000);
    const emptyGolden = await api.call('/api/dev/golden', { method: 'POST', body: { golden: { props: [] } } });
    assert.equal(emptyGolden.status, 400, 'a golden source without a terrain is refused');
  } finally {
    await api.close();
    rmSync(publicDir, { recursive: true, force: true });
  }
});

test('the galaxy editor moves a star, and the next deal puts it there', async () => {
  const publicDir = mkdtempSync(path.join(tmpdir(), 'space-empire-public-'));
  mkdirSync(path.join(publicDir, 'models'), { recursive: true });
  const api = await start({ publicDir });
  try {
    const empty = await api.call('/api/dev/galaxy');
    assert.deepEqual(empty.json, { ok: true, systems: {} }, 'nothing placed yet');

    const saved = await api.call('/api/dev/galaxy', {
      method: 'POST',
      body: {
        systems: {
          s3: { x: 111, y: -21, z: -222, name: '  Renamed  ', type: 'ice', size: 4, junk: 1 },
          s4: { x: 9_999 },
          'not-a-star': { x: 1 },
          s5: {},
        },
      },
    });
    assert.equal(saved.status, 200);
    const table = JSON.parse(readFileSync(path.join(publicDir, 'models', 'galaxy-overrides.json'), 'utf8'));
    assert.deepEqual(table.systems.s3, { x: 111, y: -21, z: -222, name: 'Renamed', type: 'ice', size: 4 }, 'checked rows only');
    assert.equal(table.systems.s4.x, 1_400, 'a star cannot be flung out of the galaxy');
    assert.equal(table.systems['not-a-star'], undefined, 'an id that is not a star is dropped');
    assert.equal(table.systems.s5, undefined, 'nor is a row that says nothing');

    // The deal reads the table: the same seed now puts s3 where the editor did.
    const dealt = generateGalaxy({ seed: 7, count: 8, galaxy: table.systems });
    const star = dealt.systems.find((system) => system.id === 's3');
    assert.equal(star.x, 111);
    assert.equal(star.z, -222);
    assert.equal(star.name, 'Renamed');
    assert.equal(star.type, 'ice');

    const back = await api.call('/api/dev/galaxy');
    assert.deepEqual(Object.keys(back.json.systems).sort(), ['s3', 's4'], 'the table reads back');
  } finally {
    await api.close();
    rmSync(publicDir, { recursive: true, force: true });
  }
});



test('a new model can be uploaded and registered in the manifest, on this machine only', async () => {
  const publicDir = mkdtempSync(path.join(tmpdir(), 'space-empire-public-'));
  mkdirSync(path.join(publicDir, 'models'), { recursive: true });
  writeFileSync(path.join(publicDir, 'models', 'manifest.json'), JSON.stringify({
    ships: { scout: 'bships/bs-sabre.glb' },
    terrains: { terran: ['terrains/terran.glb'], ice: [] },
    buildings: { mainbase: 'buildings/mainbase.glb' },
    nose: { scout: 0 },
  }, null, 2));
  const api = await start({ publicDir });
  try {
    const listed = await api.call('/api/dev/assets');
    assert.deepEqual(listed.json.files, [], 'no models on disk yet');

    // A GLB starts with the ASCII magic `glTF`: anything else is refused before it is written.
    const notAModel = await api.call('/api/dev/asset', {
      method: 'POST',
      body: 'just some text',
      headers: { 'x-group': 'buildings', 'x-name': 'outpost' },
    });
    assert.equal(notAModel.status, 400);

    const glb = Buffer.concat([Buffer.from('glTF', 'latin1'), Buffer.alloc(64, 7)]);
    const saved = await api.call('/api/dev/asset', {
      method: 'POST',
      body: glb,
      raw: true,
      headers: { 'x-group': 'buildings', 'x-name': 'Outpost 2!' },
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.json.file, 'buildings/outpost-2.glb', 'the name is made file-safe');
    assert.equal(readFileSync(path.join(publicDir, 'models', 'buildings', 'outpost-2.glb')).length, glb.length);

    const badGroup = await api.call('/api/dev/asset', {
      method: 'POST', body: glb, raw: true, headers: { 'x-group': '../etc', 'x-name': 'nope' },
    });
    assert.equal(badGroup.status, 400, 'a folder that is not ours is refused');

    // Registering is a manifest patch, checked field by field.
    const patch = await api.call('/api/dev/manifest', {
      method: 'POST',
      body: {
        buildings: { outpost: 'buildings/outpost-2.glb' },
        terrains: { ice: ['terrains/ice.glb'], ocean: ['not a path'] },
        nose: { scout: 90 },
        junk: { no: true },
      },
    });
    assert.equal(patch.status, 200);
    const saved2 = JSON.parse(readFileSync(path.join(publicDir, 'models', 'manifest.json'), 'utf8'));
    assert.equal(saved2.buildings.outpost, 'buildings/outpost-2.glb', 'the new building is in the game');
    assert.deepEqual(saved2.terrains.ice, ['terrains/ice.glb']);
    assert.deepEqual(saved2.terrains.ocean, [], 'a path that is not ours is dropped');
    assert.equal(saved2.nose.scout, 90);
    assert.equal(saved2.junk, undefined, 'unknown fields are not written');

    // And a slot can be emptied again, which is how a wrong click is undone.
    await api.call('/api/dev/manifest', { method: 'POST', body: { buildings: { outpost: null } } });
    const after = JSON.parse(readFileSync(path.join(publicDir, 'models', 'manifest.json'), 'utf8'));
    assert.equal(after.buildings.outpost, undefined);
  } finally {
    await api.close();
    rmSync(publicDir, { recursive: true, force: true });
  }
});


