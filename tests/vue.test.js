import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * The owner, 2026-12-02: *"LETS TRY vUE I GIVE YOU ALL PERMIOSSIONS GET IT SET UP FOR OUR GAME"*.
 *
 * This repository has always run without a build step and without installed packages (`README.md`: *"no build step, no
 * packages — Node's standard library on the server and a CDN-pinned three.js in the page"*), so Vue arrives the same way
 * three.js did: one pinned version in an import map, the full build so a component needs no compiler at build time. These
 * tests hold the set-up to that promise — a pinned version, no bundler, the game's own rules and session — so the console
 * cannot quietly grow a toolchain the rest of the game does not have.
 */
const page = readFileSync(new URL('../public/vue.html', import.meta.url), 'utf8');
const app = readFileSync(new URL('../public/vue/main.js', import.meta.url), 'utf8');
const gamePage = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('the Vue console is a page, with Vue pinned in an import map and no build behind it', () => {
  assert.match(page, /<script type="importmap">/, 'the page carries its own import map, as the game page does');
  assert.match(page, /"vue": "https:\/\/cdn\.jsdelivr\.net\/npm\/vue@\d+\.\d+\.\d+\/dist\/vue\.esm-browser\.prod\.js"/,
    'Vue is pinned to one version from the same CDN the game pins three.js to');
  assert.match(page, /<script type="module" src="\.\/vue\/main\.js"><\/script>/, 'and the app is one module the browser loads as it is');
  assert.doesNotMatch(page, /<script[^>]+src="[^"]*vite/, 'nothing here needs a bundler');
  assert.match(page, /"three": "https:\/\/cdn\.jsdelivr\.net\/npm\/three@0\.160\.0/, 'the same three.js pin the game uses');
  assert.deepEqual(pkg.dependencies, {}, 'and the package manifest still installs nothing');
  assert.equal(pkg.scripts.build, undefined, 'there is no build step to run');
});

test('the app is Vue, reading the game’s own rules and session', () => {
  assert.match(app, /import \{ computed, createApp, onMounted, onUnmounted, reactive \} from 'vue';/, 'the compiler build is used from the plain module');
  assert.match(app, /from '\.\.\/empire-rules\.js'/, 'the panels read the same rules module the console reads');
  assert.match(app, /const SESSION_KEY = 'space-empire\.session';/, 'and the same stored session, so one room has one truth');
  assert.match(app, /const separator = path\.includes\('\?'\) \? '&' : '\?';/, 'a request is made as this seat');
  assert.match(app, /'x-seat-token': session\.token/, 'with the seat token in the header, as the API demands');
  assert.match(app, /createApp\(Command\)\.mount\('#command'\);/, 'and the app mounts on its own element');
  // The components that make it a Vue app rather than a template of strings.
  for (const name of ['ResourceCell', 'WorldRow', 'FleetRow', 'GoalRow']) {
    assert.match(app, new RegExp(`name: '${name}'`), `${name} is a component`);
  }
  assert.match(app, /setInterval\(refresh, 2000\)/, 'the room is polled, so a rival’s turn lands on this screen too');
  assert.match(app, /\/api\/games\/\$\{room\.session\.id\}\/end-turn/, 'and the turn can be ended from here');
});

test('the game links to it, so the Vue console is part of the game and not a side project', () => {
  assert.match(gamePage, /href="\.\/vue\.html"/, 'the top bar carries the door to the Vue console');
});
