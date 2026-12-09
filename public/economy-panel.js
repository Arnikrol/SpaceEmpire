/**
 * The sector economy's face: the station, the build menu, the fields and banks, the ladder, and
 * the one income statement.
 *
 * The arithmetic lives in `empire-rules.js` (`MODULES`, `moduleProblem`, `opProblem`,
 * `levelUpProblem`, `incomeOf`); this file only lists what the rules will allow and prints the
 * sentence they give back. No rule is decided here, so the panel can never disagree with the
 * server — the same reason the colony panel is built this way.
 */

import {
  BANK, FIELD, MODULES, STATION_LEVELS, berthCount, berthsUsed, housingOf, levelUpProblem,
  mainBaseOf, moduleProblem, opProblem, seatOf, stationLevel, systemOf,
} from './empire-rules.js';

const RESOURCE_LABELS = Object.freeze({
  energy: 'energy', alloys: 'alloys', science: 'science', metals: 'ore',
  volatiles: 'gas', polymers: 'polymers', food: 'food', housing: 'beds',
});

const MODULE_ORDER = Object.freeze([
  'habitat', 'hydro', 'power', 'lab', 'silo', 'refinery', 'polymer', 'yard', 'shield', 'relay',
]);

function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function price(module) {
  const parts = [`${module.cost} alloys`];
  if (module.ore) parts.push(`${module.ore} ore`);
  if (module.polymer) parts.push(`${module.polymer} ${module.polymer === 1 ? 'polymer' : 'polymers'}`);
  return parts.join(' · ');
}

function yieldsText(entry, tier = 1) {
  const yieldLine = Object.entries(entry.yields ?? {})
    .map(([resource, value]) => `+${Math.round(value * (tier >= 3 ? 2.25 : tier >= 2 ? 1.5 : 1))} ${RESOURCE_LABELS[resource] ?? resource}`);
  if (entry.convert) {
    const from = Object.entries(entry.convert.from).map(([key, value]) => `${value} ${RESOURCE_LABELS[key] ?? key}`).join(' + ');
    const to = Object.entries(entry.convert.to).map(([key, value]) => `${value} ${RESOURCE_LABELS[key] ?? key}`).join(' + ');
    yieldLine.push(`${from} → ${to}`);
  }
  if (entry.housing) yieldLine.push(`+${entry.housing} beds`);
  if (entry.staff) yieldLine.push(`${entry.staff} crew`);
  return yieldLine.join(' · ');
}

/**
 * `onBuild({ key, system, field, bank })` and `onLevel({ system })` are the only doors out; the
 * caller posts them and repaints.
 */
export function createEconomyPanel({ host, onBuild, onLevel }) {
  const root = el('section', 'econ');
  const head = el('h2', '', 'Sector economy');
  const stats = el('div', 'econ-stats');
  const tabs = el('nav', 'econ-tabs');
  const body = el('div', 'econ-body');
  const incomeTitle = el('h3', '', 'This turn');
  const income = el('div', 'econ-income');
  root.append(head, stats, tabs, body, incomeTitle, income);
  host.append(root);

  const TAB_NAMES = [['station', 'Station'], ['fields', 'Fields'], ['banks', 'Nebula'], ['ladder', 'Development']];
  let tab = 'station';
  let last = { state: null, seat: null, systemId: null };

  const statCell = (label, value, hint = '') => {
    const cell = el('div', 'econ-stat');
    cell.append(el('span', 'econ-stat-label', label), el('b', '', value));
    if (hint) cell.append(el('span', 'econ-stat-hint', hint));
    return cell;
  };

  const row = (title, priceText, yieldText, actions, why = '') => {
    const line = el('div', 'econ-row');
    const text = el('div', 'econ-row-text');
    text.append(el('b', '', title), el('span', 'econ-price', priceText));
    if (yieldText) text.append(el('span', 'econ-yield', yieldText));
    line.append(text);
    const controls = el('div', 'econ-row-actions');
    for (const action of actions) controls.append(action);
    if (why) {
      const note = el('span', 'econ-why', why);
      note.title = why;
      controls.append(note);
    }
    line.append(controls);
    return line;
  };

  const makeButton = (label, { disabled = false, title = '', onClick = null } = {}) => {
    const button = el('button', disabled ? 'ghost tiny' : 'primary tiny', label);
    button.type = 'button';
    button.disabled = disabled;
    if (title) button.title = title;
    if (onClick && !disabled) button.addEventListener('click', onClick);
    return button;
  };

  function paintTabs() {
    tabs.replaceChildren();
    for (const [key, label] of TAB_NAMES) {
      const button = el('button', key === tab ? 'econ-tab on' : 'econ-tab', label);
      button.type = 'button';
      button.addEventListener('click', () => {
        tab = key;
        paint(last);
      });
      tabs.append(button);
    }
  }

  function paintStation(state, seatId, system) {
    if (!system) {
      body.append(el('p', 'econ-note', 'Pick one of your worlds on the map to build there.'));
      return;
    }
    if (system.owner !== seatId) {
      body.append(el('p', 'econ-note', `${system.name} is not yours.`));
      return;
    }
    if (!system.station) {
      body.append(el('p', 'econ-note', 'No station over this world: land a colony ship and the hull unfolds into one.'));
      return;
    }
    const level = stationLevel(system);
    body.append(el('p', 'econ-note', `${level.name} · ${berthsUsed(system)}/${level.berths} berths used`));
    for (const key of MODULE_ORDER) {
      const entry = MODULES[key];
      if (!entry) continue;
      const problem = moduleProblem(state, seatId, { system: system.id, key });
      body.append(row(
        entry.label,
        price(entry),
        yieldsText(entry),
        [makeButton('Raise', {
          disabled: Boolean(problem),
          title: problem ?? `Raise a ${entry.label.toLowerCase()} on ${system.name}`,
          onClick: () => onBuild?.({ key, system: system.id }),
        })],
        problem ?? '',
      ));
    }
  }

  function paintFields(state, seatId, system) {
    if (!system) {
      body.append(el('p', 'econ-note', 'Pick a world to see its asteroid fields.'));
      return;
    }
    const fields = system.fields ?? [];
    if (!fields.length) {
      body.append(el('p', 'econ-note', 'No field worth a platform in this sector.'));
      return;
    }
    if (system.owner !== seatId) body.append(el('p', 'econ-note', `${system.name} is not yours — you may look, not mine.`));
    // The best places first, and only the best handful: a belt has dozens of clumps and a captain
    // is not going to scroll through all of them. What you already work is always listed.
    const working = new Set((system.fieldOps ?? []).map((op) => op.field));
    const ranked = [...fields].sort((a, b) => b.richness - a.richness || b.stones - a.stones);
    const shown = ranked.filter((field, index) => index < 10 || working.has(field.id));
    for (const field of shown) {
      const known = (field.surveyed ?? []).includes(seatId);
      const here = (system.fieldOps ?? []).filter((op) => op.field === field.id).length;
      const slots = Math.min(FIELD.slots, Math.max(1, field.richness));
      const title = `${field.id.split(':').pop()} · ${field.stones} stones`;
      const worth = known
        ? `richness ${field.richness} · reserve ${Math.round(field.reserve)} · ${here}/${slots} worked`
        : `unsurveyed · ${here}/${slots} worked — park a hull here to read it`;
      const platform = moduleProblem(state, seatId, { system: system.id, key: 'platform' }) ? null : opProblem(state, seatId, { system: system.id, key: 'platform', field: field.id });
      const deep = opProblem(state, seatId, { system: system.id, key: 'deepcore', field: field.id });
      body.append(row(title, 'platform · 70 alloys · 15 ore · 2 polymers', worth, [
        makeButton('Platform', {
          disabled: Boolean(platform),
          title: platform ?? 'Anchor a mining platform on this field',
          onClick: () => onBuild?.({ key: 'platform', system: system.id, field: field.id }),
        }),
        makeButton('Deep-core', {
          disabled: Boolean(deep),
          title: deep ?? 'A deep-core extractor: twice the rate, twice the draw',
          onClick: () => onBuild?.({ key: 'deepcore', system: system.id, field: field.id }),
        }),
      ]));
    }
    if (fields.length > shown.length) {
      body.append(el('p', 'econ-note', `${fields.length - shown.length} lesser fields are not listed — these are the best.`));
    }
  }

  function paintBanks(state, seatId, system) {
    if (!system) {
      body.append(el('p', 'econ-note', 'Pick a world to see its nebula banks.'));
      return;
    }
    const banks = system.banks ?? [];
    if (!banks.length) {
      body.append(el('p', 'econ-note', 'No gas in this sector — a scoop needs a bank.'));
      return;
    }
    for (const bank of banks) {
      const here = (system.gasOps ?? []).filter((op) => op.bank === bank.id).length;
      const scoop = opProblem(state, seatId, { system: system.id, key: 'scoop', bank: bank.id });
      const condenser = opProblem(state, seatId, { system: system.id, key: 'condenser', bank: bank.id });
      body.append(row(
        `${bank.id.split(':').pop()} · density ${bank.density}`,
        'scoop · 60 alloys · 10 ore · 3 polymers',
        `${here}/${Math.min(BANK.slots, bank.density)} scoops · piped, no hauler needed`,
        [
          makeButton('Scoop', { disabled: Boolean(scoop), title: scoop ?? 'Drink the bank', onClick: () => onBuild?.({ key: 'scoop', system: system.id, bank: bank.id }) }),
          makeButton('Condenser', { disabled: Boolean(condenser), title: condenser ?? 'A hungrier scoop', onClick: () => onBuild?.({ key: 'condenser', system: system.id, bank: bank.id }) }),
        ],
        scoop && !/already ordered/.test(scoop) ? scoop : '',
      ));
    }
  }
  function paintLadder(state, seatId, system) {
    if (!system?.station) {
      body.append(el('p', 'econ-note', 'A station first; the ladder begins at the Outpost.'));
      return;
    }
    const current = stationLevel(system).level;
    for (const rung of STATION_LEVELS) {
      const done = rung.level <= current;
      const line = el('div', done ? 'econ-rung on' : 'econ-rung');
      const head = el('div', 'econ-row-text');
      head.append(
        el('b', '', `${rung.level}. ${rung.name}`),
        el('span', 'econ-price', done ? 'standing' : `${rung.cost.alloys} alloys · ${rung.cost.metals} ore · ${rung.cost.polymers} polymers`),
        el('span', 'econ-yield', `${rung.berths} berths · ${rung.housing} beds · crew ${rung.crew}`),
      );
      line.append(head);
      if (!done && rung.level === current + 1) {
        const problem = levelUpProblem(state, seatId, system.id);
        line.append(makeButton('Raise the station', {
          disabled: Boolean(problem),
          title: problem ?? `Make ${system.name} a ${rung.name}`,
          onClick: () => onLevel?.({ system: system.id }),
        }));
        if (problem) line.append(el('span', 'econ-why', problem));
      }
      body.append(line);
    }
  }

  function paintIncome(state, seatId) {
    income.replaceChildren();
    const report = state?.income;
    if (!report) {
      income.append(el('p', 'econ-note', 'No report yet — end a turn.'));
      return;
    }
    const totals = report.totals ?? {};
    const line = el('div', 'econ-totals');
    for (const [resource, value] of Object.entries(totals)) {
      if (!value) continue;
      const cell = el('span', value > 0 ? 'econ-net up' : 'econ-net down',
        `${value > 0 ? '+' : ''}${Math.round(value)} ${RESOURCE_LABELS[resource] ?? resource}`);
      line.append(cell);
    }
    income.append(line);
    const rows = (report.rows ?? []).filter((entry) => Object.values(entry.yields ?? {}).some((value) => value)
      || Object.values(entry.consumes ?? {}).some((value) => value));
    if (!rows.length) {
      income.append(el('p', 'econ-note', 'Nothing is producing yet: anchor a platform, or raise a deck.'));
    }
    for (const entry of rows.slice(0, 14)) {
      const text = el('div', 'econ-income-row');
      const made = Object.entries(entry.yields ?? {}).filter(([, value]) => value)
        .map(([key, value]) => `+${Math.round(value)} ${RESOURCE_LABELS[key] ?? key}`).join(' · ');
      const spent = Object.entries(entry.consumes ?? {}).filter(([, value]) => value)
        .map(([key, value]) => `−${Math.round(value)} ${RESOURCE_LABELS[key] ?? key}`).join(' · ');
      text.append(
        el('span', 'econ-income-where', `${entry.system ?? 'seat'} · ${entry.kind}`),
        el('b', '', made || spent || '—'),
      );
      if (entry.note) text.append(el('span', 'econ-why', entry.note));
      income.append(text);
    }
    for (const lineText of report.bottlenecks ?? []) {
      income.append(el('p', 'econ-bottleneck', lineText));
    }
  }

  function paint({ state, seat, systemId }) {
    last = { state, seat, systemId };
    stats.replaceChildren();
    income.replaceChildren();
    body.replaceChildren();
    if (!state) {
      stats.append(el('p', 'econ-note', 'New empire — build a station first.'));
      return;
    }
    const holder = seatOf(state, seat);
    const system = systemId ? systemOf(state, systemId) : mainBaseOf(state, seat);
    const level = system ? stationLevel(system) : null;
    stats.append(
      statCell('CREW', `${Math.round(holder?.crew ?? 0)}/${housingOf(state, seat)}`, 'people · beds'),
      statCell('FOOD', `${Math.round(holder?.stock?.food ?? 0)}`),
      statCell('GAS', `${Math.round(holder?.stock?.volatiles ?? 0)}`),
      statCell('POLYMERS', `${Math.round(holder?.stock?.polymers ?? 0)}`),
      statCell('MORALE', `${(Number(holder?.morale) || 1).toFixed(2)}`),
      statCell('STATION', level && level.level ? `${level.name} ${berthsUsed(system)}/${berthCount(system)}` : '—'),
    );
    paintTabs();
    if (tab === 'station') paintStation(state, seat, system);
    else if (tab === 'fields') paintFields(state, seat, system);
    else if (tab === 'banks') paintBanks(state, seat, system);
    else paintLadder(state, seat, system);
    paintIncome(state, seat);
  }

  paintTabs();
  return { update: paint, root };
}
