/**
 * The surface's art: an atlas of tiled detail, a lit ground shader, a water shader with a shore, and the foliage.
 *
 * The lesson this is built on is the AI repo's own 3D finding (`docs/research/3d-747-2026-11-12.md`): a model can be
 * 26 000 triangles with panel lines and still read as **not photoreal**, and the measured reason is *"0 image
 * textures"* — geometry is not the ceiling, surface is. So the planet's ground stopped being vertex colours and became
 * a tiled detail map lit per pixel, its sea stopped being a flat translucent plane and became a wave-lit surface with
 * a real shore, and its foliage stopped being one cone and became grass, scrub, trees, palms and boulders.
 *
 * Everything here is generated at runtime on a canvas — there are no photo textures in the repository, and inventing
 * them from noise is what the same research note calls the honest ceiling of a procedural build.
 */
import * as THREE from 'three';

/** The six detail cells, in the order the ground's `aTile` attribute counts them. */
export const DETAIL_TILES = Object.freeze(['grass', 'sand', 'rock', 'snow', 'dirt', 'scrub']);

const CELL = 256;
const ATLAS = 1024;

/** A tiny value noise on a hashed lattice — enough for grain, streaks and speckle. */
function noise2(x, y, seed = 0) {
  const hash = (ix, iy) => {
    let h = (ix * 374761393 + iy * 668265263 + seed * 2147483647) | 0;
    h = (h ^ (h >>> 13)) * 1274126177;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const tx = x - xi;
  const ty = y - yi;
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const a = hash(xi, yi);
  const b = hash(xi + 1, yi);
  const c = hash(xi, yi + 1);
  const d = hash(xi + 1, yi + 1);
  return (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
}

function fbm(x, y, octaves = 4, seed = 0) {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let octave = 0; octave < octaves; octave += 1) {
    sum += noise2(x * freq, y * freq, seed + octave * 17) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

/**
 * The detail atlas: six tiles of grain, each seamless enough at this tiling rate that a 10 000-unit cell reads as
 * grass rather than as a pattern of squares.
 */
export function makeGroundAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS;
  canvas.height = ATLAS;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(ATLAS, ATLAS);
  const paint = (cellX, cellY, fn) => {
    for (let y = 0; y < CELL; y += 1) {
      for (let x = 0; x < CELL; x += 1) {
        const [r, g, b] = fn(x / CELL, y / CELL);
        const at = ((cellY * CELL + y) * ATLAS + cellX * CELL + x) * 4;
        image.data[at] = r;
        image.data[at + 1] = g;
        image.data[at + 2] = b;
        image.data[at + 3] = 255;
      }
    }
  };
  // grass — clumps of short blades, darker at the roots
  paint(0, 0, (u, v) => {
    const blade = fbm(u * 46, v * 12, 3, 5);
    const clump = fbm(u * 7, v * 7, 4, 9);
    const tone = 0.55 + 0.45 * blade * clump;
    return [58 + tone * 58, 96 + tone * 74, 44 + tone * 34];
  });
  // sand — ripples and grit
  paint(1, 0, (u, v) => {
    const ripple = 0.5 + 0.5 * Math.sin((u * 26 + fbm(u * 6, v * 6, 3, 3) * 3.2) * Math.PI);
    const grit = fbm(u * 90, v * 90, 2, 11);
    const tone = 0.72 + ripple * 0.16 + grit * 0.12;
    return [196 * tone, 174 * tone, 128 * tone];
  });
  // rock — fractured plates with dark seams
  paint(2, 0, (u, v) => {
    const plate = fbm(u * 9, v * 9, 4, 21);
    const seam = Math.abs(fbm(u * 16, v * 16, 3, 23) - 0.5) * 2;
    const tone = 0.45 + plate * 0.55 - (1 - seam) * 0.28;
    return [112 * tone, 116 * tone, 124 * tone];
  });
  // snow — drifts with a blue shadow side
  paint(3, 0, (u, v) => {
    const drift = fbm(u * 8, v * 8, 3, 31);
    const grain = fbm(u * 70, v * 70, 2, 33);
    const tone = 0.86 + drift * 0.1 + grain * 0.04;
    return [226 * tone, 236 * tone, 248 * tone];
  });
  // dirt — packed earth with pebbles
  paint(0, 1, (u, v) => {
    const pack = fbm(u * 14, v * 14, 4, 41);
    const pebble = fbm(u * 60, v * 60, 2, 43);
    const tone = 0.55 + pack * 0.35 + pebble * 0.1;
    return [124 * tone, 96 * tone, 68 * tone];
  });
  // scrub — dry grass and dust, between grass and desert
  paint(1, 1, (u, v) => {
    const tuft = fbm(u * 30, v * 18, 3, 51);
    const dust = fbm(u * 5, v * 5, 3, 53);
    const tone = 0.6 + tuft * 0.3 + dust * 0.1;
    return [138 * tone, 130 * tone, 86 * tone];
  });
  ctx.putImageData(image, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.colorSpace = THREE.NoColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * The ground: base colour per vertex (the tile map, as before), a detail texture per pixel chosen by the vertex's
 * tile, lit by one sun with a slope term — plus a macro variation so a plain of one tile is not a flat sheet.
 */
export function createGroundMaterial(atlas) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uAtlas: { value: atlas },
      uAtlasCells: { value: new THREE.Vector2(ATLAS / CELL, ATLAS / CELL) },
      uTileScale: { value: 26000 },
      uSun: { value: new THREE.Vector3(0.42, 0.78, 0.46).normalize() },
      uMacro: { value: 260_000 },
      uFade: { value: 9_000_000 },
      // A studio board, when one is loaded: its baked colour and normal maps, and the span one board covers. The
      // board is *tiled* (and mirrored), which is what makes a 60 000 000-unit planet a grid of connectable tiles.
      uColourMap: { value: null },
      uNormalMap: { value: null },
      uTileSpan: { value: 0 },
      uTint: { value: 1 },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      attribute vec3 aColour;
      attribute float aTile;
      varying vec3 vColour;
      varying vec3 vNormalW;
      varying vec3 vWorld;
      varying float vTile;
      varying float vDistance;
      void main() {
        vColour = aColour;
        vTile = aTile;
        vNormalW = normalize(mat3(modelMatrix) * normal);
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        vDistance = length(cameraPosition - world.xyz);
        gl_Position = projectionMatrix * viewMatrix * world;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform sampler2D uAtlas;
      uniform vec2 uAtlasCells;
      uniform float uTileScale;
      uniform float uMacro;
      uniform vec3 uSun;
      uniform float uFade;
      uniform sampler2D uColourMap;
      uniform sampler2D uNormalMap;
      uniform float uTileSpan;
      uniform float uTint;
      varying vec3 vColour;
      varying vec3 vNormalW;
      varying vec3 vWorld;
      varying float vTile;
      varying float vDistance;
      void main() {
        #include <logdepthbuf_fragment>
        vec3 normal = normalize(vNormalW);
        vec3 albedo;
        // A macro break-up of the tiling, so a plain of one tile is not a printed sheet.
        float macro = 1.0 + 0.1 * sin(vWorld.x * 0.0000031) * sin(vWorld.z * 0.0000027)
                         + 0.05 * sin(vWorld.x * 0.0000119 - vWorld.z * 0.0000091);
        if (uTileSpan > 0.0) {
          // A studio board from procedural-terrains.com: its baked colour and normal maps are the *detail* of the
          // ground, folded in at a fine repeat and dropped with distance — the board's grain close up, the planet's
          // own tile colour from orbit. Its luminance modulates rather than replaces the colour, so a desert stays
          // sand and a wood stays green while both gain stone and soil.
          vec2 tileUV = vWorld.xz / uTileSpan;
          vec2 mirrored = abs(fract(tileUV) * 2.0 - 1.0);
          vec3 baked = texture2D(uColourMap, mirrored).rgb;
          float lum = dot(baked, vec3(0.299, 0.587, 0.114));
          float near = clamp(1.0 - vDistance / uFade, 0.0, 1.0);
          float weight = uTint * near * near;
          float grain = 0.5 + lum * 1.05;
          // The per-planet tile map still chooses a detail cell under the baked board: a wood, a dune and
          // a lava plain get different grain even though the board supplies the macro colour and normal.
          float cells = uAtlasCells.x * uAtlasCells.y;
          float cell = floor(mod(vTile + 0.5, cells));
          vec2 atlasTiled = vWorld.xz / uTileScale;
          vec2 cellUV = vec2(mod(cell, uAtlasCells.x), floor(cell / uAtlasCells.x));
          vec2 atlasUV = (cellUV + fract(atlasTiled)) / uAtlasCells;
          float detailLum = dot(texture2D(uAtlas, atlasUV).rgb, vec3(0.299, 0.587, 0.114));
          float detail = mix(1.0, 0.88 + detailLum * 0.42, near * 0.8);
          // A little of the board's own chroma, not only its brightness: soil and stone should tint the
          // palette's green rather than every tile staying the same shade.
          vec3 bakedChroma = baked / max(0.15, lum);
          albedo = vColour * mix(vec3(1.0), bakedChroma, weight * 0.32) * mix(1.0, grain, weight) * detail * macro;
          vec3 n = texture2D(uNormalMap, mirrored).xyz * 2.0 - 1.0;
          normal = normalize(normal + vec3(n.x, 0.0, n.y) * 0.72 * weight);
        } else {
        // The atlas cell this vertex paints with, tiled across the world. The detail fades out with distance: a
        // 26 000-unit tile seen from orbit is moire, and the ground's own colour is what should read from up there.
        float cells = uAtlasCells.x * uAtlasCells.y;
        float cell = floor(mod(vTile + 0.5, cells));
        vec2 tiled = vWorld.xz / uTileScale;
        vec2 within = fract(tiled);
        vec2 cellUV = vec2(mod(cell, uAtlasCells.x), floor(cell / uAtlasCells.x));
        vec2 uv = (cellUV + within) / uAtlasCells;
        vec3 detail = texture2D(uAtlas, uv).rgb;
        // A second sample at another scale: two grains beat one, and the beating hides the tiling.
        vec2 uv2 = uv * 0.37 + vec2(0.21, 0.63);
        vec3 detail2 = texture2D(uAtlas, uv2).rgb;
        float grain = dot(detail, vec3(0.299, 0.587, 0.114)) * 0.6 + dot(detail2, vec3(0.299, 0.587, 0.114)) * 0.4;
        // The atlas *modulates* the tile colour around its own brightness: detail darkens a stone and lifts a leaf,
        // it does not multiply the albedo out of existence.
        float modulate = 0.62 + grain * 1.15;
        float near = clamp(1.0 - vDistance / uFade, 0.0, 1.0);
        modulate = mix(1.0, modulate, near * near);
        albedo = vColour * modulate * macro;
        }
        vec3 base = albedo;
        float slope = 1.0 - clamp(normal.y, 0.0, 1.0);
        float lambert = clamp(dot(normal, uSun), 0.0, 1.0);
        vec3 viewDir = normalize(cameraPosition - vWorld);
        vec3 halfDir = normalize(uSun + viewDir);
        // A little sheen from the normal map is what separates wet stone and packed soil from a painted sheet.
        float sheen = pow(max(dot(normal, halfDir), 0.0), 42.0) * 0.055;
        vec3 lit = base * (0.56 + 0.66 * lambert) * (1.0 - slope * 0.16);
        lit += vec3(0.045, 0.065, 0.09) * clamp(normal.y, 0.0, 1.0) + vec3(sheen);
        gl_FragColor = vec4(lit, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * The sea: waves (two crossed sine sets on a slow drift), a fresnel rim, a sun glint, and a shore that reads — the
 * depth comes from the height grid uploaded as a texture, so shallow water is turquoise and the deep is navy.
 */
export function createWaterMaterial({ heightTexture, relief, seaLevel, span, sun = new THREE.Vector3(0.42, 0.78, 0.46), shallow = 0x3fb5c8, deep = 0x0a2a4a }) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uHeights: { value: heightTexture },
      uRelief: { value: relief },
      uSeaLevel: { value: seaLevel },
      uSpan: { value: span },
      uSun: { value: sun.clone().normalize() },
      // The world's own water: a sea on a terran world, lava on a volcanic one, meltwater on an ice world.
      uShallow: { value: new THREE.Color(shallow) },
      uDeep: { value: new THREE.Color(deep) },
      uSky: { value: new THREE.Color(0x9ec7ff) },
    },
    vertexShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_vertex>
      varying vec3 vWorld;
      void main() {
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
        #include <logdepthbuf_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <logdepthbuf_pars_fragment>
      uniform float uTime;
      uniform sampler2D uHeights;
      uniform float uRelief;
      uniform float uSeaLevel;
      uniform float uSpan;
      uniform vec3 uSun;
      uniform vec3 uShallow;
      uniform vec3 uDeep;
      uniform vec3 uSky;
      varying vec3 vWorld;

      // The sea's own normal: three slow swells and a ripple, crossed.
      vec3 waveNormal(vec2 p) {
        float t = uTime;
        vec2 d1 = vec2(0.86, 0.51);
        vec2 d2 = vec2(-0.42, 0.91);
        vec2 d3 = vec2(0.31, -0.95);
        float a = sin(dot(p, d1) * 0.00022 + t * 0.9);
        float b = sin(dot(p, d2) * 0.00041 - t * 1.3);
        float c = sin(dot(p, d3) * 0.00073 + t * 2.1);
        float dx = a * 0.86 + b * -0.42 + c * 0.31;
        float dz = a * 0.51 + b * 0.91 + c * -0.95;
        return normalize(vec3(dx * 0.06, 1.0, dz * 0.06));
      }

      void main() {
        #include <logdepthbuf_fragment>
        // How deep the sea is here, from the ground's own height grid — this is what makes a shore a shore.
        vec2 mapUV = vWorld.xz / uSpan + 0.5;
        float ground = texture2D(uHeights, clamp(mapUV, 0.0, 1.0)).r;
        float depth = max(0.0, (uSeaLevel - ground)) * uRelief;
        vec3 normal = waveNormal(vWorld.xz);
        vec3 eye = normalize(cameraPosition - vWorld);
        float fresnel = pow(1.0 - clamp(dot(normal, eye), 0.0, 1.0), 4.0);
        vec3 body = mix(uShallow, uDeep, smoothstep(0.0, 90000.0, depth));
        // A bright band right at the waterline, where the sand shows through.
        body = mix(body * 1.25 + vec3(0.06, 0.09, 0.08), body, smoothstep(0.0, 14000.0, depth));
        vec3 colour = mix(body, uSky, 0.16 + fresnel * 0.55);
        float glint = pow(max(dot(reflect(-uSun, normal), eye), 0.0), 220.0);
        colour += vec3(1.0, 0.96, 0.86) * glint * 2.4;
        // Deep water is opaque, the shore is glass.
        float alpha = mix(0.42, 0.94, smoothstep(0.0, 40000.0, depth));
        gl_FragColor = vec4(colour, alpha + fresnel * 0.05);
        #include <colorspace_fragment>
      }
    `,
  });
}

/**
 * Foliage: trees (trunk, two crowns), palms on the sand, boulders — each an `InstancedMesh` built from the golden
 * `foliage` list, whose spots are normalised 0–1 across the map. Sizes are shares of a capital, because on a
 * sixty-million-unit world that is the only measure that reads.
 */
/**
 * How big a tree is against a mine: `BUILDING_SIZE` is 46 000 and a tree tops out near 15 000, so a works stands
 * about three times a tree — the proportion the owner asked for (*"resources should be roughly triple the size of
 * the trees"*). The rock scatter is what is actually mined, so it keeps a mine's size instead: a boulder a wood
 * cannot match. The owner's 2026-12-02 request is *"making units and resources 2x their current size"*, so the
 * resource boulders grow by `RESOURCE_SCALE` while the trees stay the measure they were.
 */
const TREE_SCALE = 0.23;
const RESOURCE_SCALE = 2;

export function buildScatter({ foliage = [], span, capital = 104_000, sampleHeight }) {
  const group = new THREE.Group();
  group.name = 'foliage';
  const trees = foliage.filter((spot) => spot.kind === 'tree');
  const rocks = foliage.filter((spot) => spot.kind !== 'tree');
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  const place = (geometry, material, spots, size, lift) => {
    const mesh = new THREE.InstancedMesh(geometry, material, Math.max(1, spots.length));
    let drawn = 0;
    spots.forEach((spot, index) => {
      const height = sampleHeight(spot.x, spot.z);
      if (!(height > 0)) return;
      const scale = (spot.scale ?? 1) * size;
      dummy.position.set((spot.x - 0.5) * span, height + scale * lift, (spot.z - 0.5) * span);
      dummy.rotation.set(0, spot.spin ?? index, 0);
      dummy.scale.set(scale, scale, scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(drawn, dummy.matrix);
      // A little colour variance per instance: a wood of one green is a wood of plastic.
      tint.setScalar(0.84 + (((index * 2654435761) >>> 0) / 4294967296) * 0.32);
      mesh.setColorAt(drawn, tint);
      drawn += 1;
    });
    mesh.count = drawn;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };

  if (trees.length) {
    place(
      new THREE.CylinderGeometry(0.16, 0.26, 2.4, 6),
      new THREE.MeshStandardMaterial({ color: 0x4b3a26, roughness: 0.92 }),
      trees, capital * 0.09 * TREE_SCALE, 1.2,
    );
    place(
      new THREE.ConeGeometry(1.25, 3.1, 8),
      new THREE.MeshStandardMaterial({ color: 0x2d5230, roughness: 0.88 }),
      trees, capital * 0.2 * TREE_SCALE, 2.6,
    );
    place(
      new THREE.ConeGeometry(0.92, 2.2, 7),
      new THREE.MeshStandardMaterial({ color: 0x36613a, roughness: 0.86 }),
      trees, capital * 0.18 * TREE_SCALE, 4.2,
    );
    // A low bush at the foot of every tree: the ground under a wood is not lawn.
    place(
      new THREE.IcosahedronGeometry(0.9, 0),
      new THREE.MeshStandardMaterial({ color: 0x3c6b3c, roughness: 0.9, flatShading: true }),
      trees, capital * 0.07 * TREE_SCALE, 0.5,
    );
  }
  if (rocks.length) {
    place(
      new THREE.IcosahedronGeometry(1.1, 1),
      new THREE.MeshStandardMaterial({ color: 0x6b6f75, roughness: 0.95, flatShading: true }),
      rocks, capital * 0.26 * RESOURCE_SCALE, 0.6,
    );
  }
  return group;
}
