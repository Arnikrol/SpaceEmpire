# PROMPT — Sector economy: orbital mining, gas extraction, the living station

**Status: v2, 2026-12-08.** This supersedes v1, which is archived at
[`docs/archive/PROMPT-v1-planet-surface.md`](archive/PROMPT-v1-planet-surface.md) and **shelved** (see
Appendix A). Nothing has been implemented; this file is the brief.

> **What has shipped from this brief (2026-12-08, later the same day).** P1–P4 are in the tree and
> green: `fields-rules.js` + `income-rules`-in-`empire-rules` (`incomeOf`/`resolveEconomy`), the station
> and its four rungs, modules on berths, platforms on fields with reserves and survey, scoops piping gas,
> polymers, crew and life support, the build menu (`economy-panel.js`) and the sector view's markers
> (`battle3d.js`'s `economy()`). `npm test` is **297 pass**. One deviation was forced by playtest and is
> recorded: **the station sends a five-ore shuttle** (a platform alone is never a dead end). The rival AI
> originally built nothing; after a hundred headless matches it opens with a miner and a hauler, raises
> modules and platforms, sizes its gas to its crew, checks it has people to run a machine before it buys
> one, and masses its fleets — the numbers and every defect behind them are in `CHECKPOINT.md`. What it
> still cannot do is *win*: 98 of 100 matches reach the harness cap with every rival alive.

**How to use this file.** Everything below is the brief. Paste it into a coding session in
`C:\Users\arkad\Repo_AI\SpaceEmpire` (or hand it to a subagent) without editing. Every fact about the tree
was read out of it on 2026-12-08 at commit `6830a9f` plus the uncommitted working tree; every balance
number is a **proposal** to be replaced by a playtest number.

## INTERROGATION

**Round 1, 2026-12-09.** The owner answered five of six in his own words (quoted below, English as he wrote
it). Two rows are still open: **#1**, which blocks every artefact, and **#5**, where he asked what the
decision means before choosing.

| # | question | decision it unblocks | answer / default | status | blast radius if wrong |
|---|---|---|---|---|---|
| 1 | The tree lost the orbital economy in a history rewrite on 2026-12-09 — restore, rebuild or stay on HEAD? | every artefact below; nothing can be coded until this is settled | **restore** — owner unavailable twice, so the default holds: replay the logged writes from 2026-12-08 20:00 (the economy line only) onto HEAD | assumed | rebuilding re-walks the 8 defects the 100 matches found (a day); staying on HEAD ships a surface game with no sector economy |
| 2 | Is a match won by destroying every rival, or by holding 8 worlds? | `victoryCheck`, the balance harness | **take every enemy system** — the owner took the dominion row back on 2026-12-09: a rival is beaten when it holds nothing. The dead `VICTORY_SYSTEMS` constant is deleted | answered | elimination is slow: 83 of 100 headless matches still reach the cap |
| 3 | When a world falls, what does the conqueror inherit? | `claimSystem`, every station and op | **"they inherit what wasnt destroyed after capture"** — implemented: the station, its modules and the belt change flags intact | answered | — |
| 4 | Can a fleet hurt the orbital economy? | `bombard`, the station's defences, capture of a station | **"destroy the main base, or after its defences are down capture it if the enemy fleet in the system is wiped out"**, and *"once shields are down it stops firing and can be captured by a boarding party"* — implemented as `STATION_DEFENCE` + `boardProblem`/`boardStation` | answered | — |
| 5 | Module tiers: `moduleYieldOf` multiplies ×1/×1.5/×2.25 but nothing ever writes a tier | `MODULES`, `moduleProblem`, the panel | **delete** one tier — explained on 2026-12-09, owner unavailable for the choice, so the default holds and is **not yet applied** | assumed | a dead multiplier reads as a feature; a real upgrade system is a price, a cap and a UI (L, not S) |
| 6 | A station that outgrows its banks loses crew — rule or bug? | `CREW`, `housingOf`, `staffPlan`, `resolveEconomy`, the panel | **crew live in the settlements; housing is not required.** Implemented: the ceiling is the colony's people plus any habitat ring, and unassigned crew wait at the main base | answered | — |

self-answered: is `VICTORY_SYSTEMS` live? -> grep, 1 occurrence, never read. Does capture inherit the
orbital economy? -> read `claimSystem`, nothing orbital is touched. Do module tiers have a writer? ->
grep `module.tier`, read only; `placeModule` writes tier 1. Does the terrain the economy needs still
exist? -> `sectorTerrain` is present at `tactical-rules.js:580`, so only the economy above it was lost.

### What changed from v1

| v1 | v2 |
| --- | --- |
| Planet surface as a play surface (colony mode, ground combat, terraforming) | **Shelved and archived.** Files frozen, tests must stay green, no new work |
| Space battle untouched, ground combat added | Space battle untouched, **no ground combat** |
| Income = planet type + buildings | Income = **mining operations placed on the sector map** + modules + conversions |
| Main base was an abstract building on a world | **Main base is a station in orbit, a 3D object you can see and build onto** |
| — | **Chemical extraction from nebula banks** is a second, differently-limited resource stream |
| — | **A living station**: crew, housing, food, life support, staffing, morale |
| — | **One build menu** for everything buildable, driven by data |
| — | **A development path**: station levels, module tiers, era gates |

---

## 0. The goal in one paragraph

Make the **sector map** the place where the economy happens. A colony ship arrives, docks and unfolds into
a **station** you can see in orbit; you raise **modules** on its berths, anchor **mining platforms** on
asteroid fields and **gas scoops** inside nebula banks, and a **living crew** in the station operates all
of it. Everything the captain builds is a 3D object at a real place in the sector, every object appears as
a row in a single income statement, and the station itself grows through four visible levels.

```
                      ┌──────────── berths (modules) ────────────┐
                      │ habitat · hydro · power · refinery · …    │
   crew ── staffs ───►└───────────────────┬──────────────────────┘
    ▲                                    │
    │ life support                       ▼            alloys / energy / science
    │ (food, volatiles)            income statement ──────────────────────────► stocks
    │                                    ▲
    │                                    │
  nebula bank ──gas scoop──► volatiles ───┘
  asteroid field ──platform──► ore ──hauler──► ore bank
```

The loop a player should feel: *more crew → more modules → more ore and gas → more berths and tiers →
more crew*. Every link is one number on one panel.

## 1. What exists today (measured, not remembered)

| File | What it already is |
| --- | --- |
| `public/empire-rules.js` | The strategic game as pure arithmetic: tables, galaxy, economy, eras, flight, combat, rivals, victory. No DOM, no clock, no network. |
| `public/tactical-rules.js` | The **space battle** as pure arithmetic — and, importantly, `sectorTerrain(system)` at `:580`, which already generates a sector's rock field and gas banks. |
| `public/battle3d.js` | Draws the sector and the battle. Decides nothing. |
| `public/game.js` | The console. Line `:1255` already builds `sectorTerrain(system)` per system for the peacetime sector view — **that is the scene this brief extends**. |
| `public/planet3d.js`, `surface-*.js`, `foliage*.js` | The planet surface. **Frozen** (Appendix A). |
| `lib/app.js` | The authoritative HTTP surface. `resolveTurn` runs on the server. |
| `public/models/` | The art, already downloaded — see the inventory in §1.3. |

### 1.1 The sector is already a generated place — reuse it

`sectorTerrain()` returns, deterministically, per system (key = `` `${system.id}|${system.type}` ``):

- `rocks: [{ id, x, y, z, r }]` — up to **3 000 stones**, arranged by one of four seeded topographies
  (`belt`, `clusters`, `stream`, `sparse`), never closer to the world than half the way to the star, never
  in the deployment lanes, no stone bigger than `0.42 ×` the world's radius.
- `nebulas: [{ id, x, y, z, r }]` — **8 to 14 gas banks**, each `2 000–3 200 × SECTOR_SCALE` across, kept
  off the world, off the star and off the lanes, and spaced so two banks read as two places.
- `star`, `planet`, `kind`, `key`.

**This is the mining map, and it already exists.** The new work is to *group* the stones into fields, hang
an economy on the groups, and draw the things placed on them. Do not generate a second terrain.

### 1.2 Placement arithmetic already exists

| Symbol | Where | Meaning |
| --- | --- | --- |
| `STATION_MIN` | `empire-rules.js:853` | a mark keeps clear of the world |
| `STATION_MAX` | `:874` | and inside the sector's rim |
| `stationFloor(system)` | `:871` | `max(STATION_MIN, worldRadius × 1.12)` — the near limit is this world's size |
| `worldRadiusOf(system)` | `:865` | `377 + 71 × size`, in sector units |
| `stationMark(point, near)` | `:889` | pulls any point into the legal band along its own bearing |
| `stationProblem(state, seatId, order)` | `:910` | the refusal, as a human sentence, or `null` |
| `flyStations(state)` | `:968` | a hull glides to its mark over a turn |

A station berth and a mining platform are the same kind of thing: **a mark in the legal band with a
reason string when it is illegal**. Use these functions; do not invent a second placement rule.

### 1.3 The art is already on disk — no downloads needed

Measured from `public/models/manifest.json` and the folders:

| Use | File (all present) |
| --- | --- |
| The station (capital, level 1–2) | `stations/freeport-space-station.glb` |
| The station (level 3–4, bigger) | `stations/space-station-3.glb`, `stations/sci-fi-space-station.glb` |
| Mining platform at a field | `stations/space-station-asteroid-mining-facility.glb` |
| Module kit on the berths | `stations/space-station-modules.glb` |
| Outpost / light station | `stations/iss-international-space-station.glb`, `stations/space-station-x.glb` |
| Loose asteroid dressing | `props/asteroid.glb`, `props/asteroid-42.glb`, `props/asteroid-low-poly.glb` |

Note: the existing manifest `buildings` map already points ground keys (`mine`, `steel`, `station`,
`shieldgen`, `shipyard`) at those station GLBs. That map belongs to the frozen surface. **Add a new
`modules` section to the manifest** for the orbital set and leave `buildings` alone.

### 1.4 The economy you are editing

| Symbol | Where | Value |
| --- | --- | --- |
| `RESOURCES` | `empire-rules.js:26` | `energy`, `alloys`, `science` (income); `metals` is a bank |
| `PLANET_TYPES` | `:28` | terran 3/2/1 pop 3 · ocean 2/1/2 · barren 2/3/0 · volcanic 1/4/0 · ice 1/1/3 · gas 5/0/1 pop 0 |
| `BUILDINGS` | `:76` | mine +2 alloys · steel +3 · water +2 energy · power +4 · reactor +2 · lab +2 · habitat +2 pop · shipyard · shieldgen · station |
| `MINE_BASE_ORE`, `MINE_ORE_PER_BELT` | `:275` | 2 and 3 |
| `miningYield(system)` | `:602` | `2 + belt × 3` metals per miner, into a 20 hold |
| `systemYield` | `:622` | planet yield × `(0.6 + 0.2·size + 0.12·pop)` + building yields |
| `seatYields` | `:636` | gross × era multiplier, minus fleet upkeep |
| `ACTION_POINTS` | `:988` | `{ hull: 2, colony: 1, empire: 1 }` |
| `resolveTurn` | `:1754` | orders → production/queues/pop → industry → fleets → salvos → battles → rivals → end |
| `militiaOf` | `:1475` | `10 + size·5 + pop·2` |
| `BATTLE.apPerRound` | `tactical-rules.js:284` | 6 (space battle — do not touch) |

Baseline, measured 2026-12-08: `npm test` → **274 tests, 274 pass, 0 fail, 5.1 s, exit 0**.

## 2. Non-negotiables

1. **No packages, no bundler, no build step.** Node 22 stdlib; three.js pinned by CDN. `"dependencies": {}`
   stays.
2. **Rules are pure arithmetic.** No DOM, no `Date`, no network, no `Math.random()`. Seeded LCG only
   (`seed·31 + turn·9973` style, as the repo already does).
3. **The server decides.** `lib/app.js` validates every order through the rules module and returns the
   refusal string it produced. A view never computes a rule, and never invents a reason of its own.
4. **One income truth.** One pure function produces both the totals `resolveTurn` banks and the rows the
   panel prints. Never a second place that adds yields.
5. **Do not touch the space battle.** `tactical-rules.js` may be **imported** (`sectorTerrain` is the
   map); it may not be modified, nor may `battle3d.js`'s combat choreography or `vfx-combat.js`.
6. **The planet surface is frozen** (Appendix A): no edits to `planet3d.js`, `surface-*.js`, `foliage*.js`,
   `colony-panel.js`; their tests must keep passing.
7. **Saves keep working.** Old `data/games/*.json` loads, plays a turn, writes back — `migrateState`
   (`empire-rules.js:525`) is the only door.
8. **Determinism is a feature.** Same seed + same orders → same state. Fields, berths, reserves and crew
   events are all derived, never random at render time.
9. **Evidence over assertion.** Every number in README/CHECKPOINT is a command and its output.
10. **Do not commit or push.** Leave the tree to the owner.

## 3. What to steal, and from where

| Game | Mechanic worth taking | Refuse | Why it fits here |
| --- | --- | --- | --- |
| **Sins of a Solar Empire** (verified: metal *"gathered by building extractors on metallic asteroids"*, crystal *"mined from asteroids"*; the map is a 3D web of planets, asteroid clusters and dust) | Extractors as **physical structures on asteroid bodies**; structures ring a planet | Real-time pacing, three currencies | This is literally the requested feature, and the sector is already a 3D web of clusters |
| **Stellaris** (verified: planets carry resources "exploited by the stellar empire that owns the system"; pops hold jobs provided by buildings bound to districts) | Pops → jobs → building output; habitats as places that hold population | Thirty resources, sprawl | The living station *is* pops+jobs on one platform |
| **Distant Worlds** (recollection: mining stations at asteroids and gas clouds, freighters doing the hauling) | The **mine → freighter → depot** chain; gas as a distinct stream | Automation-everything | The haul bottleneck is what makes platforms more than a passive number |
| **EVE Online** (recollection: barges in belts with ore holds; specialised scoops for gas clouds) | Belt mining with a hold, and **gas harvested differently from ore** | Player-driven market | Ore is hauled, gas is piped — two logistics models, two lessons |
| **Master of Orion II** (recollection: star bases, orbital batteries, colony upgrades) | Station tiers that gate hull size | Doom stacks | Levels are the visible development path |
| **Terra Invicta** (recollection: stations assembled from modules on slots) | Modules on berths, each with upkeep | Orbital mechanics sim | Berths make the station grow outward, visibly |
| **Surviving Mars / Frostpunk** (recollection: life-support loops with failure states) | Food + air as a **per-turn drain that can fail** | Citizen micromanagement | Gives the crew something to die of |
| **Endless Space 2** (recollection: system development levels, strategic resources) | A single "development level" that unlocks, not a tree | Luxury-resource zoo | One ladder panel is readable at a glance |
| **Civilization VI** (recollection: district slots) | Slot caps | Adjacency webs | Berths cap the station; fields cap the mining |

The rule the study gives: **a base builder is legible when every object on the map has exactly one row in
the ledger.** If a module has no row, it should not exist.

## 4. The sector map as the play surface

### 4.1 Three kinds of anchor

Every buildable thing needs a legal anchor, and there are exactly three:

| Anchor | Where | Found by |
| --- | --- | --- |
| **Berth** | a ring around the station mark, `berths = f(level)` | `stationMark()` + level geometry |
| **Field** | the centre of a group of asteroids, derived from `sectorTerrain().rocks` | `fieldsOf(system)` |
| **Bank** | the centre of a nebula sphere, inside 80 % of its radius | `sectorTerrain().nebulas` |

### 4.2 `fieldsOf(system)` — the one new geography

3000 stones are not 3000 mining sites. Group them:

```
fieldsOf(system):
  terrain = sectorTerrain(system)               // import, never regenerate
  group stones whose centres are within fieldReach(stone) of each other
    (fieldReach = r × SECTOR.fieldReach, i.e. 4.6 radii — the repo's own idea of "a field")
  union-find over a spatial hash with cell = max fieldReach; O(n), not O(n²)
  for each group of >= 3 stones:
    field = {
      id: `${system.id}:field-${i}`,
      x, y, z,                    // centroid, rounded
      spread,                     // max distance from centroid, so the ring reads right
      stones,                     // count
      richness,                   // 1..3, from stone count and mean r — see §6.2
      reserve,                    // ore left, see §6.2
      surveyed: [],               // seat ids that have surveyed it
    }
  return fields sorted by size, descending
```

**Cache it** by `${system.id}|${system.type}` (the same key `sectorTerrain` uses) for the life of the
process. A 3000-stone union-find must finish in **< 5 ms**; measure it and put the number in the README.

A field is a *place*, so it must not shimmer: same system, same fields, same order, every time, in node
and in the browser.

### 4.3 Where the station sits

```
baseMark(system) = stationMark({ x: 0, y: worldRadiusOf(system) * 1.35, z: 0 })
```

`1.35 ×` the world radius is above `stationFloor` (`1.12 ×`), so it is legal; the point is derived, so it
never needs saving. Berths then sit on rings:

```
berth(i, level) = baseMark + ringRadius(level) * (cos θ, 0.16 * sin θ, sin θ)
θ = 2π·i/n + stationYaw(system)      // stationYaw is seeded from the system id
ringRadius(level) = worldRadiusOf(system) * (1.35 + 0.22 * (level - 1))
```

Level 1 has 4 berths on the first ring, level 2 adds a second ring of 4, and so on. The station therefore
**grows outward** as it levels, which is the point of the whole development track: a captain sees the
investment without opening a panel.

Berths must respect `STATION_MAX` on a size-5 world — clamp `ringRadius` and assert it in a test.

### 4.4 Placement UX (one pattern, three anchors)

1. Click a build-menu row → the sector view enters **place mode**.
2. Legal anchors light: fields get a ring + their richness (if surveyed), banks glow, empty berths pulse.
3. The ghost follows the pointer, **snapping** to the nearest legal anchor within a screen-space radius.
4. Green when legal, red when not — and when not, the rules module's own sentence is shown:
   `"a platform lies on a stone, not in open sky — pick a field"`.
5. Click places it (paid immediately), Escape cancels, right-click removes your own structure for a 25 %
   refund.
6. A placed object is a mesh at the anchor's coordinates with the anchor's own yaw, drawn from the
   manifest's `modules` map, **falling back to a procedural stand-in** when the GLB is missing (the repo
   already does this everywhere — keep it).

## 5. Feature A — the colony ship becomes a station

Same rule as today, new place: **the colony ship is the station.**

- A colony ship ordered to land on a world of its own or an unowned one docks at `baseMark(system)` and
  **unfolds** there: `system.station = { level: 1, berths: 4, modules: [], since: turn }`, the world is
  claimed, and the hull is spent. It costs exactly what it costs today (`BUILDINGS.mainbase` = the colony
  ship's price, `empire-rules.js:76`) — the conversion *is* the payment. Do not add a second price.
- The station is where a hull is laid down (`hasShipyard` becomes `hasYard`: a station always has one
  berth free for hulls at level ≥ 1 — the old rule that "no hull leaves a world without a yard" survives,
  now satisfied by the station itself).
- The station is where an era is advanced (`mainBaseOf` now means *your capital station*); keep the
  existing milestone rule unchanged.
- **Visual**: the docking is a 2-second choreography — the colony hull slides to the mark and dissolves as
  the station mesh fades in. Reuse the existing plume/scale helpers; no new shader.
- **One station per world.** A second colony ship builds its own station on its own world; the seat's
  *capital* is the station on the world holding `mainbase`, and it is the only one that can advance eras.

## 6. Feature B — orbital mining at asteroid fields

This is the detailed mechanic. Read it as rules, not flavour.

### 6.1 Prospecting

Richness and reserve are hidden until surveyed.

- Parking **any** hull of yours at a field's mark for one full turn marks `field.surveyed.push(seatId)`.
  A scout is the natural choice (it costs 1 upkeep and has nothing else to do).
- Building on an **unsurveyed** field is allowed but runs at **half rate** — you are mining blind. The
  panel says `unsurveyed — half yield`.
- A surveyed field's numbers are known to that seat only (`viewFor` strips them for rivals). The map ring
  shows `?` for unsurveyed fields; rivals see `?` too, always.

### 6.2 What a field is worth

```
richness = 1 + (stones >= 40 ? 1 : 0) + (meanRadius >= 0.7 * maxRadius ? 1 : 0)   // 1..3
reserve  = richness * 220                                                          // 220 / 440 / 660 ore
slots    = min(richness, 3)                                                        // platforms a field holds
```

A rich field is a **place worth taking**; a thin one is a stopgap. In a 55-turn match a richness-3 field
worked by three platforms (15 ore/turn) runs dry in **~44 turns** — late-game depletion, not early
frustration. Say the number in the panel: `reserve 660 · 44 turns at this rate`.

### 6.3 The mining platform

| Property | Value (proposal) |
| --- | --- |
| Cost | 70 alloys · 15 metals · 2 polymers |
| Staff | 2 crew |
| Upkeep | 1 energy |
| Output | `(2 + richness) × staffing × (surveyed ? 1 : 0.5)` ore per turn into its **own bin** |
| Bin | 60 ore |
| Draws | the same amount off `field.reserve`; at zero the field is `worked` |

Two platforms on one field is a legitimate order (more rate, faster depletion); three is a full field.

### 6.4 The haul — the bottleneck that makes it a game

Ore does **not** teleport. A platform's bin fills at its own rate and stops at 60.

- A **transport** docked at the field's mark loads up to 30 from a platform bin; landing at a station with
  a yard books it into `seat.stock.metals`.
- A **drone relay** module (station level 3) removes hauling for **one** field in its own system, at 2
  energy a turn — the upgrade that turns a chore into a decision.
- The income panel counts **landed ore only**, and names the shortfall:
  `s7 · field-3 · 7 in orbit — no hauler at this field`.
- A full bin is not lost; it just stops. The number is visible on the map as a small gauge on the platform.

### 6.5 Deep-core (the upgrade, not a straight buff)

At Dominion, a platform may be upgraded to a **deep-core extractor** for 90 alloys · 20 metals ·
4 polymers: **twice the rate, twice the draw** from the reserve. Same total ore, half the time. It is the
right answer on a rich field you will lose, and the wrong one on a field you wanted to last.

### 6.6 Depletion, and what a dead field looks like

When `reserve` reaches 0:

- output 0, the platforms stay but show `worked out`;
- the field's ring turns grey and the stones dim (one material tint, no new art);
- decommissioning refunds 25 % of the platform's alloys;
- `fieldsOf` never regenerates it — the depletion is saved on the field.

### 6.7 Contesting a field

- Platforms of **different seats may share a field** while slots remain. Mining next to an enemy is a
  real position on the map, and the sector is a place fleets can be sent to.
- A full field refuses a new platform: `"all three berths of this field are taken"`.
- **Bombardment of orbital structures is deferred** (default: off). `bombard()` keeps its current
  behaviour so the existing tests and combat balance do not move. Revisit with the owner after P5.

## 7. Feature C — chemical extraction from nebula banks

The second stream, deliberately *unlike* ore.

### 7.1 What a bank is worth

```
density = 1 + (r >= median bank radius ? 1 : 0) + (r >= 0.8 * max bank radius ? 1 : 0)   // 1..3
scoops  = min(density, 3)
```

Gas is **infinite** — it is a cloud — so there is no reserve and no depletion. The limit is throughput:
scoops per bank, and the fact that a scoop must sit **inside** the cloud.

### 7.2 The gas scoop

| Property | Value (proposal) |
| --- | --- |
| Cost | 60 alloys · 10 metals · 3 polymers |
| Staff | 1 crew |
| Upkeep | 2 energy |
| Output | `1 + 2 × density` volatiles per turn (3 / 5 / 7) |
| Bin | none — **piped straight to the seat's stock** |
| Anchor | inside `bank.r × 0.8` of the bank's centre |

**Piping is the deliberate asymmetry.** Ore is hauled by hulls; gas arrives by pipeline the moment it is
produced. The player learns two logistics models from two resources, and the nebula needs fewer objects
(the sector already has 8–14 banks, so it does not need haulers on top).

### 7.3 What volatiles are for

Two sinks, both mandatory for growth:

1. **Life support** (§8): `ceil(crew / 2)` volatiles per turn, taken before anything else.
2. **Polymers**: a **polymer plant** module consumes 2 volatiles + 1 energy → **1 polymer** per turn
   (staff 2). Polymers are the construction input for habitat rings, platforms, scoops, refineries and
   every station level. This is what makes a nebula claim worth a war.

Volatiles also go into the **refinery** as a catalyst (`2 ore + 1 volatile → 1 alloy`, §11.2) — say so in
the module description; one more reason to hold gas.

### 7.4 The nebula as cover

`sectorTerrain` already models a bank as a *blackout*: `insideNebula` hides a hull, `lineInNebula` breaks
a shot. A scoop is therefore a structure the enemy must come *into* the fog to find. Print it on the
module card: `inside a bank — hidden from sensors, blind to fight from`. This is free tactical texture and
it is already implemented in the sector.

### 7.5 The condenser (upgrade)

At Port level, a scoop may become a **condenser** (80 alloys · 14 metals · 5 polymers): `density × 3`
volatiles instead of `1 + 2 × density`, at 3 energy. Same shape as deep-core: a later, hungrier version of
the same object, visible on the map.

## 8. Feature D — the living station

The station is not a building; it is **a place people live**, and that is what turns berths into a
population problem.

### 8.1 The numbers

| Thing | Where it lives | Rule |
| --- | --- | --- |
| `crew` | seat | starts at 3 with the first station; `+1/turn` while `food ≥ crew` and a bed is free |
| `housing` | seat, summed | 6 at level 1, `+4` per habitat ring, `+8` per level of station |
| `food` | seat stock | produces from hydroponic decks (6 per deck); each crew eats 1 |
| `morale` | seat | 1.0 start; `+0.02/turn` at surplus food, `−0.1/turn` at shortfall, clamped 0.8–1.2 |
| staffing | seat, assigned | modules take crew in a priority order (capital first, then build order) |

Crew growth stops at housing. A station with no beds is a station that cannot grow, which is why the first
module a captain builds is almost always a habitat ring.

### 8.2 Staffing and output

```
staffed(module) = min(1, crewAssigned / module.staff)
output          = base × staffed × morale
```

Understaffing is not a hard stop — it is a visible share: `understaffed 1/2 — 50 %`. The income row
carries it, and the module card shows a bar. No per-colonist assignment UI: the player reorders module
priority with two arrows on the station panel, and that is the whole interface.

### 8.3 Life support, and failing it

Order of payment each turn, before any output is counted:

1. **Food** — `crew` food. Shortfall: morale −0.1, and **one crew leaves per 3 turns** of shortfall.
2. **Volatiles** — `ceil(crew / 2)`. Shortfall: morale −0.1 and the same attrition.
3. **Energy** — module upkeep. Shortfall: modules run at a brownout share (50 %) instead of dying.

A station that cannot feed its crew shrinks — and a shrinking station cannot staff its mines. That is the
failure state, and it is survivable: a captain who notices the red row has two turns to fix it.

### 8.4 What crew is *not*

- Not individual colonists with names and trades — that was the shelved colony mode (Appendix A). Crew is
  a pool. If the owner wants named crew later, it is a new brief.
- Not a second ledger: food, volatiles, morale and housing are **seat-level**, so five stations do not mean
  five life-support sums. Modules are per station; people are per empire. (This is the Stellaris split:
  pops are the empire's, jobs are the planet's.)

## 9. Feature E — one build menu for everything

The menu is **generated from one rules table**, never hand-written in HTML.

### 9.1 Shape

```
MODULES = {
  habitat:  { where: 'berth', cost: {...}, staff: 0, upkeep: {...}, yields: {...}, unlock: 'level1', … },
  platform: { where: 'field', cost: {...}, staff: 2, upkeep: { energy: 1 }, yields: { metals: '+2+richness' }, unlock: 'level1' },
  scoop:    { where: 'bank',  cost: {...}, staff: 1, upkeep: { energy: 2 }, yields: { volatiles: '+1+2·density' }, unlock: 'level1' },
  …
}
```

The menu groups by `where` into four tabs:

| Tab | Contents |
| --- | --- |
| **Station** | habitat ring, hydroponic deck, power plant, fusion plant, research module, refinery, polymer plant, shipyard berth, shield array, sensor array, drone relay |
| **Fields** | mining platform, deep-core extractor (upgrade), ore silo |
| **Banks** | gas scoop, condenser (upgrade), volatile cistern |
| **Hulls** | the existing `SHIPS` ladder, unchanged |

### 9.2 Every row shows

Icon (from the manifest), name, **cost** (alloys / metals / polymers), **staff**, **per turn**,
**upkeep** (energy / volatiles), **unlock** (station level + era), and a **status**:

- `Build` — legal where you are standing;
- greyed with a **reason**: `needs a station of level 2`, `needs the Industry era`, `no free berth on this
  station`, `this field is worked out`, `not enough polymers (3 needed)`.

The reason strings come from the rules module — **one `problem(module, state, anchor)` function returns
the sentence**, exactly as `stationProblem` does for a course. The view prints it; it never composes one.

### 9.3 The menu is not a shop overlay

It should read like the game's order sheet: a list you can scan, prices you can compare, and one click to
place. No tabs inside tabs, no categories of categories.

## 10. Feature F — the development path

Two axes, both visible, neither a tree.

### 10.1 Station levels (a ladder, four rungs)

| Level | Name | Berths | Housing | Hull limit | Unlocks | Cost (alloys · metals · polymers) | Also needs |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | Outpost | 4 | 6 | corvette | habitat, hydro, power, platform, scoop, lab | the colony ship | — |
| 2 | Base | 8 | 12 | cruiser | refinery, polymer plant, a **second** yard berth, sensor | 180 · 40 · 6 | Industry era, crew ≥ 10 |
| 3 | Port | 12 | 20 | dreadnought | drone relay, deep-core, condenser, shield array | 320 · 80 · 14 | Dominion, crew ≥ 18 |
| 4 | Citadel | 16 | 32 | titan | tiers II of every module, second relay | 560 · 140 · 28 | Ascendancy, crew ≥ 30 |

A level-up is a **project in the seat's station queue** (one queue, work = the station's fabrication
rate), paid when it completes, exactly like a colony queue pays its metals — the repo's existing rhythm.
There is no separate "upgrade" button that ignores the economy.

### 10.2 Module tiers

Every module has Mk I / II / III: ×1.5 and ×2.25 output, +50 % upkeep each, unlocked by the era
(Industry / Dominion). Upgrading in place keeps the berth and the mesh; a tier badge appears on the model's
nameplate. **No new art per tier.**

### 10.3 The panel

One **Development** panel: the four rungs, the current one lit, the next one's requirements in red until
met, and beneath it the sentence `next level unlocks: refinery, polymer plant, 4 berths`. That is the whole
"path to develop and advance" — a ladder, not a spreadsheet.

## 11. Resources, and the one income statement

### 11.1 Stocks

| Stock | Key | Source | Sink |
| --- | --- | --- | --- |
| Energy | `seat.stock.energy` | power/fusion modules, planet yields | upkeep of everything |
| **Ore** | `seat.stock.metals` (**keep the key**, relabel the UI to "Ore") | platforms, miners, landed by haulers | refinery, hull prices, module prices |
| Alloys | `seat.stock.alloys` | planet yields, refineries | construction, hulls |
| **Volatiles** | `seat.stock.volatiles` *(new)* | gas scoops | life support, polymer plant, refinery catalyst |
| **Polymers** | `seat.stock.polymers` *(new)* | polymer plant | habitats, platforms, scoops, station levels |
| Food | `seat.stock.food` *(new)* | hydroponic decks | crew |
| Science | `seat.stock.science` | labs, research ships | eras, module tiers |

Renaming `metals` to `ore` in the code would touch every test for no gameplay gain: **keep the key, change
the label.** Say so in README so the next reader is not confused.

### 11.2 The conversion chain

```
2 ore + 1 volatile + 1 energy ──refinery(2 staff)──► 1 alloy     (max 4 ore/turn per refinery)
2 volatiles + 1 energy        ──polymer plant(2)──► 1 polymer
```

A refinery is the *choice* between selling ore to a yard (today's path, no energy) and converting it on
station (more alloys per ore, but energy and gas). Keep both paths; the panel shows both prices.

### 11.3 `incomeOf(state, seatId)` — one truth

```js
{
  energy, alloys, science, metals, volatiles, polymers, food,   // the totals resolveTurn banks
  rows: [
    { system: 's7', where: 'field',  kind: 'platform', yields: { metals: 5 },  note: null },
    { system: 's7', where: 'field',  kind: 'haul',     yields: { metals: 3 },  note: '7 in orbit — no hauler' },
    { system: 's7', where: 'berth',  kind: 'refinery', yields: { alloys: 2 },  consumes: { metals: 4, volatiles: 2 }, staffing: 1 },
    { system: 's7', where: 'berth',  kind: 'habitat',  yields: { housing: 4 }, staffing: 1 },
    { system: 's7', where: 'bank',   kind: 'scoop',    yields: { volatiles: 5 }, note: null },
    { seat: true,   kind: 'life support', consumes: { food: 12, volatiles: 6 } },
  ],
  bottlenecks: ['s7: 7 ore waits in orbit', 's7: refinery understaffed (1/2)'],
}
```

`resolveTurn` banks **only** these totals. The panel prints **only** these rows. A test asserts the rows
sum to the banked delta, exactly, for 20 seeded states.

## 12. UI surfaces

| Surface | What it is |
| --- | --- |
| Sector view | the existing scene from `game.js:1255`; add field rings, bank glow, placable berths, placed meshes, hover nameplates, the bin gauge |
| Build menu | one panel, four tabs, generated from `MODULES` (§9) |
| Station panel | level, berths, modules with staffing bars, crew/housing/food/morale, reorder arrows |
| Development panel | the four-rung ladder (§10.3) |
| This-turn panel | the `incomeOf` rows, grouped by system, subtotals, red net (§11.3) |
| Placement ghost | green/red, the anchor's own yaw, the rules module's sentence on refusal |

Keyboard: `B` opens the build menu, `Esc` cancels a placement, `Tab` cycles your stations and fields.
Pointer targets ≥ 44 px. Nothing important is tooltip-only.

## 13. File plan

New, pure unless marked:

| File | Content |
| --- | --- |
| `public/fields-rules.js` | `fieldsOf`, `banksOf`, reserve math, surveys, depletion |
| `public/station-rules.js` | station levels, berths, berth geometry, crew/housing/food/morale, staffing, life support |
| `public/build-menu.js` | `MODULES` table, `problem()`, tab grouping, price formatting |
| `public/income-rules.js` | `incomeOf`, haul, piping, conversions, bottlenecks |
| `public/sector-economy3d.js` *(view)* | field rings, anchors, ghosts, placed meshes, nameplates — a layer inside the existing scene |
| `tests/fields.test.js`, `tests/station.test.js`, `tests/build-menu.test.js`, `tests/income.test.js` | §15 |

Changed, minimally:

- `empire-rules.js` — `system.station`, `system.fieldOps`, `system.gasOps`; the new stocks; `incomeOf`
  wired into `resolveTurn` step 2; colony-ship-to-station conversion in `claimSystem`;
  `migrateState` defaults.
- `lib/app.js` — `POST /api/games/:id/build` (one order: module + anchor), `POST /api/games/:id/levelup`,
  `POST /api/games/:id/priority`; token-checked, rules-validated, refusals pass through verbatim.
- `public/models/manifest.json` — a new `modules` map (§1.3); `buildings` untouched.
- `public/game.js` + the Vue console — menu, station panel, development panel, this-turn panel.
- `README.md`, `CHECKPOINT.md` — appended, with measured numbers.

## 14. Order of work (each phase ends green and shippable)

**P0 — baseline.** `npm test` (274, measured), `npm run play` winning turn. Record both.
**P1 — fields on the map.** `fieldsOf` + field rings + platform placement + haul; ore only. Gate: two
platforms on one field are visible in orbit, produce, fill bins, and a hauler books the ore.
**P2 — nebula.** `banksOf` + scoops + volatiles + polymer plant. Gate: gas arrives with no hauler, and a
polymer plant stops when the gas does.
**P3 — living station.** Crew, housing, food, morale, staffing, life support, berth geometry, levels 1–2.
Gate: a station starves, shrinks, and recovers when a hydro deck is built.
**P4 — build menu + development panel.** One data-driven menu, four tabs, reasons, placement mode, the
ladder. Gate: every entry in `MODULES` is reachable from the menu, and every refusal is a sentence from
the rules.
**P5 — balance + records.** Tune the tables (§Appendix B), rerun the playthrough, append README/CHECKPOINT
with measured numbers, mirror the decision into the AI repo's records.

## 15. Tests that must exist

1. **Fields are deterministic** — same system → same fields, same order, in node and twice in a row.
2. **`fieldsOf` is fast** — 3000 stones < 5 ms on this machine; print the number.
3. **Richness bands** — 1/2/3 boundaries, and `slots = min(richness, 3)`.
4. **Reserve** — a platform draws exactly `min(yield, reserve)`; at 0 it stops and the field is `worked`.
5. **Blind mining** — unsurveyed halves the yield; a survey flips it on the next turn.
6. **Haul** — a bin fills to 60 and stops; 0 haulers ⇒ 0 landed; one transport lands ≤ 30.
7. **Piping** — a scoop lands volatiles with **no** hull of any kind in the system.
8. **Staffing** — 1 crew on a 2-staff module gives 50 %; morale multiplies; assignment order is priority
   order.
9. **Life support** — the shortfall order (food, then volatiles), the 1-crew-per-3-turns attrition, and
   recovery on surplus.
10. **Housing cap** — growth stops at `housing`.
11. **One truth** — `sum(incomeOf().rows) === delta(resolveTurn)` exactly, 20 seeded states.
12. **Every refusal is a sentence** — for all `MODULES` × 12 illegal contexts, `problem()` is non-empty and
    ends in a full stop.
13. **Berths** — `berths(level)` matches the table; no two modules share a berth; every berth is inside the
    legal band on a size-5 world.
14. **Level gates** — a level-3 module is refused at level 2 with the exact reason.
15. **Migration** — an old save loads, plays, round-trips with `station`, `fieldOps`, `gasOps`, stocks.
16. **Determinism** — 50 turns of a scripted economy produce identical stocks and identical JSON.
17. **Frozen surface** — the surface and colony test files still pass untouched.

## 16. Traps

- **Two maps.** Do not regenerate terrain for the economy; import `sectorTerrain`. A second generator and
  the platform will sit inside a rock the battle thinks is elsewhere.
- **Two scenes.** The economy is a layer in the sector scene `game.js` already opens. A second renderer
  means a second camera, a second pick and two places to fix.
- **3000 stones, 60 fps.** Fields are computed once and cached; rendering is the existing instanced
  stones plus a handful of structure meshes. No per-frame allocation, no per-frame union-find.
- **The manifest's `buildings` map belongs to the surface.** Add `modules`; do not repurpose `buildings`.
- **Do not add a second price for the base.** The colony ship *is* the station's price.
- **Do not move combat balance.** Bombardment of structures is off by default; the space battle's numbers
  do not change in this brief.
- **A green test is not a working page.** Place a platform by hand in the browser and watch it produce for
  three turns; the console will tell you what the test could not.
- **Do not silence the AI.** `aiOrders` needs three new heuristics or the single-player game is empty:
  build a platform when a field is free and metals are low; build a habitat when crew is at housing; build
  a scoop when volatiles < 4 × crew.

## 17. Definition of done

- [ ] `npm test` green, count ≥ 274, with the 17 groups of §15 present.
- [ ] `npm run play` wins inside baseline ±5 turns.
- [ ] A platform, a scoop and a habitat ring are placed from the menu and visible in the sector, producing
      for 3 turns.
- [ ] The income panel's rows sum exactly to the banked delta (test + screenshot).
- [ ] A station levels from 1 to 2 and the new ring of berths appears.
- [ ] A station that loses its food shrinks and recovers — observed in a real match.
- [ ] Old save loads.
- [ ] `planet3d.js`, `surface-*.js`, `foliage*.js`, `colony-panel.js` untouched by diff.
- [ ] No dependency added; no build step.
- [ ] README and CHECKPOINT appended with measured numbers; the answer ends with what was **not verified**.

## 18. Decisions taken, and the ones left to the owner

Taken:

1. **Ore is hauled, gas is piped.** Two logistics models, deliberately different.
2. **Ore depletes, gas does not.** Fields are places to take; banks are throughput to raise.
3. **People are seat-wide, modules are per station.** No five-ledger bookkeeping.
4. **Station levels are a queue project**, not an instant purchase.
5. **The build menu is data** (`MODULES`), not markup.
6. **The base's price is the colony ship's price.** Unchanged rule, new place.

Left to the owner (each has a default so nothing blocks):

| Question | Default |
| --- | --- |
| Is a "living station" a crewed habitat (default) or just an operational one? | Crewed, with life support |
| May bombardment destroy orbital structures? | No — deferred, off by default |
| Do rivals see your surveyed richness? | No — `?` to everyone else, always |
| Can a platform be built on an unsurveyed field? | Yes, at half yield |
| Is there a fuel resource for fleet movement? | No — deferred |
| Do stations get names? | Yes, generated from the seed, shown on hover |

## 19. References

Verified during this brief:

- *Sins of a Solar Empire* — Wikipedia, "Resources and structures": metal is *"gathered by building
  extractors on metallic asteroids"*, crystal *"mined from asteroids"*; the map is a 3D web of planets,
  asteroid clusters, dust and stars.
- *Stellaris* — Wikipedia, gameplay: planets carry resources that the owning empire exploits; populations
  hold jobs provided by buildings bound to districts; planet classes and habitability.

Verified in the previous round (still true, still used):

- *Sid Meier's Alpha Centauri* — terraforming modifies what a map square is worth (shelved feature).
- *Divinity: Original Sin II* — AP combat, surfaces, dual armour (shelved feature).

Design recollection, not sourced line-by-line: Distant Worlds (mining stations + freighters), EVE Online
(belt barges, gas scoops), Master of Orion II (star bases), Terra Invicta (module stations), Surviving
Mars/Frostpunk (life support), Endless Space 2 (development levels), Civilization VI (district slots).

---

## Appendix A — shelved: the planet surface

**Status: archived, frozen, not in scope.** The design is kept in
[`docs/archive/PROMPT-v1-planet-surface.md`](archive/PROMPT-v1-planet-surface.md) so it can be resumed
without re-deriving it. It covered: the planet surface as a play surface, the colony mode (colonists,
trades, works), terraforming, and Divinity-style ground combat.

The freeze list — **no diffs in this brief**:

```
public/planet3d.js
public/surface-map.js, surface-art.js, surface-colony.js, surface-resources.js,
public/surface-sky.js, surface-topography.js
public/foliage.js, foliage-field.js, colony-panel.js
public/terrain-overrides.js
tests/surface*.test.js, foliage.test.js, tiling.test.js, topography.test.js
```

Why freeze rather than delete: the surface is ~435 KB of working, tested code and art (the code files
total 350 KB, their tests 85 KB, measured with `Get-Item`), the owner's stated intent is *"put aside… for
now"*, and deleting it would throw away the colony arithmetic that the living station is modelled on (§8
borrows its staffing and morale shape).

Two consequences to accept openly: **the surface entry point stays in the UI** (a player can still open a
planet and walk its ground — it simply stops growing), and **the `buildings` manifest map stays** for that
frozen surface while `modules` serves the new economy.

## Appendix B — first-pass numbers in one place

Everything here is a **proposal**. P5 replaces each one with a measured number or a deliberate choice.

**Fields.** richness `1 + (stones ≥ 40) + (mean r ≥ 0.7 × max r)` · reserve `richness × 220` ·
slots `min(richness, 3)`.

**Platforms.** 70 alloys · 15 metals · 2 polymers · 2 crew · 1 energy · `(2 + richness) × staffing` ore,
bin 60 · deep-core ×2 rate, ×2 draw, 90/20/4.

**Scoops.** 60 alloys · 10 metals · 3 polymers · 1 crew · 2 energy · `1 + 2 × density` volatiles ·
condenser `3 × density` at 3 energy, 80/14/5.

**Conversions.** Refinery: `2 ore + 1 volatile + 1 energy → 1 alloy`, up to 4 ore/turn, 2 crew.
Polymer plant: `2 volatiles + 1 energy → 1 polymer`, 2 crew.

**Life support.** Food `1/crew`, volatiles `ceil(crew/2)`, morale ±0.02/0.1, attrition 1 crew per 3 turns
of shortfall, morale clamp 0.8–1.2.

**Station levels.** 4 / 8 / 12 / 16 berths · housing 6 / 12 / 20 / 32 · hulls to corvette / cruiser /
dreadnought / titan · costs 0 / 180·40·6 / 320·80·14 / 560·140·28 · crew gates 0 / 10 / 18 / 30.

**Targets to check by playtest** (turn → alloys / ore / volatiles per turn): 5 → 6–10 / 4–8 / 0–3;
20 → 18–25 / 12–18 / 6–10; 40 → 40–60 / 20–30 / 10–16. `tools/balance.mjs` plays 200 headless matches and
prints median, p10, p90 — the test asserts the band, never the median.

---

*Written 2026-12-08, replacing v1 (archived). Facts about the tree are measured on this machine; every
balance figure is a proposal awaiting a playtest number.*
