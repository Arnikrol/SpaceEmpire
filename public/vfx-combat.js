/**
 * Combat VFX — the arena's effects on one pooled engine.
 *
 *   1. Beams (turbolasers): an HDR core above 1.0 so UnrealBloomPass blooms the
 *      real light, a coloured additive halo, a muzzle flash and a travelling
 *      light borrowed from one fixed rig.
 *   2. Torpedo: a plasma ball displaced by 3D simplex noise, a lens-flare sprite,
 *      a ribbon streak and a spark trail, steered onto a target that may move.
 *   3. Shield impact: one invisible ellipsoid per hull, driven by `uHit`/`uAge`,
 *      showing honeycomb cells, a fresnel rim and a ripple that spreads from the
 *      point that was hit, fading out over 0.8 s.
 *   4. Breach and death: electric filaments across the whole shield when a face
 *      gives out, molten sparks and dark smoke on a hull hit, and a four-layer
 *      explosion (flash + shake, a 3-D shockwave shell, fireball, burning debris).
 *
 * Nothing here allocates per shot. Beams, torpedoes, 3-D shockwave shells, fireballs
 * and debris chunks are pooled (`Pool`), every spark and every wisp of smoke lives in
 * a preallocated instanced-quad ring buffer (`ParticleField`), and the flash lights are
 * a fixed rig (`LightRig`) because a light appearing changes the scene's light count
 * and recompiles every lit material. A pool that runs dry drops the newest effect
 * instead of allocating in the middle of a fight.
 *
 * Nothing here is built during a fight either: `prewarm()` queues the pools, the
 * shells and one off-screen render, and `pumpPrewarm()` spends a few milliseconds
 * a frame on them while the loading badge is still up (ADR-0118).
 *
 * The module owns its shaders and geometry only; it never reads game state. The
 * caller passes colours, points and a `shake`/`flash` callback, so the same code
 * serves the flown arena and the turn duel.
 */

import * as THREE from 'three';

const TAU = Math.PI * 2;
const UP = /* @__PURE__ */ new THREE.Vector3(0, 1, 0);

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/* =====================================================================
   GLSL
   ===================================================================== */

/** Ashima's 3D simplex noise — the plasma, the fireball and the electric arcs. */
const GLSL_SIMPLEX = /* glsl */ `
  vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
  vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
  vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }

  float snoise(vec3 v) {
    const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
    const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
    vec3 i = floor(v + dot(v, C.yyy));
    vec3 x0 = v - i + dot(i, C.xxx);
    vec3 g = step(x0.yzx, x0.xyz);
    vec3 l = 1.0 - g;
    vec3 i1 = min(g.xyz, l.zxy);
    vec3 i2 = max(g.xyz, l.zxy);
    vec3 x1 = x0 - i1 + C.xxx;
    vec3 x2 = x0 - i2 + C.yyy;
    vec3 x3 = x0 - D.yyy;
    i = mod289(i);
    vec4 p = permute(permute(permute(
              i.z + vec4(0.0, i1.z, i2.z, 1.0))
            + i.y + vec4(0.0, i1.y, i2.y, 1.0))
            + i.x + vec4(0.0, i1.x, i2.x, 1.0));
    float n_ = 0.142857142857;
    vec3 ns = n_ * D.wyz - D.xzx;
    vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
    vec4 x_ = floor(j * ns.z);
    vec4 y_ = floor(j - 7.0 * x_);
    vec4 x = x_ * ns.x + ns.yyyy;
    vec4 y = y_ * ns.x + ns.yyyy;
    vec4 h = 1.0 - abs(x) - abs(y);
    vec4 b0 = vec4(x.xy, y.xy);
    vec4 b1 = vec4(x.zw, y.zw);
    vec4 s0 = floor(b0) * 2.0 + 1.0;
    vec4 s1 = floor(b1) * 2.0 + 1.0;
    vec4 sh = -step(h, vec4(0.0));
    vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
    vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
    vec3 p0 = vec3(a0.xy, h.x);
    vec3 p1 = vec3(a0.zw, h.y);
    vec3 p2 = vec3(a1.xy, h.z);
    vec3 p3 = vec3(a1.zw, h.w);
    vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
    p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
    vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
    m = m * m;
    return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
  }
`;

/** Value noise and fbm, for the fireball and the breach filaments. */
const GLSL_FBM = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * vnoise(p);
      p *= 2.03;
      amp *= 0.5;
    }
    return v;
  }
`;

/** Distance to the edge of one hexagon, and the cell it belongs to. */
const GLSL_HEX = /* glsl */ `
  float hexDistance(vec2 p) {
    p = abs(p);
    return max(dot(p, normalize(vec2(0.5, 0.8660254))), p.x);
  }

  // Classic staggered-hex tiling: keep the nearer of the two lattices. Returns
  // the cell vector, a border mask in .z, and a per-cell id in .w.
  vec4 hexCell(vec2 uv) {
    vec2 lattice = vec2(1.0, 1.7320508);
    vec2 half_lattice = lattice * 0.5;
    vec2 a = mod(uv, lattice) - half_lattice;
    vec2 b = mod(uv - half_lattice, lattice) - half_lattice;
    vec2 grid = dot(a, a) < dot(b, b) ? a : b;
    float edge = 1.0 - smoothstep(0.0, 0.09, 0.5 - hexDistance(grid));
    vec2 id = uv - grid;
    return vec4(grid, edge, id.x + id.y * 13.0);
  }
`;

/* =====================================================================
   Pools
   ===================================================================== */

/**
 * A fixed-size pool. `acquire()` hands back a free item or builds one until the
 * pool is full; after that it returns null and the caller drops that shot. That
 * is the whole point: a busy fight must cost the same as a quiet one, so the
 * answer to "more effects than the pool holds" is "fewer effects", never a
 * garbage collection spike.
 */
class Pool {
  constructor(size, build) {
    this.size = size;
    this.build = build;
    this.items = [];
    this.free = [];
    this.live = 0;
  }

  get created() {
    return this.items.length;
  }

  get available() {
    return this.free.length + (this.size - this.items.length);
  }

  acquire() {
    let item = this.free.pop();
    if (!item) {
      if (this.items.length >= this.size) return null;
      item = this.build();
      this.items.push(item);
    }
    this.live += 1;
    return item;
  }

  /**
   * Build one item now, exactly the way `acquire()` would have on the frame that
   * first needed it — and leave it free. The warm pass calls this a slice at a
   * time so no pool is ever built during a fight (ADR-0118). A new item is idle
   * by definition, so it can join `free` even while others are live.
   */
  buildOne() {
    if (this.items.length >= this.size) return false;
    const item = this.build();
    this.items.push(item);
    this.free.push(item);
    return true;
  }

  release(item) {
    this.live = Math.max(0, this.live - 1);
    this.free.push(item);
  }

  forEach(callback) {
    for (const item of this.items) if (item.active) callback(item);
  }

  dispose(disposeItem) {
    for (const item of this.items) disposeItem(item);
    this.items.length = 0;
    this.free.length = 0;
    this.live = 0;
  }
}

/* =====================================================================
   Fixed flash lights — the light count must never move
   ===================================================================== */

/**
 * A small fixed set of point lights shared by every effect.
 *
 * The reason is a measurement, not taste: three keys a program by the number of
 * lights in the render state, so **adding or removing one light recompiles every
 * lit material in the scene** (the hull models, the rocks, the worlds). Measured
 * on the live page: one beam's own PointLight switching on cost **3 904 ms** of
 * one frame, and every light at once **11 407 ms** — the freeze the owner felt as
 * the game stopping at first contact.
 *
 * So these lights are always in the count — `visible` stays true and an idle slot
 * is simply at intensity 0 — and each effect borrows one for as long as its flash
 * lasts (ADR-0118).
 */
class LightRig {
  constructor(scene, { count = 4, color = 0xffa060, distance = 60, decay = 2 } = {}) {
    this.scene = scene;
    this.slots = [];
    for (let index = 0; index < count; index += 1) {
      const light = new THREE.PointLight(color, 0, distance, decay);
      light.visible = true;
      light.intensity = 0;
      scene.add(light);
      this.slots.push({ light, taken: false });
    }
  }

  /** A free slot, or null when every flash is already using one. */
  take() {
    const slot = this.slots.find((entry) => !entry.taken);
    if (!slot) return null;
    slot.taken = true;
    return slot;
  }

  /** Hand a slot back: idle is intensity 0, never `visible = false`. */
  give(slot) {
    if (!slot) return;
    slot.taken = false;
    slot.light.intensity = 0;
  }

  get live() {
    let live = 0;
    for (const slot of this.slots) if (slot.taken) live += 1;
    return live;
  }

  get capacity() {
    return this.slots.length;
  }

  dispose() {
    for (const slot of this.slots) this.scene.remove(slot.light);
    this.slots.length = 0;
  }
}

/* =====================================================================
   Particles — one buffer per behaviour, no allocation per spark
   ===================================================================== */

const PARTICLE_VERT = /* glsl */ `
  attribute vec3 aPos;
  attribute vec3 aColor;
  attribute vec3 aDir;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aStretch;
  attribute float aSpin;

  uniform float uTime;

  varying vec2 vQuad;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vStretch;
  varying float vSpin;

  void main() {
    vColor = aColor;
    vAlpha = aAlpha;
    vStretch = aStretch;
    vQuad = position.xy;

    vec4 viewCentre = modelViewMatrix * vec4(aPos, 1.0);
    // The billboard is built in **view space**, so a particle's size stays a world size
    // however far away it is, and its long axis follows the particle's own velocity:
    // a spark thrown by a hit is a streak, not a dot (ADR-0138).
    vec2 along = (viewMatrix * vec4(aDir, 0.0)).xy;
    float squared = dot(along, along);
    vec2 axis = squared > 1e-8 ? along * inversesqrt(squared) : vec2(0.0, 1.0);
    vec2 across = vec2(-axis.y, axis.x);
    // half is a reserved word in GLSL ES, hence the name (ADR-0138).
    float halfSize = aSize * 0.5;
    // A particle that fills the frame is both wrong and ruinous: one quad of a million
    // pixels, blended additively, is two million blends. The splat is clamped to a
    // fraction of its own distance, so a spark the lens is inside still reads as a flare
    // instead of a full-screen wash (ADR-0142).
    float near = max(0.001, -viewCentre.z);
    halfSize = min(halfSize, near * 0.22);
    float taper = 1.0 - min(aStretch, 1.0) * 0.35;
    // A smoke puff turns as it rises and a spark does not: the spin is folded into
    // the quad before the stretch, so a curdled edge rotates through the frame while
    // a streak keeps its line (ADR-0142).
    vSpin = aSpin + uTime * (fract(aSpin * 3.7) - 0.5) * 2.2;
    float cosSpin = cos(vSpin);
    float sinSpin = sin(vSpin);
    vec2 turned = vec2(
      position.x * cosSpin - position.y * sinSpin,
      position.x * sinSpin + position.y * cosSpin
    ) * mix(1.0, 0.35, clamp(aStretch, 0.0, 1.0));
    viewCentre.xy += axis * (turned.x * halfSize * (1.0 + aStretch))
                   + across * (turned.y * halfSize * taper);
    gl_Position = projectionMatrix * viewCentre;
  }
`;

const PARTICLE_FRAG = /* glsl */ `
  uniform float uSoftness;
  uniform float uGain;
  uniform float uBillow;

  varying vec2 vQuad;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vStretch;
  varying float vSpin;

  void main() {
    // The quad is already stretched, so a round mask here is a capsule on screen: the
    // body of a spark or the soft edge of a smoke puff, with a hot core and no texture.
    float d = length(vQuad) * 2.0;
    if (d > 1.0) discard;
    float body = pow(1.0 - d, uSoftness);
    float core = pow(1.0 - d, 8.0);
    // A puff of smoke is not a disc: three off-centre lobes turning with the particle
    // give it a curdled edge, so a cloud of them reads as volume rather than as a
    // spill of circles (ADR-0142). The billow is zero for sparks.
    float lobes = 0.0;
    if (uBillow > 0.0) {
      float c = cos(vSpin);
      float s = sin(vSpin);
      vec2 p = mat2(c, -s, s, c) * vQuad * 2.0;
      lobes = 0.32 * exp(-dot(p - vec2(0.42, 0.12), p - vec2(0.42, 0.12)) * 9.0)
            + 0.26 * exp(-dot(p + vec2(0.36, 0.30), p + vec2(0.36, 0.30)) * 11.0)
            + 0.22 * exp(-dot(p - vec2(-0.10, 0.48), p - vec2(-0.10, 0.48)) * 13.0);
      body = clamp(body * (0.75 + lobes * uBillow) + lobes * uBillow * 0.35, 0.0, 1.0);
    }
    vec3 lit = vColor * (uGain + core * 2.6);
    gl_FragColor = vec4(lit, vAlpha * body);
  }
`;

/**
 * A ring buffer of particles drawn as **one instanced quad mesh**: spawning writes into
 * the next slot and overwrites the oldest when the buffer is full, so a hundred
 * simultaneous hits cannot grow the scene graph.
 *
 * Two things changed in ADR-0138, and both are the point of it. Particles are quads, not
 * `Points` — a point sprite cannot be stretched or turned, so every spark used to be the
 * same round dot however fast it was travelling. And the draw buffers are **compacted
 * every frame**, so a fight with forty live sparks uploads and draws forty quads while
 * the ring keeps room for thousands — the pool is a ceiling on the cost, not a floor.
 */
class ParticleField {
  constructor(scene, { capacity = 2400, blending = THREE.AdditiveBlending, streaks = 0, softness = 2.0, gain = 1.0, billow = 0 } = {}) {
    this.capacity = capacity;
    this.cursor = 0;
    this.live = 0;
    this.streaks = Math.max(0, streaks);
    this.clock = 0;

    // Simulation state: one slot per particle.
    this.position = new Float32Array(capacity * 3);
    this.velocity = new Float32Array(capacity * 3);
    this.color = new Float32Array(capacity * 3);
    this.dir = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.stretch = new Float32Array(capacity);
    this.spin = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.baseSize = new Float32Array(capacity);
    this.growth = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    this.gravity = new Float32Array(capacity);

    // Draw state: compacted every frame, capacity is only the worst case.
    const quad = new THREE.PlaneGeometry(1, 1);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = quad.index;
    geometry.setAttribute('position', quad.attributes.position);
    geometry.setAttribute('uv', quad.attributes.uv);
    const dynamic = (array, itemSize) => new THREE.InstancedBufferAttribute(array, itemSize).setUsage(THREE.DynamicDrawUsage);
    this.aPos = dynamic(new Float32Array(capacity * 3), 3);
    this.aColor = dynamic(new Float32Array(capacity * 3), 3);
    this.aDir = dynamic(new Float32Array(capacity * 3), 3);
    this.aSize = dynamic(new Float32Array(capacity), 1);
    this.aAlpha = dynamic(new Float32Array(capacity), 1);
    this.aStretch = dynamic(new Float32Array(capacity), 1);
    this.aSpin = dynamic(new Float32Array(capacity), 1);
    geometry.setAttribute('aPos', this.aPos);
    geometry.setAttribute('aColor', this.aColor);
    geometry.setAttribute('aDir', this.aDir);
    geometry.setAttribute('aSize', this.aSize);
    geometry.setAttribute('aAlpha', this.aAlpha);
    geometry.setAttribute('aStretch', this.aStretch);
    geometry.setAttribute('aSpin', this.aSpin);
    geometry.instanceCount = 0;
    this.quad = quad;

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uSoftness: { value: softness },
        uGain: { value: gain },
        uBillow: { value: billow },
        uTime: { value: 0 },
      },
      vertexShader: PARTICLE_VERT,
      fragmentShader: PARTICLE_FRAG,
      transparent: true,
      depthWrite: false,
      blending,
    });

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
    this.geometry = geometry;
  }

  spawn({
    position,
    velocity = null,
    color = 0xffffff,
    size = 0.2,
    life = 0.6,
    drag = 2.5,
    growth = 0,
    gravity = 0,
    stretch = null,
    spin = null,
  }) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.capacity;
    if (this.life[i] <= 0) this.live += 1;

    const i3 = i * 3;
    this.position[i3] = position.x;
    this.position[i3 + 1] = position.y;
    this.position[i3 + 2] = position.z;
    if (velocity) {
      this.velocity[i3] = velocity.x;
      this.velocity[i3 + 1] = velocity.y;
      this.velocity[i3 + 2] = velocity.z;
    } else {
      this.velocity[i3] = 0;
      this.velocity[i3 + 1] = 0;
      this.velocity[i3 + 2] = 0;
    }
    this.color[i3] = color.r;
    this.color[i3 + 1] = color.g;
    this.color[i3 + 2] = color.b;
    // The streak follows the particle's own line of travel and its speed: a slow
    // ember is a dot, a fast one is a comet. `stretch` overrides it per particle.
    const speed = Math.hypot(this.velocity[i3], this.velocity[i3 + 1], this.velocity[i3 + 2]);
    if (speed > 1e-4) {
      this.dir[i3] = this.velocity[i3] / speed;
      this.dir[i3 + 1] = this.velocity[i3 + 1] / speed;
      this.dir[i3 + 2] = this.velocity[i3 + 2] / speed;
    } else {
      this.dir[i3] = 0;
      this.dir[i3 + 1] = 1;
      this.dir[i3 + 2] = 0;
    }
    this.stretch[i] = stretch === null
      ? this.streaks * Math.min(1.6, Math.max(0.25, speed / 14))
      : Math.max(0, stretch);
    this.spin[i] = spin === null ? Math.random() * 6.2832 : spin;
    this.baseSize[i] = size;
    this.size[i] = size;
    this.alpha[i] = 1;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.growth[i] = growth;
    this.drag[i] = drag;
    this.gravity[i] = gravity;
  }

  update(dt) {
    const { position, velocity, life, alpha, size, baseSize, growth, drag, gravity, maxLife } = this;
    for (let i = 0; i < this.capacity; i += 1) {
      if (life[i] <= 0) continue;
      const i3 = i * 3;
      life[i] -= dt;
      if (life[i] <= 0) {
        life[i] = 0;
        alpha[i] = 0;
        size[i] = 0;
        continue;
      }
      const decay = Math.exp(-drag[i] * dt);
      velocity[i3] *= decay;
      velocity[i3 + 1] = velocity[i3 + 1] * decay + gravity[i] * dt;
      velocity[i3 + 2] *= decay;
      position[i3] += velocity[i3] * dt;
      position[i3 + 1] += velocity[i3 + 1] * dt;
      position[i3 + 2] += velocity[i3 + 2] * dt;

      const t = 1 - life[i] / maxLife[i];
      alpha[i] = (1 - t) * (1 - t);
      size[i] = baseSize[i] * (1 + growth[i] * t);
    }

    // Compact the live ones to the front of the draw buffers: the ring may hold
    // thousands, but only what is alive is uploaded and drawn.
    const pos = this.aPos.array;
    const col = this.aColor.array;
    const dir = this.aDir.array;
    const sizes = this.aSize.array;
    const alphas = this.aAlpha.array;
    const stretches = this.aStretch.array;
    const spins = this.aSpin.array;
    let n = 0;
    for (let i = 0; i < this.capacity; i += 1) {
      if (life[i] <= 0) continue;
      const i3 = i * 3;
      const n3 = n * 3;
      pos[n3] = position[i3];
      pos[n3 + 1] = position[i3 + 1];
      pos[n3 + 2] = position[i3 + 2];
      col[n3] = this.color[i3];
      col[n3 + 1] = this.color[i3 + 1];
      col[n3 + 2] = this.color[i3 + 2];
      dir[n3] = this.dir[i3];
      dir[n3 + 1] = this.dir[i3 + 1];
      dir[n3 + 2] = this.dir[i3 + 2];
      sizes[n] = size[i];
      alphas[n] = alpha[i];
      stretches[n] = this.stretch[i];
      spins[n] = this.spin[i];
      n += 1;
    }
    this.live = n;
    this.clock += dt;
    this.material.uniforms.uTime.value = this.clock;
    this.geometry.instanceCount = n;
    if (n > 0) {
      for (const attr of [this.aPos, this.aColor, this.aDir, this.aSize, this.aAlpha, this.aStretch, this.aSpin]) {
        // Only the live prefix is uploaded. `addUpdateRange` is the current spelling —
        // `updateRange` warns once per attribute per frame from r159 on.
        if (typeof attr.addUpdateRange === 'function') {
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, n * attr.itemSize);
        } else {
          attr.updateRange.offset = 0;
          attr.updateRange.count = n * attr.itemSize;
        }
        attr.needsUpdate = true;
      }
    }
  }

  /** The warm pass needs one draw to compile the program, even with nothing alive. */
  warmStart() {
    this.geometry.instanceCount = 1;
  }

  warmEnd() {
    this.geometry.instanceCount = this.live;
  }

  clear() {
    this.life.fill(0);
    this.alpha.fill(0);
    this.size.fill(0);
    this.live = 0;
    this.geometry.instanceCount = 0;
  }

  dispose() {
    this.mesh.parent?.remove(this.mesh);
    this.geometry.dispose();
    this.quad.dispose();
    this.material.dispose();
  }
}

/* =====================================================================
   Beams
   ===================================================================== */

const BEAM_VERT = /* glsl */ `
  varying vec2 vUv;
  varying float vFacing;

  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    // How square-on this fragment faces the camera: 1 down the middle of the
    // silhouette, 0 at the rim. That is what turns a cylinder into a beam with a
    // hot core instead of a plastic rod.
    vec3 normal = normalize(mat3(modelMatrix) * normal);
    vec3 view = normalize(cameraPosition - world.xyz);
    vFacing = abs(dot(normal, view));
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const BEAM_FRAG = /* glsl */ `
  uniform vec3 uCore;
  uniform vec3 uGlow;
  uniform float uIntensity;
  uniform float uFade;
  uniform float uTime;
  uniform float uPhase;

  varying vec2 vUv;
  varying float vFacing;

  void main() {
    float body = pow(clamp(vFacing, 0.0, 1.0), 1.7);
    // Both ends taper so the bolt has a nose and a tail, not a cut cylinder.
    float ends = smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.78, 1.0, vUv.y));
    // A fast flicker along the bolt: the difference between light and a prop.
    float flicker = 0.82 + 0.18 * sin(vUv.y * 26.0 - uTime * 60.0 + uPhase);

    // Three layers reading as one beam, which is how a turbolaser is built on film:
    // a **razor core** down the axis, an **energy sheath** around it and a
    // **blue-shifted rim** where the lens gives up on the brightness (ADR-0142).
    float core = pow(body, 7.0);
    float sheath = pow(body, 1.6);
    float rim = pow(1.0 - body, 2.0) * body;
    vec3 cool = vec3(0.35, 0.62, 1.0);
    vec3 color = mix(cool * 0.7, uGlow, sheath);
    color = mix(color, uCore, core);

    // Energy does not travel smoothly: a pulse runs down the bolt and striations
    // rotate around it, so the same shot never looks baked.
    float pulse = exp(-pow(fract(vUv.y * 1.15 - uTime * 1.8 + uPhase) - 0.5, 2.0) * 26.0);
    float striation = 0.82 + 0.18 * sin(vUv.x * 24.0 + vUv.y * 14.0 - uTime * 26.0);
    float gain = (0.55 + sheath * 1.5 + core * 3.2 + rim * 0.9 + pulse * 1.6) * striation;

    // Over 1.0 on purpose: the half-float target keeps it, and the bloom pass
    // turns it into glare instead of a clipped white stripe.
    vec3 lit = color * uIntensity * gain * ends * flicker * uFade;
    gl_FragColor = vec4(lit, (body * 0.7 + core) * ends * uFade);
  }
`;

function buildBeam() {
  const geometry = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
  geometry.translate(0, 0.5, 0);

  const uniforms = {
    uCore: { value: new THREE.Color(1, 1, 1) },
    uGlow: { value: new THREE.Color(0xff7a3a) },
    uIntensity: { value: 3.4 },
    uFade: { value: 0 },
    uTime: { value: 0 },
    uPhase: { value: 0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: BEAM_VERT,
    fragmentShader: BEAM_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;

  const flashGeometry = new THREE.SphereGeometry(1, 14, 10);
  const flashMaterial = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const muzzle = new THREE.Mesh(flashGeometry, flashMaterial);
  muzzle.visible = false;
  muzzle.renderOrder = 2;

  const impactMaterial = flashMaterial.clone();
  const impact = new THREE.Mesh(flashGeometry, impactMaterial);
  impact.visible = false;
  impact.renderOrder = 2;

  return {
    active: false,
    mesh,
    material,
    uniforms,
    muzzle,
    muzzleMaterial: flashMaterial,
    impact,
    impactMaterial,
    // The travelling light is borrowed from the rig for the flash's lifetime, not
    // built here: a light of its own per beam would change the scene's light count
    // every time a bolt was fired (ADR-0118).
    slot: null,
    from: new THREE.Vector3(),
    to: new THREE.Vector3(),
    age: 0,
    life: 0.4,
    radius: 0.06,
  };
}

class BeamSystem {
  constructor(scene, lights, worldScale = 1) {
    this.scene = scene;
    this.lights = lights;
    this.worldScale = worldScale;
    this.pool = new Pool(28, () => {
      const beam = buildBeam();
      scene.add(beam.mesh, beam.muzzle, beam.impact);
      return beam;
    });
    this.clock = 0;
  }

  /** The warm pass: one beam built per call, so the cost can be spread (ADR-0118). */
  warmStep() {
    return this.pool.buildOne();
  }

  /** Every object a beam can draw, for the shader compile that follows the builds. */
  warmObjects() {
    const out = [];
    for (const beam of this.pool.items) out.push(beam.mesh, beam.muzzle, beam.impact);
    return out;
  }

  fire({ from, to, color = 0xffa63d, coreColor = 0xffffff, radius = 0.055, duration = 0.4, intensity = 3.4 }) {
    const beam = this.pool.acquire();
    if (!beam) return false;

    beam.active = true;
    beam.age = 0;
    beam.life = Math.max(0.08, duration);
    beam.radius = radius * this.worldScale;
    beam.from.copy(from);
    beam.to.copy(to);

    const direction = new THREE.Vector3().subVectors(to, from);
    const length = Math.max(0.001, direction.length());
    beam.mesh.position.copy(from);
    beam.mesh.quaternion.setFromUnitVectors(UP, direction.normalize());
    beam.mesh.scale.set(radius, length, radius);
    beam.mesh.visible = true;

    beam.uniforms.uGlow.value.set(color);
    beam.uniforms.uCore.value.set(coreColor);
    beam.uniforms.uIntensity.value = intensity;
    beam.uniforms.uPhase.value = Math.random() * TAU;
    beam.uniforms.uFade.value = 0;

    beam.muzzle.position.copy(from);
    beam.muzzle.visible = true;
    beam.muzzleMaterial.color.set(coreColor).multiplyScalar(1.6);
    beam.impact.position.copy(to);
    beam.impact.visible = true;
    beam.impactMaterial.color.set(color).multiplyScalar(1.3);
    // One of the rig's fixed lights, borrowed for the flash: the scene's light
    // count never changes, so no material recompiles (ADR-0118).
    beam.slot = this.lights.take();
    if (beam.slot) {
      beam.slot.light.distance = 42 * this.worldScale;
      beam.slot.light.color.set(color);
      beam.slot.light.position.copy(from);
      beam.slot.light.intensity = 30;
    }
    return true;
  }

  update(dt) {
    this.clock += dt;
    for (const beam of this.pool.items) {
      if (!beam.active) continue;
      beam.age += dt;
      const t = clamp01(beam.age / beam.life);
      if (t >= 1) {
        beam.active = false;
        beam.mesh.visible = false;
        beam.muzzle.visible = false;
        beam.impact.visible = false;
        this.lights.give(beam.slot);
        beam.slot = null;
        this.pool.release(beam);
        continue;
      }

      // Attack fast, decay slow: a bolt appears and is gone, it does not fade in.
      const fade = Math.min(1, t / 0.12) * Math.pow(1 - t, 1.2);
      beam.uniforms.uFade.value = Math.max(0.001, fade);
      beam.uniforms.uTime.value = this.clock;

      // The muzzle flash lives a third of the beam's life and grows as it dies.
      const muzzleT = clamp01(t / 0.34);
      beam.muzzleMaterial.opacity = (1 - muzzleT) * 0.9;
      beam.muzzle.scale.setScalar(beam.radius * (2.4 + muzzleT * 3.6));

      beam.impactMaterial.opacity = (1 - t) * (1 - t) * 0.85;
      beam.impact.scale.setScalar(beam.radius * (1.8 + Math.sqrt(t) * 4.6));

      // The light travels with the bolt instead of sitting at the muzzle.
      if (beam.slot) {
        beam.slot.light.position.lerpVectors(beam.from, beam.to, Math.min(1, t * 2.4));
        beam.slot.light.intensity = 30 * (1 - t) * (1 - t);
      }
    }
  }

  clear() {
    for (const beam of this.pool.items) {
      beam.active = false;
      beam.mesh.visible = false;
      beam.muzzle.visible = false;
      beam.impact.visible = false;
      this.lights.give(beam.slot);
      beam.slot = null;
    }
    this.pool.live = 0;
    this.pool.free = [...this.pool.items];
  }

  dispose() {
    this.clear();
    this.pool.dispose((beam) => {
      this.scene.remove(beam.mesh, beam.muzzle, beam.impact);
      beam.mesh.geometry.dispose();
      beam.material.dispose();
      beam.muzzle.geometry.dispose();
      beam.muzzleMaterial.dispose();
      beam.impactMaterial.dispose();
    });
  }
}

/* =====================================================================
   Torpedo
   ===================================================================== */

const PLASMA_VERT = /* glsl */ `
  ${GLSL_SIMPLEX}

  uniform float uTime;
  uniform float uPulse;

  varying vec3 vNormalView;
  varying float vNoise;

  void main() {
    // Two octaves of simplex push the surface in and out: the ball boils instead
    // of rotating, which is what a plasma warhead should do.
    float big = snoise(normal * 2.1 + vec3(0.0, 0.0, uTime * 2.6));
    float fine = snoise(normal * 5.4 - vec3(uTime * 2.0, 0.0, uTime * 1.4));
    float displacement = 1.0 + (big * 0.15 + fine * 0.06) * uPulse;

    vec3 displaced = position * displacement;
    vNoise = big * 0.5 + 0.5;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const PLASMA_FRAG = /* glsl */ `
  uniform vec3 uHot;
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uTime;

  varying vec3 vNormalView;
  varying float vNoise;

  void main() {
    // Rim-weighted: the silhouette burns hottest, the middle is the core colour.
    float rim = pow(1.0 - abs(dot(normalize(vNormalView), vec3(0.0, 0.0, 1.0))), 1.8);
    vec3 color = mix(uColor, uHot, smoothstep(0.2, 0.85, vNoise));
    color = mix(color, uHot, rim * 0.75);
    float pulse = 0.9 + 0.1 * sin(uTime * 26.0);
    gl_FragColor = vec4(color * uIntensity * pulse, 1.0);
  }
`;

const FLARE_VERT = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const TORPEDO_FLARE_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  uniform float uSeed;

  varying vec2 vUv;

  void main() {
    vec2 p = vUv - 0.5;
    float d = length(p) * 2.0;
    if (d > 1.0) discard;
    // Core, halo, and the two anamorphic streaks a bright point throws across a
    // lens. All analytic — a flare texture would be one more file to ship.
    float core = exp(-d * d * 30.0) * 2.2;
    float halo = exp(-d * 3.4) * 0.5;
    float streakV = exp(-abs(p.x) * 120.0) * exp(-abs(p.y) * 3.0) * 0.7;
    float streakH = exp(-abs(p.y) * 120.0) * exp(-abs(p.x) * 3.0) * 0.7;
    float ghost = exp(-pow(d - 0.42, 2.0) * 260.0) * 0.35;
    float amount = (core + halo + streakV + streakH + ghost) * uIntensity;
    gl_FragColor = vec4(uColor * amount, min(1.0, amount));
  }
`;

const RIBBON_VERT = /* glsl */ `
  attribute float aAlpha;

  varying float vAlpha;

  void main() {
    vAlpha = aAlpha;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const RIBBON_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;

  varying float vAlpha;

  void main() {
    gl_FragColor = vec4(uColor * uIntensity * vAlpha, vAlpha);
  }
`;

const RIBBON_SAMPLES = 26;

function buildTorpedo() {
  const group = new THREE.Group();
  group.visible = false;

  const bodyUniforms = {
    uTime: { value: 0 },
    uPulse: { value: 1 },
    uHot: { value: new THREE.Color(0xfff8e6) },
    uColor: { value: new THREE.Color(0xff8a2b) },
    uIntensity: { value: 2.8 },
  };
  const bodyMaterial = new THREE.ShaderMaterial({
    uniforms: bodyUniforms,
    vertexShader: PLASMA_VERT,
    fragmentShader: PLASMA_FRAG,
  });
  const body = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), bodyMaterial);
  body.renderOrder = 2;
  group.add(body);

  const flareUniforms = {
    uColor: { value: new THREE.Color(0xffffff) },
    uIntensity: { value: 1.2 },
    uSeed: { value: Math.random() },
  };
  const flareMaterial = new THREE.ShaderMaterial({
    uniforms: flareUniforms,
    vertexShader: FLARE_VERT,
    fragmentShader: TORPEDO_FLARE_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });
  const flare = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), flareMaterial);
  flare.renderOrder = 4;
  group.add(flare);

  // The ribbon: two vertices per sample, rebuilt from the head's own path.
  const ribbonPositions = new Float32Array(RIBBON_SAMPLES * 2 * 3);
  const ribbonAlpha = new Float32Array(RIBBON_SAMPLES * 2);
  const indices = [];
  for (let i = 0; i < RIBBON_SAMPLES - 1; i += 1) {
    const a = i * 2;
    indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
  }
  const ribbonGeometry = new THREE.BufferGeometry();
  ribbonGeometry.setAttribute('position', new THREE.BufferAttribute(ribbonPositions, 3));
  ribbonGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(ribbonAlpha, 1));
  ribbonGeometry.setIndex(indices);
  const ribbonUniforms = {
    uColor: { value: new THREE.Color(0xffa04a) },
    uIntensity: { value: 1.8 },
  };
  const ribbonMaterial = new THREE.ShaderMaterial({
    uniforms: ribbonUniforms,
    vertexShader: RIBBON_VERT,
    fragmentShader: RIBBON_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const ribbon = new THREE.Mesh(ribbonGeometry, ribbonMaterial);
  ribbon.frustumCulled = false;
  ribbon.renderOrder = 2;
  group.add(ribbon);

  return {
    active: false,
    group,
    body,
    bodyMaterial,
    bodyUniforms,
    flare,
    flareMaterial,
    flareUniforms,
    ribbon,
    ribbonGeometry,
    ribbonMaterial,
    ribbonUniforms,
    ribbonPositions,
    ribbonAlpha,
    history: Array.from({ length: RIBBON_SAMPLES }, () => new THREE.Vector3()),
    slot: null,
    position: new THREE.Vector3(),
    velocity: new THREE.Vector3(),
    target: new THREE.Vector3(),
    homing: null,
    age: 0,
    life: 1,
    radius: 0.24,
    speed: 1,
    onArrive: null,
    trailTimer: 0,
  };
}

class TorpedoSystem {
  constructor(scene, particles, lights, worldScale = 1) {
    this.scene = scene;
    this.particles = particles;
    this.lights = lights;
    this.worldScale = worldScale;
    this.pool = new Pool(10, () => {
      const torpedo = buildTorpedo();
      scene.add(torpedo.group);
      return torpedo;
    });
    this.clock = 0;
    this.camera = null;
  }

  setCamera(camera) {
    this.camera = camera;
  }

  /** The warm pass: one torpedo built per call (ADR-0118). */
  warmStep() {
    return this.pool.buildOne();
  }

  /** Every object a torpedo can draw, for the shader compile that follows. */
  warmObjects() {
    return this.pool.items.map((torpedo) => torpedo.group);
  }

  /**
   * `to` may be a snapshot Vector3, or a function returning the live target: a
   * function makes the warhead home, bending its path instead of teleporting.
   */
  launch({ from, to, color = 0xff8a2b, hot = 0xfff8e6, radius = 0.24, duration = 0.95, speed = 1, onArrive = null }) {
    const torpedo = this.pool.acquire();
    if (!torpedo) return false;

    torpedo.active = true;
    torpedo.age = 0;
    torpedo.life = Math.max(0.15, duration);
    torpedo.radius = radius * this.worldScale;
    torpedo.speed = speed;
    torpedo.onArrive = onArrive;
    torpedo.trailTimer = 0;
    torpedo.homing = typeof to === 'function' ? to : null;
    torpedo.target.copy(typeof to === 'function' ? to() : to);
    torpedo.position.copy(from);

    const direction = new THREE.Vector3().subVectors(torpedo.target, from);
    const distance = Math.max(0.001, direction.length());
    direction.normalize();
    torpedo.velocity.copy(direction).multiplyScalar(distance / torpedo.life);

    torpedo.group.visible = true;
    torpedo.group.position.copy(from);
    torpedo.group.scale.setScalar(radius);
    torpedo.bodyUniforms.uColor.value.set(color);
    torpedo.bodyUniforms.uHot.value.set(hot);
    torpedo.flareUniforms.uColor.value.set(hot);
    torpedo.ribbonUniforms.uColor.value.set(color);
    torpedo.slot = this.lights.take();
    if (torpedo.slot) {
      torpedo.slot.light.distance = 26 * this.worldScale;
      torpedo.slot.light.color.set(color);
      torpedo.slot.light.position.copy(from);
      torpedo.slot.light.intensity = 22;
    }

    for (const point of torpedo.history) point.copy(from);
    return true;
  }

  update(dt) {
    this.clock += dt;
    for (const torpedo of this.pool.items) {
      if (!torpedo.active) continue;
      torpedo.age += dt;

      if (torpedo.homing) torpedo.target.copy(torpedo.homing());

      // Homing: turn the velocity toward the target by a limited rate, so the
      // path is a curve with a radius, not a corner.
      const toTarget = new THREE.Vector3().subVectors(torpedo.target, torpedo.position);
      const distance = toTarget.length();
      if (distance > 0.001) {
        toTarget.normalize();
        const speed = torpedo.velocity.length();
        const heading = torpedo.velocity.clone().normalize();
        const maxTurn = 3.2 * dt;
        const angle = heading.angleTo(toTarget);
        if (angle > 1e-4) {
          const axis = new THREE.Vector3().crossVectors(heading, toTarget);
          if (axis.lengthSq() > 1e-8) {
            axis.normalize();
            heading.applyAxisAngle(axis, Math.min(angle, maxTurn));
          }
        }
        torpedo.velocity.copy(heading).multiplyScalar(speed);
      }

      torpedo.position.addScaledVector(torpedo.velocity, dt);
      torpedo.group.position.copy(torpedo.position);
      torpedo.bodyUniforms.uTime.value = this.clock;
      torpedo.bodyUniforms.uPulse.value = 1;
      torpedo.flareUniforms.uIntensity.value = 1.1 + Math.sin(this.clock * 22) * 0.25;
      // Flare and ribbon billboard onto the camera.
      if (this.camera) {
        torpedo.flare.quaternion.copy(this.camera.quaternion);
        torpedo.flare.scale.setScalar(torpedo.radius * 16);
      }

      this.updateRibbon(torpedo);
      if (torpedo.slot) torpedo.slot.light.position.copy(torpedo.position);

      // Spark trail: two embers a frame, thrown backwards and dragged to a stop.
      torpedo.trailTimer += dt;
      while (torpedo.trailTimer > 0.012) {
        torpedo.trailTimer -= 0.012;
        const back = torpedo.velocity.clone().normalize().multiplyScalar(-1);
        const jitter = new THREE.Vector3(
          (Math.random() - 0.5) * 1.6,
          (Math.random() - 0.5) * 1.6,
          (Math.random() - 0.5) * 1.6,
        );
        this.particles.spawn({
          position: torpedo.position,
          velocity: back.multiplyScalar((6 + Math.random() * 6) * this.worldScale).add(jitter.multiplyScalar(this.worldScale)),
          color: new THREE.Color(0xffb066),
          size: torpedo.radius * (5 + Math.random() * 6),
          life: 0.35 + Math.random() * 0.4,
          drag: 3.2,
          growth: -0.4,
        });
      }

      // Measured after the move: a fast warhead must not sail through its target
      // and detonate a frame later at the far side of it.
      const arrival = torpedo.position.distanceTo(torpedo.target);
      const arrived = arrival <= torpedo.radius * 3 || torpedo.age >= torpedo.life;
      if (arrived) {
        torpedo.active = false;
        torpedo.group.visible = false;
        this.lights.give(torpedo.slot);
        torpedo.slot = null;
        this.pool.release(torpedo);
        torpedo.onArrive?.();
      }
    }
  }

  /**
   * The streak behind the warhead: the last N positions of the head, each one
   * turned into a pair of vertices offset across the view, so the ribbon faces
   * the lens however the torpedo banks.
   */
  updateRibbon(torpedo) {
    const { history, ribbonPositions, ribbonAlpha } = torpedo;
    // Shift the history back one slot and drop the current position in front.
    for (let i = history.length - 1; i > 0; i -= 1) history[i].copy(history[i - 1]);
    history[0].copy(torpedo.position);

    const view = new THREE.Vector3();
    if (this.camera) this.camera.getWorldPosition(view);
    const tangent = new THREE.Vector3();
    const side = new THREE.Vector3();

    for (let i = 0; i < history.length; i += 1) {
      const point = history[i];
      const next = history[Math.min(i + 1, history.length - 1)];
      const prev = history[Math.max(i - 1, 0)];
      tangent.subVectors(prev, next);
      if (tangent.lengthSq() < 1e-8) tangent.set(0, 0, 1);
      side.subVectors(point, view).cross(tangent).normalize();
      // Wide at the head, a point at the tail.
      const width = torpedo.radius * 2.6 * (1 - i / history.length);
      const a = i * 6;
      ribbonPositions[a] = point.x + side.x * width;
      ribbonPositions[a + 1] = point.y + side.y * width;
      ribbonPositions[a + 2] = point.z + side.z * width;
      ribbonPositions[a + 3] = point.x - side.x * width;
      ribbonPositions[a + 4] = point.y - side.y * width;
      ribbonPositions[a + 5] = point.z - side.z * width;
      const alpha = (1 - i / history.length) ** 1.6;
      ribbonAlpha[i * 2] = alpha;
      ribbonAlpha[i * 2 + 1] = alpha;
    }
    torpedo.ribbonGeometry.attributes.position.needsUpdate = true;
    torpedo.ribbonGeometry.attributes.aAlpha.needsUpdate = true;
  }

  clear() {
    for (const torpedo of this.pool.items) {
      torpedo.active = false;
      torpedo.group.visible = false;
      this.lights.give(torpedo.slot);
      torpedo.slot = null;
      torpedo.onArrive = null;
    }
    this.pool.live = 0;
    this.pool.free = [...this.pool.items];
  }

  dispose() {
    this.clear();
    this.pool.dispose((torpedo) => {
      this.scene.remove(torpedo.group);
      torpedo.body.geometry.dispose();
      torpedo.bodyMaterial.dispose();
      torpedo.flare.geometry.dispose();
      torpedo.flareMaterial.dispose();
      torpedo.ribbonGeometry.dispose();
      torpedo.ribbonMaterial.dispose();
    });
  }
}

/* =====================================================================
   Shields — one ellipsoid per hull, invisible until something hits it
   ===================================================================== */

const SHIELD_VERT = /* glsl */ `
  varying vec3 vObject;
  varying vec3 vNormalView;
  varying vec3 vView;

  void main() {
    vObject = normalize(position);
    vec4 viewPosition = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vView = normalize(-viewPosition.xyz);
    gl_Position = projectionMatrix * viewPosition;
  }
`;

const SHIELD_FRAG = /* glsl */ `
  ${GLSL_FBM}
  ${GLSL_HEX}

  uniform float uTime;
  uniform float uAge;
  uniform float uDuration;
  uniform float uOpacity;
  uniform float uBreach;
  uniform float uShimmer;
  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform vec3 uHit;
  uniform vec3 uNormal;

  varying vec3 vObject;
  varying vec3 vNormalView;
  varying vec3 vView;

  void main() {
    vec3 p = normalize(vObject);
    vec3 normal = normalize(vNormalView);
    // Fresnel, the classic bubble edge. Grazing angles glow, the middle stays clear.
    float fresnel = pow(1.0 - abs(dot(normal, normalize(vView))), 2.6);

    // The angle between this fragment and the point that was hit. The glow and the
    // honeycomb ride on it, so the shield is lit where it was struck and nowhere
    // else — a full bubble on every hit would read as a light switch.
    float angle = acos(clamp(dot(p, normalize(uHit)), -1.0, 1.0));
    float local = exp(-angle * 4.4);
    // The surface normal a bolt reports tilts the lobe slightly off the radial
    // direction on an ellipsoid, so a glancing hit leans the same way the shot did.
    vec3 normalDir = normalize(uNormal);
    float tilt = 1.0 + 0.18 * (dot(p, normalDir) - dot(normalize(uHit), normalDir));
    local *= clamp(tilt, 0.7, 1.2);

    // Honeycomb: pick the projection that faces the lens most squarely, so the
    // cells stay hexagons instead of smearing at the poles.
    vec3 weight = pow(abs(p), vec3(4.0));
    weight /= max(0.0001, weight.x + weight.y + weight.z);
    float cells = weight.x * hexCell(p.zy * 7.0).z
                + weight.y * hexCell(p.xz * 7.0).z
                + weight.z * hexCell(p.xy * 7.0).z;

    // The wavefront: a band travelling away from the impact, losing energy.
    float front = uAge * 6.4;
    float band = exp(-pow((angle - front) * 5.0, 2.0)) * exp(-uAge * 2.2);

    float impact = local * (0.55 + 0.45 * sin(uTime * 44.0));
    float grid = cells * local * 1.8;

    // A shell that is only the impact lobe reads as a light switch. The shimmer is a
    // faint interference pattern over the **rest** of the bubble while it is lit —
    // brighter at the rim, drifting on its own clock — so the eye sees a surface the
    // hit is spreading across rather than a spot that appeared (ADR-0138).
    float idle = uShimmer * (0.35 + 0.65 * fresnel) * (0.55 + 0.45 * sin(uTime * 1.7 + cells * 9.0));
    idle *= 1.0 - smoothstep(0.0, 0.45, uAge / max(0.001, uDuration));

    // Breach: the whole mesh lights up with electricity at once — a wash over every
    // cell, filaments crawling across it, snapping on and off — then it collapses
    // with the shield itself.
    float flicker = 0.35 + 0.65 * hash21(vec2(floor(uTime * 40.0), 7.0));
    float filaments = smoothstep(0.40, 0.70, fbm(p.xy * 6.0 + vec2(uTime * 2.6, -uTime * 1.9)));
    filaments = max(filaments, smoothstep(0.44, 0.74, fbm(p.zy * 8.0 - vec2(uTime * 3.1, uTime * 1.3))));
    filaments = max(filaments, smoothstep(0.46, 0.78, fbm(p.xz * 11.0 + vec2(-uTime * 2.2, uTime * 2.8))));
    float collapse = 1.0 - smoothstep(0.35, 1.0, uAge / max(0.001, uDuration));
    float wash = 0.1 + fresnel * 0.5 + cells * 0.24;
    float arc = uBreach * collapse * flicker * (filaments * 1.5 + wash);

    float alpha = uOpacity * (impact * 1.35 + band * 1.5 + grid + fresnel * local * 0.85);
    alpha += arc;
    alpha += idle * uOpacity * 0.6;

    vec3 color = mix(uColor, uHot, clamp(band * 0.9 + grid * 0.35 + arc, 0.0, 1.0));
    vec3 lit = color * (1.0 + band * 1.4 + arc * 1.1 + idle * 0.8);

    if (alpha < 0.003) discard;
    gl_FragColor = vec4(lit, min(1.0, alpha));
  }
`;

function buildShell() {
  const geometry = new THREE.SphereGeometry(1, 64, 44);
  const uniforms = {
    uTime: { value: 0 },
    uAge: { value: 0 },
    uDuration: { value: 0.8 },
    uOpacity: { value: 0 },
    uBreach: { value: 0 },
    uShimmer: { value: COMBAT_FX.shimmer },
    uColor: { value: new THREE.Color(0x6fd2ff) },
    uHot: { value: new THREE.Color(0xeaf9ff) },
    uHit: { value: new THREE.Vector3(0, 0, 1) },
    uNormal: { value: new THREE.Vector3(0, 0, 1) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: SHIELD_VERT,
    fragmentShader: SHIELD_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.FrontSide,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return { mesh, material, uniforms, geometry };
}

class ShieldSystem {
  constructor(scene, { shimmer = COMBAT_FX.shimmer } = {}) {
    this.scene = scene;
    this.shells = new Map();
    this.clock = 0;
    this.shimmer = shimmer;
  }

  /**
   * The warm pass: build a hull's shell now, so the first bolt that reaches it is
   * a uniform change instead of a geometry build and a shader compile — measured
   * at **110.6 ms** of one frame before this existed (ADR-0118).
   */
  warmShell(handle) {
    return this.shellFor(handle) !== null;
  }

  /** Every shell built so far, for the shader compile that follows the builds. */
  warmObjects() {
    return [...this.shells.values()].map((shell) => shell.mesh);
  }

  /**
   * One shell per hull, sized from the hull's own bounding box and parented to
   * nothing — it is placed from the hull's world transform every frame, so a
   * flying ship carries its shield with it without inheriting the model's scale.
   */
  shellFor(handle) {
    if (!handle?.group) return null;
    const key = handle.group.uuid;
    let shell = this.shells.get(key);
    if (shell) return shell;

    const built = buildShell();
    const box = new THREE.Box3().setFromObject(handle.group);
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    const worldPosition = handle.group.getWorldPosition(new THREE.Vector3());
    const worldQuaternion = handle.group.getWorldQuaternion(new THREE.Quaternion());

    shell = {
      ...built,
      handle,
      age: 0,
      duration: 0.8,
      active: false,
      // The collision layer publishes the shield ellipsoid on the handle, so the
      // ripple lands on the same surface a bolt stops at. Older duel paths have
      // no flight collision rig, so they keep the hull-fitted default.
      half: handle.shieldHalf
        ? new THREE.Vector3().copy(handle.shieldHalf)
        : size.clone().multiplyScalar(0.55).max(new THREE.Vector3(1, 0.8, 1)),
      offset: centre.clone().sub(worldPosition).applyQuaternion(worldQuaternion.clone().invert()),
      worldPosition: new THREE.Vector3(),
      worldQuaternion: new THREE.Quaternion(),
      placement: new THREE.Vector3(),
    };
    built.mesh.scale.copy(shell.half);
    this.scene.add(built.mesh);
    this.shells.set(key, shell);
    return shell;
  }

  sync(shell) {
    const group = shell.handle.group;
    group.getWorldPosition(shell.worldPosition);
    group.getWorldQuaternion(shell.worldQuaternion);
    shell.mesh.position.copy(shell.worldPosition).add(shell.placement.copy(shell.offset).applyQuaternion(shell.worldQuaternion));
    shell.mesh.quaternion.copy(shell.worldQuaternion);
    shell.mesh.updateMatrixWorld(true);
  }

  /** A hit: ripple from `point`, honeycomb, fresnel — gone in `duration`. */
  hit(handle, { point = null, normal = null, color = 0x6fd2ff, hot = 0xeaf9ff, duration = 0.8 } = {}) {
    const shell = this.shellFor(handle);
    if (!shell) return;
    this.sync(shell);
    shell.active = true;
    shell.age = 0;
    shell.duration = duration;
    shell.mesh.visible = true;
    shell.uniforms.uDuration.value = duration;
    shell.uniforms.uColor.value.set(color);
    shell.uniforms.uHot.value.set(hot);
    shell.uniforms.uBreach.value = 0;
    shell.uniforms.uHit.value.copy(this.localDirection(shell, point));
    shell.uniforms.uNormal.value.copy(this.localNormal(shell, normal));
  }

  /** The face gave out: electric filaments across the whole shell, then collapse. */
  breach(handle, { color = 0x9ad9ff, hot = 0xffffff, duration = 1.1, point = null, normal = null } = {}) {
    const shell = this.shellFor(handle);
    if (!shell) return;
    this.sync(shell);
    shell.active = true;
    shell.age = 0;
    shell.duration = duration;
    shell.mesh.visible = true;
    shell.uniforms.uDuration.value = duration;
    shell.uniforms.uColor.value.set(color);
    shell.uniforms.uHot.value.set(hot);
    shell.uniforms.uBreach.value = 1;
    shell.uniforms.uHit.value.copy(this.localDirection(shell, point));
    shell.uniforms.uNormal.value.copy(this.localNormal(shell, normal));
  }

  /** A world point as a direction on the unit shell, which is what the shader wants. */
  localDirection(shell, point) {
    const out = new THREE.Vector3(0, 0, 1);
    if (!point) return out;
    const local = shell.mesh.worldToLocal(point.clone());
    if (local.lengthSq() < 1e-8) return out;
    return local.normalize();
  }

  /** A world surface normal in the shell's own frame (inverse normal matrix). */
  localNormal(shell, normal) {
    const out = new THREE.Vector3(0, 0, 1);
    if (!normal) return out;
    const inverse = new THREE.Matrix3().getNormalMatrix(shell.mesh.matrixWorld).invert();
    return normal.clone().applyMatrix3(inverse).normalize();
  }

  update(dt) {
    this.clock += dt;
    for (const shell of this.shells.values()) {
      if (!shell.active) continue;
      shell.age += dt;
      const t = clamp01(shell.age / shell.duration);
      if (t >= 1) {
        shell.active = false;
        shell.mesh.visible = false;
        continue;
      }
      this.sync(shell);
      shell.uniforms.uTime.value = this.clock;
      shell.uniforms.uAge.value = shell.age;
      // The 0.8 s fade the effect is specified with: quick to full, slow to gone.
      shell.uniforms.uOpacity.value = Math.min(1, t / 0.08) * Math.pow(1 - t, 1.5);
    }
  }

  forget(handle) {
    const key = handle?.group?.uuid;
    if (!key) return;
    const shell = this.shells.get(key);
    if (!shell) return;
    this.scene.remove(shell.mesh);
    shell.geometry.dispose();
    shell.material.dispose();
    this.shells.delete(key);
  }

  clear() {
    for (const shell of this.shells.values()) {
      shell.active = false;
      shell.mesh.visible = false;
    }
  }

  dispose() {
    for (const shell of this.shells.values()) {
      this.scene.remove(shell.mesh);
      shell.geometry.dispose();
      shell.material.dispose();
    }
    this.shells.clear();
  }
}

/* =====================================================================
   Explosions — four layers on one clock
   ===================================================================== */

const RING_VERT = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const WAVE_VERT = /* glsl */ `
  ${GLSL_SIMPLEX}

  uniform float uTime;
  uniform float uProgress;

  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vDir;
  varying float vNoise;

  void main() {
    // The wave is a **shell**, not a billboard: a unit sphere is displaced by noise
    // so its silhouette is a torn 3D front rather than a perfect circle.
    vec3 direction = normalize(position);
    float big = snoise(direction * 2.3 + vec3(uTime * 0.5, uProgress * 1.7, 0.0));
    float fine = snoise(direction * 6.1 - vec3(uTime * 0.8, 0.0, uProgress * 1.3));
    float displacement = 1.0 + (big * 0.13 + fine * 0.05) * (0.5 + uProgress);
    vNoise = big * 0.5 + 0.5;
    vDir = direction;
    // A sphere's normal is its own direction; taking it analytically keeps the
    // displaced shell smooth instead of faceted.
    vNormalView = normalize(normalMatrix * direction);
    vec4 mv = modelViewMatrix * vec4(direction * displacement, 1.0);
    vViewDir = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const WAVE_FRAG = /* glsl */ `
  ${GLSL_SIMPLEX}

  uniform vec3 uColor;
  uniform vec3 uHot;
  uniform float uOpacity;
  uniform float uIntensity;
  uniform float uTime;
  uniform float uProgress;

  varying vec3 vNormalView;
  varying vec3 vViewDir;
  varying vec3 vDir;
  varying float vNoise;

  void main() {
    float facing = clamp(abs(dot(normalize(vNormalView), normalize(vViewDir))), 0.0, 1.0);
    float rim = 1.0 - facing;
    // The front is the **silhouette itself**: a razor-thin shell with almost no body,
    // because a sphere filled with gradient reads as a lens over the frame, which is
    // the same failure the flat disc had. A thin torn edge reads as a wave in space.
    float edge = pow(rim, 14.0) * 1.5;
    // A faint inner contour, so the volume is felt without the shell being painted in:
    // a wide band here reads as a filled bubble on screen even though it is a sphere.
    float inner = exp(-pow((rim - 0.5) * 13.0, 2.0)) * 0.05;
    // Shredded in the fragment, not only at the vertices: a smooth per-vertex band
    // still draws a clean circle at this size, and a clean circle is exactly the
    // primitive the owner rejected. Two octaves of 3D noise cut gaps in the front.
    float shred = snoise(vDir * 5.2 + vec3(0.0, uProgress * 3.4, uTime * 0.6)) * 0.5 + 0.5;
    float fibre = snoise(vDir * 13.0 - vec3(uProgress * 5.0)) * 0.5 + 0.5;
    float tear = smoothstep(0.16, 0.58, shred * 0.7 + fibre * 0.45);
    float band = (edge + inner) * (0.15 + 1.0 * tear);
    float alpha = band * uOpacity * uIntensity;
    if (alpha < 0.004) discard;
    vec3 color = mix(uColor, uHot, clamp(edge * 0.9 + shred * 0.2, 0.0, 1.0));
    gl_FragColor = vec4(color * alpha * 1.4, alpha);
  }
`;

const FIRE_VERT = /* glsl */ `
  ${GLSL_SIMPLEX}

  uniform float uTime;
  uniform float uTurbulence;
  uniform float uProgress;
  uniform float uSeed;

  varying float vNoise;
  varying vec3 vNormalView;
  varying vec3 vLocal;

  void main() {
    // Two octaves of noise along the normal: the ball churns as it grows, and the
    // churn increases with age, so the last frame is ragged smoke, not a sphere.
    // The seed is what lets one explosion wear two shells that do not move together
    // (ADR-0138).
    float big = snoise(normal * 1.7 + vec3(uSeed, uTime * 0.8, uSeed * 0.7));
    float small = snoise(normal * 4.6 - vec3(uTime * 1.3, uSeed * 1.3, 0.0));
    // Gentle: the shell's silhouette is torn by the fragment's noise, not by the
    // geometry. Big vertex displacement on a coarse sphere reads as crumpled paper.
    float displacement = 1.0 + (big * 0.13 + small * 0.05) * uTurbulence;
    vec3 displaced = position * displacement;
    vNoise = big * 0.5 + 0.5;
    vLocal = displaced;
    // The ball is a displaced **unit sphere**, so its normal is its own position —
    // taken analytically, the surface is smooth at every subdivision. Reading the
    // geometry's normals made a faceted shell of it (ADR-0138).
    vNormalView = normalize(normalMatrix * normalize(position));
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const FIRE_FRAG = /* glsl */ `
  ${GLSL_SIMPLEX}

  uniform vec3 uHot;
  uniform vec3 uWarm;
  uniform vec3 uCold;
  uniform float uHeat;
  uniform float uOpacity;
  uniform float uProgress;
  uniform float uTime;
  uniform float uSeed;

  varying float vNoise;
  varying vec3 vNormalView;
  varying vec3 vLocal;

  /*
    A blackbody ramp in linear light: soot, dull red, orange, straw, white-hot. One
    function, so every blast cools through the same physics as a real fire instead of
    through a two-stop mix of orange and white.
  */
  vec3 blackbody(float t) {
    vec3 white = vec3(1.55, 1.42, 1.2);
    vec3 straw = vec3(1.18, 0.72, 0.28);
    vec3 orange = vec3(0.86, 0.23, 0.045);
    vec3 ember = vec3(0.3, 0.055, 0.012);
    vec3 soot = vec3(0.05, 0.038, 0.032);
    vec3 c = mix(ember, orange, smoothstep(0.0, 0.45, t));
    c = mix(c, straw, smoothstep(0.45, 0.8, t));
    c = mix(c, white, smoothstep(0.8, 1.0, t));
    return mix(soot, c, smoothstep(0.02, 0.2, t));
  }

  void main() {
    vec3 p = normalize(vLocal);
    /*
      **Domain warp.** The noise field is displaced by another noise before it is
      sampled, and that is the whole difference between gas that billows and a
      mottled sphere. Four taps: two for the warp, two for the structure. The ball is
      the largest surface an explosion draws, so this is the effect's per-fragment
      cost and it does not go higher (ADR-0142's budget).
    */
    float w1 = snoise(p * 1.15 + vec3(uSeed, uTime * 0.25, 0.0));
    float w2 = snoise(p * 1.15 + vec3(7.7, uTime * 0.21, uSeed));
    vec3 q = p + vec3(w1, w2, (w1 - w2) * 0.5) * 1.35;
    float billow = snoise(q * 1.65 + vec3(0.0, uTime * 0.3, 0.0)) * 0.5 + 0.5;
    float grain = snoise(q * 4.6 - vec3(uTime * 0.55, uSeed, 0.0)) * 0.5 + 0.5;

    /*
      The ball is a volume seen through its own thickness: dense in the middle, a
      thin shell at the rim, and the rim is where it cools first.
    */
    float rim = pow(1.0 - abs(dot(normalize(vNormalView), vec3(0.0, 0.0, 1.0))), 1.35);
    float thick = pow(1.0 - rim, 1.15);

    /*
      Temperature: hottest at the heart of the thickest part, dropping with age and
      torn down by the billows, so the fire has hot veins and dark pockets in it. Only
      the very core of a fresh blast reaches the white end of the ramp — a ball that is
      white all over is a lamp, not an explosion (measured against the first cut, which
      blew the whole disc out).
    */
    float heat = uHeat * (0.55 + 0.55 * thick) - billow * 0.25 - grain * 0.08;
    heat = clamp(heat, 0.0, 1.0);
    vec3 color = blackbody(heat);
    // The caller's palette still shows: a shot's own colour bleeds into the ramp, so
    // a plasma blast is not the same orange as a hull's death.
    color = mix(color, mix(uWarm, uHot, heat) * (0.35 + heat * 0.7), 0.16);

    /*
      Soot: the same gas once it is too cool to glow. It darkens what the fire leaves
      behind instead of vanishing, and it is what makes the last third of a blast read
      as smoke rather than as a fading light.
    */
    float soot = smoothstep(0.34, 0.0, heat) * (0.45 + billow * 0.7);
    color = mix(color, uCold, clamp(soot * 0.9, 0.0, 0.92));

    /*
      The silhouette is the noise, not the sphere: alpha falls off where the billows
      thin out, so the edge is ragged at every frame instead of a circle.
    */
    float body = thick * (0.55 + 0.75 * billow) + grain * 0.2;
    // Never fully opaque: the eye must read gas with hot veins in it, not an orange
    // surface with a lighting model on it.
    float alpha = uOpacity * clamp(body, 0.0, 1.0) * (0.55 + 0.5 * heat + 0.35 * soot) * (0.55 + 0.45 * billow);
    if (alpha < 0.004) discard;
    // Light is carried by heat alone, and soot sits in front of it. The core is pushed
    // past 1.0 on purpose: the arena's bloom is what turns that into a lit blast rather
    // than a pasted-on orange disc (measured: the first cut read as flat salmon).
    vec3 emitting = color * (0.55 + 1.9 * heat) * (1.0 - soot * 0.8);
    gl_FragColor = vec4(emitting, min(1.0, alpha));
  }
`;

const FLASH_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;

  varying vec2 vUv;

  void main() {
    vec2 p = vUv - 0.5;
    float d = length(p) * 2.0;
    if (d > 1.0) discard;
    // A flash is a *bloom*, not a disc: a small very hot core inside a wide warm
    // halo, with the halo carrying most of the area so the edge never reads as a
    // circle (ADR-0142).
    float core = exp(-d * d * 40.0);
    float halo = exp(-d * 2.2) * 0.55;
    float alpha = (core + halo) * uOpacity;
    gl_FragColor = vec4(uColor * (0.55 + core * 1.6), alpha * 0.85);
  }
`;

/* An anamorphic flare: the lens artefact a bright light makes on a film camera. One
   quad, additive and depth-test-free, that always faces the lens — a horizontal blue
   streak, a short vertical one, a hot core and three ghosts along the same axis. It is
   what turns a bright disc into a *photographed* bright disc, and it costs one draw
   (ADR-0142). */
const LENS_FLARE_FRAG = /* glsl */ `
  uniform vec3 uHot;
  uniform vec3 uStreak;
  uniform float uOpacity;

  varying vec2 vUv;

  void main() {
    vec2 p = vUv * 2.0 - 1.0;
    float d2 = dot(p, p);
    if (d2 > 1.0) discard;
    float core = exp(-d2 * 26.0);
    // The streak is the widest part of the artefact and the reason it reads as a lens
    // rather than as a glow: horizontal, with a hard falloff across it.
    float streak = exp(-abs(p.y) * 110.0) * exp(-abs(p.x) * 2.2);
    float vertical = exp(-abs(p.x) * 140.0) * exp(-abs(p.y) * 7.0) * 0.28;
    float ghosts = 0.0;
    ghosts += exp(-length((p - vec2(-0.62, 0.0)) * vec2(7.0, 11.0)) * 4.0) * 0.55;
    ghosts += exp(-length((p - vec2(0.46, 0.0)) * vec2(9.0, 14.0)) * 4.0) * 0.38;
    ghosts += exp(-length((p - vec2(0.82, 0.0)) * vec2(12.0, 18.0)) * 4.0) * 0.24;
    float alpha = (core * 1.4 + streak * 1.1 + vertical + ghosts) * uOpacity;
    if (alpha < 0.003) discard;
    vec3 color = mix(uStreak, uHot, clamp(core * 1.6 + streak * 0.5, 0.0, 1.0));
    gl_FragColor = vec4(color * alpha * 1.9, alpha);
  }
`;

function buildBlastFlare() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uHot: { value: new THREE.Color(0xfff4e2) },
      uStreak: { value: new THREE.Color(0x74a8ff) },
      uOpacity: { value: 0 },
    },
    vertexShader: RING_VERT,
    fragmentShader: LENS_FLARE_FRAG,
    transparent: true,
    depthWrite: false,
    // A lens flare is in the lens, not in the world: geometry in front of it does not
    // hide it, exactly as a real camera would record it.
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 7;
  // Billboarded every frame, without a camera reference held by this module.
  mesh.onBeforeRender = (renderer, scene, camera) => {
    mesh.quaternion.copy(camera.quaternion);
  };
  return { mesh, material, uniforms: material.uniforms, active: false, age: 0, life: 0.4, size: 20 };
}

function buildFlash() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(3.4, 3.1, 2.6) },
      uOpacity: { value: 0 },
    },
    vertexShader: RING_VERT,
    fragmentShader: FLASH_FRAG,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    blending: THREE.AdditiveBlending,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 5;
  return { mesh, material, uniforms: material.uniforms, active: false, age: 0, life: 0.22, size: 1 };
}

function buildWave() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(0xcfe8ff) },
      uHot: { value: new THREE.Color(0xffffff) },
      uOpacity: { value: 0 },
      uIntensity: { value: 1 },
      uProgress: { value: 0 },
      uTime: { value: 0 },
    },
    vertexShader: WAVE_VERT,
    fragmentShader: WAVE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  // A real shell, not a plane turned to the camera: the blast wave has to read as
  // volume from every angle the chase frame can take.
  // A sphere, not an icosahedron: a shockwave's silhouette is the one thing the eye
  // reads, and 20 flat facets around it read as a balloon (ADR-0142).
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 32), material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  mesh.renderOrder = 4;
  return { mesh, material, uniforms: material.uniforms, active: false, age: 0, life: 0.9, size: 1 };
}

function buildFireball() {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uHot: { value: new THREE.Color(0xfff8e0) },
      uWarm: { value: new THREE.Color(0xff8a2b) },
      uCold: { value: new THREE.Color(0x1b1512) },
      uHeat: { value: 1 },
      uOpacity: { value: 1 },
      uTime: { value: 0 },
      uTurbulence: { value: 0.6 },
      uProgress: { value: 0 },
      uSeed: { value: 0 },
    },
    vertexShader: FIRE_VERT,
    fragmentShader: FIRE_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 5), material);
  mesh.visible = false;
  mesh.frustumCulled = false;
  // Over the smoke field (order 3), under the shockwaves: a blast has to burn
  // *through* its own soot instead of being buried by it.
  mesh.renderOrder = 4;
  return { mesh, material, uniforms: material.uniforms, active: false, age: 0, life: 1.1, size: 2.4, origin: new THREE.Vector3() };
}

function buildChunk() {
  const material = new THREE.MeshStandardMaterial({
    // Dark, rough, slightly metallic: a torn piece of hull, lit by its own heat —
    // not a plastic bead (ADR-0142).
    color: 0x14161c,
    emissive: new THREE.Color(0xff6a18),
    emissiveIntensity: 0.45,
    roughness: 0.78,
    metalness: 0.6,
    flatShading: true,
  });
  // A torn plate, not a bead: a subdivided icosahedron squashed on one axis, so no
  // two pieces read as the same hexagon (ADR-0142).
  const shape = new THREE.IcosahedronGeometry(1, 1);
  shape.scale(1, 0.55 + Math.random() * 0.3, 0.8 + Math.random() * 0.4);
  const mesh = new THREE.Mesh(shape, material);
  mesh.visible = false;
  mesh.castShadow = false;
  mesh.frustumCulled = false;
  return { mesh, material, active: false, age: 0, life: 2, velocity: new THREE.Vector3(), spin: new THREE.Vector3(), size: 0.3, smokeTimer: 0 };
}

class ExplosionSystem {
  constructor(scene, particles, smokeField, lights, { shake = () => {}, flash = () => {}, fx = COMBAT_FX, scaled = null, worldScale = 1 } = {}) {
    this.scene = scene;
    this.particles = particles;
    // Dark smoke belongs in the **normal-blended** field: the wisps used to go into
    // the additive spark field, which made every explosion glow like a lamp instead
    // of smoking (ADR-0138).
    this.smokeField = smokeField;
    this.lights = lights;
    this.shake = shake;
    this.flash = flash;
    this.fx = fx;
    this.scaled = scaled ?? ((count) => count);
    this.worldScale = worldScale;
    this.clock = 0;
    // Each live flash borrows one of the rig's fixed lights (ADR-0118).
    this.lightSlots = [];
    // Secondary pops are scheduled, not spawned: one explosion that keeps tearing
    // itself open for half a second reads as a wreck, one sphere does not.
    this.pending = [];

    this.flashes = new Pool(6, () => {
      const item = buildFlash();
      scene.add(item.mesh);
      return item;
    });
    // The lens artefact a big blast leaves on the camera (ADR-0142). Pooled like the
    // rest, and skipped entirely when the tier's `flare` is off.
    this.flares = new Pool(4, () => {
      const item = buildBlastFlare();
      scene.add(item.mesh);
      return item;
    });
    this.waves = new Pool(8, () => {
      const item = buildWave();
      scene.add(item.mesh);
      return item;
    });
    this.fireballs = new Pool(6, () => {
      const item = buildFireball();
      scene.add(item.mesh);
      return item;
    });
    this.chunks = new Pool(72, () => {
      const item = buildChunk();
      scene.add(item.mesh);
      return item;
    });
    // Scratch vectors: a burst of four hundred sparks must not allocate four
    // hundred Vector3s, or the pool buys nothing.
    this.scratchA = new THREE.Vector3();
    this.scratchB = new THREE.Vector3();
    this.scratchC = new THREE.Color();
  }

  /**
   * The warm pass: build one item per call, from whichever pool still has room
   * (ADR-0118). The 72 chunks and the six fireballs are the expensive ones — one
   * fireball is an icosahedron at detail 5 — and they used to be built inside the
   * frame that first exploded: **2 188 ms** measured.
   */
  warmStep() {
    for (const pool of [this.flashes, this.flares, this.waves, this.fireballs, this.chunks]) {
      if (pool.buildOne()) return true;
    }
    return false;
  }

  /** Every object an explosion can draw, for the shader compile that follows. */
  warmObjects() {
    const out = [];
    for (const pool of [this.flashes, this.flares, this.waves, this.fireballs, this.chunks]) {
      for (const item of pool.items) out.push(item.mesh);
    }
    return out;
  }

  light(position, color, peak, life) {
    const slot = this.lights.take();
    if (!slot) return;
    slot.light.distance = 60 * this.worldScale;
    slot.light.position.copy(position);
    slot.light.color.set(color);
    slot.light.intensity = peak;
    this.lightSlots.push({ slot, age: 0, life, peak });
  }

  /**
   * An expanding **3D** blast shell. It used to be a `RingGeometry` billboarded at
   * the lens, which read as a flat disc in a perspective arena; the shell has a
   * displaced surface, a Fresnel rim and its own depth, so it is a wave in the
   * scene rather than a decal on the screen.
   */
  shockwave(position, { color = 0xcfe8ff, hot = 0xffffff, size = 3.4, life = 0.75, intensity = 1 } = {}) {
    const slot = this.waves.acquire();
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.life = Math.max(0.05, life);
    slot.size = Math.max(0.1, size) * this.worldScale;
    slot.mesh.position.copy(position);
    slot.mesh.visible = true;
    slot.mesh.scale.setScalar(slot.size * 0.15);
    slot.uniforms.uColor.value.set(color);
    slot.uniforms.uHot.value.set(hot ?? 0xffffff);
    slot.uniforms.uIntensity.value = Math.max(0, intensity);
    slot.uniforms.uProgress.value = 0;
    slot.uniforms.uTime.value = this.clock;
  }

  fireball(position, { size, life, hot = 0xfff8e0, warm = 0xff8a2b, cold = 0x1b1512, seed = Math.random() * 40 }) {
    const slot = this.fireballs.acquire();
    if (!slot) return;
    slot.active = true;
    slot.age = 0;
    slot.life = life;
    slot.size = size * this.worldScale;
    slot.origin.copy(position);
    slot.mesh.position.copy(position);
    slot.mesh.visible = true;
    slot.mesh.scale.setScalar(slot.size * 0.35);
    slot.uniforms.uHot.value.set(hot);
    slot.uniforms.uWarm.value.set(warm);
    slot.uniforms.uCold.value.set(cold);
    slot.uniforms.uHeat.value = 1;
    slot.uniforms.uOpacity.value = 1;
    slot.uniforms.uTurbulence.value = 0.55;
    slot.uniforms.uSeed.value = seed;
  }

  /**
   * The whole event: flash, shake, shockwave, fireball, debris, sparks, smoke and
   * a light. Callers ask for "an explosion" and get all of it, which is why the
   * parts are not exposed separately.
   *
   * Two things the tier decides (ADR-0138): how many **shells** the fireball wears —
   * a second, slower, counter-drifting ball is what makes it read as volume rather
   * than as one sphere — and how many **secondary pops** keep tearing it open after
   * the first blast.
   */
  explode({
    position,
    color = 0xffa552,
    hot = 0xfff8e0,
    warm = 0xff8a2b,
    scale = 1,
    count = 320,
    speed = 11,
    duration = 1.4,
    size = 0.18,
    debris = 10,
    smoke = true,
  }) {
    const flashSlot = this.flashes.acquire();
    if (flashSlot) {
      flashSlot.active = true;
      flashSlot.age = 0;
      // A flash is one frame of the blast, not a lamp for a second: its life grows with
      // the square root of the scale but is capped, or a station-sized event stays a
      // white ball long enough to hide the fire inside it (measured at scale 20: 1.17 s).
      flashSlot.life = Math.min(0.4, 0.26 * Math.sqrt(scale));
      // The flash is a flash, not a wall: at 5.5 × scale it covered half the screen
      // when a big blast went off beside the lens (ADR-0138).
      flashSlot.size = 3.2 * Math.min(scale, 8) * this.worldScale;
      flashSlot.mesh.position.copy(position);
      flashSlot.mesh.visible = true;
      flashSlot.mesh.scale.setScalar(flashSlot.size * 0.4);
      flashSlot.uniforms.uColor.value.setRGB(1.35 * Math.min(1.6, scale), 1.1 * Math.min(1.6, scale), 0.85 * Math.min(1.6, scale));
      flashSlot.uniforms.uOpacity.value = 1;
    }

    // Layer 1 also shakes the camera and blows the exposure out for a few frames.
    this.shake(Math.min(1.4, 0.55 * scale));
    this.flash(Math.min(0.85, 0.4 * Math.sqrt(scale)));

    // Two 3D shells, not two flat rings: a shockwave in a perspective arena has to
    // be a volume. The inner front is hot and fast; the outer one is the slow
    // pressure wave.
    this.shockwave(position, { color, hot, size: 6.5 * scale, life: 0.62 * Math.sqrt(scale), intensity: 1.35 });
    this.shockwave(position, { color, hot, size: 12 * scale, life: 1.05 * Math.sqrt(scale), intensity: 0.8 });

    this.fireball(position, {
      size: 2.6 * scale,
      life: 1.15 * Math.min(2.4, scale),
      hot,
      warm,
    });
    // The second shell is smaller, slower and on its own noise seed, so the two
    // disagree about where the fire is thick and the ball gains a silhouette.
    if (this.fx.shells > 1) {
      this.fireball(position, {
        size: 1.9 * scale,
        life: 1.05 * Math.min(2.6, scale * 1.25),
        hot,
        warm,
        cold: 0x120d0a,
        seed: Math.random() * 40,
      });
    }
    this.light(position, color, 90 * scale, 0.55 * Math.sqrt(scale));

    // The lens artefact, on the tiers that asked for one: a horizontal streak, a hot
    // core and three ghosts, aimed from the camera through the blast so it sits where
    // a real lens would put it (ADR-0142).
    if (this.fx.flare) {
      const flare = this.flares.acquire();
      if (flare) {
        flare.active = true;
        flare.age = 0;
        flare.life = 0.34 * Math.sqrt(scale);
        flare.size = 9.5 * scale * this.worldScale;
        flare.mesh.position.copy(position);
        flare.mesh.visible = true;
        flare.mesh.scale.setScalar(flare.size);
        flare.uniforms.uHot.value.set(hot);
        flare.uniforms.uStreak.value.set(0x74a8ff);
        flare.uniforms.uOpacity.value = Math.min(1, 0.55 + 0.2 * scale);
      }
    }

    const tint = this.scratchC;
    const velocity = this.scratchA;
    const from = this.scratchB;
    const sparks = this.scaled(count);
    for (let i = 0; i < sparks; i += 1) {
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * TAU;
      const s = Math.sqrt(1 - u * u);
      const magnitude = speed * this.worldScale * (0.25 + Math.random());
      const heat = Math.random();
      tint.setHSL(0.03 + heat * 0.09, 0.95, 0.55 + heat * 0.4);
      this.particles.spawn({
        position,
        velocity: velocity.set(Math.cos(theta) * s * magnitude, u * magnitude, Math.sin(theta) * s * magnitude),
        color: tint,
        size: size * (0.6 + Math.random() * 1.6) * Math.sqrt(scale) * this.worldScale,
        life: duration * (0.5 + Math.random() * 0.7),
        drag: 2.0,
        growth: -0.35,
        gravity: -0.6 * scale * this.worldScale,
      });
    }

    if (smoke) {
      const wisps = this.scaled(Math.round(18 * Math.min(2.2, scale)));
      for (let i = 0; i < wisps; i += 1) {
        const theta = Math.random() * TAU;
        // Outside the fireball, never on top of it: soot spawned at the centre buries
        // the fire it is supposed to rise out of (measured on a frozen frame — the
        // first cut turned a 220 ms blast into a dark ball).
        const radial = 1.1 + Math.random() * 1.5;
        const grey = 0.05 + Math.random() * 0.09;
        tint.setRGB(grey, grey * 0.95, grey * 1.05);
        this.smokeField.spawn({
          position: from.set(
            Math.cos(theta) * radial * scale * this.worldScale,
            (Math.random() - 0.35) * scale * 0.9 * this.worldScale,
            Math.sin(theta) * radial * scale * this.worldScale,
          ).add(position),
          velocity: velocity.set(
            Math.cos(theta) * 2.4 * scale * this.worldScale,
            (0.8 + Math.random() * 1.3) * this.worldScale,
            Math.sin(theta) * 2.4 * scale * this.worldScale,
          ),
          color: tint,
          size: 0.8 * scale * (0.7 + Math.random()) * this.worldScale,
          life: duration * (1.2 + Math.random() * 0.9),
          drag: 1.1,
          growth: 2.6,
          gravity: 0.35 * this.worldScale,
        });
      }
    }

    for (let i = 0; i < debris; i += 1) this.spawnChunk(position, scale, color, speed);

    // Dying embers: slow, long-lived, cooling motes that outlast the fireball by
    // seconds. They are what makes a wreck feel like it *happened* rather than like a
    // sprite that finished playing — and they cost one batch of a few hundred quads
    // that live for four seconds (ADR-0142).
    if (this.fx.embers > 0) {
      const embers = this.scaled(Math.round(26 * this.fx.embers * Math.min(1.8, scale)));
      for (let i = 0; i < embers; i += 1) {
        const u = Math.random() * 2 - 1;
        const theta = Math.random() * TAU;
        const s = Math.sqrt(1 - u * u);
        const magnitude = speed * 0.35 * (0.2 + Math.random() * 0.7) * this.worldScale;
        const heat = Math.random();
        tint.setHSL(0.05 + heat * 0.06, 0.9, 0.5 + heat * 0.35);
        this.particles.spawn({
          position,
          velocity: velocity.set(Math.cos(theta) * s * magnitude, (u * magnitude * 0.8) + 1.2 * this.worldScale, Math.sin(theta) * s * magnitude),
          color: tint,
          size: size * (0.5 + Math.random() * 1.1) * Math.sqrt(scale) * this.worldScale,
          life: 2.6 + Math.random() * 2.4,
          drag: 0.55,
          growth: -0.5,
          gravity: -0.9 * this.worldScale,
          stretch: 0.35,
        });
      }
    }

    // After-pops: the wreck keeps coming apart for half a second after the flash.
    for (let i = 0; i < this.fx.secondaries; i += 1) {
      this.pending.push({
        at: this.clock + 0.14 + i * (0.16 + Math.random() * 0.12),
        position: position.clone().add(new THREE.Vector3(
          (Math.random() - 0.5) * scale * 2.6 * this.worldScale,
          (Math.random() - 0.5) * scale * 2.2 * this.worldScale,
          (Math.random() - 0.5) * scale * 2.6 * this.worldScale,
        )),
        scale: scale * (0.42 + Math.random() * 0.2),
        color,
        hot,
        warm,
        duration,
        size,
      });
    }
  }

  /** One after-pop: a small ring, a small ball and a short shower — no screen flash. */
  pop({ position, scale, color, hot, warm, duration, size }) {
    this.shockwave(position, { color, hot, size: 4.2 * scale, life: 0.5, intensity: 0.9 });
    this.fireball(position, { size: 1.5 * scale, life: 0.75 * Math.min(2.4, scale), hot, warm, seed: Math.random() * 40 });
    const tint = this.scratchC;
    const velocity = this.scratchA;
    const sparks = this.scaled(Math.round(70 * scale));
    for (let i = 0; i < sparks; i += 1) {
      const u = Math.random() * 2 - 1;
      const theta = Math.random() * TAU;
      const s = Math.sqrt(1 - u * u);
      const magnitude = 9 * scale * (0.3 + Math.random()) * this.worldScale;
      tint.setHSL(0.04 + Math.random() * 0.07, 0.95, 0.6 + Math.random() * 0.3);
      this.particles.spawn({
        position,
        velocity: velocity.set(Math.cos(theta) * s * magnitude, u * magnitude, Math.sin(theta) * s * magnitude),
        color: tint,
        size: size * (0.7 + Math.random() * 1.2) * this.worldScale,
        life: duration * (0.35 + Math.random() * 0.4),
        drag: 2.1,
        growth: -0.3,
        gravity: -0.5 * this.worldScale,
      });
    }
  }

  spawnChunk(position, scale, color, speed) {
    const chunk = this.chunks.acquire();
    if (!chunk) return;
    const dir = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
    if (dir.lengthSq() < 1e-5) dir.set(0, 1, 0);
    dir.normalize();
    chunk.active = true;
    chunk.age = 0;
    chunk.life = 1.4 + Math.random() * 1.6;
    chunk.size = (0.08 + Math.random() * 0.16) * scale * this.worldScale;
    chunk.smokeTimer = 0;
    chunk.velocity.copy(dir).multiplyScalar((5 + Math.random() * 8) * Math.sqrt(scale) * this.worldScale);
    chunk.spin.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(7);
    chunk.mesh.position.copy(position);
    chunk.mesh.scale.setScalar(chunk.size);
    chunk.mesh.rotation.set(Math.random() * TAU, Math.random() * TAU, Math.random() * TAU);
    chunk.mesh.visible = true;
    chunk.material.emissive.set(color);
    chunk.material.emissiveIntensity = 0.9;
  }

  update(dt) {
    this.clock += dt;

    // After-pops are due on the clock, not on a frame count: a wreck tears itself
    // open at its own pace whatever the frame rate is (ADR-0138).
    if (this.pending.length > 0) {
      const due = this.pending.filter((pop) => pop.at <= this.clock);
      if (due.length > 0) {
        this.pending = this.pending.filter((pop) => pop.at > this.clock);
        for (const pop of due) this.pop(pop);
      }
    }

    for (const slot of this.flashes.items) {
      if (!slot.active) continue;
      slot.age += dt;
      const t = clamp01(slot.age / slot.life);
      if (t >= 1) {
        slot.active = false;
        slot.mesh.visible = false;
        this.flashes.release(slot);
        continue;
      }
      slot.mesh.scale.setScalar(slot.size * (0.4 + t * 0.9));
      slot.uniforms.uOpacity.value = Math.pow(1 - t, 2.2);
    }

    for (const slot of this.flares.items) {
      if (!slot.active) continue;
      slot.age += dt;
      const t = clamp01(slot.age / slot.life);
      if (t >= 1) {
        slot.active = false;
        slot.mesh.visible = false;
        this.flares.release(slot);
        continue;
      }
      // A flare widens as it dies instead of fading in place: that is what the lens
      // does to it, and it keeps the streak from popping (ADR-0142).
      slot.mesh.scale.setScalar(slot.size * (0.8 + t * 1.1));
      slot.uniforms.uOpacity.value = Math.pow(1 - t, 1.7);
    }

    for (const slot of this.waves.items) {
      if (!slot.active) continue;
      slot.age += dt;
      const t = clamp01(slot.age / slot.life);
      if (t >= 1) {
        slot.active = false;
        slot.mesh.visible = false;
        this.waves.release(slot);
        continue;
      }
      // The front races out, the shell thins and cools as it goes.
      slot.mesh.scale.setScalar(slot.size * (0.15 + Math.pow(t, 0.62) * 0.85));
      slot.uniforms.uProgress.value = t;
      slot.uniforms.uTime.value = this.clock;
      slot.uniforms.uOpacity.value = Math.pow(1 - t, 2.2);
    }

    for (const slot of this.fireballs.items) {
      if (!slot.active) continue;
      slot.age += dt;
      const t = clamp01(slot.age / slot.life);
      if (t >= 1) {
        slot.active = false;
        slot.mesh.visible = false;
        this.fireballs.release(slot);
        continue;
      }
      // Grows fast, cools steadily: heat is what drives the colour ramp. It also
      // **rises and stretches** as it cools, so a blast reads as a column of gas
      // climbing off the hit instead of a sphere inflating in place.
      const grow = 0.35 + Math.pow(t, 0.55) * 1.25;
      const lift = slot.size * 0.3 * Math.pow(t, 1.5);
      slot.mesh.position.set(slot.origin.x, slot.origin.y + lift, slot.origin.z);
      const wide = slot.size * grow * (1 - 0.16 * t);
      slot.mesh.scale.set(wide, slot.size * grow * (1 + 0.5 * t), wide);
      slot.uniforms.uTime.value = this.clock;
      slot.uniforms.uProgress.value = t;
      slot.uniforms.uHeat.value = Math.pow(1 - t, 1.1);
      slot.uniforms.uOpacity.value = 1 - Math.pow(t, 3.2);
      slot.uniforms.uTurbulence.value = 0.55 + t * 1.5;
    }

    for (const chunk of this.chunks.items) {
      if (!chunk.active) continue;
      chunk.age += dt;
      if (chunk.age >= chunk.life) {
        chunk.active = false;
        chunk.mesh.visible = false;
        this.chunks.release(chunk);
        continue;
      }
      const t = chunk.age / chunk.life;
      const drag = Math.exp(-dt * 0.45);
      chunk.velocity.multiplyScalar(drag);
      chunk.mesh.position.addScaledVector(chunk.velocity, dt);
      chunk.mesh.rotation.x += chunk.spin.x * dt;
      chunk.mesh.rotation.y += chunk.spin.y * dt;
      chunk.mesh.rotation.z += chunk.spin.z * dt;
      chunk.material.emissiveIntensity = 0.9 * (1 - t);

      // Every burning piece drags its own thin smoke behind it.
      chunk.smokeTimer += dt;
      if (chunk.smokeTimer > 0.07) {
        chunk.smokeTimer = 0;
        const grey = 0.06 + Math.random() * 0.05;
        this.smokeField.spawn({
          position: chunk.mesh.position,
          velocity: new THREE.Vector3(
            (Math.random() - 0.5) * 0.6 * this.worldScale,
            (0.5 + Math.random() * 0.6) * this.worldScale,
            (Math.random() - 0.5) * 0.6 * this.worldScale,
          ),
          color: new THREE.Color(grey, grey, grey * 1.1),
          size: chunk.size * 2.4,
          life: 0.9 + Math.random() * 0.7,
          drag: 1.4,
          growth: 2.2,
        });
      }
    }

    for (let index = this.lightSlots.length - 1; index >= 0; index -= 1) {
      const entry = this.lightSlots[index];
      entry.age += dt;
      const t = clamp01(entry.age / entry.life);
      if (t >= 1) {
        this.lights.give(entry.slot);
        this.lightSlots.splice(index, 1);
        continue;
      }
      entry.slot.light.intensity = entry.peak * Math.pow(1 - t, 2.2);
    }
  }

  clear() {
    for (const pool of [this.flashes, this.waves, this.fireballs, this.chunks]) {
      for (const item of pool.items) {
        item.active = false;
        if (item.mesh) item.mesh.visible = false;
      }
      pool.live = 0;
      pool.free = [...pool.items];
    }
    for (const entry of this.lightSlots) this.lights.give(entry.slot);
    this.lightSlots.length = 0;
    this.pending.length = 0;
  }

  dispose() {
    const drop = (item) => {
      if (item.mesh) {
        this.scene.remove(item.mesh);
        item.mesh.geometry.dispose();
        item.material.dispose();
      }
    };
    this.clear();
    this.flashes.dispose(drop);
    this.flares.dispose(drop);
    this.waves.dispose(drop);
    this.fireballs.dispose(drop);
    this.chunks.dispose(drop);
  }
}

/* =====================================================================
   The engine
   ===================================================================== */

/**
 * Build the whole combat VFX rig for one scene.
 *
 * @param {object} options
 * @param {THREE.Scene} options.scene
 * @param {THREE.Camera} options.camera
 * @param {(strength: number) => void} [options.shake]  camera shake, 0..1.4
 * @param {(strength: number) => void} [options.flash]  screen flash, 0..1
 * @param {number} [options.sparkCapacity]              pooled spark particles
 * @param {number} [options.smokeCapacity]              pooled smoke particles
 */
/**
 * The effects' own ladder (ADR-0138), as counts and multipliers rather than a name:
 * `sparks` / `smoke` are the ring capacities (a hard ceiling on what a fight can draw),
 * `particles` multiplies every burst, `streaks` stretches a spark along its velocity,
 * `shells` is how many fireball layers an explosion has, `secondaries` how many
 * after-pops it throws and `shimmer` how visible a shield is before it is hit.
 *
 * The defaults are Medium, so the module is usable — and testable — without a preset.
 */
export const COMBAT_FX = Object.freeze({
  sparks: 2800,
  smoke: 950,
  particles: 1,
  streaks: 1.2,
  shells: 1,
  secondaries: 0,
  shimmer: 0.28,
  flare: false,
  embers: 0.2,
});

export function createCombatVfx({
  scene,
  camera,
  shake = () => {},
  flash = () => {},
  sparkCapacity = null,
  smokeCapacity = null,
  // How many point lights the effects may pool. The count is part of every lit
  // program's key, so it is a boot-time decision — the captain's detail level is what
  // picks it (ADR-0118, ADR-0129).
  flashLights = 4,
  // The captain's effects tier (ADR-0138): counts and multipliers, never a name.
  fx: tier = COMBAT_FX,
  // SpaceEmpire's sector is drawn at its own ruler: the arena's lengths are in
  // arena units, and this factor turns every one of them into world units. Counts,
  // clocks and the blast's relative `scale` are ratios and stay as they are — the
  // same rule the map itself was rescaled by (SECTOR_SCALE × hullScale).
  worldScale = 1,
} = {}) {
  if (!scene || !camera) throw new Error('combat vfx needs a scene and a camera');

  const ws = Math.max(0.001, Number(worldScale) || 1);

  const fx = {
    sparks: Math.max(64, Math.round(tier?.sparks ?? COMBAT_FX.sparks)),
    smoke: Math.max(32, Math.round(tier?.smoke ?? COMBAT_FX.smoke)),
    particles: Math.max(0.1, Number(tier?.particles) || COMBAT_FX.particles),
    streaks: Math.max(0, Number(tier?.streaks ?? COMBAT_FX.streaks)),
    shells: Math.max(1, Math.min(3, Math.round(tier?.shells ?? COMBAT_FX.shells))),
    secondaries: Math.max(0, Math.min(6, Math.round(tier?.secondaries ?? COMBAT_FX.secondaries))),
    shimmer: Math.max(0, Math.min(1, Number(tier?.shimmer ?? COMBAT_FX.shimmer))),
    // Two switches rather than more counts: a lens flare and the dying embers a wreck
    // leaves behind are the two most cinematic things the heavier tiers buy, and both
    // are one draw or one short-lived batch (ADR-0142).
    flare: tier?.flare === true,
    embers: Math.max(0, Math.min(1.5, Number(tier?.embers ?? COMBAT_FX.embers))),
  };
  /** A burst scaled by the tier: never fewer than one, never the same on every preset. */
  const scaled = (count) => Math.max(1, Math.round(count * fx.particles));

  const sparks = new ParticleField(scene, {
    capacity: sparkCapacity ?? fx.sparks,
    blending: THREE.AdditiveBlending,
    streaks: fx.streaks,
    softness: 2.0,
    gain: 0.9,
  });
  const smoke = new ParticleField(scene, {
    capacity: smokeCapacity ?? fx.smoke,
    blending: THREE.NormalBlending,
    streaks: 0,
    softness: 1.35,
    gain: 1.0,
    // A smoke puff is curdled by three turning lobes; a spark is a clean capsule
    // (ADR-0142).
    billow: 1,
  });
  // One fixed set of flash lights, shared by every effect: the number of lights is
  // part of every lit program's key, so it must never move (ADR-0118).
  const lights = new LightRig(scene, { count: Math.max(1, Math.min(4, flashLights)), distance: 60 * ws });
  const beams = new BeamSystem(scene, lights, ws);
  const torpedoes = new TorpedoSystem(scene, sparks, lights, ws);
  torpedoes.setCamera(camera);
  const shields = new ShieldSystem(scene, { shimmer: fx.shimmer });
  const explosions = new ExplosionSystem(scene, sparks, smoke, lights, { shake, flash, fx, scaled, worldScale: ws });

  const tint = new THREE.Color();
  const smokeTint = new THREE.Color();
  const SCRATCH_A = new THREE.Vector3();
  const SCRATCH_B = new THREE.Vector3();

  /* The warm pass (ADR-0118) ------------------------------------------------
     A pool builds its items on demand, which is right for memory and wrong for
     the first contact: measured on the live page, the first shield hit cost
     **110.6 ms** of one frame and the first explosion **2 188 ms**, because the
     geometry, the materials and the shader programs all arrived with it. This
     queue builds the same objects and compiles the same programs while the
     loading badge is still up, a slice per frame. */
  let warmRenderer = null;
  let warmTasks = [];
  let warmCompileQueued = false;

  const warmObjects = () => [
    ...beams.warmObjects(),
    ...torpedoes.warmObjects(),
    ...shields.warmObjects(),
    ...explosions.warmObjects(),
  ];

  const queueWarmCompile = () => {
    if (warmCompileQueued) return;
    warmCompileQueued = true;
    warmTasks.push(() => {
      // A one-pixel render is the warm-up, not `renderer.compile`: compile only
      // prepares programs for the visible graph, and the measured first explosion
      // still compiled **28 programs** the moment it was drawn. A render does
      // exactly what a draw does — programs, buffers, uniforms — and at 1×1 it
      // costs a couple of milliseconds.
      const shown = [];
      for (const object of warmObjects()) {
        if (object && object.visible === false) {
          object.visible = true;
          shown.push(object);
        }
      }
      if (!warmRenderer) {
        warmCompileQueued = false;
        return false;
      }
      const previousTarget = warmRenderer.getRenderTarget();
      const warmTarget = new THREE.WebGLRenderTarget(1, 1);
      // A camera of the warm pass's own, parked where the queue's objects are: the
      // live camera may be looking at anything, and a program only compiles for a
      // material that is actually drawn.
      // The far plane covers the arena's own wall: an object behind the warm camera
      // is still submitted once (see the culling note below), but the near/far clip
      // must not decide which materials get a program.
      const warmCamera = new THREE.PerspectiveCamera(70, 1, 0.1, 20000);
      warmCamera.position.set(0, 0, 16);
      warmCamera.lookAt(0, 0, 0);
      // **Every** visible object draws once, not only what this camera can see: a
      // hull parked 700 units behind it, a rock bucket that becomes a mesh later or
      // a world at the rim would otherwise compile its program on the frame it is
      // first met — measured as a 234 ms stall mid-flight, with the program compile
      // stack sitting on `renderObjects`. Culling goes off for the one-pixel pass and
      // comes back immediately after it.
      const unculled = [];
      scene.traverse((object) => {
        if (object.frustumCulled) {
          object.frustumCulled = false;
          unculled.push(object);
        }
      });
      try {
        warmRenderer.setRenderTarget(warmTarget);
        // `compile` reaches the materials a draw cannot: an InstancedMesh with a
        // zero instance count (the bolt pool before the first shot) is skipped by
        // `renderBufferDirect`, while its program still compiled on the first
        // trigger pull — measured as a 110 ms frame. The render that follows keeps
        // the shadow and buffer work the compile alone does not do.
        warmRenderer.compile(scene, warmCamera);
        // A particle field draws nothing with no live particles, and a draw is what
        // compiles the program: one empty instance each is enough (ADR-0138).
        sparks.warmStart();
        smoke.warmStart();
        warmRenderer.render(scene, warmCamera);
      } finally {
        for (const object of unculled) object.frustumCulled = true;
        warmRenderer.setRenderTarget(previousTarget);
        warmTarget.dispose();
        warmCamera.clear();
        sparks.warmEnd();
        smoke.warmEnd();
        for (const object of shown) object.visible = false;
        warmCompileQueued = false;
      }
      return false;
    });
  };

  return {
    /** 1. A turbolaser bolt: HDR core, coloured halo, muzzle flash, travelling light. */
    beam(options) {
      return beams.fire(options);
    },

    /** 2. A plasma torpedo: noise-displaced body, flare, ribbon and spark trail. */
    torpedo(options) {
      return torpedoes.launch(options);
    },

    /** 3. A shield taking a hit: ripple and honeycomb from `point`, gone in 0.8 s. */
    shieldHit(handle, options = {}) {
      shields.hit(handle, options);
      // The ripple is a surface; without sparks the impact is a shader effect with no
      // event in it. A halo of ionised fragments is thrown back along the incoming
      // line, tinted the shield's own colour (ADR-0138).
      const point = options?.point;
      if (!point) return;
      const normal = options?.normal ?? null;
      const color = options?.color ?? 0x6fd2ff;
      for (let i = 0; i < scaled(16); i += 1) {
        const dir = SCRATCH_A.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        if (normal) dir.addScaledVector(normal, 1.4).normalize();
        const heat = Math.random();
        tint.set(color).lerp(smokeTint.setRGB(1, 1, 1), 0.35 + heat * 0.5);
        sparks.spawn({
          position: point,
          velocity: dir.multiplyScalar((4 + Math.random() * 11) * ws),
          color: tint,
          size: (0.07 + Math.random() * 0.13) * ws,
          life: 0.28 + Math.random() * 0.42,
          drag: 2.6,
          growth: -0.2,
          gravity: -0.4 * ws,
        });
      }
    },

    /** 4a. A shield face giving out: filaments across the whole shell, then collapse. */
    shieldBreach(handle, options = {}) {
      shields.breach(handle, options);
      const point = options?.point;
      if (!point) return;
      // A breach is the loudest thing a shield does, so it throws the most: the arcs
      // cascade and the pieces come off it.
      for (let i = 0; i < scaled(48); i += 1) {
        const dir = SCRATCH_B.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        tint.setHSL(0.54 + Math.random() * 0.06, 0.9, 0.62 + Math.random() * 0.3);
        sparks.spawn({
          position: point,
          velocity: dir.multiplyScalar((7 + Math.random() * 18) * ws),
          color: tint,
          size: (0.08 + Math.random() * 0.16) * ws,
          life: 0.35 + Math.random() * 0.6,
          drag: 2.2,
          growth: -0.25,
          gravity: -0.5 * ws,
        });
      }
    },

    /** 4b. A hit that got through: molten sparks thrown with inertia, and dark smoke. */
    hullHit({ point, color = 0xffb066, count = 26, scale = 1 }) {
      // A streak is only worth drawing if there are enough of them to read as a
      // shower, so the count follows the tier while every other dial stays put
      // (ADR-0138).
      for (let i = 0; i < scaled(count); i += 1) {
        const dir = SCRATCH_A.set(
          Math.random() - 0.5,
          Math.random() - 0.5,
          Math.random() - 0.5,
        ).normalize();
        tint.setHSL(0.04 + Math.random() * 0.06, 0.95, 0.6 + Math.random() * 0.35);
        sparks.spawn({
          position: point,
          velocity: dir.multiplyScalar((6 + Math.random() * 16) * scale * ws),
          color: tint,
          size: (0.1 + Math.random() * 0.22) * scale * ws,
          life: 0.5 + Math.random() * 0.8,
          drag: 1.1,
          gravity: -1.2 * ws,
        });
      }
      for (let i = 0; i < Math.max(2, Math.round(scaled(count) / 6)); i += 1) {
        const grey = 0.04 + Math.random() * 0.05;
        smoke.spawn({
          position: SCRATCH_B.set(
            (Math.random() - 0.5) * 0.6 * ws,
            (Math.random() - 0.5) * 0.6 * ws,
            (Math.random() - 0.5) * 0.6 * ws,
          ).add(point),
          velocity: SCRATCH_A.set(
            (Math.random() - 0.5) * 1.4 * ws,
            (0.5 + Math.random()) * ws,
            (Math.random() - 0.5) * 1.4 * ws,
          ),
          color: smokeTint.setRGB(grey, grey, grey),
          size: 0.5 * scale * ws,
          life: 0.9 + Math.random() * 0.8,
          drag: 1.2,
          growth: 2.4,
        });
      }
      return color;
    },

    /** 4c. The four-layer death: flash and shake, 3-D shockwave, fireball, burning debris. */
    explosion(options) {
      explosions.explode(options);
    },

    /** 4d. An expanding blast shell: a 3D volume, not a ring billboarded at the lens. */
    shockwave(options = {}) {
      const {
        position,
        color = 0xcfe8ff,
        hot = 0xffffff,
        duration = 0.75,
        maxRadius = 3.4,
        size = maxRadius,
        life = duration,
        intensity = 1,
      } = options;
      explosions.shockwave(position, { color, hot, size, life, intensity });
    },

    /** World transform of a hull changed hands: drop the shield that went with it. */
    forgetShell(handle) {
      shields.forget(handle);
    },

    /**
     * Queue the warm pass: every pooled object, the shells of the hulls given and
     * one shader compile. The work is done by `pumpPrewarm()` a slice per frame,
     * so it lands on the loading screen rather than on the frame the first bolt
     * lands (ADR-0118).
     */
    prewarm({ renderer: gl = null, hulls = [] } = {}) {
      if (gl) warmRenderer = gl;
      warmTasks = [];
      warmCompileQueued = false;
      for (const system of [beams, torpedoes, explosions]) warmTasks.push(() => system.warmStep());
      for (const handle of hulls) {
        if (!handle?.group) continue;
        warmTasks.push(() => {
          shields.warmShell(handle);
          return false;
        });
      }
      queueWarmCompile();
      return warmTasks.length;
    },

    /** A hull was seated or refitted: build its shell now, then compile it. */
    prewarmHull(handle) {
      if (!handle?.group) return false;
      warmTasks.push(() => {
        shields.warmShell(handle);
        return false;
      });
      queueWarmCompile();
      return true;
    },

    /**
     * Borrow one of the fixed flash lights. An effect that makes its own light
     * would move the scene's light count and recompile every lit material, so
     * anything that wants a flash asks here and gives it back (ADR-0118).
     */
    spareLight() {
      return lights.take();
    },

    dropLight(slot) {
      lights.give(slot);
    },

    /** True while the warm pass still has work: the loading badge waits on it. */
    get warming() {
      return warmTasks.length > 0;
    },

    /** One slice of the warm pass. Returns true while there is work left. */
    pumpPrewarm(budgetMs = 3) {
      if (warmTasks.length === 0) return false;
      const now = () => (globalThis.performance?.now?.() ?? Date.now());
      const until = now() + budgetMs;
      while (warmTasks.length > 0) {
        if (!warmTasks[0]()) warmTasks.shift();
        if (now() >= until) break;
      }
      return warmTasks.length > 0;
    },

    update(dt) {
      // One clamp for everything: a backgrounded tab must not integrate a minute
      // of drift in one frame when it comes back.
      const step = Math.min(dt, 0.05);
      beams.update(step);
      torpedoes.update(step);
      shields.update(step);
      explosions.update(step);
      sparks.update(step);
      smoke.update(step);
    },

    clear() {
      beams.clear();
      torpedoes.clear();
      shields.clear();
      explosions.clear();
      sparks.clear();
      smoke.clear();
    },

    /** Live/pooled counters, for the HUD and for the tests. */
    stats() {
      return {
        fx: { ...fx },
        beams: { live: beams.pool.live, created: beams.pool.created, capacity: beams.pool.size },
        torpedoes: { live: torpedoes.pool.live, created: torpedoes.pool.created, capacity: torpedoes.pool.size },
        sparks: { live: sparks.live, capacity: sparks.capacity, streaks: fx.streaks },
        smoke: { live: smoke.live, capacity: smoke.capacity },
        shells: shields.shells.size,
        chunks: { live: explosions.chunks.live, created: explosions.chunks.created, capacity: explosions.chunks.size },
        waves: { live: explosions.waves.live, created: explosions.waves.created, capacity: explosions.waves.size },
        secondary: { queued: explosions.pending.length },
        lights: { live: lights.live, capacity: lights.capacity },
        warm: { queued: warmTasks.length, compiled: warmRenderer ? 1 : 0 },
      };
    },

    dispose() {
      warmTasks = [];
      warmCompileQueued = false;
      warmRenderer = null;
      beams.dispose();
      torpedoes.dispose();
      shields.dispose();
      explosions.dispose();
      sparks.dispose();
      smoke.dispose();
      lights.dispose();
    },
  };
}

export const COMBAT_VFX_EFFECTS = Object.freeze(['beam', 'torpedo', 'shieldHit', 'shieldBreach', 'hullHit', 'explosion', 'shockwave']);
