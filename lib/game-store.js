/**
 * Games on disk, and who is allowed to act as which seat.
 *
 * A game is one JSON file: the whole state, plus a token per human seat. The token is
 * minted when the seat is taken and never shown to anyone else, so a captain with the
 * room code can join but cannot move another captain's fleets. Files are written on
 * every mutation — a turn-based game changes a handful of times a minute, so the cost is
 * nothing and a crash costs one order rather than a match.
 */
import { randomBytes, randomInt } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { matchupLine, migrateState, newGame } from '../public/empire-rules.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const RIVAL_NAMES = ['Vael', 'Orin', 'Sable'];

export function createStore({ dir, galaxy = () => ({}) }) {
  mkdirSync(dir, { recursive: true });
  const games = new Map();

  const fileOf = (id) => path.join(dir, `${id}.json`);
  // A crash mid-write must not truncate a match: write the whole file beside it, then swap.
  const save = (game) => {
    const file = fileOf(game.id);
    const temp = `${file}.${process.pid}.tmp`;
    writeFileSync(temp, `${JSON.stringify(game)}\n`, 'utf8');
    renameSync(temp, file);
  };
  const token = () => randomBytes(18).toString('hex');
  const code = (length) => Array.from({ length }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

  const store = {
    /** Everything already on disk comes back, so a restart is not a lost match. */
    load() {
      for (const name of readdirSync(dir)) {
        if (!name.endsWith('.json')) continue;
        try {
          const game = JSON.parse(readFileSync(path.join(dir, name), 'utf8'));
          if (game?.id && game?.state) {
            const before = game.state.version ?? 1;
            migrateState(game.state);
            games.set(game.id, game);
            // A save that needed the metals-and-relays migration is written back at once,
            // so a restart does not hand the same room its working hulls twice.
            if ((game.state.version ?? 1) !== before) save(game);
          }
        } catch {
          // A truncated file cannot be resumed; leaving it would answer with half a state.
          rmSync(path.join(dir, name), { force: true });
        }
      }
      return store;
    },
    get size() {
      return games.size;
    },
    list() {
      return [...games.values()].map((game) => ({
        id: game.id,
        turn: game.state.turn,
        created: game.created,
        seats: game.state.seats.map((seat) => ({ id: seat.id, name: seat.name, human: seat.human, alive: seat.alive })),
        free: game.state.seats.filter((seat) => !seat.human && seat.alive).length,
        open: !game.state.winner && game.state.seats.some((seat) => !seat.human && seat.alive),
      }));
    },
    get(id) {
      const game = games.get(String(id ?? '').toUpperCase()) ?? null;
      // A save written by an older build is migrated the first time it is touched, not only when
      // the server restarts: a room that has been open for hours must still gain the main base the
      // era ladder now asks for.
      if (game) migrateState(game.state);
      return game;
    },
    create({ name = 'Captain', rivals = 1, seed = null } = {}) {
      const count = 1 + Math.max(1, Math.min(3, Number(rivals) || 1));
      const seats = [String(name || 'Captain').slice(0, 24)];
      for (let index = 1; index < count; index += 1) seats.push(RIVAL_NAMES[index - 1] ?? `Rival ${index}`);
      const numeric = Number(seed);
      const state = newGame({
        seed: Number.isFinite(numeric) && numeric > 0 ? Math.floor(numeric) : randomInt(1, 2 ** 31 - 1),
        seats,
        human: seats.map((_, index) => index === 0),
        galaxy: galaxy(),
      });
      let id = code(4);
      while (games.has(id)) id = code(4);
      const game = { id, created: new Date().toISOString(), tokens: { 0: token() }, state };
      games.set(id, game);
      save(game);
      return { id, seat: 0, token: game.tokens[0], state };
    },
    join(id, { name = 'Guest' } = {}) {
      const game = store.get(id);
      if (!game) return { error: 'No such game.', status: 404 };
      const free = game.state.seats.find((seat) => !seat.human && seat.alive);
      if (!free) return { error: 'No free seat in that game.', status: 409 };
      free.human = true;
      free.name = String(name || `Captain ${free.id + 1}`).slice(0, 24);
      game.tokens[free.id] = token();
      const opening = game.state.log?.find((entry) => entry.turn === 1 && entry.text?.includes(' vs '));
      if (opening) opening.text = matchupLine(game.state.seats);
      save(game);
      return { id: game.id, seat: free.id, token: game.tokens[free.id], state: game.state };
    },
    /** The seat a token proves, or null. Length-then-XOR compare, so no early exit. */
    seatOf(game, seat, presented) {
      const expected = game?.tokens?.[String(seat)];
      if (!expected || typeof presented !== 'string' || expected.length !== presented.length) return null;
      let diff = 0;
      for (let index = 0; index < expected.length; index += 1) diff |= expected.charCodeAt(index) ^ presented.charCodeAt(index);
      return diff === 0 ? Number(seat) : null;
    },
    put(game) {
      save(game);
    },
    remove(id) {
      const key = String(id ?? '').toUpperCase();
      games.delete(key);
      rmSync(fileOf(key), { force: true });
    },
  };
  return store.load();
}

