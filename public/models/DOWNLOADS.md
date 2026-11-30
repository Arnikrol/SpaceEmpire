# Hull models to download

The game runs without any of these — a hull with no art is drawn procedurally — but these are the
models the fleet was designed around. Each is **CC Attribution** on Sketchfab (free account needed
for the download button), and the credit line is not optional: keep it in the game's About panel.

## The three new hulls

| Hull | Sketchfab model | Author | Faces | Why this one |
| --- | --- | --- | --- | --- |
| **Frigate** | [Assault_Frigate_Model](https://sketchfab.com/3d-models/assault-frigate-model-3602f36759714da29d3a21d760aeaabc) | flannelandfilm | 175 681 | A small, sharp escort silhouette — reads as a screen next to a capital. |
| **Carrier** | [V T. F-003 Space cruiser](https://sketchfab.com/3d-models/v-t-f-003-space-cruiser-ebe40b6d2a9d4ea8b0d4c4b9c2c6a1f4) | schmok | 93 787 | A long flat-decked hull: stands in for a flight deck. |
| **Battleship** | [space cruiser](https://sketchfab.com/3d-models/space-cruiser-2419848acc104500b1413be2ee75425d) | spicy cheem | 9 020 | Cheapest of the set by far, and its long spine reads as a spinal mount. |

The rest of the catalogue (colony ships, stations, gas giants, "Various Planets") is in
[`catalogue.json`](./catalogue.json), which is the machine-readable list every entry above was
checked against.

## How to fit one

1. Download the **glTF (.glb)** version from Sketchfab (the "Download 3D Model" button; pick glTF).
2. Put it in `public/models/ships/` under the class name the rules use:

   ```
   public/models/ships/frigate.glb
   public/models/ships/carrier.glb
   public/models/ships/battleship.glb
   ```

3. Add one line per hull to [`manifest.json`](./manifest.json) under `"ships"`:

   ```json
   "frigate": "ships/frigate.glb",
   "carrier": "ships/carrier.glb",
   "battleship": "ships/battleship.glb"
   ```

4. If the model's nose does not point down its own **+x**, put the correction in degrees under
   `"nose"` in the same file (`"frigate": 90`). The hulls are drawn at their **class length**
   (`hullLengthOf`), so no scale is needed — only the nose matters.
5. Reload the page. A broken or missing file falls back to procedural art, so a bad download can
   never stop the game.
