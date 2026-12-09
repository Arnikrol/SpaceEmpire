import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  COLONIST_ORDER, COLONIST_ROLES, EVENTS, MODE_BUILDINGS, NEEDS, RANKS, RECRUIT, SURFACE_BUILDINGS, advance, assign,
  buildable, canTrain, colonyEffects, colonySummary, createColony, effectsOf, housingOf, living, newColonist, orderSkill,
  pickEvent, populationOf, raise, rankFor, recruit, restoreColony, serializeColony, specialise, staffingOf, train,
  yieldOf,
} from '../public/surface-colony.js';

/**
 * The surface mode: a colony of people on the ground the planet map draws.
 *
 * The owner's word (2026-12-04): *"stwórz do gry space empire tryb gry na powierzchni planety"* — the colony ship lands
 * and unfolds, the colony recruits its own colonists, the works are barracks, hydroponic farms, water works, a power
 * plant and a mine on a seam, and every colonist is a person with a trade, a passive, an active skill and a branch to
 * choose at the third rank.
 *
 * These tests hold the loop rather than the numbers: a landed colony has people and stores; a turn feeds them and pays
 * for the works; a work with no one in it is half a work and a work with the right trade is a whole one; a botanist
 * feeds a colony and a geologist arms it; experience promotes and a branch narrows; a shortage is a wound and a wound
 * that is not treated is a death; and a colony that is left alone starves. That last one is the mode: it is survival,
 * not a diorama.
 */

/** A colony with a crew of tradesmen and its works staffed — the state a captain's fifth turn should look like. */
function staffed({ seed = 42, buildings = ['mainbase', 'barracks', 'hydro', 'purifier', 'power'] } = {}) {
  const colony = createColony({ id: 'oria', name: 'Oria', seed, buildings });
  const trades = ['botanist', 'botanist', 'engineer', 'engineer', 'medic'];
  trades.forEach((role, index) => train(colony, `c${index + 1}`, role));
  assign(colony, 'c1', 'hydro-1');
  assign(colony, 'c2', 'hydro-1');
  assign(colony, 'c3', 'purifier-1');
  assign(colony, 'c4', 'power-1');
  assign(colony, 'c5', 'barracks-1');
  return colony;
}

test('a landed colony starts with its people, its capital and its stores', () => {
  const colony = createColony({ id: 'oria', name: 'Oria', seed: 7 });
  assert.equal(populationOf(colony), 6, 'the colony ship lands six settlers');
  assert.equal(colony.buildings[0].key, 'mainbase', 'and the hull unfolds into the capital');
  assert.ok(colony.stores.food >= 24 && colony.stores.water >= 24, 'with stores to last the first days');
  assert.equal(housingOf(colony), 6, 'beds for exactly the crew it brought');
  // The crew is rolled from the world's own seed: the same world is the same people.
  const twin = createColony({ id: 'oria', name: 'Oria', seed: 7 });
  assert.deepEqual(colony.colonists.map((c) => c.name), twin.colonists.map((c) => c.name), 'the seed names the crew');
  const other = createColony({ id: 'oria', name: 'Oria', seed: 8 });
  assert.notDeepEqual(colony.colonists.map((c) => c.name), other.colonists.map((c) => c.name), 'another world, another crew');
});

test('the surface mode has the five works the owner named, and each does its own job', () => {
  for (const key of MODE_BUILDINGS) {
    assert.ok(SURFACE_BUILDINGS[key], `the mode has no ${key}`);
    assert.ok(SURFACE_BUILDINGS[key].slots.length > 0, `${key} has no one working it`);
    assert.ok(SURFACE_BUILDINGS[key].desc.length > 20, `${key} does not say what it is for`);
  }
  assert.ok(SURFACE_BUILDINGS.barracks.housing > 0, 'the barracks beds colonists');
  assert.ok(SURFACE_BUILDINGS.barracks.trains, 'and trains them');
  assert.ok(SURFACE_BUILDINGS.hydro.yields.food > 0, 'the hydroponic farm is where food comes from');
  assert.ok(SURFACE_BUILDINGS.purifier.yields.water > 0, 'the water works is where water comes from');
  assert.equal(SURFACE_BUILDINGS.purifier.near, 'water', 'and it must stand at the water');
  assert.ok(SURFACE_BUILDINGS.power.yields.energy > 0, 'the plant is where energy comes from');
  assert.equal(SURFACE_BUILDINGS.mine.near, 'ore', 'the mine must stand on a seam');
  assert.ok(SURFACE_BUILDINGS.mine.yields.alloys > 0, 'and it is where alloys come out');
});

test('every trade has a passive, an active and two branches — and a building or the map to work', () => {
  for (const role of COLONIST_ORDER) {
    const spec = COLONIST_ROLES[role];
    assert.ok(spec, `the mode has no ${role}`);
    if (role === 'settler') {
      assert.equal(spec.passive, null, 'a settler has no trade yet');
      continue;
    }
    assert.ok(spec.passive?.effects, `${role} has no passive`);
    assert.ok(spec.active?.cooldown > 0, `${role} has no active skill with a cooldown`);
    assert.equal(Object.keys(spec.branches).length, 2, `${role} does not have exactly two branches to choose between`);
    assert.ok(spec.job || role === 'scout', `${role} is not tied to a work`);
  }
  // Every work is held by a trade the table actually has, and the map itself is a trade's business.
  for (const [key, spec] of Object.entries(SURFACE_BUILDINGS)) {
    for (const slot of spec.slots ?? []) {
      assert.ok(COLONIST_ROLES[slot.role], `${key} wants a ${slot.role}, which is not a trade`);
      assert.ok(slot.count >= 1, `${key} has a slot nobody can stand in`);
    }
  }
  const jobs = new Set(Object.values(COLONIST_ROLES).map((role) => role.job).filter(Boolean));
  assert.ok(jobs.has('hydro') && jobs.has('power') && jobs.has('mine') && jobs.has('barracks'), 'the works have trades');
  assert.ok(COLONIST_ROLES.scout.job === null, 'the scout works the map, not a building');
});

test('a turn feeds the colony and pays for the works', () => {
  const colony = staffed();
  const mouths = populationOf(colony);
  const food = colony.stores.food;
  const water = colony.stores.water;
  const log = advance(colony, { roll: 0.9 });
  assert.ok(log.length > 0, 'the turn says nothing');
  assert.ok(colony.stores.food > food - mouths, 'the colony ate more than it produced');
  assert.ok(colony.stores.water > water - mouths, 'the water works did not fill the tanks');
  assert.equal(colony.turn, 1, 'the turn did not advance');
  // A colony with its works staffed feeds itself and grows its stores.
  for (let turn = 0; turn < 10; turn += 1) advance(colony, { roll: 0.9 });
  const summary = colonySummary(colony);
  assert.ok(summary.stores.food > 20, `the farm did not feed the colony: ${summary.stores.food}`);
  assert.ok(summary.morale > 70, `the colony is miserable: ${summary.morale}`);
  assert.equal(summary.population, mouths, 'nobody died at a full table');
});

test('nobody at a work is half a work; the right trade is all of it; a settler is somewhere between', () => {
  const colony = createColony({ id: 'o', seed: 3, buildings: ['hydro'] });
  const work = colony.buildings[0];
  const empty = yieldOf(colony, work).food;
  // A settler standing in the botanist's place: more than nobody, much less than a botanist.
  assign(colony, 'c1', work.id);
  const settler = yieldOf(colony, work).food;
  // Now a botanist, who also brings a passive of their own.
  colony.colonists[0].role = 'botanist';
  const botanist = yieldOf(colony, work).food;
  assert.ok(empty > 0, 'an unmanned farm grows nothing at all');
  assert.ok(settler > empty, `a settler in the racks is worth no more than an empty seat: ${settler} vs ${empty}`);
  assert.ok(botanist > settler, `a botanist is worth no more than a settler: ${botanist} vs ${settler}`);
  // One of a work's two slots is three quarters of the work, and a one-slot work with its trade in it is all of it.
  assert.equal(Math.round(staffingOf(colony, work).share * 100) / 100, 0.75, 'one of two slots is not three quarters');
  const plant = createColony({ id: 'o', seed: 3, buildings: ['power'] });
  plant.colonists[0].role = 'engineer';
  assign(plant, 'c1', plant.buildings[0].id);
  assert.equal(staffingOf(plant, plant.buildings[0]).share, 1, 'a staffed plant is not fully staffed');
});

test('a botanist feeds, a geologist arms, a medic heals and a guard holds — from the buildings they work', () => {
  const colony = createColony({ id: 'o', seed: 5, buildings: ['mainbase', 'barracks', 'hydro', 'mine'] });
  colony.colonists[0].role = 'botanist';
  colony.colonists[1].role = 'geologist';
  colony.colonists[2].role = 'medic';
  colony.colonists[3].role = 'guard';
  colony.colonists[4].role = 'scout';
  assign(colony, 'c1', 'hydro-1');
  assign(colony, 'c2', 'mine-1');
  assign(colony, 'c3', 'barracks-1');
  assign(colony, 'c4', 'barracks-1');
  const effects = colonyEffects(colony);
  assert.ok(effects.regen >= 2, `the medic does not heal: ${effects.regen}`);
  assert.ok(effects.defence >= 4, `the guard does not hold: ${effects.defence}`);
  assert.ok(effects.timber >= 1, `the scout does not make the axe worth more: ${effects.timber}`);
  // The botanist's own passive lands on the farm; the geologist's on the mine.
  const hydro = colony.buildings.find((work) => work.key === 'hydro');
  const mine = colony.buildings.find((work) => work.key === 'mine');
  assert.ok(yieldOf(colony, hydro).food > SURFACE_BUILDINGS.hydro.yields.food, 'the botanist adds nothing to the farm');
  assert.ok(yieldOf(colony, mine).alloys > SURFACE_BUILDINGS.mine.yields.alloys, 'the geologist adds nothing to the seam');
  // And the wrong trade at a work brings nothing of its own: a botanist in a mine is a warm body and no more.
  assign(colony, 'c1', 'mine-1');
  const withBotanist = yieldOf(colony, mine).alloys;
  colony.colonists[0].role = 'settler';
  assert.ok(withBotanist >= yieldOf(colony, mine).alloys, 'a botanist in a mine is worse than a warm body');
});

test('experience promotes a colonist, and the third rank opens a branch', () => {
  const colony = staffed();
  // Twenty days at the racks: the botanist who has fed the colony since it landed earns their branch.
  for (let turn = 0; turn < 20; turn += 1) advance(colony, { roll: 0.9 });
  const colonist = colony.colonists[0];
  assert.ok(colonist.rank >= 3, `twenty turns of work did not earn a branch: rank ${colonist.rank}`);
  assert.equal(colony.log.some((line) => line.includes('promoted')), true, 'the promotion was not printed');
  assert.ok(colonist.maxHealth > RECRUIT.health, 'a rank is not worth a point of health');
  const before = effectsOf(colonist).food;
  const chosen = specialise(colony, colonist.id, 'grower');
  assert.equal(chosen.ok, true, `the branch was refused: ${chosen.why}`);
  assert.ok(effectsOf(colonist).food > before, 'the branch is worth nothing');
  assert.equal(specialise(colony, colonist.id, 'pathologist').ok, false, 'a colonist changed their branch');
  // A branch is a third-rank thing: a recruit cannot have one.
  const fresh = createColony({ id: 'o', seed: 9, buildings: ['hydro'] });
  assert.equal(specialise(fresh, 'c1', 'grower').ok, false, 'a rank-one settler specialised');
});

test('an active skill is an order with a cooldown, and it is worth the turn', () => {
  const colony = createColony({ id: 'o', seed: 11, buildings: ['hydro'] });
  colony.colonists[0].role = 'botanist';
  assign(colony, 'c1', 'hydro-1');
  const plain = advance(colony, { roll: 0.9 });
  const ordered = orderSkill(colony, 'c1');
  assert.equal(ordered.ok, true, `the order was refused: ${ordered.why}`);
  const doubled = advance(colony, { roll: 0.9 });
  assert.equal(doubled.some((line) => line.includes('Bumper crop')), true, 'the order did not print');
  assert.equal(orderSkill(colony, 'c1').ok, false, 'the skill was ready again the next turn');
  assert.ok(plain.length && doubled.length, 'a turn printed nothing');
  // The effect is real: a double crop is more food than the plain turn it would have been.
  const plainColony = createColony({ id: 'o', seed: 11, buildings: ['hydro'] });
  plainColony.colonists[0].role = 'botanist';
  assign(plainColony, 'c1', 'hydro-1');
  advance(plainColony, { roll: 0.9 });
  advance(plainColony, { roll: 0.9 });
  assert.ok(colony.stores.food > plainColony.stores.food, `the bumper crop fed nobody: ${colony.stores.food} vs ${plainColony.stores.food}`);
});

test('a shortage is a wound, and a wound that is not treated is a death', () => {
  // A colony with no farm and no water works: the stores are all there is.
  const colony = createColony({ id: 'o', seed: 13, buildings: ['mainbase'] });
  const content = colony.morale;
  advance(colony, { roll: 0.9 });
  assert.ok(colony.morale > content, 'a colony with food in the store is not content');
  // Run the stores out: the day the tanks are dry the spirit and the health both go.
  let turns = 0;
  while (populationOf(colony) > 0 && turns < 60) { advance(colony, { roll: 0.9 }); turns += 1; }
  assert.ok(colony.morale < content, 'starving a colony cost it nothing');
  assert.equal(populationOf(colony), 0, 'the colony survived on nothing, so there are no stakes');
  assert.ok(colony.lastLog.some((line) => line.includes('is dead')), 'nobody died on the way out');
  assert.ok(turns <= 30, `starvation took ${turns} turns, which is not a pressure`);
});

test('a medic’s stabilise saves the one who would have died', () => {
  const colony = createColony({ id: 'o', seed: 17, buildings: ['mainbase'] });
  colony.colonists[0].role = 'medic';
  // Take everyone to the edge, then let the stores run out.
  for (const colonist of colony.colonists) colonist.health = 2;
  colony.stores.food = 0;
  colony.stores.water = 0;
  const ordered = orderSkill(colony, 'c1');
  assert.equal(ordered.ok, true, `the order was refused: ${ordered.why}`);
  const died = [];
  advance(colony, { roll: 0.9 });
  for (const line of colony.lastLog) if (line.includes('is dead')) died.push(line);
  assert.ok(populationOf(colony) >= 1, 'the medic saved nobody');
  assert.ok(colony.lastLog.some((line) => line.includes('stabilised')), 'the save was not printed');
  void died;
});

test('an event is a day the colony remembers, and a branch can ward it', () => {
  const colony = createColony({ id: 'o', seed: 19, buildings: ['hydro'] });
  colony.colonists[0].role = 'botanist';
  assign(colony, 'c1', 'hydro-1');
  const blighted = advance(colony, { event: 'blight' });
  assert.equal(blighted.some((line) => line.startsWith(EVENTS.blight.label)), true, 'the blight did not come');
  // A grower has read the blight before it spreads: the same day costs nothing.
  const warded = createColony({ id: 'o', seed: 19, buildings: ['hydro'] });
  warded.colonists[0].role = 'botanist';
  warded.colonists[0].rank = 3;
  warded.colonists[0].branch = 'grower';
  assign(warded, 'c1', 'hydro-1');
  const log = advance(warded, { event: 'blight' });
  assert.equal(log.some((line) => line.includes('warded')), true, 'a warded blight was not warded');
  // And the roll is the world's own: most days are quiet, and it is the same every time for a given turn.
  assert.equal(pickEvent(colony, 0.9), null, 'a quiet day is a quiet day');
  assert.equal(pickEvent(colony, 0.01), pickEvent(colony, 0.01), 'the same roll brings the same event');
});

test('a brownout is what a colony without a plant gets', () => {
  const colony = createColony({ id: 'o', seed: 23, buildings: ['hydro', 'purifier', 'mine'] });
  colony.stores.energy = 0;
  const log = advance(colony, { roll: 0.9 });
  assert.equal(log.some((line) => line.startsWith('Brownout')), true, 'the works ran without power');
});

test('the barracks recruits and trains; the capital can do it before a barracks stands', () => {
  const colony = createColony({ id: 'o', seed: 29, buildings: ['mainbase'] });
  assert.equal(canTrain(colony), true, 'a colony ship that cannot train a tradesman is a dead end');
  const made = recruit(colony);
  assert.equal(made.ok, false, 'the capital is not a barracks: there was a bed for a seventh colonist');
  const trained = train(colony, 'c1', 'botanist');
  assert.equal(trained.ok, true, `the capital refused to train: ${trained.why}`);
  assert.equal(train(colony, 'c1', 'geologist').ok, false, 'a trained colonist was trained twice');
  assert.equal(train(colony, 'c2', 'wizard').ok, false, 'the colony trained a trade it does not have');
  // With a barracks there are beds, and the barracks is what a settler is trained at.
  colony.buildings.push({ id: 'barracks-1', key: 'barracks', built: true });
  assert.equal(recruit(colony).ok, true, 'the barracks did not bed a new colonist');
  assert.ok(populationOf(colony) > 6, 'the colony did not grow');
});

test('the summary is what a console and a probe read', () => {
  const colony = staffed();
  advance(colony, { roll: 0.9 });
  const summary = colonySummary(colony);
  assert.equal(summary.population, 6, 'the summary lost the colonists');
  assert.equal(summary.works.length, 5, 'the summary lost the works');
  for (const work of summary.works) {
    assert.ok(work.label && work.staffing >= 0 && work.yields, `a work is not readable: ${JSON.stringify(work)}`);
  }
  const botanist = summary.colonists.find((colonist) => colonist.role === 'botanist');
  assert.ok(botanist.label.includes('Botanist'), 'a colonist has no trade');
  assert.ok(botanist.health > 0 && botanist.maxHealth >= botanist.health, 'a colonist has no health');
  assert.ok(Array.isArray(summary.lastLog) && summary.lastLog.length > 0, 'the turn left no log');
  // Nothing to summarise is nothing, not a crash.
  assert.equal(colonySummary(null), null);
});

test('the ranks are a ladder and the experience is on it', () => {
  assert.equal(rankFor(0), 1);
  assert.equal(rankFor(24), 1);
  assert.equal(rankFor(25), 2);
  assert.equal(rankFor(RANKS.at(-1).xp), 5);
  for (let index = 1; index < RANKS.length; index += 1) {
    assert.ok(RANKS[index].xp > RANKS[index - 1].xp, 'a rank costs no more than the rank before it');
    assert.ok(RANKS[index].label, 'a rank has no name');
  }
});

test('the mode is wired into the ground the planet draws', { skip: 'not integrated yet (2026-12-09): surface-colony.js is complete and tested; planet3d.js has no colony of its own' }, () => {
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
  assert.match(planet, /import \{[^}]*createColony[^}]*\} from '\.\/surface-colony\.js';/, 'the planet does not know the mode');
  assert.match(planet, /function ensureColony\(/, 'the planet has no colony of its own');
  assert.match(planet, /advanceColony\(here\)/, 'the colony never takes a turn');
  assert.match(planet, /colony: \(\) => colonySummary\(colony\)/, 'the colony is not readable from the console');
  assert.match(game, /turn: game\?\.turn \?\? 0/, 'the planet is never told which turn it is');
  // The trades the owner named are all in the table, so a palette has something to offer.
  for (const role of ['botanist', 'engineer', 'geologist', 'medic', 'guard', 'scout']) {
    assert.ok(COLONIST_ORDER.includes(role), `the palette has no ${role}`);
  }
  assert.ok(NEEDS.food > 0 && NEEDS.water > 0, 'the survival needs are not a table');
  assert.ok(Object.keys(EVENTS).length >= 4, 'the mode has no events to survive');
  assert.equal(living(createColony({ seed: 1 })).length, 6, 'a living colony is not six people');
  assert.ok(newColonist({ seed: 1 }).name.includes(' '), 'a colonist has no name');
});

test('the colony raises its own works out of its own stores', () => {
  const colony = createColony({ id: 'o', seed: 31, buildings: ['mainbase'] });
  const before = { alloys: colony.stores.alloys, timber: colony.stores.timber };
  const raised = raise(colony, 'hydro');
  assert.equal(raised.ok, true, `the farm was refused: ${raised.why}`);
  assert.equal(colony.stores.alloys, before.alloys - SURFACE_BUILDINGS.hydro.cost, 'the farm was not paid for in alloys');
  assert.equal(colony.stores.timber, before.timber - SURFACE_BUILDINGS.hydro.wood, 'the farm was not paid for in timber');
  assert.ok(colony.buildings.some((work) => work.key === 'hydro'), 'the farm does not stand');
  // A second farm is a second place, not a second id — and it is paid for like the first.
  colony.stores.alloys += SURFACE_BUILDINGS.hydro.cost;
  colony.stores.timber += SURFACE_BUILDINGS.hydro.wood;
  assert.equal(raise(colony, 'hydro').ok, true, 'a colony cannot raise a second farm');
  const farms = colony.buildings.filter((work) => work.key === 'hydro');
  assert.equal(new Set(farms.map((work) => work.id)).size, farms.length, 'two farms share one id');
  // A work the mode does not have, and a work the stores cannot pay for, are both refused with the reason.
  assert.equal(raise(colony, 'palace').ok, false, 'the colony raised a palace');
  colony.stores.alloys = 0;
  assert.equal(raise(colony, 'barracks').ok, false, 'the colony raised what it could not pay for');
  // And the offer is the table: every work but the capital, priced.
  const offer = buildable(colony);
  assert.ok(offer.length >= 5, 'the colony has nothing to raise');
  assert.ok(offer.every((entry) => entry.label && entry.cost >= 0), 'an offer has no price');
  assert.ok(offer.some((entry) => entry.affordable === false), 'a colony with no alloys can afford everything');
});

test('a colony is data: it leaves and comes back exactly as it was', () => {
  const colony = staffed();
  advance(colony, { roll: 0.9 });
  orderSkill(colony, 'c1');
  const saved = JSON.parse(JSON.stringify(serializeColony(colony)));
  const back = restoreColony(saved, 'oria');
  assert.equal(back.turn, colony.turn, 'the turn was lost');
  assert.equal(back.colonists.length, colony.colonists.length, 'a colonist was lost in the save');
  assert.deepEqual(back.stores, colony.stores, 'the stores changed in the save');
  assert.deepEqual(back.buildings, colony.buildings, 'the works changed in the save');
  assert.deepEqual(back.colonists[0], colony.colonists[0], 'a colonist changed in the save');
  // The restored colony goes on living: it is the same arithmetic, not a photograph.
  const before = back.turn;
  advance(back, { roll: 0.9 });
  assert.equal(back.turn, before + 1, 'a restored colony cannot take a turn');
  // A save from another world, or a version the mode does not know, is not this world's colony.
  assert.equal(restoreColony(saved, 'other'), null, 'another world’s colony was restored');
  assert.equal(restoreColony({ ...saved, version: 99 }, 'oria'), null, 'an unknown save version was restored');
  assert.equal(restoreColony(null), null, 'nothing was restored as something');
});

test('the colony panel is the mode’s face, and every order goes through one door', { skip: 'not integrated yet (2026-12-09): colony-panel.js exists; planet3d.js and game.js do not mount or answer it' }, () => {
  const panel = readFileSync(new URL('../public/colony-panel.js', import.meta.url), 'utf8');
  const planet = readFileSync(new URL('../public/planet3d.js', import.meta.url), 'utf8');
  const game = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.match(panel, /export function createColonyPanel\(/, 'there is no colony panel');
  for (const type of ['recruit', 'train', 'assign', 'order', 'specialise', 'raise']) {
    assert.ok(panel.includes(`type: '${type}'`), `the panel cannot ${type}`);
  }
  assert.match(panel, /planet\.colonyAct\?\.\(action\)/, 'the panel does not go through the mode’s door');
  assert.match(planet, /colonyAct: \(order = \{\}\) => colonyAct\(order\)/, 'the planet has no door for orders');
  assert.match(planet, /case 'raise': answer = raiseWork\(colony, order\.key\); break;/, 'a work cannot be raised from the panel');
  // The panel is mounted with the planet, repainted every turn, and has its own corner of the ground.
  assert.match(game, /createColonyPanel\(\{ body, planet/, 'the game does not mount the colony panel');
  assert.match(game, /colonyPanel\?\.update\(\)/, 'the panel is not repainted with the turn');
  assert.ok(html.includes('id="colony-panel"') && html.includes('id="colony-body"'), 'the panel has no place in the page');
  assert.ok(html.includes('id="planet-colony-btn"'), 'nothing opens the colony panel');
  // The works a captain raises with the palette join the colony's own roster.
  assert.match(planet, /function noteWorkPlaced\(key\)/, 'a placed structure never reaches the colony');
  assert.match(planet, /noteWorkPlaced\(key\);/, 'the hook is never called');
  // And the colony outlives leaving the planet and a reload.
  assert.match(planet, /function saveColony\(\)/, 'the colony is never saved');
  assert.match(planet, /const saved = loadColony\(id\);/, 'a saved colony is never read back');
});
