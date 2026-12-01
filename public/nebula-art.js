/**
 * The gas banks, exactly as the Battleships arena draws them.
 *
 * Ported from `Battleships/starship-tactics/public/arena.html` (`createNebulaBankField`,
 * `nebulaCloud`, `nebulaQuadShader`, the two shell shaders and `BANK_PALETTES`), because
 * the owner asked for the nebulas to look *"exactly as in battleships"*. Everything that
 * decides the look is the arena's, unchanged: the same fBm cloud field in GLSL, the same
 * three palettes, the same 2 far + 4 near billboard sheets per bank with their sizes and
 * placements, the same additive `0.62` density, and the same inside-out boundary shell
 * whose opacity rises as the eye crosses the gas.
 *
 * The only change is where the banks come from: the arena plans them between worlds
 * (`nebula-banks.js`); here they are the sector's two banks from `terrain.nebulas`, which
 * the rules already use for the blackout.
 */

import * as THREE from 'three';

/**
 * The cloud field, as GLSL. The octave count is baked in rather than a uniform — the loop
 * bound has to be a constant — so a bank, drawn from inside where its quads fill the
 * glass, buys three octaves rather than the sky's six.
 */
const nebulaCloud = (octaves) => /* glsl */ `
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  // 2.02 lacunarity keeps the grid from showing.
  float fbm(vec2 p) {
    float value = 0.0;
    float amplitude = 0.5;
    for (int i = 0; i < ${octaves}; i++) {
      value += amplitude * noise(p);
      p *= 2.02;
      amplitude *= 0.5;
    }
    return value;
  }
`;

const nebulaVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const nebulaQuadShader = (octaves) => /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform float uScale;
  uniform float uOpacity;

  varying vec2 vUv;

  ${nebulaCloud(octaves)}

  void main() {
    vec2 p = vUv * uScale;
    float drift = uTime * 0.02;
    float base = fbm(p + vec2(drift, -drift * 0.6));
    float detail = fbm(p * 1.7 - vec2(drift * 0.8, drift * 0.4));
    float density = smoothstep(0.3, 0.98, base * 0.66 + detail * 0.44);

    vec3 color = mix(uColorA, uColorB, detail);
    color = mix(color, uColorC, pow(density, 2.0));

    // Radial falloff so the quad has no visible edge: the ramp reaches zero at 0.5, the
    // middle of a quad's side, so the plane's own border is never a hard rectangle.
    float edge = 1.0 - smoothstep(0.15, 0.5, distance(vUv, vec2(0.5)));
    gl_FragColor = vec4(color * density, density * edge * uOpacity);
  }
`;

const nebulaWallVertexShader = /* glsl */ `
  varying vec3 vDirection;

  void main() {
    // The sphere's own directions, not its uv: the field is continuous wherever it is read,
    // so no seam runs pole to pole and nothing is pinched where a hull can still be held.
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const nebulaWallFragmentShader = /* glsl */ `
  precision highp float;

  uniform float uTime;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform vec3 uColorC;
  uniform float uScale;
  uniform float uOpacity;
  uniform float uThread;

  varying vec3 vDirection;

  ${nebulaCloud(4)}

  void main() {
    vec3 d = normalize(vDirection);
    float drift = uTime * 0.02;
    // Three projections of the same field, blended by which way the wall faces: the wall is
    // one cloud wrapping the whole sphere, so a hull sliding along it never crosses a border
    // between one sample and the next.
    vec3 weight = pow(abs(d), vec3(4.0));
    weight /= (weight.x + weight.y + weight.z);
    float base =
      fbm(d.zy * uScale + vec2(drift, -drift * 0.6)) * weight.x +
      fbm(d.xz * uScale + vec2(drift * 0.8, drift * 0.4)) * weight.y +
      fbm(d.xy * uScale + vec2(-drift * 0.6, drift)) * weight.z;
    // Three scales, which is what a nebula is: banks of cloud (the macro field), the billows
    // inside them, and the bright threads running through both.
    float macro = smoothstep(0.34, 0.72, fbm(d.xy * uScale * 0.37 + vec2(drift * 0.5, -drift * 0.3)));
    float billow = smoothstep(0.44, 0.74, base);
    float thread = smoothstep(0.52, 0.82, base) * uThread;
    float density = clamp(macro * (billow * 0.72 + 0.28) + thread * 0.5, 0.0, 1.0);

    vec3 color = mix(uColorA, uColorB, billow);
    color = mix(color, uColorC, pow(thread, 1.3));
    gl_FragColor = vec4(color, density * uOpacity);
  }
`;

const bankShellVertexShader = /* glsl */ `  varying vec3 vDir;

  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const bankShellFragmentShader = /* glsl */ `
  precision mediump float;

  uniform vec3 uColor;
  uniform float uOpacity;

  varying vec3 vDir;

  void main() {
    // Slightly denser toward the shell's own rim, so the wall has a direction instead of
    // reading as a flat disc of colour.
    float body = 0.72 + 0.28 * abs(vDir.y);
    gl_FragColor = vec4(uColor * body, uOpacity * body);
  }
`;

/** The arena's galactic band: the bright, dust-laned sky its nebulas are painted over. */
function createGalacticBand() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uAxis: { value: new THREE.Vector3(0.24, 0.95, -0.18).normalize() },
      uWarm: { value: new THREE.Color(0xe4d9ff) },
      uCold: { value: new THREE.Color(0x8fa8ff) },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;

      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;

      uniform float uTime;
      uniform vec3 uAxis;
      uniform vec3 uWarm;
      uniform vec3 uCold;

      varying vec3 vDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }

      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }

      float fbm(vec2 p) {
        float value = 0.0;
        float amplitude = 0.5;
        for (int i = 0; i < 5; i++) {
          value += amplitude * noise(p);
          p *= 2.03;
          amplitude *= 0.5;
        }
        return value;
      }

      void main() {
        vec3 dir = normalize(vDir);
        float drift = uTime * 0.006;

        // Distance from the galactic plane, and the glow that falls off with it.
        float plane = abs(dot(dir, uAxis));
        float band = exp(-plane * plane * 30.0);
        float halo = exp(-plane * plane * 4.0);

        // Sampling one plane only gives the dust a long, combed look; mixing two planes
        // breaks the direction so it reads as cloud instead of rain.
        float dust = fbm(dir.xz * 5.0 + vec2(drift, -drift * 0.7)) * 0.55
                   + fbm(dir.xy * 6.5 - vec2(drift * 1.3, drift)) * 0.45;
        float lanes = fbm(dir.zy * 17.0 + vec2(drift * 1.6, -drift));
        // Dark dust lanes cut the band, which is what gives it structure.
        float cut = smoothstep(0.42, 0.88, lanes);

        vec3 color = mix(uCold, uWarm, dust);
        float density = band * (0.3 + dust * 0.7) * (1.0 - cut * 0.8);
        color *= density * 0.3;
        color += vec3(0.02, 0.03, 0.06) * halo * (0.35 + dust * 0.5);

        gl_FragColor = vec4(color, 1.0);
      }
    `,
    side: THREE.BackSide,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(1500, 64, 40), material);
  dome.name = 'galactic-band';
  dome.frustumCulled = false;
  dome.renderOrder = -96;
  return dome;
}

/**
 * The sky's own nebula: the arena's boundary wall and its three cloud layers, ported whole
 * (`createNebulaShell`, `createNebula`, `carrySky`, and the wall/quad shaders). This — not the
 * banks — is the weather a captain sees across the map.
 *
 * The wall is a sphere the size of the engagement zone seen from the inside; the layers are
 * three additive quads that **ride the camera** at fixed offsets, because sky left at the
 * origin ends up behind the camera at the rim and reads as scenery you can reach. Both are
 * painted in the opaque pass — `transparent: false`, `depthTest: false`, a negative render
 * order — so they sit *behind* every hull, rock and world instead of tinting them: a
 * transparent sky paints itself over a world 2 000 units out and the planet changes tone as
 * the camera turns (ADR-0136).
 */
export function createNebulaSky({ radius = 1000, rotation = 0.4 } = {}) {
  const wallMaterial = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColorA: { value: new THREE.Color(0x0b0620) },
      uColorB: { value: new THREE.Color(0x5a1f6e) },
      uColorC: { value: new THREE.Color(0xff7ac0) },
      // Banks about a fist wide on the glass at the wall: big enough to read as cloud, small
      // enough that a hull sliding along it passes several.
      uScale: { value: 11 },
      uOpacity: { value: 0.14 },
      // The bright threads are the wall's own weather: from the middle of the map they smeared
      // across the whole view as hard pink scratches, so they stay at the wall.
      uThread: { value: 0.18 },
    },
    vertexShader: nebulaWallVertexShader,
    fragmentShader: nebulaWallFragmentShader,
    side: THREE.BackSide,
    transparent: false,
    depthTest: false,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const wall = new THREE.Mesh(new THREE.SphereGeometry(radius * 1.02, 64, 48), wallMaterial);
  wall.name = 'nebula-sky';
  wall.renderOrder = -95;
  wall.rotation.z = rotation;

  const layers = new THREE.Group();
  layers.name = 'nebula-sky-layers';
  layers.frustumCulled = false;
  const layerMaterials = [];
  const band = createGalacticBand();
  // The whole sky rides the camera, so the band's standing offset is zero.
  band.userData.offset = new THREE.Vector3();
  layers.add(band);
  const NEBULA_LAYERS = [
    { position: [-190, 60, -420], rotation: [0, 0.24, 0.1], scale: 620, colors: [0x1b2a6b, 0x6b2a7a, 0xff6fae], opacity: 0.2, seed: 0 },
    { position: [230, -70, -620], rotation: [0.12, -0.36, -0.18], scale: 780, colors: [0x0d1d4d, 0x1f5f7a, 0x7fe4ff], opacity: 0.16, seed: 1.7 },
    { position: [0, 30, 520], rotation: [0, Math.PI, 0.05], scale: 700, colors: [0x241046, 0x4a1d6b, 0xb06bff], opacity: 0.1, seed: 3.1 },
  ];
  for (const layer of NEBULA_LAYERS) {
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: layer.seed * 40 },
        uColorA: { value: new THREE.Color(layer.colors[0]) },
        uColorB: { value: new THREE.Color(layer.colors[1]) },
        uColorC: { value: new THREE.Color(layer.colors[2]) },
        uScale: { value: 3.4 + layer.seed },
        uOpacity: { value: layer.opacity },
      },
      vertexShader: nebulaVertexShader,
      fragmentShader: nebulaQuadShader(6),
      transparent: false,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    layerMaterials.push(material);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), material);
    mesh.position.fromArray(layer.position);
    mesh.userData.offset = new THREE.Vector3().fromArray(layer.position);
    mesh.rotation.set(...layer.rotation);
    mesh.scale.set(layer.scale, layer.scale, 1);
    mesh.renderOrder = -94;
    mesh.frustumCulled = false;
    layers.add(mesh);
  }

  return {
    wall,
    layers,
    update(dt, camera) {
      wallMaterial.uniforms.uTime.value += dt;
      for (const material of layerMaterials) material.uniforms.uTime.value += dt;
      if (!camera) return;
      // `carrySky`: each layer keeps its standing offset from the viewer, which is what makes
      // it read as sky rather than as scenery you can reach.
      for (const mesh of layers.children) mesh.position.copy(camera.position).add(mesh.userData.offset);
      // The wall is the arena's boundary, but the camera can pull back past it: a wall the eye
      // is outside of is a clipped dome, so it grows to stay around the camera. Everything else
      // about it is unchanged.
      const apart = camera.position.length();
      const wanted = Math.max(radius * 1.02, apart * 1.35);
      wall.scale.setScalar(wanted / (radius * 1.02));
    },
    dispose() {
      wall.geometry.dispose();
      wallMaterial.dispose();
      for (const mesh of layers.children) mesh.geometry.dispose();
      for (const material of layerMaterials) material.dispose();
      band.geometry.dispose();
      band.material.dispose();
    },
  };
}

const BANK_PALETTES = Object.freeze([
  [0x140b26, 0x3d1d5e, 0x9a6bff],
  [0x0a1a24, 0x155c63, 0x67e8d0],
  [0x1a1020, 0x5c1f3f, 0xd06bb0],
]);

const BANK_NEAR_SHEETS = 4;
const BANK_FAR_SHEETS = 2;
/** Inside this many radii of a bank's middle, its near sheets are drawn. */
const BANK_NEAR_RANGE = 1.9;
const BANK_NEAR_SCALE = 2.3;
const BANK_FAR_SCALE = 3.1;

/** A per-bank number from its id, so two banks never look like the same copy. */
function bankSeed(bank) {
  const text = String(bank.id ?? `${bank.x},${bank.y},${bank.z}`);
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 100000;
}

/**
 * Build the banks. `update(dt, camera)` faces the sheets at the eye, drifts the cloud and
 * raises each wall as the camera crosses it — three things per frame, which is all the
 * arena does either.
 *
 * `palettes` and `opacity` are the only things a caller may change: the sector wants the
 * arena's three gas palettes at full density, the galaxy map wants its own set of nebula
 * colours at a whisper, because a galaxy's gas is seen from far outside it.
 */
export function createNebulaBankField(banks = [], { palettes = BANK_PALETTES, opacity = 0.62 } = {}) {
  const group = new THREE.Group();
  group.name = 'nebula-banks';
  const sheets = [];
  const materials = [];
  const shells = [];
  const planes = new THREE.PlaneGeometry(1, 1);
  const shellGeometry = new THREE.SphereGeometry(1, 32, 24);
  const list = (banks ?? []).map((bank) => ({
    ...bank,
    radius: Math.max(1, Number(bank.r ?? bank.radius) || 1),
    seed: bankSeed(bank),
  }));

  for (const [index, bank] of list.entries()) {
    // A bank may name its own palette: the galaxy's core is warm where its arms are cold, and
    // one list of three colours cannot carry both.
    const palette = bank.palette ?? palettes[index % palettes.length];
    const material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: (bank.seed % 7) * 3.7 },
        uColorA: { value: new THREE.Color(palette[0]) },
        uColorB: { value: new THREE.Color(palette[1]) },
        uColorC: { value: new THREE.Color(palette[2]) },
        uScale: { value: 2.6 + (bank.seed % 5) * 0.4 },
        // Dense on purpose: this is the cloud a captain hides in, so it has to read as
        // something you can be *inside*, not as a veil over the sky. A bank may ask for its
        // own density — the galaxy's thin sheets and its bright knots are the same shader.
        uOpacity: { value: Number.isFinite(bank.opacity) ? bank.opacity : opacity },
      },
      vertexShader: nebulaVertexShader,
      fragmentShader: nebulaQuadShader(3),
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      // A billboard copies the camera's quaternion, so its front face points away from
      // the eye: `FrontSide` here would cull every sheet and the cloud would vanish.
      side: THREE.DoubleSide,
    });
    materials.push(material);
    const count = BANK_FAR_SHEETS + BANK_NEAR_SHEETS;
    for (let sheet = 0; sheet < count; sheet += 1) {
      const near = sheet >= BANK_FAR_SHEETS;
      const step = near ? sheet - BANK_FAR_SHEETS : sheet;
      const total = near ? BANK_NEAR_SHEETS : BANK_FAR_SHEETS;
      const theta = (step / total) * Math.PI * 2 + index;
      const lift = near ? Math.sin(step * 2.4 + index) * 0.45 : (step === 0 ? 0.3 : -0.35);
      const out = bank.radius * (near ? 0.16 + 0.5 * ((step % 3) / 2) : 0.1);
      const mesh = new THREE.Mesh(planes, material);
      mesh.position.set(
        bank.x + Math.cos(theta) * out,
        bank.y + lift * bank.radius * 0.7,
        bank.z + Math.sin(theta) * out,
      );
      mesh.rotation.z = theta * 1.7;
      mesh.scale.setScalar(bank.radius * (near ? BANK_NEAR_SCALE : BANK_FAR_SCALE));
      mesh.renderOrder = 3;
      mesh.userData.near = near;
      mesh.userData.bankIndex = index;
      group.add(mesh);
      sheets.push(mesh);
    }
    // The wall: one sphere the size of the bank, seen from inside. It is the boundary a
    // captain can actually feel pass over him.
    const shellMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(palette[1]) },
        uOpacity: { value: 0 },
      },
      vertexShader: bankShellVertexShader,
      fragmentShader: bankShellFragmentShader,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.BackSide,
    });
    const shell = new THREE.Mesh(shellGeometry, shellMaterial);
    shell.position.set(bank.x, bank.y, bank.z);
    shell.scale.setScalar(bank.radius);
    shell.renderOrder = 2;
    shell.visible = false;
    shell.userData.bankIndex = index;
    group.add(shell);
    shells.push(shell);
  }

  return {
    group,
    banks: list,
    update(dt, camera) {
      for (const material of materials) material.uniforms.uTime.value += dt;
      const eye = camera?.position ?? null;
      for (const sheet of sheets) {
        sheet.quaternion.copy(camera.quaternion);
        const bank = list[sheet.userData.bankIndex];
        if (!sheet.userData.near) continue;
        const apart = eye ? Math.hypot(eye.x - bank.x, eye.y - bank.y, eye.z - bank.z) : Infinity;
        sheet.visible = apart <= bank.radius * BANK_NEAR_RANGE;
      }
      for (const shell of shells) {
        const bank = list[shell.userData.bankIndex];
        const apart = eye ? Math.hypot(eye.x - bank.x, eye.y - bank.y, eye.z - bank.z) : Infinity;
        const share = Math.max(0, Math.min(1, (bank.radius * 1.12 - apart) / (bank.radius * 0.45)));
        shell.visible = share > 0.01;
        shell.material.uniforms.uOpacity.value = 0.34 * share;
      }
    },
    dispose() {
      planes.dispose();
      shellGeometry.dispose();
      for (const material of materials) material.dispose();
      for (const shell of shells) shell.material.dispose();
    },
  };
}
