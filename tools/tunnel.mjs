/**
 * A public doorway for the game, so a friend who is not on this network can open an
 * invite link.
 *
 * cloudflared prints the address it was given; this wrapper catches it and writes
 * `data/public-url.json` with the pid of this process, which the game serves from
 * `/api/net` only while that pid is alive. That matters because a quick-tunnel hostname
 * dies with its tunnel: Cloudflare drops the DNS record and a browser given the old link
 * answers "no such address". An address left behind by a killed terminal is therefore
 * cleared on start — a previous run's address is already dead — and again on exit.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const port = Number.parseInt(process.env.PORT ?? '8080', 10) || 8080;
const outFile = path.join(repo, 'data', 'public-url.json');

mkdirSync(path.dirname(outFile), { recursive: true });
rmSync(outFile, { force: true });

const child = spawn(
  process.env.CLOUDFLARED ?? 'cloudflared',
  ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'],
  { stdio: ['ignore', 'pipe', 'pipe'] },
);

let announced = false;

/** cloudflared writes the quick-tunnel address into its own log. */
function scan(text) {
  const chunk = text.toString();
  const match = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(chunk);
  if (match && !announced) {
    announced = true;
    const state = { url: match[0], pid: process.pid, startedAt: new Date().toISOString() };
    writeFileSync(outFile, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    process.stdout.write(`\npublic address: ${match[0]}\ninvite links now use it\n`);
  }
}

child.stdout.on('data', (chunk) => { scan(chunk); process.stdout.write(chunk); });
child.stderr.on('data', (chunk) => { scan(chunk); process.stderr.write(chunk); });

/**
 * Remove the address only when it is still ours: a second tunnel may have written its
 * own, and that one keeps working after this process stops.
 */
function clearAddress() {
  try {
    const state = JSON.parse(readFileSync(outFile, 'utf8'));
    if (state?.pid !== process.pid) return;
  } catch {
    // Missing or unreadable: nothing of ours is left to keep.
  }
  rmSync(outFile, { force: true });
}

function stop(code = 0) {
  clearAddress();
  process.exit(code);
}

child.on('error', (error) => {
  process.stderr.write(`could not run cloudflared: ${error.message}\n`);
  process.stderr.write('install it, or set CLOUDFLARED to its full path\n');
  stop(1);
});
child.on('exit', (code) => stop(code ?? 0));
process.on('SIGINT', () => { child.kill(); stop(0); });
process.on('SIGTERM', () => { child.kill(); stop(0); });
