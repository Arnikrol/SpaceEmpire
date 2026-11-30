import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * The console must import every rule it names.
 *
 * The battle panel threw `ReferenceError: mountOf is not defined` (then `bearsOn`, then
 * `leadPoint`) because the arc work added calls to three helpers the module never imported.
 * The page caught the throw as "Connection trouble" and the whole gun and verb list vanished —
 * a fight could not be played at all. A missing import is a compile-time fact in a typed
 * language and a runtime surprise here, so this test reads the file and makes it compile-time.
 */

const read = (name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

/** The names an ES module exports, as written in its source. */
const exported = (source) => {
  const names = new Set();
  for (const match of source.matchAll(/export\s+(?:const|function|class|let)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  for (const match of source.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) names.add(name);
    }
  }
  return names;
};

/** Everything the file imports, from any module, as one set of local names. */
const imported = (source) => {
  const names = new Set();
  for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from/g)) {
    for (const part of match[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name) names.add(name);
    }
  }
  return names;
};

/** Names the page declares itself, which may shadow a rule of the same name without importing it. */
const declared = (source) => {
  const names = new Set();
  for (const match of source.matchAll(/(?:^|\n)\s*(?:async\s+)?(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g)) names.add(match[1]);
  return names;
};

for (const module of ['tactical-rules.js', 'empire-rules.js', 'progression.js', 'controls.js', 'orders.js', 'scale.js']) {
  test(`game.js imports every ${module} export it names`, () => {
    const page = read('game.js');
    const have = imported(page);
    const own = declared(page);
    const missing = [...exported(read(module))]
      .filter((name) => !have.has(name) && !own.has(name))
      // A name counts as used when it appears as a bare identifier anywhere outside a string.
      .filter((name) => new RegExp(`(^|[^.\\w$])${name.replace(/\$/g, '\\$')}\\s*[(.,)\\]}]`, 'm').test(page));
    assert.deepEqual(missing, [], `game.js names these ${module} exports but does not import them: ${missing.join(', ')}`);
  });
}
