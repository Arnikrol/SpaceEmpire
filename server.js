/**
 * SpaceEmpire — the turn server.
 *
 * Node's standard library only: it serves `public/`, owns the authoritative game state,
 * and resolves a turn when every human seat has ended theirs. The browser never
 * simulates anything the server has not agreed to — it sends orders and renders what it
 * is told, which is the same shape the Battleships arena uses for its war room and the
 * reason a friend can join from another network with nothing but the URL.
 *
 *   npm start                 http://localhost:8080
 *   npm run host              the game plus a public tunnel (see README)
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './lib/app.js';
import { lanAddresses, readPublishedUrl } from './lib/net.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const port = Number.parseInt(process.env.PORT ?? '8080', 10) || 8080;
const host = process.env.HOST ?? '0.0.0.0';

const { server, store } = createApp({
  dataDir: process.env.DATA_DIR ?? path.join(here, 'data', 'games'),
  port,
});

server.listen(port, host, () => {
  const shown = host === '0.0.0.0' ? 'localhost' : host;
  process.stdout.write(`SpaceEmpire on http://${shown}:${port}\n`);
  if (store.size) process.stdout.write(`  ${store.size} saved game(s) resumed\n`);
  const published = (process.env.PUBLIC_URL ?? '').trim() || readPublishedUrl(path.join(here, 'data', 'public-url.json'));
  if (published) process.stdout.write(`  public address: ${published}\n  invite links use it, so a friend on another network can join\n`);
  else if (host === '0.0.0.0') process.stdout.write(`  on this network: ${lanAddresses().map((address) => `http://${address}:${port}`).join('  ') || '(no address found)'}\n  for a friend elsewhere run: npm run host\n`);
});
