/**
 * What this machine can tell a guest about how to reach the game.
 *
 * `tools/tunnel.mjs` publishes a cloudflared quick-tunnel address into
 * `data/public-url.json`. That address is only real while the process that wrote it is
 * alive — Cloudflare drops the hostname when the tunnel goes away — so a file left
 * behind by a closed terminal is treated as no address at all rather than handing out a
 * link that answers "no such address".
 */
import { readFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';

/** Read the published tunnel address, or null when it is missing or its owner is gone. */
export function readPublishedUrl(file) {
  let state;
  try {
    state = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
  const url = typeof state?.url === 'string' ? state.url.trim() : '';
  if (!/^https?:\/\//.test(url)) return null;
  if (Number.isInteger(state.pid) && state.pid > 0 && !alive(state.pid)) return null;
  return url;
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

/** IPv4 addresses of this machine worth trying from another device in the house. */
export function lanAddresses() {
  const found = [];
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) found.push(entry.address);
    }
  }
  return found;
}
