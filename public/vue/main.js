/**
 * The command console, in Vue.
 *
 * The owner, 2026-12-02: *"LETS TRY vUE I GIVE YOU ALL PERMIOSSIONS GET IT SET UP FOR OUR GAME"*. This is that set-up,
 * and it is deliberately the same shape as the rest of the game: Vue comes from the CDN pin in `vue.html` (the full
 * build, compiler included), so a component is a plain ES module and there is no bundler and no build step — the thing
 * `README.md` promises — while the state, the rules and the endpoints are the game's own.
 *
 * It reads the same session the 3D console stores (`space-empire.session`), talks to the same `/api/games` as a seat,
 * and renders from the same `viewFor` answer, so this page can grow into the new interface panel by panel without the
 * two ever disagreeing about the state.
 */
import { computed, createApp, onMounted, onUnmounted, reactive } from 'vue';
import { ERAS, SHIPS, goalsOf, seatOf, seatYields, systemYield } from '../empire-rules.js';

/** The one key the console stores a session under; a shared key is what makes this page a second screen, not a copy. */
const SESSION_KEY = 'space-empire.session';

/** The session the console wrote: `{ id, seat, token }`, or null in a tab that never joined a room. */
function readSession() {
  try {
    const parsed = JSON.parse(localStorage.getItem(SESSION_KEY) ?? 'null');
    return parsed?.id && parsed?.token ? parsed : null;
  } catch {
    return null;
  }
}

/** A request as this seat: the seat in the query, the token in the header — the game's own rule. */
async function asSeat(path, { method = 'GET', body = null } = {}) {
  const session = readSession();
  if (!session) throw new Error('no session');
  const separator = path.includes('?') ? '&' : '?';
  const response = await fetch(`${path}${separator}seat=${session.seat}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-seat-token': session.token },
    body: body === null ? undefined : JSON.stringify(body),
  });
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(answer.error ?? `HTTP ${response.status}`);
  return answer;
}

/** The state of one room: what the app polls, and the only thing the components read. */
const room = reactive({
  session: readSession(),
  game: null,
  error: null,
  busy: false,
});

/** One poll: a cheap GET that gives back the whole seat's view of the state. */
async function refresh() {
  if (!room.session) return;
  try {
    room.game = await asSeat(`/api/games/${room.session.id}`);
    room.error = null;
  } catch (error) {
    room.error = error.message;
  }
}

/** End the turn, or take it back: the same two posts the 3D console's footer makes. */
async function endTurn(undo = false) {
  if (!room.session || room.busy) return;
  room.busy = true;
  try {
    room.game = await asSeat(`/api/games/${room.session.id}/end-turn`, { method: 'POST', body: { undo } });
    room.error = null;
  } catch (error) {
    room.error = error.message;
  } finally {
    room.busy = false;
  }
}

/* ------------------------------------------------------------------- components -- */

/** One resource: the stock, and the net the empire makes of it this turn. */
const ResourceCell = {
  name: 'ResourceCell',
  props: {
    label: { type: String, required: true },
    stock: { type: Number, default: 0 },
    net: { type: Number, default: 0 },
  },
  template: `
    <div class="cell" :class="{ loss: net < 0 }">
      <label>{{ label }}</label>
      <b>{{ stock }}</b>
      <i>{{ net > 0 ? '+' + net : net }}</i>
    </div>`,
};

/** One world the seat holds: what it gives, what stands on it, and its shield. */
const WorldRow = {
  name: 'WorldRow',
  props: { system: { type: Object, required: true } },
  computed: {
    works() {
      return (this.system.buildings ?? []).filter((key) => key !== 'mainbase');
    },
    yields() {
      return systemYield(this.system);
    },
  },
  template: `
    <article class="world" :class="{ dead: !system.colony }">
      <header>
        <b>{{ system.name }}</b>
        <span>{{ system.type }} · size {{ system.size }}</span>
      </header>
      <p v-if="system.colony">
        pop {{ system.colony.pop }}
        <span v-if="works.length"> · {{ works.length }} works</span>
      </p>
      <p v-else class="quiet">no colony</p>
      <footer>
        <span>E {{ yields.energy }}</span>
        <span>A {{ yields.alloys }}</span>
        <span>S {{ yields.science }}</span>
        <span v-if="system.shield">⛨ {{ system.shield }}</span>
      </footer>
    </article>`,
};

/** A hull in the seat's own fleet: the ships it carries, counted by class. */
const FleetRow = {
  name: 'FleetRow',
  props: {
    fleet: { type: Object, required: true },
    where: { type: String, default: '' },
  },
  computed: {
    classes() {
      const counts = new Map();
      for (const ship of this.fleet.ships ?? []) {
        const label = SHIPS[ship.type]?.label ?? ship.type;
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      return [...counts.entries()].map(([label, count]) => `${count}× ${label}`);
    },
  },
  template: `
    <article class="fleet">
      <header><b>{{ fleet.id }}</b><span>{{ where }}</span></header>
      <p>{{ classes.length ? classes.join(' · ') : 'no ships' }}</p>
    </article>`,
};

/** One rung of the path: what it asks for, and whether it is met. */
const GoalRow = {
  name: 'GoalRow',
  props: { goal: { type: Object, required: true } },
  template: `
    <li class="goal" :class="{ done: goal.done }">
      <span class="mark">{{ goal.done ? '✔' : '·' }}</span>
      <div>
        <b>{{ goal.label }}<span v-if="goal.want"> · {{ goal.have ?? 0 }}/{{ goal.want }}</span></b>
        <p>{{ goal.note }}</p>
      </div>
    </li>`,
};

/** The console itself. */
const Command = {
  name: 'Command',
  components: { ResourceCell, WorldRow, FleetRow, GoalRow },
  setup() {
    const state = computed(() => room.game?.state ?? null);
    // The seat is found by id through the rules, not by indexing: a guest who joined second is not item 0.
    const me = computed(() => (state.value ? seatOf(state.value, state.value.you) : null));
    const era = computed(() => (ERAS[me.value?.era ?? 0] ?? ERAS[0]).name);
    const stock = computed(() => me.value?.stock ?? { energy: 0, alloys: 0, metals: 0, science: 0 });
    const net = computed(() => {
      if (!state.value) return { energy: 0, alloys: 0, science: 0 };
      return seatYields(state.value, state.value.you);
    });
    const myWorlds = computed(() => (state.value?.systems ?? []).filter((system) => system.owner === state.value.you));
    const myFleets = computed(() => (state.value?.fleets ?? []).filter((fleet) => fleet.seat === state.value.you));
    const goals = computed(() => (state.value ? goalsOf(state.value, state.value.you) : []));
    const nameOf = (id) => state.value?.systems?.find((system) => system.id === id)?.name ?? id;
    const ended = computed(() => Boolean(room.game?.ready?.[room.game?.seat]));

    let timer = null;
    onMounted(() => {
      refresh();
      timer = setInterval(refresh, 2000);
    });
    onUnmounted(() => clearInterval(timer));

    return { room, me, era, stock, net, myWorlds, myFleets, goals, nameOf, ended, endTurn };
  },
  template: `
    <div class="shell">
      <header class="bar">
        <div class="brand">SPACE<span>EMPIRE</span> <em>command · vue</em></div>
        <template v-if="room.game">
          <div class="cell"><label>TURN</label><b>{{ room.game.turn }}</b></div>
          <div class="cell"><label>ERA</label><b>{{ era }}</b></div>
          <resource-cell label="ENERGY" :stock="stock.energy" :net="net.energy" />
          <resource-cell label="ALLOYS" :stock="stock.alloys" :net="net.alloys" />
          <resource-cell label="METALS" :stock="stock.metals ?? 0" :net="0" />
          <resource-cell label="SCIENCE" :stock="stock.science" :net="net.science" />
          <div class="spacer"></div>
          <div class="cell code"><label>ROOM</label><b>{{ room.session.id.slice(0, 6) }}</b></div>
        </template>
        <div class="spacer" v-else></div>
        <a class="ghost" href="./index.html">3D console</a>
      </header>

      <main v-if="!room.session" class="empty">
        <h1>No room in this tab</h1>
        <p>Join a room in the <a href="./index.html">3D console</a> first — this page reads the session it stores.</p>
      </main>

      <main v-else-if="!room.game" class="empty">
        <h1>{{ room.error ? 'Cannot reach the room' : 'Connecting…' }}</h1>
        <p v-if="room.error">{{ room.error }}</p>
      </main>

      <main v-else class="panels">
        <section class="panel">
          <h2>Worlds <span class="count">{{ myWorlds.length }}</span></h2>
          <world-row v-for="system in myWorlds" :key="system.id" :system="system" />
          <p v-if="!myWorlds.length" class="quiet">No colony yet — land a colony ship.</p>
        </section>

        <section class="panel">
          <h2>Fleets <span class="count">{{ myFleets.length }}</span></h2>
          <fleet-row v-for="fleet in myFleets" :key="fleet.id" :fleet="fleet" :where="nameOf(fleet.system)" />
          <p v-if="!myFleets.length" class="quiet">Nothing in space.</p>
        </section>

        <section class="panel">
          <h2>Path</h2>
          <ul class="goals">
            <goal-row v-for="goal in goals" :key="goal.key ?? goal.label" :goal="goal" />
          </ul>
        </section>
      </main>

      <footer v-if="room.game" class="foot">
        <span class="state">{{ room.error ? room.error : (ended ? 'Turn ended — waiting for the others.' : 'Your move.') }}</span>
        <span class="spacer"></span>
        <button class="ghost" type="button" :disabled="room.busy || !ended" @click="endTurn(true)">Undo end turn</button>
        <button class="primary" type="button" :disabled="room.busy || ended" @click="endTurn(false)">End turn</button>
      </footer>
    </div>`,
};

createApp(Command).mount('#command');
