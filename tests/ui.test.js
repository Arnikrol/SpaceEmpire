import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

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

/**
 * The captain's interface is the hulls and the world, not a menu of everything (the owner,
 * 2026-12-01: *"remove the current menu, leave only the individual menu for each unit; if they are in
 * swarm mode we give orders to the whole fleet; we see each ship's life"*).
 */
test('one inspector carries the hulls, and the old side menus are gone', () => {
  for (const gone of ['era-panel', 'ship-classes', 'fleets', 'fleet-actions', 'rivals', 'build-options', 'queue']) {
    assert.equal(html.includes(`id="${gone}"`), false, `the ${gone} panel is gone`);
  }
  for (const kept of ['inspector', 'insp-hulls', 'insp-world', 'insp-title']) {
    assert.ok(html.includes(`id="${kept}"`), `the inspector has ${kept}`);
  }
  // Every hull of the fleet is drawn as a card with its hull pool: the "life" the owner asked for.
  const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
  assert.match(game, /function hullRow\(/, 'a hull reads as one card');
  assert.match(game, /hull-bar/, 'with a bar for the hull pool left');
  assert.match(game, /A swarm: every order below is given to all of them/, 'and a swarm says whose orders they are');
});

test('the planet is its own 3D map, with an editor palette', () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const overrides = readFileSync(new URL('../public/terrain-overrides.js', import.meta.url), 'utf8');
  // The map is a strategy map, and it is four thousand times the first pass now: fifty, then twenty, then ten
  // times a side — a hundred times the room — with nothing standing on it grown at all (the owner, 2026-12-01:
  // *"make them 100 times bigger by that i mean units remain same size, maps mesh gets bigger"*).
  assert.match(planet, /TERRAIN = Object\.freeze\(\{ size: 60_000_000, cells: 400/, 'a strategy-map-sized ground, a hundred times the area of the last one');
  assert.match(planet, /relief: 7_800_000/, 'the relief scales with the map, so the topography is stretched, not flattened');
  assert.match(planet, /export const MAP_GROWTH = 1_000/, 'a thousand: fifty from the first pass, twenty from the second');
  // The owner's rule (2026-12-01): *"odetnij rozmiar bazy od map groths żadne budynki niepowinny być z tym
  // powiązane"* — the world grows, what stands on it does not, or the room between towns never changes. What stands on
  // it does answer the owner's 2026-12-02 word, though: *"mają być większe w stosunku do mapy powierzchni planety"*.
  assert.match(planet, /export const BUILD_SCALE = 200 \* ART_SCALE/, 'the things on the ground are thirty times what the old build unit drew');
  assert.match(planet, /export const BASE_SIZE = 520 \* BUILD_SCALE/, 'the capital is measured in build units, not in map growth');
  assert.match(planet, /export const BUILDING_SIZE = 230 \* BUILD_SCALE/, 'and so is every other building');
  assert.doesNotMatch(planet, /(BASE_SIZE|BUILDING_SIZE) = \d+ \* MAP_GROWTH/, 'no building is tied to the map growth');
  assert.doesNotMatch(planet, /Geometry\([^)]*MAP_GROWTH/, 'no mesh standing on the ground is measured in map units');
  assert.match(planet, /controls\.minDistance = 300 \* ART_SCALE;/, 'the eye may come down to a capital, and the capital grew with the art');
  assert.match(planet, /controls\.addEventListener\('end'/, 'and the orbit point steps back onto the ground when a zoom ends');
  assert.match(planet, /const OPEN_REACH = Math\.max\(SCALE \* 0\.012, BASE_SIZE \* 2\.4\)/, 'the capital shot frames a town — and the town grew with the art, so the framing follows the capital');
  // The owner, 2026-12-02: *"camera on planet surface should start from a look from above highest it can be before
  // switching camera"* — the ground opens on the whole map from its far stop, not on the capital.
  assert.match(planet, /function overviewShot\(direction = null\)/, 'the ground opens on an overview shot');
  assert.match(planet, /const distance = controls\.maxDistance;/, 'taken at the far stop, one notch before the sector takes over');
  assert.match(planet, /camera\.position\.set\(\s+x \+ lean\.x,\s+y \+ distance \* Math\.sqrt\(1 - OPEN_LEAN \* OPEN_LEAN\),\s+z \+ lean\.z,/, 'looking down from above, on the compass the sector handed over');
  assert.match(planet, /function capitalShot\(\)/, 'while a middle click keeps the capital\'s own close framing');
  assert.match(planet, /if \(!panDrag\.moved\) capitalShot\(\);/, 'and it is the middle click that takes it');
  assert.match(planet, /overviewShot\(direction\);/, 'a bearing from the sector only leans the overhead opening look');
  assert.match(planet, /export const UNIT_SIZE = 46 \* BUILD_SCALE \* 3 \* 2/, 'a unit is twice the footprint it had after the first legibility pass');
  // The owner, 2026-12-02: *"improve the map make them photorealistic with foliage rocks formation for resources water and
  // trees"* — the surface lives on a rule over the ground near the eye, not on a list of 3 500 plants.
  const life = readFileSync(new URL('../public/foliage.js', import.meta.url), 'utf8');
  assert.match(planet, /import \{ createFoliage \} from '\.\/foliage\.js'/, 'the surface plants from the field');
  assert.match(planet, /life\?\.update\(camera\.position, controls\.target, clock\.elapsedTime\)/, 'and the field follows the eye every frame');
  assert.match(planet, /function groundAt\(x, z\)/, 'the field is fed the height, the slope and the tile under it');
  assert.match(life, /export function createFoliage\(\{ span, capital = 104_000, groundAt, life = 1 \}\)/, 'the field takes the world and its share of life');
  const rules = readFileSync(new URL('../public/foliage-field.js', import.meta.url), 'utf8');
  assert.match(rules, /export const ART_SCALE = 30/, 'the art scale is one number for the ground and the field');
  assert.match(rules, /cell: 3_600 \* ART_SCALE/, 'the field\'s slots are that much larger too, so a wood stays a wood');
  assert.match(rules, /export const FIELD = Object\.freeze\(\{/, 'the pool sizes are one table');
  for (const species of ['conifer', 'broadleaf', 'palm', 'snag', 'bush', 'boulder', 'oreRock', 'oreCrystal', 'tuft']) {
    assert.ok(life.includes(`${species}: [`), `the field draws a ${species}`);
  }
  assert.match(rules, /export function densityFor\(ground, species, life = 1, wood = 0\.55, dry = 0\)/, 'what grows is a rule over the ground and its cover');
  assert.match(rules, /export function clusterAt\(x, z\)/, 'and the cover is a landscape, not a speckle');
  assert.match(rules, /export function hash2\(x, y, seed = 0\)/, 'and a cell is the same cell forever');
  assert.match(life, /function rebuild\(radius\)/, 'the pool is refilled from the cells in reach');
  assert.match(life, /makeBarkTexture|makeLeafTexture|makeBladeTexture|makeRockTexture/, 'the textures are painted, not downloaded');
  assert.match(planet, /logarithmicDepthBuffer: true/, 'a six-million-unit ground needs the logarithmic depth buffer');
  assert.match(planet, /PerspectiveCamera\(48, 1, 100, SCALE \* 6\.7\)/, 'the far plane follows the world, so the whole planet is in reach');
  assert.match(planet, /300_000 \/ SCALE/, 'and a fog density that scales the other way, or the horizon vanishes');
  assert.match(overrides, /export const MAP_RELIEF = 1;/, 'the ground is not squashed: the topography is retained');
  assert.match(planet, /function heightField/, 'a seeded height field');
  assert.match(planet, /createPlanetView/, 'the view the console opens');
  assert.match(planet, /function place\(type, point\)/, 'the editor places a hull on the ground');
  for (const id of ['planet-view', 'planet-canvas', 'planet-palette', 'planet-count']) {
    assert.ok(html.includes(`id="${id}"`), `the planet view has ${id}`);
  }
});

/**
 * The owner's rule (2026-12-01): *"everything should be represented in a menu by a render of the
 * resource"* — a menu's tile is a picture of what it offers, drawn once, kept, and rebuilt with the
 * menu; a thing with no downloaded art still gets a face.
 */
test('a menu offers a render of the resource, not only its name', () => {
  const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
  const render = readFileSync(new URL('../public/resource-render.js', import.meta.url), 'utf8');
  // The planet's palette: every structure, hull class and ground unit is a frame for a picture.
  assert.match(game, /data-picture="building:\$\{building\.key\}"/, 'the BUILD row paints its tiles');
  assert.match(game, /data-picture="ship:\$\{key\}"/, 'so does the PLACE row, per hull class');
  assert.match(game, /data-picture="unit:\$\{key\}"/, 'and the ground army with it');
  // The base's build list (the planet panel and the inspector's World card are the same card) and every hull.
  assert.match(game, /data-picture="\$\{option\.kind\}:\$\{option\.key\}"/, 'every build option shows what it builds');
  assert.match(game, /data-picture="ship:\$\{ship\.type\}"/, 'and a hull card shows its own hull');
  assert.ok((game.match(/paintPictures\(/g) ?? []).length >= 4, 'every rebuilt menu asks for its pictures again');
  // One studio for every menu, and a picture kept per subject.
  assert.match(render, /export function pictureOf/, 'one picture per subject');
  assert.match(render, /export async function paintPictures/, 'one painter for every menu');
  assert.match(render, /localStorage\.setItem\(STORE/, 'a picture is kept in the browser');
  assert.match(render, /function buildingArt/, 'a structure with no GLB still gets a face');
  assert.match(render, /function unitArt/, 'and so does a ground unit');
  // A downloaded hull is not only the hull: a shadow catcher or a skybox must not be measured as the ship,
  // or the ship is a speck in a frame fitted to its backdrop (the battleship and the research ship were).
  assert.match(render, /shadow\|skybox\|backdrop\|environment/, 'the parts are measured one by one');
  assert.match(css, /\.picture-frame\s*\{/, 'a frame holds the picture');
  assert.match(css, /\.chip-btn\.tile\s*\{/, 'and a palette tile is the render first');
});

/**
 * The owner's rule (2026-12-01): every model is really *in* the game — standing on the ground, with
 * collision for buildings and vehicles, and with shots when the world fights.
 */
test('the world stands its own models, and nothing stands inside anything else', () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
  // The colony's works and its army are laid out from the state — the whole society on the ground.
  assert.match(planet, /function layoutSociety/, 'the colony is laid out on its own ground');
  assert.match(planet, /function layoutSky/, 'a fleet overhead is drawn in the sky');
  assert.match(planet, /bombarded/, 'and a salvo turns the ground’s guns on');
  // Collision: a circle per thing, and a refusal that names whose ground it is.
  assert.match(planet, /function clashAt/, 'every thing claims a footprint');
  assert.match(planet, /No room:/, 'and a taken spot is refused out loud');
  // Shots: tracers from the ground to the hulls and back.
  assert.match(planet, /function fireShot/, 'the ground fires tracers');
  assert.match(planet, /stepShots/, 'which travel and arrive');
  // The downloaded art where it exists, and a face from the studio kit where it does not.
  assert.match(planet, /GROUND_SLOTS/, 'the army’s own models');
  assert.match(planet, /studioModel\('unit'/, 'a unit with no file still gets its face');
  assert.match(planet, /studioModel\('building'/, 'and so does a structure');
  // The console hands the world its own state, and keeps it in step after every turn.
  assert.match(game, /function worldExtras/, 'the state is read as the ground sees it');
  assert.match(game, /planet\?\.sync\?\.\(system, worldExtras\(system\)\)/, 'and synced after every render');
  assert.match(game, /onRefuse/, 'a refusal is shown in the planet hint');
});

test('a downloaded ground takes over the planet map, and its absence falls back', () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const manifest = JSON.parse(readFileSync(new URL('../public/models/manifest.json', import.meta.url), 'utf8'));
  // One slot list per planet type the rules know: a file dropped there is the whole installation,
  // and a type with several (three barrrens, three ices) gives worlds of that type different ground.
  for (const type of ['terran', 'ocean', 'barren', 'volcanic', 'ice', 'gas']) {
    assert.ok(Array.isArray(manifest.terrains[type]), `${type} has a terrain slot list`);
  }
  assert.equal(manifest.terrains.terran.length, 4, 'the imported island, mountain and hill lead the terran list');
  assert.equal(manifest.terrains.ice.length, 7, 'four imported ice grounds, then the three old ones');
  assert.equal(manifest.terrains.ocean.length, 1, 'the imported hot springs is the ocean ground');
  // Every type with art names a file that exists on disk, and the view asks for the same ones.
  for (const [type, list] of Object.entries(manifest.terrains)) {
    for (const slot of list) {
      assert.match(slot, /^terrains\/[a-z0-9-]+\.glb$/, `${type}: ${slot} is a file in models/terrains`);
    }
  }
  // The view carries its own copy of the slot lists; it must name exactly what the manifest names,
  // or a world asks for a file that was removed (the three dropped grounds proved that).
  const manifestSlots = Object.values(manifest.terrains).flat();
  for (const slot of manifestSlots) {
    assert.ok(planet.includes(`'models/${slot}'`), `the view asks for ${slot}`);
  }
  for (const [, slot] of planet.matchAll(/'models\/(terrains\/[a-z0-9-]+\.glb)'/g)) {
    assert.ok(manifestSlots.includes(slot), `${slot} is a slot the manifest names`);
  }
  for (const gone of ['terran-3.glb', 'ocean.glb']) {
    assert.ok(!planet.includes(gone), `${gone} is not asked for any more`);
    assert.ok(!manifestSlots.some((slot) => slot.endsWith(`/${gone}`)), `${gone} is not in the manifest`);
  }
  // A missing file must not break the map: the height field is drawn first and the art replaces it.
  assert.match(planet, /function requestTerrainArt/, 'the view asks for the art');
  assert.match(planet, /if \(!source\) \{\s*attempt\(index \+ 1\);/, 'a missing variant falls through to the next');
  assert.match(planet, /if \(token !== artToken \|\| !open\) return;/, 'a slow load cannot paint over a world the captain left');
  assert.match(planet, /function applyTerrainArt/, 'and the art replaces the field when it arrives');
});

test('a building can be set down on the ground, and the base is one of them', () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
  const manifest = JSON.parse(readFileSync(new URL('../public/models/manifest.json', import.meta.url), 'utf8'));
  assert.equal(manifest.buildings.mainbase, 'buildings/mainbase.glb', 'the capital has an art slot');
  assert.match(planet, /function placeBuilding\(key, point\)/, 'the view places a structure');
  assert.match(planet, /if \(key === 'mainbase'\)/, 'the capital is the one that moves rather than duplicates');
  assert.match(planet, /armed\.startsWith\('building:'\)/, 'the palette arms a building as well as a hull');
  assert.match(planet, /function reseat\(\)/, 'everything standing on the world follows the ground that is drawn');
  assert.match(planet, /fitTerrain\(source, BASE_SIZE, fitOptions\(overrideFor\(table, 'buildings', BUILDING_SLOTS\.mainbase\), \{ pitch: -90, squash: 1 \}\)\)/, 'the capital lies flat on the ground');
  assert.match(game, /PLACEABLE_BUILDINGS/, 'the palette lists the buildings');
  assert.match(game, /arm\(`building:\$\{building\.key\}`/, 'the palette arms a building, not a hull');
  for (const id of ['planet-base', 'planet-palette', 'planet-hint']) {
    assert.ok(html.includes(`id="${id}"`), `the editor has ${id}`);
  }
});

test('the capital is set down once, and clicking it opens its menu', () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
  // The owner's rule (2026-12-01): a spot, once chosen, is a spot. Nothing moves the base again.
  assert.match(planet, /if \(key === 'mainbase' && placed\.base\) return null;/, 'placing a set capital is refused');
  assert.match(planet, /get baseLocked\(\)/, 'the view says whether the capital has a spot');
  assert.match(planet, /if \(type === 'building:mainbase' && placed\.base\) return null;/, 'and it cannot even be armed again');
  // A left click with nothing in hand belongs to the world: the capital opens its menu, ground closes it.
  assert.match(planet, /if \(!armed\) \{/, 'an unarmed click is a pick, not a placement');
  assert.match(planet, /if \(baseUnder\(event\.clientX, event\.clientY\)\) onBaseClick\?\.\(\);/, 'a click on the base is a click on the base');
  assert.match(planet, /function baseUnder\(clientX, clientY\)/, 'the ring has a hole, so the hit test reads the ray');
  assert.match(game, /function openBasePanel\(\)/, 'the menu opens on the side');
  assert.match(game, /body\.append\(baseCard\(system\)\)/, 'and it is the same base card the inspector shows');
  assert.match(game, /function baseCard\(system\) \{/, 'one builder, two homes');
  assert.match(game, /Advance to \$\{check\.next\.name\}/, 'the era advance is on that card');
  for (const id of ['planet-panel', 'planet-panel-body', 'planet-panel-close']) {
    assert.ok(html.includes(`id="${id}"`), `the base menu has ${id}`);
  }
});

test('the wheel switches maps: the far stop leaves the planet, the near stop opens one', () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const map = readFileSync(new URL('../public/map3d.js', import.meta.url), 'utf8');
  const battle = readFileSync(new URL('../public/battle3d.js', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
  // The owner's chain (2026-12-01): *"galaxy scrolls into sector from sector into surface map"* — so each view's
  // own zoom stop is the door into the next one, and the buttons that used to switch them are gone.
  assert.match(planet, /onLeave = null/, 'the planet view reports that the wheel went past its far stop');
  assert.match(planet, /distanceTo\(controls\.target\) >= controls\.maxDistance - 1\) onLeave\(\)/, 'and the far stop is the breakpoint');
  assert.match(game, /onLeave: \(\) => closePlanet\(\)/, 'the game answers it by going back to the sector');
  assert.match(map, /onZoomIn = null/, 'the star map reports its near stop');
  assert.match(map, /distanceTo\(controls\.target\) <= controls\.minDistance \+ 1\) onZoomIn\(\)/, 'and the near stop is the breakpoint');
  assert.match(game, /ui\.sector = true;\r?\n\s+ui\.sectorHint = false;\r?\n\s+battleView\?\.resetLift\(\);/, 'the star map zooms into the sector');
  assert.match(battle, /onZoomIn = null, onZoomOut = null/, 'the sector reports the door into the world and its far stop');
  assert.match(battle, /distance >= controls\.maxDistance - 1\) onZoomOut\(\)/, 'its far stop leaves for the galaxy');
  // The owner's breakpoint for the surface is what the glass shows, not how far the eye is:
  // *"switch to the planet surface when more then 60% of the screen is covered by the planet surface"*.
  assert.match(battle, /import \{ WORLD_SHARE, WORLD_STANDOFF, discPixels, discShare \} from '\.\/glass\.js'/, 'the sector measures the glass with its own module');
  assert.match(battle, /const pixels = discPixels\(\{ radius, away, fov: camera\.fov, height \}\)/, 'the world is projected as the disc it draws');
  assert.match(battle, /disc\.share >= WORLD_SHARE/, 'and the door opens at six tenths of the screen');
  assert.match(battle, /const closing = disc\.away < worldAway;/, 'a lens that is not closing in opens nothing');
  assert.match(battle, /const inside = !\(away > radius\);/, 'and an eye inside the world is not a dive');
  assert.match(battle, /!disc\.inside && disc\.share >= WORLD_SHARE/, 'the door wants the world drawn, closing, and over six tenths');
  assert.doesNotMatch(battle, /distance <= controls\.minDistance \+ 1\) onZoomIn\(\)/, 'a near stop is no longer the door');
  // The owner, 2026-12-02: *"lets have zoom camera join the map where it exits it so its consistent"* — the maps
  // hand the compass over, both ways, so a dive and a pull-out keep their side.
  assert.match(planet, /bearing\(\) \{/, 'the ground reports the side the eye reads it from');
  assert.match(planet, /setBearing\(direction\) \{/, 'and takes one, so a dive keeps the sector\u2019s compass');
  assert.match(game, /const bearing = battleView\?\.bearing\?\.\(\) \?\? null;/, 'the dive reads the bearing the sector holds');
  assert.match(game, /planet\.setBearing\?\.\(bearing\);/, 'and opens the ground on it');
  assert.match(game, /const bearing = planet\?\.bearing\?\.\(\) \?\? null;/, 'the way out reads the ground bearing before close');
  assert.match(battle, /function backOffWorld\(direction = null\)/, 'the sector takes that bearing back');
  assert.match(game, /battleView\?\.backOffWorld\(bearing\);/, 'and steps the eye out on the side the ground was read from');
  assert.match(battle, /if \(battle\?\.kind === 'battle'\) return;/, 'a fight is not on the chain: the wheel never leaves it');
  assert.match(game, /onZoomIn: \(\) => \{\r?\n\s+if \(!ui\.sector \|\| game\?\.state\?\.battle \|\| planet\?\.isOpen\) return;\r?\n\s+openPlanet\(ui\.selected\);/, 'the sector opens the surface map');
  // The owner's other door (2026-12-02): *"you can also click on planet to enter ground map and enter system from
  // galaxy map"* — a plain click on the world is the way in, and the galaxy's click on a star is the way to a system.
  assert.match(battle, /onWorld = null/, 'the sector reports a click on the world itself');
  assert.match(battle, /function worldUnder\(clientX, clientY\)/, 'and raycasts its own body for it');
  assert.match(battle, /!armed && !marked\.size && battle\?\.kind === 'sector' && onWorld/, 'a plain click on the world is the door; a marked fleet or an armed skill keeps the click');
  assert.match(battle, /\) \{\r?\n\s+hidePreview\(\);\r?\n\s+onWorld\(\);/, 'and it is called');
  assert.match(game, /onWorld: \(\) => \{\r?\n\s+if \(!ui\.sector \|\| game\?\.state\?\.battle \|\| planet\?\.isOpen\) return;\r?\n\s+openPlanet\(ui\.selected\);/, 'the console opens the clicked world\u2019s surface');
  assert.match(map, /if \(systemId\) onPick\?\.\(systemId\);/, 'and a click on a star in the galaxy opens its system');
  assert.match(game, /onZoomOut: \(\) => \{\r?\n\s+if \(!ui\.sector \|\| game\?\.state\?\.battle\) return;\r?\n(\s+const bearing[^\n]*\n)?\s+ui\.sector = false;/, 'and its far stop returns to the galaxy');
  // The buttons that used to switch the views are gone; the wheel is the way.
  assert.doesNotMatch(html, /id="planet-close"/, 'no "Back to galaxy" button on the planet');
  assert.doesNotMatch(game, /Open the planet map/, 'and no "Open the planet map" button');
  const styles = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
  assert.match(styles, /\.battle\.sector #battle-close \{ display: none; \}/, 'a sector hides the fight\'s way out');
});

test('the planet has the colony ship’s menu, and that is how a base is founded', () => {
  const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
  const index = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  // The owner, 2026-12-01: *"i think we are missing colony ship menu to create a base on the planet"* — the
  // surface is where the base stands, so the one landing a colony ship has is offered there.
  assert.match(game, /function colonyHere\(system\)/, 'the surface looks for the hull that can settle the world');
  assert.match(game, /function colonyCard\(system\)/, 'and draws its menu');
  assert.match(game, /const base = BUILDINGS\.mainbase;/, 'quoting the base’s price out of the rules');
  assert.match(game, /body\.append\(colonyCard\(system\)\);/, 'a world with no base gets that menu');
  assert.doesNotMatch(game, /This world has no main base: land a colony ship here/, 'the dead-end note is gone');
  assert.match(game, /queueColonize\(\);/, 'the landing is the same order the sector writes');
  assert.match(game, /planet\?\.arm\('building:mainbase'\);/, 'and the landing arms the ground for the base’s spot');
  assert.match(game, /colonyHere\(system\)\) openBasePanel\(\);/, 'the surface opens on that menu');
  assert.match(game, /function refreshPlanetHud\(/, 'the surface’s own HUD follows the turn');
  assert.match(game, /colony \? 'colony ship in orbit' : 'no base'/, 'and says a hull is waiting');
  assert.match(game, /if \(planet\?\.isOpen\) \{\r?\n\s+refreshPlanetHud\(\);/, 'a turn spent on the ground raises its base under the captain’s eyes');
  assert.match(index, /id="planet-panel-title"/, 'the panel names what it holds');
  // The capital is not a prop: the chip only gives a standing base its spot.
  assert.match(game, /building\.key === 'mainbase' && !holdsBase/, 'the palette cannot invent a base');
});

test('the game carries no authoring tools: the editor is another project', () => {
  // The owner (2026-12-02): *"i think the game and map editor got mixed in with each other lets keep the two
  // separate"*. Authoring lives in `Editor3D` (the `space-empire-editor` project, `:5173`); this repo is the game and
  // ships no terrain workbench, no map painter and no asset shelf of its own.
  for (const page of ['terrain-editor.html', 'map-editor.html', 'assets.html']) {
    assert.equal(existsSync(new URL(`../public/${page}`, import.meta.url)), false, `${page} is an editor page living in the game`);
    assert.ok(!html.includes(`href="${page}"`), `the game links to ${page}`);
  }
  assert.ok(!/id="planet-(terrains|maps|assets)"/.test(html), 'the planet toolbar carries editor buttons');
  // The seam is **data**: the game serves `models/` and owns the write doors the editor calls.
  const app = readFileSync(new URL('../lib/app.js', import.meta.url), 'utf8');
  const routes = new Set([...app.matchAll(/parts\[2\] (?:===|!==) '([a-z]+)'/g)].map((match) => match[1]));
  for (const route of ['asset', 'assets', 'manifest', 'terrain', 'galaxy', 'map']) {
    assert.ok(routes.has(route), `the game lost its /api/dev/${route} door`);
  }
  // § The editor is another project writes the boundary down, so it cannot drift back in unnoticed.
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  assert.match(readme, /### The editor is another project/, 'the README says where the editor is');
  assert.match(readme, /Editor3D/, 'and names the project');
  for (const tool of ['/tools/terrain-editor.html', '/tools/map-editor.html', '/tools/assets.html']) {
    assert.ok(readme.includes(tool), `the README does not name ${tool}`);
  }
});

test('a ground fitted in the editor is the ground the planet map draws', () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const overrides = readFileSync(new URL('../public/terrain-overrides.js', import.meta.url), 'utf8');
  // The view reads the table the editor writes, for grounds and for the capital.
  assert.match(planet, /loadTerrainOverrides\(\)/, 'the planet map reads the table');
  assert.match(planet, /fitOptions\(overrideFor\(table, 'terrains', slot\)\)/, 'a ground is fitted through its row');
  assert.match(planet, /fitOptions\(overrideFor\(table, 'buildings', BUILDING_SLOTS\.mainbase\), \{ pitch: -90, squash: 1 \}\)/, 'and so is the capital');
  assert.match(overrides, /export function overrideFor/, 'one lookup, both spellings of a slot');
  assert.match(overrides, /export async function loadTerrainOverrides/, 'and one reader');
  // The table ships as an empty file rather than a 404, so a world with no hand tuning still loads.
  const table = JSON.parse(readFileSync(new URL('../public/models/terrain-overrides.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(table).sort(), ['buildings', 'terrains']);
});

test('a ground authored as a strip is tiled until it covers the map', () => {
  const art = readFileSync(new URL('../public/model-art.js', import.meta.url), 'utf8');
  const overrides = readFileSync(new URL('../public/terrain-overrides.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../lib/app.js', import.meta.url), 'utf8');
  const table = JSON.parse(readFileSync(new URL('../public/models/terrain-overrides.json', import.meta.url), 'utf8'));
  // `fitTerrain` can repeat a model edge to edge, mirroring alternate copies so the heights meet.
  assert.match(art, /tile = \[1, 1\], tileOverlap/, 'the fit takes a tile count');
  assert.match(art, /const flipZ = iz % 2 === 1;/, 'alternate copies are mirrored about the seam');
  assert.match(art, /twin\.side = THREE\.DoubleSide;/, 'and a mirrored copy wears a double-sided material');
  // The table carries it, so the planet map and the editor agree about it.
  assert.match(overrides, /row\.tileX = tileX;/, 'a row can say how a ground tiles');
  assert.match(app, /row\.tileX = tileX;/, 'and a save keeps those fields');
  assert.deepEqual(table.terrains['terrains/barren.glb'], { tileX: 1, tileZ: 2 }, 'barren, the strip, is tiled twice along z');
});

test('a hand-placed layout is data the planet map draws', () => {
  const art = readFileSync(new URL('../public/model-art.js', import.meta.url), 'utf8');
  const overrides = readFileSync(new URL('../public/terrain-overrides.js', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../lib/app.js', import.meta.url), 'utf8');
  // The map is a list of pieces, each placed at u widths and v depths from the first — written by the editor's MAP row.
  assert.match(art, /if \(Array\.isArray\(pieces\) && pieces\.length\)/, 'a hand-placed layout wins over the grid');
  assert.match(art, /copy\.position\.x = \(Number\(piece\?\.u\) \|\| 0\) \* width;/, 'a piece is placed by widths');
  assert.match(art, /copy\.position\.z = \(Number\(piece\?\.v\) \|\| 0\) \* depth;/, 'and by depths');
  assert.match(art, /if \(turn\) copy\.rotation\.y = turn;/, 'a piece can be turned');
  // The layout travels in the table, through the same save path, and is cleaned on the way in.
  assert.match(overrides, /row\.pieces = pieces;/, 'a row can carry the layout');
  assert.match(app, /row\.pieces = pieces;/, 'and a save keeps it');
});
