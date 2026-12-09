# PROMPT (v1, archived) — Terraforming, Divinity-style ground combat, and mining-driven income

> **ARCHIVED 2026-12-08 — SHELVED, NOT IN SCOPE.**
> The owner set the planet surface aside: *"lets put aside planet surface for now archive it shelve it"*.
> The live brief is [`../PROMPT.md`](../PROMPT.md) (v2: sector economy, orbital mining, gas extraction,
> the living station). This file is kept so the design can be resumed without re-deriving it. The files it
> describes are frozen; see Appendix A of the live prompt for the freeze list.

**How to use this file.** Everything below the line is the brief. Paste it into a coding session in
`C:\Users\arkad\Repo_AI\SpaceEmpire` (or hand it to a subagent) without editing. Every fact about the tree
was read out of it at commit `6830a9f` plus the uncommitted tree of 2026-12-08; every balance number is a
**proposal** to be tuned by playtest, never a fact.

---

## 0. The one-sentence goal

Turn three loose ideas — *terraform planets*, *fight on the ground like Divinity: Original Sin 2*, *make
per-turn income visibly depend on how many mining operations you run* — into **one economic loop that a
captain can read off a single panel**:

```
mining operations ──► metals / alloys / energy per turn ──► terraforming projects
        ▲                                                          │
        │                                                          ▼
destroyed ore seams ◄──────── ground battle ◄──────── better worlds (yield, pop, surface)
```

Every feature below must make that loop tighter, not wider. If a change does not feed the loop, it is out
of scope.

## 1. What the game is today (measured, not remembered)

Read these before writing a line. Paths are relative to the repo root.

| File | What it already is |
| --- | --- |
| `public/empire-rules.js` | The whole strategic game as pure arithmetic: tables, galaxy, economy, eras, flight, combat, rivals, victory. No DOM, no clock, no network. |
| `public/tactical-rules.js` | The **space** battle as pure arithmetic: four shield faces, four parts, WEGO sealed plans, 6 ticks per round, momentum, AI. |
| `public/battle3d.js`, `vfx-combat.js` | The space battle's 3D presentation. Draws; decides nothing. |
| `public/surface-map.js` | One world's ground as arithmetic: `buildSurface()` returns the height plan, sea level, flat share, colours. |
| `public/surface-colony.js` | The colony mode: colonists, trades, seven works, food/water/energy/alloys/timber per turn, morale, events. Pure. |
| `public/planet3d.js` | The planet surface view: `TILES_X = 4`, `TILES_Z = 3`, the camera, the placement ray, foliage, ore seams. |
| `public/game.js`, `public/vue/*` | The two consoles. Order sheet, panels, API calls. |
| `lib/app.js` | The authoritative HTTP surface: games, seats, turns. `resolveTurn` runs on the server. |
| `tests/` | `node --test`, 28 files. **274 tests passing**, measured 2026-12-08 (`npm test`, 5.1 s, exit 0) — the README's "203 tests" is stale and should be corrected in P5. `npm run play` flies a scripted captain through a whole match. |

**The exact numbers you will be editing** (verified by reading the files, not from prose):

| Symbol | Where | Value |
| --- | --- | --- |
| `RESOURCES` | `empire-rules.js:26` | `['energy', 'alloys', 'science']` — metals is a separate bank, not an income line |
| `PLANET_TYPES` | `:28` | terran 3/2/1 pop 3 · ocean 2/1/2 pop 3 · barren 2/3/0 pop 1 · volcanic 1/4/0 pop 1 · ice 1/1/3 pop 1 · gas 5/0/1 pop 0 |
| `BUILDINGS` | `:76` | mine +2 alloys · steel +3 · water +2 energy +1 pop · power +4 energy · reactor +2 · lab +2 science · habitat +2 pop · shipyard · shieldgen · station |
| `GROUND` | `:110` | infantry 20 hp / 6 atk · car 26/9 · tank 48/15 · bomber 30/20, each with one stance |
| `ERAS` | `:197` | Industry 120 science / 1 colony · Dominion 320 / 3 · Ascendancy 700 / 5 |
| `MINE_BASE_ORE`, `MINE_ORE_PER_BELT` | `:275` | 2 and 3 → a miner cuts `2 + belt*3` (the helper clamps belt 0–5; authored richness is 0–3) into a 20-metal hold |
| `systemYield` | `:622` | planet yield × `(0.6 + 0.2*size + 0.12*pop)` + building yields |
| `seatYields` | `:636` | gross × era multiplier, minus fleet upkeep |
| `ACTION_POINTS` | `:988` | `{hull: 2, colony: 1, empire: 1}` — one pool per acting thing, refilled at turn end |
| `resolveTurn` | `:1754` | orders → production/queues/pop → industry → fleets → salvos → battles → rivals → end |
| `resolveBattle` | `:1587` | the abstract space battle used when no human is watching |
| `BATTLE.apPerRound` / `apCap` / `ticksPerRound` | `tactical-rules.js:284` | 6 / 12 / 6 |
| `SURFACE_BUILDINGS` | `surface-colony.js:47` | mainbase, barracks, hydro, purifier, power, mine (2 alloys/turn, 1 energy) |
| `yieldOf`, `advance` | `surface-colony.js:426`, `:620` | a work's output at its staffing and morale; the colony's own turn |
| `TILES_X`, `TILES_Z` | `planet3d.js:117` | 4, 3 — the world is the one authored map, repeated |

**What does not exist yet and must not be faked:** the word *terraform* appears nowhere in the code. Ground
combat is a set of abstract rolls (`bombard`, `resolveBattle`, `militiaOf`), not a board. And the three
per-turn resources come from planet type and buildings, while **metals** — the only thing mining actually
produces — arrives through a transport and never appears in an income statement.

## 2. Non-negotiable constraints

These are the repo's own laws. Breaking one is a failed task, not a stylistic choice.

1. **No packages, no bundler, no build step.** Node 22 stdlib on the server; three.js pinned by CDN in the
   page. `package.json` keeps `"dependencies": {}`.
2. **Rules are pure arithmetic.** Every new rule module: no DOM, no `Date`, no network, no `Math.random()`.
   Random draws come from the seeded LCG (`seed * 31 + turn * 9973`). A whole war must be playable in node.
3. **The server decides.** The page paints what it is told; `lib/app.js` validates every order through the
   rules module and refuses what the rules refuse. A view never computes a rule.
4. **Saves keep working.** `data/games/*.json` from before this change must load, play a turn, and be
   written back with the new fields (`migrateState` at `empire-rules.js:525` is the one door).
5. **Do not touch the space battle.** `tactical-rules.js`, `battle3d.js` and `vfx-combat.js` stay as they
   are. This brief adds a *ground* system; it does not port, refactor or "improve" the WEGO one.
6. **Determinism is a feature.** Same seed, same turn, same orders → same state, byte for byte. This is how
   the game is tested and how bugs are reported.
7. **Evidence over assertion.** Every claim in README or CHECKPOINT is a command and its output. Run
   `npm test` and `npm run play` **before** you change anything, and write the baseline count down; you will
   need it to prove nothing regressed.
8. **Do not commit or push.** Leave the tree for the owner; he commits.

## 3. What to steal, and from where

This is the studied part. Take the mechanic, leave the genre. The *verified* column cites what was read
from a primary-ish source during this brief; the rest is design recollection and is labelled as such.

| Game | Mechanic worth taking | Mechanic to refuse | Why |
| --- | --- | --- | --- |
| **Sid Meier's Alpha Centauri** (verified: Wikipedia gameplay — terraforming modifies the effects of individual map squares on movement, combat and resources) | Terraforming as a *permanent, visible* change to what a place is worth | Tile-by-tile terraforming with former units — this game has no tiles at that scale | A planetary stage ladder gives the same fantasy with 1/1000 of the UI |
| **Stellaris** (verified: pops hold jobs, jobs are provided by buildings bound to districts; planet classes and habitability) | Planet class → habitability → population cap; a world's type is a strategic asset | Job micromanagement, 30 resources | We already have `PLANET_TYPES.pop` and `popCap`; terraforming is the missing lever on them |
| **Master of Orion II** (recollection) | Terraforming raises the population cap in steps (barren → tundra → terran → gaia) | Instant terraform on a slider | Steps make each stage a turn-count decision |
| **Divinity: Original Sin 2** (verified: turn-based combat on an action-point pool; high ground; environmental water, ice, oil and fire; separate physical/magic armour that blocks status effects until broken) | AP economy, initiative order, surfaces, dual armour gating statuses, high ground | Initiative randomness, huge skill trees, 4-character party management | This *is* the requested combat feel; every one of those five is cheap to implement on a grid |
| **XCOM / XCOM 2** (recollection) | Cover, overwatch (reserve AP), destructible cover | Hit-chance roulette as the core loop | Cover + destructible ore seams tie combat back into the economy |
| **Age of Wonders: Planetfall** (recollection) | Tactical battle fought on the actual strategic map's terrain | Hex-perfect symmetry | We already own the 3D surface; the board should *be* that place |
| **Endless Space 2** (recollection) | A rival can *de-terraform* your world as a weapon | Whole separate "ruin" system | Optional hook only: a bombard can knock a terraform stage back (see §4.2) |
| **Terra Invicta / Aurora 4X** (recollection) | Mining output limited by **haul capacity**, not just by the mine | Spreadsheet-scale colony management | One bottleneck line in the income panel buys real depth |
| **Civilization VI** (recollection) | Adjacency bonuses | The whole adjacency web | Too many rules for one panel |

The through-line of the study: **the games that feel deep are the ones where one action changes the
number on a panel you were already reading.** Terraforming must change a number the captain already sees;
mining must add a row to a panel he already reads; a ground battle must spend units whose upkeep he
already pays.

## 4. Feature 1 — Terraforming

### 4.1 Player fantasy

"The rock I took at turn 12 is a *garden* at turn 30, and I can see it from orbit."

### 4.2 Rules

Terraforming is a **project on a colony's queue**, not a button: it competes with hulls and buildings for
the same alloy work, and it holds the queue's head until it finishes.

`system.terra = { target, stage, progress, integrity, since }` — a field on the world, not on the seat.

**The ladder** (proposed; every number is a proposal):

| Step | From → to | Era | Alloy work | Metals | Science | Integrity cost |
| --- | --- | --- | --- | --- | --- | --- |
| Cool the crust | volcanic → barren | Industry | 90 | 20 | 30 | — |
| Melt the ice | ice → ocean | Industry | 90 | 20 | 30 | — |
| Seed a biosphere | barren → terran | Industry | 130 | 35 | 60 | — |
| Raise the shelf | ocean → terran | Dominion | 160 | 45 | 120 | — |
| Gaia transformation | terran → gaia | Ascendancy | 220 | 70 | 220 | — |

`gaia` is a **new** entry in `PLANET_TYPES`: `{ energy: 4, alloys: 3, science: 2, pop: 5, habit: true }`.
Adding a type touches `surfaceTypeOf` and `systemYield` only through the table — verify, do not assume.

**Prices are paid as work + a science charge up front.** The science charge is taken from
`seat.stock.science` when the project starts, so terraforming competes directly with advancing an era.
That competition is the feature; if terraforming ends up strictly better than an era, it is mistuned.

**Upkeep and integrity.** A terraformed world costs `2 energy` a turn (`terra.upkeep`), and its biosphere
has `integrity` 100. Each turn:

```
drain = 0
  + (pop > naturalPopOf(type) ? 4 : 0)      // a world carrying more than the type supports
  + (terra upkeep unpaid ? 12 : 0)
  + (bombarded this turn ? 25 : 0)
integrity = max(0, integrity - drain)
if integrity == 0: revert one stage (type back one step, terra = null), log it loudly
```

A terraformed world that is not defended loses its garden. That is the tension that keeps the engineer
honest and hands the admiral something to do.

**Interruption.** `bombard()` already exists (`empire-rules.js:1490`). Add: a salvo against a world with a
running terraform project knocks **40 % off `progress`** (rounded down, never below zero), and the console
says so. It never cancels the project outright — cancellation is the owner's own colony action.

**Visibility.** Rivals' `viewFor` shows `terra: 'active'` but not the target type and not progress. Knowing
*that* a neighbour is greening a rock is information; knowing *what* it becomes is espionage we do not have.

### 4.3 Why this is cheap to make beautiful

`surfaceTypeOf` derives a world's whole ground — sea share, snow line, tree density, palette, sky — from
its type (measured in `README.md`, "One terran world in five is a desert"). Changing `system.type` therefore
changes the planet, *if* the surface cache is keyed on the type. **First task: prove the cache key includes
the type.** If it does not, fix the key — that is a one-line change with a large payoff and no new art.

### 4.4 UI

On the world card: a **Terraform** block — the next legal step, its four prices, turns remaining at this
world's current output, an integrity bar, and a two-column "before → after" of yield and pop cap. The
world's own surface, reopened, is the payoff shot; do not build a new viewer for it.

### 4.5 Acceptance

- A barren world gains `terran` yields and `popCap` exactly one turn after the project finishes (test).
- `pop` never exceeds `popCap` after a *downward* revert; define the clamp explicitly (proposal: pop stops
  growing, and one colonist leaves per turn until it fits) and test it.
- An illegal step is refused by the rules module with a reason string, not silently ignored.
- A salvo during the project subtracts 40 % progress; the log line names the world and the amount.
- An old save without `terra` loads, plays, and writes back.

## 5. Feature 2 — Ground combat, Divinity-shaped

### 5.1 Where it happens, and where it does not

The **space** battle already exists and stays. Ground combat is what happens when a fleet *lands*: today a
landing is resolved by `resolveBattle`/`bombard` arithmetic. New rule:

- **Bombardment stays abstract.** A salvo from orbit damages the ground army and the shield; no board.
  It is the cheap, no-capture option and it already works.
- **Landing opens a board** when a human seat lands troops on a defended world. The board is fought to a
  decision; the winner's survivors are written back into `system.ground`.
- **AI-vs-AI never opens a board.** `npm run play` and the match tests must stay fast: when no human is
  seated, the abstract resolver runs, reading the *same unit tables* so balance cannot drift. State this
  in code comments and test it (an AI-vs-AI landing must complete in well under a second).

### 5.2 The board

Reuse the world the captain is standing on: **one 32 × 32 cell patch of the planet's own surface**, taken
from the tile under the colony, with `surface-map.js` heights as the terrain. This is the Planetfall idea:
the tactical map *is* the strategic place, and a destroyed ore seam is destroyed on both.

Terrain per cell: `height`, `cover` (rock/seam/building), `surface` (see 5.4), `cost` (1 AP, 2 for ice or
steep, impassable for water unless a unit swims).

### 5.3 Units, AP and initiative

Each side may field **2–8 units**. Units are the existing `GROUND` table plus one attacker entry:

| Unit | Side | HP | AP max | Regen | Initiative | Plate | Shield | Move | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Marine (new) | attacker | 18 | 6 | 6 | 6 | 10 | 0 | 4 | lands from a transport, 20 alloys / 4 metals |
| Infantry | either | 20 | 6 | 6 | 5 | 12 | 0 | 4 | the cheap line |
| Scout car | either | 26 | 7 | 7 | 8 | 10 | 0 | 6 | fastest |
| Tank | either | 48 | 5 | 5 | 3 | 30 | 0 | 3 | slow, armoured |
| Bomber | either | 30 | 6 | 6 | 9 | 4 | 10 | 8 | ignores ground cost, cannot hold ground |
| Militia | defender | 14 | 5 | 5 | 4 | 6 | 0 | 3 | `militiaOf` ÷ 8 per stand, no skills |

Rules of the economy, deliberately Divinity's:

- **One pool per unit per turn.** At a unit's turn start: `ap = min(apMax + 3, ap + regen)`. Unspent AP
  carries, capped at `apMax + 3`. Skipping is a real choice.
- **Movement and attacks share the pool.** Step 1 AP (2 on ice/steep), attack 3 AP, skill 2–5 AP.
- **Initiative order** is recomputed every round, descending, ties by seat then unit id. A **Delay** action
  (2 AP) moves the unit one slot later. No re-rolls, ever.
- **Two armours gate everything.** Damage is `kinetic` or `energy`; plate absorbs kinetic, shield absorbs
  energy, both 1:1. **A status effect is refused while the matching armour is above zero** (Divinity's rule,
  verified). Armour does not regenerate in battle.
- **High ground:** +1 damage per 2 height levels above the target for ranged attacks; line of sight is
  blocked by smoke and by terrain two levels higher than both ends.
- **Cover:** a cell with `cover` gives −25 % incoming ranged damage from the opposite side. Cover is
  destructible: a saturate/breach skill removes it, permanently, on the strategic map too.

### 5.4 Surfaces — the signature

Eight surfaces: `none`, `water`, `oil`, `fire`, `poison`, `ice`, `smoke`, plus `electrified` as a *state of
water*. Resolution order each round is **fixed** so the game is deterministic and teachable:

1. fire spreads to adjacent flammable cells (foliage, oil, a wooden work)
2. oil adjacent to fire ignites
3. electrified water deals 6 energy and stuns for one round
4. ice adjacent to fire melts to water
5. smoke decays one step
6. statuses tick (burning 5, poison 4, chilled → 2 AP per step, suppressed → −2 AP next turn)

Skills that write surfaces are the point: a tank's *Saturate* leaves fire, a bomber's *Strafing run* leaves
fire in a line, a marine's *Frag* leaves smoke. Every skill table entry names what it leaves behind.

### 5.5 Skills (2–3 per unit; all data, no `switch`)

| Unit | Skill | AP | Cooldown | Range | Effect | Leaves |
| --- | --- | --- | --- | --- | --- | --- |
| Marine | Breach | 3 | 2 | 1 | 9 kinetic, ignores cover | — |
| Marine | Suppress | 3 | 3 | 4 | 4 kinetic, target −2 AP next turn | smoke |
| Infantry | Dig in | 2 | 0 | self | +50 % plate until next turn | — |
| Infantry | Volley | 3 | 0 | 2–5 | 8 kinetic | — |
| Infantry | Frag | 3 | 2 | 3 | 10 kinetic in 1-cell radius | smoke |
| Scout car | Screen | 2 | 0 | self+adjacent | allies −20 % ranged damage taken | — |
| Scout car | Rush | 2 | 2 | self | +3 cells of movement this turn | — |
| Tank | Saturate | 4 | 3 | 4, cone | 14 kinetic, destroys cover | fire |
| Tank | Armour up | 2 | 2 | self | +40 plate | — |
| Bomber | Strafing run | 4 | 3 | line of 4 | 12 energy | fire |
| Bomber | Recon | 1 | 2 | 6 | reveals the area for the side | — |

Era gates on skills are allowed; keep the first pass to era 0–1 so the first battle is legible.

### 5.6 Outcome, and what it writes back

Battle ends when a side has no units, or at **12 rounds** (defender holds). Attacker wins by standing a
unit on the colony's base cell with no defender alive.

Write-back, all of it:

- surviving units keep their HP into `system.ground` (damaged armour does not persist — say so in README)
- destroyed units are removed and their alloys are *not* refunded
- **a destroyed ore seam reduces the world's mining capacity by one operation** — the bridge back to §6
- a won landing flips `system.owner`; a lost one leaves the colony and logs the casualties

### 5.7 UI

Full-window overlay, like the space battle. Initiative ribbon across the top (unit glyphs in order), AP pips
on the selected unit, a 1–6 skill bar, a surface legend, an end-turn button, and an **Auto** toggle that
hands the rest of the battle to the greedy AI. Keyboard: Tab cycles units, 1–6 pick a skill, Space ends the
turn. One pointer target ≥ 44 px. The camera is the planet's existing one — do not build a second one.

## 6. Feature 3 — Income that visibly depends on mining operations

### 6.1 The model

Two layers, one statement.

**Extraction (metals).** A world's asteroid belt supports **at most `min(belt, 3)` mining operations**,
where `belt = beltOf(system)` — the existing helper clamps to 0–5, authored richness is 0–3, and slots are
capped at 3 so a rich rock is good but never absurd. Operations are:

| Operation | Cost | Yield per turn | Notes |
| --- | --- | --- | --- |
| Mining rig (new building, Industry) | 70 alloys, 15 metals, 1 energy upkeep | `2 + belt` metals into the system's ore buffer | stationary, no escort needed |
| Asteroid miner (existing hull) | unchanged | `2 + belt*3` into its 20 hold | mobile, needs a transport, kills nothing |

Buffer → bank needs **haul**: a transport lands `capacity` per trip. So:

```
extracted = Σ rigs (2 + belt) + Σ miners (2 + 3*belt)
landed    = min(extracted + carried, Σ transports' capacity reaching a yard)
held      = extracted - landed        // stays in the buffer, visible, capped at 40
```

**Surface (alloys/energy/science).** Existing `systemYield` and the colony mode's `yieldOf` stay the
source of truth. Terraforming changes them by changing the type; mines stay mines.

**One statement.** New pure function `incomeOf(state, seatId)` returns:

```js
{
  energy, alloys, science, metals,           // totals, what resolveTurn banks
  rows: [                                     // one row per operation, the panel's content
    { system: 's7', kind: 'rig',  yields: { metals: 5 }, upkeep: { energy: 1 }, bottleneck: null },
    { system: 's7', kind: 'haul', yields: { metals: 3 }, bottleneck: '2 held in orbit — no transport' },
    { system: 's3', kind: 'mine', yields: { alloys: 2 } },
  ],
  bottlenecks: ['s7: ore waits in orbit'],
}
```

`resolveTurn` banks the totals from this function only. The panel prints the rows. **There is exactly one
place that computes income**, and it is the one the server uses — no second truth, ever.

### 6.2 Why a bottleneck line matters

It converts "I have 5 rigs" into "I have 5 rigs and 2 transports, and one of them is idle". It is the
cheapest possible logistics model: one integer subtraction, one console line, and the player learns to
build haulers. Cap `held` at 40 so a forgotten transport cannot bank the game.

### 6.3 UI

A **This turn** panel beside the stock: grouped by system, one row per operation, a subtotal per resource,
then the net after upkeep. Colour only the bottlenecked rows (amber) and the negative net (red). No pie
charts, no sparklines, no tooltips that hide numbers.

### 6.4 Balance targets (proposed — measure them, then tune)

| Turn | Alloys/turn | Metals/turn | Energy net | How you are supposed to get there |
| --- | --- | --- | --- | --- |
| 5 | 5–10 | 4–8 | ≥ 0 | homeworld + 1 mine + 1 miner |
| 20 | 18–25 | 10–16 | ≥ 0 | 4–5 worlds, 2 rigs, 2 miners, 2 haulers |
| 40 | 40–60 | 20–30 | ≥ 0 | 8 worlds, a terraform finished, 4 rigs, 3 haulers |

A new `tools/balance.mjs` plays **200 headless AI-vs-AI matches** and prints the median curve plus the p10
and p90 per turn. `npm run balance` runs it. The test suite asserts only the *shape* (income grows
monotonically and stays in band), never the median — medians move with every tuning.

## 7. File plan (what to add, what to change)

New, all pure unless stated:

| File | Content |
| --- | --- |
| `public/terraform-rules.js` | `TERRAFORM` ladder table, `canTerraform`, `startTerraform`, `advanceTerraform` (called from `resolveTurn`), `revertStage` |
| `public/income-rules.js` | `incomeOf`, `extractionOf`, `haulOf`, `bottleneckReport` |
| `public/ground-rules.js` | board build from a surface patch, units, initiative, `legalActions`, `applyAction`, surface phase, `outcome`, `replay` |
| `public/ground-3d.js` | the board's presentation: reuse `planet3d`'s scene, camera and materials |
| `tests/terraform.test.js` | the ladder, prices, integrity, interruption, clamp |
| `tests/income.test.js` | extraction, haul cap, `held` cap, bottleneck strings, one-truth property |
| `tests/ground.test.js` | AP carry, initiative, armour gating, surfaces order, replay determinism, outcome write-back |
| `tools/balance.mjs` | the 200-match curve printer |

Changed, minimally:

- `empire-rules.js` — `PLANET_TYPES.gaia`; `BUILDINGS.rig`; `GROUND.marine`; `incomeOf` wired into
  `resolveTurn` step 2; terraform advance in the same step; `bombard()` progress hit; `migrateState`.
- `lib/app.js` — `POST /api/games/:id/terraform`, `POST /api/games/:id/ground` (one action), token-checked,
  rules-validated, 409 when the battle is not yours to move.
- `public/game.js` + the Vue console — the Terraform block and the This-turn panel; the battle overlay is
  mounted from `ground-3d.js`.
- `README.md`, `CHECKPOINT.md` — append; the owner's own words stay quoted.

## 8. Order of work (each phase ends green and shippable)

**P0 — baseline (30 min).** `npm test` and `npm run play`; write the test count and the winning turn into
CHECKPOINT. The starting point on 2026-12-08 was already measured: **274 tests, 0 failures, 5.1 s**. No code.

**P1 — income (the ask, first).** `income-rules.js` + tests + panel + `resolveTurn` wiring. Ship it alone:
the game must be playable and *only more legible* at the end of this phase. Gate: an income panel whose
rows sum exactly to what `resolveTurn` banked (test), and `npm run play` still wins.

**P2 — terraforming.** Ladder + queue item + art swap + interruption + integrity. Gate: a match that
starts barren and ends terran, with the yields changing on the right turn.

**P3 — ground rules, headless.** `ground-rules.js` + tests, no UI. Gate: two scripted armies fight 100
seeded battles; no exceptions; every battle replays to an identical state hash; AI-vs-AI landings still
resolve abstractly in < 1 s.

**P4 — ground UI.** `ground-3d.js`, endpoints, overlay, Auto. Gate: a human landing fought through the
page, written back to the strategic state, and the world's ore capacity actually dropping when a seam dies.

**P5 — balance and records.** `tools/balance.mjs`, tune the tables, rerun the playthrough, append README
and CHECKPOINT with measured numbers, and mirror the decision into the AI repo's own records (ADR +
worklog) per that repo's rules.

## 9. Tests that must exist before you claim success

1. **Income is one truth.** For 20 random seeded states, `sum(incomeOf(...).rows)` equals exactly the delta
   `resolveTurn` applied. Not approximately.
2. **Haul is the cap.** 5 rigs and 0 transports produce 0 landed metals and the panel says why.
3. **`held` never exceeds 40.**
4. **Terraform order.** Illegal step refused; legal step changes yields on the following turn, not the
   turn it finishes.
5. **Integrity revert.** Starve a terraformed world of energy for 9 turns; it reverts one stage exactly
   once, not repeatedly.
6. **Bombardment costs 40 %.** Assert the number, not the log string.
7. **Downward clamp.** Reverting terran → ocean never leaves `pop > popCap`.
8. **AP carry.** A unit that spends nothing has `apMax + 3` — not `apMax + regen`.
9. **Armour gates statuses.** A full-plate unit refuses to burn; a stripped one burns.
10. **Surface order.** Fire → oil → electrified → ice → smoke resolves in that order for a hand-built arena.
11. **Replay.** A recorded 12-round log replays to the same hash.
12. **Save migration.** A save from before the change loads, turns, and round-trips.
13. **No board for AI.** `npm run play` duration does not materially change.
14. **Server authority.** An action for a unit that is not yours, or after the battle ended, is 409.

## 10. Traps this repo has already paid for

- **Two combat systems drift.** The ground board and the abstract resolver must read the *same* `GROUND`
  table. If a unit's HP is written twice, it will disagree within a week.
- **The surface cache.** Terraforming is invisible if the ground is keyed on the system id alone. Check the
  key before you build the UI.
- **The colony mode already computes per-turn yields** (`yieldOf`). Do not create a third economy — have the
  sector's income rows *call* it for surface works, or document the seam in one comment where both meet.
- **`planet3d.js` is 127 KB and owns its scene.** The ground board must be a layer inside that scene, not a
  second renderer. A second renderer means a second camera, a second raycast, and two places to fix.
- **A 400-cell world across 12 tiles** — the battle patch must name its coordinates through `tiledWorld`,
  never by raw index, or the same battle will be fought on a different tile after a reload.
- **A green `npm test` does not prove the page works.** Open the page and land troops; the console will tell
  you what the test could not.
- **Do not silence the AI.** An opponent that never terraforms and never lands makes all of this invisible
  in a single-player match. Give `aiOrders` three cheap heuristics: build a rig when idle, start the cheapest
  legal terraform when science is above the era price, land when its fleet outguns the militia by 2:1.

## 11. Definition of done

- [ ] `npm test` green, count ≥ baseline, with the 14 test groups of §9 present.
- [ ] `npm run play` still wins inside the same turn window as baseline (±5 turns).
- [ ] `npm run balance` prints three curves that stay inside the §6.4 bands.
- [ ] A human landing is fought in the browser, end to end, and writes back.
- [ ] A barren world becomes terran in a real match and its yields change on the panel.
- [ ] The income panel's rows sum to the banked delta, in a screenshot and in a test.
- [ ] Old save loads; a new save loading in an old build is *not* required, and is stated as a known limit.
- [ ] README has a new section per feature with measured numbers; CHECKPOINT has the evidence table.
- [ ] No dependency added; no build step; `tactical-rules.js` and `battle3d.js` untouched by diff.
- [ ] At the end of the answer: what was **not** verified.

## 12. Decisions taken here, and the ones left to the owner

Taken (change only with a recorded reason):

1. **Sequential initiative combat, not WEGO** — the brief names Divinity, and WEGO already exists one
   layer up. Two WEGO systems would blur the game's identity.
2. **Ground board on the strategic world**, one tile patch, 32 × 32.
3. **Terraforming is a queue project with a science charge**, not a slider and not a building.
4. **Mining is capped by belt slots and by haul**, not by a global multiplier.
5. **`gaia` is a new planet type**, not a modifier flag.
6. **The abstract resolver survives** for AI seats and for bombardment.

Left to the owner (each has a default, so the agent is never blocked):

| Question | Default if unanswered |
| --- | --- |
| Should a won landing capture the world outright, or need a second turn of occupation? | Capture outright |
| May a rival *de-terraform* by bombardment beyond the 40 % progress hit? | No — progress only, first pass |
| Should the battle use hexes? | No — square 8-neighbour, the surface map is square |
| Is there a naval/orbital layer to the ground battle? | No — the space battle is the orbital layer |
| Should transports be consumed in a landing? | No — they stay, empty |
| Does the tactical AI get difficulty levels? | One level, greedy, first pass |

## 13. References

Verified during this brief:

- *Sid Meier's Alpha Centauri* — Wikipedia, gameplay: terraforming modifies the effects of individual map
  squares on movement, combat and resources.
- *Stellaris* — Wikipedia, gameplay: populations hold jobs, jobs come from buildings bound to districts;
  planet classes and habitability; six main resources plus strategic ones.
- *Divinity: Original Sin II* — Wikipedia, gameplay: turn-based combat on an action-point pool; high ground
  and environmental water/ice/oil/fire; separate physical and magic armour that blocks status effects
  until destroyed.

Design recollection, not verified line-by-line (treat as inspiration, do not quote as fact): Master of
Orion II's terraform steps, XCOM's cover/overwatch, Age of Wonders: Planetfall's tactical-on-strategic-map,
Endless Space 2's de-terraforming, Terra Invicta/Aurora 4X haul-limited mining, Civilization VI adjacency.

---

*Written 2026-12-08. Facts about the tree are measured from `C:\Users\arkad\Repo_AI\SpaceEmpire` at
`6830a9f` plus the working tree; every balance figure is a proposal to be replaced by a playtest number.*
