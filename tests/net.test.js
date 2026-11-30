import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { lanAddresses, readPublishedUrl } from '../lib/net.js';

/**
 * A quick-tunnel hostname dies with the process that held it, and Cloudflare then answers
 * "no such address". So an address file written by a terminal that has since been closed
 * must read as no address at all — otherwise the console hands a friend a dead link and
 * calls it ready.
 */

const withFile = (content) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'space-empire-net-'));
  const file = path.join(dir, 'public-url.json');
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return { file, done: () => rmSync(dir, { recursive: true, force: true }) };
};

test('an address published by a live tunnel is offered', () => {
  const { file, done } = withFile({ url: 'https://calm-hills.trycloudflare.com', pid: process.pid });
  try {
    assert.equal(readPublishedUrl(file), 'https://calm-hills.trycloudflare.com');
  } finally {
    done();
  }
});

test('an address whose tunnel is gone is not offered', () => {
  const { file, done } = withFile({ url: 'https://gone.trycloudflare.com', pid: 999999999 });
  try {
    assert.equal(readPublishedUrl(file), null);
  } finally {
    done();
  }
});

test('a missing or nonsense address file is not an address', () => {
  const { file, done } = withFile('not json at all');
  try {
    assert.equal(readPublishedUrl(file), null);
    assert.equal(readPublishedUrl(path.join(path.dirname(file), 'never-written.json')), null);
  } finally {
    done();
  }
  const empty = withFile({ url: '', pid: process.pid });
  try {
    assert.equal(readPublishedUrl(empty.file), null);
  } finally {
    empty.done();
  }
});

test('the machine reports plain IPv4 addresses, never its loopback', () => {
  const addresses = lanAddresses();
  assert.ok(Array.isArray(addresses));
  for (const address of addresses) assert.match(address, /^\d{1,3}(\.\d{1,3}){3}$/);
  assert.ok(!addresses.includes('127.0.0.1'));
});
