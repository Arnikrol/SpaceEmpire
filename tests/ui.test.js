import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const css = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');

test('the console has one element per id', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  assert.deepEqual(duplicates, [], `duplicate id(s): ${[...new Set(duplicates)].join(', ')}`);
});

test('a dialog sits above the battle overlay it may be opened over', () => {
  const zIndexOf = (selector) => {
    const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const block = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    return Number(block.match(/z-index:\s*(\d+)/)?.[1] ?? NaN);
  };
  const dialog = zIndexOf('.modal');
  assert.ok(Number.isFinite(dialog), 'the dialog layer has a stacking order');
  assert.ok(dialog > zIndexOf('.battle.fullscreen'), 'a dialog covers a full-screen battle');
  assert.ok(dialog > zIndexOf('.battle-top'), 'including the battle toolbar');
});
