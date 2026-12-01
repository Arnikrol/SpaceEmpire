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

## Terrain maps for the planet view — the shortlist to download

The planet map (`public/planet3d.js`) draws a seeded height field today. A **downloaded terrain in
`models/terrains/<type>.glb` takes over from it** the moment the file exists — see the `terrains`
slots in `manifest.json`; with no file the field stays, so nothing here is required.

Every model below is **downloadable and CC Attribution** (credit the author; commercial use is
allowed), found on Sketchfab on 2026-12-01. Faces are the author's counts — decimate to about
**100–150k** before dropping a file in: the ground is one mesh on a WebGL page, and our own field is
80k triangles.

| slot | planet type | model | author | faces | link |
| --- | --- | --- | --- | --- | --- |
| `terrains/terran.glb` | Terran (green, hills) | 3D Terrain Hill | Andre Andrian | 264k | https://sketchfab.com/3d-models/3d-terrain-hill-06b61ca4c4d14ea5bd71250345f43597 |
| | | Hero Mountain | solararchitect | 522k | https://sketchfab.com/3d-models/hero-mountain-83b3fd690ea44e988d086d5165a5f2ca |
| | | Mount Kirkjufell, Iceland | matousekfoto | 464k | https://sketchfab.com/3d-models/mount-kirkjufell-iceland-0040efa3f31943ac8ee4caa0e653d6aa |
| `terrains/ocean.glb` | Ocean (islands, sea) | Small Island | Fexure | 67k | https://sketchfab.com/3d-models/small-island-78f71916ce194282b4c5f400870796d1 |
| | | Low Poly Island | EdwiixGG | 94k | https://sketchfab.com/3d-models/low-poly-island-5942986ea47e42a2a6e1586d5e795280 |
| | | Tropical Showcase | Exo | 2.0M | https://sketchfab.com/3d-models/tropical-showcase-398ad41cbb894d3bae5847edc4fd17b6 |
| `terrains/barren.glb` | Barren (rock, dust) | Mars HiRISE 032864_1595 | OrganicComputer | 210k | https://sketchfab.com/3d-models/032864-1595-overview-mars-hirise-af7f8284f00b4c66979a4b52a9fcd15b |
| | | Rocky Desert V2 | artfromheath | 713k | https://sketchfab.com/3d-models/rocky-desert-v2-terrain-a5d1a33f61cf44f98fa2b83c85288f51 |
| | | Red Sculpted Plains | artfromheath | 612k | https://sketchfab.com/3d-models/red-sculpted-plains-terrain-0ca66411447946afbb02613fcf44f1e5 |
| `terrains/volcanic.glb` | Volcanic (lava, ash) | Brimstone Valley | artfromheath | 304k | https://sketchfab.com/3d-models/brimstone-valley-terrain-83ef99152ed64c5eaee56922661c08f2 |
| | | Rocky hell terrain | Nicothin | 628k | https://sketchfab.com/3d-models/rocky-hell-terrain-6a4c6f4bd2f24cb1a3f63adf426b2774 |
| | | Chromatic Hot Springs | artfromheath | 612k | https://sketchfab.com/3d-models/chromatic-hot-springs-terrain-5e2fc687309249ec9580b7d38dbfed30 |
| `terrains/ice.glb` | Ice (snow, glacier) | Snowy Mountain V2 | artfromheath | 524k | https://sketchfab.com/3d-models/snowy-mountain-v2-terrain-4c70cd82edd44951b7af6c144545df34 |
| | | Rocky Glacier — Snowy Landscape | artfromheath | 713k | https://sketchfab.com/3d-models/rocky-glacier-snowy-landscape-terrain-9cc3e45bc7d24231b2cea8b75216feb1 |
| | | Snowy Mountain | artfromheath | 261k | https://sketchfab.com/3d-models/snowy-mountain-terrain-9fa3c56fd32746bcb0e06cd2c4229ca0 |
| `terrains/gas.glb` | Gas giant (no ground — a cloud deck) | Floating Island With Roots And Rocks | Dennis | 132k | https://sketchfab.com/3d-models/floating-island-with-roots-and-rocks-4c05ffef4d1c45ab847ac565b8184a5b |
| | | Interdimensional Floating Islands | Iso Game Lab | 49k | https://sketchfab.com/3d-models/interdimensional-floating-islands-0742e636aa9a40b5865436511e3595cf |

**The one-author set.** `artfromheath` publishes a matched series of terrains — Snowy Mountain,
Snowy Mountain V2, Rocky Glacier, Death Valley, Rocky Desert (V2), Hot Desert Biome, Wet/Humid Desert,
Red Sculpted Plains, Foreign Canyon, Brimstone Valley, Chromatic Hot Springs, Crater City — all CC-BY
and downloadable. Picking six from that series is the cheapest way to a map set that looks like one
game rather than six. Sorted by slot: **ice** → Snowy Mountain V2, **barren** → Rocky Desert V2 /
Red Sculpted Plains, **volcanic** → Brimstone Valley, **terran** → Chromatic Hot Springs (if a warm,
mineral world is acceptable) or Wet/Humid Desert, **gas** → Crater City as a "cloud sea" impression.

**How to take one out of Sketchfab.** Open the model page → **Download 3D Model** (a free account is
enough) → choose **glTF**. Most of the series is a single mesh with 1–4 textures. Then optimise it the
way the hulls were optimised:

```
npx --yes @gltf-transform/cli optimize <download>.glb public/models/terrains/<type>.glb \
  --compress draco --texture-compress webp --texture-size 2048 --simplify true --simplify-ratio 0.25
```

`--simplify-ratio 0.25` takes a 600k-face terrain to about 150k; drop it to `0.15` for a 700k+ model.
The loader already reads Draco and WebP, so nothing else needs to change: put the file in
`public/models/terrains/` and open the planet map — the ground is the downloaded terrain, fitted to
the map's 6 000 units, with its lowest point on the sea line.

**If a texture set turns out to be huge**, the lighter route is to bake the terrain to a heightmap:
three's own `PlaneGeometry` with the PNG in the height slot (Terraform, World Machine or
`gltf-transform` + a top-down render), which keeps our 80k-triangle field and drops the download to
one or two images. That trade is worth it if four or five terrains load at once.

