import test from 'node:test';
import assert from 'node:assert/strict';
import { inviteBase, inviteLink, isPrivateHost } from '../public/invite-address.js';

/**
 * The invite link is the whole multiplayer feature: a friend who cannot open it cannot
 * join. These cases are the ones that were wrong on the Battleships arena — a LAN
 * address advertised as public, and a live tunnel ignored because the host had opened the
 * page on his own network address.
 */

test('a live tunnel wins over the address the host happens to be browsing', () => {
  const base = inviteBase({
    origin: 'http://192.168.1.127:8080',
    net: { publicUrl: 'https://calm-hills-1234.trycloudflare.com/', lan: ['192.168.1.127'], port: 8080 },
  });
  assert.deepEqual(base, { href: 'https://calm-hills-1234.trycloudflare.com', source: 'public' });
});

test('a genuinely public origin is used as it is', () => {
  const base = inviteBase({ origin: 'https://empire.example.com', net: { lan: ['10.0.0.5'], port: 8080 } });
  assert.deepEqual(base, { href: 'https://empire.example.com', source: 'origin' });
});

test('with no tunnel the machine address is offered, and labelled as local', () => {
  const base = inviteBase({ origin: 'http://localhost:8080', net: { lan: ['192.168.1.127'], port: 8080 } });
  assert.deepEqual(base, { href: 'http://192.168.1.127:8080', source: 'lan' });
  const alone = inviteBase({ origin: 'http://localhost:8090', net: { lan: [], port: 8090 } });
  assert.deepEqual(alone, { href: 'http://localhost:8090', source: 'local' });
});

test('private addresses are recognised, public ones are not', () => {
  for (const host of ['localhost', '127.0.0.1', '192.168.1.127', '10.1.2.3', '172.20.0.9', '172.31.5.4', '169.254.1.1', '100.64.0.1', 'nas.local', 'desktop']) {
    assert.equal(isPrivateHost(host), true, `${host} is local`);
  }
  for (const host of ['empire.example.com', '8.8.8.8', '172.32.0.9', 'calm-hills-1234.trycloudflare.com']) {
    assert.equal(isPrivateHost(host), false, `${host} is public`);
  }
});

test('the invite keeps the room code and drops the rest of the address', () => {
  assert.equal(inviteLink('Z7NF', 'https://calm-hills.trycloudflare.com/?join=OLD#x'), 'https://calm-hills.trycloudflare.com/?join=Z7NF');
  assert.equal(inviteLink('Z7NF', ''), '');
});
