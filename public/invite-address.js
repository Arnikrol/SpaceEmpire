/**
 * Where an invite link points, and what that address can honestly promise.
 *
 * Learned the hard way on the Battleships arena: the war room handed out
 * `http://192.168.1.127:8080/?join=Z7NF` to a friend on another network, because the
 * page only asked the server for a tunnel address when it was itself opened on
 * `localhost` — and `npm start` prints the LAN address, so that never happened. A
 * second mistake sat beside it: any non-loopback host was called "public", so a LAN
 * address was advertised as something a friend could open.
 *
 * The order is therefore: a published tunnel (the only address that crosses networks),
 * then this page's own origin when that origin is genuinely public, then the machine's
 * LAN address, and last the local origin so the panel can say plainly that it is local.
 * Pure, so the page paints only what this returns and node tests can call it.
 */

const LOOPBACK = new Set(['localhost', '127.0.0.1', '0.0.0.0', '::1', '[::1]']);

/** True when an address is one only this machine or this house can open. */
export function isPrivateHost(hostname = '') {
  const host = String(hostname).toLowerCase().replace(/^\[/, '').replace(/\]$/, '');
  if (!host) return true;
  if (LOOPBACK.has(host)) return true;
  if (host.endsWith('.local') || host.endsWith('.localhost') || host.endsWith('.internal')) return true;
  if (!host.includes('.') && !host.includes(':')) return true;
  if (host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!v4) return false;
  const first = Number(v4[1]);
  const second = Number(v4[2]);
  if (first === 10 || first === 127 || first === 0) return true;
  if (first === 192 && second === 168) return true;
  if (first === 172 && second >= 16 && second <= 31) return true;
  if (first === 169 && second === 254) return true;
  if (first === 100 && second >= 64 && second <= 127) return true; // carrier-grade NAT
  return false;
}

const originOf = (value) => {
  try {
    return new URL(String(value));
  } catch {
    return null;
  }
};

/**
 * The base an invite link is built on, plus the word the panel needs for its hint:
 * `public` (a tunnel), `origin` (this page's own public address), `lan` (this machine
 * on the local network) or `local` (only this machine).
 */
export function inviteBase({ origin = '', net = null } = {}) {
  const url = originOf(origin);
  const published = typeof net?.publicUrl === 'string' ? net.publicUrl.trim().replace(/\/+$/, '') : '';
  if (published) return { href: published, source: 'public' };
  if (url && url.hostname && !isPrivateHost(url.hostname)) return { href: url.origin, source: 'origin' };
  const lan = (Array.isArray(net?.lan) ? net.lan : []).find((address) => typeof address === 'string' && address.trim());
  if (lan) {
    const port = net?.port ?? (url?.port || 80);
    return { href: `http://${lan.trim()}:${port}`, source: 'lan' };
  }
  return { href: url?.origin ?? String(origin ?? ''), source: 'local' };
}

/** The invite itself: the base with the room code on it, and nothing else carried over. */
export function inviteLink(code, base) {
  const url = originOf(base);
  if (!url) return '';
  url.search = '';
  url.hash = '';
  if (code) url.searchParams.set('join', String(code));
  return url.toString();
}
