# Hull art — what is here, what is missing, and the credit lines

Every ship class draws its hull from `models/manifest.json`. A class whose file is missing is
drawn **procedurally** (a silhouette of the right family and length), so the game is complete with
or without art; dropping the file in is the whole installation.

## Present

| class | file | source |
| --- | --- | --- |
| scout | `bships/bs-sabre.glb` | the Battleships fleet |
| corvette | `bships/bs-hydra.glb` | the Battleships fleet |
| colony | `bships/bs-lexington.glb` | the Battleships fleet |
| cruiser | `bships/bs-cruiser.glb` | the Battleships fleet |
| dreadnought | `bships/bs-dreadnought.glb` | the Battleships fleet |
| militia (colony batteries) | `bships/bs-unsa.glb` | the Battleships fleet |
| miner | `ships/miner.glb` (363 KiB) | Industrial Ship, Argon_Matt |
| transport | `ships/transport.glb` (750 KiB) | Space Cargo Ship Transporter, dradnon |
| research | `ships/research.glb` (2.4 MiB) | Valley Forge — Greenhouse Space Freighter, janitor |
| frigate | `ships/frigate.glb` (50 KiB) | Bastian Destroyer, downloaded by the owner |
| carrier | `ships/carrier.glb` (4.1 MiB) | SDF Carrier, Xaxary |
| battleship | `ships/battleship.glb` (1.8 MiB) | Space Battleship Aquamarine, kirikom9000 |
| titan | `ships/titan.glb` (1.1 MiB) | Capital Ship Mnemnosyne, JKnight |
| planet ground (12 files) | `terrains/*.glb` (12 MiB total) | see the terrain table below |
| capital on the ground | `buildings/mainbase.glb` (208 KiB) | Space Station V, 2001: A Space Odyssey |

All twelve classes have art. The seven downloaded hulls were 264 MB as `.glb` and are 10.2 MB in the
repo after one pass of

```
npx --yes @gltf-transform/cli optimize <download>.glb ships/<class>.glb \
  --compress draco --texture-compress webp --texture-size 1024 --simplify false
```

which keeps geometry intact and caps textures at 1024 px. Draco and WebP are both already supported
by the loader (`DRACOLoader` is wired in `model-art.js`, and three's `GLTFLoader` reads
`EXT_texture_webp`), so nothing else changed.

## Orientation — the `nose` table

`fitModel` scales a hull by its **longest axis** and the view points a hull's local **+x** along its
heading, so a model authored along another axis is drawn broadside. Measured with
`__empire.modelBox(type)` (which returns the box as loaded) plus a decompressed vertex profile
(gltf-transform + a 20-bin cross-section scan): five of the six Battleships hulls and three of the new
ones are long on **z**, one new one on **-x**. `manifest.json` now records the correction per class
(`corvette`, `colony`, `cruiser`, `dreadnought`, `militia`, `miner`, `battleship`, `titan` → 90°,
`frigate` → 180°), and `battle3d` applies it to the art alone, inside a wrapper, so the plume, the
ownership ring and the hit target stay in hull space.

A 90° error is a hull flying broadside; a 180° error is one flying stern-first. If a class looks
stern-first in play, add or subtract 180 to its `nose` value — it is one number, no code.

## Credits for the About panel

CC Attribution allows commercial use as long as the author is credited. The line to show:

> Hull art: "Industrial Ship" by Argon_Matt · "Space Cargo Ship Transporter" by dradnon ·
> "Valley Forge — Greenhouse Space Freighter" by janitor · "SDF Carrier / spaceship" by Xaxary ·
> "Space Battleship Aquamarine" by kirikom9000 · "Capital Ship Mnemnosyne Low Poly" by JKnight ·
> "Bastian Destroyer" — all via Sketchfab, CC Attribution.
> Planets: "Various Planets" by Feivelyn, CC Attribution. Warships: the Battleships fleet.

## Terrain maps for the planet view — what is in the repo

The planet map (`public/planet3d.js`) draws a seeded height field as a floor. A **downloaded terrain
in a `models/terrains/<type>.glb` slot takes over from it** the moment the file exists — see the
`terrains` lists in `manifest.json`; with no file the field stays, so nothing here is required. A
type with several files gives worlds of that type different ground: a world picks its variant from
its own id, then falls through the rest of its list if one is missing.

Nine files are in the repo. Three were tried and dropped as **unusable** (the owner, 2026-12-01: *"terran and terran 3 ocean those are not usable lets just remove those"*): 	errain.glb (3D Terrain Hill), 	erran-3.glb (Mount Kirkjufell) and ocean.glb (Low Poly Island) — a terran world now draws Hero Mountain and an ocean world falls back to the seeded height field until a better sea arrives. Each remaining file was **converted from specular-glossiness to
metallic-roughness** (`gltf-transform metalrough`) before optimisation — three r160 dropped the old
`KHR_materials_pbrSpecularGlossiness` extension, so an unconverted file loads with its textures
silently dropped and the ground renders grey. If a new terrain looks flat, that is the cause.

| slot | planet type | model | author | link |
| --- | --- | --- | --- | --- |
| `terrains/terran-2.glb` | Terran (green, hills) | Hero Mountain | solararchitect | https://sketchfab.com/3d-models/hero-mountain-83b3fd690ea44e988d086d5165a5f2ca |
| `terrains/barren.glb` | Barren (rock, dust) | Mars HiRISE 032864_1595 | OrganicComputer | https://sketchfab.com/3d-models/032864-1595-overview-mars-hirise-af7f8284f00b4c66979a4b52a9fcd15b |
| `terrains/barren-2.glb` | Barren | Rocky Desert V2 | artfromheath | https://sketchfab.com/3d-models/rocky-desert-v2-terrain-a5d1a33f61cf44f98fa2b83c85288f51 |
| `terrains/barren-3.glb` | Barren | Red Sculpted Plains | artfromheath | https://sketchfab.com/3d-models/red-sculpted-plains-terrain-0ca66411447946afbb02613fcf44f1e5 |
| `terrains/volcanic.glb` | Volcanic (lava, ash) | Brimstone Valley | artfromheath | https://sketchfab.com/3d-models/brimstone-valley-terrain-83ef99152ed64c5eaee56922661c08f2 |
| `terrains/volcanic-2.glb` | Volcanic | Chromatic Hot Springs | artfromheath | https://sketchfab.com/3d-models/chromatic-hot-springs-terrain-5e2fc687309249ec9580b7d38dbfed30 |
| `terrains/ice.glb` | Ice (snow, glacier) | Snowy Mountain | artfromheath | https://sketchfab.com/3d-models/snowy-mountain-terrain-9fa3c56fd32746bcb0e06cd2c4229ca0 |
| `terrains/ice-2.glb` | Ice | Snowy Mountain V2 | artfromheath | https://sketchfab.com/3d-models/snowy-mountain-v2-terrain-4c70cd82edd44951b7af6c144545df34 |
| `terrains/ice-3.glb` | Ice | Rocky Glacier — Snowy Landscape | artfromheath | https://sketchfab.com/3d-models/rocky-glacier-snowy-landscape-terrain-9cc3e45bc7d24231b2cea8b75216feb1 |
| — | Ocean | *(no ground left: the one sea tried was dropped as unusable, so an ocean world keeps the procedural field)* | | |
| — | Gas giant | *(no ground: a gas world has no surface, so it keeps the procedural field)* | | |

The seat's **capital** has its own slot: `models/buildings/mainbase.glb` — "Space Station V"
(2001: A Space Odyssey) via Sketchfab, CC Attribution. Its ring is authored in the XY plane, so the
view lays it into XZ (`fitTerrain(…, { rotateX: -Math.PI / 2 })`) and it reads as a round base from
the strategy camera. A structure key with no file draws the procedural stand-in.

**How these were prepared** (the recipe for the next one):

```
npx --yes @gltf-transform/cli metalrough <download>.glb tmp.glb
npx --yes @gltf-transform/cli optimize tmp.glb public/models/terrains/<type>.glb \
  --compress draco --texture-compress webp --texture-size 1024 --simplify true --simplify-ratio 0.2
```

Sixty-megabyte downloads come out at 0.2–2.2 MB (the nine in the repo together are 10 MB): Draco for the
geometry, WebP at 1 024 px for the textures, `--simplify-ratio` 0.2 (0.18 for the 700k-face ones).
The loader already reads Draco and WebP, so nothing else needs to change — drop the file in, open
the planet map, and the ground is the downloaded terrain, fitted to the map's **300 000 units** (fifty
times the first pass) with its lowest point on `y = 0`, squashed twelve-to-one vertically so the world
grew wider without growing into cliffs, and with the capital and any placed hulls re-seated on it as it
arrives. One texel now covers about three hundred units of ground, so a wide map leans on the tiled
grain `applyGroundDetail` multiplies in (`model-art.js`) — a higher-resolution source texture is the
real fix if a ground looks soft up close.

**If a texture set turns out to be huge**, the lighter route is to bake the terrain to a heightmap:
three's own `PlaneGeometry` with the PNG in the height slot (Terraform, World Machine or
`gltf-transform` + a top-down render), which keeps our 80k-triangle field and drops the download to
one or two images. That trade is worth it if four or five terrains load at once.

**A strip is tiled, not shrunk.** `terrains/barren.glb` (the Mars HiRISE panorama) is authored far wider than it is deep, and a footprint fit would have left it covering 41 536 of the map's 90 000 square units. The table now carries `tileX` / `tileZ` — one copy alongside another, mirrored so the ground meets — and barren is 1 × 2, which covers 300 000 × 256 136. The seam is a ridge, not a hole: the source model has its own raised rim, and copies of a rim make one.

**Checking them.** `public/terrain-editor.html` (opened from the planet map's `Terrains` button) draws
every ground in the manifest — twelve files plus the capital — through the game's own `fitTerrain`, with
`Check all` walking the list and reporting triangles per file (they run 50k–403k). A file that arrives
turned, too big or sunk into the sea is corrected by numbers (`scale`, `yaw`, `pitch`, `lift`,
`fit by`) and saved to `models/terrain-overrides.json`; the planet map reads that table at boot, so a
save lands in play without a code change.

