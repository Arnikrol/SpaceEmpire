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

