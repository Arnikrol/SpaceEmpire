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

## Wanted — seven slots, already wired

Save each download at the path in the **save as** column; `manifest.json` already names it, so no
code or manifest change is needed. All seven are confirmed downloadable and **CC Attribution** on
the Sketchfab API (`isDownloadable: true`), checked 2026-12-01.

| class | model | save as | author | link |
| --- | --- | --- | --- | --- |
| miner | Industrial Ship (concept by Alexander Preuss) | `ships/miner.glb` | Argon_Matt | https://sketchfab.com/3d-models/industrial-ship-concept-by-alexander-preuss-e60ba9d4e7374dbd9a4dc6a0422ebe2c |
| transport | Space Cargo Ship Transporter | `ships/transport.glb` | dradnon | https://sketchfab.com/3d-models/space-cargo-ship-transporter-76c18dcb6a0043d6ab05ed9f9c26330b |
| research | Valley Forge — Greenhouse Space Freighter | `ships/research.glb` | janitor | https://sketchfab.com/3d-models/valley-forge-greenhouse-space-freighter-35e40bd143d34277b61e5647c27440a9 |
| frigate | 3I/ATLAS | `ships/frigate.glb` | vaportrash | https://sketchfab.com/3d-models/3iatlas-1296cb171df2427ba92e60b6f4c070fd |
| carrier | SDF Carrier / spaceship | `ships/carrier.glb` | Xaxary | https://sketchfab.com/3d-models/sdf-carrier-spaceship-02c3db177a424cae80f479a3b15eb3e5 |
| battleship | Space Battleship Aquamarine | `ships/battleship.glb` | kirikom9000 | https://sketchfab.com/3d-models/space-battleship-aquamarine-c508be042d9a4d358359623f6be34bc3 |
| titan | Capital Ship Mnemnosyne Low Poly | `ships/titan.glb` | JKnight | https://sketchfab.com/3d-models/capital-ship-mnemnosyne-low-poly-82624e295f59498e99c14a6e98133ab5 |

### Turning a Sketchfab download into the file the game wants

Sketchfab hands out a **glTF** folder (`scene.gltf`, `scene.bin`, `textures/`) unless a `.glb` is
offered. Either shape works:

* **`.glb` offered** — save it straight at the path above.
* **glTF folder** — convert it to one file (no install, needs Node):
  `npx --yes gltf-pipeline -i scene.gltf -o miner.glb -d`
  (keeping `-d` means Draco compression, which the loader already handles), then save the `.glb`
  at the path above. Alternatively keep the folder as `ships/miner/scene.gltf` and point the
  manifest at that path — `GLTFLoader` resolves the relative `.bin` and textures itself.

Nothing else to do: the model is measured on load and scaled so its **longest axis** matches the
class's length, then centred, so author units and offsets do not matter. If a hull ends up flying
sideways, its nose is not on its own `+x`; set that class's correction in `manifest.json` under
`nose` (degrees, added to the drawn yaw).

## Credits for the About panel

CC Attribution allows commercial use as long as the author is credited. The line to show:

> Hull art: "Industrial Ship" by Argon_Matt · "Space Cargo Ship Transporter" by dradnon ·
> "Valley Forge — Greenhouse Space Freighter" by janitor · "3I/ATLAS" by vaportrash ·
> "SDF Carrier / spaceship" by Xaxary · "Space Battleship Aquamarine" by kirikom9000 ·
> "Capital Ship Mnemnosyne Low Poly" by JKnight — all via Sketchfab, CC Attribution.
> Planets: "Various Planets" by Feivelyn, CC Attribution. Warships: the Battleships fleet.
