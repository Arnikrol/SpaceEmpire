/**
 * The star map: one three.js scene, one camera the captain orbits, and everything drawn
 * from the state the server sent.
 *
 * The rule this file obeys is that it **draws only**: every colour, size and marker is
 * read off the state, so the map cannot drift from the rules. Fleets are rebuilt from
 * scratch on every render because there are a dozen of them and clarity beats cleverness.
 *
 * The galaxy is a place, not a diagram: the Battleships nebula sky wraps the map, haze
 * banks hang between the stars, a belt of rock rings every world that has one, relay gates
 * wear their two rings, and the gates are joined by glowing roads. A fleet under way is
 * drawn where it is — a fraction of the leg it has flown — with its remaining route ahead
 * of it, so the galaxy shows a journey as it happens instead of only its endpoints.
 *
 * A model dropped into `models/` and named in `models/manifest.json` is used instead of
 * the procedural planet or ship — that is the Sketchfab hook, and a manifest that is
 * missing, wrong or points at a broken file simply leaves the procedural art in place.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { PLANET_TYPES } from './empire-rules.js';
import { loadModel } from './model-art.js';
import { createNebulaSky } from './nebula-art.js';

const STAR_COLOURS = {
  terran: 0x6ee7a8, ocean: 0x63b3ed, barren: 0x9aa7bb, volcanic: 0xf6ad55, ice: 0xc7e9ff, gas: 0xd6bcfa,
};

export function createStarMap({ canvas, container, onPick }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x050810, 1);

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.style.position = 'absolute';
  labelRenderer.domElement.style.inset = '0';
  labelRenderer.domElement.style.pointerEvents = 'none';
  container.append(labelRenderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x050810, 0.00035);

  const camera = new THREE.PerspectiveCamera(46, 1, 1, 6000);
  camera.position.set(820, 620, 980);

  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 120;
  controls.maxDistance = 2600;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.8;
  controls.target.set(0, 0, 0);

  scene.add(new THREE.AmbientLight(0x8899bb, 0.9));
  const sun = new THREE.DirectionalLight(0xdfe9ff, 2.1);
  sun.position.set(600, 900, 400);
  scene.add(sun);
  const rim = new THREE.PointLight(0x4fd1c5, 1.1, 6000);
  rim.position.set(-700, -300, -600);
  scene.add(rim);

  // The sky: a shell of dim points, so a star map reads as a place rather than a diagram.
  {
    const count = 2200;
    const positions = new Float32Array(count * 3);
    let seed = 0x51ace;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < count; i += 1) {
      const u = random() * 2 - 1;
      const theta = random() * Math.PI * 2;
      const r = 2200 + random() * 1400;
      const s = Math.sqrt(1 - u * u);
      positions[i * 3] = Math.cos(theta) * s * r;
      positions[i * 3 + 1] = u * r;
      positions[i * 3 + 2] = Math.sin(theta) * s * r;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    scene.add(new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0x7f92ad, size: 2.4, sizeAttenuation: false, transparent: true, opacity: 0.75 })));
  }

  // The galaxy itself: the Battleships arena's nebula sky (a galactic band and three
  // drifting cloud sheets) wrapped around the star map, so the dark between planets is a
  // galaxy rather than an empty black — and haze banks hung between the stars for depth.
  const sky = createNebulaSky({ radius: 3400, rotation: 0.72 });
  scene.add(sky.wall, sky.layers);

  const hazeGroup = new THREE.Group();
  scene.add(hazeGroup);
  const hazeTexture = (() => {
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    const wash = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    wash.addColorStop(0, 'rgba(255,255,255,0.85)');
    wash.addColorStop(0.42, 'rgba(255,255,255,0.3)');
    wash.addColorStop(0.78, 'rgba(255,255,255,0.08)');
    wash.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = wash;
    ctx.fillRect(0, 0, size, size);
    // A few holes and brighter knots, so a cloud is weather rather than a clean disc.
    let seed = 0x9e3779b9;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 26; i += 1) {
      const x = size * (0.2 + random() * 0.6);
      const y = size * (0.2 + random() * 0.6);
      const r = size * (0.04 + random() * 0.12);
      const hole = ctx.createRadialGradient(x, y, 0, x, y, r);
      const tint = random() < 0.5 ? '0,0,0,0.28' : '255,255,255,0.22';
      hole.addColorStop(0, `rgba(${tint})`);
      hole.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hole;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    return texture;
  })();

  /** One galaxy's haze banks: seeded from the map's own seed, so every map has its weather. */
  function buildHaze(seed) {
    for (const child of [...hazeGroup.children]) {
      child.material?.dispose?.();
      hazeGroup.remove(child);
    }
    let state = ((Number(seed) || 1) * 2654435761) >>> 0 || 88172645;
    const random = () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 4294967296;
    };
    const palette = [0x274a86, 0x4a2a72, 0x1f5f6b, 0x6b2a5a, 0x2b3a8f];
    for (let i = 0; i < 7; i += 1) {
      const angle = random() * Math.PI * 2;
      const radius = 200 + random() * 620;
      const material = new THREE.SpriteMaterial({
        map: hazeTexture,
        color: palette[i % palette.length],
        transparent: true,
        opacity: 0.16 + random() * 0.14,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const sprite = new THREE.Sprite(material);
      sprite.position.set(Math.cos(angle) * radius, (random() - 0.5) * 320, Math.sin(angle) * radius);
      const scale = 500 + random() * 640;
      sprite.scale.set(scale, scale, 1);
      sprite.userData.pulse = random() * Math.PI * 2;
      sprite.userData.base = material.opacity;
      hazeGroup.add(sprite);
    }
  }

  const laneGroup = new THREE.Group();
  const starGroup = new THREE.Group();
  const fleetGroup = new THREE.Group();
  const selection = new THREE.Mesh(
    new THREE.RingGeometry(20, 24, 48),
    new THREE.MeshBasicMaterial({ color: 0x4fd1c5, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
  );
  selection.visible = false;
  scene.add(laneGroup, starGroup, fleetGroup, selection);

  const starNodes = new Map();
  const hitTargets = [];
  const relayLines = [];
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  let galaxyKey = '';
  let state = null;
  const clock = new THREE.Clock();
  /** One entry per planet type: the meshes that make that world, ready to clone. */
  const planetModels = new Map();

  /**
   * The galaxy draws the owner's own worlds: `various_planets.glb` holds ten separate
   * planets, one per material, and each type in the manifest names the meshes that make
   * it (surface first, then any cloud shell). Cloning a mesh shares its geometry and
   * material, so twenty-six worlds cost one download and no extra GPU memory for the
   * shapes themselves.
   */
  async function loadModels() {
    try {
      const manifest = await fetch('./models/manifest.json', { cache: 'no-store' }).then((answer) => (answer.ok ? answer.json() : null));
      if (!manifest?.planetFile || !manifest.planets) return;
      const art = await loadModel(`./models/${manifest.planetFile}`);
      if (!art) return;
      const byMaterial = new Map();
      art.traverse((node) => {
        if (node.isMesh) byMaterial.set(node.material?.name ?? '', node);
      });
      for (const [type, materials] of Object.entries(manifest.planets)) {
        const meshes = (Array.isArray(materials) ? materials : [materials])
          .map((name) => byMaterial.get(name))
          .filter(Boolean);
        if (meshes.length) planetModels.set(type, meshes);
      }
    } catch {
      // A manifest is an invitation, not a requirement: the procedural worlds stay.
    }
  }

  /** A world of this type, cloned and centred on its own origin; null when there is no art. */
  function planetArtFor(type) {
    const meshes = planetModels.get(type);
    if (!meshes?.length) return null;
    const wrapper = new THREE.Group();
    for (const mesh of meshes) {
      const clone = mesh.clone();
      clone.position.set(0, 0, 0);
      clone.rotation.set(0, 0, 0);
      clone.scale.set(1, 1, 1);
      wrapper.add(clone);
    }
    // Centre and scale from the assembled world, so a cloud shell counts as part of it.
    const box = new THREE.Box3().setFromObject(wrapper);
    const length = Math.max(...box.getSize(new THREE.Vector3()).toArray()) || 1;
    const centre = box.getCenter(new THREE.Vector3());
    const scale = (1 / length) * 2;
    wrapper.scale.setScalar(scale);
    wrapper.position.sub(centre.multiplyScalar(scale));
    const holder = new THREE.Group();
    holder.add(wrapper);
    return holder;
  }

  /**
   * Throw away a subtree. A CSS2DObject owns a DOM element and the CSS2D renderer only
   * removes elements whose object it no longer sees, so the element has to go by hand —
   * otherwise every rebuild leaves a ghost label behind the new one. The labels are
   * collected first and detached after the walk: removing a child mid-`traverse`
   * corrupts the iteration.
   */
  function disposeTree(root) {
    const labels = [];
    root.traverse((node) => {
      if (node.isCSS2DObject) labels.push(node);
      node.geometry?.dispose?.();
      if (Array.isArray(node.material)) node.material.forEach((material) => material.dispose?.());
      else node.material?.dispose?.();
    });
    for (const label of labels) {
      label.element?.remove?.();
      label.removeFromParent?.();
    }
  }

  function buildGalaxy(next) {
    for (const node of starNodes.values()) {
      disposeTree(node.group);
      starGroup.remove(node.group);
    }
    starNodes.clear();
    hitTargets.length = 0;
    for (const child of [...laneGroup.children]) {
      disposeTree(child);
      laneGroup.remove(child);
    }

    const byId = new Map(next.systems.map((system) => [system.id, system]));

    for (const system of next.systems) {
      const group = new THREE.Group();
      group.position.set(system.x, system.y, system.z);

      const colour = STAR_COLOURS[system.type] ?? 0xb0bec5;
      const radius = 5 + system.size * 2.6;
      const planet = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 24, 18),
        new THREE.MeshStandardMaterial({ color: colour, roughness: 0.85, metalness: 0.06, emissive: new THREE.Color(colour).multiplyScalar(0.12) }),
      );
      const art = planetArtFor(system.type);
      if (art) {
        // The art is normalised to a 2-unit diameter, so scaling by the radius gives a
        // world exactly as wide as the sphere it replaces, with a little presence.
        art.scale.setScalar(radius * 1.9);
        group.add(art);
      } else {
        group.add(planet);
      }
      planet.visible = !art;

      // A gas giant wears a faint ring whether or not its model has one: the one
      // silhouette that says "not a rock" from across the galaxy.
      if (system.type === 'gas') {
        const ring = new THREE.Mesh(
          new THREE.RingGeometry(radius * 1.5, radius * 2.3, 40),
          new THREE.MeshBasicMaterial({ color: 0xb79cf0, side: THREE.DoubleSide, transparent: true, opacity: 0.28 }),
        );
        ring.rotation.x = Math.PI / 2.2;
        group.add(ring);
      }

      const halo = new THREE.Mesh(
        new THREE.SphereGeometry(radius * 1.5, 18, 12),
        new THREE.MeshBasicMaterial({ color: colour, transparent: true, opacity: 0.08 }),
      );
      group.add(halo);

      // The asteroid belt: a ring of rocks whose number is the belt's richness, so a miner
      // has something to look for from orbit. One instanced mesh per system keeps it cheap.
      if (system.belt > 0) {
        const rocks = Math.min(18, 5 + system.belt * 4);
        const belt = new THREE.InstancedMesh(
          new THREE.IcosahedronGeometry(1.4 + system.size * 0.14, 0),
          new THREE.MeshStandardMaterial({ color: 0x9aa7b8, roughness: 0.95, metalness: 0.08 }),
          rocks,
        );
        const dummy = new THREE.Object3D();
        for (let i = 0; i < rocks; i += 1) {
          const angle = (i / rocks) * Math.PI * 2 + system.belt * 0.7;
          const spread = radius * (1.75 + (i % 3) * 0.16);
          dummy.position.set(Math.cos(angle) * spread, (i % 2 ? 1 : -1) * radius * 0.14, Math.sin(angle) * spread);
          dummy.rotation.set(angle, angle * 0.7, angle * 0.3);
          dummy.scale.setScalar(0.7 + ((i * 37) % 9) / 14);
          dummy.updateMatrix();
          belt.setMatrixAt(i, dummy.matrix);
        }
        belt.rotation.z = 0.24;
        group.add(belt);
        group.userData.belt = belt;
      }

      // A relay gate: two counter-tilted rings around the world, bright enough to read as
      // engineered rather than natural. The network between gates is drawn in `paint`.
      if (system.relay) {
        const gate = new THREE.Group();
        const gateMaterial = new THREE.MeshBasicMaterial({ color: 0x8fb0ff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending });
        const outer = new THREE.Mesh(new THREE.TorusGeometry(radius * 2.1, 0.9, 8, 48), gateMaterial);
        const inner = new THREE.Mesh(new THREE.TorusGeometry(radius * 1.7, 0.55, 8, 40), gateMaterial.clone());
        inner.material.opacity = 0.35;
        outer.rotation.set(Math.PI / 2.3, 0.3, 0);
        inner.rotation.set(Math.PI / 1.7, -0.4, 0);
        gate.add(outer, inner);
        group.add(gate);
        group.userData.gate = gate;
      }

      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(24, radius * 1.9), 10, 8),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.userData.systemId = system.id;
      group.add(hit);
      hitTargets.push(hit);

      const label = document.createElement('div');
      label.className = 'starlabel';
      label.textContent = system.name.toUpperCase();
      const labelObject = new CSS2DObject(label);
      labelObject.position.set(0, radius + 14, 0);
      group.add(labelObject);

      // Ownership ring: a thin torus at the planet's equator, in the owner's colour, so
      // the political map reads even from across the galaxy.
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(radius * 1.3, 0.9, 6, 40),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }),
      );
      ring.rotation.x = Math.PI / 2;
      group.add(ring);

      const beltArt = group.userData.belt ?? null;
      const gateArt = group.userData.gate ?? null;
      group.userData = { planet, art, halo, label, ring, radius, systemId: system.id, belt: beltArt, gate: gateArt };
      starGroup.add(group);
      starNodes.set(system.id, { group, labelObject });
    }
  }

  /** One line along a list of points, hung in the lane layer. */
  function addRouteLine(points, colour, { dashed = true, opacity = 0.6 } = {}) {
    if (!Array.isArray(points) || points.length < 2) return null;
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = dashed
      ? new THREE.LineDashedMaterial({ color: colour, transparent: true, opacity, dashSize: 14, gapSize: 10 })
      : new THREE.LineBasicMaterial({ color: colour, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false });
    const line = new THREE.Line(geometry, material);
    if (dashed) line.computeLineDistances();
    laneGroup.add(line);
    return line;
  }

  /** The worlds still ahead of a fleet, from where it is now to the end of its route. */
  function remainingRoute(move, start, byId) {
    const points = [start.clone()];
    for (let index = (move.leg ?? 0) + 1; index < (move.path ?? []).length; index += 1) {
      const system = byId.get(move.path[index]);
      if (system) points.push(new THREE.Vector3(system.x, system.y, system.z));
    }
    return points;
  }

  /** Where a fleet is *now*: a fraction of the leg it has flown, not an arrival tick. */
  function fleetPoint(fleet, byId) {
    const move = fleet.move;
    if (!move) {
      const system = byId.get(fleet.system);
      return system ? new THREE.Vector3(system.x, system.y, system.z) : null;
    }
    const leg = move.leg ?? 0;
    const from = byId.get(move.path?.[leg] ?? fleet.system);
    const to = byId.get(move.path?.[leg + 1] ?? move.to);
    if (!from || !to) return null;
    const cost = Math.max(1, move.costEach?.[leg] ?? 1);
    const left = Math.max(0, Math.min(cost, move.left ?? cost));
    const flew = 1 - left / cost;
    return new THREE.Vector3(
      from.x + (to.x - from.x) * flew,
      from.y + (to.y - from.y) * flew,
      from.z + (to.z - from.z) * flew,
    );
  }

  /** Everything that changes with the state: ownership, relay roads, routes and fleets. */
  function paint(next, route = null) {
    for (const child of [...laneGroup.children]) {
      disposeTree(child);
      laneGroup.remove(child);
    }
    relayLines.length = 0;
    const seats = new Map(next.seats.map((seat) => [seat.id, seat]));
    const byId = new Map(next.systems.map((system) => [system.id, system]));

    // The relay network: a soft glow with a brighter core, so the road between gates reads
    // as infrastructure. The pulse is animated in `frame`.
    for (const lane of next.lanes ?? []) {
      const from = byId.get(lane.a);
      const to = byId.get(lane.b);
      if (!from || !to) continue;
      const points = [new THREE.Vector3(from.x, from.y, from.z), new THREE.Vector3(to.x, to.y, to.z)];
      const soft = addRouteLine(points, 0x6f8dff, { dashed: false, opacity: 0.16 });
      const core = addRouteLine(points, 0xa9c1ff, { dashed: false, opacity: 0.4 });
      if (soft && core) relayLines.push({ soft, core, phase: relayLines.length * 1.7 });
    }

    for (const system of next.systems) {
      const node = starNodes.get(system.id);
      if (!node) continue;
      const { planet, halo, label, ring } = node.group.userData;
      const owner = system.owner !== null ? seats.get(system.owner) : null;
      const colour = owner ? new THREE.Color(owner.colour) : new THREE.Color(STAR_COLOURS[system.type] ?? 0xb0bec5);
      if (planet?.material?.color) planet.material.color.copy(colour);
      if (halo) halo.material.color.copy(colour);
      if (halo) halo.material.opacity = owner ? 0.22 : 0.08;
      if (ring) {
        ring.material.color.copy(colour);
        ring.material.opacity = owner ? 0.85 : 0;
        ring.visible = Boolean(owner);
      }
      const gate = system.relay ? ' ⟡' : '';
      label.textContent = `${system.name.toUpperCase()}${gate}${system.colony ? ` · ${system.colony.pop}` : ''}`;
      label.className = `starlabel${owner ? (next.you === system.owner ? ' mine' : ' theirs') : ''}${system.home !== null ? ' home' : ''}${system.relay ? ' relay' : ''}`;
    }

    for (const child of [...fleetGroup.children]) {
      disposeTree(child);
      fleetGroup.remove(child);
    }
    const stacks = new Map();
    for (const fleet of next.fleets) {
      const point = fleetPoint(fleet, byId);
      if (!point) continue;
      const underWay = Boolean(fleet.move);
      const key = `${underWay ? fleet.id : fleet.system}|${fleet.seat}`;
      const count = stacks.get(key) ?? 0;
      stacks.set(key, count + 1);
      const seat = seats.get(fleet.seat);
      const angle = (count * 2.399963) + fleet.seat;
      const offset = underWay ? 0 : 26 + count * 6;
      const group = new THREE.Group();
      group.position.set(point.x + Math.cos(angle) * offset, point.y + 10 + count * 4, point.z + Math.sin(angle) * offset);
      const hulls = fleet.ships?.length || fleet.hulls || 0;
      const marker = new THREE.Mesh(
        new THREE.OctahedronGeometry(4 + Math.min(6, hulls * 1.4), 0),
        new THREE.MeshStandardMaterial({ color: seat?.colour ?? '#ffffff', emissive: new THREE.Color(seat?.colour ?? '#ffffff').multiplyScalar(0.4), roughness: 0.4 }),
      );
      group.add(marker);
      const label = document.createElement('div');
      label.className = `fleetlabel${next.you === fleet.seat ? '' : ' theirs'}`;
      const turnsLeft = underWay
        ? Math.max(1, (fleet.move.left ?? 1)
          + (fleet.move.costEach ?? []).slice((fleet.move.leg ?? 0) + 1).reduce((sum, cost) => sum + cost, 0))
        : 0;
      label.textContent = underWay ? `»${turnsLeft}` : String(hulls);
      label.title = underWay
        ? `${turnsLeft} turn${turnsLeft === 1 ? '' : 's'} to ${byId.get(fleet.move.to)?.name ?? fleet.move.to}`
          + `${fleet.move.steps?.some((step) => step.relay) ? ' · by relay' : ''}`
        : `${hulls} ${hulls === 1 ? 'hull' : 'hulls'}`;
      const labelObject = new CSS2DObject(label);
      labelObject.position.set(0, 12, 0);
      group.add(labelObject);
      fleetGroup.add(group);

      // A fleet under way is drawn where it is — between two worlds — and its whole
      // remaining route is a dashed line ahead of it: the map answers "where is it?" and
      // "when will it arrive?" at the same time, relay legs included.
      if (underWay) addRouteLine(remainingRoute(fleet.move, group.position, byId), seat?.colour ?? 0xffffff, { opacity: 0.55 });
    }

    // The route the captain is considering: the selected fleet's path to the selected star.
    if (Array.isArray(route) && route.length > 1) {
      const points = route
        .map((id) => byId.get(id))
        .filter(Boolean)
        .map((system) => new THREE.Vector3(system.x, system.y, system.z));
      addRouteLine(points, 0x4fd1c5, { opacity: 0.9 });
      const last = points.at(-1);
      if (last) {
        const mark = new THREE.Mesh(
          new THREE.RingGeometry(30, 36, 40),
          new THREE.MeshBasicMaterial({ color: 0x4fd1c5, side: THREE.DoubleSide, transparent: true, opacity: 0.8 }),
        );
        mark.position.copy(last);
        mark.lookAt(camera.position);
        laneGroup.add(mark);
      }
    }
  }

  function setState(next, selectedId = null, route = null) {
    state = next;
    const key = `${next.seed}:${next.systems.length}`;
    if (key !== galaxyKey) {
      galaxyKey = key;
      buildGalaxy(next);
      buildHaze(next.seed);
    }
    paint(next, route);
    const system = selectedId ? next.systems.find((entry) => entry.id === selectedId) : null;
    if (system) {
      selection.visible = true;
      selection.position.set(system.x, system.y, system.z);
      selection.lookAt(camera.position);
    } else {
      selection.visible = false;
    }
  }

  function resize() {
    const width = canvas.clientWidth || container.clientWidth || 1;
    const height = canvas.clientHeight || container.clientHeight || 1;
    renderer.setSize(width, height, false);
    labelRenderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  canvas.addEventListener('pointerdown', (event) => {
    pointer.x = (event.offsetX / canvas.clientWidth) * 2 - 1;
    pointer.y = -(event.offsetY / canvas.clientHeight) * 2 + 1;
  });
  canvas.addEventListener('pointerup', (event) => {
    const dx = Math.abs(event.offsetX - (pointer.x + 1) * canvas.clientWidth / 2);
    const dy = Math.abs(event.offsetY - (1 - pointer.y) * canvas.clientHeight / 2);
    if (dx > 6 || dy > 6) return; // a drag, not a click
    raycaster.setFromCamera(pointer, camera);
    const hit = raycaster.intersectObjects(hitTargets, false)[0];
    if (hit?.object?.userData?.systemId) onPick?.(hit.object.userData.systemId);
  });

  let running = true;
  function frame() {
    if (!running) return;
    const delta = Math.min(0.1, clock.getDelta());
    controls.update();
    sky.update(delta, camera);
    if (selection.visible) selection.lookAt(camera.position);
    const elapsed = clock.elapsedTime;
    for (const sprite of hazeGroup.children) {
      if (sprite.material) {
        sprite.material.opacity = sprite.userData.base * (0.82 + 0.18 * Math.sin(elapsed * 0.25 + sprite.userData.pulse));
      }
    }
    const pulse = 0.5 + 0.5 * Math.sin(elapsed * 1.3);
    for (const line of relayLines) {
      line.soft.material.opacity = 0.11 + 0.08 * pulse;
      line.core.material.opacity = 0.3 + 0.16 * pulse;
    }
    starGroup.children.forEach((group, index) => {
      group.rotation.y += 0.0006 + index * 0.00002;
      if (group.userData.gate) group.userData.gate.rotation.y += 0.0022;
    });
    renderer.render(scene, camera);
    labelRenderer.render(scene, camera);
    requestAnimationFrame(frame);
  }

  loadModels().then(() => {
    // Art arrived after the first build, so throw the built worlds away and draw again.
    if (planetModels.size) galaxyKey = '';
    if (state) setState(state);
  });
  requestAnimationFrame(frame);
  window.addEventListener('resize', resize);

  return {
    setState,
    /** Labels are DOM elements with a depth-sorted z-index of their own; hide them under
     *  an overlay instead of fighting their stacking. */
    setLabels(visible) {
      labelRenderer.domElement.style.display = visible ? '' : 'none';
    },
    focus(systemId) {
      const system = state?.systems.find((entry) => entry.id === systemId);
      if (!system) return;
      const target = new THREE.Vector3(system.x, system.y, system.z);
      controls.target.copy(target);
      // Keep the captain's bearing, close the distance: a focus is a look, not a reset.
      const offset = camera.position.clone().sub(target);
      const length = offset.length() || 1;
      // A focus centres the star and keeps a galaxy-wide distance; closer than this and
      // the captain loses the lanes that make the map a map.
      offset.multiplyScalar(Math.min(1, 1350 / length));
      camera.position.copy(target).add(offset);
    },
    /** Where a world sits on the glass, in the container's pixels — for a pointer probe. */
    screenOf(systemId) {
      const system = state?.systems.find((entry) => entry.id === systemId);
      if (!system) return null;
      const point = new THREE.Vector3(system.x, system.y, system.z).project(camera);
      const rect = canvas.getBoundingClientRect();
      return {
        x: rect.left + (point.x * 0.5 + 0.5) * rect.width,
        y: rect.top + (-point.y * 0.5 + 0.5) * rect.height,
        onScreen: point.z > -1 && point.z < 1,
      };
    },
    dispose() {
      running = false;
      observer.disconnect();
      window.removeEventListener('resize', resize);
      controls.dispose();
      sky.dispose();
      hazeTexture.dispose();
      renderer.dispose();
    },
  };
}
