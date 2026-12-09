# SpaceEmpire

An Age-of-Empires-shaped 4X in space, played in a browser: a homeworld, colonies that
produce, a research ladder of **eras**, asteroid belts that feed a **metals** economy
through mining rigs and transports, a shipyard on the main space base that lays down a
class per age, fleets that fly between stars and jump the **relay network**, and rivals
that do the same. Turn-based, multiplayer, no build step, no packages — Node's standard
library on the server and a CDN-pinned three.js in the page.

```
npm start            http://localhost:8080
npm run host         the game plus a public tunnel, so a friend on another network can join
npm test             the rules, the battles, the models and the HTTP surface (203 tests,
                     twenty of them real AI-vs-AI matches played to a decision)
npm run play         a scripted captain that plays a whole match and can win it
npm run models:check are the Sketchfab links in public/models/catalogue.json still alive?
```

Requires Node 22 or newer and a browser with WebGL2.

## Playing

1. `npm start`, open the address in a terminal it prints.
2. **New empire** — pick a name, a seed and how many rivals. The seed names the galaxy, so
   the same seed gives the same map.
3. Each turn: click a star to select it, queue what you want built there, pick a fleet and
   a destination star to fly it (the route prices itself), send the miner and transport out
   to a belt, decide whether to advance an era, then **End turn**. Every hull, every colony
   and the empire has a limited pool of actions for the turn, so the sheet is a choice.
4. The turn resolves when every human seat has ended theirs — the map moves once, at once,
   which is what makes it a turn-based game and not a race.
5. **Copy invite** hands out a link with the room code. Its note says plainly whether that
   link crosses networks (see *Playing with friends*).

### The loop

| Phase | What happens |
| --- | --- |
| Production | Every owned system adds its planet's yield, scaled by the era multiplier. Population grows by one every other turn, up to the world's cap. |
| Upkeep | Each hull costs energy off that income; a seat left in the red has its last hull mothballed that turn. |
| Industry | Miners cut their belts, transports load from them and land the ore at a yard, research ships read the world they orbit. The metals arrive in the bank, not in the belt. |
| Building | Each colony turns `planet alloys + 4` of work into the head of its queue; a finished hull appears in that system's fleet, a finished building joins the world. A hull or base also spends its **metals** when it is finished — short of metals, it waits at the head of the queue. |
| Movement | Fleets fly their route one leg a turn — a sublight hop priced by distance, or a relay jump between gates — and are drawn between the stars while they are under way. |
| Contact | Where two flags meet, the fight is played by hand on a 3D battle map — it must be finished before the next turn. |
| Rivals | Every non-human seat grows, expands and raids by the same rules. |
| Turn ends | The turn counter moves, every action pool refills, queues clear, and the next order sheet opens. |

### Actions: one pool per resource

A turn is not unlimited work. Every acting resource keeps **one pool of action points for
the turn**, and every order it takes is paid from that same pool — movement and skills
share a hull's points, a build and a cancellation share a colony's, an era advance and a
refit share the empire's:

| Pool | Holds | Pays for |
| --- | --- | --- |
| Each hull | 2 | A course to a star (1 point from every hull of the fleet), a sector course (1 from every hull), landing a colony (1 from the colony ship). A fleet is given one course a turn. |
| Each colony | 1 | Laying down a build, or cancelling a queued one. |
| The empire | 1 | Advancing an era, or buying one refit. |

An order whose pool is already spent is left off the sheet and named on the console. The
pools are spent as the sheet is written and **refill only when the turn ends** — and a turn
resolves when every living human seat has ended theirs, so no captain gets a second turn's
actions before the others have finished. The console prints what is left in each pool: a
hull's actions on its card, a colony's in the base card, and all three at the head of the
order sheet.

### Metals, yards and the class ladder

Every world may sit in an **asteroid belt** (richness 0–3; every homeworld is a 3). Ore
does not teleport: a **miner** anchors in a belt and cuts `2 + belt × 3` metals a turn into
its own hold (20), a **transport** loads from your miners in the same system (capacity 30),
and a transport is the only hull that lands ore at a **yard** — which books the metals into
the empire's bank.

A **yard** is a homeworld (the main space base always has one) or any colony that has built
a **Shipyard** (Industry era). No hull leaves a world without a yard. Alloy work still fills
a colony's queue, and when the item is finished its **metals** price is paid from the bank;
short of metals, the item waits at the head of the queue, marked `WAITING FOR METALS` until
a hauler lands the difference. The opening fleet is a corvette and a scout, a colony ship,
and a miner plus a transport in the home belt, with 90 metals in the bank. A room saved
before this pass is migrated once, on load: belts, the relay network, the 90-metal bank and
a working fleet — and never again, so a lost miner is not replaced on every restart.

**The main base is not bought — it is the colony ship.** Landing a hull breaks it up where it
stands, and what it was made of becomes the base: `BUILDINGS.mainbase` costs exactly what
`SHIPS.colony` costs (60 alloys of work, 18 metals), so the landing is the payment and the base
goes up in the landing turn's own production step. A captain therefore has one base per colony
ship and no way to buy a second, which is the whole point of the opening being one hull.

| Class | Era | Alloys · metals | What it is for |
| --- | --- | --- | --- |
| Scout | Settlement | 20 · 6 | Cheap eyes. |
| Corvette | Settlement | 35 · 10 | The line ship of the first age. |
| Colony ship | Settlement | 60 · 18 | Settles one world: the hull is broken up there into the main base. |
| Asteroid miner | Settlement | 45 · 14 | Cuts a belt into a 20-metal hold. |
| Transport | Settlement | 40 · 12 | The only hull that lands ore at a yard; 30. |
| Research ship | Settlement | 55 · 10 | Parked, it adds `2 + the world's own bonus` science a turn. |
| Cruiser | Industry | 80 · 24 | A hull that wins even fights. |
| Dreadnought | Dominion | 160 · 48 | A fleet in one hull. |
| Titan | Ascendancy | 260 · 90 | The final age's capital hull. |

The right panel prints the whole ladder with the age that unlocks each class, so "what
does the next era buy?" is a glance rather than a guess.

### Flight and the relay network

Any world can reach any world; a sublight hop costs its distance:

```
turns = max(1, round(distance / 260))
```

so a hop between neighbours is one turn and a crossing of the galaxy is about six. The
galaxy also lays **mass relay gates** — about one star in five — strung into one connected
network (a minimum spanning tree plus a chord, so there is more than one way through). A
jump between two linked gates costs **one turn whatever the distance**, which makes the
relays the road for long crossings.

The route a fleet flies is chosen when the order is written: `findPath` prices every
sublight hop and every relay jump and hands back the cheapest list of worlds. Pick a fleet
in the right panel, then click the target star: the route is drawn across the galaxy, the
**Fly** button prices it (`5 turns · relay`), and the sector view waits until you click a
star with no fleet in hand. A fleet under way is drawn *where it is* — a fraction of the
leg it has flown — with the rest of its route ahead of it and a `»3` count of turns, so the
map shows the journey, not only its endpoints.

### The galaxy on screen

The map is a place, not a diagram. The Battleships arena's **nebula sky** — the galactic
band and its three drifting cloud sheets — wraps the whole star map, and seven haze banks
hang between the stars at positions seeded by the galaxy's own seed, so every map has its
own weather. Each world with an asteroid belt wears a ring of rock (more rocks, richer
belt), a relay gate wears two counter-tilted rings, and the gates are joined by glowing
roads that pulse. Fleets are drawn where they are, with their remaining route ahead of
them; the selected fleet's route to the selected star is a bright teal line with a ring on
the target.

The camera is a sector's camera, because a hand that has learned one view already knows the
other: **right-drag orbits** and keeps the angle you leave it at, **middle-drag slides** the
galaxy across the screen, the **wheel is the only zoom** and it dollies toward the pointer,
and a **middle click** (or a double click on bare space) puts the whole galaxy back in frame.
The left button only ever picks.

### The planet, up close

A world has its own map, at the scale of a strategy game rather than a diorama: **six million units**
of ground on a four-hundred-cell grid — four hundred times the first pass's six thousand (fifty, then
twenty more), so the capital is a place inside a country rather than the whole of it — drawn from a
**downloaded terrain per planet type** (`models/terrains/*.glb`, nine files with variants — a world
picks by its own id) with a seeded height field as the floor when there is no file. The ground is
squashed twelve-to-one vertically (`MAP_RELIEF`), or a fifty-times map would be fifty-times cliffs.

**Each planet now owns its surface map.** The 26 `models/maps/sN-surface.json` files are no longer one
copy of the same golden painting: `VueWorldEditor`'s `npm run maps` reads the same studio board and the
saved match, builds each system's ground through the game's own `buildSurface()`, and paints its
1920 × 1920 Tiled layer with that type's tiles — grass and plains for a terran, ice and rock for an ice
world, ash and lava for a volcanic, the cloud bands for a gas giant. The maps feed the ground's detail
atlas, so a forest floor, a dune and a lava plain are different materials under the same palette. The
studio board's baked colour and normal maps are repeated finer than the old one-board-across-the-world
tiling, which is what gives the town shot soil and stone instead of a smooth painted sheet.

**What stands on the ground is bigger.** The owner's 2026-12-02 request — *"keeping the current size of
the map and making units and resources 2x their current size"* — doubles `UNIT_SIZE` and the resource
boulders; the map, its 400 cells and the capital do not move.

**What a colony is made of.** The works are `BUILDINGS` entries, and each pays its alloys over the queue's
turns and its metals when it comes online: **alloy mine** (+2 alloys), **steel mine** (+3), **water refinery**
(+2 energy and +1 population cap), **power plant** (+4 energy), **fusion reactor** (+2 energy), **research lab**
(+2 science), **orbital station** (+1 science, +20 ground defence), **shield generator** (+60 shield), and the
**shipyard** that makes a second world a yard. A colony also raises a **ground army** — infantry, scout car,
tank, and (from Industry) a bomber — out of the same queue (`kind: 'unit'`), and those units stand on the
world: they fire at a bombarding fleet and soak the next landing.

**A colony has a shield, and a captain can lean on it.** Every colony holds 40 points of shield plus 60 per
generator, and regrows a quarter of it a turn; the **Divert power** button spends the empire's one action to
double that regrowth for the turn (it shares the point with an era advance and a refit, so a captain chooses).

**Bombardment is a choice, not an accident.** A fleet over a rival colony can be given a **Bombard** order —
best written with the course that brings it, because the salvo rides the course and leaves the tubes on
arrival. It meets the shield, then the army, then the people and the works; the ground fires back into the
hulls overhead, and a colony whose people are gone is bombed flat and the world left unclaimed. A world under a
salvo is marked for that turn, so the tactical battle is **not** also opened over it: bombard or fight, one or
the other. Without a salvo the meeting is the board, exactly as it was.

**The path is printed.** `goalsOf` measures the captain's progress off the state — found the base, raise a
mine, reach Industry, hold three worlds, raise a shield, field a ground unit, destroy every rival — and the
console prints it under the World card with ticks and counts, so "the last civilisation standing" is a target
rather than a slogan.
**The maps are a chain, and both the wheel and a click walk it**: click a star on the galaxy map and its
**sector** opens; click the world in that sector and its **surface map** opens. The wheel still walks the
same chain — pull in on the star map past its near stop, dive at the world until its disc covers **more
than 60 % of the screen**, pull out past the whole planet for the sector, and pull out of the sector for
the **galaxy** — so a captain may scroll or click. The **surface opens from above at its far stop**: the
eye starts at the highest zoom-out the wheel can hold before the next notch hands the view back to the
sector, looking down on the whole ground with the sector's compass, and every zoom comes down onto it
(the owner, 2026-12-02: *"camera on planet surface should start from a look from above highest it can be
before switching camera"*). A middle click keeps the capital's close framing. The door into a surface is
not a range but a measurement — `public/glass.js` projects the world as the disc it draws and counts the
share of the viewport inside it, so zooming at a hull in the far belt opens nothing. A battle is not on
the chain: a fight keeps its own way out.

Everything that is the **world** is written as a multiple of `MAP_GROWTH` — a thousand now, fifty times
twenty — so its relief, its sea plane, its grid and the camera's reach keep the same share of the map as
before. What stands **on** the world is written as a multiple of `BUILD_SCALE` instead: the owner's rule
(*"odetnij rozmiar bazy od map groths żadne budynki niepowinny być z tym powiązane"*), because a capital that
grows with the map keeps 8.7% of it forever and a bigger planet then buys the player no more room. That
multiple is `200 × ART_SCALE`, and `ART_SCALE` is thirty since the owner's 2026-12-02 word — *"wszystkie
drzewa resource budynki wyskalujmy 30 krotnie do góry … jedynym wyjątkiem jest teren i skala mapy powierzchni
planety"*: the capital is 3 120 000 units across, a building 1 380 000, a ground unit 1 656 000, and the
trees, stones and ore are planted on slots thirty times wider (`public/foliage-field.js` reads the same
number), while the ground itself is still the sixty million units of tile map it always was. The camera may
come down to `300 × ART_SCALE` to look at them. The mesh keeps four hundred cells a side, so the
twenty-times map is the same number of triangles as the ten-times one: the same country with more room between
towns.

The capital's spot is chosen **once**: the palette's BUILD row arms it, a click on the ground
sets it down, and after that the chip is disabled and neither a click nor a call can move it
(`baseLocked`). With nothing in hand a click on the capital **opens its menu** on the right —
the yard's queue, everything it can build, and the era advance — which is the same card the
inspector shows in the galaxy; clicking bare ground or `✕` or Escape puts it away. The PLACE
row drops hull classes as markers, and every structure and hull takes its height from whichever
ground is drawn, including a terrain that arrives after the map opened. Units on a planet do not
act yet — this is the editor's first pass. Camera: right-drag orbits, middle-drag pans, the
wheel zooms, exactly as in a sector.

**Every menu shows the thing, not its name.** The owner's rule (2026-12-01): *"everything should be
represented in a menu by a render of the resource"*. So a palette tile is the render first and the name
under it, and the base's build list, every hull card in the inspector, and the hull's own menu carry the
same picture. `public/resource-render.js` is one offscreen studio: a hidden 192×144 canvas with a key
light, a cool rim, a hemisphere bounce and a `RoomEnvironment` probe, tone-mapped. A subject is the
downloaded art when `models/manifest.json` names a file for it — the thirteen hull classes and the
capital — and a low-poly kit built in the module when it does not, so the mine, the steel works, the
water refinery, the power plant, the reactor, the lab, the habitat, the yard, the shield generator, the
station and the ground army (riflemen, scout car, tank, bomber) all have a face. Subjects are measured
mesh by mesh — a hull's four-vertex shadow catcher or a `Skybox` ten times the ship is hidden and left
out of the box, or the ship becomes a speck — and framed by their **projected** box, so a long hull
drawn three-quarters on still fills its tile. A picture is rendered once and kept in memory and
`localStorage` under a versioned key (older versions pruned), so a rebuilt menu paints instantly; a
browser without WebGL keeps the frames and the words.

**Every world has its own ground, in its own colours, and half of it is fit to build on.** The owner's ask
(2026-12-02): *"create a new map for the planet surface based on their size and color use similar colors for the
surface and lets have at least 50% flat surface we can place buildings only on flat surface"*. `public/surface-map.js`
builds one world's surface: the studio board (`models/terrains/studio/heightmap.json`, authored in
procedural-terrains.com) is read through the world's own symmetry — a rotation and a mirror folded from its id — so
two terrans are two coastlines and not one copied twice, ranked to the type's own sea share, and then **flattened**:
the plains are the blurred country with a roll left in them, the high country keeps its own field, and the line between
them is bisected until at least half the land passes `flatEnough`. `SURFACE_TYPES` carries each type's sea share, snow
line, tree share, colours and water: a terran is the green world, an ice world white and blue, a volcanic one basalt
against ember with lava in its hollows, an ocean world mostly sea. The flatness limit is an **angle** (`limitFor`), so a
plan worked out on a coarse grid is held to the same ground a 1024-square world is. The palette paints a continuous ramp
rather than bands, which is what keeps a coast a coast and not a staircase of quads.

**A building needs flat ground, and the pointer says where it is.** With something in hand the placement ghost — a disc
in the footprint the click will claim, with a halo big enough to read at any zoom — glows **green** where the thing fits
and **red** where it does not, breathing so it reads as a place rather than paint. Flat ground is the rule for a
structure: under water is refused as under water, a slope as too steep, a taken spot by the name of what owns it
(`fitAt`, one rule for the ghost and the click).

**A gas bank is a hiding place, not a hitbox.** The owner's rule: *"nebulas shouldnt have a hitbox it just should detect
once the ship is inside it since then it can not be targeted by enemies"*. So a course may be laid through a bank and a
bank closes none of the sector's open shares (`courseOpen` counts stone fields only) — what a bank does is blind the
sensors: a hull inside one cannot be shot at, cannot shoot out of it, and a shot through it is swallowed (`insideNebula`,
`lineInNebula`).

**The models are in the world, not only in the menus.** Every structure and ground unit the palette offers
stands on the planet map as its downloaded art where `models/manifest.json` names a file — the cooling tower
for the power plant, the chemical refinery for the water works, the mining facility for mine and steel, the
freeport and ISF stations, the yard modules, and the army: the Abrams, the truck, the soldier and the B-2 —
and as the studio's kit where it does not, so a lab is a lab and not a grey box. The colony's **own** works
and army are laid out from the state in a ring around the capital (`layoutSociety`), a rival fleet is drawn
overhead as its hulls (`layoutSky`), and a world under a salvo answers with tracers up at the hulls while the
salvo comes down (`fireShot`/`stepShots`). Nothing stands inside anything else: every capital, structure,
hull and unit claims a circle (`clashAt`), and a taken spot is refused with the name of what owns it
(*"units with collision for buildings and vehicles"*, 2026-12-01).

**A world with no base opens on its colony ship's menu.** The hull that settles a world is broken up
into its base, so the surface is where that happens: the right-hand panel says what the hull becomes
(60 alloys of work and 18 metals, straight out of `BUILDINGS.mainbase`), how many actions it has, and
offers the one landing it will ever have. The landing is the same order the sector's Land button
writes, and the same click arms the ground for the base's spot — so a captain dives, lands, picks the
spot, and **ends the turn without climbing back out**: the footer stays on the glass over the planet
map, and when the turn resolves the HUD, the palette and the panel turn into the base's own card under
his eyes. The BUILD row cannot invent a capital: its `Main base` chip is disabled until the world
holds one, and then only gives it a spot.

### The editor is another project

**This repo is the game.** It plays: a galaxy, sectors, battles, worlds to land on. It carries **no authoring
tools** — no terrain workbench, no map painter, no asset shelf in its toolbar — because authoring lives in
**`Editor3D`** (the `space-empire-editor` project, Vite + React Three Fiber, `npm run dev` → `:5173`). That
project is the one place art and maps are made: the terrain workbench (`/tools/terrain-editor.html`), the map
editor (`/tools/map-editor.html`, galaxy overrides and the per-world tile maps, in Tiled's own file shape), and
the asset shelf (`/tools/assets.html`, every model and the numbers that place it). Its dev server proxies
`/game/*` to this server, so those tools read the game's models and write them back through the same door.

**`VueWorldEditor`** is the companion editor for the **planet surface environment** itself — the golden ground
every planet is built from. It is Vite + Vue 3 + Three.js (`npm run dev` → `:5174`, the same Vue the console at
`/vue.html` uses), and it generates and sculpts the heightfield, paints the ten palette bands, sets the sea, sky,
sun and life, and shows the world both as a landscape and as a planet. **Save to game** writes
`models/maps/golden.json` through the existing `POST /api/dev/golden` door, so what is authored there is what
every planet plays on. It carries no gameplay; the seam is still data, one direction.

The seam between the two is **data, one direction**: the game *serves* `models/` and *reads* the tables
(§ The maps are a chain and the files the editor writes), and it owns the write endpoints the editor calls —
`POST /api/dev/terrain`, `/api/dev/manifest`, `/api/dev/asset`, `/api/dev/galaxy`, `/api/dev/map`, every one of
them loopback only, so a stranger's browser on the network cannot write this machine's files. Nothing in the
game imports the editor, and nothing in the editor imports the game's views: it renders with its own scene and
loads the game's art as data.


### Sectors and battles

Clicking a planet opens its **sector** in three dimensions — the world itself, and every
hull in orbit around it. The sector covers only the map, so the panels stay usable: a
fleet can be ordered to this world while you are looking at it, and `Back to the galaxy`
(or Escape) returns to the map. With a fleet selected, a click on another star is that
fleet's destination instead, and the galaxy stays on screen to show the route. A battle
opens by itself the moment two flags share a system and one of the captains is a human,
takes over the whole window, and the turn cannot end until it is fought out.

### Battleship mechanics

A fight is the *Battleships* arena's own combat, ported to turns, and resolved **WEGO**:

- **Both sides write the round blind.** You plan and seal it; the rival's plan was sealed when
  the round opened and you never see it (the server sends it as `sealed`). Then the round is
  played out in six ticks and replayed on screen.
- **Four shield faces** — fore, aft, port and starboard — each with its own charge. Which
  one bears is decided by the **target's rotation**, not by the shooter's choice, so coming
  about is a real decision. A shot the face absorbs touches nothing behind it.
- **Four parts** — weapons, engines, steering and hull. Kill the guns and a hull cannot
  fire; kill the drive and it cannot make way; kill the steering and it cannot come about;
  only the hull pool ends a ship. A shot reaches a part only through the shields.
- **Momentum and turn radius.** One point of thrust is worth **2 200 units of velocity**,
  delivered across the round's six ticks (a sixth of it shows up each tick), and no hull flies
  faster than **2 360 a tick**. The drive vectors the drift toward the nose each tick, so a hull
  flies an **arc**, not a kink:
  its turn radius is `speed ÷ the class's turn rate` — a fighter swings 90° a round (9 000
  units at full tilt), a warship 60° (13 500), a destroyer 36° (22 500). Momentum carries into
  later rounds, trimmed 20 % by the helm, so a hull that burns early keeps moving after the
  points are gone.
- **Lead times.** A gun lands on the tick it says it does — the pulse repeater on tick 1, a
  photon torpedo on tick 3, a singularity lance on tick 4 — and you aim where the target *will*
  be. A hull that manoeuvres out of that spot is harder to hit: every 3 700 units it moved off
  the aim costs 1 point of accuracy, up to 40.
- **A gun book per class**, with the arena's damage, accuracy, drain and pierce, each on its
  own cooldown (the arena's seconds ÷ 3).
- **The verbs** — route power, evasive manoeuvre, brace, boost — plus the damage-control
  crew.
- **One pool of six power per side per round.** Thrust and shields draw on the same pool —
  a course, a brace and a route all cost the same power — and clearing the round gives it all
  back because nothing has happened yet.

| Gun | Class | Price | Damage | Acc | Drain / pierce | Reach | Clock | Lands |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Pulse repeater | fighter | free | 9 | 92 % | — | 26 700 | 2 | tick 1 |
| Swarm rockets | fighter | free | 11 | 84 % | drain 8 | 23 560 | 3 | tick 2 |
| Seeker missile | fighter | free | 12 | 74 % | — | 25 140 | 2 | tick 2 |
| Ion burst | warship | free | 12 | 95 % | drain 14 | 25 920 | 5 | tick 2 |
| Pulse lance | warship | free | 14 | 86 % | — | 23 560 | 3 | tick 1 |
| Plasma barrage | warship | free | 15 | 78 % | drain 4 | 22 000 | 5 | tick 2 |
| Photon torpedo | warship | free | 19 | 66 % | — | 20 420 | 7 | tick 3 |
| Mass driver | destroyer | free | 20 | 70 % | pierce 6 | 18 860 | 10 | tick 3 |
| Singularity lance | destroyer | free | 23 | 52 % | drain 10, pierce 8 | 17 280 | 13 | tick 4 |

| Order | Cost | What it does |
| --- | --- | --- |
| Course | 1–3 power | Middle-press a hull, hold and drag its mark on the reference plane. Hold Shift and drag up/down to lift the mark off the plane. The drive burns as far as the power buys, and the nose arcs at the class's turn radius. A mark off the nose also pays 1 power for the helm. |
| Turn | 1 power | Come about: one round of the class's swing, and the face the hull shows is the face that takes the next volley. |
| Route power | 1 power | Pour 55 % of a face's charge in from the other three. |
| Evasive manoeuvre | 2 power | Enemy accuracy −26, −2.5 more per point of speed, capped at 45, for three rounds. |
| Brace shields | 1 power | The next hit that lands has its hull damage halved. |
| Boost | 1 power | Every point of thrust counts double for three rounds. |
| Damage control | 2 power | The crew patches a quarter of one part's pool. |

Arm a gun, then click an enemy hull on the map or its row in the **contact list**: the target's
card carries its four part tiles (`Weapons / Engines / Steering / Hull`), so a click there says
what the shot is aimed at, and the hover readout gives the gun, the tick it lands on, the chance
to hit (with the lead) and the target's bearing face — *"Fire Photon torpedo · lands tick 3 ·
66 % · lead 84 u · fore ⛨7"*. Every hull draws its four faces as arcs that turn with it; the
face bearing on the nearest enemy is bright and thick, and an empty face goes red. The chosen
hull also wears a dashed **ghost trajectory** — momentum plus the burns already written into the
round — so the plan is visible before it is sealed.

The **two cards** over the map are the arena's own: the target's, red, with its hull track, its
four parts and the four-face **shield ring**; the captain's, teal, with the same ring as the
**Route power** picker (click a face) and the four parts as the **damage-control** picker. The
ring turns so the face that bears the next shot sits under the marker, and the line under it
says which face that is. A **target bracket** rides the hull under the guns with the range under
it, and `T` walks the contact list. Orders and refusals are typed into the **console** above the
helm bar, as in the arena.

When both sides have sealed the round the server plays it out and hands back six frames. The
replay is the **Battleships arena's**, action for action: the hulls glide through each tick with
their engine flames answering the throttle, a gun charges, then a beam or a torpedo leaves the
nose; a landed shot ripples on the shield shell, throws sparks through a breach and blooms into
a short blast; a crash kicks up dust; a brace rolls the hull flat, an evade slips it sideways
and the crew's repair glows through the plating; and a hull that is lost tumbles, breaks into
its own meshes and burns down through four after-pops. Screen flash, camera shake and the
bloom pulse are the arena's too. The log tells you what happened underneath —
*"Scout fires Swarm rockets at Corvette — wide (80 %; it moved 19 off the aim)"*.

The **engine flame is the arena's current one**, not a copy of its painted sprite: a fragment
shader paints the cone from the art's own UVs, with licks travelling aft on the clock, standing
shock diamonds and a temperature ramp from white heart to sooty tip, additive under the bloom.
It answers the same `plumeFor` throttle curve as before — length first, then girth, then light
— so a course reads the same whichever flame is worn. The blue kerolox plume is the shipped
look; `?plume=rs25` and `?plume=raptor` are the hydrolox and methalox engines, and
`?plume=art` puts the painted Starfury texture back.

A colony fights too: its batteries are a hull of its own at the middle of the arena, and
they cannot move. When one side has nothing left the fight is written back onto the map:
surviving hulls keep the damage they took, and the world changes hands if the attacker won.
A rival's side is played by the same AI that plays its empire.

### The arena's effects, action for action

`public/vfx-combat.js` is the Battleships arena's combat engine, **ported whole**: pooled
turbolaser beams (an HDR core over 1 above a coloured sheath), plasma torpedoes with a
noise-displaced body, a lens flare, a ribbon and a spark trail, one invisible ellipsoid per hull
that shows honeycomb and a ripple where a shot lands, electric filaments when a face breaches,
molten sparks and smoke for a hit that got through, and a four-layer explosion — flash, shake,
3-D shockwave, fireball and burning debris — with the dying embers and after-pops. The pool
sizes, particle fields and fixed flash-light rig are the arena's.

The lengths are the arena's and the sector is not: the module takes a `worldScale`
(`SECTOR_SCALE × hullScale`), so every beam width, blast radius, spark size, light reach and
debris speed lands on this map in the same proportion the arena tuned. Counts, clocks and the
relative `scale` of a blast stay as they were — the same rule the map itself was rescaled by.
The post chain is the arena's as well: half-float target, `RenderPass → UnrealBloomPass →
OutputPass`, bloom `0.48 / 0.72 / 0.72`, plus its screen flash and lens shake.

Every *action* is the arena's own choreography, named in `battle3d.js`:

| Action | What plays |
| --- | --- |
| Fire | The hull leans into the charge, kicks back on `fire`, then a beam (two lances for the burst guns) or a warhead flies from the nose. A miss is thrown 8–14° wide. |
| Hit | Shield ripple and ionised fragments on the bearing face, filaments on a breach, molten sparks and a blast for damage that got through, judder on the struck hull, screen flash, shake and a bloom pulse. |
| Crash / bump | Sparks at the contact, a dust blast (with its own shockwave when a rock breaks), both hulls judder. |
| Brace / Route | The hull rolls flat and gives ground while its shield shell answers. |
| Evade / Boost | The hull slips sideways and rolls away; a boost kicks the drive. |
| Repair | The crew leans into the work and the plating glows through a shield ripple. |
| Course / Turn | The tick's flight is an eased glide with the nose swinging the short way round; the engine flame follows the throttle, length first, as in the arena. |
| Destroyed | The hull tumbles out of frame, the four-layer blast goes off, its meshes are detached and thrown, four secondary bursts follow, and the wreck is gone. |

Verbs are recorded on the first replay frame (`frames[0].actions`) by `resolveBattleRound`, so
the page can animate what the rules already applied; `tests/tactical.test.js` fails if a brace
stops travelling with the replay. Beam muzzles and impact points are approximated from the tick
pose (nose and the hull's near skin) because the replay carries positions, not raycasts.

### Steering a hull
A battle is played the way a squad game is played: pick the unit, see what it can do, then
commit — except that the whole round is committed at once, blind.

| What you do | What you see |
| --- | --- |
| Click one of your hulls | it is chosen, and its **ghost trajectory** appears: a dashed teal line where momentum plus the burns already written will take it, ending in a ring. An amber ring shows the guns' reach. |
| **Middle-press one of your hulls, hold and drag** | the mark follows the pointer on the **reference plane** (a polar grid through the hull's altitude) and the **arc** is previewed — *"Course · 2 power · 13 340 u · turn R 12 605"*. Hold **Shift** and drag up/down to raise or lower the mark on its vertical handle. Release and the course is written; the hull burns as far as the power buys. |
| **Left-press and drag** | a square grows out of the press; every own hull it covers is marked, and they fly as one swarm until given separate orders. |
| Drag with the **middle** button on bare space | the camera slides across the screen; nothing is marked and no order is written. |
| Hover a spot with **Course** armed | a ghost ring at that point in space and the arc: *"Course · 2 power · 13 340 u · turn R 12 605 · helm"*. |
| Click the spot (the older gesture) | the same course is written toward it, priced by distance: **1 power** for a hop, **3** for a long run, plus **1** for the helm. Drag again to add thrust. |
| Hover a spot with **Turn** armed | *"Turn · 1 power"* — where the nose would swing to. |
| Hover an enemy with a gun armed | an orange reticle, the lead line to where the target will be, and *"Fire Photon torpedo · lands tick 3 · 66 % · lead 84 u · fore ⛨7"*; red when the lead point is out of reach. |
| Click the enemy | the shot is written into the round. |
| **Commit round** | both plans play out together: six ticks of movement and fire, replayed on screen with a beam for every hit and a burst for every impact. |
| **Clear round** | throws the whole written round away — nothing was spent yet. |
| Press Escape | puts an armed skill away, and closes a sector. |

The buttons have hands of their own. The **left** is the marking hand: a click marks one hull,
and **press-and-hold grows the square** that marks a whole swarm — no modifier, the square is the
first thing a held button does. The **middle** carries what the left used to: press one of your
hulls, hold, drag its mark, release, and the course is written; drag bare space and the view
slides. A **middle click on nothing** still puts the view back on the fitted shot, and a middle
click on a hull marks it. The **right** button orbits and keeps the angle you left it at, and the
**wheel is the only zoom** (the Battleships camera, ADRs 0094/0099/0125/0075). Firing costs no
power at all: a gun's whole price is its own clock, so the pool pays for the helm and the shields.

Every binding — the galaxy, a sector and a battle, mouse and keys — is listed on the **start
screen** and behind the **Controls** button in the bar, both rendered from
[`public/controls.js`](./public/controls.js). That module is the only place the list is written
down, so a rebinding cannot leave the screen lying, and `tests/controls.test.js` fails if a
button or key the game runs on goes undescribed.

Movement is **drag-to-fly in three dimensions**: the pointer resolves onto the **reference plane** — the horizontal plane through the chosen hull — so the mark's bearing and range do not slide when the camera orbits. A translucent polar grid shows the plane, and the **vertical height handle** on the mark lifts it off that plane: hold **Shift** while dragging and move the pointer up or down, and the dashed stalk and amber knob show the altitude while the arc preview updates. The mark is held inside the engagement sphere. The order is a *thrust and a bearing*, not a teleport: the nose swings toward the mark at the class's own rate while the drive vectors the drift behind it and spends the round's power, so the hull flies a smooth arc and the ghost line is exactly where it will be, tick for tick. Every tick is swept against the world, the belt and the other hulls, so a fast course cannot pass through a rock between two sampled positions — the ghost stops on the face it would hit, and the resolver charges and bounces the same contact.

### The sector is a place

Every fight is fought over **the world the galaxy put there**, at the size the galaxy gave it
(a size-1 planet is 17 920 across, a size-5 one 29 280), with that system's own furniture generated
from its id — the same battlefield on both machines, across saves, and for the rival's blind
plan:

| What is out there | What it does |
| --- | --- |
| the world | solid, and the hardest thing on the map. Flying into it costs `hull × 10 % × speed ÷ 2360 × 1.6` — kinetic, so shields never stop it. |
| the belt (six clusters, 39–42 rocks, pebbles to boulders) | solid. A rock breaks on the second impact; the hull pays the same `10 % × speed` bill, capped at half again at full tilt. |
| two gas banks | a **blackout**. A hull inside a bank cannot fire, cannot be targeted, and a shot whose line crosses a bank is swallowed. Fly into one and you disappear — fly out and you are on their glass again. |
| the engagement sphere | the only place a hull can be: a climb is held by the ceiling exactly as a run is held by the rim, so fights happen above and below the ecliptic. |

**The map is twenty times the half-arena it was.** A sector is a sphere of radius **48 700** —
half the Battleships arena (`165 × 12 × 0.82 × 3 = 4870.8` across) scaled up twenty times, and
every length in the rules is written against one constant, `SECTOR_SCALE`: thrust 2 200 a point,
top speed and crash reference 2 360, gun reaches 17 280–26 700, hull radii 1 100–3 140, a world
`7 540 + size × 1 420`, rocks 1 880–3 620, banks 10 220–14 920. The camera, the deployment lanes,
the star shell and the belt's clusters grew with it, because a rule measured in metres is only
correct on the map it was written for. Percentages, clocks and the power pool did not move: a
tenth of the hull is a tenth of the hull at any size.

**The sky is drawn, not implied.** The belt is the **arena's own art, ported whole**: four
displaced spheres from the same 3D fBm field, wearing the same 512² albedo/normal/roughness maps
(`public/rock-maps.js` is the arena's file, unchanged, generated in a worker because it is 775 ms of
arithmetic), the same `roughness 1` / `metalness 0` / `normalScale 1.7` material and the fact that
every stone draws at exactly the radius it collides at. The gas banks are the arena's billboarded
fBm cloud field — five displaced additive shells became six camera-facing sheets per bank plus the
inside-out wall that thickens as a hull crosses it — and the sky behind everything is the arena's
**boundary wall and galactic band**, carried with the camera. Measured against the arena itself on
screen: sky mean `(16, 19, 29)` against its `(17, 16, 34)`. A hull inside a bank gets the arena's
violet veil and the one line that matters while it is there: *in the nebula · hidden*.

The world is the same `various.glb` the galaxy map uses, and it is swapped in the moment it
arrives — a planet drawn as a plain sphere while the 110 MB model streams in is drawn again when
it lands.

Both fleets form up clear of the world, and the AI flies at a mark **short of the enemy by its
own reach**, along the tangent of anything in the way — so it arrives in guns instead of orbiting
the planet it was aimed through.

A course that ends on a body is drawn **red**, with the body it hits named on the label:
a ghost path that walks into the world is a promise the hull cannot keep, and on a map this size
the mark is easy to put on the wrong side of a planet.

The card at the right of the bar always shows the chosen hull — hull points, armour, rank,
the four parts with their remaining share, every face with its charge, and what the round has
written so far.

The card at the right of the bar always shows the chosen hull — hull points, armour, rank,
the four parts with their remaining share, every face with its charge, and what the round has
written so far.

### Eras

| Era | Science | Colonies needed | Opens |
| --- | --- | --- | --- |
| Settlement | — | — | scout, corvette, colony ship, asteroid miner, transport, research ship |
| Industry | 120 | 1 | cruiser and the Shipyard building; alloys +25 % |
| Dominion | 320 | 3 | dreadnought; energy +25 % |
| Ascendancy | 700 | 5 | titan; science +50 % |

### Hulls

| Hull | Attack | Hull | Alloys | Metals | Era |
| --- | --- | --- | --- | --- | --- |
| Scout | 3 | 12 | 20 | 6 | Settlement |
| Corvette | 8 | 24 | 35 | 10 | Settlement |
| Colony ship | — | 20 | 60 | 18 | Settlement |
| Asteroid miner | — | 26 | 45 | 14 | Settlement |
| Transport | 2 | 30 | 40 | 12 | Settlement |
| Research ship | — | 18 | 55 | 10 | Settlement |
| Cruiser | 20 | 60 | 80 | 24 | Industry |
| Dreadnought | 45 | 140 | 160 | 48 | Dominion |
| Titan | 80 | 260 | 260 | 90 | Ascendancy |

A homeworld fields `10 + size*5 + pop*2` militia — 43 on a starting world — so two
corvettes cannot take one and three cruisers can.

### Winning

Victory is **one civilization left standing**: a rival is out only when it holds no world at all, so every one of its worlds has to fall. One lost homeworld is a bad turn, not the end. The game takes up to four captains (you and three rivals).

## Playing with friends

A room code is enough for anyone on the same network — but only if they are on it. On the
28th November the Battleships arena handed out `http://192.168.1.127:8080/?join=Z7NF` to a
friend in another house, which cannot work: that address is one machine inside one router.

`npm run host` starts the game and a Cloudflare quick tunnel beside it, and the console's
**Copy invite** then uses the public address instead. The rule the page follows is
`public/invite-address.js`, and it is worth knowing because it is the whole difference
between a link that works and one that does not:

1. a published tunnel address, if one is alive;
2. otherwise this page's own origin, if that origin is genuinely public;
3. otherwise this machine's LAN address — labelled *only works on this network*;
4. otherwise the address you are browsing, labelled local.

`npm run host` needs [`cloudflared`](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)
on `PATH`, or `CLOUDFLARED` set to its full path. A published address lives in
`data/public-url.json` and is honoured only while the process that wrote it is still
running — a quick-tunnel hostname dies with its tunnel, so a stale file is ignored rather
than pasted into a link. Set `PUBLIC_URL=https://…` to skip the tunnel when you have your
own hostname.

## Models

Two model files do all the work, both named in `public/models/manifest.json`:

```json
{ "ships": { "corvette": "bships/bs-hydra.glb", … },
  "planetFile": "planets/various.glb",
  "planets": { "terran": ["Planet_smac", "planet_smac_cloud"], … } }
```

**Ships** — one `.glb` per hull, and **no size in the file**. Every model is measured on
load and scaled so its longest axis is its **class's** length, then centred on its own
origin (`public/model-art.js`). The lengths are the arena's ruler, kept in
`public/tactical-rules.js`: a fighter is 840 arena units, a warship 3× that and a destroyer
6× (`hullLengthOf`), so two fighters read as equals and a destroyer reads as a capital
whatever art it wears. A fight draws hulls at ×5.9 and a sector at ×1.34.

**Planets** — `various_planets.glb` is one file holding ten separate worlds, one per
material. Each planet type names the meshes that build it, surface first and any cloud
shell after: `Planet_smac` for terran, `Planet_continental` for ocean, `Planet_frozen` for
ice, `Planet_lava` for volcanic, `Planet_barren` for barren, `Planet_gas` for a gas giant.
The same file draws the world in a sector and the world a battle is fought over, so it is
downloaded once and cached by the browser.

A missing file, a broken manifest or a `.glb` that will not parse falls back to procedural
art — the manifest is an invitation, not a requirement. `npm test` checks that every name
in the manifest really exists on disk and that the planet meshes are really inside that
file, because a name without a file is a 404 on every load.

**Grounds** — `terrains/` holds the planet map's own ground, one or more files per planet
type; a world picks its variant from its id and the list falls through on a 404, so two
terran worlds do not share one hill. The nine files are 10 MB together, cut from 18–62 MB
downloads by `gltf-transform` — and **converted to metallic-roughness first**, because three
r160 dropped `KHR_materials_pbrSpecularGlossiness` and an unconverted file loads with its
textures silently dropped. `buildings/mainbase.glb` is the capital's art, fitted by its
footprint and laid flat. The recipe and the credit line for each file are in
`models/CREDITS.md`.

`models/terrain-overrides.json` is the fit table the **editor** writes and the planet map reads:
`{ "terrains": { "terrains/barren.glb": { "tileX": 1, "tileZ": 2 } }, "buildings": {} }`.
A missing or empty file means every ground is drawn exactly as authored, so the table is a
tuning record, never a requirement.

A ground authored as a wide strip is not left small: `tileX` / `tileZ` repeat it edge to edge,
mirroring alternate copies so the heights meet at the seam, and the whole tiled block is fitted to
the map — `terrains/barren.glb` is 1 × 2 for that reason (300 000 × 256 136 rather than
300 000 × 138 452).

The table carries a hand-placed layout too: a row may hold `pieces` — `u` widths and `v` depths from the
first piece, each with its own turn — and the planet map draws it as arranged. Laying those pieces out is
the editor's **MAP** row (`Copy at cursor` arms, a click sets a copy of the landmass down, `Rotate 90°`,
`Mirror ↔`, `Mirror ↕`, `Remove`, `Clear map` shape it); the game only reads the result.

The six hull files are the Battleships arena's own fleet, copied into `models/bships/`
with a `bs-` prefix: `bs-sabre` → scout, `bs-hydra` → corvette, `bs-lexington` → colony
ship, `bs-cruiser` → cruiser, `bs-dreadnought` → dreadnought, `bs-unsa` → colony
batteries. The planet set is the owner's own `various_planets.glb`; `catalogue.json` lists
verified alternates from the owner's download folder.

### Downloadable models (all verified, all have a download button)

Checked against the Sketchfab API on 2026-11-30 — `isDownloadable: true`, licence
**CC Attribution**, canonical link resolves. Re-check any time with `npm run models:check`.
A free Sketchfab account is needed for the download button.

| Role | Model | Author | Faces | Link |
| --- | --- | --- | --- | --- |
| ship | space cruiser | spicy cheem | 9 020 | https://sketchfab.com/3d-models/space-cruiser-2419848acc104500b1413be2ee75425d |
| ship | Assault_Frigate_Model | flannelandfilm | 175 681 | https://sketchfab.com/3d-models/assault-frigate-model-3602f36759714da29d3a21d760aeaabc |
| ship | Sci-Fi Personal Space Pod Ship | futaba@blender | 55 136 | https://sketchfab.com/3d-models/sci-fi-personal-space-pod-shipweekly-challenge-b158f01dd4a9416fb689ca4401856e7a |
| capital | Viking Space Frigate | Gui Alexandru | 216 346 | https://sketchfab.com/3d-models/viking-space-frigate-0d1fd9f3be2a4c4580b1af608fdc2b43 |
| capital | V T. F-003 Space cruiser | schmok | 93 787 | https://sketchfab.com/3d-models/v-t-f-003-space-cruiser-0bd5ef0554ae49a596dc4712bf58a9e9 |
| capital | Golden Retro Cruiser | NETRUNNER_pl | 163 451 | https://sketchfab.com/3d-models/golden-retro-cruiser-abb0513c802049a6b5f07b18c2f151c8 |
| colony | Colony Tactical Ship | R-LAB | 52 724 | https://sketchfab.com/3d-models/colony-tactical-ship-050dae751a404f3087aac9241958e2b1 |
| colony | Ancient Colony Ship | Vaportrash | 31 328 | https://sketchfab.com/3d-models/ancient-colony-ship-956d09cb2e53483f90c24c72ab69bb0d |
| station | Space Station 3 | re1monsen | 68 328 | https://sketchfab.com/3d-models/space-station-3-a7a6ad10261149cab31aa394bfcf8940 |
| planet | Ringed Gas Giant Planet | berzerkey | 3 200 | https://sketchfab.com/3d-models/ringed-gas-giant-planet-b4e21775e84e4cf3890f7796cfab1aca |
| planet | Gas Giant | VM-Models | 5 056 | https://sketchfab.com/3d-models/gas-giant-aa328c29ddb94b6db32e44a1c2bf6993 |
| planet | Gas Giant (Blue) | Michael D. Theodore H. | 2 280 | https://sketchfab.com/3d-models/gas-giant-blue-6df8616351a94ec598da8f57cf1b8b81 |
| planet | Various Planets | Feivelyn | 13 680 | https://sketchfab.com/3d-models/various-planets-73c6c24e7c40409cafc6adacd5d71ff5 |

**Licence.** CC Attribution allows use, including commercially, as long as the author is
credited. Put the author names above in an in-game credits panel, and keep
`public/models/catalogue.json` with any build you publish — it carries the same credits.
Models built from someone else's franchise (Star Wars, Halo, Star Trek) are downloadable
too, and are deliberately absent here: they are unpaid fan work resting on a studio's
property, which is not something to ship.

### Converting a download to `.glb`

Sketchfab's download page offers **glTF** for most models; take that and you have a `.glb`
with no conversion. If a model only offers `.blend`, `.fbx` or `.obj`, open it in Blender
and *File → Export → glTF 2.0 (.glb)*. Before exporting, apply the scale and rotation
(`Ctrl+A`), keep textures packed, and aim well under ~1 MB for the fleet marker — the map
draws one per fleet.

## Layout

| Path | What it is |
| --- | --- |
| `public/empire-rules.js` | The whole game as arithmetic: tables, galaxy, economy, eras, flight, combat, rivals, victory. Pure, no DOM, no clock. |
| `public/tactical-rules.js` | A battle as arithmetic: four shield faces, four parts, the weapon books, the verbs, the WEGO plan/commit/resolve cycle with momentum and lead times, the AI side, and the outcome. |
| `public/battle3d.js` | The 3D battle and sector view: the scene, the camera, the hull actors and the action choreography; draws and reports clicks, decides nothing. |
| `public/vfx-combat.js` | The Battleships arena's pooled combat effects: beams, torpedoes, shield shells, sparks, smoke, explosions and shockwaves. |
| `public/plume-art.js`, `public/plume-thrust.js` | The arena's engine-flame geometry and throttle curve; `public/art/` holds its four plume textures. |
| `public/plume-styles.js` | The arena's animated plume shaders (`?plume=merlin` by default, `rs25`, `raptor`, or `art` for the painted sprites). |
| `public/model-art.js` | Loads a `.glb` and normalises it to a target length. |
| `public/game.js` | The console: order sheet, panels, API calls, invite link. |
| `public/vue.html`, `public/vue/main.js` | The **Vue console** (`/vue.html`): the empire as panels — resources, worlds, fleets, the path, and the two buttons that end a turn. Vue 3 is pinned in that page's import map exactly as three.js is pinned here (the full build, compiler included), so a component is a plain module: still no bundler, still no packages. It reads the same `space-empire.session` and the same `/api/games` as a seat, so both consoles show one truth. |
| `public/map3d.js` | The three.js star map; draws only what the state says. |
| `public/surface-map.js` | One world's ground as arithmetic: the studio board through the world's own symmetry, ranked to its type's sea share, flattened until half the land takes a foundation, and its colours. Pure, no DOM, no clock. |
| `public/invite-address.js` | Where an invite link may point, and what that address honestly is. |
| `lib/app.js` | The HTTP surface: static files, games, seats, turns. |
| `lib/game-store.js` | One JSON file per game, one token per seat. |
| `lib/net.js` | The published tunnel address and this machine's LAN addresses. |
| `server.js` | Launcher (`PORT`, `HOST`, `DATA_DIR`). |
| `tools/host.mjs`, `tools/tunnel.mjs` | The public doorway. |
| `tools/playthrough.mjs` | A scripted captain: plays a match through the API and can win it (`ROOM`/`TOKEN`/`SEAT` drive an existing room). |
| `tools/models.mjs` | Re-verifies the Sketchfab catalogue. |
| `tests/` | `node --test`: rules, tactical battles, HTTP, invite addresses, tunnel address file, model manifest. |

Saves live in `data/games/*.json`; a seat token is minted at the table and only its owner
holds it. `GET /api/games/:id` without a token is refused, which is why nothing sensitive
is in the list view: rivals' stock, queues and hulls are filtered out by `viewFor` before
they leave the server.

## The sector economy (2026-12-08, rebuilt 2026-12-09)

The colony ship no longer lands as a number on a world: it **docks and unfolds into a station** in orbit,
and the sector map is where the economy happens. A station has four rungs (Outpost → Base → Port →
Citadel) and berths for modules; asteroid fields carry **mining platforms** that fill a bin, and nebula
banks carry **gas scoops** that pipe volatiles straight to the station, so ore needs a hauler and gas does
not. Crew live on what you build, eat food and breathe volatiles, and every machine needs a body: a
platform nobody staffs produces a fraction of its rating.

Everything a captain sees comes from one function, `incomeOf`, and `resolveEconomy` is the only place that
banks it — the panel's `This turn` statement and the bank cannot disagree. The build menu
(`public/economy-panel.js`) is generated from the `MODULES` table, so every entry is a price and a
sentence from the rules, never a greyed-out button with no reason.

On 2026-12-09 a history rewrite wiped the uncommitted tree; this line was rebuilt from the Copilot session
logs with `tools/restore.mjs` and re-measured: `npm test` → 267 tests, 262 pass, the 5 failures belonging to
the planet-surface line, 0 anomalies over 100 headless matches. See `CHECKPOINT.md` for the table.
