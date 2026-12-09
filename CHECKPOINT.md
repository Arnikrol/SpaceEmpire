# SpaceEmpire — checkpoint

A turn-based 4X in space, in the browser: one homeworld, colonies that produce, four
**eras** of research, fleets that fly to any world at a cost in turns proportional to the
distance, and rivals that use the same rules. Node standard library only, three.js from a
CDN, no build step.

Created 2026-11-30 from what the Battleships arena taught: an authoritative server that
owns every rule, a page that only paints what it is told, invites that say honestly where
they point, and an AI repository record for every decision.

## What exists and is verified

**The game** — `npm start`, then a browser. Measured, not asserted:

| Check | Evidence |
| --- | --- |
| Rules and HTTP suites | `npm test` → **32/32 passing** (`tests/rules.test.js`, `api.test.js`, `invite-address.test.js`, `net.test.js`) |
| A whole match over HTTP | `npm run play` won a duel on **turn 55** (room `VLRS`): era ladder Settlement → Industry → Dominion → Ascendancy, 14 systems, a colony ship spent on each of 12 worlds, a rival reduced to 6 systems |
| Victory path | The science victory fired on the wire: log line *"Arkad enters the Ascendancy era"* then *"Arkad wins the galaxy on turn 54"*, `winner: 0` in the state, victory modal in the console |
| Multiplayer seats | Create → invite code → a second captain joins, both end their turn, the map moves once; a wrong token gets 401, orders after ending get 409 |
| A homeworld defends itself | militia `10 + size*5 + pop*2` = **43** at start; 2 corvettes die to it unchanged, 3 corvettes win with 2 hulls lost, 3 cruisers win in one round losing nothing |
| Invite address rule | 5 cases in `tests/invite-address.test.js`, incl. the Battleships bug: a live tunnel beats a LAN origin |
| Tunnel address file | 4 cases in `tests/net.test.js`: a live pid is honoured, a dead pid is not offered |
| Sketchfab links | `npm run models:check` → **13/13 still downloadable**, CC Attribution, names/authors/face counts unchanged |

**The console** — three panels a captain reads (system, era ladder + fleets + rivals,
orders), the 3D star map with lanes, ownership halos, fleet counts and labels, a log
footer, and modals for the lobby and for victory. `window.__empire` exposes `pick`,
`selectFleet`, `state`, `game`, `orders` for driving it from the console.

## Decisions worth remembering

- **Rules are arithmetic, not a simulation.** `public/empire-rules.js` is pure: no DOM, no
  clock, no network. The server calls `resolveTurn`, the page calls `viewFor`, so the page
  cannot disagree with the server about a rule, and a whole war can be flown in node.
- **One seed names the galaxy, one turn names its dice.** Every draw comes from an LCG
  seeded `seed*31 + turn*9973`, so a match is reproducible and a bug is reportable.
- **A seat is a token, and a rival is filtered.** `viewFor` strips a rival's stock, queues
  and hull manifests before they leave the server; only a strength figure travels.
- **A turn resolves once.** Orders are stored per seat and applied inside `resolveTurn`,
  when every human seat alive has ended its turn. `POST end-turn {undo:true}` un-readies.
- **One pool per resource.** Every hull (2), every colony (1) and the empire (1) has one
  pool of action points for the turn, and every order draws from that same pool. The sheet
  is the ledger, so the pools refill exactly when the turn ends (2026-12-01).
- **The invite says what it is.** Public tunnel → public origin → LAN → local, and the
  console prints which one it gave you. Learned on the Battleships arena, where a LAN link
  was handed out as if a friend in another house could open it.
- **Art is optional.** `public/models/manifest.json` defaults to `null` for both roles, so
  a fresh install requests no files it does not have; naming a `.glb` there swaps the
  procedural art for the real thing and a broken file simply leaves the procedural art.
- **Nothing was committed.** Neither repository has a commit for this work; the owner's
  typed approval is required first.

## Known gaps

- The rival AI grows and raids but never masses a real fleet: a patient captain wins the
  science victory well before the rival threatens a homeworld. Balance work, not a defect.
- Hulls show integer HP in panels (damage is fractional); the underlying number stays exact.
- No in-game credits panel yet — the CC Attribution names live in `public/models/catalogue.json`
  and the README table, which is enough for a private build and not for a release.
- Ship art is one model per role; per-hull art would need a richer manifest.

## Files

| Path | What it is |
| --- | --- |
| `public/empire-rules.js` | Every rule: tables, galaxy, economy, eras, movement, combat, rivals, victory |
| `public/game.js` | The console controller and all panels |
| `public/map3d.js` | The three.js star map |
| `public/invite-address.js` | Where an invite link may point, and how honest that is |
| `lib/app.js`, `lib/game-store.js`, `lib/net.js` | HTTP surface, saves + seat tokens, published/LAN addresses |
| `server.js` | Launcher (`PORT`, `HOST`, `DATA_DIR`) |
| `tools/host.mjs`, `tools/tunnel.mjs` | The public doorway |
| `tools/playthrough.mjs` | A scripted captain that wins a match on the wire |
| `tools/models.mjs` | Re-verifies the Sketchfab catalogue |
| `tests/` | 32 tests over rules, HTTP, invite addresses, the tunnel file |

## Flight and battles (2026-11-30, second pass)

The owner asked for three changes at once (translated): *"the main map should be a galaxy
with concrete planets; you can fly from any planet to any planet, but the turns you lose
travelling are directly proportional to the distance … after clicking a planet we enter a
3D map like in Battleships with the units we have in that sector; per turn we have a limited
number of movement points and offensive and defensive actions, all from one pool — like
Divinity: Original Sin — we target enemy units by clicking a skill and then picking a target;
the ship combat mechanics are very similar to Battleships, but we move ships in 3D space in a
turn-based game"* — and supplied the models.

**Flight is direct.** Lanes are gone (`state.lanes` is empty, `travelTurns` prices a hop at
`max(1, round(distance / 260))`). Measured on seed 7: the closest hop is 1 turn, the
furthest is 6, and any of the 26 worlds can reach any other. The map draws a dashed line
behind each fleet under way and the turns still to run.

**A battle is a pool, not a dice roll.** `public/tactical-rules.js` keeps 6 action points
per side per round; move (1 per 210 units), fire (2), brace (1) and repair (3) all spend
from it. Range is per hull (corvette 260, dreadnought 390), a braced hull halves the next
volley, shields drip back 25 % a round, and a colony's batteries are a stationary hull at
the centre of the arena. Verified live: moving 429 units cost 3 AP and left the corvette
out of range at 407, so Fire was refused with *"Out of range — move closer first"* and
spent nothing; with 1 AP left the Fire and Repair buttons went **disabled** in the console.

**Contact pauses the turn.** `resolveTurn` no longer resolves a meeting that involves a
human: it queues it in `state.encounters`, the server opens it as `state.battle`, and
`POST /end-turn` answers **409** until the fight is finished. The rival's side is played by
the same AI. When one side is empty the outcome is written back (`applyBattleOutcome`):
surviving hulls keep their damage and the world changes hands if the attacker won.

**The sector view.** A planet with ships in orbit can be entered in 3D — the same view a
battle takes over, with those hulls laid out and no skills to spend.

**Models are in.** Six ship models from the Battleships arena are wired per hull and
normalised on load (`model-art.js`: measure, scale the longest axis to the hull's length,
centre). The length is its **class's**, not the file's — fighter 42, warship 126,
destroyer 252 arena units (the arena's 1 : 3 : 6 ruler, `hullLengthOf` in
`tactical-rules.js`), so the manifest names art only. The galaxy stays procedural: a
downloaded planet at that zoom is a grey disc and the type colour reads better.

Two defects found by playing rather than reading: `CSS2DRenderer` never removes a label
whose object was detached, so every redraw left ghosts (fixed by removing the element in
`clear()`); and the opening lay-out put every gun out of range, forcing a wasted first
round (opening depth 190 → 230 with a wider spread).

## Worlds and sectors (2026-11-30, third pass)

The owner asked for two things (translated): *"each world should have a 3D model from the
folder — representation; once we click on it a full 3D map of the sector pops up with all
the units we have there"*.

**Every world is a downloaded model.** `various_planets.glb` turned out to hold **ten
separate worlds, one mesh per material**, matching the six planet types exactly
(`Planet_smac`, `Planet_continental`, `Planet_frozen`, `Planet_lava`, `Planet_barren`,
`Planet_gas`, plus three cloud shells). The manifest names the meshes per type; the map
clones them, so twenty-six worlds cost one 105 MB download and share their geometry. The
file loads in **691 ms** on this machine and the browser caches it for the sector and battle
views, which use the same file. The other three planet files (gas giant, blue gas giant,
ringed) were dropped: 32 MB of duplicates, and `gas_giant.glb` used
`KHR_materials_pbrSpecularGlossiness`, which three r160 no longer reads.

**A click opens the sector.** `onPick` now sets `ui.sector`, so clicking any world opens it
in three dimensions: the world at 330 units, its atmosphere ring, every
hull in orbit (rivals shown by hull count) and the colony's batteries. The overlay sits
**over the map only** — the panels stay usable, a fleet can be ordered to that world while
you look at it, and `Back to the galaxy` or Escape returns. A battle still takes the whole
window, and now hangs the contested world beneath the engagement zone (`radius 280` at
`y -520`) so the fight reads as happening in orbit rather than on a table.

Two defects were found by looking at it:

- **Ghost labels, again, and worse.** `buildGalaxy` removed groups but not the CSS2D
  elements they owned, and my first fix removed them *inside* `traverse`, which corrupts
  the walk (`Cannot read properties of undefined (reading 'traverse')`). Labels are now
  collected first and detached after; `battle3d.clear()` had the same bug and the same fix.
- **Galaxy labels painted over the sector.** three's `CSS2DRenderer` assigns each label a
  depth-sorted `z-index` (10, 100, …), so an overlay at `z-index: 6` loses. The map now
  exposes `setLabels(false)` and the console switches them off while a sector or battle
  covers the map — fighting a z-index war was the wrong answer.

Verified in the browser: 24 galaxy labels with the models drawn, a click on Oria opened
*"SECTOR · Oria · sector"* with four ship labels (`Corvette 24/24`, `Scout 12/12`,
`Colony ship 20/20`, `Colony batteries 43/43`), the overlay's rectangle exactly equal to
the viewport's, zero galaxy labels visible, `Pass` hidden in sector mode; and a contact at
Lyra opened the full-screen battle with the world beneath the rings.
`node --test tests` → **43 tests, 43 pass**, including three new model tests that fail if
the manifest names a file or a mesh that is not there.

## Steering (2026-11-30, fourth pass)

The owner asked for ship control "like in Space Wolf": pick a unit, see what it can reach,
and commit knowing the price.

**Selected hull, drawn as reach and guns.** Two rings appear around the chosen hull: teal at
`AP × flightPerPoint` — how far the points that remain can take it — and amber at the hull's
own `range`. The unit card under the skill bar names hull points, shield, attack and range,
so nothing about a hull hides behind a click.

**Hover is the price.** With Move armed, a ghost ring marks where the hull would go, a dashed
path runs to it, and a label reads `4 AP · 795 u` — red when the pool cannot pay. With Fire
armed, hovering an enemy shows an orange reticle and `Fire · 180 u`, or a red one and
`Out of range · 462 u`. The arithmetic is the server's own (`ceil(distance /
BATTLE.flightPerPoint)`), so the price shown is the price charged: verified live, the preview
said `4 AP · 718 u`, the click log said *"Corvette moves 719 units (4 AP)"*, and the pool
went 6 → 2.

**A move is a flight, not a jump.** The server answers first and the eye catches up: a 420 ms
eased tween carries the hull from where it was to where the server put it, and it turns to
face its course.

**Escape puts a skill away**, and closes a sector. Clicking an armed skill again disarms it.

Two tests were added for the rule behind the preview: one asserts a hop of exactly one flight
costs one point and one unit past it costs two, the other asserts a destination reachable only
with three points is refused with *"3 points and 2 remain"* and spends nothing. **45 tests.**

## Battleship mechanics (2026-11-30, fifth pass)

The owner asked for the *Battleships* arena's combat inside this fight, flown by point and
click: *"implement the battleship mechanics from the current battleship game but instead of
using keys and thrust … let's have point and click … with ship rotation and shields front
rear right left, with all the skills from battleships … 3 dimensions."* So the arena's rules
were **ported, not reinvented** (`Battleships/starship-tactics/public/arena-rules.js` is the
source of truth), and `public/tactical-rules.js` was rewritten whole.

**What came across.** Four shield faces (`fore`, `aft`, `port`, `starboard`), each with its
own charge, and the face that bears decided by the **target's own rotation** — forward is
`(sin yaw, cos yaw)`, so a hull turned on its enemy shows its fore and a hull running away
shows its aft. Four parts (`weapons`, `engines`, `steering`, `hull`) at the arena's shares
0.3 / 0.3 / 0.2, with the hull as the ship's life: no guns, no shot; no drive, no way; no
jets, no turn. The arena's five-step arithmetic in `priceShot` — pierce through, drain burns
the generator, the rest stopped by the bearing face, what is left meets the armour — plus
the full gun books (`pulse-repeater` … `singularity-lance`) with damage, accuracy, drain,
pierce and a cooldown that is the arena's seconds ÷ 3. The verbs came too: `route`, `evade`
(26 + 2.5 × speed, capped 45), `brace` (halve), `boost`, and `repair`.

**What turns added.** One pool of six action points per side, so a gun costs 2 and the helm
costs 1–2; `reach` in battle units per gun; and the parts of a target chosen by the captain.

**A bug found by playing, not by reading.** `autoplayBattle` never finished: the AI spent its
whole pool turning. Turning a hull toward its enemy always presents the *fore* face, so the
"thin face" test kept re-firing. The AI now turns at most once per hull per turn and only
when the fore face is genuinely thicker than the one bearing. The second half of the same
bug was `settle()` counting *hulls in the array* instead of *hulls still alive*, so a fight
with every enemy at 0 hull stayed open for sixty rounds; it now counts `hullOf(ship) > 0`,
and `battleOutcome` drops the wrecks. A move to where the hull already is costs nothing now
instead of one point.

**The page.** The skill bar became labelled groups: the chosen hull's **guns** with their
clock, the **helm** (Move, Turn), the **verbs**, and a **unit card** holding the part picker,
the four faces with their charge, and the damage report. Every hull draws its four faces as
arcs that turn with it — the face bearing on the nearest enemy bright and thick, an empty
face red — and the hull model itself now takes the server's `yaw` instead of always pointing
at the middle. The hover readout gives gun, range, chance to hit and the bearing face:
*"Fire Pulse repeater · 260 u · 84 % · fore ⛨7"*. The sector view shows the same hulls via
`dressHull`, so the faces and parts a captain will spend are visible before the fight.

**Verified in the browser**, in one live fight: a volley at the target's *weapons* was fully
absorbed by its fore face (`9 soaked by the fore face`, face 16 → 7, part untouched); `Turn`
changed `yaw` to 0.02 for 1 AP; `Route power` filled the aft face to 16/16 and took 3 from
the other three; the gun's clock went 2 → 1 across the round change; an out-of-range shot
was refused at 506 u against a 340 u gun and spent nothing; a swarm-rocket volley drained a
face, breached it and destroyed a part; and the fight was played out to *"Yila holds — the
attack is broken."*, after which the galaxy showed the fleet gone and the world unchanged.
`node --test tests` → **50 tests, 50 pass**.

## WEGO rounds (2026-11-30, sixth pass)

The owner sent a comparison of 3D turn models and asked for the one it recommends: **WEGO**,
the *Battlestar Galactica Deadlock* shape — everybody plans the same round at once, then it is
played out as a short simulation and replayed. The alternating "one side acts, then the other"
engine was replaced, not extended: the arena's faces, parts and guns stay, the turn structure
changes.

**The round is now a plan.** `queueBattleOrder` writes an order into `battle.plans[seat]`
(validating the hull, the gun, its clock, the reach *at the lead point* and the pool) and
charges nothing until the round is sealed; `commitBattleRound` seals it; when both seats have
sealed, `resolveBattleRound` plays the round out. `clearBattlePlan` throws it away for free.
`viewFor` redacts the rival's plan to `{ kind: 'sealed' }` orders, so writing blind is the
server's rule, not the page's politeness.

**Momentum and lead times.** A hull carries a `velocity` in units per tick: one point of burn
adds 14, the cap is 30, and the helm trims 20 % between rounds, so an early burn keeps paying
and finally bleeds off. A round is six ticks; every gun lands on its own tick (`lead`: 1 for a
repeater, 3 for a photon torpedo, 4 for a singularity lance) and inside a tick the faster hulls
shoot first, so a gun killed early never fires. The aim is taken when the order is written —
the target's position plus its velocity × flight time — and the shot then measures how far the
target actually drifted from it: every 5 units off the aim costs 5 % accuracy, capped at 40 %.
A hull that burns in the same round it is shot at is therefore harder to hit, which is the
decision the whole layer exists for.

**The page plans and replays.** Orders are written, not spent: the card lists them (*"Corvette
burns ×3 · Scout fires Swarm rockets"*), **Clear round** gives the pool back, **Commit round**
seals it. The chosen hull wears a dashed **ghost trajectory** built by `predictPath` from the
same arithmetic the resolver uses — a test asserts the ghost's every tick equals the flight's —
and an armed gun shows a lead line to where the target will be. On commit the server returns
six frames and `playFrames` flies them, flashing a beam on each tick a shot lands.

**Found by running it:** the first tuning (40 speed a point, cap 110) crossed the whole arena in
one round and the containment rule zeroed every hull at the edge, which read as "the burn did
nothing"; the numbers are now 14/30 with decay. A `commitBattleRound` on an already-ready seat
must return early in the test helper, and the API test's "attacker acts first" assertion died
with the alternating engine — both rewritten rather than papered over.

**Verified live** in room `2YNV` at Yila: the rival's three orders arrived as `sealed` while its
pool read 0 and mine 6; a three-point burn took the corvette from rest to 30 a tick and carried
it 182 units across the round with the velocity decaying to 23.9; a scout's ghost path matched
its flight tick for tick; the batteries' ion burst drained and breached our fore face and
destroyed the corvette's weapons mid-round, after which every gun button read *"the guns are
destroyed"*; our scout's pulse repeater was soaked by the batteries' starboard face; and the
enemy scout's swarm rockets went *"wide (80 %; it moved 19 off the aim)"*. `node --test tests` →
**54 tests, 54 pass**.

## The sector has a world in it (2026-11-30, seventh pass)

The owner: *"make each planet as if it was a battleships map but have only one planet there the
one from the galaxy map with nebulas asteroid fields ships should be moving in all of 3d space
lets implement similar controls to what is currently in battleships but turn based with mouse
pointing moving the model maybe with collisions as from battleships also."*

**What was built.** `sectorTerrain(system)` in `public/tactical-rules.js` generates the furniture
of a system from its own id — the world (radius `96 + size × 18`), three or four asteroid clusters
(6–10 rocks, radius 24–46) and two gas banks (radius 130–190) — so the same system is the same
battlefield on both machines, across saves and for the rival's blind plan. `createBattle` puts the
planet at the middle of the engagement sphere, forms both lines up **clear of it**
(`depth = planetRadius + 120 … 200`), and nudges any hull the belt would have spawned inside.

**Solidity.** The zone is a **sphere** now, not a cylinder: a climb is held by the ceiling the way
a run is held by the rim. Per tick, after every hull has flown, `resolveCollisions` charges
ship/rock, ship/world and ship/ship contacts with the arena's law — `10 % of the hull × speed ÷ 30`,
clamped to 0.5–1.5, ×1.6 for a world, kinetic so the shields never stop it, restitution 0.5 — and
a rock shatters on the second impact. Ship/ship swaps the normal part of the approach with
restitution and charges both hulls. Every contact lands in the frame as an `events` entry, so the
replay flashes the impact.

**Gas banks are blackouts**, the rule the owner liked in the arena: a hull inside a bank cannot
fire, cannot be targeted, and a shot whose segment crosses a bank is swallowed. `queueBattleOrder`
refuses all three with a reason and `resolveShot` re-checks at the tick it lands.

**The pointer.** `Course` replaces `Burn`: the click resolves onto the plane through the chosen
hull that faces the camera (`coursePoint`), so it is a real point in three dimensions and the mark
is clamped into the sphere. The order is `{ kind: 'move', to }`, priced by distance
(`coursePoints`, 1–3 AP), stored with its `dir` and flown by the same momentum the burns use.

**The AI had to learn to fly.** With a world on its approach line the old "push at the enemy"
closing rule orbited it for forty rounds and the fight never ended — the autoplay test caught it.
The rival now aims at a mark **short of the enemy by its own reach**, along the **tangent of the
first body in the way** (`closingMark`), and skips the burn when the drift already carries it into
range (`closingSpeed`). It writes a `move`, the same order the pointer writes.

**Verified live** in room `E3VE` at Pava (size 5, world radius 186, 8 rocks, 2 banks × r188): two
three-point courses flew a dreadnought from (326, 26, 75) into the world at tick 5 and cost
**22 hull** (140 → 118), with `{"kind":"crash","world":true}` in the frame and *"Dreadnought
strikes the planet: 22 hull damage"* in the log; the rival's own hulls answered the helm in the
same round. `node --test tests` → **60 tests, 60 pass** (six new: terrain determinism and lane
clearance, course pricing and flight, the rock crash and its second-impact break, world-vs-rock
hardness, the gas-bank blackout in all three directions, and the spherical ceiling).


## The arena's camera, its hull art and twenty real matches (2026-11-30, eighth pass)

The owner: *"considering all the lessons learned from creating Battleships lets use knowledge
stored in ai repo in that regard to implement those mechanics in our game … play at least 20
actual matches check the interface make it look more like in battleships camera should work
similar and with left click of mouse marking units you want to move."*

**Ported from the AI repository** (the arena's own ADRs, read first, not guessed): the camera has
**one zoom and it is the wheel** (0094), the **right button orbits** and a released orbit keeps its
angle (0125), a **middle click resets** it (0099), and the shot is **fitted** by projecting hull
corners rather than by a sphere around the midpoint (0075 — the near hull is what a sphere clips).
The left button was taken off the orbit so it is free for the pointer's work.

**What changed here.** `battle3d` gained `fitShot`/`frameShot` (walk the camera out until every
corner of every hull is inside ±0.94 NDC, with the world counted as a body), a fitted opening shot,
a reframe only when the mark actually changes, a middle-click reset, and a **3D attitude** per hull
(yaw + pitch posed by a basis, so the four faces turn with the hull). `game.js` marks a hull with
a left click and writes its course with the next one, and the skill panel is only rewritten when
its own markup changes (ADR-0089: a repaint must not replace the control under the pointer).

**The hulls are the Battleships fleet.** Six of its GLBs (`sabre`, `hydra`, `lexington`,
`cruiser`, `dreadnought`, `unsa`) were copied into `public/models/bships/` and mapped to the six
hulls; five of them are Draco-compressed, so `model-art.js` registers a `DRACOLoader` from the same
CDN pin three is loaded from. A hull that still fails falls back to procedural art.

**Twenty whole matches** (`tests/matches.test.js`) — one test, twenty seeded fights across every
world type and lineup, printing a scoreboard. They found four real bugs the unit tests could not:

1. `if (!cost) return fail('No such order.')` treated a **free** shot as an unknown order, so from
   the moment firing stopped costing AP the AI's plans were empty and every fight hung.
2. A hull **pinned on the containment sphere** had its velocity zeroed and could never close again;
   it now slides along the shell.
3. The **colony batteries spawned at the world's centre** — inside the planet, unkillable, and the
   last defender of half the matches.
4. The **gas banks reached the arena rim**, so the endgame drifted into fog where nobody can shoot
   and nobody can be shot. Banks now keep inside 0.82 of the shell, and a rival inside one flies out.

**Pacing.** Twenty matches first averaged 80+ rounds (the arena's clocks are *seconds*; a round is
6 s here), so the gun clocks were halved, firing was made free (the arena's own economy), face
regen came down to 10 % a round and the AI was taught to **concentrate fire** on one nominated
hull. The board now reads **20 matches · average 26.4 rounds · 929 hits**, winners 12–8.
A fight that stops progressing is decided on remaining hull and faces after eight quiet rounds
(`BATTLE.quietRounds`), because a board game cannot sit in a stalemate.

`node --test tests` → **63 tests, 63 pass**. Verified live in room `E3VE` at Pava: the fitted
shot holds all eight hulls, the Battleships art loads, the card reads `nose 270° 0° up`, and the
guns read *free*.

## Half the arena, and a belt worth flying round (2026-11-30, ninth pass)

The owner: *"implement the 3d models for effect asteroids planets starts nebulas astroid field an
size up the map to half of the arena in battleships other rules apply."*

**Half the arena is a number, not a mood.** The Battleships engagement sphere is
`ARENA_SPAN(165 × MAP_SCALE 12) × 0.82 × ARENA_GROWTH 3 = 4870.8` across, so half of it is a
radius of **2435** — 3.927× the 620 this sector used to be. Every *length* in the rules was
scaled by that factor and nothing else was: `thrustPerPoint` 14 → 55, `maxSpeed` and
`crashReference` 30 → 118, the drift coefficient 47 → 185 (a length, so it scales with the map),
gun reaches 220–340 → 864–1335, hull radii 14–40 → 55–157, the world 96 + size·18 → 377 + size·71,
the belt, the banks, the deployment lane and the cluster spread. Percentages, clocks and AP did
**not** change: they were never in metres.

**The belt is 39–42 rocks in six clusters**, sizes 42–180 (two in five are pebbles you can thread
between). The art is **the arena's, ported whole** — not imitated: `public/rock-maps.js` is its file
unchanged (512² albedo/normal/roughness from periodic fBm and 64 craters, generated in a worker
because it is 775 ms of arithmetic), `public/asteroid-art.js` is its four displaced spheres, its
material constants and its per-stone tint and squash, one instanced mesh per variant, and
`public/nebula-art.js` is its billboarded fBm cloud field for the banks, its inside-out boundary
wall and its galactic band. The one deliberate difference is that a stone's drawn radius is exactly
the radius the rules collide with, so what a hull hits is what it sees. On screen the sky now
measures `(16, 19, 29)` against the arena's `(17, 16, 34)`, and a hull inside a bank gets the
arena's violet veil and its line: *in the nebula · hidden*. The world is the galaxy's own
`various.glb`, and `drawWorld` keys on **whether the art has arrived** — a planet drawn as a plain
sphere while 110 MB streams in is drawn again the moment the model lands.

**Four bugs the rescale exposed**, all of them "a distance that was fine on a small map":

1. **A cluster scattered its rocks into the deployment lane.** The lane was checked for the
   cluster's centre only; at 3.9× the spread a rock landed in the line every time. Each rock is
   now checked against the lane itself.
2. **Both fleets formed up 120 units clear of the world**, which on the new map is a first burn
   into the planet. The lines now form at `max(planet.radius + 260, arenaRadius × 0.4)`.
3. **Friendly hulls spawned inside each other**: the line was spaced 150 apart for hulls that are
   now 118 and 157 wide. The spacing is 590 — in hull radii, not in a number.
4. **The ghost path disagreed with the flight** by a unit: the flight rounds a hull's place tick
   by tick and the predictor did not. It also zeroed velocity at the shell where the flight
   slides. `predictPath` now does both, so the drawn promise is the flight.

**A course into a body is drawn red** and names what it hits (*"into the planet — the hull pays"*),
because a world this size in the middle of the map is easy to put a mark behind.

**Framing.** A scene's shot is now taken by one `openScene()` — the hulls *and* the world, fitted —
and it is retaken when the canvas changes shape, unless the captain has orbited: a frame fitted to
a viewport that had not been measured yet is a frame that clips, which is what the sector view did
in a portrait panel.

`node --test tests` → **64 tests, 64 pass**; the twenty-match harness reads
**20 matches · average 33.1 rounds · 1011 hits · 0 collisions**. Verified live in room `E3VE` at
Pava (world radius 732, 42 rocks, 2 banks): the terran model draws, the belt is the arena's
cratered stone, the banks and the sky are the arena's shaders, a course written into the world
paints the ghost red, and a committed round resolved six ticks with damage traded on both sides.
The arena was then run beside it on :8090 and the two skies compared by pixel mean — `(16, 19, 29)`
against `(17, 16, 34)` — which is what "exactly as in battleships" was checked against.

## A hull is drawn at its class size (2026-11-30, tenth pass)

The owner: *"size the 3d models of the ships based on class similar to battleships."*

**The size is the class's, not the file's.** The six hulls are the arena's own, but their drawn
lengths were still a per-hull map (96–250, a 2.6× span) that ignored `BATTLE_HULLS.*.class`. The
arena's law is 1 : 3 : 6, so `tactical-rules.js` now carries `CLASS_SIZE`, `HULL_UNIT` 42 and
`hullLengthOf(type)`: fighter **42**, warship **126**, destroyer **252** arena units. The capital
was the anchor — 252 against the dreadnought's old 250 — so the map, the reaches and the fitted shot
stayed exactly as they were, and only the smaller hulls shrank.

**The drawing follows it.** `battle3d` fits every model to `hullLengthOf(type) × hullScale` (5.9 in
a fight, 1.34 in a sector), the procedural stand-in takes the same length, and the click sphere
grows with the hull (`max(34 × scale, 0.34 × length)`) so a capital is clickable along its length.
`hullLength` is gone from `models/manifest.json`: it names art, and only art.
`tests/models.test.js` fails when a hull has no class, when two hulls of a class are drawn
differently, when the destroyer is not six fighters, or when a per-file length comes back.

`node --test tests` → **64 tests, 64 pass** when this change landed; the harness read
**20 matches · average 33.1 rounds · 1011 hits · 0 collisions**, the same scoreboard as the tree it
was built on, which is the evidence that no rule moved. Drawn lengths are **computed** as
`hullLengthOf × hullScale`. Not verified: the extents on screen were not measured per hull, and the
sector view was not re-screenshotted. A helm rework and a 20× map rescale by a concurrent session
then landed in the same working copy — `SECTOR_SCALE = 20` multiplies `HULL_UNIT`, so the ratio
holds while the number follows the map; that tree reads `73/73` and a 27.4-round harness, and this
change's case is green in it.
## The Battleships interface, ported (2026-11-30, eleventh pass)

The owner: *"check battleship interface and implement it for space empire."* The arena's HUD is
what a fight was missing: SpaceEmpire had a skill bar and a line of hint text, while the arena
paints the two hulls and the target list over the map.

**The two cards.** The target's card carries its four **part tiles** (weapons, engines, steering,
hull — each with `pool/max`), a hull track and the **four face ring**; the captain's card carries
the same tiles as the **damage-control picker**, his own hull track and ring. Aiming and repairing
are separate choices (`ui.part` and `ui.repairPart`), so clicking a crew tile never moves the
guns. A tile turns amber when it is the one under the guns, red and struck through when that part
is gone.

**The ring is the bearing, not a clock.** Four SVG quadrant arcs, one per face; the ring is
rotated so the face `bearingFace` names sits under the marker at the top, and the note under it
says *"Fore face bears"*. The captain's arcs are buttons — Route power pours 55 % of a face in
from the other three, exactly as the bar's verb does; the target's ring is a chart. Charge steps
read cyan → amber → red, the target's ring reads them off a red palette.

**A contact row is a target.** Every rival hull in the fight is a button with its distance and a
hull track; clicking one marks it, or fires at it when a gun is armed (the swarm fires every
marked hull). `T` walks the same list, as it does in the arena. The **target bracket** is a DOM
overlay placed from `battleView.screenOf(shipId)` on every rendered frame (`onFrame`), so it
follows the camera and the replay, and the range under it is measured from the lead hull.

**The console.** The hint line became the arena's typed console: one line above the helm bar with
a blinking caret, restarted only when the words change. The arena's z-index lesson is applied too:
the CSS2D hull labels are pinned under the instruments, and the instruments above the labels.

Verified live in a saved fight (room `E3VE`, Pava): clicking a contact switched the target card to
that hull and moved the bracket; aiming at weapons and sending the crew to engines lit two
different tiles; a pulse-repeater shot was written from the Corvette (`plan: fire · target · part:
hull`); committing the round replayed six ticks, the bracket followed the hull, round 2 opened with
the target's hull at 17/24, its port face at 9/16 and its **aft** arc under the marker; the contact
rows updated to 17/41/127 hull. A sector was checked in a fresh room (`7D62`): the fight's cards
and contacts are hidden and only the console bar remains. `node --test tests` → **73/73** on the
tree as it stood (a concurrent session's 20× map rescale included).

## Twenty times the map (2026-11-30)

The owner: *"make the map for each planet 20 x current size scale planets and asteroid and nebula
placed in similar manner as in battleship map"*.

**One factor.** `public/tactical-rules.js` now exports `SECTOR_SCALE = 20` and every length in a
sector is written against it, because a rule measured in metres is only correct on the map it was
drawn for (ADR-0189): `arenaRadius` 2 435 → **48 700**, `thrustPerPoint` 2 200, `maxSpeed` and
`crashReference` 2 360, `driftPerAccuracy` 3 700, gun reaches **17 280–26 700**, hull radii
**1 100–3 140**, the world `7 540 + size × 1 420`, rocks 1 880–3 620, cluster spread 7 460, banks
**10 220–14 920**, the deployment lane, the formation spacing (11 800) and the militia's stand.
`HULL_UNIT` 42 → **840**, so a fighter is drawn at 840 arena units and the existing ×5.9 / ×1.34
render multipliers keep every hull's size against the world. Percentages, clocks and action points
did not move — a tenth of the hull is a tenth of the hull at any size.

**The furniture is the arena's, scaled.** Nothing in the placement changed, because it already is
the Battleships map's: a belt in **six clusters** (6–10 stones each, two in five of them pebbles)
scattered through the shell off the world and out of the deployment lanes, and **two gas banks**
standing in the sky away from the world, from each other and from the lanes — the same rules the
ninth pass ported, now twenty times the distance. The world stays at the middle of its own sector,
because that is the world the galaxy put there and the fight is in its orbit.

**The client scaled with it.** The battle view's camera near plane is `arenaRadius / 2400` and its
far plane `arenaRadius × 8`; the orbit's zoom limits, the fitted shot's first step, the star shell
(1.72–2.79 R instead of a fixed 4 200–6 800), the selection and mark rings, the course and fire
previews, the hull labels and their stagger, the ghost path, the muzzle flashes and crash bursts
are all lengths and all multiply by the same factor. All the numbers in a fight's instruments now
read in the tens of thousands of units (`26 700 u` for a repeater), which is what "twenty times
the map" looks like on the glass.

**Two things the rescale exposed.** A hull was being set down on a body's face with
`(normal.x || 1)`: a zero *component* was read as a missing direction, so a battery standing
exactly on the world's +z face was thrown out to `(+face, 0, +face)` — 44 000 u from the fleet
instead of 30 000, which made every militia fight open out of gun range. The fallback is now for
the degenerate case only (a hull on the body's very centre), and the batteries stand in orbit on
the defenders' side as intended. And the *"thrust is spent over the round"* test measured its
distance from a hull object the test itself had replaced, so at ×20 it was reporting a stale
origin; it now measures the flight from the hull as placed and bounds it by the drive's own
spread arithmetic (`thrust × (ticks + 1) / 2`), which is what the flight actually does.

**Old saves could not resume** — a battle carries its own terrain and hull positions — so the
half-arena saves were archived to `data/games.halfarena/` (the way the WEGO pass archived
`games.wegopre`) and the server restarted on the new rules.

Evidence: `node --test tests` → **74 / 74** (a new case pins the batteries to the world's face); the
harness reads **20 matches · average 28.3 rounds · 977 hits · 2 collisions** (the half-arena tree
read 26.4 / 865 / 1 at scale 1 with the same code, so pacing held). Verified live: a fresh room's
sector at Oria draws the size-5 world (radius 14 640), its three hulls in orbit and the belt around
it; the battle at Nyxa frames the world and both fleets with no console errors, the target 43 986 u
down the gun ladder, and a committed round resolved six ticks and replayed.

## Drag a course, fly an arc, spend the power (2026-11-30, twelfth pass)

The owner, translated: *"turn radius and thrust are all calculated and chosen per round; the ship
auto-flies to the position we set — click the ship, hold the left button and set its position in
3D space — and based on the thrust it goes the distance; there is a limited power per turn that the
shield mechanic also draws on, and collisions matter in actual combat."*

**A class has a turn radius, not a turn snap.** `TURN_PER_TICK` is the arena's own flight bands
(fighter 1.6, warship 0.6, destroyer 0.24) read as degrees a tick: **15 / 10 / 6**, so one helm
point buys 90° / 60° / 36° over a round. Held at a speed, that is the circle a hull can hold:
`r = speed ÷ ω` — at full tilt a fighter turns inside **9 000 u**, a warship 13 500, a destroyer
22 500. `turnRadiusOf` exports it and the course preview prints it (*"turn R 12 605"*).

**The flight is integrated, not teleported.** `flightPlanOf` turns the written orders into one
flight: the last mark, the summed thrust points, the class's swing. Each tick the nose rotates
toward the mark by at most the class rate; the drive vectors the drift toward the nose by
`BATTLE.vector` (0.55, which is what closes a turn instead of sliding); the point of thrust is
spread across the six ticks (`thrustPerPoint 2 200`, cap `maxSpeed 2 360`, both ×20 with the map);
then the hull moves. `predictPath` and `resolveBattleRound` call the same `flyTick`, so the ghost
is still the flight tick for tick — and `predictCourse` is the same arithmetic for a course that
has not been written yet.

**Press a hull, hold, drag, release.** `battle3d` starts a course drag only when the left press
lands on one of the captain's own hulls; a press on bare space is still the camera's pan, and
Shift-drag is still the swarm's marking box. The hover/`Course` preview now draws the **arc**,
not a straight line, with the power price, the distance and the turn radius; release writes the
order (`onCourse`), and a hull that is part of a swarm becomes its lead, so the formation flies
the lead's displacement. The old click-a-point gesture still works.

**Power is one pool.** The top bar reads **POWER**; the `ap` field is unchanged underneath.
A course spends 1–3 power by distance plus 1 for the helm, a brace 1, a route 1, evasion 2,
damage control 2 — thrust and the shield mechanic draw on the same six a round, and **Clear
round** gives it all back. Guns are still free; their price is the clock.

Verified live on an isolated room (`TEST`, battle at Draa) with a seeded save: a drag from the
Corvette wrote *"Course · 4 power · 26 340 u · turn R 12 605 · helm"* and left 2 power; the
committed round flew a **90° arc over six ticks** (yaw 3.06 → −1.44 rad, pitch 41° → 52° → 37°,
z −24 767 → −29 266 → −29 253 — the hull turned back onto its mark) and logged *"Corvette burns 3
point(s), 90° of helm"*. A brace spent 1 of the 6 power and the round cleared back to 6. The
rival cruiser struck an asteroid for **6 hull damage** in the same live fight, so collisions are
in the combat loop. Panning from bare space still moved the camera and wrote nothing. `node --test
tests` → **74 / 74** (four new cases: the arc bows off its chord and ends on the mark, the class
turn budgets and radii, thrust carries its reach and is spread across the ticks, and
`predictCourse` equals the written ghost); the twenty-match harness still reads **28.3 rounds ·
977 hits · 2 collisions**.

## Metals, yards, research and the relay network (2026-11-30, eleventh pass)

The owner asked for new units and a different map of travel (translated): *"let's implement
new units for the game: an asteroid mine collects the metals needed to produce ships and the
base; a transport ship to carry resources from the mine; the main space base, a shipyard centre
for building ships, each class unlocked with a new technological era; new ship types — a
research ship; we send ships to other planets via a relay, something like in Mass Effect — you
pick which system the unit flies to and wait until the journey finishes in turns, being shown on
the galaxy map the whole time — and also add a graphical galaxy effect between the planets"*.

**Alloys are work, metals are material.** Every system now has an asteroid `belt` (richness
0–3; homeworlds are 3). A **miner** anchors in a belt and cuts `2 + belt × 3` metals into its
own 20-metal hold; a **transport** loads from the seat's miners in the same system (30) and is
the only hull that lands ore at a **yard**, booking it into `stock.metals`. A yard is a
homeworld (the main space base) or a colony with a built **Shipyard** (Industry). A colony's
queue still fills from alloy output, and when the item is finished its `ore` price is paid from
the bank; short of metals, the item waits at the head of the queue with `WAITING FOR METALS`
instead of finishing for free. The opening fleet gained a miner and a transport and the bank
gained 90 metals, so the loop is visible on turn one.

**A class per age, behind a yard.** No hull leaves a world without a shipyard. `buildOptions`
returns hulls only at a yard, and the class ladder is Settlement (scout, corvette, colony,
miner, transport, research), Industry (cruiser, plus the Shipyard building), Dominion
(dreadnought) and Ascendancy (titan). A **research ship** parked at a world adds `2 + the
world's own bonus` science a turn (`researchYield` = 1 + half the planet's science + a size
term), so ice worlds are worth sending it to. All the new hulls have battle stats in
`BATTLE_HULLS`, so a working fleet caught in a contact fights with its own shields, parts and
class guns instead of falling back to a corvette.

**Travel is a route, not a teleport.** `generateGalaxy` lays a handful of **relay gates** (about
one star in five, never a homeworld) and strings them with a minimum spanning tree plus one
chord; `state.lanes` is that network, one turn per jump. `findPath` is now a Dijkstra over the
26 worlds with two edge kinds — sublight hops priced by distance, relay jumps at one turn — and
returns `{ path, steps, cost, relay }`; `applyOrders` stores the legs, so a fleet flies them one
per turn. Measured on seed 7: 5 gates, **86** world pairs cheaper by relay, the best a 4-turn
crossing flown in 3 through two jumps. On the page, picking a fleet and clicking another star
now aims it (the sector view waits), the route is drawn across the galaxy with the price on the
button (`5 turns · relay`), and a fleet under way is drawn *between* its two worlds — a fraction
of the leg flown — with its remaining route ahead of it and a `»N` turns label.

**The galaxy is a place.** `createNebulaSky` from `nebula-art.js` (the arena's galactic band and
three cloud sheets) now wraps the star map, seven seeded haze banks hang between the stars, a
world with a belt wears an instanced ring of rock, relay gates wear two counter-tilted rings and
the gates are joined by pulsing additive roads. Fleet labels leaked on every repaint (the
fleet cleanup disposed geometry but not the CSS2D elements); the map now uses the same
`disposeTree` the planets use, which fixed the ghosts the pointer probe found.

Verified: `npm test` → **83 / 83** (eight new cases: a miner's hold waits for a transport, a hull
waits for metals instead of finishing, a yard gates the class ladder, a research ship reads
only while parked, the relay route is cheaper and flown leg by leg, a remote belt's ore
makes it home, an old save is migrated once, and a battle writes back only the hulls that
fought). Live on an isolated room (`GXSH`, seed 3): the miner+transport flew Riga → Xana
in **2 turns**, the transport loaded **11** metals, flew home, and the bank went **90 → 112**
over two landings; the fleets panel showed `Transport 11/30 ore` and the route preview drew
Riga → Xana as a teal dashed line. The ship-class panel, the metals cell, the ore prices on the
build buttons and the `belt/relay/yard` line in the system panel were all read off the running
page. `npm run play` also came back with a win on the wire: **turn 89**, seed 11, era
Dominion, 11 systems held, after the scripted captain learned to build a Shipyard at every
colony and to leave its miner and transport on station.

## The hands swapped: the left marks, the middle flies

The owner's words: *"lets have mouse wheel click and hold do the current left mouse button click
and hold job and also mouse left button click and hold marks units with a growing square."*

So the buttons traded work. The **left** button is now only the marking hand: a click marks one
hull, and a **press-and-hold grows the square** — the same rubber band that used to need Shift —
with no modifier at all. The **middle** button took everything the left used to do: press one of
the captain's hulls, hold, drag its mark and release, and the course is written (with the arc and
its price previewed live); drag bare space and the view slides; a middle click on a hull marks
it; a middle click on nothing still puts the view back on the fitted shot (ADR-0099 kept alive).

The pointer map is therefore: **left** = mark, **middle** = fly and pan, **right** = orbit,
**wheel** = zoom. Touch keeps its one-finger orbit and its pan-free tap. Two details matter:
Chrome's middle-click autoscroll is suppressed on pointerdown, and every drag state now
remembers which button owns it (vent.buttons & 4 for the middle, & 1 for the band), so a
lost release cannot leave a drag half-alive.

Verified live in room E7F7 on the 8080 server: a plain left click gave *"Scout marked — a swarm
of one. Left-drag a box to mark several."*; a left drag drew the square (112 × 152 px) and on
release wrote *"Swarm marked — 3 hulls fly alike until one is given its own orders."*; a middle
drag out of the Scout previewed *"Course · 2 power · 2755 u · turn R 4202 · helm"* and on release
reported *"Order written for 1 hull — 0 power left in this round."* with the card reading
*"ROUND 2 · Corvette → 37497 u · Scout → 2755 u"* and POWER falling 2 → 0; a middle drag that
aimed through the world refused itself (*"into the planet — the hull pays"*), and a two-hull mark
was refused for price (*"That costs 4 and 2 remain."*) — the rules speaking, not the gesture.
A middle click on empty space moved the camera back to the fitted shot.
## The reference plane and the swept tick (2026-11-30, thirteenth pass)

The owner asked for the movement model in full: *"continuous 3D coordinates with movement
gizmos — a ground/reference plane plus a vertical height handle … Newtonian momentum … preview
the trajectory with a dotted line … check swept segments against asteroids, planets and other
ships."* Two of those were already the engine's shape; the missing halves were the **plane and
handle** and the **sweep**.

**The plane is the pointer's floor.** `coursePoint` no longer intersects a camera-facing plane
through the hull — a mark used to slide as the camera orbited. It now resolves onto the
**horizontal reference plane at the chosen hull's altitude**, drawn as a teal polar grid (radius
`BATTLE.arenaRadius`) with a ring at the hull's own place on it. Bearing and range are read
directly; `clampArenaPoint` still holds the mark inside the engagement sphere. The old click-a-
spot course and the hover/`Course` preview use the same plane. **Turn** is an attitude, not a
place, so it keeps the camera-facing bearing through the hull: the nose can still be aimed above
or below the ecliptic.

**The height handle.** The mark starts on the plane. Hold **Shift** while the middle-button
course drag is live and the pointer's vertical travel moves the mark along Y — the plane point
freezes, a dashed amber stalk with an octahedral knob and a base ring appears, and the ghost arc
recomputes. The preview line prints the price, the range, *"rise 14 953 u"* or *"drop …"*, the
turn radius and *"Shift = height"*. Releasing writes the raised mark; the order is still a
bearing and a thrust, not a teleport.

**Swept, not sampled.** `sweptBodyHit` solves the swept sphere against the world and every live
rock; `sweptShipHit` solves two spheres moving through one tick against each other. Both the
predictor (`projectFlight`) and the resolver (`resolveCollisions`) use them: the ghost stops on
the face the hull would have met, and a crossing pair is put at the contact instant, charged and
bounced there. `courseHitsBody` uses the sweep too, so the AI prices a course that clips a rock
at any point in the tick as a crash. A sweep that starts on a face and flies outward is the
bounce leaving, not a second hit — the regression that the rock test caught immediately.

**A latent rule was fixed on the way.** `settle`'s `alive(seat)` ignored its `seat` argument, so
a wiped-out side kept the fight open until the quiet clock expired. With the sweep changing one
match's timing, match 19 at Yila ran past the 80-round harness. The predicate now filters by
seat, and a side with no hull left loses at once, which is what the README always said.

Verified: `npm test` → **87 / 87** (four new: the swept body helper and its nearest-body /
bounce-leaving rules, a crossing pair the endpoint check misses, the Newtonian invariant that a
helm order rotates the nose while the drift keeps its direction, and a wiped-out side losing at
once rather than after the quiet clock). Live in room E7F7 at
Oria: arming Course and middle-dragging the Corvette showed the polar reference plane and
*"Course · 4 power · 47 216 u · rise 0 u · turn R 12 605 · helm · Shift = height"*; holding
Shift and dragging up raised it to *"rise 14 953 u"* and the range to **49 527 u**, and release
wrote a 4-power course (POWER 6 → 2, the card reading *"ROUND 4 · Corvette → 49 527 u"*). The
round was cleared afterwards.

## All the bindings on the start screen

*"miejmy wszystkie opcje przypisania klawiszy opisaną na ekranie startowym"* — so the lobby card
now carries the whole control list, in the three places a captain actually is: **Galaxy**,
**Sector** and **Battle**. Each group says what the place is and then one row per binding, keys in
`kbd` chips above the words: left click marks, left hold grows the square, middle hold flies a
hull or slides the view, a middle click resets the shot, right drag orbits, the wheel zooms, T
walks the contacts, Esc puts an armed skill away (or leaves a sector), Enter/Space presses a
focused shield face, Tab walks the buttons.

The list is data, not prose: `public/controls.js` exports `CONTROL_GROUPS` and both the start
screen and a new **Controls** panel in the top bar render it, so the two can never disagree with
each other *or* with the code. `tests/controls.test.js` fails if a group loses its description,
or if the buttons and keys the game actually runs on (left/middle/right, wheel, T, Esc) go
unmentioned. The panel opens from the bar, closes on Esc or on a click outside, and takes focus
when it opens.

Verified live on 8080: the start screen drew all three groups at 1750 × 915 with 26 rows and 27
key chips (three columns of 226 px), the **Controls** button opened the same list as a modal
(3 groups, 26 rows, 33 chips, focus on *Back to the game*), and **Esc** closed it. In the lobby
the click is swallowed by the modal itself — the Controls button is for the game, not the start
screen.

## Every action, animated as in the arena (2026-11-30)

The owner: *"all the actions should have animation identical as in battleships."* So the arena's
**own effects engine** was ported rather than imitated, and every action a replay can contain —
fire, hit, breach, crash, brace, evade, boost, repair, course, turn and death — was given the
arena's choreography.

**The engine is the arena's file.** `public/vfx-combat.js` is a copy of
`Battleships/starship-tactics/public/vfx-combat.js` with one addition: a `worldScale` option.
Everything it draws — the HDR-core turbolaser beam, the noise-displaced torpedo with its flare,
ribbon and spark trail, the per-hull shield ellipsoid (honeycomb, ripple, breach filaments), the
spark and smoke fields, the four-layer explosion with after-pops, embers and a fixed flash-light
rig — is unchanged. `worldScale = SECTOR_SCALE × hullScale` (118) turns each of its **lengths**
into this map's units; counts, clocks and the blast's relative `scale` are ratios and were left
alone, the same law the sector was rescaled by. The arena's post chain came with it: a half-float
target, `RenderPass → UnrealBloomPass → OutputPass` at `0.48 / 0.72 / 0.72`, plus the DOM screen
flash (`#battle-flash`) and a lens shake that is added and taken back inside one frame.

**Actions, named.** `battle3d.js` now plays the arena's `ACTOR_ACTIONS` on every hull: `charge`
(nose down into the shot), `fire` (a recoil along the nose), `hit` (a decaying judder), `evade`
(sideways slip and roll), `brace` (roll flat, give ground) and `destroyed` (tumble out of frame,
last pose held). The channels are fractions of the hull's drawn length, so a titan lurches in
proportion. Flight is the tick's own motion as an **eased glide** (short-way yaw), not a teleport,
and the engine flame is the arena's Starfury art (`plume-art.js` + `plume-thrust.js` + four
textures in `public/art/`) driven by the same throttle curve: length first, then girth, then the
light it throws.

**The replay choreography** is one function per action, after the arena's turn duel:
- **Fire** — charge, then `fire`, then a beam from the nose; the burst guns (repeater, pulse
  lance) send a second lance. Warheads (swarm rockets, seeker missile, photon torpedo, plasma
  barrage, singularity lance) fly as the arena's torpedoes and detonate on arrival. A miss is
  thrown 8–14° wide, a swallowed shot stops in the bank, a blind shooter draws nothing.
- **Hit** — shield ripple + ionised fragments on the bearing face, breach filaments when the face
  gives out, molten sparks and smoke for damage through, the arena's blast (shield-blue when the
  shield stopped it, fire when the hull took it, debris only for a hull), a judder, screen flash,
  shake and a bloom pulse.
- **Crash / bump** — sparks at the contact, dust, the shockwave of a broken rock, both hulls
  judder.
- **Brace / Route / Evade / Boost / Repair** — the arena's actor poses plus a shield ripple, a
  slip shockwave, a drive kick or the crew's glow.
- **Destroyed** — the death scale follows the class, the four-layer explosion fires, the model's
  own meshes are detached and thrown (`shipBreakup`), four after-pops follow, and the wreck is
  hidden.

`resolveBattleRound` now records the verbs it applies on the first frame (`frames[0].actions`:
ship, kind, face, part), so the page animates exactly what the rules did; a new assertion in
`tests/tactical.test.js` fails if a brace stops travelling with the replay.

**Verified live** on room `E7F7` at Oria on the 8080 server: rounds 3–7 were replayed with **no
page or console errors**. Screenshots show the shield ellipsoids and honeycomb on hits, the
bloomed blast on a volley, thin beam tracers at the cruiser, a torpedo's glow, the engine flames
on the moving Corvette and Scout, and the Colony batteries' death — its meshes thrown, the model
gone, the label left reading `0/43 · lost`. Round 6's frames carried both braces (`1-colony-2`
and `0-corvette-4`) and the page answered with the shield ripples. `npm test` → **92 / 92**
(the concurrent swept-collision and controls work included).

Known deltas, all deliberate: impact points and muzzle points are the tick pose's nose and near
skin, not a raycast (the replay carries positions, not hits); the beam is the arena's **turn-duel
phaser** rather than its instanced flight bolts, because a WEGO tick is resolved at once; and the
shield spark sizes were scaled with `worldScale` inside the module, the one place the arena's
numbers were touched.

## A ship pick moves the camera (2026-11-30, follow-up)

The owner: *"zaznaczenie statku nie zmienia kamery"* — marking a ship did not move the camera.

**Three paths were silent.** An **enemy** pick (contact row, hull on the map, or Tab) marked the
target but left the shot on the old pair; a hull in a **sector** produced no selection at all
(`onBattlePick` required `state.battle`); and a **fleet row** on the galaxy map moved the selection
ring to its star but never called `map.focus`.

**What changed.** `battle3d.focus(ids)` frames a hull or pair on the captain's current bearing
(the same `frameShot`/`fitShot` as a mark), `chooseTarget` calls it with the chosen hull and the
new target, `onBattlePick` now reads the sector scene's own hulls (marking and framing them, and
saying so in the console), and a fleet row focuses its star. `__empire.selectFleet` follows the
same path for the console probe.

**Verified live** on the isolated 8091 server, room `YZ97`: a sector hull moved from (629, 261) to
the stage's exact centre (512, 201.5), an enemy contact in the Yila fight reframed the chosen
Corvette and the asteroid miner together, and a fleet row pulled Zuba from (315, 196) to the
map's centre (291.7, 202.2). `npm test` → **92 / 92**.

## One heading for the formation, and the arena's moving flame (2026-12-01)

*"all of the ships in formation should face the same direction you can see how they are
positioned in battleships lets use the flame animation from battleships also"* — so the sector
now dresses a whole fleet with **one** heading, and the engine flame is the Battleships arena's
current, moving plume instead of its older painted sprite.

**A fleet faces one way.** `sectorScene` turned every hull in toward the world from its *own*
berth (`yaw: atan2(-x, -z)`), so a squadron's noses fanned out and read as a scatter. The
heading is now the fleet's: `formationYaw` in `empire-rules.js` aims the formation along its
course while a station move is under way — from the last station it left, or the ring berth it
was drawn on when it has never been parked — and in toward the world when it is watching. Every
hull is dressed with that one yaw, the way the arena's squadrons all point down one bearing.
The never-parked case is the one that needed the ring berth: taking the destination as the
origin made a zero-length course and turned the whole fleet north.

**The flame is the arena's current shader.** `public/plume-styles.js` is
`Battleships/starship-tactics/public/plume-styles.js` copied whole (the comments say where it
came from and why): a fragment shader that paints the cone from the art's own UVs, with licks
travelling aft on the clock, standing shock diamonds, a white-heart-to-sooty-tip ramp and
additive blending under the bloom. `battle3d.js` keeps the arena's geometry, anchor and
`plumeFor` throttle curve — length first, then girth, then light — and drives
`uTime`/`uThrust` through `tickPlumeMaterial` every frame. Kerolox is the shipped look;
`?plume=rs25` and `?plume=raptor` are the other engines, and `?plume=art` puts the painted
Starfury texture back, still answering the same curve.

Verified: `npm test` → **157 / 157**, including a new `formationYaw` case per rule (parked,
never parked, under way from a station, under way from a ring berth). Live on the isolated 8093
server, room `YEA9`: the Kepa sector drew both hulls of each fleet with one identical yaw
(`f1` -1.571, `f3` 0.524). A course was then queued to (-150 000, 0, 100 000) and the turn
resolved; on the next load both `f1` hulls wore the course bearing **-1.063 rad**, identical,
instead of the old zero. The `plumes()` probe read every hull's flame as `procedural: true`;
the shader's clock advanced between two reads (3.51 → 4.35 s); and a hull that throttled up
from 0 to 0.45 went from a parked pilot flame (`opacity 0.549`, `drive 66.2`) to a burning one
(`opacity 0.753`, `drive 143.1`), with **no console or page errors** — so the arena's moving
flame is what the page draws.

## One camera for the galaxy and the sector (2026-12-01)

*"ujednolicmy kontrole kamery taką samą w mapie planety jak i galaktyki, wybierzmy tą z planety
jako wzór golden source"* — the sector's camera is the golden source, and the galaxy map now
wears it hand for hand.

**The same settings, not a lookalike.** `map3d.js` matches `battle3d.js` line for line where
the camera is configured: damping on at **0.09**, the wheel the only zoom and dollying
**toward the pointer** at **1.8×** a notch, the same **0.94 π** polar stop, no orbit on the
left or middle button (`LEFT: null, MIDDLE: null, RIGHT: ROTATE`), and the sector's touch map
(one finger orbits, two dolly and rotate).

**The same gestures.** The **right button orbits** and keeps the angle it is left at. The
**middle button pans** the galaxy across the screen with the sector's own `worldPerPixel`
arithmetic, and a **middle click** (or a **double click on bare space**) puts the whole galaxy
back on the fitted shot — the opening bearing at 1.58 × the galaxy's radius. The **left button
is the picking hand only**: it reads a world and never turns the camera. A right click is the
camera's, so it no longer picks a world by accident.

**Probes.** `map3d.js` returns `resetShot` and `view()` in the same shape as the sector's, and
`window.__empire` gained `mapView()` and `mapReset()`, so the two cameras can be read side by
side.

Verified: `npm test` → **157 / 157**, including a new `camera.test.js` guard that reads both
sources and fails if any of the shared camera lines differ. A live headless Edge session drove
the real pointer on the 8099 server: a right drag kept target and distance and moved the eye;
the wheel took the fitted 1 706 u shot to 1 095 u and slid the target toward the pointer; a
middle drag moved the target and kept the 1 095 u distance; a middle click restored the fitted
1 706 u shot at the origin; after zooming out to 3 120 u, a double click on bare sky restored
1 706 u as well; and a right or middle click on a world opened nothing while a left click
opened that world's sector (and Back to the galaxy returned to the map).

## One pool per resource (2026-12-01)

The owner's rule: *"during the turn each and every player has a limited number of actions
per resource — for example each ship has their own pool to use for movement skills etc; all
the actions take from one pool for each resource; all the turns must end before we go to the
second turn."*

**What was built.** `ACTION_POINTS` in `public/empire-rules.js` gives **each hull two action
points**, **each colony one** and **the empire one** for the turn. `ACTION_COSTS` prices every
order and names its pool: a star course or a sector course costs one point from every hull of
the fleet, landing a colony costs the colony ship one, a build or a cancellation costs the
colony one, an era advance or a refit costs the empire one. A fleet is given **one course a
turn** — a star course and a sector course are two bearings at once. `queueOrders` pays each
order from its pool as the sheet is built, keeps only what the pools can pay for, and returns
`refused` with a reason for each click that did not take; the HTTP order answer carries that
list to the console, which prints the first reason.

**The sheet is the ledger.** Nothing extra is stored: `actionPools(state, seat)` prices the
seat's `pending` sheet against its own hulls and colonies, and `viewFor` hands the result to
the page (`state.actions`: `hulls`, `colonies`, `empire`, each `{ left, total }`). Resolving
the turn clears `pending` with `blankPending()`, which is exactly what refills the pools — so
a captain's actions come back only after **every living human seat has ended its turn**, the
existing `allReady` gate in `lib/app.js`.

**The console.** The order sheet now opens with three pool rows (hull / colony / empire, left
of total); each hull card prints its own actions beside its hull pool; the base card prints
the colony's action and disables build/cancel when it is spent; the Advance button and the
refit buttons share the empire's one action; Fly and Land spend the hulls' points and refuse
a second course; a station course is checked against the same pool before the autopilot is
allowed to fly it. A refit click now posts its sheet (it used to sit unsent until the next
click), and a course refused by the server aborts the flight instead of spending the turns.

**Tests.** Three rules tests (per-hull pools and one course per fleet; one build or one
cancellation per colony with the pool refilling on resolution; an era advance and a refit
never in the same turn) and one HTTP test (two builds at one colony → one on the sheet, one
refused, `actions.colonies[home].left === 0`). `npm test` → **182 / 182 pass**.

## The hull becomes the base (2026-12-01)

The owner's rule: *"after landing colony ship is converted into materials to build the main base"*.

**What changed.** `BUILDINGS.mainbase` now has a real price — `cost: SHIPS.colony.cost`,
`ore: SHIPS.colony.ore`, taken from the ship itself so the two can never drift (60 alloys of work,
18 metals). Landing a colony ship no longer pushes a building onto the world: `applyOrders` breaks
the hull up and lays the base into the colony's queue **already paid for** (`progress: cost`,
`ore: 0`, `from: 'Colony ship'`), and the landing turn's own production step raises it — so a
captain's turn still ends with a base standing, but the books now say where it came from. The log
line says it too: *"<world> is settled — the colony ship is broken up for the main base: 60 alloys of
work and 18 metals."*

**One home for "what a finished item becomes".** The production step's tail was split into
`completeBuild(state, seat, system, item)` (exported): a building stands, or a hull leaves the yard.
The landing and the production loop now both go through it, and the tests use the same function
instead of writing a second copy of the rule.

**The console** reads the conversion rather than the conjuring: the hull card says *becomes the main
base*, the Land button *Land here — the hull becomes the main base*, the unclaimed-world note
*its hull is broken up into the main base*, and the base's palette description says the ship that
lands is broken up into it. `SHIPS.colony.desc` and the README's class table say the same.

**Tests.** The landing test now pins the rule: the base's price *is* the ship's, the landing lays it
down paid for instead of conjuring it, the hull is spent, and `resolveTurn` raises it in the same
resolution (queue empty, `mainbase` standing, the log line written). `npm test` → **187 / 187**.

## The world is the door: 60 % of the glass (2026-12-01)

The owner's rule: *"for map switch to the planet surface switch when more then 60% of the screen is
covered by the planet surface"*.

**A range was the wrong measure.** The sector's wheel zooms at the pointer, so the same planet
(27 000 u across, `worldRadiusOf`) is a wall of rock when the eye is aimed at it and a smudge on the
edge of the lens when it is not — the old breakpoint (its near stop, 900 u from the target) opened the
surface even when the world was not in frame.

**What replaced it.** `public/glass.js` — a pure module: `discPixels({radius, away, fov, height})`
turns the sphere into the disc its tangent cone draws, and `discShare({centreX, centreY, radius,
width, height})` counts the share of the viewport inside that disc on a 2 304-point grid (so a world
hanging off the edge counts as much as it looks, and a disc wider than the diagonal is the whole
screen). `WORLD_SHARE = 0.6` is the owner's threshold; `WORLD_STANDOFF = 2.4` radii is where the eye
is put on the way back out.

**The frame decides, not the wheel event.** `battle3d.js` measures the disc every frame and opens the
surface when the share is at or above `WORLD_SHARE` **and the eye is still closing on the world**
(`disc.away < worldAway`) — so a lens aimed at a hull in the far belt opens nothing, a captain who is
only looking around dives nowhere, and the door fires on the frame the damping carries the share over
the mark, not one notch late. Half a second's debounce keeps one opening one opening. A battle is still
exempt (`kind === 'battle'`).

**The way back out.** Coming out of the surface the sector camera was *inside* the planet (it was
inside when the ground opened), which is a sector drawn in backfaces. `backOffWorld()` now puts the eye
at `WORLD_STANDOFF` radii along its own bearing, on the world's centre — the planet fills ~43 % of a
16:9 glass, under the door, so the chain is armed both ways.

**Verified live (Playwright, Lyra · size 5, world radius 21 960).** Sector → surface at share
**0.605** after the share passed 0.499 (away 42 237 → 37 808, i.e. ~1.9 world radii); out of the surface
on the next notch, with the eye at **52 704 = 2.4 R** and share **0.325**; back in three notches later
(0.408 → 0.5 → 0.606); and the sector's far stop still returns to the galaxy at exactly
`distance 3 600 000`. New probe `__empire.glass()` reads `{ share, away, opens }`.

**Tests.** `tests/glass.test.js` (4): the 60 % door on a 16:9 glass, the count matching a disc's true
area and halving when it hangs off the edge, the eye-inside and no-world cases, and the stand-off
leaving the door armed. `tests/ui.test.js` now pins the wiring (the import, the disc projection, the
share test, the closing guard) and that a near stop is no longer the door. `npm test` → **187 / 187**.

## The door's blind spot: a world the eye is inside (2026-12-01)

Found by running the newest build, not by reading it: a fresh room opened the planet map by itself a
moment after the sector appeared. A sector scene opens with the camera on its default seat
(`420, 520, 760`), which is **inside** a 21 960-unit world; damping then drifts the eye a hair further
in, and `discPixels` answers `Infinity` from inside a sphere — so the share read **1.0** and `closing`
read true, and the door opened on a planet that was not being drawn at all.

The rule now carries the distinction: `worldDisc()` reports `inside` (`!(away > radius)`) with a share of
zero, and the door wants `!disc.inside`. A dive from outside is untouched, and the sector holds still
until a captain actually dives: in a live room the sector sat at share 0.002 / away 752 886 with the
planet closed across eight samples, and the same room's dive still opened the surface at share 0.605
(away 42 237 → 37 808; 0.499 on the notch before).

## The colony ship's menu is on the ground (2026-12-01)

The owner, looking at a freshly settled world: *"i think we are missing colony ship menu to create a base
on the planet"*. He was right two ways: the surface's right-hand panel said *"land a colony ship here,
then its menu opens"* and offered no way to do it, and the turn's clock (`End turn`) was covered by the
planet view, so a captain who dived down could not end the turn he had just spent landing a hull.

**The menu.** `openBasePanel()` no longer writes a dead-end note: a world with no base gets
`colonyCard(system)` — the seat's colony ship parked over it (`colonyHere`), the price of what it becomes
read straight out of `BUILDINGS.mainbase` (*"its 60 alloys of work and 18 metals become the main base"*),
the hull's remaining actions, and the one landing it has. Pressing it writes the sector's own order
(`queueColonize()`), arms the ground for the base's spot (`planet.arm('building:mainbase')`) and says so
in the hint, so one press plus one click on the ground is the whole founding. A landing already written
and a reloaded page with no spot yet still get *"Set the base’s spot on the ground"*, because
`ui.planetBases` is a session fact and the landing is not.

**The capital is not a prop.** The palette's `Main base` chip is now disabled until the world actually
holds one (`holdsBase`); before, it could stamp a base onto an unclaimed world. What it is for now is
giving a standing base its spot — and the HUD says *main base · spot not set* until it has one.

**The clock stays on the glass.** `#planet-view.battle` was `inset: 56px 0 0 0`, covering the 96 px
footer. It is `56px 0 96px 0` now, so the log and `End turn` are usable from the surface — which is the
whole point of landing from there.

**The surface follows the turn.** `refreshPlanetHud()` (called by `openPlanet` and by `render`, with a
`planetHudKey` so a poll never rewrites a hint the captain is reading) keeps the PLANET/BASE cells, the
palette and the hint in step; the panel already re-rendered, and now names what it holds (`#planet-panel-title`:
*Colony ship* or *Main base*).

**Verified live** in a new room (8MLR, Cygeon): the surface opened straight onto the colony card, one
press landed the hull (`pending.colonize` written, hull 1/2 actions, chip armed), a ground click set the
spot (HUD `main base · -165835, 1053543`), `End turn` was clickable **on the planet map**, and when the
turn resolved the HUD, hint, title and panel flipped to the main base under the captain's eyes, with the
log reading *"Cygeon is settled — the colony ship is broken up for the main base"* and *"Main base is
online"*. A second room (6ERB) covered the reload path and the "set the spot" button. `npm test` →
**188/188**.

**Not verified** — the base's spot is a session fact (`ui.planetBases`), so it is lost on reload and has to
be set again; that is written down here rather than fixed, because persisting it means a field per system
on the server. Touch and pinch are still unchecked, and no landing was tried on an ice/barren world where
`PLANET_TYPES[type].habit` is what decides.

## A colony to manage, an army to defend it (2026-12-01)

The owner's brief: *"add the missing mechanics … building settlements on the planets and space stations around
the planet and asteroid mining, I want steel mines on the planet and water refineries, power plants etc. all
needed for a thriving colony … as well as ground military tanks soldiers with guns cars planes with bombs,
colonies should have shield health to protect the sector against ship bombardments, it regens and can use a
skill to divert power to it, make the game completable … winning aka total destruction"*.

**The colony economy.** `BUILDINGS` gained the works a colony is actually made of — **steel mine** (+3 alloys),
**water refinery** (+2 energy, +1 population cap), **power plant** (+4 energy), **orbital station** (+1 science,
+20 ground defence), **shield generator** (+60 shield) — beside the mine, reactor, lab, habitat and shipyard
that were already there. `popCap` now reads every building's `pop`, not just the habitat.

**The ground army.** `GROUND` — infantry (25 alloys, 20 hp, 6 attack), scout car (30/26/9), tank (45/48/15),
bomber (60/30/20, Industry) — is laid down in the colony queue as `kind: 'unit'` and stands on the world when
it finishes (`completeBuild`). It shoots at bombarding ships through `groundDefence`, and it soaks a landing.

**The colony shield.** Every colony holds `COLONY_SHIELD.base` (40), plus 60 per generator, and regrows a
quarter of its bubble a turn (`COLONY_SHIELD.regen`). `divert` is a new **empire action**: it doubles every
colony's regrowth for the turn, and it shares the empire's one point with an era advance and a refit.

**Bombardment.** A new order (`ACTION_COSTS.bombard`, paid by every hull of the fleet) can be written with the
course that brings the fleet, so the shot leaves the tubes **on arrival** (`fleet.move.salvo`, resolved in step
4b after the fleets sail). The salvo meets the shield first, then the ground army, then the people and the
works; `groundDefence + militiaOf` fires back into the hulls in orbit, and a colony whose population reaches
zero is bombed flat — the world is left unclaimed, which is how a bombardment wins a war. A world under a salvo
is marked for the turn, so the battle step does not *also* open a tactical board over it: **bombard or fight,
one or the other**. Without a salvo the meeting is a battle the captain plays, exactly as before.

**Goals.** `goalsOf(state, seat)` measures the path off the state — found the base, raise a mine, reach
Industry, hold three worlds, raise a shield, field a ground unit, destroy every rival — and `viewFor` hands the
list to the console, which prints it under the World card with ✔ and progress.

**The console reads all of it**: the shield/defence/army line on the base card and on a hostile world, the
**Divert power** button beside Advance, a **Bombard <world> (shield N)** button on a fleet over a rival colony,
the ground army and the new works in the planet palette (units as `unit:tank`), and the goals card.

**Two real players played it.** A room created by `Alfa` and joined by `Bravo` (the `join` endpoint turns the
rival seat into a human one): both landed their colony ships on turn 1, Bravo laid down a corvette and Alfa an
infantry, Alfa diverted power, Bravo flew the corvette at Alfa's home and booked the salvo **with the course**
(`pending.move[0].salvo = s5`). On arrival the log read *"Ixa: the colony shield takes 8 of 8 — 32/40 still
up."*, *"the ground's fire takes a Corvette out of orbit"* and *"the ground answers with 55 — 1 hull lost"*, and
**no battle opened** — the salvo had claimed the meeting. `npm test` → **191/191** (three new rules tests:
shield-soak and return fire, regen with and without divert, army build + goals).

**Still a first pass.** The colony is managed at the world's own card (queue + shield + divert), not a separate
colony screen; buildings are still placed as markers on the planet map (the palette paints what the colony is
planning to build, the base card is what pays for it); stations are a building, not a separate orbit object;
space battles remain the tactical board. The victory condition is the existing last-civilisation-standing check,
now *shown* as a goal.

**Not verified** — a colony was never bombed to zero population in a live match (only in rules tests), so
"bombed flat" is untested on the wire; the ground army's effect on a *landing* (as opposed to bombardment) is
not wired — a landing still only checks the world's habitability; and no Sketchfab model has been added yet:
the buildings and units are still procedural markers on the ground.

## Every menu shows the thing, not its name (2026-12-01)

The owner's rule: *"everything should be represented in a menu by a render of the resource"*. A palette of
labels is a palette of labels: a captain cannot tell a steel works from a water refinery by reading. Every tile
of the planet's palette, every row of the base's build list, every hull card in the inspector and the hull's own
menu now carries a **picture** of what it offers.

**One studio, `public/resource-render.js`.** A hidden 192×144 WebGL canvas with a key light, a cool rim, a
hemisphere bounce and a `RoomEnvironment` probe, tone-mapped. A subject is the downloaded art when
`models/manifest.json` names a file for it — the thirteen hull classes and the capital — and a low-poly kit
built in the module when it does not: the mine's headframe and wheel, the steel works with its furnace and
chimney, the water refinery's tanks and pipes, the power plant's cooling towers, the reactor's dome and ring,
the lab's dish, the habitat's ring, the yard's gantry, the shield generator's coil and bubble, the station's
wheel, and the ground army — four riflemen in a file, a scout car, a tank, a bomber.

**Measured like a thing, not like a file.** Each mesh is measured on its own: a flat four-vertex plane, a part
named after a shadow or a skybox, or a part three times the next and almost none of the vertices is hidden and
left out of the box — the battleship's shadow catcher and the research ship's `Skybox` were shrinking both
ships to specks in frames fitted to their backdrops. The subject is then parked on the frame (structures and
ground units standing on `y = 0`) and scaled by its **projected** box in the camera's own axes, so a long hull
drawn three-quarters on still fills its tile.

**Once per subject.** Memory first, then `localStorage` under
`space-empire.pictures.v<version>.<kind>.<key>`; a version bump drops the last version's pictures and older
keys are pruned on the next paint. Renders are queued through the one WebGL context, so eighteen tiles opening
together still cost one studio. `paintPictures(root)` fills every `[data-picture]` frame under a menu; a frame
with no picture keeps its own background, and a browser without WebGL keeps its frames and its words.

**The menus wired**: the planet palette (BUILD structures; PLACE hull classes and ground units — the render
first, the name under it, grouped by its own `BUILD` / `PLACE` labels), the base card's build list in both of
its homes (the planet panel and the inspector's World card), the hull rows in the inspector and in a battle,
and the hull's own menu, which opens on a hero render.

**Verified live** (throwaway room `LVDY`, 1024×768): 18 palette tiles painted, the hull card and the hull
menu's hero painted, and a client-side base showed **15 build options with their renders**; no console errors,
and the palette's rect clears both the planet panel and the hint. `npm test` → **192/192**, one new UI test
(the menus carry `data-picture` frames, one painter, the kept pictures, and the backdrop rule).

**Not verified / not done** — the base list was checked against a client-side base in the throwaway room rather
than one founded by a full live match; planets, resources and the era ladder still print as words and numbers,
not pictures; and the palette's tiles are still the *editor's* markers — the same pictures would serve a real
build menu the day placing them costs the colony's alloys.

## 87 downloaded models in the game and in both editors (2026-12-01)

The owner dropped a Sketchfab library at *"C:\Users\arkad\Downloads\modele space empire"* — 93 files, 3.88 GB
— and asked for *"all models … into the editor and into the game"*.

**What went where.** Every .glb was copied into `models/<group>/` under a slug name; five `(1)` duplicates and a
stray `Tiled…msi` installer were left out, and `various_planets.glb` was skipped because the repo already holds
it as `planets/various.glb`:

| group | files | what it is |
| --- | --- | --- |
| `ships/` | 38 | the new fleet: fighters, freighters, destroyers, cruisers, carriers, capital hulls, the Star Trek set |
| `stations/` | 10 | freeports, ISF/ISS, `space-station-3/4/x`, modules, the 2001 wheel, the asteroid mining facility |
| `ground/` | 13 | the army: Abrams, army trucks, B-2/F-117/A-10/H-6/B-1B, soldiers, `human` |
| `terrains/` | 12 | island, hero mountain, Mars HiRISE, red plains, rocky desert, brimstone valley, hot springs, glacier, snowy mountains |
| `planets/` | 7 | gas giants, ringed giant, asteroid-belt world, Mira, `3iatlas` |
| `buildings/` | 2 | the thermal power plant and the chemical refinery |
| `props/` | 5 | AK-47, a tank round, three asteroids |

**Registered, not just copied.** `models/manifest.json` now names the fleet class by class (scout → light
fighter, cruiser → Leonidas, battleship → Aquamarine, dreadnought → Harbinger, titan → Mnemnosyne, …), the works
(`power` → cooling tower, `water` → refinery, `mine`/`steel` → mining facility, `station` → freeport, `shieldgen`
→ ISF post, `shipyard` → station modules), the **ground army** (`m1a2-abrams`, army truck, B-2, Polish soldier)
and every imported ground as a new terrain variant — terran 4, ocean 1, barren 6, volcanic 3, ice 7.

**The editors see them without a code change**: `/api/dev/assets` walks `ASSET_GROUPS`, which gained `ground`,
`stations` and `props`, so the game's own asset page lists 109 files and Editor3D's shelf lists 110 rows across
six groups. The game's `planet3d.js` carries the same slot tables (`BUILDING_SLOTS`, new `GROUND_SLOTS`) and a
new `dressUnit()` that drops the model onto a placed unit at `UNIT_SIZE = 46 × BUILD_SCALE`, so a tank on the
ground is the tank the owner downloaded, not a coloured capsule.

**Verified live**: the asset page draws the imported grounds (terran 1 measures 6 000 000 × 1 752 150 × 5 552 446,
94 390 triangles) and the imported scout (72 677 triangles); Editor3D lists all 110 assets and names all six
groups; the game serves `ground/m1a2-abrams.glb` (41 MB) and two tanks were placed on Cygeon with no console
error. `npm test` → **192/192**.

**Not verified / caveats**: these are big files — 100–150 MB models (`3iatlas`, `space-station-4`,
`uss-enterprise-d`, `polish-soldier`, `asteroid-42`, `sci-fi-space-station`) are a slow first load in a browser,
and the imported hulls keep their class's existing `nose` correction, which was measured on the Battleships art,
so a Star Trek hull may need a 90°/180° fix in the asset editor. The binaries are **git-ignored** (`models/ships/*.glb`,
`stations/`, `ground/`, `props/`, the imported planets and twelve terrains): 3.5 GB has no business in git, so the
manifest and code are committed and the art lives on this machine.

## The models are in the world (2026-12-01)

The owner's rule: *"all added models and units have to be really tested in the game, embedded in 3-D space on
the planet — units with collision for buildings and vehicles, with shots when they fight, the whole society
with the available models"*. The palette's pictures were only the menu; this puts the same things **on the
ground**.

**Real art, everywhere.** A structure or a unit placed on the planet is its downloaded model when
`models/manifest.json` names a file — the cooling tower, the refinery, the mining facility, the freeport and
ISF stations, the yard modules, the Abrams, the truck, the soldier, the B-2 — and a hull parked on the ground
is its class's ship art. A thing with no file (the lab, the reactor, the habitat) gets the studio's own kit
(`studioModel`) at the size the palette draws it, so there is no grey box left on the map. Placing a hull or a
unit used to leave the coloured capsule on top of the model; the model now replaces it (`group.clear()`).

**The colony is on its own ground.** `layoutSociety` lays the state out: every work in `system.buildings`
stands in a ring around the capital, every unit in `system.ground` outside them, each on the terrain and facing
the base — the whole society, not only what the editor painted. A rival fleet at the system is drawn overhead
as its hulls (`layoutSky`, a slow ring 90 000 units up, each hull under a lamp in its seat's colour), and the
scene is re-laid out only when the state changes (`layoutWorld` keys on the world, the works, the army, the
fleets and the salvo; the console calls `planet.sync(system, worldExtras(system))` after every render).

**Collision.** Every capital, structure, hull and unit claims a circle (`clashAt`), and the palette refuses a
taken spot out loud — *"No room: the capital already has that ground — Alloy mine needs its own."* — instead of
silently stacking. The base's own circle moves with it, `undo` takes a unit's circle with the mesh, and a
downloaded ground that arrives later re-seats the colony, its gunners and the blockade ring (`reseat`).

**Shots.** A world marked with a salvo (`system.bombarded`) answers it: `fireShot` sends a dart of light from a
fielded unit up at a hull and one down from the hull at the ground, every 0.55 s, `stepShots` flies them and
they arrive as a flash — *"with arrows when they fight"*. The gunners are read off the scene, so a hill that
grows later moves the fire with it.

**Verified live** (room `WGQL`, world Lyra, 1400×900): all **8 palette buildings** and all **4 ground units**
placed, plus a scout and a titan parked on the ground — 13 model files fetched
(`ground/m1a2-abrams.glb`, `ground/polish-soldier.glb`, `ground/ural-4320-soviet-army-truck.glb`,
`ground/northrop-grumman-b-2-spirit-stealth-bomber.glb`, the refinery, cooling tower, mining facility, freeport,
ISF, yard modules, mainbase, `ships/light-fighter-spaceship-free.glb`, `ships/capital-ship-mnemnosyne-low-poly.glb`)
with **no console error**; a colony of 5 works + 4 units laid out at 22 032…33 800 units from the capital with
`defenders: 5`; a rival fleet of two hulls overhead at `y = 336 611`; and a salvo firing **1–4 tracers** in
flight at every sample. Collision refused a tank placed on the colony's tank and a mine placed on the capital,
with the hint naming the owner. `npm test` → **193/193** (one new UI test: the scene, the collision, the shots
and the console wiring).

**Not verified / not done** — the shots are a *visual* answer to a salvo; damage still resolves on the server,
and a unit does not walk, so collision is placement-only. The colony ring is a ring: works are not placed at
hand-picked spots on the ground, and two worlds show the same layout. The imported grounds are dark under the
planet's sun on some worlds (Lyra's island reads grey), which is the terrain fit's own problem, not the units'.

## The surface opens from above, and a click is a door (2026-12-02)

The owner: *"camera on planet surface should start from a look from above highest it can be before switching
camera you can also click on planet to enter ground map and enter system from galaxy map"*.

**The surface starts at the far stop, looking down.** `planet3d.js` gained `overviewShot()`: the eye sits on
`controls.maxDistance` (80 000 000 u, one notch before the wheel hands the view back to the sector), above the
capital, with a 6 % lean off the pole so the orbit keeps an azimuth. `open()`, the world-ground arrival and the
terrain-art arrival all take that shot; the old close framing is now `capitalShot()`, and the middle click keeps
asking for it. `setBearing()` still takes the sector's compass, but it now leans the overhead opening look
instead of moving the eye down to the sector's elevation — the dive starts high with the same north.

**A click on the world is the second door.** `battle3d.js` reports `onWorld` when a plain left click raycasts
the world body, and `game.js` answers by opening that world's surface. The wheel's 60 % measurement still
works. A marked fleet or an armed skill owns the click instead, so courses and targets are unchanged; a battle
is off the chain. The galaxy already opens a sector on a star click, so the click chain is now **galaxy →
sector → surface** without scrolling.

**Verified live** (room `XGK9`, world Oria, 1600 × 900): a galaxy click on Oria opened the sector; a click on
the world body opened the surface at `distance 80 000 000`, eye `y 83 254 326` over target `y 3 398 456`,
bearing `(-0.059, 0.998, -0.010)` — the whole 60 000 000-unit map in frame from above. Three wheel notches in
closed to `15 182 204`; one long wheel out returned to the sector. A middle click restored the capital shot
(`831 093`). With the colony hull marked, the same world click laid a course instead of opening the surface.

**Tests.** `npm test` → **203 / 203**. `tests/ui.test.js` now pins the overview shot at `controls.maxDistance`,
the capital's middle-click shot, the `onWorld` raycast and console wiring, and the galaxy's click into a
sector; `tests/camera.test.js` follows the capital shot's new name.

## The orbital economy, restored after a history rewrite (2026-12-09)

A `git fast-import` + `reset --hard` at 10:51 on 2026-12-09 purged a 110 MB blob and took the uncommitted
tree with it: the orbital economy left `public/empire-rules.js` while its panel, tests, harness and brief
survived untracked. It was rebuilt from the Copilot session logs — every `edit`/`create` call is recorded
there — by `tools/restore.mjs`, which replays the writes for one file set in timestamp order.

| Check | Evidence |
| --- | --- |
| The economy is back | `empire-rules.js` 2 926 lines; `MODULES` 14 entries, `incomeOf`, `resolveEconomy`, `AI_STYLES`, `CREW`, `staffPlan`, `moduleYieldOf` all present |
| The suite | `npm test` → **267 tests, 262 pass, 5 fail** — all five are the planet-surface line's orphans (`loading`, `tiling`, `topography`, two UI assertions), not this work |
| The economy's own tests | `node --test tests/economy.test.js` → **23 / 23** |
| A match ends without an exception | seed 21, 40 turns: `owned 4, modules 4` |
| 100 headless matches | **0 anomalies**, 2 decided, starvation **234** events; at turn 60 a median seat: alloy income 14, ore 5, bank ore 714, food 6, crew 18, modules 11, platforms 9, worlds 4 |

**What the replay could not carry over, and had to be re-decided by hand:** the tier-0 polymer costs (a
station could not bootstrap — every module wanted polymers nothing produced), the gas scoop's price
(60/10/3 → 45/8/0), the platform's (2 → 0 polymers), `CREW.hungerTurns` 6 and `moraleDown` 0.08, the
refinery at era 0, and the AI block that spends a station's turn. Each was found by a failing test or the
harness, never by reading the diff.

## The station is a target: shields, silence, boarding (2026-12-09)

The owner's rules from the same day, implemented: a **world is won by taking every enemy system** (no
dominion threshold — the dead `VICTORY_SYSTEMS` constant is deleted), **capture inherits whatever the
fighting did not destroy**, and a station **fires while its shields hold, goes silent when they fall, and
can then be taken by a boarding party**.

| Rule | Where | Check |
| --- | --- | --- |
| A station has shields and hull, scaled by its rung (40 / 60 per level, +9 fire, +6 regen) | `STATION_DEFENCE`, `stationShield*` / `stationHull*` / `stationSilent` / `stationFireOf` | `tests/orbit.test.js` — a live station reads `silent: false`, a downed one `true` |
| A salvo meets the station **before** the colony: shield, then hull, then the station is gone and the belt with it | `bombard` | a battleship (55) takes a level-1 bubble (40) down and spills 15 into the hull |
| The station's guns count in a battle's defence, and stop counting once it is silent | `resolveTurn` step 5 | the same |
| Shields regrow before the turn's salvos, so a siege must be pressed | `resolveEconomy` | — |
| A fleet that owns the sky over a silent station **boards** it, and the world changes hands with the works intact | `boardProblem` / `boardStation` / step 5b | end-to-end: one turn of `bombard` takes the world with `the station was inherited, not destroyed` |
| Capture destroys nothing orbital | `claimSystem` | a captured world keeps its station, module and platform |
| Crew live in the settlements: the ceiling is the colony's people, not a ring of beds | `housingOf` | a pop-10 colony grows the crew with no habitat built |

**The AI had to learn the war**, and each fix came from a measurement, not a guess: fleets carried a miner,
so the raid rule skipped every one of them (**0 captures in 6 seeds**); the era ladder is gated by colony
buildings, so the rivals banked 690 science and stayed in Settlement (**era 0 at turn 160**); and the
`|| ships.length >= 4` escape hatch sent four corvettes at militia 26 and lost them. Fixed by splitting
warbands from rigs, building the next era's milestone, dropping the escape hatch and counting station guns
in the target's defence.

| Measure | Before this pass | After |
| --- | --- | --- |
| Seats eliminated, 100 matches | 2 | **17** |
| Wins by habit (balanced / pioneer / warlord / engineer) | 0 / 1 / 0 / 1 | **1 / 3 / 0 / 3** |
| Starvation events per habit | ≈ 55 | **≈ 156 total, ~2 per seat-match** |
| Turn-60 medians (per seat) | alloy 14, ore 5, platforms 9, crew 18, modules 12 | **alloy 21, ore 9, platforms 16, crew 20, modules 12** |
| Anomalies across 100 matches | 0 | **0** |
| `npm test` | 267 / 262 / 5 | **274 tests, 269 pass, 5 fail** (all five the planet line's) |

**Still open:** no human has played the siege or the boarding party; the 3D layer draws no shield bubble or
"down" state; and 83 of 100 matches still run to the cap, which is now a balance question rather than a
missing rule.

