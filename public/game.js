/**
 * SpaceEmpire — the console.
 *
 * The page owns no rules. It keeps one order sheet per turn, sends it to the server, and
 * paints what comes back: the star map in three.js, and the five panels a captain reads
 * — the selected system, the colony queue, the era ladder, the fleets, the rivals.
 *
 * The only local state is the session (`game id`, `seat`, `token`) and the order sheet,
 * and both are re-derived from the server's answer after every request, so a reload, a
 * dropped connection or a second tab cannot leave the console showing a move the server
 * never accepted.
 */
import {
  ACTION_COSTS, ACTION_POINTS, BUILDINGS, ERAS, GROUND, GROUND_STANCES, PLANET_TYPES, SHIPS,
  beltOf, buildOptions, canAdvance, capacityOf, colonyShieldMax, colonyShieldOf, eraMilestones, findPath, groundDefence, hasShipyard,
  hullKey, militiaOf, miningYield, popCap,
  coursePoint, formationYaw, outOfRange, seatOf, seatYields, stationFloor, STATION_MAX, stationLevel, stationMark, stationMarkOf, stationProblem, stationTurns, systemYield, systemOf,
  worldRadiusOf,
} from './empire-rules.js';
import { createStarMap } from './map3d.js';
import { createBattleView } from './battle3d.js';
import { createPlanetView } from './planet3d.js';
import { holdClear } from './flight-model.js';
import {
  ARC_LABELS, BATTLE, BATTLE_HULLS, bearsOn, CLASS_GUNS, FACE_LABELS, leadPoint, mountOf, PART_KEYS, PART_LABELS, SECTOR, SECTOR_SCALE, SHIELD_FACES, VERBS, WEAPONS,
  battlePlanOf, bearingFace, bodyRadiusOf, bodyUnder, courseNeedsTurn, coursePoints, dressHull, forwardOf,
  gunReady, gunReaches, hitChance, hullLengthOf, hullOf, insideNebula, maxHullOf, sectorTerrain, shipRadiusOf, turnBudgetOf,
} from './tactical-rules.js';
import { swarmMarks } from './selection.js';
import { inviteBase, inviteLink } from './invite-address.js';
import { CONTROL_GROUPS } from './controls.js';
import { MAX_TIER, PATHS, nextRefit, tierFor } from './progression.js';
import { blankOrders, syncOrders } from './orders.js';
import { paintPictures } from './resource-render.js';
import { createEconomyPanel } from './economy-panel.js';

const $ = (id) => document.getElementById(id);
const SESSION_KEY = 'space-empire.session';

const ui = {
  selected: null,
  fleet: null,
  orders: blankOrders(),
  busy: false,
  focused: false,
  /** The armed skill in a fight — `{ kind, weapon }` — the ship it acts with, the hull
   *  under its guns, and the part or face it is aiming at. */
  skill: null,
  ship: null,
  /** The marked hulls: a swarm shares one order until one is given its own. */
  marked: [],
  target: null,
  /** What the guns are aimed at, and — separately — what the crew will patch. */
  part: 'hull',
  repairPart: 'hull',
  face: 'fore',
  sector: false,
  sectorHint: false,
  /** The WEGO line is said once per page load, not on every repaint. */
  battleIntro: false,
};

let session = readSession();
let game = null; // { id, seat, turn, state }
let map = null;
let battleView = null;
let planet = null;
/** The last skill panel written, so a repaint does not replace the control under the pointer. */
let lastSkillPanel = '';
/** Which fight the console's selection belongs to; a new fight starts with a clean sheet. */
let lastBattleId = null;

/* ------------------------------------------------------------------- session -- */

function readSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.id && parsed?.token ? parsed : null;
  } catch {
    return null;
  }
}

function writeSession(next) {
  session = next;
  if (!next) localStorage.removeItem(SESSION_KEY);
  else localStorage.setItem(SESSION_KEY, JSON.stringify(next));
}

/* ------------------------------------------------------------------------ api -- */

async function api(path, { method = 'GET', body = null, seatToken = null } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (seatToken && session) headers['x-seat-token'] = seatToken;
  const response = await fetch(path, {
    method,
    headers,
    body: body === null ? undefined : JSON.stringify(body),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error ?? `HTTP ${response.status}`);
  return answer;
}

/** A request as this seat: the token is in the headers, the seat in the query. */
const asSeat = (path, options = {}) => api(`${path}${path.includes('?') ? '&' : '?'}seat=${session.seat}`, {
  ...options,
  seatToken: session.token,
});

async function refresh() {
  if (!session) return;
  try {
    const answer = await asSeat(`/api/games/${session.id}`);
    game = { id: answer.id, seat: answer.seat, turn: answer.turn, state: answer.state };
    // The server's pending sheet is the truth: a turn that resolved while this page was
    // polling cleared it, and keeping the old builds would send them again on the next click.
    ui.orders = syncOrders(answer.state, session.seat);
    render();
  } catch (error) {
    // A dead session is not an error worth a modal: the lobby is the honest place.
    if (/not yours|No such game/i.test(error.message)) {
      writeSession(null);
      showLobby(`That game is gone (${error.message}). Start a new empire.`);
      return;
    }
    note(`Connection trouble: ${error.message}`, 'warn');
  }
}

/* ---------------------------------------------------------------------- lobby -- */

/**
 * The bindings list, rendered from `public/controls.js` — one source for the start screen and
 * the Controls panel, so a rebinding cannot leave one of them lying.
 */
function drawControls(host) {
  if (!host || host.dataset.drawn) return;
  host.innerHTML = CONTROL_GROUPS.map((group) => `
    <div class="ctrl-group">
      <h3>${group.where}</h3>
      <p>${group.blurb}</p>
      <dl class="ctrl-rows">
        ${group.rows.map((row) => `
          <div class="ctrl-row">
            <dt>${row.keys.map((key) => `<kbd>${key}</kbd>`).join('')}</dt>
            <dd>${row.what}</dd>
          </div>`).join('')}
      </dl>
    </div>`).join('');
  host.dataset.drawn = '1';
}

/** The guns a class mounts at a tier: its book plus whatever the path has added. */
function tierGuns(type, tier) {
  const stats = BATTLE_HULLS[type] ?? {};
  const book = (CLASS_GUNS[stats.class] ?? []).slice();
  for (let index = 0; index < tier; index += 1) {
    const gun = PATHS[type]?.refits?.[index]?.effect?.gun;
    if (gun) book.push(gun);
  }
  const skillGun = PATHS[type]?.skill?.effect?.gun;
  if (skillGun) book.push(skillGun);
  return book;
}

/**
 * A hull's own menu: what its class is for, the guns it carries, the shared verbs every captain
 * has — and its development path, three refits bought with science. A refit is queued like every
 * other order (nothing happens until the turn ends), so the panel says what the next step costs
 * and whether the bank can pay for it today.
 */
function openUnitMenu(type) {
  const path = PATHS[type];
  const ship = SHIPS[type];
  if (!path || !ship || !game?.state) return;
  const state = game.state;
  const tier = tierFor(state, game.seat, type);
  const stats = BATTLE_HULLS[type] ?? {};
  const science = state.seats?.[game.seat]?.stock?.science ?? 0;
  const empireLeft = empirePoolOf().left;
  $('unit-title').innerHTML = `${ship.label} <span>· ${path.skill.label}</span>`;
  $('unit-meta').textContent = ship.desc;
  const guns = tierGuns(type, tier).map((id) => WEAPONS[id]?.label ?? id).join(' · ');
  const next = nextRefit(type, tier);
  $('unit-body').innerHTML = `
    <div class="unit-hero">
      <span class="picture-frame" data-picture="ship:${type}"></span>
      <div><b>${ship.label}</b><p>${path.skill.label} · ${guns || 'no guns'}</p></div>
    </div>
    <div class="unit-grid">
      <div class="unit-stat"><b>${ship.hull}</b>hull pool</div>
      <div class="unit-stat"><b>${(stats.shield ?? 0) + (tier ? 0 : 0)}</b>shield, all faces</div>
      <div class="unit-stat"><b>${stats.armor ?? 0}</b>armour per hit</div>
      <div class="unit-stat"><b>${stats.speed ?? 0}</b>speed</div>
      <div class="unit-stat"><b>${tier}/${MAX_TIER}</b>refits fitted</div>
      <div class="unit-stat"><b>${Math.round(science)}</b>science in the bank</div>
    </div>
    <div class="unit-skill"><b>Skill · ${path.skill.label}</b>
      <p>${path.skill.desc}</p><i>${path.skill.use}</i></div>
    <div class="unit-skill"><b>Guns it can mount</b><p>${guns || 'none'}</p>
      <i>The shared verbs — route power, evasion, brace, boost, damage control — are every captain's.</i></div>
    <div class="path">${path.refits.map((step, index) => {
    const taken = index < tier;
    const isNext = index === tier;
    return `<div class="refit ${taken ? 'taken' : isNext ? 'next' : ''}">
        <div><span class="tier">STEP ${index + 1}</span><b>${step.label}</b><p>${step.desc}</p></div>
        <div>${taken ? '<span class="tier">FITTED</span>'
      : isNext ? `<button class="primary" type="button" data-refit="${type}" ${science >= step.cost && empireLeft >= ACTION_COSTS.refit.ap ? '' : 'disabled'}>${step.cost} science</button>`
        : `<span class="tier">${step.cost} science</span>`}</div>
      </div>`;
  }).join('')}</div>`;
  paintPictures($('unit-body'));
  $('unit-menu').classList.remove('hidden');
  $('unit-body').querySelectorAll('[data-refit]').forEach((button) => {
    button.addEventListener('click', () => {
      if (empirePoolOf().left < ACTION_COSTS.refit.ap) {
        setHint('The empire has already acted this turn — advance or refit, not both.');
        return;
      }
      ui.orders.refit = [...(ui.orders.refit ?? []), { type: button.dataset.refit }];
      $('unit-menu').classList.add('hidden');
      setHint(`${SHIPS[button.dataset.refit].label}: refit queued — it is fitted when the turn resolves.`);
      render();
      // A refit is an order like the others: it has to reach the server, or End turn never fits it.
      sendOrders();
    });
  });
}

/** The structures the planet editor can place today. More keys appear here and in the palette. */
const PLACEABLE_BUILDINGS = Object.freeze([
  { key: 'mainbase', label: 'Main base', desc: 'The seat’s capital: the colony ship that lands here is broken up into it.' },
  { key: 'mine', label: 'Alloy mine', desc: BUILDINGS.mine.desc },
  { key: 'steel', label: 'Steel mine', desc: BUILDINGS.steel.desc },
  { key: 'water', label: 'Water refinery', desc: BUILDINGS.water.desc },
  { key: 'power', label: 'Power plant', desc: BUILDINGS.power.desc },
  { key: 'lab', label: 'Research lab', desc: BUILDINGS.lab.desc },
  { key: 'shieldgen', label: 'Shield generator', desc: BUILDINGS.shieldgen.desc },
  { key: 'station', label: 'Orbital station', desc: BUILDINGS.station.desc },
]);

/**
 * The planet map: the world from the ground, with the base on it and an editor palette that places
 * hulls and buildings (the owner, 2026-12-01: *"make a 3D terrain map of the planet… in something
 * like a 3D editor where we can add units"*, then *"place the base building on terrain, and other
 * buildings we will add later"*). Where the capital stands is kept per world, so reopening a planet
 * shows the base where the captain put it.
 */
/**
 * Where this world's capital stands: the room's own record first (it survives a reload), then whatever
 * this tab has placed — they are the same numbers once `saveBaseSpot` has written.
 */
function baseSpotOf(system) {
  if (!system) return null;
  return ui.planetBases?.[system.id] ?? system.baseSpot ?? null;
}

/** Write the capital's spot into the room so it outlives this tab (the server refuses a second one). */
function saveBaseSpot(systemId, base) {
  if (!session || !game || !systemId || !base) return;
  const system = systemOf(game.state, systemId);
  if (!system || system.baseSpot) return;
  asSeat(`/api/games/${session.id}/spot`, { method: 'POST', body: { system: systemId, x: base.x, z: base.z } })
    .then((answer) => {
      if (!answer?.state) return;
      game = { id: answer.id, seat: answer.seat, turn: answer.turn, state: answer.state };
      render();
    })
    .catch((error) => note(error.message, 'warn'));
}

/**
 * What the planet scene needs besides the world record: its works, its army, and the hulls of any
 * fleet overhead — the state, read as the ground sees it.
 */
function worldExtras(system) {
  const state = game?.state;
  return {
    ground: system?.ground ?? [],
    built: system?.buildings ?? [],
    hostiles: (state?.fleets ?? [])
      .filter((fleet) => fleet.system === system?.id && fleet.seat !== game.seat)
      .map((fleet) => ({ seat: fleet.seat, ships: fleet.ships.map((ship) => ship.type) })),
    bombarded: system?.bombarded ?? null,
  };
}

function openPlanet(systemId = ui.selected) {
  const system = systemId ? systemOf(game?.state, systemId) : null;
  if (!system) return;
  ui.selected = system.id;
  const view = $('planet-view');
  view.classList.remove('hidden');
  if (!planet) {
    planet = createPlanetView({
      canvas: $('planet-canvas'),
      container: $('planet-stage'),
      onCount: (count) => { $('planet-count').textContent = String(count); },
      // Zooming out past the whole planet is the way back to the galaxy: the button that used to do it is gone.
      onLeave: () => closePlanet(),
      onBase: (base) => {
        // The capital is set down once: from here the world has a spot and the menu opens on it.
        ui.planetBases = ui.planetBases ?? {};
        ui.planetBases[ui.selected] = base;
        $('planet-base').textContent = `main base · ${base.x}, ${base.z}`;
        $('planet-hint').textContent = 'Main base set down. Click it to open its menu; its spot is fixed.';
        // Put the pointer away: with nothing in hand a click on the capital is its menu, not a move.
        planet?.arm(null);
        buildPalette();
        openBasePanel();
        // And it is written to the room, so the spot is still there after a reload or on another screen.
        saveBaseSpot(ui.selected, base);
      },
      onBaseClick: () => openBasePanel(),
      onGround: () => closeBasePanel(),
      // No room is a refusal, not a silent miss: the hint says what already owns the ground.
      onRefuse: (message) => { $('planet-hint').textContent = message; },
      // And a thing set down says so, or a refusal would still be on the hint over a building that is standing.
      onPlaced: (label) => { $('planet-hint').textContent = `${label} set down — pick another, or put the pointer away.`; },
    });
  }
  const base = baseSpotOf(system);
  // Which side of the world the sector was reading, before the view changes under it. The surface starts from above
  // its far stop, but keeps that compass, so the dive keeps its side while the eye begins at the highest zoom-out.
  const bearing = battleView?.bearing?.() ?? null;
  planet.open(system, { seat: game.seat, base, ...worldExtras(system) });
  planet.setBearing?.(bearing);
  // A spot from the room's record has no height of its own: the ground decides where the base stands.
  if (base) planet.seatBase?.(base);
  window.__planet = planet;
  $('planet-count').textContent = '0';
  refreshPlanetHud({ force: true });
  closeBasePanel();
  // A world still waiting for its base opens on the colony ship's menu: it is the only way down from here.
  if (!(system.buildings ?? []).includes('mainbase') && colonyHere(system)) openBasePanel();
  map?.setLabels(false);
  planet.resize();
}

/**
 * What the planet view says about the world, kept in step with the turn. The base is raised by a turn
 * *outside* the surface — a captain lands a hull down here, ends the turn, and the ground under his own
 * eyes grows a base — so the HUD, the palette and the hint have to follow the state, not the moment the
 * view opened. The hint is only rewritten when something about the world actually changed: a captain
 * reading it is not interrupted by a poll.
 */
function planetHudKey(system) {
  const spot = baseSpotOf(system);
  return [
    system.id,
    (system.buildings ?? []).includes('mainbase') ? 'base' : 'nobase',
    spot ? `${spot.x},${spot.z}` : '-',
    colonyHere(system) ? 'hull' : 'nohull',
    system.owner === null ? 'free' : `held${system.owner}`,
  ].join('|');
}

function refreshPlanetHud({ force = false } = {}) {
  const system = ui.selected ? systemOf(game?.state, ui.selected) : null;
  if (!system || !planet?.isOpen) return;
  const spot = baseSpotOf(system);
  const holds = (system.buildings ?? []).includes('mainbase');
  const colony = colonyHere(system);
  $('planet-name').textContent = `${system.name} · ${PLANET_TYPES[system.type].label} · size ${system.size}`;
  $('planet-base').textContent = holds
    ? (spot ? `main base · ${spot.x}, ${spot.z}` : 'main base · spot not set')
    : system.colony ? 'colony, no base' : colony ? 'colony ship in orbit' : 'no base';
  buildPalette();
  // The world's own things follow the state: a mine finished, a tank fielded, a fleet arrived, a salvo.
  planet?.sync?.(system, worldExtras(system));
  const key = planetHudKey(system);
  if (!force && key === ui.planetHudKey) return;
  ui.planetHudKey = key;
  $('planet-hint').textContent = spot
    ? 'Click the base for its menu, or pick a hull in the palette to place one. Right-drag orbits, middle-drag pans, the wheel zooms, a middle click puts the view back on the capital — pull all the way out and the sector takes over.'
    : holds
      ? 'The main base stands on the ground but not yet at a spot — pick Main base in the palette, then click where it should stand. Right-drag orbits, middle-drag pans, the wheel zooms.'
      : colony
        ? 'A colony ship is in orbit: its menu is on the right — land it and the hull becomes the main base. Right-drag orbits, middle-drag pans, the wheel zooms.'
        : 'Pick a building or a hull, then click the ground to set it down. Right-drag orbits, middle-drag pans, the wheel zooms — pull all the way out and the sector takes over.';
}

function closePlanet() {
  closeBasePanel();
  // The bearing the ground was read from — taken before `close` puts the eye back to its default.
  const bearing = planet?.bearing?.() ?? null;
  planet?.close();
  $('planet-view').classList.add('hidden');
  map?.setLabels(!game?.state?.battle && !ui.sector);
  // The eye was inside the world — that is where the surface map opens from — so the sector puts it
  // back out where the planet is a planet again, and the wheel has a door to dive back through.
  battleView?.backOffWorld(bearing);
  render();
}

/**
 * The colony ship's menu on the planet map. The owner, 2026-12-01: *"i think we are missing colony
 * ship menu to create a base on the planet"* — the sector has the Land button, but a captain who has
 * dived down to the ground has no way to settle it from there, and the surface is exactly where the
 * base has to stand.
 *
 * The one landing a colony ship has is written through the same order the sector's button writes
 * (`queueColonize`), and the same gesture arms the ground for the base's spot: the hull is broken up
 * into the base, so where it lands is where the base stands.
 */
function colonyHere(system) {
  if (!system || !game?.state) return null;
  for (const fleet of game.state.fleets) {
    if (fleet.seat !== game.seat || fleet.system !== system.id || fleet.move) continue;
    const index = fleet.ships.findIndex((ship) => SHIPS[ship.type]?.colonizer);
    if (index >= 0) return { fleet, index, ship: fleet.ships[index] };
  }
  return null;
}

/** The card itself: the hull, its one landing, and the price the base is born at. */
function colonyCard(system) {
  const card = document.createElement('div');
  card.className = 'base-card colony-card';
  const found = colonyHere(system);
  const base = BUILDINGS.mainbase;
  if (!found) {
    card.innerHTML = '<h3>Colony ship</h3>'
      + `<p class="note">No colony ship over ${system.name}. A yard lays one down, and it has to fly here: the hull that lands is broken up into the main base.</p>`;
    return card;
  }
  const landing = (ui.orders.colonize ?? []).some((order) => order.fleet === found.fleet.id);
  const left = hullPoolOf(found.fleet, found.ship, found.index).left;
  const stay = system.owner === null && PLANET_TYPES[system.type]?.habit;
  const spot = baseSpotOf(system);
  card.innerHTML = `<h3>Colony ship</h3><p class="note">${stay
    ? `The hull is broken up where it lands, and its ${base.cost} alloys of work and ${base.ore} metals become the main base.`
    : system.owner !== null
      ? `${system.name} is already held — a colony ship can only settle an unclaimed world.`
      : `${PLANET_TYPES[system.type]?.label ?? 'This world'} cannot hold a colony.`}</p>`
    + (spot && landing
      ? `<p class="note">The spot is set at ${spot.x}, ${spot.z} — the hull is broken up there when the turn ends, and the base stands on it.</p>`
      : '')
    + `<h4>${left}/${ACTION_POINTS.hull} hull actions</h4>`;
  const button = document.createElement('button');
  button.className = 'primary';
  button.type = 'button';
  button.textContent = landing ? 'Landing this turn — the base is raised when it ends' : 'Land here — the hull becomes the main base';
  button.disabled = landing || left < ACTION_COSTS.colonize.ap || !stay;
  button.title = landing
    ? 'That colony ship is already landing this turn.'
    : left < ACTION_COSTS.colonize.ap
      ? 'That colony ship has no action left this turn.'
      : `Landing spends the hull and ${ACTION_COSTS.colonize.ap} of its actions.`;
  button.addEventListener('click', () => {
    ui.fleet = found.fleet.id;
    queueColonize();
    // The landing is the base's price and the click on the ground is its spot: arm the ground at
    // once, so the captain picks the place while the order is on its way to the server.
    planet?.arm('building:mainbase');
    $('planet-hint').textContent = 'Click the ground to set the main base down — the hull that lands is broken up into it.';
    buildPalette();
    openBasePanel();
  });
  card.append(button);
  // The spot outlives the click but not a reload: a captain back on this ground with the landing
  // already written can still choose where the hull is broken up.
  if (landing && !spot && stay) {
    const place = document.createElement('button');
    place.className = 'ghost';
    place.type = 'button';
    place.textContent = 'Set the base’s spot on the ground';
    place.title = 'Pick where the base stands — the hull that lands is broken up there.';
    place.addEventListener('click', () => {
      planet?.arm('building:mainbase');
      $('planet-hint').textContent = 'Click the ground to set the main base down — the hull that lands is broken up into it.';
      buildPalette();
    });
    card.append(place);
  }
  return card;
}

/**
 * The base menu, on the side of the planet map, exactly as the inspector shows it in the galaxy:
 * the yard's queue, what it can build, and the era it opens. A world with no base gets the colony
 * ship's menu instead, because that is the only door a base has.
 */
function openBasePanel() {
  const panel = $('planet-panel');
  const body = $('planet-panel-body');
  const system = ui.selected ? systemOf(game?.state, ui.selected) : null;
  if (!panel || !body || !system) return;
  body.innerHTML = '';
  const holds = (system.buildings ?? []).includes('mainbase');
  // The panel's head names what it is holding: the base's menu, or the hull that has to become it.
  if ($('planet-panel-title')) $('planet-panel-title').textContent = holds ? 'Main base' : 'Colony ship';
  if (holds) {
    body.append(baseCard(system));
  } else {
    body.append(colonyCard(system));
  }
  panel.classList.remove('hidden');
}

function closeBasePanel() {
  $('planet-panel')?.classList.add('hidden');
}

/** The editor's palette: a building row, then one button per hull class this era can field. */
function buildPalette() {
  const box = $('planet-palette');
  if (!box) return;
  const seat = seatOf(game.state, game.seat);
  const armedKey = planet?.armed ?? null;
  const arm = (key, text) => {
    planet?.arm(key);
    for (const other of box.querySelectorAll('[data-place]')) other.classList.toggle('on', other.dataset.place === key);
    $('planet-hint').textContent = text;
  };
  box.innerHTML = '<span class="chip">BUILD</span>';
  const fixed = planet?.baseLocked ?? false;
  const system = ui.selected ? systemOf(game.state, ui.selected) : null;
  // The capital is not a prop: the hull that lands is broken up into it (2026-12-01), so the chip is
  // only good for giving a standing base its spot — never for inventing one.
  const holdsBase = (system?.buildings ?? []).includes('mainbase');
  for (const building of PLACEABLE_BUILDINGS) {
    const button = document.createElement('button');
    button.className = 'chip-btn tile';
    button.type = 'button';
    button.dataset.place = `building:${building.key}`;
    // Every tile is a render of what it builds, not a label (see resource-render.js).
    button.innerHTML = `<span class="picture-frame" data-picture="building:${building.key}"></span><span class="chip-label">${building.label}</span>`;
    // Everything but the capital is a scene marker until the colony builds it: the palette paints the
    // colony the captain is planning, the base card is what actually pays for it.
    button.disabled = building.key === 'mainbase' && (fixed || !holdsBase);
    button.title = button.disabled
      ? building.key === 'mainbase' && !holdsBase
        ? 'The main base is founded by a colony ship — land one here first.'
        : 'The base is already set down on this world — its spot is fixed.'
      : `${building.desc} Click the ground to set it down.`;
    button.addEventListener('click', () => {
      const spot = planet?.base?.() ?? null;
      const text = spot
        ? `The main base is already at ${spot.x}, ${spot.z} — its spot is fixed. Click it to open its menu.`
        : `${building.label} armed — click the ground to set it down.`;
      arm(`building:${building.key}`, text);
    });
    box.append(button);
  }
  box.insertAdjacentHTML('beforeend', '<span class="chip">PLACE</span>');
  for (const [key, ship] of Object.entries(SHIPS)) {
    if ((ship.era ?? 0) > seat.era) continue;
    const button = document.createElement('button');
    button.className = 'chip-btn tile';
    button.type = 'button';
    button.dataset.place = key;
    button.innerHTML = `<span class="picture-frame" data-picture="ship:${key}"></span><span class="chip-label">${ship.label}</span>`;
    button.title = ship.desc;
    button.addEventListener('click', () => arm(key, `${ship.label} armed — click the ground to place one.`));
    box.append(button);
  }
  // The ground army is placed the same way, from the same list the colony builds it out of.
  for (const [key, unit] of Object.entries(GROUND)) {
    const button = document.createElement('button');
    button.className = 'chip-btn tile';
    button.type = 'button';
    button.dataset.place = `unit:${key}`;
    button.innerHTML = `<span class="picture-frame" data-picture="unit:${key}"></span><span class="chip-label">${unit.label}</span>`;
    button.title = unit.desc;
    button.addEventListener('click', () => arm(`unit:${key}`, `${unit.label} armed — click the ground to place one.`));
    box.append(button);
  }
  const stop = document.createElement('button');
  stop.className = 'chip-btn ghost';
  stop.type = 'button';
  stop.textContent = 'Put it away';
  stop.addEventListener('click', () => {
    planet?.arm(null);
    for (const other of box.querySelectorAll('[data-place]')) other.classList.remove('on');
    $('planet-hint').textContent = 'Pointer put away — the left button opens the base menu and closes it.';
  });
  box.append(stop);
  if (armedKey) box.querySelectorAll('[data-place]').forEach((other) => other.classList.toggle('on', other.dataset.place === armedKey));
  paintPictures(box);
}

function showControls(open) {
  const modal = $('controls-modal');
  if (!modal) return;
  drawControls($('controls-again'));
  modal.classList.toggle('hidden', !open);
  if (open) $('controls-close')?.focus();
}

function showLobby(message = '') {
  $('lobby').classList.remove('hidden');
  drawControls($('controls'));
  $('lobby-note').textContent = message;
  const code = new URLSearchParams(window.location.search).get('join');
  if (code) {
    $('join-row').classList.remove('hidden');
    $('join-code').value = code.toUpperCase();
  }
}

function hideLobby() {
  $('lobby').classList.add('hidden');
}

$('create').addEventListener('click', async () => {
  const name = $('name').value.trim() || 'Captain';
  const rivals = Number($('rivals-count').value) || 1;
  const seed = $('seed').value.trim();
  try {
    const created = await api('/api/games', { method: 'POST', body: { name, rivals, seed: seed || null } });
    writeSession({ id: created.id, seat: created.seat, token: created.token });
    game = { id: created.id, seat: created.seat, turn: created.turn, state: created.state };
    ui.selected = created.state.seats[created.seat].homeworld;
    ui.focused = false;
    ui.orders = syncOrders(created.state, created.seat);
    hideLobby();
    render();
  } catch (error) {
    $('lobby-note').textContent = error.message;
  }
});

$('join-open').addEventListener('click', () => $('join-row').classList.toggle('hidden'));

$('join').addEventListener('click', async () => {
  const id = $('join-code').value.trim().toUpperCase();
  if (!id) return;
  const name = $('name').value.trim() || 'Guest';
  try {
    const joined = await api(`/api/games/${id}/join`, { method: 'POST', body: { name } });
    writeSession({ id: joined.id, seat: joined.seat, token: joined.token });
    game = { id: joined.id, seat: joined.seat, turn: joined.turn, state: joined.state };
    ui.selected = joined.state.seats[joined.seat].homeworld;
    ui.focused = false;
    ui.orders = syncOrders(joined.state, joined.seat);
    hideLobby();
    window.history.replaceState({}, '', window.location.pathname);
    render();
  } catch (error) {
    $('lobby-note').textContent = error.message;
  }
});

$('new-game').addEventListener('click', () => {
  writeSession(null);
  game = null;
  map?.setState({ seed: 0, systems: [], lanes: [], seats: [], fleets: [] });
  showLobby('Abandoned the old map — the galaxy will not mind.');
});

$('controls-open').addEventListener('click', () => showControls(true));
$('controls-close').addEventListener('click', () => showControls(false));
$('controls-modal').addEventListener('click', (event) => {
  if (event.target === $('controls-modal')) showControls(false);
});

/** Full screen (F) and the panels (H): the map is the window, the menus are glass over it. */
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
  else document.documentElement.requestFullscreen?.().catch(() => {});
}
$('fullscreen').addEventListener('click', toggleFullscreen);
$('panels-toggle').addEventListener('click', () => document.body.classList.toggle('panels-away'));
$('unit-close').addEventListener('click', () => $('unit-menu').classList.add('hidden'));
$('planet-panel-close').addEventListener('click', closeBasePanel);
$('planet-erase').addEventListener('click', () => {
  const gone = planet?.undo();
  if (gone) $('planet-hint').textContent = `${gone.type} removed.`;
});
$('unit-menu').addEventListener('click', (event) => {
  if (event.target === $('unit-menu')) $('unit-menu').classList.add('hidden');
});

$('gameover-again').addEventListener('click', () => {
  $('gameover').classList.add('hidden');
  writeSession(null);
  game = null;
  showLobby();
});

$('copy-invite').addEventListener('click', async () => {
  if (!game) return;
  const { href, source } = inviteBase({ origin: window.location.origin, net: await hostNet() });
  const text = inviteLink(game.id, href);
  const honest = source === 'public' || source === 'origin' ? 'works from any network' : 'only works on this network — run npm run host for a link a friend elsewhere can open';
  try {
    await navigator.clipboard.writeText(text);
    note(`Invite copied: ${text} (${honest})`, 'ok');
  } catch {
    // Plain http has no clipboard API; the link is still worth printing.
    note(`Send this: ${text} (${honest})`, 'ok');
  }
});

/** What the server knows about reaching it; cached because it only changes at boot. */
let netPromise = null;
function hostNet() {
  netPromise ??= fetch('/api/net')
    .then((answer) => (answer.ok ? answer.json() : null))
    .catch(() => null);
  return netPromise;
}

/* -------------------------------------------------------------------- actions -- */

/**
 * The turn's action pools, as the server last reported them: one pool per acting resource
 * (each hull, each colony, the empire), spent by the sheet in `pending`. The console reads
 * them to print what is left and to keep a click the server would refuse from being made.
 */
const poolsOf = () => game?.state?.actions ?? null;
const hullPoolOf = (fleet, ship, index) => poolsOf()?.hulls?.[hullKey(fleet, ship, index)]
  ?? { left: ACTION_POINTS.hull, total: ACTION_POINTS.hull };
const colonyPoolOf = (systemId) => poolsOf()?.colonies?.[systemId]
  ?? { left: ACTION_POINTS.colony, total: ACTION_POINTS.colony };
const empirePoolOf = () => poolsOf()?.empire ?? { left: ACTION_POINTS.empire, total: ACTION_POINTS.empire };
/** A fleet is given one course a turn: a star course and a sector course are both courses. */
const courseQueued = (fleetId) => [...(ui.orders.move ?? []), ...(ui.orders.station ?? [])]
  .some((order) => order.fleet === fleetId);
const fleetShortOfActions = (fleet, kind = 'move') => fleet.ships
  .some((ship, index) => hullPoolOf(fleet, ship, index).left < ACTION_COSTS[kind].ap);
/** Was the sector course this click wrote accepted? The flight must not run on a refused order. */
const stationAccepted = (answer, fleetId, to) => Boolean(answer?.state?.pending?.[game.seat]?.station
  ?.some((order) => order.fleet === fleetId
    && Math.round(order.to?.x ?? 0) === Math.round(to?.x ?? 0)
    && Math.round(order.to?.y ?? 0) === Math.round(to?.y ?? 0)
    && Math.round(order.to?.z ?? 0) === Math.round(to?.z ?? 0)));

// Every order sheet is posted in turn: a build and an End turn can be clicked in the same
// breath, and the end-turn must wait for the sheet it is ending on to reach the server.
let orderSend = Promise.resolve();
function sendOrders() {
  if (!session || !game) return orderSend;
  orderSend = orderSend.then(async () => {
    try {
      const answer = await asSeat(`/api/games/${session.id}/orders`, { method: 'POST', body: { orders: ui.orders } });
      game = { id: answer.id, seat: answer.seat, turn: answer.turn, state: answer.state };
      ui.orders = syncOrders(answer.state, session.seat);
      render();
      if (answer.refused?.length) note(answer.refused[0], 'warn');
      return answer;
    } catch (error) {
      note(error.message, 'warn');
      return null;
    }
  });
  return orderSend;
}

function queueBuild(kind, key) {
  if (!ui.selected || !game) return;
  const system = systemOf(game.state, ui.selected);
  if (!system || system.owner !== game.seat) return;
  if (colonyPoolOf(system.id).left < ACTION_COSTS.build.ap) {
    note(`${system.name} has already acted this turn — one colony action a turn.`, 'warn');
    return;
  }
  ui.orders.build.push({ system: system.id, kind, key });
  sendOrders();
}

function cancelBuild(index) {
  if (!ui.selected) return;
  const system = systemOf(game?.state, ui.selected);
  if (colonyPoolOf(ui.selected).left < ACTION_COSTS.cancel.ap) {
    note(`${system?.name ?? 'This colony'} has already acted this turn — one colony action a turn.`, 'warn');
    return;
  }
  ui.orders.cancel.push({ system: ui.selected, index });
  sendOrders();
}

function queueMove() {
  if (!ui.fleet || !ui.selected || !game) return;
  const fleet = game.state.fleets.find((entry) => entry.id === ui.fleet);
  if (!fleet) return;
  if (fleet.system === ui.selected) {
    note('That fleet is already there.', 'warn');
    return;
  }
  if (courseQueued(fleet.id)) {
    note('That fleet already has a course this turn.', 'warn');
    return;
  }
  if (fleetShortOfActions(fleet, 'move')) {
    note('A hull in that fleet has no action left this turn.', 'warn');
    return;
  }
  ui.orders.move.push({ fleet: fleet.id, to: ui.selected });
  sendOrders();
}

function queueColonize() {
  if (!ui.fleet) return;
  const fleet = game.state.fleets.find((entry) => entry.id === ui.fleet);
  if (!fleet) return;
  if ((ui.orders.colonize ?? []).some((order) => order.fleet === fleet.id)) {
    note('That colony ship is already landing this turn.', 'warn');
    return;
  }
  const index = fleet.ships.findIndex((ship) => SHIPS[ship.type]?.colonizer);
  if (index < 0) return;
  if (hullPoolOf(fleet, fleet.ships[index], index).left < ACTION_COSTS.colonize.ap) {
    note('That colony ship has no action left this turn.', 'warn');
    return;
  }
  ui.orders.colonize.push({ fleet: fleet.id, system: fleet.system });
  sendOrders();
}

/** The ground army and the factories a colony manages (the owner, 2026-12-01). */
function queueDivert() {
  if (!ui.selected || !game) return;
  if (empirePoolOf().left < ACTION_COSTS.divert.ap) {
    note('The empire has already acted this turn — advance, refit or divert, not two.', 'warn');
    return;
  }
  ui.orders.divert = true;
  sendOrders();
}

/** Put a unit into the stance its class knows — the colony's action pays for it. */
function queueGroundStance(systemId, index, skill) {
  if (!game) return;
  const system = systemOf(game.state, systemId);
  if (!system || system.owner !== game.seat) return;
  if (colonyPoolOf(systemId).left < ACTION_COSTS.ground.ap) {
    note(`${system.name} has already acted this turn — one colony action a turn.`, 'warn');
    return;
  }
  ui.orders.ground = (ui.orders.ground ?? []).filter((order) => !(order.system === systemId && order.index === index));
  ui.orders.ground.push({ system: systemId, index, skill });
  sendOrders();
}

/** Bombard a rival colony from orbit: the shield soaks it, the ground fires back. */
function queueBombard(fleetId) {
  const fleet = game?.state?.fleets.find((entry) => entry.id === fleetId);
  const world = fleet ? systemOf(game.state, fleet.system) : null;
  if (!fleet || !world?.colony || world.owner === game.seat) return;
  if (fleetShortOfActions(fleet, 'bombard')) {
    note('A hull in that fleet has no action left this turn.', 'warn');
    return;
  }
  if (!ui.orders.bombard.some((order) => order.fleet === fleetId)) ui.orders.bombard.push({ fleet: fleetId, system: world.id });
  sendOrders();
}

function queueAdvance() {
  const check = canAdvance(game.state, game.seat);
  if (!check.ok) {
    note(check.why, 'warn');
    return;
  }
  if (empirePoolOf().left < ACTION_COSTS.advance.ap) {
    note('The empire has already acted this turn — advance or refit, not both.', 'warn');
    return;
  }
  ui.orders.advance = true;
  sendOrders();
}

async function endTurn(undo = false, { quiet = false } = {}) {
  if (!session || !game || ui.busy) return;
  ui.busy = true;
  try {
    // A click can queue another sheet while the first is in flight; wait until the chain is
    // quiet before sealing the turn.
    while (true) {
      const pending = orderSend;
      await pending;
      if (pending === orderSend) break;
    }
    const answer = await asSeat(`/api/games/${session.id}/end-turn`, { method: 'POST', body: undo ? { undo: true } : {} });
    game = { id: answer.id, seat: answer.seat, turn: answer.turn, state: answer.state };
    ui.orders = syncOrders(answer.state, answer.seat);
    ui.fleet = null;
    // A quiet turn is spent without a repaint: the console is flying a course, and the scene
    // must not jump to the server's half-way position between one turn and the next.
    if (!quiet) render();
    if (answer.resolved) note(`Turn ${game.turn} begins.`, 'ok');
  } catch (error) {
    note(error.message, 'warn');
  } finally {
    ui.busy = false;
  }
}

$('end-turn').addEventListener('click', () => endTurn(false));
$('undo').addEventListener('click', () => endTurn(true));

/* ------------------------------------------------------------ orbital economy -- */

/**
 * The sector economy's board, mounted once. The panel is arithmetic-driven: it prints what
 * `moduleProblem`/`opProblem`/`levelUpProblem` allow and posts one order when a captain clicks.
 */
let economyPanel = null;

/** The fields and banks a sector shows. Served by the room once the system is held; derived here
 *  for a sector nobody holds yet, cached by the same key the terrain uses. */
const sceneEconomy = new Map();
function economyGeography(system) {
  if (Array.isArray(system.fields) && system.fields.length) {
    return { fields: system.fields, banks: system.banks ?? [] };
  }
  const key = `${system.id}|${system.type}`;
  if (!sceneEconomy.has(key)) {
    try {
      sceneEconomy.set(key, { fields: fieldsOf(system), banks: banksOf(system) });
    } catch {
      sceneEconomy.set(key, { fields: [], banks: [] });
    }
  }
  return sceneEconomy.get(key);
}

/** What the sector view needs to paint: rings, the station, its modules, the rigs and the scoops. */
function economyPayload(system) {
  const { fields, banks } = economyGeography(system);
  const level = stationLevel(system).level || 1;
  // A sector has dozens of clumps, and a ring on every one of them is noise. The map marks the
  // fields a captain is working and the best few he is not — the rest are the tab's business.
  const working = new Set((system.fieldOps ?? []).map((op) => op.field));
  const marked = fields.filter((field) => working.has(field.id));
  const rest = fields
    .filter((field) => !working.has(field.id) && field.reserve > 0)
    .sort((a, b) => b.richness - a.richness || b.stones - a.stones)
    .slice(0, 6);
  return {
    fields: [...marked, ...rest].map((field) => ({ ...field, worked: !(field.reserve > 0) })),
    banks,
    station: system.station ? stationMarkOf(system) : null,
    modules: (system.station?.modules ?? []).map((module, index) => ({
      key: module.key, ...berthPosition(system, index, level),
    })),
    fieldOps: system.fieldOps ?? [],
    gasOps: system.gasOps ?? [],
    // The markers are sized against the world, because the sector is a million units across.
    scale: Math.max(600, Math.round(worldRadiusOf(system) * 0.7)),
  };
}

function mountEconomyPanel() {
  const host = $('economy');
  if (!host || economyPanel || !game) return;
  economyPanel = createEconomyPanel({
    host,
    onBuild: (order) => postEconomy(`/api/games/${game.id}/build`, order),
    onLevel: (order) => postEconomy(`/api/games/${game.id}/level`, order),
  });
}

/** One purchase, one repaint. The refusal is the server's own sentence, printed as it arrives. */
async function postEconomy(path, body) {
  if (!game || ui.busy) return;
  ui.busy = true;
  try {
    const answer = await asSeat(path, { method: 'POST', body });
    game = { id: answer.id, seat: answer.seat, turn: answer.turn, state: answer.state };
    render();
  } catch (error) {
    setHint(`The station refuses: ${error.message}`);
  } finally {
    ui.busy = false;
  }
}

/* -------------------------------------------------------------------- battle -- */

/**
 * The fight, drawn from the server's battle and written one round at a time.
 *
 * WEGO (the owner's brief): **both sides plan the same round at once, then it is played out
 * together** — a short simulation of six ticks, replayed on screen. Nothing is spent when an
 * order is written; the pool is only charged once the round resolves, so a captain can undo
 * his whole round with one click. Every order still goes to the server, which owns the rules.
 */
function ensureBattleView() {
  if (battleView) return battleView;
  battleView = createBattleView({
    canvas: $('battle-map'),
    container: $('battle-stage'),
    onPick: onBattlePick,
    onGround: onBattleGround,
    onMarquee: onBattleMarquee,
    onCourse: onBattleCourse,
    onCoursePoint: onSectorCourse,
    onFlight: renderFlightStrip,
    // The sector is the middle stop on a chain of maps (2026-12-01: *"galaxy scrolls into sector from sector
    // into surface map"*): diving at the world until its disc covers more than 60% of the glass opens the
    // surface, pulling out past the far stop returns to the galaxy. A fight is not on that chain — it keeps its
    // own way out.
    onZoomIn: () => {
      if (!ui.sector || game?.state?.battle || planet?.isOpen) return;
      openPlanet(ui.selected);
    },
    onZoomOut: () => {
      if (!ui.sector || game?.state?.battle) return;
      const bearing = battleView?.bearing?.() ?? null;
      ui.sector = false;
      ui.sectorHint = false;
      render();
      if (bearing) map?.setBearing?.(ui.selected, bearing);
    },
    // The other door into the surface: a click on the world itself (the owner, 2026-12-02: *"you can also click on
    // planet to enter ground map"*). The wheel's 60 % measurement still works; the click is the deliberate way in.
    onWorld: () => {
      if (!ui.sector || game?.state?.battle || planet?.isOpen) return;
      openPlanet(ui.selected);
    },
  });
  // The target bracket is a DOM overlay, so it is placed from the same frame the hulls move on.
  // A probe for the handover: the sector's own camera, so a live check can compare its bearing with the ground's.
  window.__sector = battleView;
  battleView.onFrame(updateTargetMarker);
  battleView.loadArt();
  return battleView;
}

/**
 * The scene in hand: a fight if one is being fought, else the sector the captain is looking at.
 * A sector is the same scene at another scale and its hulls come from the map's fleets instead of
 * from a battle, so everything that names a hull — the click, the rubber band, the swarm — has to
 * read both. Before this, marking a box in a peaceful sector ran to `state.battle`, found nothing
 * and returned: the square drew and the hulls underneath it were never marked.
 */
function sceneInHand() {
  if (!game?.state) return null;
  if (game.state.battle) return game.state.battle;
  return ui.sector && ui.selected ? sectorScene(game.state, ui.selected) : null;
}

/** The hulls marked right now: the swarm. One marked hull is a swarm of one. */
function markedHulls() {
  const scene = sceneInHand();
  if (!scene) return [];
  const ids = ui.marked?.length ? ui.marked : ui.ship ? [ui.ship] : [];
  return ids.map((id) => scene.ships.find((entry) => entry.id === id)).filter(Boolean);
}

/** A ship of our own is selected by clicking it; an enemy is a target, not a selection. */
function onBattlePick(shipId) {
  if (!game || ui.busy) return;
  const battle = game.state.battle;
  const scene = sceneInHand();
  if (!scene) return;
  const ship = scene.ships.find((entry) => entry.id === shipId);
  if (!ship || hullOf(ship) <= 0) return;
  const mine = ship.seat === game.seat;
  if (mine) {
    markHulls([shipId]);
    // A sector opens on the whole board, not on a hull, and it stays on it: the next click is a
    // course, and a course can be laid anywhere in the sector. Framing the marked hull would
    // shrink the glass to a few thousand units around it, and then no mark further than that
    // could be named at all.
    if (!battle) {
      // Marking a hull in a peaceful sector also names its fleet, so the very next click into
      // space is a course for that fleet — mark, click, fly.
      const fleet = game.state.fleets.find((entry) => entry.id === String(shipId).split('-')[0]);
      if (fleet && fleet.seat === game.seat) ui.fleet = fleet.id;
      renderBattle();
      setHint(`${ship.label} marked${fleet ? ` · ${fleet.ships.length} hull${fleet.ships.length === 1 ? '' : 's'}` : ''} — click where it should fly, or steer with the arrows and Enter. Close to return to the galaxy.`);
      return;
    }
    if (!ui.skill) setHint(`${ship.label} marked — a swarm of one. Left-drag a box to mark several.`);
    renderBattle();
    return;
  }
  if (!battle) {
    renderBattle();
    setHint(`${ship.label} — a rival hull, ${hullOf(ship)} hull. Close to return to the galaxy.`);
    return;
  }
  chooseTarget(shipId);
}

/** Mark a set of hulls as the swarm. An empty set marks nothing. */
function markHulls(ids) {
  const clean = [...new Set((ids ?? []).filter(Boolean))];
  ui.marked = clean;
  ui.ship = clean[0] ?? null;
  ui.skill = clean.length ? ui.skill : null;
  battleView?.select(clean);
}

/** The rubber band let go: every hull it covered is the swarm from now on. */
function onBattleMarquee(ids) {
  if (!game?.state || ui.busy) return;
  const scene = sceneInHand();
  if (!scene) return;
  const battle = game.state.battle;
  if (!ids.length) {
    markHulls([]);
    setHint('Nothing marked — left-drag a box over your own hulls, or click one.');
    renderBattle();
    return;
  }
  if (!battle) {
    // A sector flies **fleets**, not hulls: the box puts the fleet it covers in hand and rings
    // every hull of it, because the course that follows is written for the whole formation.
    const fleetId = String(ids[0]).split('-')[0];
    const fleet = game.state.fleets.find((entry) => entry.id === fleetId && entry.seat === game.seat);
    if (!fleet) return;
    const whole = scene.ships.filter((ship) => String(ship.id).split('-')[0] === fleetId).map((ship) => ship.id);
    const boxed = new Set(ids.map((id) => String(id).split('-')[0]));
    ui.fleet = fleet.id;
    markHulls(whole);
    const count = whole.length;
    setHint(`${count} hull${count === 1 ? '' : 's'} in hand — click where they should fly.`
      + (boxed.size > 1 ? ' The other fleet in the box keeps its station.' : ''));
    renderBattle();
    return;
  }
  markHulls(ids);
  const lead = game.state.battle.ships.find((entry) => entry.id === ui.ship);
  setHint(ids.length === 1
    ? `${lead?.label ?? 'Hull'} marked.`
    : `Swarm marked — ${ids.length} hulls fly alike until one is given its own orders.`);
  renderBattle();
}

/**
 * A course dragged out of one of the captain's hulls: **middle-press** the hull, hold, drag the
 * mark on the reference plane (hold **Shift** to raise or lower it), release. If that hull is
 * part of a marked swarm it becomes the lead — the rest fly its own displacement, *"flying
 * exactly alike"* — otherwise it courses alone.
 */
function onBattleCourse(shipId, point) {
  if (!game?.state?.battle || ui.busy) return;
  const battle = game.state.battle;
  const ship = battle.ships.find((entry) => entry.id === shipId);
  if (!ship || ship.seat !== game.seat || hullOf(ship) <= 0) return;
  const swarm = markedHulls();
  if (!swarm.length || swarm[0].id !== shipId) {
    markHulls([shipId, ...swarm.filter((hull) => hull.id !== shipId).map((hull) => hull.id)]);
  }
  writeSwarm('move', point);
}

/**
 * The fleet a captain means in a peaceful sector: the one picked in the panel, or the fleet
 * whose hull is marked in the 3D scene (its ships are drawn `<fleet>-<slot>`, so the id says
 * which fleet it belongs to). Marking a hull therefore names the fleet, and the next click
 * or Enter flies it — no panel hunting required.
 */
function markedFleet(state) {
  const marked = ui.marked?.[ui.marked.length - 1] ?? ui.ship ?? null;
  const mine = state.fleets.find((entry) => entry.id === String(marked ?? '').split('-')[0] && entry.seat === game.seat);
  const fleet = state.fleets.find((entry) => entry.id === ui.fleet) ?? mine ?? null;
  if (fleet) ui.fleet = fleet.id;
  return fleet;
}

/**
 * Fly a fleet's hulls to their mark, then hand back to the caller.
 *
 * The server still owns the position; this is the flight the eye needs in order to believe the
 * order happened. `battleView.fly` runs the arena's own model — nose onto the bearing on the
 * attitude jets, then the drive opens and the plume burns as hard as the thrust asked of it —
 * and the promise resolves when the last hull is on its mark, so the turns are spent after the
 * captains have watched the course flown.
 */
function animateFlight(systemId, fleet, to) {
  const scene = systemId ? sectorScene(game.state, systemId) : null;
  if (!battleView || !scene) return Promise.resolve();
  // The ids come from the scene, which is the only thing that knows how the view named its hulls:
  // a sector numbers its slots across the whole system (`f1-0`, `f2-2`, `f3-3`), so a fleet's own
  // index is not its hull's id, and a hull the view has never heard of cannot be flown.
  const prefix = `${fleet.id}-`;
  const ids = (scene.ships ?? []).filter((ship) => String(ship.id).startsWith(prefix)).map((ship) => ship.id);
  if (!ids.length) {
    // The view draws every hull in the sector, so a fleet with no hull there is a naming bug —
    // and its course would be spent as a jump to the mark instead of a flight. Say so loudly.
    console.warn(`No drawn hulls for fleet ${fleet.id} in ${systemId}: the course will not be flown.`);
    return Promise.resolve();
  }
  return battleView.fly(ids, to);
}

/**
 * What a point in the sector means for the fleet in hand: the mark a click would fly to, and
 * whether the rule allows it. A point past the sector's rim is *out of range* — it is drawn red
 * and refused by name, because a course the captain cannot fly must not look like one he can.
 * A point closer than the near band is nudged out along its own bearing and still flies, which is
 * what keeps a click next to the world from being a wasted click.
 */
function courseVerdict(point) {
  const fleet = game?.state ? markedFleet(game.state) : null;
  if (!fleet) {
    return {
      fleet: null,
      to: point,
      ok: false,
      reason: 'Mark a hull in the sector — or drag a box over several, holding Shift once hulls are marked — then click where it should fly.',
    };
  }
  const radius = Math.hypot(point.x, point.y ?? 0, point.z);
  if (outOfRange(point)) {
    return {
      fleet,
      to: point,
      ok: false,
      reason: `Out of range — the sector ends at ${STATION_MAX.toLocaleString('en-US')} u and that mark is ${Math.round(radius).toLocaleString('en-US')} u out.`,
    };
  }
  const system = game.state.systems?.find((entry) => entry.id === fleet.system) ?? null;
  const floor = stationFloor(system);
  if (radius < floor) {
    return {
      fleet,
      to: point,
      ok: false,
      reason: `Inside the world — this system's planet reaches ${worldRadiusOf(system).toLocaleString('en-US')} u, so a course must lie beyond ${floor.toLocaleString('en-US')} u.`,
    };
  }
  // A rock or a world is not a place a course can end: the mark is slid out to the hull's own skin,
  // which is exactly where the autopilot would stop. Without this the station the server stores is
  // a point inside a rock, and the next repaint would draw the parked hull back inside it.
  const held = stationMark(
    holdClear(stationMark(point, floor), sectorBodies(system), hullRadiusOf(fleet), fleet.station),
    floor,
  );
  const problem = stationProblem(game.state, game.seat, { fleet: fleet.id, to: held });
  const why = problem
    ?? (courseQueued(fleet.id) ? 'That fleet already has a course this turn.' : null)
    ?? (fleetShortOfActions(fleet, 'station') ? 'A hull in that fleet has no action left this turn.' : null);
  return { fleet, to: held, ok: !why, reason: why };
}

/** A sector's terrain is a pure function of its system, so it is built once and read by everyone. */
const terrains = new Map();
function terrainOf(system) {
  if (!system) return null;
  const key = `${system.id}|${system.size ?? ''}|${system.type ?? ''}`;
  if (!terrains.has(key)) terrains.set(key, sectorTerrain(system));
  return terrains.get(key);
}

/** The bodies of a sector a course may not end against: the world, the star, and the belt inside the rim. */
function sectorBodies(system) {
  const terrain = terrainOf(system);
  if (!terrain) return [];
  return [
    ...(terrain.planet ? [{ id: 'world', x: 0, y: 0, z: 0, r: terrain.planet.radius * 1.04 }] : []),
    ...(terrain.star ? [{ id: 'star', x: terrain.star.x, y: terrain.star.y, z: terrain.star.z, r: terrain.star.r }] : []),
    // A rock whose centre is past the rim cannot be reached, but one that pokes into the board can.
    ...(terrain.rocks ?? []).filter((rock) => !rock.destroyed && Math.hypot(rock.x, rock.y, rock.z) - (rock.r ?? 0) < STATION_MAX),
  ];
}

/** The room a fleet's biggest hull takes, in the same arithmetic the flight uses. */
function hullRadiusOf(fleet) {
  const biggest = (fleet?.ships ?? []).reduce((size, ship) => Math.max(size, hullLengthOf(ship.type)), 0);
  return Math.max(34 * SECTOR_SCALE, biggest * 0.34);
}

/**
 * The flight strip: the arena's helm instruments driven by the autopilot that replaced the stick.
 * `stats` is null once the last hull is on its mark, and the strip goes away with it.
 */
function renderFlightStrip(stats) {
  const strip = $('flight-strip');
  if (!strip) return;
  if (!stats) {
    strip.classList.add('hidden');
    return;
  }
  strip.classList.remove('hidden');
  $('fs-gear').textContent = stats.gear;
  $('fs-impulse').textContent = `${Math.round(stats.throttle * 100)} %`;
  $('fs-speed').textContent = `${Math.round(stats.speed).toLocaleString('en-US')} u/s`;
  $('fs-bank').textContent = `${Math.round((stats.bank * 180) / Math.PI)}°`;
  $('fs-height').textContent = `${stats.y >= 0 ? '+' : ''}${Math.round(stats.y).toLocaleString('en-US')}`;
  const share = stats.total > 0 ? Math.max(0, Math.min(1, 1 - stats.remaining / stats.total)) : 1;
  $('fs-bar').style.width = `${Math.round(share * 100)}%`;
  $('fs-left').textContent = stats.remaining < 1 ? 'on the mark' : `${Math.round(stats.remaining).toLocaleString('en-US')} u`;
  $('fs-avoid').classList.toggle('hidden', !stats.avoiding);
  $('fs-autopilot').textContent = stats.hulls > 1 ? `AUTOPILOT · ${stats.hulls} HULLS` : 'AUTOPILOT';
}

/** The pointer over a peaceful sector: draw the course it would fly, green or red. */
function onSectorCourse(point, { aiming = false } = {}) {
  if (!game?.state || game.state.battle || !ui.sector) return;
  const verdict = courseVerdict(point);
  if (!verdict.fleet) {
    battleView?.hideCourse();
    return;
  }
  battleView?.showCourse({ fleet: verdict.fleet.id, to: verdict.to, ok: verdict.ok });
  // While a drag is setting the altitude the captain needs the numbers: where the mark is, how
  // high it is, and what the release will do.
  if (aiming) {
    const lift = Math.round(verdict.to.y ?? 0);
    const spot = `${Math.round(verdict.to.x)}, ${lift >= 0 ? '+' : ''}${lift}, ${Math.round(verdict.to.z)}`;
    setHint(verdict.ok
      ? `Course → ${spot} · release to fly it.`
      : `Course → ${spot} · ${verdict.reason}`);
  }
}

/** A click on bare space: a course to that mark in three dimensions, or the bearing to swing to. */
async function onBattleGround(point) {
  // Peacetime: with no fight on, a click in the sector lays a course for the selected fleet.
  // This is the out-of-combat half of the flight model — the hulls fly there over the turns the
  // distance costs, and the console draws them gliding rather than blinking across.
  if (game?.state && !game.state.battle) {
    if (ui.busy) return;
    const verdict = courseVerdict(point);
    if (!verdict.ok) {
      setHint(verdict.reason);
      return;
    }
    const { fleet, to } = verdict;
    ui.orders.station = [...(ui.orders.station ?? []), { fleet: fleet.id, to }];
    const turns = stationTurns(fleet.station, to);
    render();
    // The course has to reach the server, or End turn flies nothing. `sendOrders` refuses while
    // the console is busy, so the flight takes the lock only after the order is on the wire.
    const answer = await sendOrders();
    if (!stationAccepted(answer, fleet.id, to)) {
      setHint(answer?.refused?.[0] ?? 'The course was refused.');
      render();
      return;
    }
    ui.busy = true;
    try {
      // The dots stay for the whole flight, so the hulls are always seen on the line they were
      // sent down — and the autopilot flies the arena's own physics to the mark.
      battleView?.showCourse({ fleet: fleet.id, to, ok: true, locked: true });
      setHint(`Autopilot — ${fleet.ships.length} hull${fleet.ships.length === 1 ? '' : 's'} on a course to ${Math.round(to.x)}, ${Math.round(to.y ?? 0)}, ${Math.round(to.z)}.`);
      await animateFlight(ui.selected, fleet, to);
      // Hold the hulls where the flight left them while the turns are spent: the server walks
      // the fleet to the mark underneath, and a repaint in between must not show it half-way.
      battleView?.pin(fleet.id);
    } finally {
      ui.busy = false;
    }
    // The turns are spent quietly: a repaint between them would put the hulls back at the
    // server's interpolated positions, which is exactly the teleport the captain must not see.
    for (let flown = 0; flown < Math.max(1, turns); flown += 1) await endTurn(false, { quiet: true });
    battleView?.hideCourse(true);
    battleView?.unpin();
    render();
    setHint(`Course flown — ${fleet.ships.length} hull${fleet.ships.length === 1 ? "" : "s"} on the mark after ${turns} turn${turns === 1 ? "" : "s"}.`);
    return;
  }
  if (!game?.state?.battle || ui.busy) return;
  const kind = ui.skill?.kind;
  const swarm = markedHulls();
  const ship = swarm[0] ?? null;
  // A click on a body — the world or a stone — is a look at it, not a course into it: a course
  // that ends on a body is a crash, and the first thing a captain wants is to know what it is.
  const body = bodyUnder(game.state.battle.terrain, { ...point, type: 'inspection' });
  if (!kind && body) {
    const radius = Math.round(bodyRadiusOf(body.body));
    const from = ship ? Math.round(Math.hypot(point.x - ship.x, point.y - ship.y, point.z - ship.z)) : null;
    const kindName = body.world ? `${body.body.type ?? 'barren'} world` : 'asteroid';
    setHint(`${body.world ? 'The world' : 'A rock'} here — ${kindName}, radius ${radius} u${from === null ? '' : `, ${from} u from ${ship.label}`}. Fly round it: hull meets stone, not shields.`);
    return;
  }
  // The arena's lesson: a click is the pointer's work. A marked hull and a click on bare space
  // is a course — no second button to arm first (a middle drag pans the view instead).
  if (!kind && ship) {
    writeSwarm('move', point);
    return;
  }
  if (kind !== 'burn' && kind !== 'turn') {
    setHint('Click one of your hulls to mark it, then click where it should fly.');
    return;
  }
  if (!ship) {
    setHint('Click one of your ships first.');
    return;
  }
  if (kind === 'turn') {
    writeSwarm('turn', point);
    return;
  }
  writeSwarm('move', point);
}

/**
 * One mark, every marked hull. The lead hull's own displacement is what each of them flies, so the
 * swarm turns the same way and burns the same points — *"flying exactly alike"* — and the
 * formation keeps its shape instead of collapsing onto one point.
 */
async function writeSwarm(kind, point) {
  const swarm = markedHulls();
  if (!swarm.length) return;
  const marks = swarmMarks(swarm, point, BATTLE.arenaRadius);
  const orders = marks.map((mark) => (kind === 'turn'
    ? { kind: 'turn', ship: mark.id, toward: mark.to }
    : { kind: 'move', ship: mark.id, to: mark.to }));
  const lead = swarm[0];
  const cost = coursePoints(lead, marks[0].to) + (courseNeedsTurn(lead, marks[0].to) ? 1 : 0);
  const gap = Math.round(Math.hypot(marks[0].to.x - lead.x, marks[0].to.y - lead.y, marks[0].to.z - lead.z));
  setHint(kind === 'turn'
    ? `Helm written for ${orders.length} hull${orders.length === 1 ? '' : 's'} — one point buys up to 60° of swing.`
    : `Course written for ${orders.length} hull${orders.length === 1 ? '' : 's'} — ${cost} power each, ${gap} u for the lead. Commit the round to fly it.`);
  await queueOrders(orders, kind === 'turn');
}

/**
 * The captain's console: one line, typed out from the frame loop the arena types its own
 * messages from. A repaint that says the same thing does not restart the line, so a
 * battle that renders every second does not stutter its own text.
 */
const consoleLine = { full: '', shown: 0, speed: 70, raf: 0, last: 0 };

function setHint(text) {
  const line = String(text ?? '');
  if (line === consoleLine.full) return;
  consoleLine.full = line;
  consoleLine.shown = 0;
  if (!consoleLine.raf) {
    consoleLine.last = performance.now();
    consoleLine.raf = requestAnimationFrame(typeConsole);
  }
}

function typeConsole(now) {
  const dt = Math.min(0.1, (now - consoleLine.last) / 1000);
  consoleLine.last = now;
  consoleLine.shown = Math.min(consoleLine.full.length, consoleLine.shown + consoleLine.speed * dt);
  $('battle-message').textContent = consoleLine.full.slice(0, Math.floor(consoleLine.shown));
  if (consoleLine.shown < consoleLine.full.length) consoleLine.raf = requestAnimationFrame(typeConsole);
  else consoleLine.raf = 0;
}

/** Write one order into the round being planned. Nothing happens until the round is sealed. */
/**
 * Write one order into the round being planned. Nothing happens until the round is sealed.
 *
 * A swarm writes one order per marked hull: the server takes them one at a time, so this loops and
 * keeps the last refusal to say out loud. A hull that cannot take an order is skipped, and the
 * rest of the swarm still gets it.
 */
async function queueOrder(order, disarm = false) {
  return queueOrders([order], disarm);
}

/** The swarm's write: several orders, one pool, one round. */
async function queueOrders(orders, disarm = false) {
  if (!session || !game || ui.busy || !orders?.length) return;
  ui.busy = true;
  battleView?.busy(true);
  let written = 0;
  let refusal = null;
  try {
    for (const order of orders) {
      try {
        const answer = await asSeat(`/api/games/${session.id}/battle`, { method: 'POST', body: { order } });
        game = { id: answer.id, seat: answer.seat, turn: answer.turn, state: answer.state };
        written += 1;
      } catch (error) {
        refusal = error.message;
      }
    }
    if (disarm && written) {
      ui.skill = null;
      battleView?.setSkill(null);
    }
    const left = game?.state?.battle?.ap?.[game.seat] ?? 0;
    const kind = orders[0].kind;
    const verb = kind === 'fire' ? 'Shot' : kind === 'thrust' ? 'Burn' : 'Order';
    if (written) {
      setHint(`${verb} written for ${written} hull${written === 1 ? '' : 's'} — ${left} power left in this round.`);
    }
    // A shot is not a plan when nobody else is at the table: the round is sealed the moment the
    // captain fires, the server plays the rival's half and resolves it, and the hit is on screen
    // now instead of after a Commit. Hot-seat play keeps the WEGO bargain, because a second
    // human must write blind too.
    // Movement is written first and can be corrected; anything else — a shot, a brace, a burn —
    // is spent the moment it is clicked when no other human is at the table.
    const moving = new Set(['move', 'course', 'turn', 'thrust']);
    const instant = orders.some((order) => !moving.has(order?.kind));
    const otherHuman = game?.state?.seats?.some((seat) => seat.human && seat.alive && seat.id !== game.seat);
    if (instant && written && !otherHuman && !game?.state?.battle?.ready?.[game.seat]) {
      try {
        const answer = await asSeat(`/api/games/${session.id}/battle`, { method: 'POST', body: { commit: true } });
        game = { id: answer.id, seat: answer.seat, turn: answer.turn, state: answer.state };
        const round = answer.battle ?? answer.state?.battle;
        const lines = (round?.log ?? []).slice(-2).map((entry) => entry.text).join(' ');
        if (lines) setHint(`Sealed and resolved — ${lines}`);
      } catch (error) {
        note(error.message, 'warn');
      }
    }
    if (refusal && !written) setHint(refusal);
    else if (refusal) note(refusal, 'warn');
    render();
  } finally {
    ui.busy = false;
    battleView?.busy(false);
  }
}

/** Throw the whole written round away — free, because nothing has happened yet. */
async function clearRound() {
  if (!session || !game || ui.busy) return;
  ui.busy = true;
  try {
    const answer = await asSeat(`/api/games/${session.id}/battle`, { method: 'POST', body: { clear: true } });
    game = { id: answer.id, seat: answer.seat, turn: answer.turn, state: answer.state };
    ui.skill = null;
    battleView?.setSkill(null);
    setHint('Round cleared — nothing was spent.');
    render();
  } catch (error) {
    note(error.message, 'warn');
  } finally {
    ui.busy = false;
  }
}

/** Seal the round. The rival sealed its own the moment the round opened, so this plays it out. */
async function commitRound() {
  if (!session || !game || ui.busy) return;
  ui.busy = true;
  battleView?.busy(true);
  try {
    const answer = await asSeat(`/api/games/${session.id}/battle`, { method: 'POST', body: { commit: true } });
    game = { id: answer.id, seat: answer.seat, turn: answer.turn, state: answer.state };
    ui.skill = null;
    battleView?.setSkill(null);
    const frames = answer.battle?.frames ?? game.state.battle?.frames ?? [];
    if (frames.length && battleView) {
      setHint(`Round resolved — ${frames.length} ticks.`);
      await battleView.playFrames(frames);
    }
    if (!game.state.battle) setHint('The fight is over.');
    render();
  } catch (error) {
    setHint(error.message);
    note(error.message, 'warn');
  } finally {
    ui.busy = false;
    battleView?.busy(false);
  }
}

/* ------------------------------------------------------------- battle HUD -- */
/* The Battleships interface, ported. The four faces are a ring of quadrants that turns
   so the face bearing the next shot sits under the marker at the top; the four parts are
   tiles. Nothing here decides anything: it reads the ships the server sent and writes the
   same `ui` state a click on the map writes. */

const SVG_NS = 'http://www.w3.org/2000/svg';
/** The four quadrants, in degrees clockwise from +X with the bow pointing up. */
const SHIELD_ARC = Object.freeze({
  fore: Object.freeze([-135, -45]),
  starboard: Object.freeze([-45, 45]),
  aft: Object.freeze([45, 135]),
  port: Object.freeze([135, 225]),
});
/** The swing that brings a face's quadrant under the marker at the top of the ring. */
const SHIELD_TURN = Object.freeze({ fore: 0, starboard: -90, aft: 180, port: 90 });
const RING = Object.freeze({ centre: 90, outer: 64, inner: 44, gap: 4, box: '0 0 180 180' });
/** Charge → colour. Cyan is a wall, amber a half face, red a hole. The target's ring
 *  reads the same steps off a red palette, the way the arena's does. */
const SHIELD_INK = Object.freeze({ full: '#5ad7ff', half: '#ffd166', low: '#ff9f68', gone: '#ff6b6b' });
const TARGET_SHIELD_INK = Object.freeze({ full: '#ff8a94', half: '#ff5d6c', low: '#c8142c', gone: '#4a0c16' });
const shieldRings = { player: null, enemy: null };
const contactRows = new Map();

function svgEl(tag, attributes = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
}

function ringPoint(radius, degrees) {
  const angle = (degrees * Math.PI) / 180;
  return [RING.centre + radius * Math.cos(angle), RING.centre + radius * Math.sin(angle)];
}

function ringArcPath([from, to]) {
  const [ox1, oy1] = ringPoint(RING.outer, from + RING.gap);
  const [ox2, oy2] = ringPoint(RING.outer, to - RING.gap);
  const [ix2, iy2] = ringPoint(RING.inner, to - RING.gap);
  const [ix1, iy1] = ringPoint(RING.inner, from + RING.gap);
  const f = (n) => n.toFixed(2);
  return `M ${f(ox1)} ${f(oy1)} A ${RING.outer} ${RING.outer} 0 0 1 ${f(ox2)} ${f(oy2)} `
    + `L ${f(ix2)} ${f(iy2)} A ${RING.inner} ${RING.inner} 0 0 0 ${f(ix1)} ${f(iy1)} Z`;
}

/**
 * The ring for a card: the hull seen from above inside four quadrant arcs, one per
 * generator. The captain's arcs are the Route power picker; the target's are a chart.
 */
function buildShieldRing(container, who) {
  const mine = who === 'player';
  const svg = svgEl('svg', {
    viewBox: RING.box,
    class: 'shield-ring',
    role: 'img',
    'aria-label': mine ? 'Your four shield faces' : 'The target’s four shield faces',
  });
  // Fixed marker: the top of the card is where the hull under the guns is.
  svg.append(svgEl('polygon', { class: 'bearing', points: '90,3 84.5,13 95.5,13' }));
  const turn = svgEl('g', { class: 'ring-rot' });
  const arcs = {};
  for (const face of SHIELD_FACES) {
    const arc = svgEl('g', { class: 'arc', 'data-face': face });
    arc.append(svgEl('path', { d: ringArcPath(SHIELD_ARC[face]) }));
    const [tx, ty] = ringPoint((RING.outer + RING.inner) / 2,
      (SHIELD_ARC[face][0] + SHIELD_ARC[face][1]) / 2);
    const value = svgEl('text', { class: 'value', x: tx.toFixed(1), y: ty.toFixed(1) });
    value.textContent = '0';
    arc.append(value);
    if (mine) {
      arc.setAttribute('role', 'button');
      arc.setAttribute('tabindex', '0');
      arc.addEventListener('click', () => pickFace(face));
      arc.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        event.preventDefault();
        pickFace(face);
      });
    }
    turn.append(arc);
    arcs[face] = { arc, value };
  }
  // A top-down hull glyph, bow up: a picture, not a model.
  turn.append(svgEl('polygon', {
    class: 'hull',
    points: '90,50 96,68 106,80 98,83 95,112 85,112 82,83 74,80 84,68',
  }));
  svg.append(turn);
  container.replaceChildren(svg);
  const note = document.createElement('div');
  note.className = 'shield-note';
  note.setAttribute('role', 'status');
  note.setAttribute('aria-live', 'polite');
  container.append(note);
  const ring = { svg, turn, arcs, note };
  shieldRings[who] = ring;
  return ring;
}

function paintShieldRing(who, ship, bearing) {
  const container = $(who === 'player' ? 'shields-player' : 'shields-enemy');
  const ring = shieldRings[who] ?? buildShieldRing(container, who);
  const ink = who === 'player' ? SHIELD_INK : TARGET_SHIELD_INK;
  const turn = bearing && SHIELD_TURN[bearing] !== undefined ? SHIELD_TURN[bearing] : 0;
  ring.turn.setAttribute('transform', `rotate(${turn} ${RING.centre} ${RING.centre})`);
  ring.svg.style.opacity = ship ? '' : '0.32';
  for (const face of SHIELD_FACES) {
    const entry = ship?.faces?.[face] ?? { value: 0, bank: 1 };
    const value = Math.max(0, Math.round(Number(entry.value) || 0));
    const bank = Math.max(1, Math.round(Number(entry.bank) || 1));
    const share = value / bank;
    const colour = value <= 0 ? ink.gone : share >= 0.6 ? ink.full : share >= 0.3 ? ink.half : ink.low;
    const { arc, value: text } = ring.arcs[face];
    const path = arc.querySelector('path');
    path.style.fill = `${colour}${value <= 0 ? '1f' : '3d'}`;
    path.style.stroke = value > bank ? ink.half : colour;
    text.textContent = String(value);
    // The ring turns; the numbers stay legible by turning back on their own anchor.
    text.setAttribute('transform', turn
      ? `rotate(${-turn} ${text.getAttribute('x')} ${text.getAttribute('y')})`
      : '');
    arc.classList.toggle('down', value <= 0);
    arc.classList.toggle('over', value > bank);
    arc.classList.toggle('bearing', face === bearing);
    arc.setAttribute('aria-label', `${FACE_LABELS[face]} shield ${value} of ${bank}`
      + `${face === bearing ? ', bearing' : ''}${who === 'player' ? ' — route power here' : ''}`);
  }
  ring.note.textContent = ship && bearing ? `${FACE_LABELS[bearing]} face bears` : '';
}

/** The four parts of the hull under the guns: a click aims the next shot. */
function renderAimTiles(target) {
  const panel = $('aim-tiles');
  for (const button of panel.querySelectorAll('button[data-part]')) {
    const part = button.dataset.part;
    const entry = target?.parts?.[part] ?? null;
    const pool = part === 'hull' ? (target ? hullOf(target) : 0) : Math.max(0, Math.round(Number(entry?.value) || 0));
    const max = part === 'hull' ? (target ? maxHullOf(target) : 0) : Math.max(0, Math.round(Number(entry?.max) || 0));
    button.innerHTML = `${PART_LABELS[part].toLowerCase()}<b>${pool}/${max}</b>`;
    button.disabled = !target;
    button.setAttribute('aria-pressed', ui.part === part ? 'true' : 'false');
    button.classList.toggle('gone', Boolean(target) && pool <= 0);
    button.classList.toggle('hit', Boolean(target) && pool > 0 && pool / Math.max(1, max) < 0.5);
  }
}

/** The captain's own four parts: which one Damage control will patch. */
function renderCrewTiles(chosen) {
  const panel = $('crew-tiles');
  for (const button of panel.querySelectorAll('button[data-part]')) {
    const part = button.dataset.part;
    const entry = chosen?.parts?.[part] ?? null;
    const pool = Math.max(0, Math.round(Number(entry?.value) || 0));
    const max = Math.max(0, Math.round(Number(entry?.max) || 0));
    button.innerHTML = `${PART_LABELS[part].toLowerCase()}<b>${pool}/${max}</b>`;
    button.disabled = !chosen;
    button.setAttribute('aria-pressed', ui.repairPart === part ? 'true' : 'false');
    button.classList.toggle('gone', Boolean(chosen) && pool <= 0);
  }
}

function renderCards(chosen, target) {
  const setBar = (prefix, ship) => {
    const hp = hullOf(ship ?? {});
    const max = maxHullOf(ship ?? {});
    const ratio = Math.max(0, Math.min(1, hp / max));
    $(`hp-${prefix}-text`).textContent = String(hp);
    $(`hp-${prefix}-max`).textContent = String(max);
    const fill = $(`hp-${prefix}`);
    fill.style.width = `${ratio * 100}%`;
    fill.className = `fill ${ratio <= 0.2 ? 'crit' : ratio <= 0.5 ? 'warn' : ''}`.trim();
  };
  setBar('player', chosen);
  setBar('enemy', target);

  $('player-name').textContent = chosen ? chosen.label : 'No hull';
  $('player-meta').textContent = chosen ? `armor ${chosen.armor} · rank ${chosen.rank}` : '—';
  $('enemy-name').textContent = target ? target.label : 'No target';
  const gap = target && chosen
    ? Math.round(Math.hypot(target.x - chosen.x, target.y - chosen.y, target.z - chosen.z))
    : null;
  $('enemy-meta').textContent = target ? (gap === null ? 'in the fight' : `${gap} u`) : '—';

  renderAimTiles(target);
  renderCrewTiles(chosen);
  // The ring turns with the geometry, not with a guess: the face that `bearingFace`
  // names is the face brought under the marker.
  paintShieldRing('player', chosen, chosen && target ? bearingFace(chosen, target) : null);
  paintShieldRing('enemy', target, target && chosen ? bearingFace(target, chosen) : null);
}

/** Every rival hull in the fight, one row each; a click marks it or fires at it. */
function renderContacts(battle, seat, chosen, target) {
  const panel = $('contacts');
  const foes = battle.ships.filter((ship) => ship.seat !== seat);
  const keep = new Set();
  for (const ship of foes) {
    keep.add(ship.id);
    let row = contactRows.get(ship.id);
    if (!row) {
      row = document.createElement('button');
      row.type = 'button';
      row.className = 'contact';
      row.innerHTML = '<span class="where"></span><span class="dist"></span><span class="hp"><i></i></span>';
      row.addEventListener('click', () => chooseTarget(ship.id));
      panel.append(row);
      contactRows.set(ship.id, row);
    }
    const dead = hullOf(ship) <= 0;
    const gap = chosen ? Math.round(Math.hypot(ship.x - chosen.x, ship.y - chosen.y, ship.z - chosen.z)) : null;
    row.dataset.target = ship.id === target?.id ? 'yes' : 'no';
    row.dataset.dead = dead ? 'yes' : 'no';
    row.disabled = dead;
    row.querySelector('.where').textContent = `ENEMY · ${ship.label}`;
    row.querySelector('.dist').textContent = gap === null ? '—' : `${gap} u`;
    row.querySelector('.hp i').style.width = `${Math.max(0, Math.min(1, hullOf(ship) / maxHullOf(ship))) * 100}%`;
    row.setAttribute('aria-label', `${ship.label}, ${dead ? 'destroyed' : `${hullOf(ship)} hull`}`);
  }
  for (const [id, row] of contactRows) {
    if (keep.has(id)) continue;
    row.remove();
    contactRows.delete(id);
  }
}

/** The hull under the guns: the marked one while it lives, else the nearest living foe. */
function targetOf(battle, seat, chosen) {
  const foes = battle.ships.filter((ship) => ship.seat !== seat && hullOf(ship) > 0);
  if (!foes.length) return null;
  const marked = foes.find((ship) => ship.id === ui.target);
  if (marked) return marked;
  if (!chosen) return foes[0];
  return foes
    .slice()
    .sort((a, b) => Math.hypot(a.x - chosen.x, a.y - chosen.y, a.z - chosen.z)
      - Math.hypot(b.x - chosen.x, b.y - chosen.y, b.z - chosen.z))[0];
}

/** A contact row and a hull on the map are one act: mark the target, or shoot it when a gun is up. */
function chooseTarget(shipId) {
  const battle = game?.state?.battle;
  if (!battle || ui.busy) return;
  const ship = battle.ships.find((entry) => entry.id === shipId);
  if (!ship || hullOf(ship) <= 0) return;
  ui.target = shipId;
  // The target is a selected hull as well: frame it with the hull whose card is being read,
  // so a contact row or a click on the map brings the fight into view.
  const chosen = battle.ships.find((entry) => entry.id === ui.ship);
  battleView?.focus([chosen?.id, shipId].filter(Boolean));
  if (ui.skill?.kind === 'fire') {
    const swarm = markedHulls();
    if (swarm.length) {
      // The swarm's broadside: every marked hull that has the gun and the reach fires it. A hull
      // out of reach is skipped rather than cancelling the whole volley.
      const orders = swarm.map((hull) => ({
        kind: 'fire', ship: hull.id, weapon: ui.skill.weapon, target: shipId, part: ui.part,
      }));
      setHint(`Volley: ${orders.length} hull${orders.length === 1 ? '' : 's'} firing at ${ship.label}.`);
      queueOrders(orders, true);
      return;
    }
  }
  const gap = chosen ? Math.round(Math.hypot(ship.x - chosen.x, ship.y - chosen.y, ship.z - chosen.z)) : 0;
  setHint(`Target marked — ${ship.label}, ${gap} u. Aim at a part on its card, then arm a gun.`);
  renderBattle();
}

/** The bracket follows the camera and the replay: a DOM overlay, updated per frame. */
function updateTargetMarker() {
  const marker = $('target-marker');
  const battle = game?.state?.battle;
  const target = battle?.ships.find((ship) => ship.id === ui.target);
  if (!battle || !battleView || !target || hullOf(target) <= 0) {
    marker.classList.remove('on');
    return;
  }
  const screen = battleView.screenOf(target.id);
  const stage = $('battle-stage');
  if (!screen || screen.behind || !stage.clientWidth) {
    marker.classList.remove('on');
    return;
  }
  const x = Math.max(22, Math.min(stage.clientWidth - 22, screen.x));
  const y = Math.max(26, Math.min(stage.clientHeight - 26, screen.y));
  marker.style.left = `${Math.round(x)}px`;
  marker.style.top = `${Math.round(y)}px`;
  marker.classList.toggle('off', Math.round(x) !== Math.round(screen.x) || Math.round(y) !== Math.round(screen.y));
  marker.classList.add('on');
  const chosen = battle.ships.find((ship) => ship.id === ui.ship)
    ?? battle.ships.find((ship) => ship.seat === game.seat);
  $('target-range').textContent = chosen
    ? `${Math.round(Math.hypot(target.x - chosen.x, target.y - chosen.y, target.z - chosen.z))} u`
    : '';
}

/**
 * Draw the overlay. With a battle it is the fight; without one it is the sector the
 * captain clicked — the same map, the same ships, no skills to spend.
 */
function renderBattle() {
  const state = game?.state;
  const battle = state?.battle ?? null;
  const sector = !battle && ui.sector && ui.selected ? sectorScene(state, ui.selected) : null;
  const overlay = $('battle');

  // A new fight opens with a clean sheet: the last fight's hull ids, marked swarm and armed
  // skill mean nothing here.
  if (battle && battle.id !== lastBattleId) {
    lastBattleId = battle.id;
    ui.ship = null;
    ui.marked = [];
    ui.target = null;
    ui.skill = null;
  }

  if (!battle && !sector) {
    overlay.classList.add('hidden');
    $('target-marker').classList.remove('on');
    $('hint').classList.remove('hidden');
    return;
  }
  // The hint line belongs to the map, not to the overlay.
  $('hint').classList.add('hidden');
  overlay.classList.remove('hidden');
  overlay.classList.toggle('fullscreen', Boolean(battle));
  // A sector is a look at a world, so the fight's instruments have nothing to say.
  overlay.classList.toggle('sector', !battle);
  $('battle-kind').textContent = battle ? 'BATTLE' : 'SECTOR';
  const scene = battle ?? sector;
  const seat = game.seat;

  // The arena's in-bank veil: a hull inside a gas bank is hidden from everyone, and the glass
  // says so. It is a rule, not decoration — while this is on, nothing on this board can see.
  const terrain = battle?.terrain ?? sector?.terrain ?? null;
  const swallowed = (scene.ships ?? [])
    .some((ship) => ship.seat === seat && hullOf(ship) > 0 && insideNebula(terrain, ship, shipRadiusOf(ship)));
  $('battle-stage').classList.toggle('in-bank', swallowed);
  $('bank-cover').classList.toggle('hidden', !swallowed);

  $('battle-system').textContent = `${scene.systemName ?? scene.name ?? '—'}${battle ? '' : ' · sector'}`;
  $('battle-round').textContent = battle ? String(battle.round) : '—';
  const ap = battle ? battle.ap?.[seat] ?? 0 : 0;
  $('battle-ap').textContent = battle ? String(ap) : '—';
  $('ap-pips').innerHTML = Array.from({ length: battle ? 6 : 0 }, (_, index) => `<i class="${index < ap ? 'on' : ''}"></i>`).join('');
  const sealed = Boolean(battle?.ready?.[seat]);
  // Alternating turns: the cell names whose phase it is, not a shared round.
  $('battle-active').textContent = battle ? (sealed ? 'sealed — the rival flies' : battle.upNow === game.seat ? 'your phase' : "the rival own phase") : 'Nobody';
  $('battle-pass').disabled = !battle || sealed;
  $('battle-pass').textContent = sealed ? 'Sealed' : 'End phase';
  $('battle-clear').disabled = !battle || sealed || !battlePlanOf(battle, seat).orders.length;
  $('battle-close').classList.toggle('hidden', Boolean(battle));

  const view = ensureBattleView();
  const world = scene.world ?? (battle ? { type: state.systems.find((s) => s.id === battle.system)?.type ?? 'barren', radius: 280 * SECTOR_SCALE, y: -520 * SECTOR_SCALE } : null);
  view.setBattle({ ...scene, kind: battle ? 'battle' : 'sector', world, hullScale: battle ? 5.9 : scene.hullScale ?? 1, seats: scene.seats ?? [], active: battle?.active ?? null, ap: battle?.ap ?? {} }, seat);
  // The economy is painted only in a sector, never over a fight: the station, its modules, the
  // field rings, the rigs and the scoops all sit at the positions the rules give them.
  const shown = !battle && ui.selected ? state.systems.find((entry) => entry.id === ui.selected) : null;
  view.economy(shown ? economyPayload(shown) : {});
  view.setSkill(battle ? ui.skill : null);
  view.select(ui.marked?.length ? ui.marked : ui.ship);

  // Skills: the whole pool, with a cost and a reason when it cannot be used.
  const skills = $('battle-skills');
  if (!battle) {
    skills.innerHTML = '<div class="skill-note">No enemy here. Pick a fleet and fly it into a rival world to start a fight — then this view becomes the battle.</div>';
    $('battle-log').innerHTML = '';
    // The standing instruction is teaching, not feedback: it goes up once when the sector opens
    // and never again, or every "Course laid" the captain earns would be wiped by the next paint.
    if (!ui.sectorHint) {
      setHint('Middle-drag to pan · right-drag to orbit · wheel to zoom. Click a hull, or drag a box over several (hold Shift once hulls are marked), then click where it should fly — Shift+wheel or PgUp/PgDn lifts the mark out of the plane, and arrows + Enter steer in 3D. Click the world to open its surface, or dive at it until it fills the screen; pull all the way out to return to the galaxy.');
      ui.sectorHint = true;
    }
    return;
  }
  const myShips = battle.ships.filter((ship) => ship.seat === seat && hullOf(ship) > 0);
  const chosen = myShips.find((ship) => ship.id === ui.ship) ?? myShips[0]
    ?? battle.ships.find((ship) => ship.seat === seat);
  const armed = ui.skill?.kind ?? null;
  const mine = !sealed;
  const plan = battlePlanOf(battle, seat);
  const queued = plan.orders;
  // The two cards and the contact list are the arena's own instruments, and the target
  // bracket rides the map's frame loop from `updateTargetMarker`.
  const target = targetOf(battle, seat, chosen);
  if (target) ui.target = target.id;
  renderCards(chosen, target);
  renderContacts(battle, seat, chosen, target);

  // The hull's own gun book, each with its clock: a gun that is reloading says so, and a
  // hull with no guns left says that instead.
  const gunsLeft = (chosen?.parts?.weapons?.value ?? 0) > 0;
  const firedThisRound = new Set(queued.filter((order) => order.kind === 'fire').map((order) => `${order.ship}:${order.weapon}`));
  const guns = (chosen?.guns ?? []).map((key) => {
    const gun = WEAPONS[key];
    if (!gun) return '';
    const ready = gunReady(chosen, key);
    const cooling = chosen.cooldowns?.[key] ?? 0;
    const spent = firedThisRound.has(`${chosen?.id}:${key}`);
    const reachable = !target || gunReaches(chosen, target, gun);
    // The mount decides the bearing: a fore gun needs the target ahead, a broadside needs a flank.
    const arc = mountOf(key);
    const bearing = !target || bearsOn(chosen, key, leadPoint(chosen, target, gun));
    const off = !ready || ap < gun.ap || !mine || spent || !reachable || !bearing;
    const active = armed === 'fire' && ui.skill?.weapon === key ? ' active' : '';
    const note = !gunsLeft
      ? 'the guns are destroyed'
      : !reachable
        ? `out of range — reach ${gun.reach} u`
        : !bearing
          ? `off the arc — ${ARC_LABELS[arc]}; bring the hull round`
          : spent
            ? 'in this round’s plan'
            : ready
              ? `${ARC_LABELS[arc]} · dmg ${gun.damage} · ${gun.acc} % · reach ${gun.reach} u · lands tick ${gun.lead}`
              : `reload ${cooling} round${cooling === 1 ? '' : 's'}`;
    return `<button class="skill${active}" data-gun="${key}" title="${gun.use}" ${off ? 'disabled' : ''}>
      <b>${gun.label}</b><em>${gun.ap ? `${gun.ap} power` : 'free'}${gun.drain ? ` · drain ${gun.drain}` : ''}${gun.pierce ? ` · pierce ${gun.pierce}` : ''}</em>
      <span>${note}</span></button>`;
  }).join('');

  const helm = `
    <button class="skill${armed === 'burn' ? ' active' : ''}" data-skill="burn" ${mine ? '' : 'disabled'}>
      <b>Course</b><em>1 power</em><span>Middle-press a hull, hold and drag its mark on the reference plane; hold Shift and drag up or down to set its altitude. The drive burns as far as the power buys, and the nose arcs at its class's turn radius.</span></button>
    <button class="skill${armed === 'turn' ? ' active' : ''}" data-skill="turn" ${mine ? '' : 'disabled'}>
      <b>Turn</b><em>1 power</em><span>Come about — the face that bears is the face that gets hit.</span></button>`;

  const verbs = Object.values(VERBS).map((verb) => {
    const cooling = chosen?.verbs?.[verb.id] ?? 0;
    const written = queued.some((order) => order.kind === verb.id && order.ship === chosen?.id);
    const off = !mine || ap < verb.ap || cooling > 0 || written;
    return `<button class="skill${armed === verb.id ? ' active' : ''}" data-verb="${verb.id}" title="${verb.use}" ${off ? 'disabled' : ''}>
      <b>${verb.label}</b><em>${verb.ap} power${cooling > 0 ? ` · ${cooling} left` : written ? ' · planned' : ''}</em><span>${verb.desc}</span></button>`;
  }).join('');

  const report = chosen
    ? PART_KEYS.map((part) => `${PART_LABELS[part].toLowerCase()} ${Math.round(chosen.parts?.[part]?.value ?? 0)}/${Math.round(chosen.parts?.[part]?.max ?? 0)}`).join(' · ')
    : '';

  const written = queued.length
    ? queued.map((order) => {
      const ship = battle.ships.find((entry) => entry.id === order.ship);
      if (order.kind === 'fire') return `${ship?.label} fires ${WEAPONS[order.weapon]?.label}`;
      if (order.kind === 'thrust') return `${ship?.label} burns ×${order.points}`;
    if (order.kind === 'move') return `${ship?.label} → ${Math.round(Math.hypot((order.to?.x ?? 0) - (ship?.x ?? 0), (order.to?.y ?? 0) - (ship?.y ?? 0), (order.to?.z ?? 0) - (ship?.z ?? 0)))} u`;
      if (order.kind === 'turn') return `${ship?.label} comes about`;
      return `${ship?.label} ${order.kind}`;
    }).join(' · ')
    : 'nothing written yet';

  const panel = `
    <div class="bgroup"><label>GUNS — ${chosen ? chosen.label : 'no hull'}</label><div class="brow">${guns || '<span class="skill-note">No hull to command.</span>'}</div></div>
    <div class="bgroup"><label>HELM</label><div class="brow">${helm}</div></div>
    <div class="bgroup"><label>VERBS</label><div class="brow">${verbs}</div></div>
    <div class="bcard">
      <div class="bcard-head">${chosen
        ? `${chosen.label} · ${hullOf(chosen)}/${maxHullOf(chosen)} hull · armor ${chosen.armor} · rank ${chosen.rank} · nose ${Math.round((((chosen.yaw ?? 0) * 180) / Math.PI + 360) % 360)}° ${Math.abs(Math.round(((chosen.pitch ?? 0) * 180) / Math.PI))}° ${(chosen.pitch ?? 0) >= 0 ? 'up' : 'down'} · turn ${Math.round((turnBudgetOf(chosen) * 180) / Math.PI)}°/round`
        : 'no hull to command'}</div>
      <div class="bcard-foot">${report}</div>
      <div class="bcard-foot">ROUND ${battle.round} · ${written}</div>
      ${ui.marked.length > 1
        ? `<div class="bcard-foot swarm">SWARM · ${ui.marked.length} hulls fly alike — mark one hull to give it its own orders</div>`
        : ''}
      <div class="bcard-foot">${sealed ? 'round sealed — waiting for the replay' : armed ? `${armed === 'fire' ? WEAPONS[ui.skill.weapon]?.label : armed} armed` : 'pick a skill'} · Esc puts it away</div>
    </div>`;

  // Rebuild the panel only when its own markup changed: a repaint must not replace the control
  // under the pointer (the Battleships lesson, ADR-0089).
  if (panel !== lastSkillPanel) {
    lastSkillPanel = panel;
    skills.innerHTML = panel;
    for (const button of skills.querySelectorAll('[data-gun]')) {
    button.addEventListener('click', () => armGun(button.dataset.gun));
  }
  for (const button of skills.querySelectorAll('[data-skill]')) {
    button.addEventListener('click', () => armSkill(button.dataset.skill));
  }
  for (const button of skills.querySelectorAll('[data-verb]')) {
    button.addEventListener('click', () => armVerb(button.dataset.verb));
  }
  }

  $('battle-log').innerHTML = (battle.log ?? []).slice(-7).reverse().map((line) => `<div>${line.round}. ${line.text}</div>`).join('');
  if (!ui.ship) {
    const first = myShips[0];
    if (first) {
      ui.ship = first.id;
      ui.marked = [first.id];
      view.select(first.id);
    }
  }
  if (!ui.battleIntro) {
    setHint('WEGO: write the round, then commit. Both sides move at once — the replay shows what happened.');
    ui.battleIntro = true;
  }
}

/** Arm a gun: the click that follows writes a shot at a target, and the timer says when it lands. */
function armGun(weapon) {
  const battle = game?.state?.battle;
  if (!battle || battle.ready?.[game.seat]) return;
  if (!ui.ship) {
    setHint('Click one of your ships first.');
    return;
  }
  const same = ui.skill?.kind === 'fire' && ui.skill.weapon === weapon;
  ui.skill = same ? null : { kind: 'fire', weapon };
  battleView?.setSkill(ui.skill);
  const gun = WEAPONS[weapon];
  setHint(same
    ? 'Gun stowed.'
    : `${gun.label} armed — click an enemy. It lands on tick ${gun.lead}; aiming at its ${PART_LABELS[ui.part].toLowerCase()}.`);
  renderBattle();
}

/** The helm: burn or turn, then a click on the map. */
function armSkill(kind) {
  const battle = game?.state?.battle;
  if (!battle || battle.ready?.[game.seat]) return;
  if ((kind === 'burn' || kind === 'turn') && !ui.ship) {
    setHint('Click one of your ships first.');
    return;
  }
  const same = ui.skill?.kind === kind;
  ui.skill = same ? null : { kind };
  battleView?.setSkill(ui.skill);
  setHint(same
    ? 'Stowed.'
    : kind === 'turn'
      ? 'Turn armed — click the bearing you want the nose to swing to (1 power).'
      : 'Course armed — middle-press a hull, hold and drag its mark on the reference plane; hold Shift and drag up/down to set its altitude. Drag farther for more thrust; the hull arcs toward it at its class turn radius.');
  renderBattle();
}

/** The verbs are written into the round, not fired off: the round resolves as a whole. */
function armVerb(id) {
  const battle = game?.state?.battle;
  if (!battle || battle.ready?.[game.seat]) return;
  if (!ui.ship) {
    setHint('Click one of your ships first.');
    return;
  }
  if (id === 'route') {
    const same = ui.skill?.kind === 'route';
    ui.skill = same ? null : { kind: 'route' };
    battleView?.setSkill(ui.skill);
    setHint(same ? 'Stowed.' : 'Route power armed — click the face to pour charge into.');
    renderBattle();
    return;
  }
  // A verb is a swarm order too: every marked hull braces, evades, boosts or repairs the same part.
  const swarm = markedHulls();
  const orders = swarm.map((hull) => (id === 'repair'
    ? { kind: id, ship: hull.id, part: ui.repairPart }
    : { kind: id, ship: hull.id }));
  if (orders.length > 1) setHint(`${id === 'repair' ? 'Damage control' : id[0].toUpperCase() + id.slice(1)} for ${orders.length} hulls.`);
  queueOrders(orders, true);
}

/** A face click either routes power into it or remembers it as the face to watch. */
function pickFace(face) {
  ui.face = face;
  const battle = game?.state?.battle;
  if (ui.skill?.kind === 'route' && !battle?.ready?.[game.seat] && ui.ship) {
    const swarm = markedHulls();
    queueOrders(swarm.map((hull) => ({ kind: 'route', ship: hull.id, face })), true);
    return;
  }
  renderBattle();
}
/** How big a world is drawn in its own sector; the ships orbit outside it. */

/** The ships in a system, laid out in a ring around the world; rivals show hulls, not manifests. */
function sectorScene(state, systemId) {
  const system = state.systems.find((entry) => entry.id === systemId);
  if (!system) return null;
  // The sector is the world the galaxy put here, with its own belt and gas banks — the same
  // battlefield a fight in this system would be fought over.
  const terrain = terrainOf(system);
  const worldRadius = terrain.planet.radius;
  const here = state.fleets.filter((fleet) => fleet.system === systemId);
  const ships = [];
  let slot = 0;
  for (const [fleetIndex, fleet] of here.entries()) {
    const mine = fleet.seat === game.seat;
    const list = mine ? fleet.ships : Array.from({ length: fleet.hulls ?? 0 }, () => ({ type: 'corvette', hp: 20 }));
    // Out of combat a fleet sits where it was sent, and glides there over the turns its
    // course costs — the same flight model as a fight, with nothing to shoot at the end.
    const course = fleet.stationMove;
    const berth = fleet.station ?? (course ? { x: course.to.x, y: course.to.y ?? 0, z: course.to.z } : null);
    const flown = course ? 1 - (course.left ?? 0) / Math.max(1, course.total ?? 1) : 1;
    // A formation faces **one way**: every hull of a fleet wears the fleet's own heading — along
    // its course while it is still flying, otherwise in toward the world it is watching — and the
    // heading is taken from the *fleet's* mark, never from a hull's own berth, or the squadron
    // reads as a scattering instead of an order of battle (the owner, 2026-12-01: "all of the
    // ships in formation should face the same direction, you can see how they are positioned in
    // battleships").
    const fleetAngle = (fleetIndex / Math.max(1, here.length)) * Math.PI * 2 + fleet.seat;
    const watchRadius = worldRadius * 1.35;
    const ringAnchor = { x: Math.cos(fleetAngle) * watchRadius, z: Math.sin(fleetAngle) * watchRadius };
    const fleetYaw = formationYaw({ station: fleet.station, course, ring: ringAnchor });
    for (const [index, ship] of list.entries()) {
      const seat = fleet.seat;
      const angle = (slot / Math.max(1, here.length * 2)) * Math.PI * 2 + seat;
      const radius = worldRadius * 1.35 + (slot % 3) * 70 * SECTOR_SCALE;
      const ringX = Math.round(Math.cos(angle) * radius);
      // A hull orbits a world, it does not float on it: the berths sit on a shell, at heights a
      // third of the world's radius apart, so a sector reads as three-dimensional at a glance.
      const ringY = Math.round(((slot % 5) - 2) * 0.28 * worldRadius + ((seat % 3) - 1) * 0.08 * worldRadius);
      const ringZ = Math.round(Math.sin(angle) * radius);
      // A squadron is not a point: every hull keeps a berth of its own around the fleet's mark, or
      // a fleet that has been sent somewhere draws its hulls on top of each other and the second
      // one reads as missing. The ring has to scale with the hulls in it — a destroyer is six
      // times a fighter's length, and a ring sized for fighters buries a squadron of capitals.
      const ring = Math.max(1, list.length);
      const phi = (index / ring) * Math.PI * 2 + seat;
      const biggest = list.reduce((size, hull) => Math.max(size, hullLengthOf(hull.type)), 0);
      const spread = list.length > 1 ? Math.max(45 * SECTOR_SCALE, Math.round(biggest * 0.55)) : 0;
      const offX = Math.round(Math.cos(phi) * spread);
      const offZ = Math.round(Math.sin(phi) * spread);
      const offY = Math.round(((index % 3) - 1) * spread * 0.35);
      const x = (berth ? Math.round(ringX + (berth.x - ringX) * flown) : ringX) + offX;
      const y = (berth ? Math.round(ringY + ((berth.y ?? 0) - ringY) * flown) : ringY) + offY;
      const z = (berth ? Math.round(ringZ + (berth.z - ringZ) * flown) : ringZ) + offZ;
      // A hull's id is its fleet's own index, not its place in the whole system's berth list: the
      // view, the marking and the flight all name a hull by this, so it must not shift when
      // another fleet arrives or leaves the sector.
      ships.push(dressHull(ship.type, {
        id: `${fleet.id}-${index}`,
        seat,
        x, y, z,
        // The whole formation wears the fleet's bearing: one heading, every hull.
        yaw: fleetYaw,
        hull: ship.hp ?? null,
      }));
      slot += 1;
    }
  }
  // A colony's batteries stand in orbit too: the sector shows what it would cost to come here.
  if (system.colony) {
    ships.push(dressHull('militia', {
      id: `${system.id}-batteries`,
      seat: system.owner ?? -1,
      x: Math.round(-worldRadius * 1.25),
      y: 120 * SECTOR_SCALE,
      z: 0,
      hull: militiaOf(system),
    }));
  }
  return {
    system: systemId,
    systemName: system.name,
    name: system.name,
    kind: 'sector',
    // A sector is a close look at a world, so the world is the biggest thing on screen and
    // the hulls are drawn small against it. A battle keeps the hulls at full size.
    world: { type: terrain.planet.type, radius: worldRadius, y: 0 },
    // How far from the middle a course may lie: the sector's own rim, so the shot frames the whole
    // board the captain can actually fly across. `frame` is what the shot opens on: the world, and
    // the inner edge of the belt beyond it — the fields start half-way to the sun, so a shot tight
    // on the world would open on empty space.
    board: STATION_MAX,
    frame: Math.round(BATTLE.arenaRadius * SECTOR.star.distance * SECTOR.beltFloorShare * 0.78),
    terrain,
    hullScale: 1.34,
    ships,
    seats: [],
    log: [],
  };
}

$('battle-pass').addEventListener('click', commitRound);
$('battle-clear').addEventListener('click', clearRound);
$('battle-close').addEventListener('click', () => {
  ui.sector = false;
  ui.sectorHint = false;
  ui.skill = null;
  battleView?.hideCourse(true);
  battleView?.resetLift();
  render();
});

/* The two part pickers: the target's card aims the guns, the captain's card names the part
   Damage control will patch. One listener on each container, so a repaint cannot lose it. */
for (const id of ['aim-tiles', 'crew-tiles']) {
  $(id).addEventListener('click', (event) => {
    const button = event.target.closest?.('button[data-part]');
    if (!button || button.disabled) return;
  if (id === 'crew-tiles') ui.repairPart = button.dataset.part;
  else ui.part = button.dataset.part;
    if (game?.state?.battle && id === 'aim-tiles') {
      setHint(ui.skill?.kind === 'fire'
        ? `Aim moved to the target's ${PART_LABELS[ui.part].toLowerCase()} — click the hull to fire.`
        : `Aim set to the ${PART_LABELS[ui.part].toLowerCase()} — arm a gun, then click the hull.`);
    } else if (game?.state?.battle) {
    setHint(`Damage control will patch the ${PART_LABELS[ui.repairPart].toLowerCase()} — write the verb when ready.`);
    }
    renderBattle();
  });
}

window.addEventListener('keydown', (event) => {
  const typing = event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement;
  // T walks the contacts, as it does in the arena: one key for "the next hull under the guns".
  if (!typing && (event.key === 't' || event.key === 'T') && game?.state?.battle) {
    const foes = game.state.battle.ships
      .filter((ship) => ship.seat !== game.seat && hullOf(ship) > 0);
    if (foes.length) {
      const at = foes.findIndex((ship) => ship.id === ui.target);
      chooseTarget(foes[(at + 1) % foes.length].id);
    }
    return;
  }
  // Escape leaves a sector, and in a fight it puts an armed skill away — a battle is not
  // something to walk out of. The Controls panel closes first, since it is the topmost layer.
  // The flight director: in a sector with no enemy, the arrows steer the fleet's course in three
  // dimensions — left/right swing it, up/down climb and dive — and [ ] decide how far it burns.
  // Enter flies it through the same station order the mouse uses, Escape puts the director away.
  const steering = !typing && game?.state && !game.state.battle && ui.sector;
  if (steering) {
    // The height handle: PageUp and PageDown lift or drop the course out of the fleet's plane, so a
    // click can name a point anywhere in the sector — up, down, or behind and above.
    if (event.key === 'PageUp' || event.key === 'PageDown') {
      if (!battleView) return;
      const step = (event.key === 'PageUp' ? 1 : -1) * Math.max(300, Math.round(BATTLE.arenaRadius / 28));
      const lift = battleView.lift(step);
      const fleet = markedFleet(game.state);
      setHint(`${fleet ? `${fleet.ships.length} hull${fleet.ships.length === 1 ? '' : 's'}` : 'No fleet picked'} · course ${lift >= 0 ? '+' : ''}${lift.toLocaleString('en-US')} u ${lift >= 0 ? 'above' : 'below'} the fleet's plane — click (or Enter) to fly it.`);
      event.preventDefault();
      return;
    }
    const aimed = () => {
      // The marked hull names its fleet, so the arrows steer whatever the captain just clicked.
      const fleet = markedFleet(game.state);
      const anchor = fleet?.station ?? fleet?.stationMove?.to ?? { x: 0, y: 0, z: 0 };
      const system = game.state.systems?.find((entry) => entry.id === fleet?.system) ?? null;
      const floor = stationFloor(system);
      return { fleet, point: stationMark(coursePoint(anchor, ui.courseYaw ?? 0, ui.coursePitch ?? 0, ui.courseDistance ?? 14000), floor) };
    };
    const say = (extra = '') => {
      const { fleet, point } = aimedPoint();
      const yaw = Math.round((((ui.courseYaw ?? 0) * 180) / Math.PI + 360) % 360);
      const pitch = Math.round(((ui.coursePitch ?? 0) * 180) / Math.PI);
      const lift = battleView?.lift() ?? 0;
      // The director draws its course the same way the pointer does, so the captain can see the
      // line and its range while steering rather than only after Enter.
      const problem = fleet ? stationProblem(game.state, game.seat, { fleet: fleet.id, to: point }) : null;
      if (fleet) {
        battleView?.showCourse({ fleet: fleet.id, to: point, ok: !problem });
      } else {
        battleView?.hideCourse();
      }
      const height = lift ? ` · held ${lift >= 0 ? '+' : ''}${lift.toLocaleString('en-US')} u` : '';
      const why = problem ? ` · ${problem}` : '';
      setHint(`${fleet ? `${fleet.ships.length} hull${fleet.ships.length === 1 ? '' : 's'}` : 'No fleet picked'} · course ${yaw}° ${pitch >= 0 ? '+' : ''}${pitch}° ${(ui.courseDistance ?? 14000) / 1000}k u → ${Math.round(point.x)}, ${Math.round(point.y)}, ${Math.round(point.z)}${height}${why} — Enter flies it, [ ] distance, arrows steer, PgUp/PgDn height.${extra}`);
    };
    /** The director's mark, with the held altitude applied: a course is a point in space. */
    const aimedPoint = () => {
      const { fleet, point } = aimed();
      const lift = battleView?.lift() ?? 0;
      return { fleet, point: { x: point.x, y: Math.round(point.y + lift), z: point.z } };
    };
    const step = { ArrowLeft: ['yaw', -Math.PI / 18], ArrowRight: ['yaw', Math.PI / 18], ArrowUp: ['pitch', Math.PI / 24], ArrowDown: ['pitch', -Math.PI / 24] }[event.key];
    if (step) {
      if (step[0] === 'yaw') ui.courseYaw = ((ui.courseYaw ?? 0) + step[1] + Math.PI * 2) % (Math.PI * 2);
      else ui.coursePitch = Math.max(-Math.PI * 0.42, Math.min(Math.PI * 0.42, (ui.coursePitch ?? 0) + step[1]));
      say();
      event.preventDefault();
      return;
    }
    if (event.key === '[' || event.key === ']' || event.key === '-' || event.key === '=') {
      const up = event.key === ']' || event.key === '=';
      const next = (ui.courseDistance ?? 14000) + (up ? 2000 : -2000);
      ui.courseDistance = Math.max(6000, Math.min(38000, next));
      say();
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter') {
      const { fleet, point: aimed3d } = aimedPoint();
      const point = aimed3d;
      const problem = !fleet ? 'Pick a fleet in the panel first.'
        : stationProblem(game.state, game.seat, { fleet: fleet.id, to: point })
        ?? (courseQueued(fleet.id) ? 'That fleet already has a course this turn.' : null)
        ?? (fleetShortOfActions(fleet, 'station') ? 'A hull in that fleet has no action left this turn.' : null);
      if (problem) { setHint(problem); return; }
      ui.orders.station = [...(ui.orders.station ?? []), { fleet: fleet.id, to: point }];
      const turns = stationTurns(fleet.station, point);
      render();
      // Enter flies the course the director drew: the same flight and the same quiet turns a
      // click takes, so steering with the arrows never teleports either.
      sendOrders().then(async (answer) => {
        if (!stationAccepted(answer, fleet.id, point)) {
          setHint(answer?.refused?.[0] ?? 'The course was refused.');
          return;
        }
        ui.busy = true;
        try {
          battleView?.showCourse({ fleet: fleet.id, to: point, ok: true, locked: true });
          await animateFlight(ui.selected, fleet, point);
          battleView?.pin(fleet.id);
        } finally {
          ui.busy = false;
        }
        for (let flown = 0; flown < Math.max(1, turns); flown += 1) await endTurn(false, { quiet: true });
        battleView?.hideCourse(true);
        battleView?.unpin();
        render();
        setHint(`Course flown — ${fleet.ships.length} hull${fleet.ships.length === 1 ? '' : 's'} on the mark after ${turns} turn${turns === 1 ? '' : 's'}.`);
      });
      event.preventDefault();
      return;
    }
  }
  // F is full screen and H puts the side panels away: the map is the window.
  if (!typing && (event.key === 'f' || event.key === 'F')) { toggleFullscreen(); return; }
  if (!typing && (event.key === 'h' || event.key === 'H')) { document.body.classList.toggle('panels-away'); return; }
  if (event.key !== 'Escape') return;
  // The base menu closes first: Escape backs out one layer at a time.
  if (planet?.isOpen && !$('planet-panel').classList.contains('hidden')) { closeBasePanel(); return; }
  if (planet?.isOpen) { closePlanet(); return; }
  if (!$('unit-menu').classList.contains('hidden')) { $('unit-menu').classList.add('hidden'); return; }
  if (!$('controls-modal').classList.contains('hidden')) {
    showControls(false);
    return;
  }
  if (game?.state?.battle) {
    if (ui.skill) {
      ui.skill = null;
      battleView?.setSkill(null);
      setHint('Skill put away.');
      renderBattle();
    }
    return;
  }
  if (!ui.sector) {
    if (ui.fleet) {
      ui.fleet = null;
      setHint('Fleet selection cleared.');
      render();
    }
    return;
  }
  ui.sector = false;
  ui.sectorHint = false;
  ui.skill = null;
  battleView?.hideCourse(true);
  battleView?.resetLift();
  render();
});

/* --------------------------------------------------------------------- render -- */

/** The console's own line: the hint bar under the map, and the message the captain just earned. */
function note(text, tone = '') {
  const target = $('hint');
  if (!target) return;
  target.textContent = text;
  target.dataset.tone = tone;
  if (tone) target.classList.add('warn');
  else target.classList.remove('warn');
}

function render() {
  if (!game) return;
  const { state } = game;
  const seat = seatOf(state, game.seat);
  const ready = Boolean(state.ready?.[game.seat]);

  $('turn').textContent = String(game.turn);
  $('era').textContent = ERAS[seat.era].name;
  $('era-ladder').innerHTML = ERAS.map((era, index) => `<i class="${index < seat.era ? 'done' : index === seat.era ? 'now' : ''}"></i>`).join('');
  const yields = seatYields(state, game.seat);
  for (const resource of ['energy', 'alloys', 'science']) {
    $(`res-${resource}`).textContent = String(seat.stock?.[resource] ?? 0);
    const net = yields.net[resource];
    const chip = $(`net-${resource}`);
    chip.textContent = `${net >= 0 ? '+' : ''}${net}`;
    chip.className = net < 0 ? 'minus' : 'plus';
  }
  const miners = state.fleets
    .filter((fleet) => fleet.seat === game.seat)
    .reduce((sum, fleet) => sum + fleet.ships.filter((ship) => SHIPS[ship.type]?.hold).length, 0);
  $('res-metals').textContent = String(seat.stock?.metals ?? 0);
  const metalsChip = $('net-metals');
  metalsChip.textContent = `${miners} miner${miners === 1 ? '' : 's'}`;
  metalsChip.className = miners ? 'plus' : '';
  $('room-code').textContent = game.id;
  $('end-turn').disabled = ready || state.winner !== null;
  $('undo').disabled = !ready || state.winner !== null;
  $('ready-note').textContent = state.winner !== null
    ? 'The galaxy has a master.'
    : ready ? 'Turn ended — waiting for the other captains.' : 'Your move.';

  renderInspector();
  mountEconomyPanel();
  economyPanel?.update({ state, seat: game.seat, systemId: ui.selected ?? null });
  // The base menu and the planet's own HUD are kept in step with the turn while the surface is open:
  // a landing raises its base at the end of a turn the captain spends standing on the ground.
  if (planet?.isOpen) {
    refreshPlanetHud();
    if (!$('planet-panel').classList.contains('hidden')) openBasePanel();
  }
  renderOrders();
  renderLog();
  renderBattle();

  if (state.winner !== null) showGameOver(state);
  if (map) {
    // A fleet and a star selected: draw the route the move button would fly, relay legs
    // and all, so the captain sees the journey before committing to it.
    const chosen = ui.fleet ? state.fleets.find((fleet) => fleet.id === ui.fleet) : null;
    const route = chosen && ui.selected && !chosen.move && chosen.system !== ui.selected
      ? findPath(state, chosen.system, ui.selected)?.path ?? null
      : null;
    map.setState(state, ui.selected, route);
  }
  // The galaxy's labels are painted above everything by their own depth-sorted z-index,
  // so they are switched off whenever a sector, a planet or a battle covers the map.
  map?.setLabels(!state.battle && !ui.sector && !planet?.isOpen);
  focusHome();

  // A second human seat means waiting: poll until the turn resolves.
  if (state.winner === null && ready && otherHumansWaiting(state)) {
    window.clearTimeout(pollTimer);
    pollTimer = window.setTimeout(pollWhileWaiting, 2500);
  }
}

/** Point the camera at the captain's own homeworld once, on the first look at a map. */
function focusHome() {
  if (ui.focused || !ui.selected || !map) return;
  map.focus(ui.selected);
  ui.focused = true;
}

let pollTimer = 0;
async function pollWhileWaiting() {
  if (!game || !session) return;
  await refresh();
}

const otherHumansWaiting = (state) => state.seats.some((seat) => seat.human && seat.id !== game.seat && seat.alive && !state.ready?.[seat.id]);

/**
 * How a hull reads: its name, the hull pool left, what it carries, and the state of its class's
 * refit path. One row per hull, because the owner asked for **every hull's life on screen** and its
 * own menu (2026-12-01: *"we see each ship's life and can give it orders in a nested menu"*).
 */
function hullRow(ship, { tier = 0, chosen = false, ap = null } = {}) {
  const type = SHIPS[ship.type] ?? { label: ship.type, hull: ship.maxHp ?? ship.hp ?? 1 };
  const max = ship.maxHp ?? type.hull ?? 1;
  const left = Math.max(0, Math.round(ship.hp ?? max));
  const pct = Math.max(0, Math.min(100, Math.round((left / max) * 100)));
  const hold = capacityOf(ship);
  const bits = [`${left}/${max} hull`];
  if (hold) bits.push(`${Math.round(ship.cargo ?? 0)}/${hold} ore`);
  if (tier) bits.push(`Mk ${tier + 1}`);
  if (ap) bits.push(`${ap.left}/${ap.total} actions`);
  if (ship.type === 'colony') bits.push('becomes the main base');
  return `<button class="hull${chosen ? ' chosen' : ''}${left <= 0 ? ' wreck' : ''}" type="button" data-hull="${ship.id ?? ''}">
    <span class="picture-frame" data-picture="ship:${ship.type}"></span>
    <span class="hull-name">${type.label}</span>
    <span class="hull-bar"><i class="${pct < 34 ? 'low' : pct < 67 ? 'mid' : ''}" style="width:${pct}%"></i></span>
    <span class="hull-note">${bits.join(' · ')}</span>
  </button>`;
}

/**
 * The captain's whole interface: the hulls in hand, their orders, and — nested under the world
 * being looked at — the planet and the main base on it. The old side panels (eras, classes, fleets,
 * rivals) are gone: a captain reaches the game through the ships and the world, not through a menu
 * of everything (the owner, 2026-12-01).
 */
/**
 * The base's menu: its yard, what it can build, and the era it opens. One builder with two homes —
 * the inspector's World card, and the panel the planet map opens when the captain clicks the capital.
 */
/**
 * The army on the world, one card per unit, each with the skill its class can be ordered into (the owner,
 * 2026-12-01: *"pododawaj menu każdej jednostki jej rozwój i skile"*). A stance costs the colony's action,
 * so the card disables the buttons the moment that action is spent — the same rule the yard obeys.
 */
function groundArmy(system, colony, sealed) {
  const box = document.createElement('div');
  box.className = 'ground-army';
  box.innerHTML = '<h4>Ground army</h4>';
  (system.ground ?? []).forEach((unit, index) => {
    const kind = GROUND[unit.key] ?? { label: unit.key, hp: 0, attack: 0, desc: '', skills: [] };
    const ordered = (ui.orders.ground ?? []).find((order) => order.system === system.id && order.index === index);
    const row = document.createElement('div');
    row.className = 'ground-unit';
    row.title = kind.desc;
    row.innerHTML = `<span>${kind.label}</span><b>${Math.round(unit.hp ?? 0)}/${kind.hp} hp · ${kind.attack + (GROUND_STANCES[unit.stance]?.hurt ?? 0)} atk${unit.stance ? ` · ${GROUND_STANCES[unit.stance].label.toLowerCase()}` : ''}</b>`;
    for (const skill of kind.skills ?? []) {
      const button = document.createElement('button');
      button.className = 'tiny' + (ordered?.skill === skill.id || unit.stance === skill.id ? ' on' : '');
      button.type = 'button';
      button.textContent = skill.label;
      button.title = skill.desc;
      button.disabled = sealed || Boolean(ordered) || colony.left < ACTION_COSTS.ground.ap;
      button.addEventListener('click', () => queueGroundStance(system.id, index, skill.id));
      row.append(button);
    }
    box.append(row);
  });
  return box;
}

function baseCard(system) {
  const state = game.state;
  const check = canAdvance(state, game.seat);
  const colony = colonyPoolOf(system.id);
  const empire = empirePoolOf();
  const sealed = Boolean(state.ready?.[game.seat]) || state.winner !== null;
  const card = document.createElement('div');
  card.className = 'base-card';
  const shieldLine = colonyShieldMax(system)
    ? `<p class="note">Colony shield <b>${colonyShieldOf(system)}/${colonyShieldMax(system)}</b> · ground defence <b>${groundDefence(system) + militiaOf(system)}</b> · army <b>${(system.ground ?? []).length}</b>${ui.orders.divert ? ' · power diverted to the shields' : ''}</p>`
    : '';
  // Every unit on the world reads as its own card: what it is, what it hits with, and what it is for.
  const army = (system.ground ?? []).length ? groundArmy(system, colony, sealed) : '';
  card.innerHTML = `<h3>Main base</h3><p class="note">${check.ok ? `Ready for ${check.next.name}.` : (check.why ?? '')}</p>`
    + shieldLine
    + `<h4>Yard queue · ${colony.left}/${colony.total} colony action${colony.total === 1 ? '' : 's'}</h4>`;
  // The army is a node, not markup: each unit's skill is a button with its own handler.
  if (army) card.insertBefore(army, card.querySelector('h4'));
  const queue = document.createElement('ol');
  queue.className = 'queue';
  if (!system.colony.queue.length) queue.innerHTML = '<li class="dim"><b>empty</b></li>';
  for (const [index, item] of system.colony.queue.entries()) {
    const li = document.createElement('li');
    const pct = Math.min(100, Math.round(((item.progress ?? 0) / item.cost) * 100));
    li.innerHTML = `<span>${item.label}<br><b>${Math.min(item.cost, Math.round(item.progress ?? 0))}/${item.cost} alloys</b></span>`
      + `<span class="bar"><i style="width:${pct}%"></i></span>`;
    const cancel = document.createElement('button');
    cancel.className = 'tiny ghost';
    cancel.textContent = '✕';
    cancel.disabled = sealed || colony.left < ACTION_COSTS.cancel.ap;
    cancel.title = colony.left < ACTION_COSTS.cancel.ap
      ? 'This colony has already acted this turn.'
      : 'Cancel this item — it spends the colony’s action.';
    cancel.addEventListener('click', () => cancelBuild(index));
    li.append(cancel);
    queue.append(li);
  }
  card.append(queue);
  const build = document.createElement('div');
  build.className = 'options';
  for (const option of buildOptions(state, game.seat, system.id)) {
    const button = document.createElement('button');
    button.innerHTML = `<span class="picture-frame" data-picture="${option.kind}:${option.key}"></span>`
      + `<span>${option.label}<small>${option.desc}${option.ore ? ` · ${option.ore} ore` : ''}</small></span><b>${option.cost}</b>`;
    button.disabled = sealed || colony.left < ACTION_COSTS.build.ap;
    button.title = colony.left < ACTION_COSTS.build.ap
      ? 'This colony has already acted this turn.'
      : 'Lay it down — it spends the colony’s action.';
    button.addEventListener('click', () => queueBuild(option.kind, option.key));
    build.append(button);
  }
  card.append(build);
  paintPictures(build);
  const actions = document.createElement('div');
  actions.className = 'actions';
  const advance = document.createElement('button');
  advance.className = 'primary';
  advance.textContent = check.ok ? `Advance to ${check.next.name}` : `Era ${ERAS[seatOf(state, game.seat).era].name}`;
  advance.disabled = !check.ok || sealed || empire.left < ACTION_COSTS.advance.ap;
  advance.title = !check.ok ? (check.why ?? '')
    : empire.left < ACTION_COSTS.advance.ap
      ? 'The empire has already acted this turn — advance or refit, not both.'
      : `Spend ${check.next.cost} science and the empire’s action.`;
  advance.addEventListener('click', queueAdvance);
  actions.append(advance);
  // The colony's own skill, paid at the empire's scale: double the shield regrowth this turn.
  const divert = document.createElement('button');
  divert.className = 'ghost';
  divert.textContent = ui.orders.divert ? 'Power diverted' : 'Divert power to the shields';
  divert.disabled = sealed || ui.orders.divert || empire.left < ACTION_COSTS.divert.ap || !colonyShieldMax(system);
  divert.title = ui.orders.divert
    ? 'The shields regrow twice as fast when this turn resolves.'
    : empire.left < ACTION_COSTS.divert.ap
      ? 'The empire has already acted this turn.'
      : 'Doubles every colony’s shield regrowth this turn — one empire action.';
  divert.addEventListener('click', queueDivert);
  actions.append(divert);
  card.append(actions);
  return card;
}

function renderInspector() {
  const state = game.state;
  const seat = seatOf(state, game.seat);
  const title = $('insp-title');
  const sub = $('insp-sub');
  const hulls = $('insp-hulls');
  const world = $('insp-world');
  hulls.innerHTML = '';
  world.innerHTML = '';

  // In a fight the cards are the battle's hulls; everywhere else they are the hulls of the fleets
  // over the selected world (or the marked ones, once a box has been drawn).
  const rows = [];
  if (state.battle) {
    for (const ship of state.battle.ships ?? []) {
      if (ship.seat !== game.seat) continue;
      rows.push({
        ship: { id: ship.id, type: ship.type, hp: hullOf(ship), maxHp: maxHullOf(ship) },
        tier: tierFor(state, game.seat, ship.type),
        chosen: ui.ship === ship.id,
        pick: () => onBattlePick(ship.id),
      });
    }
    title.textContent = `${rows.length} hull${rows.length === 1 ? '' : 's'} in the fight`;
    sub.textContent = 'Click a hull for its card; click a gun or a verb, then a target.';
    for (const row of rows) hulls.insertAdjacentHTML('beforeend', hullRow(row.ship, { tier: row.tier, chosen: row.chosen }));
    hulls.querySelectorAll('[data-hull]').forEach((button, index) => {
      if (rows[index]) button.addEventListener('click', rows[index].pick);
    });
  } else {
    const scened = systemOf(state, ui.selected);
    const fleets = state.fleets.filter((fleet) => fleet.seat === game.seat
      && (scened ? fleet.system === scened.id : true));
    const marked = new Set(markedHulls());
    for (const fleet of fleets) {
      fleet.ships.forEach((ship, index) => {
        const id = `${fleet.id}-${index}`;
        rows.push({
          ship: { id, type: ship.type, hp: ship.hp, maxHp: SHIPS[ship.type]?.hull ?? ship.hp, cargo: ship.cargo },
          tier: tierFor(state, game.seat, ship.type),
          ap: hullPoolOf(fleet, ship, index),
          isMarked: marked.has(id),
          pick: () => {
            ui.fleet = fleet.id;
            ui.ship = id;
            markHulls([id]);
            render();
          },
        });
      });
    }
    const swarm = rows.filter((row) => row.isMarked).length;
    title.textContent = swarm > 1
      ? `${swarm} hulls · swarm`
      : rows.length === 1
        ? SHIPS[rows[0].ship.type]?.label ?? 'Hull'
        : `${rows.length} hull${rows.length === 1 ? '' : 's'} at ${scened?.name ?? '…'}`;
    sub.textContent = swarm > 1
      ? 'A swarm: every order below is given to all of them.'
      : 'Click a hull for its card, or drag a box over several.';
    for (const row of rows) hulls.insertAdjacentHTML('beforeend', hullRow(row.ship, { tier: row.tier, chosen: row.isMarked, ap: row.ap }));
    hulls.querySelectorAll('[data-hull]').forEach((button, index) => {
      if (rows[index]) button.addEventListener('click', rows[index].pick);
    });
    if (!rows.length) hulls.insertAdjacentHTML('beforeend', '<p class="note">No hulls of yours here.</p>');
  }
  paintPictures(hulls);

  // The orders of the hull(s) in hand: one set, given to the whole swarm when several are marked.
  const fleet = markedFleet(state) ?? state.fleets.find((entry) => entry.id === ui.fleet)
    ?? state.fleets.find((entry) => entry.seat === game.seat && entry.system === ui.selected);
  if (fleet && !state.battle) {
    const box = document.createElement('div');
    box.className = 'hull-orders';
    const here = systemOf(state, fleet.system);
    const landIndex = fleet.ships.findIndex((ship) => SHIPS[ship.type]?.colonizer);
    const landing = landIndex >= 0
      && (ui.orders.colonize ?? []).some((order) => order.fleet === fleet.id);
    const canLand = landIndex >= 0
      && here?.owner === null
      && PLANET_TYPES[here?.type]?.habit;
    if (canLand) {
      const land = document.createElement('button');
      land.className = 'primary';
      land.textContent = 'Land here — the hull becomes the main base';
      land.disabled = landing || hullPoolOf(fleet, fleet.ships[landIndex], landIndex).left < ACTION_COSTS.colonize.ap;
      land.title = landing
        ? 'That colony ship is already landing this turn.'
        : `The colony ship is spent and spends ${ACTION_COSTS.colonize.ap} of its actions.`;
      land.addEventListener('click', () => { ui.fleet = fleet.id; queueColonize(); });
      box.append(land);
    }
    // A fleet over somebody else's colony can bombard it: the shield soaks the salvo, the ground fires back.
    const hostile = here?.colony && here.owner !== null && here.owner !== game.seat;
    if (hostile) {
      const bombarding = (ui.orders.bombard ?? []).some((order) => order.fleet === fleet.id);
      const gun = document.createElement('button');
      gun.className = 'primary';
      gun.textContent = bombarding ? `Bombarding ${here.name} this turn` : `Bombard ${here.name} (shield ${colonyShieldOf(here)})`;
      gun.disabled = bombarding || fleetShortOfActions(fleet, 'bombard');
      gun.title = bombarding
        ? 'The salvo is written — it lands when the turn resolves.'
        : `Every hull spends ${ACTION_COSTS.bombard.ap} of its actions; the ground fires back.`;
      gun.addEventListener('click', () => { ui.fleet = fleet.id; queueBombard(fleet.id); });
      box.append(gun);
    }
    const path = ui.selected ? findPath(state, fleet.system, ui.selected) : null;
    const course = courseQueued(fleet.id);
    const short = fleetShortOfActions(fleet, 'move');
    const move = document.createElement('button');
    move.className = 'primary';
    move.textContent = path && ui.selected !== fleet.system
      ? `Fly to ${systemOf(state, ui.selected)?.name} (${path.cost} turn${path.cost === 1 ? '' : 's'}${path.relay ? ' · relay' : ''})`
      : 'Pick a target star on the map';
    move.disabled = !path || ui.selected === fleet.system || Boolean(fleet.move) || course || short;
    move.title = course
      ? 'That fleet already has a course this turn.'
      : short
        ? 'A hull in that fleet has no action left this turn.'
        : `Every hull spends ${ACTION_COSTS.move.ap} of its actions to fly.`;
    move.addEventListener('click', queueMove);
    box.append(move);
    // Each class's own menu: what it is for, and the three refits it can still take.
    for (const kind of [...new Set(fleet.ships.map((ship) => ship.type))]) {
      if (!PATHS[kind]) continue;
      const button = document.createElement('button');
      button.className = 'ghost';
      button.textContent = `${SHIPS[kind].label} menu · Mk ${tierFor(state, game.seat, kind) + 1}`;
      button.addEventListener('click', () => openUnitMenu(kind));
      box.append(button);
    }
    hulls.append(box);
  }

  // ---- the nested card: the world, and the base on it -------------------------------
  const system = ui.selected ? systemOf(state, ui.selected) : null;
  if (!system) {
    world.innerHTML = '<p class="note">Pick a star to read its world.</p>';
    return;
  }
  const owner = system.owner !== null ? seatOf(state, system.owner) : null;
  const mine = system.owner === game.seat;
  const base = (system.buildings ?? []).includes('mainbase');
  const bits = [
    `${PLANET_TYPES[system.type].label} · size ${system.size}`,
    owner ? `<b style="color:${owner.colour}">${owner.name}</b>` : '<b>unclaimed</b>',
  ];
  if (system.colony) bits.push(`pop ${system.colony.pop}/${popCap(system)}`);
  if (base) bits.push('main base');
  if (beltOf(system)) bits.push(`belt ${beltOf(system)}`);
  if (system.colony) bits.push(`shield ${colonyShieldOf(system)}/${colonyShieldMax(system)}`);
  if ((system.ground ?? []).length) bits.push(`army ${system.ground.length}`);
  const y = systemYield(system);
  world.innerHTML = `
    <h2>World</h2>
    <div class="title">${system.name}</div>
    <div class="meta">${bits.join(' · ')}</div>
    <div class="yields">${system.colony
    ? `<span>E <b>${y.energy}</b></span><span>A <b>${y.alloys}</b></span><span>S <b>${y.science}</b></span>`
    : '<span class="dim">no colony</span>'}</div>`;

  if (mine && base) {
    world.append(baseCard(system));
  } else {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = mine
      ? 'This world has no main base yet.'
      : system.owner === null
        ? 'Unclaimed: land a colony ship here — its hull is broken up into the main base.'
        : `Hostile: shield ${colonyShieldOf(system)}, ground defence ${groundDefence(system) + militiaOf(system)}. A fleet over it can bombard — the shield soaks it and the ground fires back.`;
    world.append(note);
  }
  world.append(goalsCard(state));
}

/**
 * The captain's path, printed rather than promised (the owner, 2026-12-01: *"make the game completable
 * starting with 1 colony ship … achieving goals and objectives of winning aka total destruction"*).
 * The rules measure every line off the state; this only paints them.
 */
function goalsCard(state) {
  const goals = state.goals ?? [];
  const card = document.createElement('div');
  card.className = 'base-card goals-card';
  card.innerHTML = '<h3>Goals</h3>' + goals.map((goal) => {
    const count = Number.isFinite(goal.want) && goal.want > 0 ? ` <b>${goal.have ?? 0}/${goal.want}</b>` : '';
    return `<p class="goal${goal.done ? ' done' : ''}">${goal.done ? '✔' : '·'} ${goal.label}${count}<br><span class="dim">${goal.note}</span></p>`;
  }).join('');
  return card;
}

function renderOrders() {
  const box = $('orders');
  const pending = game.state.pending?.[game.seat] ?? ui.orders;
  const actions = game.state.actions;
  const pools = [];
  if (actions) {
    const sum = (poolsOfKind) => Object.values(poolsOfKind ?? {})
      .reduce((total, pool) => ({ left: total.left + pool.left, total: total.total + pool.total }), { left: 0, total: 0 });
    const hull = sum(actions.hulls);
    const colony = sum(actions.colonies);
    const empire = actions.empire ?? { left: ACTION_POINTS.empire, total: ACTION_POINTS.empire };
    const row = (label, pool) => `<div class="pool${pool.left < 1 ? ' spent' : ''}">`
      + `<span>${label}</span><b>${pool.left} / ${pool.total}</b>`
      + `<i><em style="width:${pool.total ? Math.round((pool.left / pool.total) * 100) : 0}%"></em></i></div>`;
    pools.push(`<div class="pools" title="One pool per resource: every hull, every colony and the empire acts from its own pool, and every order draws on it.">`
      + `${row('Hull actions', hull)}${row('Colony actions', colony)}${row('Empire action', empire)}</div>`);
  }
  // Each row can be taken back before the turn ends: the pools are spent by the sheet, so a
  // wrong click must be undoable without spending the turn on it.
  const rows = [];
  const row = (label, undo) => rows.push({ label, undo });
  for (const build of pending.build ?? []) {
    row(`${systemOf(game.state, build.system)?.name}: build <b>${build.label}</b>${build.ore ? ` · ${build.ore} ore` : ''}`, () => {
      const index = (ui.orders.build ?? []).findIndex((item) => item.system === build.system && item.kind === build.kind && item.key === build.key);
      if (index >= 0) ui.orders.build.splice(index, 1);
    });
  }
  for (const cancel of pending.cancel ?? []) {
    row(`${systemOf(game.state, cancel.system)?.name}: cancel #${cancel.index + 1}`, () => {
      const index = (ui.orders.cancel ?? []).findIndex((item) => item.system === cancel.system && item.index === cancel.index);
      if (index >= 0) ui.orders.cancel.splice(index, 1);
    });
  }
  for (const move of pending.move ?? []) {
    const fleet = game.state.fleets.find((entry) => entry.id === move.fleet);
    row(`fleet at <b>${systemOf(game.state, fleet?.system)?.name ?? '?'}</b> → <b>${systemOf(game.state, move.to)?.name}</b>`
      + `${move.relay ? ' · relay' : ''}`, () => {
      const index = (ui.orders.move ?? []).findIndex((item) => item.fleet === move.fleet && item.to === move.to);
      if (index >= 0) ui.orders.move.splice(index, 1);
    });
  }
  for (const colony of pending.colonize ?? []) {
    row(`settle <b>${systemOf(game.state, colony.system)?.name ?? '?'}</b>`, () => {
      const index = (ui.orders.colonize ?? []).findIndex((item) => item.fleet === colony.fleet);
      if (index >= 0) ui.orders.colonize.splice(index, 1);
    });
  }
  // A course flown inside a sector: the server's sheet and the click just made, so the panel
  // answers the click instead of insisting nothing is queued.
  const flown = pending.station ?? [];
  const fresh = (ui.orders.station ?? []).filter((order) => !flown.some((same) => same.fleet === order.fleet
    && Math.round(same.to?.x ?? 0) === Math.round(order.to?.x ?? 0)
    && Math.round(same.to?.y ?? 0) === Math.round(order.to?.y ?? 0)
    && Math.round(same.to?.z ?? 0) === Math.round(order.to?.z ?? 0)));
  for (const order of [...flown, ...fresh]) {
    const fleet = game.state.fleets.find((entry) => entry.id === order.fleet);
    const at = systemOf(game.state, fleet?.system)?.name ?? '?';
    row(`fleet at <b>${at}</b>: fly to <b>${Math.round(order.to?.x ?? 0)}, ${Math.round(order.to?.y ?? 0)}, ${Math.round(order.to?.z ?? 0)}</b>`, () => {
      const index = (ui.orders.station ?? []).findIndex((item) => item.fleet === order.fleet
        && Math.round(item.to?.x ?? 0) === Math.round(order.to?.x ?? 0)
        && Math.round(item.to?.y ?? 0) === Math.round(order.to?.y ?? 0)
        && Math.round(item.to?.z ?? 0) === Math.round(order.to?.z ?? 0));
      if (index >= 0) ui.orders.station.splice(index, 1);
    });
  }
  if (pending.advance) row('<b>advance the era</b>', () => { ui.orders.advance = false; });
  for (const refit of pending.refit ?? []) {
    row(`refit <b>${SHIPS[refit.type]?.label ?? refit.type}</b> · ${refit.cost} science`, () => {
      const index = (ui.orders.refit ?? []).findIndex((item) => item.type === refit.type);
      if (index >= 0) ui.orders.refit.splice(index, 1);
    });
  }
  box.innerHTML = pools.join('');
  if (!rows.length) {
    box.insertAdjacentHTML('beforeend', '<div class="note">Nothing queued — the turn will pass quietly.</div>');
    return;
  }
  for (const entry of rows) {
    const line = document.createElement('div');
    line.className = 'order-row';
    line.innerHTML = `• ${entry.label}`;
    const undo = document.createElement('button');
    undo.className = 'tiny ghost';
    undo.textContent = '✕';
    undo.title = 'Take this order back — the pool it spent is free again.';
    undo.addEventListener('click', () => {
      entry.undo();
      sendOrders();
    });
    line.append(undo);
    box.append(line);
  }
}

function renderLog() {
  const entries = game.state.log.slice(-5);
  $('log').innerHTML = entries.map((entry) => `<div>${entry.turn}. ${entry.text}</div>`).join('');
}

function showGameOver(state) {
  const winner = seatOf(state, state.winner);
  const won = state.winner === game.seat;
  // The clock has already turned over to the next round; the victory happened on the last one.
  const finalTurn = state.wonOn ?? Math.max(1, game.turn - 1);
  $('gameover-title').textContent = won ? 'Victory' : 'Defeat';
  $('gameover-text').textContent = won
    ? `You are the last civilization standing on turn ${finalTurn} — ${winner?.name} rules ${state.systems.filter((system) => system.owner === game.seat).length} stars.`
    : `${winner?.name} is the last civilization standing on turn ${finalTurn}. The next map is one click away.`;
  $('gameover').classList.remove('hidden');
}

/* ---------------------------------------------------------------------- start -- */

function boot() {
  map = createStarMap({
    canvas: $('map'),
    container: $('viewport'),
    // Zooming in past the star map's near stop drops into the selected star's sector, the next map in the chain
    // the owner asked for (2026-12-01: *"galaxy scrolls into sector from sector into surface map"*).
    onZoomIn: () => {
      if (planet?.isOpen || ui.sector || game?.state?.battle) return;
      if (!ui.selected) {
        setHint('Zoom out or click a star, then zoom in on it to open its sector.');
        return;
      }
      // The bearing the star map was read from: the sector then opens over the world from the same side, so the
      // whole chain — galaxy, sector, ground — agrees about where north is (owner, 2026-12-02).
      const bearing = map?.bearing?.() ?? null;
      ui.sector = true;
      ui.sectorHint = false;
      battleView?.resetLift();
      render();
      battleView?.backOffWorld?.(bearing);
    },
    onPick: (systemId) => {
      // With a fleet in hand, a click on a star is that fleet's destination — the route is
      // drawn across the galaxy and the move button prices it. Without one, the click opens
      // the sector, which is the close look at the world and the hulls in orbit.
      const chosen = ui.fleet && game ? game.state.fleets.find((fleet) => fleet.id === ui.fleet) : null;
      const aiming = Boolean(chosen && !chosen.move && chosen.system !== systemId);
      ui.selected = systemId;
      if (aiming) {
        ui.sector = false;
        setHint(`Destination ${systemOf(game.state, systemId)?.name ?? systemId} — Fly prices the route.`);
      } else {
        ui.sector = true;
        battleView?.resetLift();
      }
      ui.ship = null;
      ui.marked = [];
      ui.skill = null;
      ui.sectorHint = false;
      render();
    },
  });
  if (session) {
    hideLobby();
    refresh().then(() => {
      if (game && ui.selected === null) ui.selected = game.state.seats[game.seat].homeworld;
      render();
    });
  } else {
    showLobby();
  }
}

boot();

/**
 * A probe for the owner's console and for the end-to-end tests: select a star by id,
 * read the state the console is showing, and place an order without hunting for a pixel
 * on a 3-D map. It writes nothing the buttons cannot write.
 */
window.__empire = {
  pick(systemId) {
    ui.selected = systemId;
    render();
  },
  selectFleet(fleetId) {
    const fleet = game?.state?.fleets.find((entry) => entry.id === fleetId);
    ui.fleet = fleetId;
    if (fleet) {
      ui.selected = fleet.system;
      map?.focus(fleet.system);
    }
    render();
  },
  /** Where a world sits on the glass, in pixels — for a pointer probe. */
  screenOf(systemId) {
    return map?.screenOf(systemId) ?? null;
  },
  /** Write one battle order through the same path a click takes. */
  battle(action) {
    return queueOrder(action?.order ?? action);
  },
  /** Seal the round being written. */
  passBattle() {
    return commitRound();
  },
  /** The gun book and the verbs of the hull in hand, for a console probe. */
  skills() {
    const battle = game?.state?.battle;
    const ship = battle?.ships.find((entry) => entry.id === ui.ship) ?? battle?.ships.find((entry) => entry.seat === game.seat);
    return { guns: ship?.guns ?? [], verbs: Object.keys(VERBS), parts: PART_KEYS, faces: SHIELD_FACES };
  },
  /** Pick a ship or a target as a click would, and read what the console shows. */
  pickShip(shipId) {
    onBattlePick(shipId);
  },
  aim(part) {
    ui.part = part;
    renderBattle();
  },
  /** A click on bare space, and one order written straight into the round. */
  ground(point) {
    onBattleGround(point);
  },
  queue(order) {
    return queueOrder(order);
  },
  settle() {
    return commitRound();
  },
  clear() {
    return clearRound();
  },
  /** Mark a target exactly as a contact row or a hull click does. */
  target(shipId) {
    chooseTarget(shipId);
  },
  hint() {
    return consoleLine.full;
  },
  /** Where a hull sits on the glass, in the container's pixels — for a pointer probe. */
  screen(shipId) {
    return battleView?.screenOf(shipId) ?? null;
  },
  /** The courses being flown right now: phase, thrust, speed and pose, per hull. */
  flights() {
    return battleView?.flights() ?? [];
  },
  /** Where every drawn hull sits right now, parked or flying — for the console probe. */
  poses() {
    return battleView?.poses() ?? [];
  },
  /** The engine flames as drawn — style, throttle, the shader's own clock and its alpha. */
  plumes() {
    return battleView?.plumes() ?? [];
  },
  /** The course indicator: shown or not, its colour, how many dots, and the mark. */
  course() {
    return battleView?.course() ?? null;
  },
  /** Where the eye is: the shot's eye, target, distance and world-per-pixel — a probe. */
  view() {
    return battleView?.view() ?? null;
  },
  /** How much of the glass the sector's world covers — the surface map's door, as a number. */
  glass() {
    return battleView?.worldGlass?.() ?? null;
  },
  /** The same reading for the galaxy map, so the two cameras can be compared. */
  mapView() {
    return map?.view?.() ?? null;
  },
  /** Open or close the planet's own map, exactly as the inspector's button does. */
  planetOpen(systemId) {
    openPlanet(systemId);
    return planet?.view?.() ?? null;
  },
  planetClose() {
    closePlanet();
    return !planet?.isOpen;
  },
  /** The base menu on the planet map: open or not, and what it says. */
  planetPanel() {
    const panel = $('planet-panel');
    return {
      open: Boolean(panel) && !panel.classList.contains('hidden'),
      text: ($('planet-panel-body')?.textContent ?? '').replace(/\s+/g, ' ').slice(0, 240),
    };
  },
  /** The galaxy map's fitted shot, for a probe: the same gesture a middle click on space makes. */
  mapReset() {
    map?.resetShot?.();
    return map?.view?.() ?? null;
  },
  /** A class's art measured as drawn: box, long axis and nose correction — a probe. */
  modelBox(type) {
    return battleView?.modelBox(type) ?? Promise.resolve(null);
  },
  /** Draw the course the console would draw to a point, and say whether the rule allows it. */
  aim(point) {
    const verdict = courseVerdict(point);
    if (verdict.fleet) {
      battleView?.showCourse({ fleet: verdict.fleet.id, to: verdict.to, ok: verdict.ok });
    }
    return { ok: verdict.ok, reason: verdict.reason ?? null, to: verdict.to };
  },
  /** Fly a fleet to a mark exactly as a click on space does, and wait for the hulls to land. */
  fly(fleetId, point) {
    const fleet = game?.state?.fleets.find((entry) => entry.id === fleetId);
    if (!fleet) return Promise.resolve(false);
    return animateFlight(ui.selected, fleet, point).then(() => true);
  },
  state: () => game?.state ?? null,
  game: () => game,
  orders: () => ui.orders,
};

