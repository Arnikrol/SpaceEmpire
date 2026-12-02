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
import { PLANET_TYPES, GALAXY } from './empire-rules.js';
import { loadModel } from './model-art.js';
import { createNebulaSky } from './nebula-art.js';
import { createGalaxyCloud } from './galaxy-cloud.js';

const STAR_COLOURS = {
  terran: 0x6ee7a8, ocean: 0x63b3ed, barren: 0x9aa7bb, volcanic: 0xf6ad55, ice: 0xc7e9ff, gas: 0xd6bcfa,
};

export function createStarMap({ canvas, container, onPick, onZoomIn = null }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x050810, 1);

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.style.position = 'absolute';
  labelRenderer.domElement.style.inset = '0';
  labelRenderer.domElement.style.pointerEvents = 'none';
  container.append(labelRenderer.domElement);

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0x050810, 0.00029);

  const camera = new THREE.PerspectiveCamera(46, 1, 1, 7200);

  /**
   * The shot the map opens on, and the one a middle click goes back to: the same three-quarter
   * off-shoulder bearing the sector takes, at a distance that scales with the galaxy.
   */
  const SHOT_DIRECTION = new THREE.Vector3(0.577, 0.437, 0.69).normalize();
  const SHOT_DISTANCE = Math.round(GALAXY.radius * 1.58);
  camera.position.copy(SHOT_DIRECTION).multiplyScalar(SHOT_DISTANCE);

  /**
   * The galaxy map wears the **sector's** camera, which is the golden source (the owner,
   * 2026-12-01: "ujednolicmy kontrole kamery taką samą w mapie planety jak i galaktyki, wybierzmy
   * tą z planety jako wzór golden source"): the **right button orbits** and a released orbit keeps
   * its angle, the **wheel is the only zoom** and it dollies toward the pointer, the **middle
   * button carries the work the left used to do** — drag to slide the view, click for the fitted
   * shot — and the **left button is the picking hand**, so a press on a world reads it and never
   * turns the camera. The damping, the dolly pace and the polar stop are the sector's
   * too, so a hand that has learned one view already knows the other.
   */
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  controls.minDistance = 40;
  controls.maxDistance = 3120;
  controls.zoomToCursor = true;
  // A wheel notch dollies 1.8 x, as it does in a sector: the map spans a galaxy and a world is
  // thirty units across, so the range is just as wide and the pace has to match.
  controls.zoomSpeed = 1.8;
  // The sector refuses to roll under its board; the galaxy keeps the same stop so the two views
  // never disagree about where "up" is.
  controls.maxPolarAngle = Math.PI * 0.94;
  controls.target.set(0, 0, 0);
  controls.mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };

  /**
   * The near stop is a door, not a wall: a wheel that keeps zooming in once the map has come as close as it can
   * leaves the galaxy and opens the world under the pick (the owner, 2026-12-01: *"you go to galaxy map by
   * scrolling away from the planet surface and vice versa, maximum current view is [the] breakpoint to switch to
   * another map"*). The same wheel at the far stop of the planet view comes back here.
   */
  canvas.addEventListener('wheel', (event) => {
    if (event.deltaY >= 0 || !onZoomIn) return;
    if (camera.position.distanceTo(controls.target) <= controls.minDistance + 1) onZoomIn();
  }, { passive: true });

  scene.add(new THREE.AmbientLight(0x8899bb, 0.9));
  const sun = new THREE.DirectionalLight(0xdfe9ff, 2.1);
  sun.position.set(600, 900, 400);
  scene.add(sun);
  const rim = new THREE.PointLight(0x4fd1c5, 1.1, 6000);
  rim.position.set(-700, -300, -600);
  scene.add(rim);

  // The sky: a shell of dim stars, so a star map reads as a place rather than a diagram. A real
  // field is not one colour — a few blue-white giants, many faint dwarfs, the odd warm one — so
  // the points carry their own colours instead of a single tint.
  {
    const count = 3000;
    const positions = new Float32Array(count * 3);
    const colours = new Float32Array(count * 3);
    let seed = 0x51ace;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const star = new THREE.Color();
    for (let i = 0; i < count; i += 1) {
      const u = random() * 2 - 1;
      const theta = random() * Math.PI * 2;
      const r = 2400 + random() * 1600;
      const s = Math.sqrt(1 - u * u);
      positions[i * 3] = Math.cos(theta) * s * r;
      positions[i * 3 + 1] = u * r;
      positions[i * 3 + 2] = Math.sin(theta) * s * r;
      // Mostly cold white, a third of them blue-white, one in twelve a warm orange: the colours
      // a long exposure actually catches.
      const roll = random();
      if (roll < 0.34) star.setRGB(0.72, 0.83, 1);
      else if (roll < 0.92) star.setRGB(0.86, 0.9, 1);
      else star.setRGB(1, 0.84, 0.68);
      const brightness = 0.35 + random() * 0.65;
      colours[i * 3] = star.r * brightness;
      colours[i * 3 + 1] = star.g * brightness;
      colours[i * 3 + 2] = star.b * brightness;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    scene.add(new THREE.Points(geometry, new THREE.PointsMaterial({
      vertexColors: true, size: 2.2, sizeAttenuation: false, transparent: true, opacity: 0.85,
    })));
  }

  // The galaxy itself: the Battleships nebula sky (a galactic band and three drifting cloud
  // sheets) wrapped around the star map, with the galaxy's own gas, light and dust inside it
  // (`galaxy-cloud.js`) — so the dark between planets is a galaxy rather than an empty black.
  const sky = createNebulaSky({ radius: 4080, rotation: 0.72 });
  scene.add(sky.wall, sky.layers);

  let cloud = null;

  /** One galaxy's weather: the gas its worlds sit in, seeded from the map's own seed. */
  function buildCloud(next) {
    if (cloud) {
      scene.remove(cloud.group);
      cloud.dispose();
      cloud = null;
    }
    cloud = createGalaxyCloud({ seed: next.seed, systems: next.systems ?? [], radius: GALAXY.radius });
    scene.add(cloud.group);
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
      buildCloud(next);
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

  /** How far the pointer must travel before a press is a drag rather than a click. */
  const PAN_THRESHOLD = 6;
  /** Set while the middle button is dragging the view, the sector's own gesture. */
  let panDrag = null;
  /** The last left press, so a second one on the same spot reads as a double click. */
  let lastPress = null;
  /** Set when a press is the second half of a double click, so its release does not pick. */
  let doubleClick = false;

  /** How much sky one screen pixel covers at the target's depth — the sector's arithmetic. */
  function worldPerPixel() {
    const distance = camera.position.distanceTo(controls.target);
    const height = canvas.clientHeight || 1;
    return (2 * distance * Math.tan((camera.fov * Math.PI) / 360)) / height;
  }

  /**
   * Drag the camera across the screen: the eye and its target slide together in the glass's own
   * plane, so the view follows the pointer without turning. The galaxy map pans exactly as a
   * sector pans, down to the pixels-per-unit arithmetic.
   */
  function panCamera(dx, dy) {
    const perPixel = worldPerPixel();
    if (!perPixel) return;
    const shift = new THREE.Vector3(-dx * perPixel, dy * perPixel, 0).applyQuaternion(camera.quaternion);
    camera.position.add(shift);
    controls.target.add(shift);
  }

  /** The fitted shot: the whole galaxy, from the bearing the map opens on. */
  function resetShot() {
    controls.target.set(0, 0, 0);
    camera.position.copy(SHOT_DIRECTION).multiplyScalar(SHOT_DISTANCE);
    controls.update();
  }

  /** Where a world sits on the glass, in canvas pixels. */
  function systemUnder(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    // The worlds are rebuilt whenever the galaxy's weather changes, and a rebuilt hit shell has
    // no world matrix until the next frame: a stale one puts every target at the origin and the
    // ray misses a world that is plainly on the glass.
    scene.updateMatrixWorld(true);
    const hit = raycaster.intersectObjects(hitTargets, false)[0];
    return hit?.object?.userData?.systemId ?? null;
  }

  canvas.addEventListener('pointerdown', (event) => {
    // Chrome starts its own autoscroll on a middle press, and the drag that follows must be ours.
    if (event.button === 1) event.preventDefault();
    // A second press on the same spot is a double click, caught before a pan or a pick can own it,
    // exactly as the sector catches it. On bare space it asks for the fitted shot; on a world the
    // first click has already opened that world's sector, so the second half must do nothing.
    const now = performance.now();
    if (event.button === 0 && lastPress
      && now - lastPress.time < 600
      && Math.hypot(event.clientX - lastPress.x, event.clientY - lastPress.y) < 10) {
      lastPress = null;
      doubleClick = true;
      panDrag = null;
      return;
    }
    lastPress = event.button === 0 ? { time: now, x: event.clientX, y: event.clientY } : null;
    pointer.x = (event.offsetX / canvas.clientWidth) * 2 - 1;
    pointer.y = -(event.offsetY / canvas.clientHeight) * 2 + 1;
    // A middle press is the camera's; a finger keeps its own one-finger orbit.
    panDrag = event.button === 1 && event.pointerType !== 'touch'
      ? {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
      }
      : null;
  });

  canvas.addEventListener('pointermove', (event) => {
    if (!panDrag || event.pointerId !== panDrag.pointerId) return;
    // A release the canvas never saw (a blur, a lost capture) ends the drag here.
    if (!(event.buttons & 4)) {
      panDrag = null;
      return;
    }
    if (!panDrag.moved
      && Math.hypot(event.clientX - panDrag.startX, event.clientY - panDrag.startY) > PAN_THRESHOLD) {
      panDrag.moved = true;
    }
    if (!panDrag.moved) {
      panDrag.lastX = event.clientX;
      panDrag.lastY = event.clientY;
      return;
    }
    panCamera(event.clientX - panDrag.lastX, event.clientY - panDrag.lastY);
    panDrag.lastX = event.clientX;
    panDrag.lastY = event.clientY;
  });

  canvas.addEventListener('pointerup', (event) => {
    // The second half of a double click is swallowed: it neither picks nor pans. The eye is moved
    // by the `dblclick` listener below, which the browser fires after both clicks.
    if (doubleClick) {
      doubleClick = false;
      return;
    }
    const drag = panDrag?.pointerId === event.pointerId ? panDrag : null;
    if (drag) panDrag = null;
    // A drag moved the camera, so it is not also a pick on the map.
    if (drag?.moved) return;
    // The right button is the camera's and never a click; the middle one brings the fitted shot
    // back, as it does in a sector, and the left one is the picking hand.
    if (event.button !== 0 && event.button !== 1) return;
    const dx = Math.abs(event.offsetX - (pointer.x + 1) * canvas.clientWidth / 2);
    const dy = Math.abs(event.offsetY - (1 - pointer.y) * canvas.clientHeight / 2);
    if (dx > 6 || dy > 6) return; // a drag, not a click
    if (event.button === 1) {
      resetShot();
      return;
    }
    const systemId = systemUnder(event.clientX, event.clientY);
    if (systemId) onPick?.(systemId);
  });

  canvas.addEventListener('dblclick', (event) => {
    // Bare space is the fitted shot, exactly as in a sector. A world was already picked by the
    // first click (the map opens its sector), so the second half of that double click leaves.
    if (!systemUnder(event.clientX, event.clientY)) resetShot();
  });

  let running = true;
  function frame() {
    if (!running) return;
    const delta = Math.min(0.1, clock.getDelta());
    controls.update();
    sky.update(delta, camera);
    cloud?.update(delta, camera);
    if (selection.visible) selection.lookAt(camera.position);
    const elapsed = clock.elapsedTime;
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
      offset.multiplyScalar(Math.min(1, 1600 / length));
      camera.position.copy(target).add(offset);
    },
    /** The bearing the captain looks from, so the sector and the surface can open on the same side. */
    bearing() {
      const out = camera.position.clone().sub(controls.target);
      if (out.lengthSq() < 1e-6) return null;
      out.normalize();
      return { x: out.x, y: out.y, z: out.z };
    },
    /** Look at a star from a given bearing, at the distance the eye already holds — the way back out of a sector. */
    setBearing(systemId, direction) {
      if (!direction) return;
      const system = state?.systems.find((entry) => entry.id === systemId);
      if (!system) return;
      const out = new THREE.Vector3(direction.x ?? 0, direction.y ?? 0, direction.z ?? 0);
      if (out.lengthSq() < 1e-6) return;
      const target = new THREE.Vector3(system.x, system.y, system.z);
      const distance = camera.position.distanceTo(controls.target) || 1600;
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(out.normalize(), distance);
      controls.update();
    },
    /** The fitted shot of the whole galaxy — what a middle click asks for. */
    resetShot,
    /**
     * Where the eye is, for a probe: eye, target and the distance between them. The two views
     * report it the same way, so one reading can be compared with the other.
     */
    view() {
      return {
        eye: camera.position.toArray().map((value) => Math.round(value)),
        target: controls.target.toArray().map((value) => Math.round(value)),
        distance: Math.round(camera.position.distanceTo(controls.target)),
        perPixel: Math.round(worldPerPixel() * 100) / 100,
      };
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
      if (cloud) {
        scene.remove(cloud.group);
        cloud.dispose();
        cloud = null;
      }
      renderer.dispose();
    },
  };
}
