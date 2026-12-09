/**
 * The colony's own panel: the face the surface mode was missing.
 *
 * The mode itself is arithmetic (`surface-colony.js`); this is the board a captain works it from. It shows the colony at
 * a glance — the stores, the morale, the beds — then the **works** (what each one yields, who is in it, and what the
 * colony can raise next) and the **people** (name, trade, rank, health, where they work, and the one order their trade
 * allows). Every button is one call into the mode and one repaint: no state lives here, so the panel can never disagree
 * with the colony.
 *
 * Built from DOM rather than from markup so it is one file: `createColonyPanel({ body, planet })` renders into the
 * aside `index.html` already gives it. `planet.colonyAct(action)` is the mode's door (see `planet3d.js`).
 */

const STORES = Object.freeze([
  ['food', 'Food'], ['water', 'Water'], ['energy', 'Energy'], ['alloys', 'Alloys'], ['science', 'Science'], ['timber', 'Timber'],
]);

/** A label with a value under it, the panel's unit of information. */
function stat(label, value, hint = '') {
  const cell = document.createElement('div');
  cell.className = 'colony-stat';
  const name = document.createElement('span');
  name.className = 'colony-stat-label';
  name.textContent = label;
  const valueNode = document.createElement('b');
  valueNode.textContent = value;
  cell.append(name, valueNode);
  if (hint) {
    const note = document.createElement('span');
    note.className = 'colony-stat-hint';
    note.textContent = hint;
    cell.append(note);
  }
  return cell;
}

function button(label, { onClick = null, disabled = false, title = '', primary = false } = {}) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = primary ? 'primary tiny' : 'ghost tiny';
  element.textContent = label;
  element.disabled = Boolean(disabled);
  if (title) element.title = title;
  if (onClick) element.addEventListener('click', onClick);
  return element;
}

function section(title, extra = null) {
  const wrap = document.createElement('section');
  wrap.className = 'colony-section';
  const head = document.createElement('h3');
  head.textContent = title;
  wrap.append(head);
  if (extra) head.append(extra);
  return wrap;
}

/**
 * The panel. `planet` is the surface view's own API: `colony()` reads the summary and `colonyAct(action)` is the one door
 * an order goes through. `onChange` is called after every action so the caller can repaint whatever else shows the colony.
 */
export function createColonyPanel({ body, planet, onChange = null } = {}) {
  if (!body || !planet) return null;
  const root = document.createElement('div');
  root.className = 'colony-panel-body';
  body.append(root);
  /** The trade a colonist is being trained into, by colonist id, while the picker is open. */
  const picking = new Map();
  let showingBuild = false;

  function act(action) {
    const answer = planet.colonyAct?.(action);
    repaint();
    onChange?.(answer);
    return answer;
  }

  function header(summary) {
    const wrap = document.createElement('div');
    wrap.className = 'colony-head';
    const title = document.createElement('div');
    title.className = 'colony-title';
    title.textContent = `${summary.name} · turn ${summary.turn}`;
    wrap.append(title);
    const stats = document.createElement('div');
    stats.className = 'colony-stats';
    stats.append(
      stat('Beds', `${summary.population}/${summary.housing}`),
      stat('Morale', String(summary.morale)),
    );
    for (const [key, label] of STORES) stats.append(stat(label, String(Math.round(summary.stores[key] ?? 0))));
    wrap.append(stats);
    return wrap;
  }

  function works(summary) {
    const wrap = section('Works');
    for (const work of summary.works) {
      const row = document.createElement('div');
      row.className = 'colony-work';
      const line = document.createElement('div');
      line.className = 'colony-work-head';
      const name = document.createElement('b');
      name.textContent = work.label;
      const staffed = document.createElement('span');
      staffed.className = 'colony-muted';
      staffed.textContent = `${Math.round(work.staffing * 100)} % staffed`;
      line.append(name, staffed);
      row.append(line);
      const yields = Object.entries(work.yields ?? {}).filter(([, value]) => value > 0);
      if (yields.length) {
        const out = document.createElement('div');
        out.className = 'colony-muted';
        out.textContent = `+${yields.map(([key, value]) => `${value} ${key}`).join(' · ')} a turn`;
        row.append(out);
      }
      if (work.crew?.length) {
        const crew = document.createElement('div');
        crew.className = 'colony-crew';
        crew.textContent = work.crew.join(', ');
        row.append(crew);
      }
      wrap.append(row);
    }

    const raiseRow = document.createElement('div');
    raiseRow.className = 'colony-actions';
    raiseRow.append(button(showingBuild ? 'Hide what can be raised' : 'Raise a work', {
      onClick: () => { showingBuild = !showingBuild; repaint(); },
    }));
    wrap.append(raiseRow);
    if (showingBuild) {
      const list = planet.colonyBuildable?.() ?? [];
      for (const option of list) {
        const row = document.createElement('div');
        row.className = 'colony-build';
        const name = document.createElement('span');
        name.textContent = `${option.label} · ${option.cost} alloys, ${option.wood} timber`;
        const raise = button('Raise', {
          disabled: !option.affordable,
          title: option.desc,
          onClick: () => act({ type: 'raise', key: option.key }),
        });
        row.append(name, raise);
        wrap.append(row);
      }
    }
    return wrap;
  }

  function colonistRow(summary, colonist) {
    const row = document.createElement('div');
    row.className = 'colony-colonist';
    if (!colonist.alive) row.classList.add('dead');

    const line = document.createElement('div');
    line.className = 'colony-colonist-head';
    const name = document.createElement('b');
    name.textContent = colonist.name;
    const trade = document.createElement('span');
    trade.className = 'colony-muted';
    trade.textContent = colonist.alive
      ? `${colonist.label}${colonist.branch ? ` · ${colonist.branch}` : ''} · rank ${colonist.rank}`
      : 'dead';
    line.append(name, trade);
    row.append(line);

    if (!colonist.alive) return row;

    const health = document.createElement('div');
    health.className = 'colony-health';
    const bar = document.createElement('i');
    bar.style.width = `${Math.max(0, Math.min(100, (colonist.health / Math.max(1, colonist.maxHealth)) * 100))}%`;
    health.append(bar);
    const hp = document.createElement('span');
    hp.className = 'colony-muted';
    hp.textContent = `${colonist.health}/${colonist.maxHealth} · ${colonist.xp} xp`;
    row.append(health, hp);

    const actions = document.createElement('div');
    actions.className = 'colony-actions';

    // Where they work: every work of the colony, plus "not at work".
    const select = document.createElement('select');
    select.className = 'colony-select';
    const idle = document.createElement('option');
    idle.value = '';
    idle.textContent = 'Not at work';
    select.append(idle);
    for (const work of summary.works) {
      const option = document.createElement('option');
      option.value = work.id;
      option.textContent = work.label;
      select.append(option);
    }
    select.value = colonist.assignment ?? '';
    select.addEventListener('change', () => act({ type: 'assign', colonist: colonist.id, work: select.value || null }));
    actions.append(select);

    if (colonist.role === 'settler') {
      const role = picking.get(colonist.id) ?? '';
      const picker = document.createElement('select');
      picker.className = 'colony-select';
      const blank = document.createElement('option');
      blank.value = '';
      blank.textContent = 'Train into…';
      picker.append(blank);
      for (const option of planet.colonyRoles?.() ?? []) {
        const item = document.createElement('option');
        item.value = option.role;
        item.textContent = `${option.label} — ${option.desc}`;
        picker.append(item);
      }
      picker.value = role;
      picker.addEventListener('change', () => { picking.set(colonist.id, picker.value); repaint(); });
      actions.append(picker);
      actions.append(button('Train', {
        disabled: !role,
        onClick: () => { picking.delete(colonist.id); act({ type: 'train', colonist: colonist.id, role }); },
      }));
    } else {
      const own = planet.colonyRole?.(colonist.role);
      if (own?.active) {
        const ready = (colonist.ready ?? []).find((entry) => entry.id === own.active.id)?.turns ?? 0;
        actions.append(button(ready > 0 ? `${own.active.label} (${ready})` : own.active.label, {
          disabled: ready > 0,
          title: own.active.desc,
          onClick: () => act({ type: 'order', colonist: colonist.id }),
        }));
      }
      const role = planet.colonyRole?.(colonist.role);
      if (colonist.rank >= 3 && !colonist.branch && role?.branches) {
        for (const branch of role.branches) {
          actions.append(button(branch.label, {
            primary: true,
            title: branch.desc,
            onClick: () => act({ type: 'specialise', colonist: colonist.id, branch: branch.id }),
          }));
        }
      }
    }
    row.append(actions);
    return row;
  }

  function people(summary) {
    const extra = document.createElement('span');
    extra.className = 'colony-muted';
    extra.textContent = ` · ${summary.population}/${summary.housing} beds`;
    const wrap = section('Colonists', extra);
    const recruitRow = document.createElement('div');
    recruitRow.className = 'colony-actions';
    recruitRow.append(button('Raise a colonist', {
      title: 'Costs food, water and energy; needs a free bed.',
      onClick: () => act({ type: 'recruit' }),
    }));
    wrap.append(recruitRow);
    const alive = summary.colonists.filter((colonist) => colonist.alive);
    const dead = summary.colonists.filter((colonist) => !colonist.alive);
    for (const colonist of [...alive, ...dead]) wrap.append(colonistRow(summary, colonist));
    return wrap;
  }

  function log(summary) {
    const wrap = section('The day');
    const list = document.createElement('div');
    list.className = 'colony-log';
    for (const line of summary.lastLog ?? []) {
      const row = document.createElement('div');
      row.textContent = line;
      list.append(row);
    }
    wrap.append(list);
    return wrap;
  }

  function repaint() {
    const summary = planet.colony?.();
    root.replaceChildren();
    if (!summary) {
      const empty = document.createElement('p');
      empty.className = 'colony-muted';
      empty.textContent = 'No colony on this world yet.';
      root.append(empty);
      return;
    }
    root.append(header(summary), works(summary), people(summary), log(summary));
  }

  repaint();
  return { update: repaint, destroy: () => root.remove() };
}
