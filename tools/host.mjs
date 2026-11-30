/**
 * `npm run host`: the game and its public tunnel, started together.
 *
 * Started as two commands they drift apart — a server left up with no tunnel still hands
 * out a link nobody can open, and a tunnel with no server only answers with an error. One
 * command starts the server when one is not already answering, runs the tunnel beside it,
 * and checks that the game is actually serving the new address before calling it ready.
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readPublishedUrl } from '../lib/net.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const port = Number.parseInt(process.env.PORT ?? '8080', 10) || 8080;
const base = `http://127.0.0.1:${port}`;
const publicUrlFile = process.env.PUBLIC_URL_FILE ?? path.join(repo, 'data', 'public-url.json');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function reachable() {
  try {
    const answer = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(1000) });
    return answer.ok;
  } catch {
    return false;
  }
}

/** A server this command did not start stays up when the tunnel stops. */
let server = null;
let tunnel = null;

async function startServer() {
  if (await reachable()) {
    process.stdout.write(`game already up on ${base} — reusing it\n`);
    return;
  }
  server = spawn(process.execPath, ['server.js'], { cwd: repo, stdio: 'inherit', env: process.env });
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline && server.exitCode === null) {
    if (await reachable()) return;
    await wait(150);
  }
  process.stderr.write(`host: the game server did not answer on ${base}\n`);
  server.kill();
  process.exit(1);
}

/**
 * The tunnel publishes its address the moment cloudflared prints it, and the game serves
 * that address from `/api/net`. A server that never reports it was started before the
 * tunnel existed, and its invite links would still say the LAN address.
 */
async function confirmAddress() {
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline && tunnel?.exitCode === null) {
    const url = readPublishedUrl(publicUrlFile);
    if (!url) {
      await wait(200);
      continue;
    }
    const net = await fetch(`${base}/api/net`, { signal: AbortSignal.timeout(1000) })
      .then((answer) => answer.json())
      .catch(() => null);
    if (net?.publicUrl === url) {
      process.stdout.write(`ready: paste this to your friend — ${url}\n`);
    } else if (net) {
      process.stderr.write('host: the game server already running did not report the tunnel address — restart it, then copy the link again\n');
    }
    return;
  }
}

function stop(code = 0) {
  tunnel?.kill();
  server?.kill();
  process.exit(code);
}

await startServer();
if ((process.env.PUBLIC_URL ?? '').trim()) {
  process.stdout.write('PUBLIC_URL is set — no tunnel needed; Ctrl+C stops the game\n');
} else {
  tunnel = spawn(process.execPath, [path.join(here, 'tunnel.mjs')], { cwd: repo, stdio: 'inherit', env: process.env });
  tunnel.on('exit', (code) => stop(code ?? 0));
  await confirmAddress();
}
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
