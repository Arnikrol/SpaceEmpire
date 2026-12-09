/**
 * The battle view: one system's fight, drawn in three dimensions.
 *
 * The owner asked for a fight that reads like the Battleships arena but is played by hand
 * in turns (translated): *"we move ships in 3D space in a turn game … we target enemy
 * units by clicking a skill and then picking a target"*. So this module draws and
 * reports clicks — it never decides anything. `game.js` turns a click into an action and
 * the server says whether it happened.
 *
 * Every model is normalised on load (`model-art.js`), and anything that fails to load is
 * replaced by a procedural hull of the same silhouette family, so a fight is playable
 * before a single megabyte of art has arrived.
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  BATTLE, BATTLE_HULLS, FACE_LABELS, SECTOR_SCALE, SHIELD_FACES, WEAPONS, angleBetween, attitudeOf, bearingFace,
  courseNeedsTurn, coursePoints, courseReach, forwardOf, gunReady, hitChance, hullLengthOf, hullOf, leadPoint, maxHullOf,
  predictCourse, predictPath, rotateToward, turnBudgetOf, turnRadiusOf, upOf,
} from './tactical-rules.js';
import { fitModel, loadModel } from './model-art.js';
import { buildBelt, createRockArt, rockMapsPixels } from './asteroid-art.js';
import { createNebulaBankField, createNebulaSky } from './nebula-art.js';
import { boxOf, hullsInBox } from './selection.js';
import { createCombatVfx } from './vfx-combat.js';
import { PLUME_ART } from './plume-art.js';
import { plumeFor } from './plume-thrust.js';
import { createPlumeMaterial, plumeStyleFrom, tickPlumeMaterial } from './plume-styles.js';
import { CLASS_PROFILE, FLIGHT_GEARS, FLIGHT_SCALE, planFlight, stepFlight } from './flight-model.js';
import { SECTOR_REACH } from './scale.js';
import { WORLD_SHARE, WORLD_STANDOFF, discPixels, discShare } from './glass.js';

const SEAT_FALLBACK = { 0: 0x4fd1c5, 1: 0xf56565, 2: 0xecc94b, 3: 0xa78bfa };

/** A face's charge as a colour: full is cold blue, empty is hot red. */
function faceColour(share) {
  const t = Math.max(0, Math.min(1, share));
  return new THREE.Color(0xf56565).lerp(new THREE.Color(0x63b3ed), t).getHex();
}

/** Where each face sits on the hull's own ring, in radians off the nose. */
const FACE_ANGLE = Object.freeze({ fore: 0, starboard: Math.PI / 2, aft: Math.PI, port: -Math.PI / 2 });
/** Half the arc one face covers; the quarters are left open so the edges read. */
const ARC_HALF = Math.PI / 4.5;

/**
 * Point a fitted model down its heading. The models are authored nose-along-+x and deck-up, so
 * the hull's own frame — forward, up, and the cross that completes it — is laid under the model.
 * Euler angles in the camera's frame would make a hull roll when it climbed; this does not.
 * `roll` (radians about the nose) is the actors' channel, so a brace can lay a hull flat.
 */
function poseHull(node, yaw, pitch, roll = 0) {
  const nose = forwardOf({ yaw, pitch });
  const deck = upOf({ yaw, pitch });
  const forward = new THREE.Vector3(nose.x, nose.y, nose.z).normalize();
  const up = new THREE.Vector3(deck.x, deck.y, deck.z).normalize();
  if (roll) up.applyAxisAngle(forward, roll);
  const side = new THREE.Vector3().crossVectors(forward, up).normalize();
  node.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(forward, up, side));
}

const TAU = Math.PI * 2;
const clamp01 = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
const ease = {
  outCubic: (t) => 1 - (1 - t) ** 3,
  inCubic: (t) => t ** 3,
  inOutCubic: (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2),
};

/**
 * The arena's ship actors, ported: every action a hull can take is motion on the hull, and
 * the channels are summed on top of its flight pose. The numbers are the arena's own — the
 * fractions are of the hull's drawn length, so a capital lurches as far as a fighter does,
 * in proportion.
 */
const ACTOR_ACTIONS = Object.freeze({
  // Lean into the shot while the banks charge.
  charge: {
    duration: 0.62,
    channel: (t) => ({ pitch: -0.14 * ease.outCubic(t) }),
  },
  // Kick back along the hull's own axis, with a small nose-up hop.
  fire: {
    duration: 0.45,
    channel: (t) => ({ fore: -0.32 * Math.sin(Math.PI * t), pitch: 0.05 * Math.sin(Math.PI * t) }),
  },
  // Taking a hit: high-frequency judder that decays quadratically.
  hit: {
    duration: 0.8,
    channel: (t) => {
      const decay = (1 - t) * (1 - t);
      return {
        side: Math.sin(t * 63) * 0.26 * decay,
        lift: Math.sin(t * 47 + 1.1) * 0.2 * decay,
        fore: Math.sin(t * 39 + 2.3) * 0.18 * decay,
        roll: Math.sin(t * 57) * 0.2 * decay,
        pitch: Math.sin(t * 41) * 0.12 * decay,
      };
    },
  },
  // Slipping out of the line of fire: slide sideways and roll away.
  evade: {
    duration: 0.7,
    channel: (t) => {
      const wave = Math.sin(Math.PI * t);
      return { side: 1.2 * ease.outCubic(t), roll: -0.6 * wave, pitch: 0.1 * wave };
    },
  },
  // Presenting the shields: roll flat and give a little ground.
  brace: {
    duration: 0.85,
    channel: (t) => {
      const wave = Math.sin(Math.PI * t);
      return { fore: -0.32 * wave, roll: 0.18 * wave };
    },
  },
  // Death: tumble away from the arena and sink out of frame; the last pose holds.
  destroyed: {
    duration: 2.6,
    hold: true,
    channel: (t) => ({
      lift: -1.8 * ease.outCubic(t),
      fore: -2.6 * ease.outCubic(t),
      pitch: 1.1 * ease.inOutCubic(t),
      roll: 2.6 * ease.inOutCubic(t),
    }),
  },
});

/** One hull's animation state: channels the game plays, summed by the render loop. */
class HullActor {
  constructor() {
    this.channels = [];
    this.time = 0;
  }

  /** Replaying the same action restarts it instead of stacking a second copy. */
  play(action) {
    const spec = ACTOR_ACTIONS[action];
    if (!spec) return;
    this.channels = this.channels.filter((channel) => channel.action !== action);
    this.channels.push({ action, age: 0, duration: spec.duration });
  }

  /** Advance the channels and return the pose they add to the hull's flight pose. */
  update(dt) {
    this.time += dt;
    let side = 0;
    let lift = 0;
    let fore = 0;
    let pitch = 0;
    let roll = 0;
    let yaw = 0;
    for (let i = this.channels.length - 1; i >= 0; i -= 1) {
      const channel = this.channels[i];
      const spec = ACTOR_ACTIONS[channel.action];
      channel.age += dt;
      const t = clamp01(channel.age / channel.duration);
      const pose = spec.channel(t);
      side += pose.side ?? 0;
      lift += pose.lift ?? 0;
      fore += pose.fore ?? 0;
      pitch += pose.pitch ?? 0;
      roll += pose.roll ?? 0;
      yaw += pose.yaw ?? 0;
      if (channel.age >= channel.duration) {
        if (spec.hold) channel.age = channel.duration;
        else this.channels.splice(i, 1);
      }
    }
    // Idle: a slow roll and a slower sway, so a parked hull is never frozen.
    roll += Math.sin(this.time * 0.45) * 0.03;
    yaw += Math.sin(this.time * 0.31) * 0.04;
    return { side, lift, fore, pitch, roll, yaw };
  }
}

/** Degrees a hull must swing from `from` to `to`, the short way round. */
const yawDelta = (from, to) => {
  let delta = (to - from + Math.PI) % TAU;
  if (delta < 0) delta += TAU;
  return delta - Math.PI;
};

/**
 * Put a hull group at its flight pose plus whatever the actor channels add. The offsets are in
 * the hull's own frame and in units of the hull's own length, so the same channel reads the
 * same on a fighter and on a titan.
 */
function poseNode(node, pose = null) {
  const base = node.base;
  if (!base) return;
  const p = pose ?? { side: 0, lift: 0, fore: 0, pitch: 0, roll: 0, yaw: 0 };
  poseHull(node.fitted, base.yaw + p.yaw, base.pitch + p.pitch, (base.roll ?? 0) + p.roll);
  const nose = forwardOf({ yaw: base.yaw, pitch: base.pitch });
  const deck = upOf({ yaw: base.yaw, pitch: base.pitch });
  const forward = new THREE.Vector3(nose.x, nose.y, nose.z).normalize();
  const up = new THREE.Vector3(deck.x, deck.y, deck.z).normalize();
  const side = new THREE.Vector3().crossVectors(forward, up).normalize();
  node.group.position.set(base.x, base.y, base.z)
    .addScaledVector(forward, p.fore * node.length)
    .addScaledVector(up, p.lift * node.length)
    .addScaledVector(side, p.side * node.length);
}

/**
 * The arena's gun styles, one row per gun: the colour a bolt is drawn in and its width. The
 * colours are the Battleships arena's own `BOLT_STYLE`, so the two games fire the same light.
 */
const BOLT_STYLE = Object.freeze({
  'pulse-repeater': Object.freeze({ width: 0.12, color: 0xffc06a, bolts: 2 }),
  'seeker-missile': Object.freeze({ width: 0.2, color: 0xa8ff9c }),
  'swarm-rockets': Object.freeze({ width: 0.15, color: 0xb6e4ff }),
  'pulse-lance': Object.freeze({ width: 0.16, color: 0xffd28a, bolts: 2 }),
  'photon-torpedo': Object.freeze({ width: 0.24, color: 0xff9a4a }),
  'ion-burst': Object.freeze({ width: 0.2, color: 0x86d8ff }),
  'plasma-barrage': Object.freeze({ width: 0.18, color: 0xb4ff7a }),
  'mass-driver': Object.freeze({ width: 0.14, color: 0xffe4a3 }),
  'singularity-lance': Object.freeze({ width: 0.26, color: 0xc77bff }),
});
const BOLT_FALLBACK = Object.freeze({ width: 0.14, color: 0xffc06a });
/** The arena's warheads: a plasma body, a flare, a ribbon and a spark trail. */
const WARHEAD_GUNS = Object.freeze(new Set([
  'swarm-rockets', 'seeker-missile', 'photon-torpedo', 'plasma-barrage', 'singularity-lance',
]));
const SHIELD_COLOUR = 0x6fd2ff;
const PHASER_CORE = 0xfff2c9;
/**
 * SpaceEmpire draws a battle hull at `hullLengthOf(type) × hullScale` (5.9), while the arena's
 * effects are written in its own model units. This is the factor between them — the same
 * "lengths scale, ratios do not" rule the sector itself was rescaled by (SECTOR_SCALE 20 ×
 * hullScale 5.9) — so a beam, a blast and a spark sit against a hull exactly where the arena
 * put them.
 */
const FX_WORLD_SCALE = SECTOR_SCALE * 5.9;


/**
 * A hull shape for a ship we have no model for: cheap, readable, and obviously not art.
 *
 * The shape follows the *role*, not just the class, because seven of the twelve classes wait for
 * their downloaded art and a miner that reads as a fighter is a miner nobody can tell apart on the
 * map. Every shape is built from boxes, cones and cylinders around the same convention as the
 * models: nose along +x, deck up.
 */
function proceduralHull(type, colour, length = 100) {
  const material = new THREE.MeshStandardMaterial({ color: colour, emissive: new THREE.Color(colour).multiplyScalar(0.25), roughness: 0.55, metalness: 0.2 });
  const group = new THREE.Group();
  const add = (geometry, x = 0, y = 0, z = 0, spin = 0) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    if (spin) mesh.rotation.z = spin;
    group.add(mesh);
    return mesh;
  };
  const nose = () => add(new THREE.ConeGeometry(length * 0.16, length, 6), 0, 0, 0, -Math.PI / 2);

  if (type === 'militia') {
    add(new THREE.TorusGeometry(length * 0.27, length * 0.0625, 8, 24));
    add(new THREE.BoxGeometry(length * 0.0625, length * 0.0625, length));
    return group;
  }
  if (type === 'miner') {
    // A working hull: a heavy spine, ore tanks down each flank, and a drill on the nose.
    add(new THREE.BoxGeometry(length * 0.72, length * 0.14, length * 0.18));
    for (const z of [-1, 1]) {
      const tank = add(new THREE.CylinderGeometry(length * 0.1, length * 0.1, length * 0.46, 10), -length * 0.1, 0, z * length * 0.16, -Math.PI / 2);
      tank.rotation.z = Math.PI / 2;
    }
    add(new THREE.ConeGeometry(length * 0.09, length * 0.2, 8), length * 0.42, 0, 0, -Math.PI / 2);
    return group;
  }
  if (type === 'transport') {
    // Containers on a spine: the silhouette of a full hold.
    add(new THREE.BoxGeometry(length * 0.86, length * 0.1, length * 0.1));
    for (let i = 0; i < 4; i += 1) {
      add(new THREE.BoxGeometry(length * 0.17, length * 0.16, length * 0.3), length * (0.26 - i * 0.19), 0, 0);
    }
    return group;
  }
  if (type === 'research') {
    // A spindle with a dish: built to look at things, not to shoot them.
    add(new THREE.CylinderGeometry(length * 0.09, length * 0.05, length * 0.82, 10), 0, 0, 0, -Math.PI / 2);
    add(new THREE.SphereGeometry(length * 0.13, 12, 8), length * 0.3, 0, 0);
    const dish = add(new THREE.CylinderGeometry(length * 0.2, length * 0.02, length * 0.06, 14), -length * 0.16, length * 0.06, 0);
    dish.rotation.z = Math.PI / 2.4;
    return group;
  }
  if (type === 'carrier') {
    // A slab with a flight deck: the widest hull in the game.
    add(new THREE.BoxGeometry(length, length * 0.14, length * 0.34));
    add(new THREE.BoxGeometry(length * 0.62, length * 0.2, length * 0.42), length * 0.08, length * 0.02, 0);
    add(new THREE.BoxGeometry(length * 0.24, length * 0.08, length * 0.5), -length * 0.3, -length * 0.02, 0);
    return group;
  }
  if (type === 'battleship' || type === 'titan') {
    // Gun decks down the spine, in blocks: the more blocks, the heavier the ship reads.
    const blocks = type === 'titan' ? 4 : 3;
    add(new THREE.BoxGeometry(length * 0.9, length * 0.16, length * 0.26));
    for (let i = 0; i < blocks; i += 1) {
      add(new THREE.BoxGeometry(length * 0.12, length * 0.1, length * 0.3), length * (0.3 - i * 0.2), length * 0.11, 0);
      for (const z of [-1, 1]) {
        add(new THREE.CylinderGeometry(length * 0.012, length * 0.012, length * 0.16, 6), length * (0.34 - i * 0.2), length * 0.11, z * length * 0.09, -Math.PI / 2);
      }
    }
    nose();
    return group;
  }
  // The fighters and escorts: a dart with a wing, as before.
  nose();
  add(new THREE.BoxGeometry(length * 0.28, length * 0.05, length * 0.36), -length * 0.18);
  if (type === 'frigate' || type === 'destroyer' || type === 'cruiser') {
    for (const z of [-1, 1]) add(new THREE.BoxGeometry(length * 0.34, length * 0.06, length * 0.06), -length * 0.1, 0, z * length * 0.15);
  }
  return group;
}

export function createBattleView({ canvas, container, onPick, onGround, onMarquee, onCourse, onCoursePoint, onFlight, onZoomIn = null, onZoomOut = null, onWorld = null } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x04070e, 1);
  // The arena renders through ACES with the exposure at 1: it is what keeps a lit rock's
  // highlights from clipping to white and what gives the belt its tonal range.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.outputColorSpace = THREE.SRGBColorSpace;

  const labelRenderer = new CSS2DRenderer();
  labelRenderer.domElement.style.position = 'absolute';
  labelRenderer.domElement.style.inset = '0';
  labelRenderer.domElement.style.pointerEvents = 'none';
  container.append(labelRenderer.domElement);

  const scene = new THREE.Scene();
  // A sector is a sphere of radius `BATTLE.arenaRadius`, twenty times the half-arena it used to
  // be, so the eye and the clip planes are lengths too: near is a thousandth of the map and far
  // reaches past the star shell (2.79 radii) even from the wheel's farthest, so the sky stays
  // drawn when the captain pulls all the way out and then pans the mark towards the shell.
  const camera = new THREE.PerspectiveCamera(50, 1, BATTLE.arenaRadius / 2400, BATTLE.arenaRadius * 10);
  camera.position.set(420, 520, 760);

  /**
   * The arena's post chain, ported: the scene renders into a half-float target, so a beam's
   * core stays above 1.0 until UnrealBloomPass turns it into glare instead of a clipped white
   * stripe, and OutputPass applies tone mapping and the sRGB transfer once at the end. The
   * bloom values are the arena's own (`bloom: 0.48 / 0.72 / 0.72`).
   */
  const BLOOM = Object.freeze({ base: 0.48, radius: 0.72, threshold: 0.72, pulse: 1.5 });
  const sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    samples: renderer.getPixelRatio() > 2 ? 2 : 4,
  });
  const composer = new EffectComposer(renderer, sceneTarget);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(1, 1);
  composer.addPass(new RenderPass(scene, camera));
  const bloomPass = new UnrealBloomPass(new THREE.Vector2(1, 1), BLOOM.base, BLOOM.radius, BLOOM.threshold);
  composer.addPass(bloomPass);
  composer.addPass(new OutputPass());

  /**
   * The arena's camera, ported: the **right button orbits** and a released orbit keeps its angle
   * (ADR-0125), the **wheel is the only zoom** (ADR-0094). The buttons are off the orbit so the
   * **left one is the marking hand** — press and hold to grow the square that marks a swarm, a
   * click to mark one hull — and the **middle one carries the work the left used to do**: press
   * one of the captain's hulls and drag its mark to fly it, drag bare space to slide the view,
   * and a middle click on nothing still puts the view back on the fitted shot (ADR-0099).
   */
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.dampingFactor = 0.09;
  // The wheel dollies **toward the pointer**, not toward the scene's middle: a sector is framed
  // on its world, and a fleet orbits tens of thousands of units out — zooming at a hull used to
  // pull the eye toward the world and leave the fleet the same size on the glass. Now the wheel
  // walks the target to whatever it is pointed at.
  controls.zoomToCursor = true;
  // And it goes close enough to read the hull: one fighter is 840 u long, so 30 x the ruler puts
  // the eye inside its own length and a whole squadron fills the frame (it was 90, three fighter
  // lengths away with no way nearer).
  controls.minDistance = 30 * SECTOR_SCALE;
  // A wheel notch dollies 1.8 x further than the arena's 1: the sector spans 570 000 u and a hull
  // is 840, so the range a captain crosses with the wheel is enormous, and the arena's pace made
  // the fleet feel unreachable.
  controls.zoomSpeed = 1.8;
  // The wheel reaches four times farther out than the arena's 3 000: a shot fitted to a full
  // fleet of the twenty-times sector asks for about three and a half radii (167 000 u for eleven
  // capitals), and OrbitControls clamps every fitted shot to this ceiling just like a wheel dolly.
  // The ceiling scales with the sector's reach, or the fitted shot of a ten-times-larger board
  // would be clamped back to a third of it and the board would not fit on the glass at all.
  controls.maxDistance = 12000 * SECTOR_SCALE * SECTOR_REACH;
  controls.maxPolarAngle = Math.PI * 0.94;
  controls.target.set(0, 0, 0);
  controls.mouseButtons = { LEFT: null, MIDDLE: null, RIGHT: THREE.MOUSE.ROTATE };
  controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_ROTATE };
  /**
   * The sector's stops are doors in a chain of maps (the owner, 2026-12-01: *"galaxy scrolls into sector from
   * sector into surface map"*): the wheel that keeps pulling away at the far stop returns to the galaxy. The door
   * *into* the surface is not a stop at all — it is what the glass shows, measured in `frame`: the world opens when
   * its disc covers more than `WORLD_SHARE` of the screen (the owner: *"switch to the planet surface when more then
   * 60% of the screen is covered by the planet surface"*). A **battle** is not on that chain — a fight is left with
   * its own button, not by accident with the wheel.
   */
  canvas.addEventListener('wheel', (event) => {
    if (battle?.kind === 'battle') return;
    const distance = camera.position.distanceTo(controls.target);
    if (event.deltaY > 0 && onZoomOut && distance >= controls.maxDistance - 1) onZoomOut();
  }, { passive: true });
  // Once the captain has touched the orbit, the camera is his: nothing reframes it behind his back.
  controls.addEventListener('start', () => { orbited = true; });

  /**
   * The world as the glass sees it: how much of the viewport its disc covers (0 to 1) and how far
   * the eye is from its middle. This is the sector's door into the surface map, so it is measured
   * on the projection rather than on a range (see `glass.js`).
   */
  const worldAt = new THREE.Vector3();
  const worldEye = new THREE.Vector3();
  function worldDisc() {
    const world = battle?.world ?? null;
    const width = container.clientWidth || 0;
    const height = container.clientHeight || 0;
    if (!world || width < 2 || height < 2) return { share: 0, away: Infinity, inside: false };
    const radius = Number(world.radius) || 120 * SECTOR_SCALE;
    worldAt.set(0, Number(world.y) || 0, 0);
    const away = camera.position.distanceTo(worldAt);
    // An eye inside the world sees no world at all — a scene's first frames open on the camera's
    // default seat, which is well inside a 22 000-unit planet, and that is not a dive.
    const inside = !(away > radius);
    // `updateMatrixWorld` refreshes the inverse too, and the frame has not been rendered yet.
    camera.updateMatrixWorld();
    worldEye.copy(worldAt).applyMatrix4(camera.matrixWorldInverse);
    if (inside || worldEye.z >= 0) return { share: 0, away, inside };
    const pixels = discPixels({ radius, away, fov: camera.fov, height });
    worldAt.project(camera);
    const share = discShare({
      centreX: (worldAt.x * 0.5 + 0.5) * width,
      centreY: (0.5 - worldAt.y * 0.5) * height,
      radius: pixels,
      width,
      height,
    });
    return { share, away, inside };
  }

  /**
   * Put the eye back out of the world, on its own bearing. Coming out of the surface map the camera
   * is *inside* the planet — it was inside when the ground opened — and a sector seen from inside a
   * world is nothing but backfaces. So the view steps out to `WORLD_STANDOFF` radii, which is under
   * the share the door opens at: the planet is in frame, and diving back in is one wheel away.
   */
  function backOffWorld(direction = null) {
    const world = battle?.world ?? null;
    if (!world) return;
    const radius = Number(world.radius) || 120 * SECTOR_SCALE;
    worldAt.set(0, Number(world.y) || 0, 0);
    const bearing = camera.position.clone().sub(worldAt);
    // A bearing from the surface map wins: the eye steps out of the ground to the side it was standing on, so the
    // two maps agree about where the planet's north is. Without one the sector keeps the angle it already held.
    if (direction) bearing.set(direction.x ?? 0, direction.y ?? 0, direction.z ?? 0);
    if (bearing.lengthSq() < 1e-6) bearing.copy(SHOT_DIRECTION);
    bearing.normalize();
    controls.target.copy(worldAt);
    camera.position.copy(worldAt).addScaledVector(bearing, radius * WORLD_STANDOFF);
    controls.update();
  }

  /** The direction the default shot is taken from: three-quarters high, off one shoulder. */
  const SHOT_DIRECTION = new THREE.Vector3(0.55, 0.62, 0.56).normalize();
/**
 * A sector is aimed at, not fought in: a course is laid by naming a place on the fleet's own
 * plane, so the opening shot looks down on that plane steeply enough for the ground to read as a
 * disc the pointer can name any part of. From the fight's shallower angle the far half of the
 * board lies behind the world's own silhouette, a few pixels wide, and cannot be clicked at all.
 */
const SHOT_DIRECTION_SECTOR = new THREE.Vector3(0.42, 0.80, 0.44).normalize();
  /** Set the first time the captain touches the orbit, so a late art load does not move his view. */
  let orbited = false;

  /**
   * The fitted shot (ADR-0075): walk the camera outward until every corner of every hull in the
   * frame projects inside ±0.94. A sphere around the midpoint is what clips the near hull, so
   * the corners are tested, not the radius.
   */
  /** The corner of a cube that touches a sphere: `fitShot` tests corners, so a round reach is
   *  handed to it as the box that encloses the same sphere, or the shot is 1.7× too wide. */
  const BOX_OF_SPHERE = 1 / Math.sqrt(3);

  function fitShot(points, direction = SHOT_DIRECTION) {
    if (!points.length) return { target: new THREE.Vector3(), distance: 900 };
    const target = points.reduce((sum, point) => sum.add(point), new THREE.Vector3()).multiplyScalar(1 / points.length);
    const corners = [];
    for (const point of points) {
      for (const dx of [-1, 1]) for (const dy of [-1, 1]) for (const dz of [-1, 1]) {
        corners.push(new THREE.Vector3(point.x + dx * point.size, point.y + dy * point.size, point.z + dz * point.size));
      }
    }
    const probe = camera.clone();
    probe.aspect = camera.aspect || 1.6;
    const dir = direction.clone().normalize();
    let distance = 90 * SECTOR_SCALE;
    for (let step = 0; step < 260; step += 1) {
      probe.position.copy(target).addScaledVector(dir, distance);
      probe.lookAt(target);
      probe.updateMatrixWorld(true);
      probe.updateProjectionMatrix();
      const fits = corners.every((corner) => {
        const ndc = corner.clone().project(probe);
        return Math.abs(ndc.x) <= 0.94 && Math.abs(ndc.y) <= 0.94 && ndc.z <= 1;
      });
      if (fits) break;
      distance *= 1.04;
    }
    // A little air around the shot: the arena frames both hulls with room to see them fly.
    return { target, distance: distance * 1.15 };
  }

  /** Every hull worth having in shot, with the radius the corner test needs. */
  function shotPoints(ids = null) {
    if (!battle) return [];
    const ships = (battle.ships ?? []).filter((ship) => hullOf(ship) > 0);
    const chosen = ids ? ships.filter((ship) => ids.includes(ship.id)) : ships;
    const list = chosen.length ? chosen : ships;
    const scale = Number(battle.hullScale) || 1;
    return list.map((ship) => ({
      x: ship.x,
      y: ship.y,
      z: ship.z,
      size: Math.max(40 * SECTOR_SCALE, (hullLengthOf(ship.type) * scale) / 2),
    }));
  }

  /** Put the camera on the fitted shot, keeping whatever direction the captain has orbited to. */
  function frameShot(ids = null, direction = null) {
    const points = shotPoints(ids);
    // What is framed is the room the captain may fly in: a sector's board — the reach a course is
    // allowed, `battle.board` — and a battle's hulls. The world is added when neither names a
    // thing, because it is the biggest thing on the map and a shot fitted only to the hulls
    // drives the camera into it.
    const world = battle?.world;
    const board = battle?.kind === 'sector' ? Number(battle?.board) || 0 : 0;
    if (!ids && board > 0) {
      points.length = 0;
      points.push({ x: 0, y: Number(world?.y) || 0, z: 0, size: board * BOX_OF_SPHERE });
    } else if (!ids && world) {
      points.push({ x: 0, y: Number(world.y) || 0, z: 0, size: Number(world.radius) || 120 * SECTOR_SCALE });
    }
    const away = direction
      ?? camera.position.clone().sub(controls.target).normalize();
    const { target, distance } = fitShot(points, away.lengthSq() ? away : SHOT_DIRECTION);
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(away.lengthSq() ? away : SHOT_DIRECTION, distance);
    controls.update();
  }

  // The arena's three lights, to the colour and the strength (ADR-0189): a cold ambient that
  // is nearly nothing, a hard white key along the sun's bearing and a blue fill from
  // below-behind that separates a hull from black space. A rock lit from every direction has no
  // terminator, and a rock with no terminator reads as a lump of clay.
  scene.add(new THREE.AmbientLight(0x2b3f66, 0.5));
  const key = new THREE.DirectionalLight(0xffffff, 3.4);
  key.position.set(1300, 1800, 1100);
  scene.add(key);
  const fill = new THREE.DirectionalLight(0x6f8bff, 1.1);
  fill.position.set(-1600, -800, -1400);
  scene.add(fill);
  // The engagement zone used to be drawn as a disc of faint rings — a "circular plate" lying under
  // the sector. The owner asked for it gone (2026-11-30): space is space, and the hulls and the
  // stones say where the edges are. The floor mesh is kept, invisible, because the pointer's
  // ground raycast still expects a plane to land on.
  const zone = new THREE.Group();
  const floor = new THREE.Mesh(
    new THREE.CircleGeometry(BATTLE.arenaRadius, 64),
    new THREE.MeshBasicMaterial({ color: 0x081521, transparent: true, opacity: 0, side: THREE.DoubleSide }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.userData.ground = true;
  floor.visible = false;
  zone.add(floor);
  scene.add(zone);

  // A sky of stars, not a cloud of dots: a soft sprite, a colour per star and a size that says
  // how bright it is. The fight happens in a system, and the system has a sky.
  {
    const count = 1800;
    const positions = new Float32Array(count * 3);
    const colours = new Float32Array(count * 3);
    const sizes = new Float32Array(count);
    let seed = 0x9e3779b9;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const tints = [[0.72, 0.82, 1], [1, 1, 1], [1, 0.93, 0.78], [1, 0.82, 0.8], [0.85, 0.9, 1]];
    for (let i = 0; i < count; i += 1) {
      const u = random() * 2 - 1;
      const theta = random() * Math.PI * 2;
      const r = BATTLE.arenaRadius * (1.72 + random() * 1.07);
      const s = Math.sqrt(1 - u * u);
      positions[i * 3] = Math.cos(theta) * s * r;
      positions[i * 3 + 1] = u * r;
      positions[i * 3 + 2] = Math.sin(theta) * s * r;
      const tint = tints[Math.floor(random() * tints.length)];
      const bright = 0.55 + random() * 0.45;
      colours[i * 3] = tint[0] * bright;
      colours[i * 3 + 1] = tint[1] * bright;
      colours[i * 3 + 2] = tint[2] * bright;
      sizes[i] = random() < 0.06 ? 7 + random() * 5 : 1.6 + random() * 2.6;
    }
    // The sprite: a soft round core with a halo, generated once.
    const sprite = document.createElement('canvas');
    sprite.width = 64;
    sprite.height = 64;
    const brush = sprite.getContext('2d');
    const glow = brush.createRadialGradient(32, 32, 0, 32, 32, 32);
    glow.addColorStop(0, 'rgba(255,255,255,1)');
    glow.addColorStop(0.28, 'rgba(255,255,255,0.85)');
    glow.addColorStop(0.6, 'rgba(255,255,255,0.18)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    brush.fillStyle = glow;
    brush.fillRect(0, 0, 64, 64);
    const spriteMap = new THREE.CanvasTexture(sprite);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(colours, 3));
    const material = new THREE.PointsMaterial({
      size: 4, sizeAttenuation: false, map: spriteMap, vertexColors: true,
      transparent: true, opacity: 0.95, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    // Per-star size needs a shader tweak: three's PointsMaterial has one uniform size, so an
    // attribute of its own is folded in, leaving the material's sprite and colours alone.
    material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('uniform float size;', 'uniform float size;\nattribute float aSize;')
        .replace('gl_PointSize = size;', 'gl_PointSize = aSize;');
    };
    geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    const sky = new THREE.Points(geometry, material);
    scene.add(sky);
  }

  const shipGroup = new THREE.Group();
  const markerGroup = new THREE.Group();
  const worldGroup = new THREE.Group();
  const sectorGroup = new THREE.Group();
  const rangeGroup = new THREE.Group();
  const previewGroup = new THREE.Group();
  // The orbital economy's own layer: field rings, station hubs, modules, platforms and scoops.
  // It is a sibling of the sector's groups, so a fight can open without disturbing it.
  const econGroup = new THREE.Group();
  scene.add(worldGroup, sectorGroup, rangeGroup, shipGroup, markerGroup, previewGroup, econGroup);

  /**
   * The Battleships effects engine, whole: pooled beams and torpedoes, shield shells, sparks,
   * smoke, fireballs and shockwaves. `worldScale` turns its arena-unit lengths into this
   * sector's world units, so every effect keeps the proportion the arena tuned.
   */
  const combat = createCombatVfx({
    scene,
    camera,
    shake: (strength) => addShake(strength),
    flash: (strength) => screenFlash(strength),
    flashLights: 4,
    worldScale: FX_WORLD_SCALE,
  });
  combat.prewarm({ renderer });

  /** The arena's screen flash: the whole lens blooms for a hit, then fades in 260 ms. */
  const flashEl = document.createElement('div');
  flashEl.className = 'battle-flash';
  flashEl.setAttribute('aria-hidden', 'true');
  container.append(flashEl);
  function screenFlash(strength = 0.55) {
    flashEl.style.transition = 'none';
    flashEl.style.opacity = String(strength);
    // Force a reflow so the fade starts from the flashed value.
    void flashEl.offsetWidth;
    flashEl.style.transition = 'opacity 260ms ease-out';
    flashEl.style.opacity = '0';
  }

  /** Camera shake: a few frames of jitter on the lens, added and taken back inside one frame. */
  let shake = 0;
  function addShake(strength = 0.3) {
    shake = Math.min(1.4, shake + strength);
  }

  /** The blast's own flash out of the post chain; `frame` decays it back to rest. */
  function bloomPulse(amount = BLOOM.pulse) {
    bloomPass.strength = Math.max(bloomPass.strength, amount);
  }

  /**
   * The flame, as the arena draws it now: the same crossed fins and hot centre card, on the same
   * anchor and the same `plumeFor` throttle curve — but painted by `plume-styles.js`, so the gas
   * *moves*. The owner asked for the Battleships flame on 2026-12-01; `?plume=art` puts the
   * painted Starfury texture back, and `?plume=rs25` or `?plume=raptor` change the engine.
   */
  const plumeStyleChoice = typeof location === 'undefined' ? plumeStyleFrom('') : plumeStyleFrom(location.search);
  const plumeLoader = new THREE.TextureLoader();
  const plumeMaps = {
    base: plumeLoader.load('./art/plume-base.webp'),
    emissive: plumeLoader.load('./art/plume-emissive.webp'),
    centreBase: plumeLoader.load('./art/centre-base.webp'),
    centreEmissive: plumeLoader.load('./art/centre-emissive.webp'),
  };
  for (const map of Object.values(plumeMaps)) {
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = 4;
  }
  const plumeGeometryOf = (art) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(art.positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(art.uvs, 2));
    geometry.setIndex(art.indices);
    geometry.computeBoundingSphere();
    return geometry;
  };

  /** One engine flame at the hull's stern, built in the hull's own frame. */
  function makePlume(length) {
    const flame = new THREE.Group();
    const painted = (base, emissive) => new THREE.MeshStandardMaterial({
      map: plumeMaps[base],
      emissiveMap: plumeMaps[emissive],
      emissive: 0xffffff,
      emissiveIntensity: 1,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const shade = plumeStyleChoice.procedural
      ? (part) => createPlumeMaterial(THREE, plumeStyleChoice, part)
      : null;
    flame.add(
      new THREE.Mesh(plumeGeometryOf(PLUME_ART.plume), shade ? shade('outer') : painted('base', 'emissive')),
      new THREE.Mesh(plumeGeometryOf(PLUME_ART.centre), shade ? shade('inner') : painted('centreBase', 'centreEmissive')),
    );
    // The models are authored nose-along +x, and the flame's own axis is +z: turn it aft.
    flame.position.set(-length * 0.48, 0, 0);
    flame.rotation.y = -Math.PI / 2;
    flame.userData.procedural = plumeStyleChoice.procedural;
    return flame;
  }

  /** The throttle, as the flame shows it: length first, then girth, then the light. */
  function updatePlume(node) {
    const flame = node.plume;
    if (!flame) return;
    const throttle = plumeFor(Math.max(0, Math.min(1, node.throttle ?? 0)));
    const width = node.length * 0.02 * throttle.girth;
    flame.scale.set(width, width, node.length * 0.14 * throttle.drive);
    const time = performance.now() / 1000;
    for (const mesh of flame.children) {
      // The shader's flame is lit by its own uniforms; the painted one by its material. Both
      // answer the same `plumeFor` curve, so a throttled-down drive reads the same either way.
      if (flame.userData.procedural) {
        mesh.material.uniforms.uOpacity.value = 0.45 + 0.55 * throttle.light;
        tickPlumeMaterial(mesh.material, time, throttle.thrust);
      } else {
        mesh.material.opacity = 0.35 + 0.65 * throttle.light;
        mesh.material.emissiveIntensity = 0.7 + 2.6 * throttle.light;
      }
    }
  }

  /** One animation state per hull, and the hulls whose death has already been played. */
  const actors = new Map();
  const wrecked = new Set();
  function actorFor(shipId) {
    let actor = actors.get(shipId);
    if (!actor) {
      actor = new HullActor();
      actors.set(shipId, actor);
    }
    return actor;
  }

  /**
   * A hull coming apart: every visible mesh of the losing ship is detached in world space and
   * thrown, so the model really breaks up instead of fading out. The geometry is shared with
   * the cached model, so the pieces are removed rather than disposed.
   */
  function shipBreakup(source, { duration = 2.2, speed = 3.6 } = {}) {
    const centre = source.getWorldPosition(new THREE.Vector3());
    source.updateMatrixWorld(true);
    const meshes = [];
    source.traverse((node) => {
      if (!node.isMesh || node.visible === false) return;
      if (!node.geometry.boundingSphere) node.geometry.computeBoundingSphere();
      const radius = node.geometry.boundingSphere?.radius ?? 0;
      meshes.push({ node, volume: radius ** 3 });
    });
    // The biggest pieces carry the silhouette; a hundred bolts flying apart is noise.
    meshes.sort((a, b) => b.volume - a.volume);
    const chunks = [];
    for (const { node } of meshes.slice(0, 26)) {
      const world = node.getWorldPosition(new THREE.Vector3());
      scene.attach(node);
      const away = world.sub(centre);
      if (away.lengthSq() < 1e-4) away.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5);
      chunks.push({
        node,
        velocity: away.normalize().multiplyScalar(speed * 0.08 * (source.userData.hullLength ?? 100) * (0.6 + Math.random() * 1.1)),
        spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(3.4),
        scale: node.scale.clone(),
      });
    }
    source.visible = false;
    const started = performance.now();
    const tick = () => {
      if (disposed) return;
      const t = clamp01((performance.now() - started) / (duration * 1000));
      const dt = 1 / 60;
      const drag = Math.exp(-dt * 0.7);
      for (const chunk of chunks) {
        chunk.velocity.multiplyScalar(drag);
        chunk.node.position.addScaledVector(chunk.velocity, dt);
        chunk.node.rotation.x += chunk.spin.x * dt;
        chunk.node.rotation.y += chunk.spin.y * dt;
        chunk.node.rotation.z += chunk.spin.z * dt;
        chunk.node.scale.copy(chunk.scale).multiplyScalar(Math.max(0.001, 1 - ease.inCubic(t)));
      }
      if (t >= 1) {
        for (const chunk of chunks) scene.remove(chunk.node);
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  const selection = new THREE.Mesh(
    new THREE.RingGeometry(30 * SECTOR_SCALE, 36 * SECTOR_SCALE, 40),
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
  );
  selection.rotation.x = -Math.PI / 2;
  selection.visible = false;
  scene.add(selection);

  /** One ring per marked hull: a swarm has to be visible as a set, not one hull at a time. */
  const markRing = new THREE.RingGeometry(40 * SECTOR_SCALE, 47 * SECTOR_SCALE, 40);
  const marked = new Set();
  const markRings = new THREE.Group();
  scene.add(markRings);

  /**
   * The course indicator: a row of small dots from every hull of the fleet to the mark, and a
   * ring on the mark itself. It is the connection the captain aims with — and it is red the
   * moment the point it points at is one the rule would refuse, so "out of range" is something
   * the eye sees before the click, not a sentence afterwards.
   */
  const COURSE_OK = 0x9fe8ff;
  const COURSE_NO = 0xff4d5f;
  const courseGroup = new THREE.Group();
  courseGroup.visible = false;
  scene.add(courseGroup);
  /**
   * A round dot: `Points` draws squares without a map, and a course made of squares reads as a
   * row of debris rather than a flight path.
   */
  const courseDot = (() => {
    const size = 64;
    const tile = document.createElement('canvas');
    tile.width = size;
    tile.height = size;
    const ctx = tile.getContext('2d');
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, 'rgba(255,255,255,1)');
    gradient.addColorStop(0.5, 'rgba(255,255,255,0.95)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
    const texture = new THREE.CanvasTexture(tile);
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  })();
  const courseDots = new THREE.Points(
    new THREE.BufferGeometry(),
    new THREE.PointsMaterial({
      color: COURSE_OK,
      map: courseDot,
      size: 7 * SECTOR_SCALE,
      sizeAttenuation: true,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    }),
  );
  const courseRing = new THREE.Mesh(
    new THREE.RingGeometry(9 * SECTOR_SCALE, 12 * SECTOR_SCALE, 40),
    new THREE.MeshBasicMaterial({ color: COURSE_OK, side: THREE.DoubleSide, transparent: true, opacity: 0.85 }),
  );
  courseRing.rotation.x = -Math.PI / 2;
  /** The mark's shadow on the plane the fleet flies in, so a climb reads as a climb. */
  const courseFoot = new THREE.Mesh(
    new THREE.RingGeometry(5 * SECTOR_SCALE, 6.5 * SECTOR_SCALE, 32),
    new THREE.MeshBasicMaterial({ color: COURSE_OK, side: THREE.DoubleSide, transparent: true, opacity: 0.45 }),
  );
  courseFoot.rotation.x = -Math.PI / 2;
  courseFoot.visible = false;
  courseGroup.add(courseDots, courseRing, courseFoot);
  /** A course held for the length of a flight: the pointer leaving the canvas does not erase it. */
  let courseLocked = false;
  let courseKey = '';

  /** The rubber band the pointer drags: a DOM box over the canvas, not a mesh. */
  const marquee = document.createElement('div');
  marquee.className = 'marquee';
  marquee.hidden = true;
  container.append(marquee);

  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  /**
   * Is the world's own body under this pixel? A plain click there is the sector's second door into the surface map,
   * beside the wheel's 60 % measurement (the owner, 2026-12-02: *"you can also click on planet to enter ground
   * map"*). The hit test runs on the click only, never on a frame.
   */
  function worldUnder(clientX, clientY) {
    if (!worldGroup.children.length) return false;
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return false;
    pointer.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    raycaster.setFromCamera(pointer, camera);
    scene.updateMatrixWorld(true);
    return raycaster.intersectObject(worldGroup, true).some((hit) => hit.object.visible);
  }
  const nodes = new Map(); // ship id -> { group, mesh }
  /**
   * The courses being flown right now: ship id -> the flight `planFlight` planned. The frame
   * loop advances them, so a hull moves on the drive's own terms — nose onto the bearing, then
   * thrust — and the plume burns as hard as the throttle it is given.
   */
  const flights = new Map();
  /**
   * Where every hull was last *drawn*. A hull never teleports: when a new scene arrives with a
   * different pose — a resolved round, a fleet the server has moved, a repaint after a course —
   * the difference is flown on the autopilot from the pose the captain was looking at, never
   * snapped to. Only a hull with no recorded pose (the first draw of a scene) simply appears,
   * because there is nothing to fly from.
   */
  const drawnAt = new Map();
  let flightWaiters = [];
  /**
   * The aim in progress in a peaceful sector: where the press landed on the plane, and how far the
   * drag has lifted it. A course is a point in three dimensions, and a mouse ray alone can only
   * ever name two of them — so the third is the drag.
   */
  let courseAim = null;
  /**
   * How far above the fleet's own plane the course is aimed, in units. A mouse ray names two
   * coordinates; this is the third one the captain holds in his hand — Shift+wheel, PageUp/PageDown,
   * or a vertical drag all move it, and every click afterwards flies to that height.
   */
  let courseLift = 0;
  /** The pointer's last place on the canvas, so the wheel can re-aim without a move. */
  let lastPointer = null;
  /** The sector's static collision bodies, rebuilt only when the terrain itself changes. */
  let bodiesCache = [];
  let bodiesKey = '';
  /** Whether the console's flight strip is showing, so a strip is not repainted after it ends. */
  let reportedFlight = false;
  /**
   * Hulls held where the eye last saw them. A course is flown to the mark and then the turns are
   * spent underneath; the server walks the fleet to the mark over those turns, so a repaint
   * between them would show a hull half-way back — the teleport this whole model exists to
   * avoid. The console pins the fleet for that window and unpins when the server has caught up.
   */
  const pinned = new Map();

  /** Hold a fleet exactly where it is drawn now, whatever a repaint is told. */
  function pinFleet(fleetId) {
    for (const [id, node] of nodes) {
      if (String(id).split('-')[0] !== String(fleetId)) continue;
      pinned.set(id, {
        x: node.base.x,
        y: node.base.y,
        z: node.base.z,
        yaw: node.base.yaw,
        pitch: node.base.pitch,
        roll: node.base.roll ?? 0,
      });
    }
  }

  /** Put a hull where its course has flown it to, so a redraw cannot undo a flight. */
  function applyFlight(shipId, node) {
    const flight = flights.get(shipId);
    if (!flight) return false;
    node.base.x = flight.x;
    node.base.y = flight.y;
    node.base.z = flight.z;
    node.base.yaw = flight.yaw;
    node.base.pitch = flight.pitch;
    node.base.roll = flight.roll;
    node.throttle = flight.throttle;
    return true;
  }

  /**
   * **No hull teleports.** When a redraw brings a pose that is not the one on the glass — the
   * server moved the hull, a round resolved, a fleet was carried forward — the hull is put back
   * where the eye last saw it and given a flight to the new pose, flown on the same
   * `flight-model` autopilot as a captain's own course: nose onto the bearing, then thrust, with
   * the plume answering the throttle.
   *
   * A jump smaller than half a hull is not a teleport, it is the pose settling; below that the
   * hull is left alone rather than twitching.
   */
  function reconcileFlight(shipId, node) {
    if (flights.has(shipId) || pinned.has(shipId)) return false;
    const seen = drawnAt.get(shipId);
    if (!seen) return false;
    const jump = Math.hypot(node.base.x - seen.x, node.base.y - seen.y, node.base.z - seen.z);
    const swing = Math.abs(yawDelta(seen.yaw, node.base.yaw));
    if (jump < Math.max(60 * SECTOR_SCALE, node.length * 0.5) && swing < 0.12) return false;
    const ship = battle?.ships?.find((entry) => entry.id === shipId);
    const profile = CLASS_PROFILE[classOf(ship?.type)] ?? CLASS_PROFILE.fighter;
    const hullRadius = Math.max(34 * SECTOR_SCALE, node.length * 0.34);
    const flight = planFlight(
      { x: seen.x, y: seen.y, z: seen.z },
      { x: node.base.x, y: node.base.y, z: node.base.z },
      { yaw: seen.yaw, pitch: seen.pitch ?? 0 },
      { profile, bodies: sectorBodies(), hullRadius, hullLength: node.length },
    );
    flight.id = shipId;
    flights.set(shipId, flight);
    // Draw it from where it was seen: the flight carries it the rest of the way.
    Object.assign(node.base, seen);
    return true;
  }

  /**
   * The console's flight strip: the leading course's gear, impulse, speed, height and distance,
   * reported at ten a second — often enough to read as an instrument, never once per frame.
   */
  let lastReport = 0;
  function reportFlight() {
    if (!onFlight) return;
    const now = performance.now();
    if (now - lastReport < 100) return;
    lastReport = now;
    if (!flights.size) {
      if (reportedFlight) {
        reportedFlight = false;
        onFlight(null);
      }
      return;
    }
    const [id, flight] = flights.entries().next().value;
    reportedFlight = true;
    onFlight({
      id,
      hulls: flights.size,
      gear: FLIGHT_GEARS[flight.gear]?.name ?? 'FULL IMP',
      throttle: flight.throttle,
      speed: flight.speed,
      bank: flight.roll,
      pitch: flight.pitch,
      remaining: Math.hypot(flight.to.x - flight.x, flight.to.y - flight.y, flight.to.z - flight.z),
      total: flight.initial,
      y: flight.y,
      hits: flight.hits,
      avoiding: Boolean(flight.avoiding),
      profile: flight.profile,
    });
  }

  /** Every course that was flying has landed: answer the captains waiting on them. */
  /**
   * A contact, felt exactly as the arena feels one (`bumpFeedback` and `shipBumpEffects`): the lens
   * kicks with the speed that was thrown away, the glass flinches, and the touching face answers —
   * **a shield ripples where the shield is up**, and bare hull throws sparks where it is not. A rock
   * always throws sparks; a ram can ripple on both hulls.
   */
  function contactFeedback(flight, node) {
    const hit = flight.lastHit;
    if (!hit) return;
    const speed = hit.speed / FLIGHT_SCALE; // the arena's units, so its numbers apply unchanged
    addShake(Math.min(0.85, 0.18 + speed * 0.035));
    const rock = hit.kind !== 'ship';
    screenFlash(rock ? 0.12 : 0.18);
    // The flight model works in plain vectors; the fx wants three's.
    const point = new THREE.Vector3(hit.point.x, hit.point.y, hit.point.z);
    const normal = hit.normal ? new THREE.Vector3(hit.normal.x, hit.normal.y, hit.normal.z) : null;
    if (rock) {
      combat.hullHit({ point, count: 10, scale: 1.2 });
      return;
    }
    // A ram: each hull's face under the contact answers for itself.
    let bare = false;
    for (const id of [flight.id, hit.id]) {
      const ship = battle?.ships?.find((entry) => entry.id === id);
      const handleNode = nodes.get(id);
      if (!ship || !handleNode) { bare = true; continue; }
      const face = bearingFace(ship, { x: hit.point.x, y: hit.point.y, z: hit.point.z });
      if ((ship.faces?.[face]?.value ?? 0) > 0) {
        combat.shieldHit(handleNode.handle, { point, normal, duration: 0.8, color: SHIELD_COLOUR });
      } else {
        bare = true;
      }
    }
    if (bare) combat.hullHit({ point, count: 14, scale: 1.2 });
  }

  function settleFlights() {
    if (flights.size) return;
    const waiters = flightWaiters;
    flightWaiters = [];
    for (const resolve of waiters) resolve();
  }

  /**
   * Draw the course a captain is aiming: a dot every few hundred units from each hull of the
   * fleet to the mark, and a ring where it ends. `ok` is the rule's verdict — a refused point is
   * drawn red, so range is read while aiming instead of learned from a refusal.
   *
   * The geometry is rebuilt only when the mark or the verdict actually changes: a pointer at
   * sixty frames a second would otherwise reallocate a buffer a frame.
   */
  function showCourse({ fleet = null, to = null, ok = true, locked = false } = {}) {
    courseLocked = Boolean(locked);
    if (!fleet || !to) {
      hideCourse();
      return;
    }
    const key = `${fleet}|${Math.round(to.x)}|${Math.round(to.y ?? 0)}|${Math.round(to.z)}|${ok ? 1 : 0}`;
    if (key === courseKey) {
      courseGroup.visible = true;
      return;
    }
    courseKey = key;
    const positions = [];
    const step = 520;
    let planeY = null;
    for (const [id, node] of nodes) {
      if (String(id).split('-')[0] !== String(fleet)) continue;
      const from = node.base;
      planeY = planeY === null ? from.y : (planeY + from.y) / 2;
      const span = Math.hypot(to.x - from.x, (to.y ?? 0) - from.y, to.z - from.z);
      const count = Math.max(2, Math.min(90, Math.round(span / step)));
      for (let i = 1; i < count; i += 1) {
        const t = i / count;
        positions.push(
          from.x + (to.x - from.x) * t,
          from.y + ((to.y ?? 0) - from.y) * t,
          from.z + (to.z - from.z) * t,
        );
      }
    }
    // A mark that is above or below the fleet is a climb or a dive: a dotted stem drops from it
    // to the plane the squadron is on, and the foot ring shows where it would arrive from above.
    const lift = to.y - (planeY ?? 0);
    if (positions.length && Math.abs(lift) > 300) {
      const count = Math.max(2, Math.min(40, Math.round(Math.abs(lift) / step)));
      for (let i = 1; i <= count; i += 1) {
        positions.push(to.x, planeY + (lift * i) / count, to.z);
      }
    }
    if (!positions.length) {
      hideCourse();
      return;
    }
    courseFoot.position.set(to.x, planeY ?? 0, to.z);
    courseFoot.visible = Math.abs(lift) > 300;
    courseFoot.material.color.set(ok ? COURSE_OK : COURSE_NO);
    courseDots.geometry.dispose();
    courseDots.geometry = new THREE.BufferGeometry();
    courseDots.geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    courseDots.material.color.set(ok ? COURSE_OK : COURSE_NO);
    courseRing.position.set(to.x, to.y ?? 0, to.z);
    courseRing.material.color.set(ok ? COURSE_OK : COURSE_NO);
    courseGroup.visible = true;
  }

  /** Put the course away — unless it is held for a flight and the caller is only the pointer. */
  function hideCourse(force = false) {
    if (courseLocked && !force) return;
    courseLocked = false;
    courseKey = '';
    courseGroup.visible = false;
    courseFoot.visible = false;
  }

  /** How far the held altitude may go: the mark still has to be a point in the sector. */
  function clampLift(value) {
    const limit = BATTLE.arenaRadius * 0.9;
    return Math.max(-limit, Math.min(limit, Math.round(value)));
  }

  /** Aim again from where the pointer last was — what the height handle needs after a change. */
  function reaim() {
    if (!battle || battle.kind !== 'sector' || !lastPointer || !marked.size) return;
    const spot = rawPoint(lastPointer);
    if (spot) onCoursePoint?.(spot, { aiming: true });
  }
  /**
   * The ships' model files, and the nose correction each one needs. Most Sketchfab hulls are not
   * authored nose-along-+x: a model whose long axis is z, or whose bow faces aft, flies sideways or
   * backwards unless `manifest.json` says how far to turn it. `noseDeg` is that correction in
   * degrees, applied to the art alone so the plume, the ring and the hit target stay in hull space.
   */
  const models = new Map(); // hull type -> loaded scene
  const noseDeg = new Map(); // hull type -> yaw correction in degrees
  const planetMeshes = new Map(); // planet type -> meshes from the manifest's planet file
  let battle = null;
  let selectedShip = null;
  /** The console's per-frame hook: the target bracket has to follow the camera. */
  let frameHook = null;
  let busy = false;
  let disposed = false;
  let sceneId = null;
  let terrainKey = '';
  let worldKey = '';
  /** The arena's rock art, built once and shared; null until the maps finish generating. */
  let rockArt = null;
  let rockArtAsked = false;
  /** The gas banks' billboards, which face the eye and drift, so they need a frame. */
  let nebulaField = null;
  /** The arena's sky: the boundary wall of cloud the whole sector is wrapped in. */
  let nebulaSky = null;
  /** The armed skill, so the pointer can preview what a click would cost. */
  let armed = null;
  /** Where the pointer is over the floor, and what a click there would cost. */
  let previewAt = null;


  /* -- the preview: a ghost destination, a path and its price ------------------------ */

  const previewRing = new THREE.Mesh(
    new THREE.RingGeometry(13 * SECTOR_SCALE, 18 * SECTOR_SCALE, 32),
    new THREE.MeshBasicMaterial({ color: 0x4fd1c5, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
  );
  previewRing.rotation.x = -Math.PI / 2;
  previewRing.visible = false;
  const previewPath = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    new THREE.LineDashedMaterial({ color: 0x4fd1c5, transparent: true, opacity: 0.65, dashSize: 16 * SECTOR_SCALE, gapSize: 12 * SECTOR_SCALE }),
  );
  previewPath.visible = false;
  const previewLabel = document.createElement('div');
  previewLabel.className = 'costlabel hidden';
  const previewLabelObject = new CSS2DObject(previewLabel);
  previewLabelObject.visible = false;
  previewGroup.add(previewRing, previewPath, previewLabelObject);
  scene.add(previewGroup);

  /* -- the reference plane and its vertical handle ---------------------------------- */

  /**
   * The pointer's plane is the sector's own **horizontal** plane through the chosen hull, not
   * one that turns with the camera: a mark is a place on that plane, and the **height handle**
   * lifts it off the plane. The plane is drawn as a polar grid so the captain can read the
   * mark's bearing and distance, and the handle as a stalk with a knob, so a raised mark is
   * visible before the round is committed.
   */
  const planeGroup = new THREE.Group();
  const planeRim = new THREE.Mesh(
    new THREE.RingGeometry(BATTLE.arenaRadius * 0.995, BATTLE.arenaRadius, 128),
    new THREE.MeshBasicMaterial({ color: 0x4fd1c5, transparent: true, opacity: 0.24, side: THREE.DoubleSide, depthWrite: false }),
  );
  planeRim.rotation.x = -Math.PI / 2;
  const planeAnchor = new THREE.Mesh(
    new THREE.RingGeometry(45 * SECTOR_SCALE, 53 * SECTOR_SCALE, 32),
    new THREE.MeshBasicMaterial({ color: 0x4fd1c5, transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false }),
  );
  planeAnchor.rotation.x = -Math.PI / 2;
  planeGroup.add(planeRim, planeAnchor);
  planeGroup.visible = false;
  previewGroup.add(planeGroup);

  const heightGroup = new THREE.Group();
  const heightLine = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
    new THREE.LineDashedMaterial({
      color: 0xf6ad55, transparent: true, opacity: 0.95, dashSize: 14 * SECTOR_SCALE, gapSize: 10 * SECTOR_SCALE,
    }),
  );
  const heightKnob = new THREE.Mesh(
    new THREE.OctahedronGeometry(9 * SECTOR_SCALE, 0),
    new THREE.MeshBasicMaterial({ color: 0xf6ad55, transparent: true, opacity: 0.95 }),
  );
  const heightBase = new THREE.Mesh(
    new THREE.RingGeometry(6 * SECTOR_SCALE, 10 * SECTOR_SCALE, 24),
    new THREE.MeshBasicMaterial({ color: 0xf6ad55, transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
  );
  heightBase.rotation.x = -Math.PI / 2;
  heightGroup.add(heightLine, heightKnob, heightBase);
  heightGroup.visible = false;
  previewGroup.add(heightGroup);

  /** Show the reference plane at the chosen hull's own altitude. */
  function showCoursePlane(ship) {
    if (!ship) {
      planeGroup.visible = false;
      return;
    }
    planeGroup.position.set(0, Number(ship.y) || 0, 0);
    planeAnchor.position.set(ship.x, 0, ship.z);
    planeGroup.visible = true;
  }

  /** The vertical handle: a base on the plane, a dashed stalk, and the mark's knob. */
  function showHeightHandle(point, planeY, colour) {
    heightGroup.visible = true;
    heightBase.position.set(point.x, planeY, point.z);
    heightKnob.position.set(point.x, point.y, point.z);
    heightLine.geometry.dispose();
    heightLine.geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(point.x, planeY, point.z),
      new THREE.Vector3(point.x, point.y, point.z),
    ]);
    heightLine.computeLineDistances();
    heightLine.material.color.setHex(colour);
    heightKnob.material.color.setHex(colour);
    heightBase.material.color.setHex(colour);
  }

  function hideCourseHandles() {
    planeGroup.visible = false;
    heightGroup.visible = false;
  }

  /** Keep a mark inside the engagement sphere: the only place a hull may be. */
  function clampArenaPoint(point) {
    const radius = Math.hypot(point.x, point.y, point.z);
    if (radius <= BATTLE.arenaRadius) return { x: point.x, y: point.y, z: point.z };
    const scale = BATTLE.arenaRadius / radius;
    return { x: point.x * scale, y: point.y * scale, z: point.z * scale };
  }

  /** How much world one screen pixel covers at the orbit's current distance. */
  function worldPerPixel() {
    const distance = camera.position.distanceTo(controls.target);
    const height = canvas.clientHeight || 1;
    return (2 * distance * Math.tan((camera.fov * Math.PI) / 360)) / height;
  }

  function hidePreview() {
    previewAt = null;
    previewRing.visible = false;
    previewPath.visible = false;
    previewLabelObject.visible = false;
    previewLabel.textContent = '';
    previewLabel.className = 'costlabel hidden';
    hideCourseHandles();
  }

  /** Show what a click at `point` would write: the arc of a course, or the nose a turn buys. */
  function showMovePreview(ship, point, ap, verb = 'burn') {
    const gap = Math.hypot(point.x - ship.x, point.y - ship.y, point.z - ship.z);
    const cost = coursePoints(ship, point);
    const needsTurn = verb === 'turn' || courseNeedsTurn(ship, point);
    const ok = ap >= (verb === 'turn' ? 1 : cost) && (!needsTurn || ap >= (verb === 'turn' ? 1 : cost + 1));
    previewAt = { ...point, ok, verb, cost };
    const colour = ok ? 0x4fd1c5 : 0xf56565;
    const planeY = Number(ship.y) || 0;
    previewRing.material.color.setHex(colour);
    previewRing.position.set(point.x, point.y, point.z);
    previewRing.visible = true;
    if (verb === 'turn') {
      // A turn previews the attitude, not the distance: the nose swings as far as one point of
      // helm buys, and the line drawn is the nose the hull will have. Its mark may be above or
      // below the plane, so the reference grid is put away.
      hideCourseHandles();
      const want = { x: point.x - ship.x, y: point.y - ship.y, z: point.z - ship.z };
      const before = forwardOf(ship);
      const after = rotateToward(before, want, turnBudgetOf(ship));
      const swept = Math.round((angleBetween(before, after) * 180) / Math.PI);
      const needed = Math.round((angleBetween(before, want) * 180) / Math.PI);
      previewPath.geometry.dispose();
      previewPath.geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ship.x, ship.y, ship.z),
        new THREE.Vector3(
          ship.x + after.x * 240 * SECTOR_SCALE,
          ship.y + after.y * 240 * SECTOR_SCALE,
          ship.z + after.z * 240 * SECTOR_SCALE,
        ),
      ]);
      previewLabel.textContent = `Turn · 1 power · ${swept}° of ${needed}°${ok ? '' : ' — no points left'}`;
    } else {
      // The arc is the flight: the preview calls the same predictor the written ghost uses.
      showCoursePlane(ship);
      const path = predictCourse(battle, ship.id, point);
      previewPath.geometry.dispose();
      previewPath.geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ship.x, ship.y, ship.z),
        ...path.map((step) => new THREE.Vector3(step.x, step.y, step.z)),
      ]);
      const rise = point.y - planeY;
      showHeightHandle(point, planeY, colour);
      const reach = courseReach(cost);
      const speed = Math.hypot(ship.velocity?.x ?? 0, ship.velocity?.y ?? 0, ship.velocity?.z ?? 0);
      const radius = turnRadiusOf(ship, Math.max(speed, reach / BATTLE.ticksPerRound));
      const bits = [
        `Course · ${cost + (needsTurn ? 1 : 0)} power`,
        `${Math.round(gap)} u`,
        `${rise >= 0 ? 'rise' : 'drop'} ${Math.abs(Math.round(rise))} u`,
        `turn R ${Math.round(radius)}`,
      ];
      if (needsTurn) bits.push('helm');
      bits.push('Shift = height');
      previewLabel.textContent = `${bits.join(' · ')}${ok ? '' : ' — no points left'}`;
    }
    previewPath.geometry.computeBoundingSphere();
    previewPath.computeLineDistances();
    previewPath.material.color.setHex(colour);
    previewPath.visible = true;
    previewLabel.className = `costlabel${ok ? '' : ' bad'}`;
    previewLabelObject.position.set(point.x, point.y + 40 * SECTOR_SCALE, point.z);
    previewLabelObject.visible = true;
  }

  /** The gun a shot would use: the armed one, or the best that is loaded and in reach. */
  function gunFor(ship, target, weaponId) {
    if (weaponId && WEAPONS[weaponId]) return WEAPONS[weaponId];
    const gap = Math.hypot(target.x - ship.x, target.y - ship.y, target.z - ship.z);
    const ready = (ship.guns ?? [])
      .map((key) => WEAPONS[key])
      .filter((weapon) => weapon && gunReady(ship, weapon.id) && gap <= weapon.reach)
      .sort((a, b) => b.damage - a.damage)[0];
    return ready ?? null;
  }

  /**
   * Show what firing at `target` from `ship` would be: the gun, its reach, the chance of
   * landing, the tick it lands on, and the spot the shooter must lead to — which is where the
   * target will be when the shot arrives, not where it is now.
   */
  function showFirePreview(ship, target, weaponId) {
    const distance = Math.hypot(target.x - ship.x, target.y - ship.y, target.z - ship.z);
    const weapon = gunFor(ship, target, weaponId);
    const aim = weapon ? leadPoint(ship, target, weapon) : null;
    const leadGap = aim ? Math.hypot(aim.x - target.x, aim.y - target.y, aim.z - target.z) : 0;
    const aimDistance = aim ? Math.hypot(aim.x - ship.x, aim.y - ship.y, aim.z - ship.z) : distance;
    const face = bearingFace(target, ship);
    const charge = Math.round(target.faces?.[face]?.value ?? 0);
    let ok = Boolean(weapon) && aimDistance <= weapon.reach;
    const bits = [];
    if (!weapon) {
      bits.push('no gun loaded');
      ok = false;
    } else {
      bits.push(ok
        ? `Fire ${weapon.label} · lands tick ${weapon.lead}`
        : `${weapon.label} out of reach · ${Math.round(aimDistance)}/${weapon.reach} u`);
      bits.push(`${hitChance(weapon, ship, target)} %`);
      if (leadGap > 4 * SECTOR_SCALE) bits.push(`lead ${Math.round(leadGap)} u`);
    }
    bits.push(`${FACE_LABELS[face].toLowerCase()} ⛨${charge}`);
    previewAt = { target: target.id, ok, weapon: weapon?.id, aim };
    previewRing.material.color.setHex(ok ? 0xf6ad55 : 0xf56565);
    previewRing.position.set(target.x, target.y - 26 * SECTOR_SCALE, target.z);
    previewRing.visible = true;
    previewLabel.textContent = bits.join(' · ');
    previewLabel.className = `costlabel${ok ? '' : ' bad'}`;
    previewLabelObject.position.set(target.x, target.y + 70 * SECTOR_SCALE, target.z);
    previewLabelObject.visible = true;
    // Where to aim: a small amber ring at the lead point, joined to the hull it is chasing.
    if (aim && leadGap > 4 * SECTOR_SCALE) {
      previewPath.visible = true;
      previewPath.geometry.dispose();
      previewPath.geometry = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(target.x, target.y, target.z),
        new THREE.Vector3(aim.x, aim.y, aim.z),
      ]);
      previewPath.geometry.computeBoundingSphere();
      previewPath.computeLineDistances();
      previewPath.material.color.setHex(0xf6ad55);
    } else {
      previewPath.visible = false;
    }
  }

  /** The reach and the guns of the selected ship, so a captain can see his options. */
  function drawRanges() {
    clear(rangeGroup);
    if (!battle || battle.kind === 'sector') return;
    const ship = battle.ships.find((entry) => entry.id === selectedShip);
    if (!ship) return;
    // The reference plane is the pointer's floor: it appears with the course verb. A turn is an
    // attitude target and keeps the camera-facing bearing instead.
    if (armed?.kind === 'burn') showCoursePlane(ship);
    else hideCourseHandles();
    const own = ship.seat === battle.viewSeat;
    const ap = battle.ap?.[ship.seat] ?? 0;
    const reach = armed?.kind === 'fire' && WEAPONS[armed.weapon]
      ? WEAPONS[armed.weapon].reach
      : Math.max(0, ...(ship.guns ?? []).map((key) => WEAPONS[key]?.reach ?? 0));
    const rings = [];
    if (reach > 0) rings.push({ radius: reach, colour: 0xf6ad55, opacity: 0.28 });
    for (const ring of rings) {
      const mesh = new THREE.Mesh(
        new THREE.RingGeometry(ring.radius - 1.4 * SECTOR_SCALE, ring.radius, 96),
        new THREE.MeshBasicMaterial({ color: ring.colour, transparent: true, opacity: ring.opacity, side: THREE.DoubleSide }),
      );
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(ship.x, ship.y - 20 * SECTOR_SCALE, ship.z);
      rangeGroup.add(mesh);
    }

    // Where the nose points: every burn pushes along it, so it is worth seeing before you spend.
    const nose = forwardOf(ship);
    rangeGroup.add(new THREE.Line(
      new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(ship.x, ship.y, ship.z),
        new THREE.Vector3(ship.x + nose.x * 130 * SECTOR_SCALE, ship.y + nose.y * 130 * SECTOR_SCALE, ship.z + nose.z * 130 * SECTOR_SCALE),
      ]),
      new THREE.LineBasicMaterial({ color: 0xf6ad55, transparent: true, opacity: 0.85 }),
    ));

    // The ghost trajectory: momentum plus the burn already written into this round. It is
    // the same arithmetic the resolver uses, so what is drawn is what will be flown.
    if (!own) return;
    const path = predictPath(battle, ship.id);
    if (!path.length) return;
    // A course that ends on a body is a course into a wall: the ghost goes red and says what it
    // hit, because on a map this size the world fills the middle and the mark is easy to miss.
    const end = path.at(-1);
    const wrecked = Boolean(end.crash);
    const ghostColour = wrecked ? 0xf56565 : 0x4fd1c5;
    const points = [new THREE.Vector3(ship.x, ship.y, ship.z), ...path.map((p) => new THREE.Vector3(p.x, p.y, p.z))];
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points),
      new THREE.LineDashedMaterial({ color: ghostColour, transparent: true, opacity: 0.85, dashSize: 18 * SECTOR_SCALE, gapSize: 12 * SECTOR_SCALE }),
    );
    line.computeLineDistances();
    rangeGroup.add(line);
    const endRing = new THREE.Mesh(
      new THREE.RingGeometry(10 * SECTOR_SCALE, 14 * SECTOR_SCALE, 28),
      new THREE.MeshBasicMaterial({ color: ghostColour, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    );
    endRing.rotation.x = -Math.PI / 2;
    endRing.position.set(end.x, end.y, end.z);
    rangeGroup.add(endRing);
    if (wrecked) {
      const warning = document.createElement('div');
      warning.className = 'costlabel bad';
      warning.textContent = `into ${end.crash} — the hull pays`;
      const warningObject = new CSS2DObject(warning);
      warningObject.position.set(end.x, end.y + 30 * SECTOR_SCALE, end.z);
      rangeGroup.add(warningObject);
    }
    void ap;
  }

  const PLANET_COLOURS = {
    terran: 0x6ee7a8, ocean: 0x63b3ed, barren: 0x9aa7bb, volcanic: 0xf6ad55, ice: 0xc7e9ff, gas: 0xd6bcfa,
  };

  async function loadArt() {
    try {
      const manifest = await fetch('./models/manifest.json', { cache: 'no-store' }).then((answer) => (answer.ok ? answer.json() : null));
      if (!manifest) return;
      for (const [type, degrees] of Object.entries(manifest.nose ?? {})) noseDeg.set(type, Number(degrees) || 0);
      const jobs = Object.entries(manifest.ships ?? {}).map(async ([type, file]) => {
        if (!file) return;
        const art = await loadModel(`./models/${file}`);
        if (disposed || !art) return;
        models.set(type, art);
        if (battle) draw();
      });
      // The world under the fight is the same file the galaxy already downloaded.
      if (manifest.planetFile) {
        jobs.push((async () => {
          const art = await loadModel(`./models/${manifest.planetFile}`);
          if (disposed || !art) return;
          const byMaterial = new Map();
          art.traverse((node) => { if (node.isMesh) byMaterial.set(node.material?.name ?? '', node); });
          for (const [type, materials] of Object.entries(manifest.planets ?? {})) {
            const meshes = (Array.isArray(materials) ? materials : [materials]).map((name) => byMaterial.get(name)).filter(Boolean);
            if (meshes.length) planetMeshes.set(type, meshes);
          }
          if (battle) draw();
        })());
      }
      await Promise.all(jobs);
      // The hulls are their real size now: refit the shot, unless the captain has already moved it.
      if (battle && !orbited && battle.kind !== 'sector') frameShot(null, SHOT_DIRECTION);
    } catch {
      // No art is a normal state: the procedural hulls and worlds stay.
    }
  }

  function clear(group) {
    // Labels are collected first and detached after the walk: removing a child during
    // `traverse` corrupts the iteration.
    const labels = [];
    for (const child of [...group.children]) {
      // Art shared across scenes — the belt's instanced meshes — is detached, never destroyed:
      // disposing it here would leave the next scene drawing a disposed geometry.
      if (child.userData?.shared) {
        group.remove(child);
        continue;
      }
      child.traverse((node) => {
        if (node.isCSS2DObject) labels.push(node);
        node.geometry?.dispose?.();
        if (Array.isArray(node.material)) node.material.forEach((material) => material.dispose?.());
        else node.material?.dispose?.();
      });
      group.remove(child);
    }
    for (const label of labels) {
      label.element?.remove?.();
      label.removeFromParent?.();
    }
  }

  /** The world the fight happens over, or the one a sector belongs to. */
  function drawWorld() {
    const world = battle?.world ?? null;
    // The key says which world this is *and* whether its art has arrived: a planet that was
    // drawn as a plain sphere while the model was still loading has to be drawn again.
    const key = world ? `${world.type}:${world.radius}:${world.y}:${planetMeshes.has(world.type) ? 'art' : 'plain'}` : '';
    if (key === worldKey) return;
    worldKey = key;
    clear(worldGroup);
    if (!world) return;
    const radius = Number(world.radius) || 120 * SECTOR_SCALE;
    const meshes = planetMeshes.get(world.type);
    let body = null;
    if (meshes?.length) {
      const wrapper = new THREE.Group();
      for (const mesh of meshes) {
        const clone = mesh.clone();
        clone.position.set(0, 0, 0);
        clone.rotation.set(0, 0, 0);
        clone.scale.set(1, 1, 1);
        wrapper.add(clone);
      }
      const box = new THREE.Box3().setFromObject(wrapper);
      const length = Math.max(...box.getSize(new THREE.Vector3()).toArray()) || 1;
      const centre = box.getCenter(new THREE.Vector3());
      wrapper.scale.setScalar((radius / length) * 2);
      wrapper.position.sub(centre.multiplyScalar((radius / length) * 2));
      body = wrapper;
    } else {
      // The plain sphere is a stand-in while the model streams in, so it is dressed as a world
      // under starlight rather than left as a bright ball of paint.
      body = new THREE.Mesh(
        new THREE.SphereGeometry(radius, 32, 24),
        new THREE.MeshStandardMaterial({
          color: new THREE.Color(PLANET_COLOURS[world.type] ?? 0x9aa7bb).multiplyScalar(0.55),
          roughness: 0.95,
          metalness: 0.02,
          flatShading: false,
        }),
      );
    }
    const holder = new THREE.Group();
    holder.position.set(0, Number(world.y) || 0, 0);
    holder.add(body);
    worldGroup.add(holder);
  }

  /** The star's corona, painted once: a soft radial gradient, additive, white-hot to nothing. */
  let starGlow = null;
  function starGlowTexture() {
    if (starGlow) return starGlow;
    const size = 256;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const brush = canvas.getContext('2d');
    const glow = brush.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    glow.addColorStop(0, 'rgba(255,252,240,1)');
    glow.addColorStop(0.18, 'rgba(255,238,196,0.68)');
    glow.addColorStop(0.45, 'rgba(255,198,124,0.2)');
    glow.addColorStop(1, 'rgba(255,170,90,0)');
    brush.fillStyle = glow;
    brush.fillRect(0, 0, size, size);
    starGlow = new THREE.CanvasTexture(canvas);
    starGlow.colorSpace = THREE.SRGBColorSpace;
    return starGlow;
  }

  /**
   * The system's star: a hot disc, a corona wide enough to read at a sector's scale, and the light
   * the whole sector is lit by — the key comes from it, so a hull's lit side is the side facing its
   * sun, and the world has a terminator that belongs to the system it is in. It is a body too (see
   * `sectorBodies`), so no course can be laid inside it.
   */
  function drawStar(star) {
    if (!star) return;
    const radius = Math.max(1, Number(star.r) || 1);
    const at = new THREE.Vector3(Number(star.x) || 0, Number(star.y) || 0, Number(star.z) || 0);
    const core = new THREE.Mesh(
      new THREE.SphereGeometry(radius, 32, 24),
      new THREE.MeshBasicMaterial({ color: 0xfff8e8, toneMapped: false }),
    );
    core.position.copy(at);
    sectorGroup.add(core);

    // A sun reads by its glow, not by its disc: at a sector's scale the disc is a few degrees, so
    // the corona is eight radii of additive gradient and the star is a place on the glass.
    const corona = new THREE.Sprite(new THREE.SpriteMaterial({
      map: starGlowTexture(),
      color: 0xffe6b4,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      toneMapped: false,
    }));
    corona.position.copy(at);
    corona.scale.setScalar(radius * 8);
    sectorGroup.add(corona);

    key.position.copy(at);
    fill.position.set(-at.x, -Math.abs(at.y) - 1, -at.z);
  }

  /**
   * The sector's furniture: the world's star, the fields of stone and the gas banks. Rebuilt only
   * when the terrain itself changes (a rock shattered, or the rock art finished generating),
   * because `draw()` runs on every order written.
   */
  function drawTerrain() {
    const terrain = battle?.terrain ?? null;
    const key = terrain
      ? [
        terrain.planet?.radius ?? 0,
        terrain.star ? `${terrain.star.x}:${terrain.star.y}:${terrain.star.z}:${terrain.star.r}` : 'nostar',
        rockArt ? 'art' : 'plain',
        ...(terrain.rocks ?? []).map((rock) => `${rock.id}:${rock.destroyed ? 0 : 1}`),
        ...(terrain.nebulas ?? []).map((bank) => bank.id),
      ].join('|')
      : '';
    if (key === terrainKey) return;
    terrainKey = key;
    clear(sectorGroup);
    nebulaField?.dispose();
    nebulaField = null;
    if (!terrain) return;
    ensureRockArt();

    // The star first: everything else is lit by it, and it is what makes the sector a place in a
    // system rather than a box of rocks.
    drawStar(terrain.star);

    // The arena's rocks, stone for stone: the same displaced spheres, the same generated
    // albedo/normal/roughness maps, the same tint and squash. Until the maps finish
    // generating (775 ms of arithmetic, in a worker) the belt is simply not drawn yet.
    if (rockArt) sectorGroup.add(buildBelt(terrain.rocks, rockArt, { anisotropy: 4 }));

    // The arena's gas banks, cloud for cloud: billboarded fBm sheets plus the inside-out
    // wall that thickens as a hull crosses it.
    if ((terrain.nebulas ?? []).length) {
      nebulaField = createNebulaBankField(terrain.nebulas);
      sectorGroup.add(nebulaField.group);
    }
  }


  /** Draw the battle as it stands: the world, hulls, ownership, damage, and who is up. */
  function draw() {
    if (!battle) return;
    // A shield shell is keyed by the hull's group; a redraw builds new groups, so the shells
    // that went with the old ones are dropped first.
    for (const node of nodes.values()) combat.forgetShell(node.handle);
    // A hull that has left the scene takes its drawn pose with it; a new one starts from nothing
    // (which is the one case a hull may appear where it is, because there is no pose to fly from).
    const living = new Set((battle.ships ?? []).map((ship) => ship.id));
    for (const id of drawnAt.keys()) if (!living.has(id)) drawnAt.delete(id);
    clear(shipGroup);
    clear(markerGroup);
    drawWorld();
    drawTerrain();
    drawRanges();
    nodes.clear();

    for (const ship of battle.ships) {
      const group = new THREE.Group();
      group.position.set(ship.x, ship.y, ship.z);
      const seatColour = SEAT_FALLBACK[ship.seat] ?? 0xffffff;
      const art = models.get(ship.type);
      const scale = Number(battle.hullScale) || 1;
      // Drawn at its **class's** length, the arena's 1 : 3 : 6 ruler: two fighters read as
      // equals and a destroyer reads as a capital, whatever file the hull wears.
      const length = hullLengthOf(ship.type) * scale;
      const fitted = art ? fitModel(art, length) : proceduralHull(ship.type, seatColour, length);
      fitted.userData.hullLength = length;
      // Art authored off its own +x is turned here, inside a wrapper: the plume, the ownership
      // ring and the hit target are all placed in hull space and must not turn with it.
      const correction = art ? Number(noseDeg.get(ship.type)) || 0 : 0;
      const hullArt = correction
        ? (() => {
          fitted.rotation.y = (correction * Math.PI) / 180;
          const turned = new THREE.Group();
          turned.add(fitted);
          turned.userData.hullLength = length;
          return turned;
        })()
        : fitted;
      if (wrecked.has(ship.id) && hullOf(ship) <= 0) hullArt.visible = false;
      const plume = makePlume(length);
      hullArt.add(plume);
      group.add(hullArt);

      // Ownership: a ring on the deck in the seat's colour, and a hit target that does not
      // depend on the model's silhouette.
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(26 * SECTOR_SCALE * scale, 30 * SECTOR_SCALE * scale, 32),
        new THREE.MeshBasicMaterial({ color: seatColour, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = -16 * SECTOR_SCALE * scale;
      group.add(ring);

      // The four shield faces, one arc each, in the hull's own frame: the ring turns with
      // the ship, so coming about is what decides which face a shot meets. The face that
      // bears on the nearest enemy is drawn bright and thick.
      const yaw = Number(ship.yaw) || 0;
      const threat = battle.ships
        .filter((other) => other.seat !== ship.seat && hullOf(other) > 0)
        .sort((a, b) => Math.hypot(a.x - ship.x, a.z - ship.z) - Math.hypot(b.x - ship.x, b.z - ship.z))[0];
      const bearing = threat ? bearingFace(ship, threat) : null;
      const arcRadius = Math.max(34 * SECTOR_SCALE * scale, length * 0.52);
      for (const face of SHIELD_FACES) {
        const entry = ship.faces?.[face] ?? { value: 0, bank: 1 };
        const share = entry.bank ? entry.value / entry.bank : 0;
        const hot = face === bearing;
        const arc = new THREE.Mesh(
          new THREE.RingGeometry(
            arcRadius,
            arcRadius + (hot ? 10 : 5),
            24, 1,
            yaw + FACE_ANGLE[face] - Math.PI / 2 - ARC_HALF, ARC_HALF * 2,
          ),
          new THREE.MeshBasicMaterial({
            color: faceColour(share),
            transparent: true,
            opacity: hullOf(ship) <= 0 ? 0.15 : hot ? 1 : 0.45,
            side: THREE.DoubleSide,
          }),
        );
        arc.rotation.x = -Math.PI / 2;
        arc.position.y = -12 * SECTOR_SCALE * scale;
        group.add(arc);
      }

      // The click target follows the hull's class too: a capital is a big thing to hit, and a
      // fixed sphere around its centre leaves most of a 250-unit hull unclickable.
      const hit = new THREE.Mesh(
        new THREE.SphereGeometry(Math.max(34 * SECTOR_SCALE * scale, length * 0.34), 10, 8),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hit.userData.shipId = ship.id;
      group.add(hit);

      const label = document.createElement('div');
      label.dataset.ship = ship.id;
      const wreck = hullOf(ship) <= 0;
      label.className = `shiplabel${ship.seat === battle.viewSeat ? ' mine' : ' theirs'}${ship.id === selectedShip ? ' chosen' : ''}${wreck ? ' wreck' : ''}`;
      const shield = SHIELD_FACES.reduce((sum, face) => sum + Math.max(0, ship.faces?.[face]?.value ?? 0), 0);
      label.textContent = `${ship.label} ${hullOf(ship)}/${maxHullOf(ship)}${wreck ? ' · lost' : shield > 0 ? ` · ⛨${Math.round(shield)}` : ''}`;
      const labelObject = new CSS2DObject(label);
      // Eight hulls over one world stack their labels on top of each other; each one sits a
      // little higher than the last, in a stable order, so the reading stays possible.
      const stagger = (battle.ships.indexOf(ship) % 4) * 22 * scale;
      labelObject.position.set(0, (46 + stagger) * SECTOR_SCALE * scale, 0);
      group.add(labelObject);

      shipGroup.add(group);
      const node = {
        group,
        hit,
        // The wrapper the art lives in: posing this is what points the hull, so it must be the
        // same object whether or not the art needed a nose correction.
        fitted: hullArt,
        plume,
        length,
        throttle: 0,
        base: { x: ship.x, y: ship.y, z: ship.z, yaw: Number(ship.yaw) || 0, pitch: Number(ship.pitch) || 0, roll: 0 },
        handle: { group: hullArt },
        actor: actorFor(ship.id),
      };
      nodes.set(ship.id, node);
      // A redraw in the middle of a course must not put the hull back where the server last
      // said it was: the flight owns the pose until it lands, and a pinned fleet is held at the
      // pose the captain already watched it reach.
      applyFlight(ship.id, node);
      const hold = pinned.get(ship.id);
      if (hold) Object.assign(node.base, hold);
      // Anything a redraw moved without a course to explain it is flown, not snapped.
      reconcileFlight(ship.id, node);
      poseNode(node);
      updatePlume(node);
      // Build this hull's shield shell now, on the order that caused the redraw, rather than
      // on the frame the first bolt lands.
      combat.prewarmHull(node.handle);
    }

    if (selectedShip && nodes.has(selectedShip)) {
      const ship = battle.ships.find((entry) => entry.id === selectedShip);
      selection.visible = Boolean(ship);
      if (ship) {
        selection.position.set(ship.x, ship.y - 30 * SECTOR_SCALE, ship.z);
        selection.material.color.set(0xffffff);
      }
    } else {
      selection.visible = false;
    }

    // The swarm's own marks: one ring under every marked hull, and the lead one's is the bright
    // one so a captain can see which card he is reading.
    clear(markRings);
    for (const id of marked) {
      const ship = battle.ships.find((entry) => entry.id === id);
      if (!ship || hullOf(ship) <= 0) continue;
      const ring = new THREE.Mesh(markRing, new THREE.MeshBasicMaterial({
        color: id === selectedShip ? 0xffffff : 0x4fd1c5,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: id === selectedShip ? 0.95 : 0.6,
      }));
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(ship.x, ship.y - 34 * SECTOR_SCALE, ship.z);
      ring.userData.shipId = id;
      markRings.add(ring);
    }
  }

  /* -- the arena's action choreography, one function per action ------------------------ */

  const frameStateOf = (frame, shipId) => frame?.ships?.find((state) => state.id === shipId) ?? null;
  const pointOf = (state) => new THREE.Vector3(Number(state.x) || 0, Number(state.y) || 0, Number(state.z) || 0);

  function hullLengthInFrame(shipId) {
    const node = nodes.get(shipId);
    if (node) return node.length;
    const ship = battle?.ships?.find((entry) => entry.id === shipId);
    return ship ? hullLengthOf(ship.type) * (Number(battle?.hullScale) || 1) : 100;
  }

  /** Where the gun is: just ahead of the hull's nose, not at its centre. */
  function muzzleOf(state) {
    const point = pointOf(state);
    const nose = forwardOf({ yaw: Number(state.yaw) || 0, pitch: Number(state.pitch) || 0 });
    return point.add(new THREE.Vector3(nose.x, nose.y, nose.z).multiplyScalar(hullLengthInFrame(state.id) * 0.34));
  }

  /** The contact on a hull's skin that faces the shooter. */
  function contactOf(state, from) {
    const centre = pointOf(state);
    const dir = from.clone().sub(centre);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    return centre.addScaledVector(dir.normalize(), hullLengthInFrame(state.id) * 0.3);
  }

  /** A miss: the arena throws the shot 8–14° wide of the hull, so the captain sees it go by. */
  function missOf(state, from) {
    const centre = contactOf(state, from);
    const heading = centre.clone().sub(from);
    const span = heading.length() || 1;
    const side = new THREE.Vector3().crossVectors(heading.normalize(), new THREE.Vector3(0, 1, 0));
    if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
    const angle = ((8 + Math.random() * 6) * Math.PI) / 180;
    return centre.addScaledVector(side.normalize(), Math.tan(angle) * span);
  }

  /** The shield ripple, the breach, the sparks and the blast of one landed shot. */
  function playImpact(shot, contact, normal) {
    const node = nodes.get(shot.to);
    const handle = node?.handle ?? null;
    const dealt = Math.max(0, Number(shot.dealt) || 0);
    const absorbed = Math.max(0, Number(shot.absorbed) || 0);
    const shielded = absorbed > 0;
    // A face with no charge left is bare hull: the ripple belongs to a shield that answered.
    if (handle && shielded) combat.shieldHit(handle, { point: contact, normal, duration: 0.8, color: SHIELD_COLOUR });
    if (handle && shot.breached) combat.shieldBreach(handle, { point: contact, normal, color: 0x9ad9ff });
    if (dealt > 0) combat.hullHit({ point: contact, count: 14 + Math.round(dealt / 3), scale: 1 });
    // A shield that stopped the shot absorbs it — the ripple is the whole event. The blast
    // belongs to a hull that was struck. A wreck and a shattered rock have blasts of their own.
    if (dealt > 0 || shielded) {
      const ship = battle?.ships?.find((entry) => entry.id === shot.to);
      const klass = ship ? hullLengthOf(ship.type) / hullLengthOf('scout') : 1;
      const blastScale = Math.max(0.85, Math.min(2.8, klass * (0.75 + (dealt + absorbed) / 95)));
      combat.explosion({
        position: contact,
        color: shielded ? SHIELD_COLOUR : 0xffa552,
        hot: shielded ? 0xeaf7ff : 0xfff6d8,
        warm: shielded ? 0x59a9ff : 0xff8a2b,
        count: Math.round(80 + (dealt + absorbed) * 4),
        speed: shielded ? 7 : 11,
        duration: 0.85,
        size: 0.17,
        debris: shielded ? 0 : Math.min(10, 3 + Math.round(dealt / 10)),
        scale: blastScale,
      });
    }
    actorFor(shot.to).play('hit');
    addShake(dealt > 0 ? 0.45 : 0.25);
    screenFlash(dealt > 0 ? 0.3 : 0.18);
    bloomPulse(shot.breached || dealt > 0 ? BLOOM.pulse : 1.1);
    if (shot.destroyed) {
      screenFlash(0.45);
      bloomPulse(BLOOM.pulse + 0.4);
      addShake(0.3);
    }
  }

  /** One shot in flight: charge, muzzle, bolt, impact — the arena's fire choreography. */
  function playShot(shot, frame) {
    if (!shot || shot.skipped || shot.blind) return;
    const fromState = frameStateOf(frame, shot.from);
    const toState = frameStateOf(frame, shot.to);
    if (!fromState || !toState) return;
    const style = BOLT_STYLE[shot.weapon] ?? BOLT_FALLBACK;
    const from = muzzleOf(fromState);
    let to;
    if (shot.hit) to = contactOf(toState, from);
    else if (shot.swallowed) to = from.clone().lerp(pointOf(toState), 0.55);
    else if (shot.outOfRange) to = from.clone().lerp(pointOf(toState), 0.8);
    else if (shot.hidden) to = pointOf(toState);
    else to = missOf(toState, from);
    const normal = pointOf(toState).sub(from).normalize();
    const actor = actorFor(shot.from);
    actor.play('charge');
    window.setTimeout(() => {
      if (disposed) return;
      actor.play('fire');
      // A clean miss is the defender's action: it slips the shot (the arena's own move).
      if (!shot.hit && !shot.hidden && !shot.swallowed && !shot.outOfRange) {
        actorFor(shot.to).play('evade');
        combat.shockwave({ position: pointOf(toState), color: 0xbfd4ff, duration: 0.7, size: 2.4, intensity: 0.9 });
      }
      if (WARHEAD_GUNS.has(shot.weapon)) {
        combat.torpedo({
          from,
          to,
          color: style.color,
          hot: 0xfff8e6,
          radius: style.width,
          duration: 0.62,
          onArrive: () => { if (!disposed && shot.hit) playImpact(shot, to, normal); },
        });
      } else {
        combat.beam({ from, to, color: style.color, coreColor: PHASER_CORE, radius: style.width, duration: 0.45 });
        if (shot.hit) playImpact(shot, to, normal);
        if (style.bolts > 1) {
          // A burst gun fires a second lance, the way the arena's phaser strip does.
          window.setTimeout(() => {
            if (!disposed) combat.beam({ from, to, color: style.color, coreColor: PHASER_CORE, radius: style.width * 0.7, duration: 0.45 });
          }, 70);
        }
      }
    }, 150);
  }

  /** A crash or a bump: dust, sparks and — for a broken rock — its own blast. */
  function playEvent(event) {
    const at = new THREE.Vector3(Number(event.at?.x) || 0, Number(event.at?.y) || 0, Number(event.at?.z) || 0);
    if (event.kind === 'crash') {
      combat.hullHit({ point: at, count: 16 + (Number(event.damage) || 0), scale: 1.4 });
      addShake(0.5);
      screenFlash(0.3);
      if (event.ship) actorFor(event.ship).play('hit');
      if (event.broke) {
        combat.explosion({
          position: at, color: 0xc4b49a, hot: 0xfff2d8, warm: 0xc9ab7d,
          scale: 1.2, count: 160, speed: 9, duration: 1.1, size: 0.13, debris: 8,
        });
        combat.shockwave({ position: at, color: 0xc8b79a, hot: 0xfff4dc, duration: 0.9, size: 6, intensity: 0.85 });
        bloomPulse(BLOOM.pulse);
      } else if (event.world) {
        combat.explosion({
          position: at, color: 0xffa552, count: 130, speed: 8, duration: 0.9, size: 0.16, debris: 6, scale: 1.1,
        });
        bloomPulse(BLOOM.pulse);
      }
    } else if (event.kind === 'bump') {
      combat.hullHit({ point: at, count: 14, scale: 1.2 });
      combat.explosion({
        position: at, color: 0xffd9a0, count: 60, speed: 7, duration: 0.7, size: 0.12, debris: 2, scale: 0.9,
      });
      addShake(0.35);
      screenFlash(0.18);
      for (const id of event.ships ?? []) actorFor(id).play('hit');
    }
  }

  /** The verbs are actions too: a brace rolls flat, an evade slips sideways, repair works. */
  function playVerb(action, frame) {
    const node = nodes.get(action.ship);
    const state = frameStateOf(frame, action.ship);
    if (!node || !state) return;
    const actor = actorFor(action.ship);
    if (action.kind === 'brace' || action.kind === 'route') {
      actor.play('brace');
      combat.shieldHit(node.handle, { duration: 0.9, color: SHIELD_COLOUR });
    } else if (action.kind === 'evade') {
      actor.play('evade');
      combat.shockwave({ position: pointOf(state), color: 0xbfd4ff, duration: 0.7, size: 3.2, intensity: 0.9 });
    } else if (action.kind === 'boost') {
      actor.play('fire');
      combat.shockwave({ position: pointOf(state), color: 0x9fe0ff, duration: 0.6, size: 2.4, intensity: 0.8 });
    } else if (action.kind === 'repair') {
      actor.play('charge');
      combat.shieldHit(node.handle, { duration: 0.7, color: 0x7dff9c });
    }
  }

  /** A hull lost: tumble, the arena's four-layer blast, the breakup and its after-pops. */
  function playDestroyed(state) {
    if (wrecked.has(state.id)) return;
    wrecked.add(state.id);
    const centre = pointOf(state);
    const actor = actorFor(state.id);
    actor.play('destroyed');
    const node = nodes.get(state.id);
    const ship = battle?.ships?.find((entry) => entry.id === state.id);
    const klass = ship ? hullLengthOf(ship.type) / hullLengthOf('scout') : 1;
    const deathScale = Math.max(1.6, Math.min(4.2, klass * 0.7));
    combat.explosion({ position: centre, count: 620, speed: 17, duration: 2.0, size: 0.24, debris: 18, scale: deathScale });
    combat.shockwave({ position: centre, color: 0xfff0c8, duration: 1.4, size: 12 * (deathScale / 2), intensity: 1.1 });
    screenFlash(0.8);
    bloomPulse(2.2);
    addShake(1.2);
    // The breakup waits a beat so the first flash leads it, as it does in the arena.
    window.setTimeout(() => {
      if (!disposed && node?.fitted) shipBreakup(node.fitted, { duration: 2.4 });
    }, 180);
    for (let i = 0; i < 4; i += 1) {
      window.setTimeout(() => {
        if (disposed) return;
        const spacing = hullLengthInFrame(state.id) * 0.12;
        combat.explosion({
          position: centre.clone().add(new THREE.Vector3(
            (Math.random() - 0.5) * spacing,
            (Math.random() - 0.5) * spacing,
            (Math.random() - 0.5) * spacing,
          )),
          count: 190, speed: 10, duration: 1.5, debris: 6, scale: 1.1,
        });
      }, 200 + 210 * i);
    }
    window.setTimeout(() => {
      const live = nodes.get(state.id);
      if (live?.fitted) live.fitted.visible = false;
    }, 2600);
  }

  /** Fly the hulls to a frame's tick pose: an eased glide, not a teleport. */
  function tweenToStates(states, duration) {
    return new Promise((resolve) => {
      const started = performance.now();
      const froms = new Map();
      for (const state of states) {
        const node = nodes.get(state.id);
        if (node) froms.set(state.id, { ...node.base });
      }
      const step = () => {
        if (disposed) { resolve(); return; }
        const t = duration > 0 ? clamp01((performance.now() - started) / duration) : 1;
        const eased = t * t * (3 - 2 * t);
        const seconds = Math.max(0.001, duration / 1000);
        for (const state of states) {
          const node = nodes.get(state.id);
          const from = froms.get(state.id);
          if (!node || !from) continue;
          node.base = {
            x: from.x + (state.x - from.x) * eased,
            y: from.y + (state.y - from.y) * eased,
            z: from.z + (state.z - from.z) * eased,
            yaw: from.yaw + yawDelta(from.yaw, Number(state.yaw) || 0) * eased,
            pitch: from.pitch + ((Number(state.pitch) || 0) - from.pitch) * eased,
          };
          // The drive's fire answers the tick's own speed, against full impulse.
          const speed = Math.hypot(state.x - from.x, state.y - from.y, state.z - from.z) / seconds;
          node.throttle = Math.min(1, speed / BATTLE.maxSpeed);
        }
        if (t >= 1) { resolve(); return; }
        requestAnimationFrame(step);
      };
      step();
    });
  }

  /**
   * Turn a screen point into a point on the **reference plane**: the horizontal plane at the
   * chosen hull's altitude. The pointer's ray meets that plane, so the mark's bearing and range
   * are read directly and do not slide when the camera orbits; the vertical handle lifts the
   * mark off it. The mark is held inside the engagement sphere, which is the only place a hull
   * can be. With no hull chosen the plane is the ecliptic, y = 0.
   */
  function coursePoint(event, shipId = selectedShip) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const ship = battle?.ships.find((entry) => entry.id === shipId) ?? null;
    const planeY = ship ? (Number(ship.y) || 0) : 0;
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY);
    const hitPoint = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, hitPoint)) return null;
    const held = clampArenaPoint({ x: hitPoint.x, y: planeY + courseLift, z: hitPoint.z });
    return { x: Math.round(held.x), y: Math.round(held.y), z: Math.round(held.z) };
  }

  /** Where the ray meets the fleet's own plane — the two dimensions a mouse can name. */
  function planePoint(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const ship = battle?.ships?.find((entry) => entry.id === selectedShip) ?? null;
    const planeY = ship ? (Number(ship.y) || 0) : 0;
    const hitPoint = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY), hitPoint)) return null;
    return { x: Math.round(hitPoint.x), y: planeY, z: Math.round(hitPoint.z) };
  }

  /**
   * The same ray, without the arena's own clamp: the course indicator has to be able to point
   * *past* the rim, or "out of range" could never be drawn. The plane is the marked hull's own,
   * and the course's held altitude is added to it, so the dots end exactly where the click will
   * lay the course.
   */
  function rawPoint(event) {
    const base = planePoint(event);
    if (!base) return null;
    return { x: base.x, y: base.y + courseLift, z: base.z };
  }

  /**
   * A turn is an attitude, not a place: its mark may lie above or below the reference plane,
   * so it keeps the camera-facing plane through the hull. The nose swings toward that bearing
   * in three dimensions; no burn follows it.
   */
  function bearingPoint(event, shipId = selectedShip) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const ship = battle?.ships.find((entry) => entry.id === shipId) ?? null;
    const anchor = ship ? new THREE.Vector3(ship.x, ship.y, ship.z) : new THREE.Vector3(0, 0, 0);
    const facing = camera.getWorldDirection(new THREE.Vector3()).normalize();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(facing, anchor);
    const hitPoint = new THREE.Vector3();
    if (!raycaster.ray.intersectPlane(plane, hitPoint)) return null;
    const held = clampArenaPoint(hitPoint);
    return { x: Math.round(held.x), y: Math.round(held.y), z: Math.round(held.z) };
  }

  let downAt = null;
  /** The last left press: a second one on the same spot is a double click, which looks at a hull. */
  let lastPress = null;
  /** Set when a press is the second half of a double click, so its release neither marks nor flies. */
  let doubleClick = false;
  /**
   * Set while the pointer is dragging a rubber band, in canvas pixels. The band is the **left**
   * button's: press, hold, and a square grows out of the press that marks every own hull inside.
   */
  let band = null;

  /** How far the pointer must travel before a press is a drag rather than a click. */
  const PAN_THRESHOLD = 6;
  /**
   * Set while the **middle** button is dragging the view (`mask` is the button it answers to —
   * touch pans with its own contact). A middle press on bare space slides the map.
   */
  let panDrag = null;
  /**
   * Set while the middle button is dragging a course out of one of the captain's hulls: press on
   * the hull, hold, and the mark follows the pointer; release and it is written. A drag on bare
   * space is the camera's pan, so the hull is the handle and the space is the map.
   */
  let courseDrag = null;

  /**
   * Drag the camera across the screen: the eye and its target slide together in the glass's own
   * plane, so the view follows the pointer without turning.
   */
  function panCamera(dx, dy) {
    const perPixel = worldPerPixel();
    if (!perPixel) return;
    // Screen-space drag turned into the camera's own frame: the world follows the pointer.
    const shift = new THREE.Vector3(-dx * perPixel, dy * perPixel, 0).applyQuaternion(camera.quaternion);
    camera.position.add(shift);
    controls.target.add(shift);
    // A panned view is the captain's too: nothing may reframe it behind his back.
    orbited = true;
  }

  /** The fitted shot: the marked hull and its nearest enemy, or else the whole scene. */
  function resetShot() {
    const ship = battle?.ships?.find((entry) => entry.id === selectedShip);
    const sector = battle?.kind === 'sector';
    if (ship && !sector) {
      const near = (battle.ships ?? [])
        .filter((entry) => entry.seat !== ship.seat && hullOf(entry) > 0)
        .sort((a, b) => Math.hypot(a.x - ship.x, a.y - ship.y, a.z - ship.z) - Math.hypot(b.x - ship.x, b.y - ship.y, b.z - ship.z))[0];
      frameShot(near ? [ship.id, near.id] : [ship.id], SHOT_DIRECTION);
    } else {
      frameShot(null, sector ? SHOT_DIRECTION_SECTOR : SHOT_DIRECTION);
    }
  }

  /**
   * Put the eye on a hull — the whole fleet it belongs to in a sector, the hull itself in a
   * battle. A sector is framed on its board, so a fleet is a handful of pixels in a shot that
   * also holds 570 000 u of sky; this is the one gesture that says "this, closely".
   */
  function lookAtHull(clientX, clientY) {
    if (!battle) return false;
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    // A double click arrives after the first click's repaint, which may have rebuilt the hulls:
    // their world matrices are stale until the next frame, and a stale matrix puts every hit
    // sphere at the origin — the ray then misses a hull that is plainly on the glass.
    scene.updateMatrixWorld(true);
    const hits = raycaster.intersectObjects([...nodes.values()].map((node) => node.hit), false);
    const ship = hits[0] ? battle.ships.find((entry) => entry.id === hits[0].object.userData.shipId) : null;
    if (!ship) return false;
    const fleetId = String(ship.id).split('-')[0];
    const ids = battle.kind === 'sector'
      ? battle.ships.filter((entry) => String(entry.id).split('-')[0] === fleetId).map((entry) => entry.id)
      : [ship.id];
    // The captain asked for this shot: a repaint must not take it back.
    orbited = true;
    frameShot(ids.length ? ids : [ship.id], SHOT_DIRECTION);
    return true;
  }

  canvas.addEventListener('pointerdown', (event) => {
    // Chrome starts its own autoscroll on a middle press, and the drag that follows must be ours.
    if (event.button === 1) event.preventDefault();
    // A second press on the same spot is a double click: the eye goes to the hull under it. It is
    // caught here, before a band or a course can own the press — otherwise the second half of a
    // double click would mark a hull and then fly the fleet to it.
    const now = performance.now();
    if (event.button === 0 && lastPress
      && now - lastPress.time < 600
      && Math.hypot(event.clientX - lastPress.x, event.clientY - lastPress.y) < 10) {
      lastPress = null;
      doubleClick = true;
      band = null;
      courseAim = null;
      courseDrag = null;
      panDrag = null;
      return;
    }
    lastPress = event.button === 0 ? { time: now, x: event.clientX, y: event.clientY } : null;
    downAt = { x: event.clientX, y: event.clientY, button: event.button };
    panDrag = null;
    if (event.button !== 0 && event.button !== 1) return;
    // The left button grows the marking square: press, hold, drag, release. A finger keeps its
    // own one-finger orbit — a box dragged by a thumb would fight it.
    if (event.button === 0) {
      // A peaceful sector with hulls in hand aims instead: the press sets the place, the drag's
      // own vertical travel sets the **altitude**, and the release lays the course to that point
      // in three dimensions. A box is still a box when nothing is marked, or with Shift held.
      if (battle && battle.kind === 'sector' && marked.size && !busy && !event.shiftKey
        && event.pointerType !== 'touch') {
        const spot = rawPoint(event);
        courseAim = {
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          lastY: event.clientY,
          live: false,
          base: spot,
          rise: courseLift,
          mark: spot,
        };
        canvas.setPointerCapture?.(event.pointerId);
        return;
      }
      if (battle && !busy && event.pointerType !== 'touch') {
        band = { x0: event.clientX, y0: event.clientY, live: false };
      }
      return;
    }
    // The middle button flies: a drag that starts on one of the captain's hulls is that hull's
    // course, not the camera's. Only the course skill (or no skill) leaves the gesture free: an
    // armed gun or turn owns the click that follows, exactly as it did when this was the left
    // button's work.
    if (battle && !busy && battle.kind !== 'sector' && (!armed || armed.kind === 'burn')) {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hit = raycaster.intersectObjects([...nodes.values()].map((node) => node.hit), false)[0];
      const ship = hit ? battle.ships.find((entry) => entry.id === hit.object.userData.shipId) : null;
      if (ship && ship.seat === battle.viewSeat && hullOf(ship) > 0) {
        selectedShip = ship.id;
        draw();
        courseDrag = {
          shipId: ship.id,
          pointerId: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          lastY: event.clientY,
          live: false,
          mark: null,
          rise: 0,
        };
        event.preventDefault();
        canvas.setPointerCapture?.(event.pointerId);
        return;
      }
    }
    // Middle on bare space slides the view. Touch already has its own one-finger orbit.
    panDrag = event.pointerType === 'touch'
      ? null
      : {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        moved: false,
      };
  });

  /** Where a hull sits on the glass, in canvas pixels — what a rubber band is compared against. */
  function screenOf(ship) {
    const rect = canvas.getBoundingClientRect();
    const point = new THREE.Vector3(ship.x, ship.y, ship.z).project(camera);
    if (point.z > 1) return null;
    return {
      id: ship.id,
      x: ((point.x + 1) / 2) * rect.width,
      y: ((1 - point.y) / 2) * rect.height,
    };
  }

  /** Draw the band the pointer is dragging, in the canvas' own pixels. */
  function drawBand(event) {
    if (!band) return;
    const rect = canvas.getBoundingClientRect();
    const box = boxOf(
      { x: band.x0 - rect.left, y: band.y0 - rect.top },
      { x: event.clientX - rect.left, y: event.clientY - rect.top },
    );
    Object.assign(marquee.style, {
      left: `${box.left}px`,
      top: `${box.top}px`,
      width: `${box.right - box.left}px`,
      height: `${box.bottom - box.top}px`,
    });
    marquee.hidden = false;
  }

  /** A hull's class, for the flight band the arena gives each class. */
  function classOf(type) {
    return BATTLE_HULLS[type]?.class ?? 'fighter';
  }

  /**
   * What a flight has to steer round and may not pass through: the belt's rocks and the world in
   * the middle of the sector. Drawn from the scene's own terrain, so the collision the eye sees is
   * the collision the autopilot flies.
   */
  function sectorBodies() {
    const terrain = battle?.terrain;
    if (!terrain) return bodiesCache;
    const key = `${terrain.planet?.radius ?? 0}|${terrain.star ? `${terrain.star.x}:${terrain.star.r}` : ''}|${(terrain.rocks ?? []).length}`;
    if (key === bodiesKey) return bodiesCache;
    bodiesKey = key;
    bodiesCache = [
      ...(terrain.planet ? [{ id: 'world', x: 0, y: 0, z: 0, r: terrain.planet.radius * 1.04 }] : []),
      // The star is solid like a world: a course ends on its skin, not in its photosphere.
      ...(terrain.star ? [{ id: 'star', x: terrain.star.x, y: terrain.star.y, z: terrain.star.z, r: terrain.star.r }] : []),
      ...(terrain.rocks ?? []).filter((rock) => !rock.destroyed)
        .map((rock) => ({ id: rock.id, x: rock.x, y: rock.y, z: rock.z, r: rock.r })),
    ];
    return bodiesCache;
  }
  /** Hover is the preview: where a click would send a hull, and what it would cost. */
  canvas.addEventListener('pointermove', (event) => {
    lastPointer = { clientX: event.clientX, clientY: event.clientY };
    // The aim owns the pointer: the drag's vertical travel lifts or drops the mark, and the
    // console is told the point in three dimensions on every step.
    if (courseAim && event.pointerId === courseAim.pointerId) {
      if (!(event.buttons & 1)) {
        courseAim = null;
      } else {
        if (!courseAim.live
          && Math.hypot(event.clientX - courseAim.startX, event.clientY - courseAim.startY) > 6) {
          courseAim.live = true;
        }
        if (courseAim.live) {
          const dy = event.clientY - courseAim.lastY;
          courseAim.lastY = event.clientY;
          courseAim.rise = clampLift(courseAim.rise - dy * worldPerPixel());
          const base = planePoint(event) ?? courseAim.base;
          if (base) courseAim.base = base;
          if (courseAim.base) {
            courseAim.mark = {
              x: courseAim.base.x,
              y: Math.round(courseAim.base.y + courseAim.rise),
              z: courseAim.base.z,
            };
            onCoursePoint?.(courseAim.mark, { aiming: true });
          }
          return;
        }
      }
    }
    // A course drag owns the pointer from the hull to the mark: the preview is the arc the hull
    // will fly, drawn by the same predictor as the written ghost.
    if (courseDrag && event.pointerId === courseDrag.pointerId) {
      // The middle button is the one holding this drag; a release the canvas never saw ends it.
      if (!(event.buttons & 4)) {
        courseDrag = null;
      } else {
        if (!courseDrag.live
          && Math.hypot(event.clientX - courseDrag.startX, event.clientY - courseDrag.startY) > PAN_THRESHOLD) {
          courseDrag.live = true;
          hidePreview();
        }
        if (courseDrag.live && battle) {
          const ship = battle.ships.find((entry) => entry.id === courseDrag.shipId);
          if (!ship) return;
          const dy = event.clientY - courseDrag.lastY;
          courseDrag.lastY = event.clientY;
          if (event.shiftKey && courseDrag.mark) {
            // The vertical handle: the mark stays over the same place on the plane while the
            // pointer's own vertical travel raises or lowers it.
            courseDrag.rise -= dy * worldPerPixel();
          } else {
            const base = coursePoint(event, courseDrag.shipId);
            if (base) courseDrag.mark = base;
          }
          if (courseDrag.mark) {
            const planeY = Number(ship.y) || 0;
            const point = clampArenaPoint({
              x: courseDrag.mark.x,
              y: planeY + courseDrag.rise,
              z: courseDrag.mark.z,
            });
            courseDrag.rise = point.y - planeY;
            showMovePreview(ship, {
              x: Math.round(point.x), y: Math.round(point.y), z: Math.round(point.z),
            }, battle.ap?.[ship.seat] ?? 0, 'burn');
          }
          return;
        }
      }
    }
    // A middle drag is the camera's: the view follows the pointer, and no preview or mark is made.
    if (panDrag && event.pointerId === panDrag.pointerId) {
      // A release the canvas never saw (a blur, a lost capture) ends the drag here.
      if (!(event.buttons & 4)) {
        panDrag = null;
      } else {
        if (!panDrag.moved
          && Math.hypot(event.clientX - panDrag.startX, event.clientY - panDrag.startY) > PAN_THRESHOLD) {
          panDrag.moved = true;
          hidePreview();
        }
        if (panDrag.moved) {
          panCamera(event.clientX - panDrag.lastX, event.clientY - panDrag.lastY);
          panDrag.lastX = event.clientX;
          panDrag.lastY = event.clientY;
          return;
        }
        panDrag.lastX = event.clientX;
        panDrag.lastY = event.clientY;
      }
    }
    if (!battle || busy) return;
    // A drag is a rubber band, not a preview: once it is past the click threshold the box is
    // drawn and the hover preview is put away.
    if (band && event.buttons & 1) {
      if (!band.live && Math.hypot(event.clientX - band.x0, event.clientY - band.y0) > 6) band.live = true;
      if (band.live) {
        drawBand(event);
        hidePreview();
        return;
      }
    }
    const rect = canvas.getBoundingClientRect();
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const overShip = raycaster.intersectObjects([...nodes.values()].map((node) => node.hit), false)[0];
    // A peaceful sector has no skills: the pointer draws the course instead. The console owns
    // the rule (a course has a band it may occupy), so the view only says where the ray landed.
    // A hull under the pointer does not put the line away — a course is aimed *from* one, and a
    // line that blinks out whenever the pointer crosses its own fleet is unreadable.
    if (battle.kind === 'sector') {
      if (!marked.size) {
        hideCourse();
        return;
      }
      const spot = rawPoint(event);
      if (spot) onCoursePoint?.(spot, { aiming: Boolean(courseAim?.live) });
      else hideCourse();
      return;
    }
    const ship = battle.ships.find((entry) => entry.id === selectedShip);
    if (overShip) {
      const target = battle.ships.find((entry) => entry.id === overShip.object.userData.shipId);
      if (armed?.kind === 'fire' && ship && target && target.seat !== ship.seat) showFirePreview(ship, target, armed.weapon);
      else hidePreview();
      return;
    }
    if ((armed?.kind !== 'burn' && armed?.kind !== 'turn') || !ship) {
      hidePreview();
      return;
    }
    const point = armed?.kind === 'turn' ? bearingPoint(event) : coursePoint(event);
    if (point) showMovePreview(ship, point, battle.ap?.[ship.seat] ?? 0, armed.kind);
    else hidePreview();
  });
  /**
   * The height handle. A ray through a flat pane can only name two coordinates, so the third one is
   * held here: **Shift+wheel** raises or lowers the course while hulls are marked, and the pointer's
   * next click flies to that altitude. Plain wheel is still the zoom — the modifier is the whole
   * difference, and it is taken in the capture phase so the camera never sees it.
   */
  canvas.addEventListener('wheel', (event) => {
    if (!battle || battle.kind !== 'sector' || !marked.size || !event.shiftKey) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const step = Math.max(150, worldPerPixel() * 140) * (event.deltaY < 0 ? 1 : -1);
    courseLift = clampLift(courseLift + step);
    reaim();
  }, { capture: true, passive: false });
  canvas.addEventListener('pointerleave', () => {
    hidePreview();
    hideCourse();
  });
  /**
   * A double click looks at a hull: the eye goes to the fleet it belongs to in a sector, or to
   * the hull in a battle. A sector is framed on its whole board — 570 000 u of sky — so a fleet
   * is a few pixels in it, and the wheel, however fast, is the wrong tool for "show me *this*".
   */
  canvas.addEventListener('dblclick', (event) => {
    if (!battle || busy) return;
    lookAtHull(event.clientX, event.clientY);
  });

  canvas.addEventListener('pointercancel', (event) => {
    doubleClick = false;
    if (panDrag?.pointerId === event.pointerId) panDrag = null;
    if (courseDrag?.pointerId === event.pointerId) courseDrag = null;
    if (courseAim?.pointerId === event.pointerId) courseAim = null;
    if (band) {
      band = null;
      marquee.hidden = true;
    }
  });

  canvas.addEventListener('pointerup', (event) => {
    // The second half of a double click: swallow it, so it neither marks nor flies. The eye is
    // moved by the `dblclick` listener below, which the browser fires after both clicks.
    if (doubleClick) {
      doubleClick = false;
      downAt = null;
      return;
    }
    // A sector aim releases its mark in three dimensions; a press that never moved is the click
    // it always was, and falls through to the ordinary path below.
    if (courseAim && event.pointerId === courseAim.pointerId) {
      const aim = courseAim;
      courseAim = null;
      canvas.releasePointerCapture?.(event.pointerId);
      if (aim.live && aim.mark) {
        // The height the captain dragged to is *held*: the next plain click flies to it too.
        courseLift = clampLift(aim.rise);
        onGround?.({
          x: Math.round(aim.mark.x),
          y: Math.round(aim.mark.y),
          z: Math.round(aim.mark.z),
        });
        downAt = null;
        return;
      }
    }
    // A course drag has its own release: a mark if it moved, a selection if it did not.
    if (courseDrag && event.pointerId === courseDrag.pointerId) {
      const course = courseDrag;
      courseDrag = null;
      canvas.releasePointerCapture?.(event.pointerId);
      hidePreview();
      if (course.live) {
        const ship = battle?.ships.find((entry) => entry.id === course.shipId);
        const base = course.mark ?? coursePoint(event, course.shipId);
        if (base && ship) {
          const planeY = Number(ship.y) || 0;
          const point = clampArenaPoint({ x: base.x, y: planeY + (course.rise ?? 0), z: base.z });
          onCourse?.(course.shipId, {
            x: Math.round(point.x), y: Math.round(point.y), z: Math.round(point.z),
          });
        }
      } else {
        onPick?.(course.shipId);
      }
      return;
    }
    const drag = panDrag?.pointerId === event.pointerId ? panDrag : null;
    if (drag) panDrag = null;
    // The drag moved the camera, so it is not also a mark on the map.
    if (drag?.moved) return;
    if (!battle || busy) return;
    const rect = canvas.getBoundingClientRect();
    // A rubber band marks every hull of the captain's own seat it covered, and nothing else.
    if (band?.live) {
      const box = boxOf(
        { x: band.x0 - rect.left, y: band.y0 - rect.top },
        { x: event.clientX - rect.left, y: event.clientY - rect.top },
      );
      const own = (battle.ships ?? [])
        .filter((ship) => ship.seat === battle.viewSeat && hullOf(ship) > 0)
        .map(screenOf)
        .filter(Boolean);
      const ids = hullsInBox(own, box);
      band = null;
      marquee.hidden = true;
      onMarquee?.(ids);
      return;
    }
    band = null;
    marquee.hidden = true;
    // The left button marks and the middle one flies; the right one is the camera, never a click.
    if (event.button !== 0 && event.button !== 1) return;
    if (downAt && downAt.button !== event.button) return;
    if (downAt && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 6) return;
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects([...nodes.values()].map((node) => node.hit), false);
    if (hits.length) {
      const shipId = hits[0].object.userData.shipId;
      onPick?.(shipId);
      return;
    }
    // A click on the world itself opens its ground map. Marked hulls or an armed skill own the click instead —
    // those are courses and targets, not a dive — and a fight is off the chain entirely.
    if (event.button === 0 && !armed && !marked.size && battle?.kind === 'sector' && onWorld
      && worldUnder(event.clientX, event.clientY)) {
      hidePreview();
      onWorld();
      return;
    }
    // A middle click on bare space is still the camera's: the fitted shot comes back (ADR-0099).
    if (event.button === 1) {
      resetShot();
      hidePreview();
      return;
    }
    const point = armed?.kind === 'turn' ? bearingPoint(event) : coursePoint(event);
    if (point) onGround?.(point);
    hidePreview();
  });

  /**
   * The shot a scene opens on: the whole fight, or the sector's world with its hulls around it.
   * It is also taken again when the canvas changes shape, because a frame fitted to a viewport
   * that was not measured yet is a frame that clips — the camera's own orbit still wins.
   */
  /**
   * The shot a sector opens on. The captain stands near the world, so the planet and the belt are
   * readable; the sector's reach is what he can see by pulling the wheel back. The eye is put on
   * the far side of the world from the star, a third of a right angle round from dead astern, so
   * the system's sun sits near the edge of the glass with the world lit from behind it — the one
   * arrangement that shows both, which is what a sector in a system actually looks like.
   */
  function sectorShot() {
    const star = battle?.terrain?.star ?? null;
    const flat = star ? Math.hypot(star.x, star.z) : 0;
    if (!flat) return SHOT_DIRECTION_SECTOR;
    const back = new THREE.Vector3(-star.x / flat, 0, -star.z / flat);
    const side = new THREE.Vector3(-back.z, 0, back.x);
    // A little off dead astern: the sun sits just past the world's shoulder, so the rim light on
    // the planet and the disc of the sun agree about where the light is coming from.
    const turn = (22 * Math.PI) / 180;
    // Slightly under the plane, so the eye looks *up* at the world and the sun is in the frame
    // behind it rather than above the top edge.
    return back.multiplyScalar(Math.cos(turn)).addScaledVector(side, Math.sin(turn)).setY(-0.16).normalize();
  }

  function openScene() {
    if (!battle) return;
    const world = battle.world;
    // A sector opens on its world and the belt round it — the tools a captain aims with — and the
    // rest of the sector's reach is a wheel turn away. A fight frames its hulls instead.
    const board = battle.kind === 'sector' ? Number(battle.board) || 0 : 0;
    const framed = board > 0 ? Number(battle.frame) || board : 0;
    const points = board > 0 ? [] : shotPoints();
    if (board > 0) points.push({ x: 0, y: Number(world?.y) || 0, z: 0, size: framed * BOX_OF_SPHERE });
    else if (world) points.push({ x: 0, y: Number(world.y) || 0, z: 0, size: Number(world.radius) || 120 * SECTOR_SCALE });
    if (!points.length) return;
    const { target, distance } = fitShot(points);
    controls.target.copy(target);
    camera.position.copy(target).addScaledVector(board > 0 ? sectorShot() : SHOT_DIRECTION, distance);
    controls.update();
  }

  function resize() {
    const width = container.clientWidth || 1;
    const height = container.clientHeight || 1;
    // A hidden or collapsed panel reports nothing: a zero-width glass has no aspect, and fitting a
    // shot through it throws the eye thousands of lengths away from a scene that was fine.
    if (width < 2 || height < 2) return;
    renderer.setSize(width, height, false);
    labelRenderer.setSize(width, height);
    // The composer renders at the canvas' own ratio and size, or the post chain draws at 1×1.
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(width, height);
    bloomPass.setSize(width, height);
    const aspect = width / height;
    const changed = Math.abs(aspect - camera.aspect) > 1e-4;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    if (changed && battle && !orbited) openScene();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  /**
   * The rock art is 775 ms of arithmetic on a 512² grid, so it is generated in a worker and
   * then kept for the session — one set of maps and four meshes for every belt.
   */
  function ensureRockArt() {
    if (rockArtAsked) return;
    rockArtAsked = true;
    rockMapsPixels()
      .then((pixels) => {
        if (disposed) return;
        rockArt = createRockArt(4, pixels);
        // The belt was skipped while the maps were generating; a key that changes is what
        // makes the next draw build it.
        terrainKey = `${terrainKey}!art`;
        draw();
      })
      .catch(() => { rockArtAsked = false; });
  }

  /** Scratch objects for the lens shake, so a blast does not allocate a quaternion a frame. */
  const shakeEuler = new THREE.Euler();
  const shakeQuat = new THREE.Quaternion();
  /** Last frame's range to the world, and when the door last opened: see the end of `frame`. */
  let worldAway = 0;
  let doorAt = -Infinity;

  function frame() {
    if (disposed) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - (frame.last ?? now)) / 1000);
    frame.last = now;
    controls.update();
    nebulaSky?.update(dt, camera);
    nebulaField?.update(dt, camera);
    // The action channels ride on every hull's flight pose, and the effects engine advances.
    const bodies = sectorBodies();
    const sectorBoard = Number(battle?.board) || BATTLE.arenaRadius;
    // Every course in the air, so two hulls on converging courses actually meet: the arena solves a
    // ram as OBB against OBB with the contact torque, and both hulls are moved by it.
    const airborne = [...flights.values()];
    for (const [id, node] of nodes) {
      const channel = node.actor.update(dt);
      // A flame burns only as hard as the tick's flight makes it; a parked hull keeps the
      // arena's pilot flame, and the drive's light bleeds off between rounds.
      node.throttle = Math.max(0, (node.throttle ?? 0) * Math.exp(-dt * 2.4));
      const flight = flights.get(id);
      if (flight) {
        // The wall is the board the captain may mark on: a sector ends at its rim, a fight at the
        // engagement sphere. Flying past either would put a hull where no course could follow it.
        stepFlight(flight, dt, { wallRadius: sectorBoard, hulls: airborne });
        applyFlight(id, node);
        if (flight.lastHit) contactFeedback(flight, node);
        if (flight.phase === 'done') flights.delete(id);
      }
      poseNode(node, channel);
      updatePlume(node);
      // Remember where this hull is on the glass, so the next redraw can fly it there instead of
      // snapping it (see `reconcileFlight`).
      drawnAt.set(id, {
        x: node.base.x, y: node.base.y, z: node.base.z, yaw: node.base.yaw, pitch: node.base.pitch,
      });
    }
    settleFlights();
    reportFlight();
    // The selection and swarm rings are the hulls', not the map's: they follow a replay.
    if (selectedShip && nodes.has(selectedShip)) {
      const place = nodes.get(selectedShip).group.position;
      selection.position.set(place.x, place.y - 30 * SECTOR_SCALE, place.z);
    }
    for (const ring of markRings.children) {
      const node = nodes.get(ring.userData.shipId);
      if (!node) continue;
      const place = node.group.position;
      ring.position.set(place.x, place.y - 34 * SECTOR_SCALE, place.z);
    }
    combat.update(dt);
    combat.pumpPrewarm(2);
    // A flash decays to the resting bloom; a flash that stays is a brighter scene.
    bloomPass.strength += (BLOOM.base - bloomPass.strength) * Math.min(1, dt * 4.5);
    // Camera shake: jitter the lens for a few frames, then put the captain's own angle back.
    let restore = null;
    if (shake > 0.001) {
      restore = camera.quaternion.clone();
      const amount = shake * 0.006;
      shakeEuler.set(
        (Math.random() - 0.5) * amount,
        (Math.random() - 0.5) * amount,
        (Math.random() - 0.5) * amount,
      );
      camera.quaternion.multiply(shakeQuat.setFromEuler(shakeEuler));
      shake = Math.max(0, shake - dt * 2.8);
    }
    composer.render();
    labelRenderer.render(scene, camera);
    if (restore) camera.quaternion.copy(restore);
    // The world is the sector's door into the surface map (owner, 2026-12-01: *"switch to the planet
    // surface when more then 60% of the screen is covered by the planet surface"*). Measured on the
    // projected disc, so a wheel aimed at a hull in the far belt opens nothing, and the door only
    // opens on a lens that is still closing in — a captain looking around is not diving anywhere.
    // It fires on the frame the share crosses the mark, which the damping reaches after the wheel
    // has stopped, and not again for half a second: the eye creeps a few more frames once the ground
    // has taken over, and one opening is one opening.
    const disc = worldDisc();
    const closing = disc.away < worldAway;
    worldAway = disc.away;
    if (battle?.kind !== 'battle' && closing && !disc.inside && disc.share >= WORLD_SHARE && now - doorAt > 400) {
      doorAt = now;
      onZoomIn?.();
    }
    frameHook?.();
    requestAnimationFrame(frame);
  }
  frame();

  // The arena's sky, once for the whole view: a wall of cloud at the engagement sphere's own
  // radius and three cloud layers that ride the camera, so a sector reads as somewhere in
  // space rather than as an empty box.
  nebulaSky = createNebulaSky({ radius: BATTLE.arenaRadius });
  scene.add(nebulaSky.wall);
  scene.add(nebulaSky.layers);

  const api = {
    /**
     * The orbital economy, drawn where it happens: a ring on every field a platform can stand on,
     * a hub at the station, a pod for each module on its berth, a rig on its stone and a globe in
     * its bank. Pure paint — every position is handed down by the rules, and nothing here decides.
     */
    economy({ fields = [], banks = [], station = null, modules = [], fieldOps = [], gasOps = [], scale = 1 } = {}) {
      while (econGroup.children.length) {
        const child = econGroup.children.pop();
        child.traverse?.((node) => {
          node.geometry?.dispose?.();
          node.material?.dispose?.();
        });
      }
      // The sector is a million units across, so a marker is sized against the world, not the
      // arena: a station is a fraction of its planet's radius, and a ring is read from any angle
      // because the camera usually looks along the ecliptic and a flat ring would vanish.
      const HUB = Math.max(600, Number(scale) || 1);
      const hoop = (radius, tube, colour, opacity, tilt = 0) => {
        const mesh = new THREE.Mesh(
          new THREE.TorusGeometry(Math.max(1, radius), Math.max(1, tube), 8, 64),
          new THREE.MeshBasicMaterial({
            color: colour, transparent: true, opacity, depthWrite: false,
          }),
        );
        mesh.rotation.x = -Math.PI / 2 + tilt;
        return mesh;
      };
      const pod = (width, height, depth, colour, intensity = 0.35) => new THREE.Mesh(
        new THREE.BoxGeometry(width, height, depth),
        new THREE.MeshStandardMaterial({
          color: colour, metalness: 0.55, roughness: 0.45, emissive: colour, emissiveIntensity: intensity,
        }),
      );
      for (const field of fields) {
        const radius = Math.max(HUB * 0.9, (Number(field.spread) || 0) * 0.72);
        const colour = field.worked ? 0x6b7280 : field.richness >= 3 ? 0xf6ad55 : field.richness === 2 ? 0xecc94b : 0x4fd1c5;
        const marker = new THREE.Group();
        // Two crossed hoops: a field reads as a marked place from above and from the side.
        marker.add(hoop(radius, radius * 0.015, colour, field.worked ? 0.18 : 0.55));
        marker.add(hoop(radius, radius * 0.015, colour, field.worked ? 0.14 : 0.4, Math.PI / 2));
        const bead = new THREE.Mesh(
          new THREE.SphereGeometry(Math.max(1, radius * 0.045), 12, 8),
          new THREE.MeshStandardMaterial({ color: colour, emissive: colour, emissiveIntensity: 0.8 }),
        );
        marker.add(bead);
        marker.position.set(Number(field.x) || 0, Number(field.y) || 0, Number(field.z) || 0);
        marker.userData = { economy: 'field', id: field.id };
        econGroup.add(marker);
      }
      for (const bank of banks) {
        const marker = hoop((Number(bank.r) || HUB) * 0.78, HUB * 0.06, 0xd6bcfa, 0.22);
        marker.position.set(Number(bank.x) || 0, Number(bank.y) || 0, Number(bank.z) || 0);
        marker.userData = { economy: 'bank', id: bank.id };
        econGroup.add(marker);
      }
      if (station) {
        const group = new THREE.Group();
        const hub = pod(HUB * 0.5, HUB * 0.5, HUB * 0.5, 0xbfdbfe, 0.3);
        const halo = new THREE.Mesh(
          new THREE.TorusGeometry(HUB * 0.95, HUB * 0.06, 8, 64),
          new THREE.MeshStandardMaterial({ color: 0x7dd3fc, emissive: 0x38bdf8, emissiveIntensity: 0.7, metalness: 0.6, roughness: 0.3 }),
        );
        halo.rotation.x = Math.PI / 2.6;
        const mast = pod(HUB * 0.1, HUB * 0.95, HUB * 0.1, 0xe2e8f0, 0.25);
        group.add(hub, halo, mast);
        group.position.set(Number(station.x) || 0, Number(station.y) || 0, Number(station.z) || 0);
        group.rotation.y = Number(station.yaw) || 0;
        group.scale.setScalar(1 + 0.18 * Math.max(0, (Number(station.level) || 1) - 1));
        group.userData = { economy: 'station', id: station.id ?? null };
        econGroup.add(group);
      }
      for (const module of modules) {
        const block = pod(HUB * 0.26, HUB * 0.2, HUB * 0.36, 0x93c5fd, 0.4);
        block.position.set(Number(module.x) || 0, Number(module.y) || 0, Number(module.z) || 0);
        block.rotation.y = Number(module.yaw) || 0;
        block.userData = { economy: 'module', id: module.key };
        econGroup.add(block);
      }
      for (const op of fieldOps) {
        const rig = new THREE.Mesh(
          new THREE.CylinderGeometry(HUB * 0.12, HUB * 0.26, HUB * 0.42, 8),
          new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xf59e0b, emissiveIntensity: 0.5, metalness: 0.5, roughness: 0.4 }),
        );
        rig.position.set(Number(op.x) || 0, Number(op.y) || 0, Number(op.z) || 0);
        rig.rotation.y = Number(op.yaw) || 0;
        rig.userData = { economy: 'platform', id: op.id };
        econGroup.add(rig);
      }
      for (const op of gasOps) {
        const globe = new THREE.Mesh(
          new THREE.IcosahedronGeometry(HUB * 0.24, 0),
          new THREE.MeshStandardMaterial({ color: 0xc4b5fd, emissive: 0x8b5cf6, emissiveIntensity: 0.6, transparent: true, opacity: 0.9 }),
        );
        globe.position.set(Number(op.x) || 0, Number(op.y) || 0, Number(op.z) || 0);
        globe.userData = { economy: 'scoop', id: op.id };
        econGroup.add(globe);
      }
      econLast = { fields, banks, station, modules, fieldOps, gasOps, scale };
      ensureStationArt();
      return econGroup.children.length;
    },
    setBattle(next, seat) {
      if (!next) return;
      battle = { ...next, viewSeat: seat };
      // Frame the scene when it changes — a new system, or a sector turning into a fight —
      // and never again: the captain's camera is his own. A new scene also forgets the wrecks
      // of the last one.
      const id = String(next.id ?? next.system ?? next.name ?? '');
      if (id !== sceneId) {
        sceneId = id;
        wrecked.clear();
        draw();
        openScene();
      } else {
        draw();
      }
    },
    /**
     * Fly hulls to a mark, the way the arena flies.
     *
     * Each hull is planned from where it actually is — nose, attitude and all — so a course
     * across the bow is a swing onto the bearing before the drive opens, and the flame burns as
     * hard as the throttle the profile asks for. The formation is kept: a fleet arrives in the
     * shape it left in instead of collapsing onto one point. The promise resolves when the last
     * hull is on its mark, so a caller can spend the turn after the captains have watched it.
     */
    fly(shipIds, to, { spread = true } = {}) {
      const ids = (Array.isArray(shipIds) ? shipIds : [shipIds]).filter((id) => id && nodes.has(id));
      if (!ids.length || !to) return Promise.resolve();
      const centre = { x: 0, y: 0, z: 0 };
      for (const id of ids) {
        const base = nodes.get(id).base;
        centre.x += base.x / ids.length;
        centre.y += base.y / ids.length;
        centre.z += base.z / ids.length;
      }
      // The formation is kept in *shape*, not in size: hulls drawn round a world sit tens of
      // thousands of units apart, and a squadron that arrives that wide is not a squadron on
      // the mark. The offsets are capped to a circle a few hull lengths across.
      const spreadRadius = 120 * SECTOR_SCALE;
      for (const id of ids) {
        const node = nodes.get(id);
        const base = node.base;
        const offset = { x: base.x - centre.x, y: base.y - centre.y, z: base.z - centre.z };
        const size = Math.hypot(offset.x, offset.y, offset.z);
        const shrink = size > spreadRadius ? spreadRadius / size : 1;
        const mark = spread
          ? { x: to.x + offset.x * shrink, y: (to.y ?? 0) + offset.y * shrink, z: to.z + offset.z * shrink }
          : { x: to.x, y: to.y ?? 0, z: to.z };
        const ship = battle?.ships?.find((entry) => entry.id === id);
        // A mark on the rim itself is a legal mark but not a place a hull fits: the shell stops it a
        // hull's radius short, and a course that can never be finished would fly until the console's
        // safety bound. The course ends where the hull can actually sit.
        const hullRadius = Math.max(34 * SECTOR_SCALE, node.length * 0.34);
        const board = Number(battle?.board) || BATTLE.arenaRadius;
        const room = Math.max(1, board - hullRadius - 1);
        const reach = Math.hypot(mark.x, mark.y, mark.z);
        if (reach > room) {
          const press = room / reach;
          mark.x *= press;
          mark.y *= press;
          mark.z *= press;
        }
        // The hull's class sets how it flies, exactly as the arena's profile does, and its own
        // model sets how much room it takes when a rock is in the way.
        const profile = CLASS_PROFILE[classOf(ship?.type)] ?? CLASS_PROFILE.fighter;
        const flight = planFlight(base, mark, { yaw: base.yaw, pitch: base.pitch }, {
          profile,
          bodies: sectorBodies(),
          hullRadius,
          hullLength: node.length,
        });
        // The pair solver needs to know which two hulls these are, so a ram is resolved once.
        flight.id = id;
        flights.set(id, flight);
      }
      return new Promise((resolve) => {
        flightWaiters.push(resolve);
        // A course that cannot finish must not lock the console. The bound does **not** put the
        // hulls on their marks — that would be the one teleport this model forbids — it ends the
        // flight where physics has actually carried the hull, and the next paint reconciles from
        // there like any other pose the server hands down.
        window.setTimeout(() => {
          if (!flights.size) return;
          for (const flight of flights.values()) flight.phase = 'done';
          flights.clear();
          settleFlights();
        }, 45000);
      });
    },
    /**
     * The engine flames as drawn: which style lit them, the throttle they answer, the shader's own
     * clock and the alpha it renders with. A powered flight must show a clock that advances and a
     * flame that burns brighter than a parked hull's pilot light.
     */
    plumes() {
      return [...nodes].map(([id, node]) => {
        const flame = node.plume;
        const inner = flame?.children?.[0]?.material;
        return {
          id,
          procedural: Boolean(flame?.userData?.procedural),
          throttle: Number((node.throttle ?? 0).toFixed(3)),
          opacity: Number((inner?.uniforms?.uOpacity?.value ?? inner?.opacity ?? 0).toFixed(3)),
          time: Number((inner?.uniforms?.uTime?.value ?? 0).toFixed(2)),
          drive: Number((flame?.scale?.z ?? 0).toFixed(1)),
        };
      });
    },
    /** The courses still being flown, for the console probe: pose, speed and thrust per hull. */
    flights() {
      return [...flights].map(([id, flight]) => ({
        id,
        phase: flight.phase,
        gear: FLIGHT_GEARS[flight.gear]?.name ?? 'FULL IMP',
        avoiding: Boolean(flight.avoiding),
        hits: flight.hits,
        hit: flight.lastHit?.kind ?? null,
        throttle: Number(flight.throttle.toFixed(3)),
        speed: Math.round(flight.speed),
        x: Math.round(flight.x),
        y: Math.round(flight.y),
        z: Math.round(flight.z),
        yaw: Number(flight.yaw.toFixed(3)),
        roll: Number(flight.roll.toFixed(3)),
      }));
    },
    /** The course indicator: dots from the fleet to the mark, red when the rule would refuse it. */
    showCourse,
    hideCourse,
    /** The held altitude of a course, and the handle the console's keys turn. */
    lift(delta = 0) {
      if (delta) {
        courseLift = clampLift(courseLift + delta);
        reaim();
      }
      return courseLift;
    },
    resetLift() {
      courseLift = 0;
    },
    /** Hold a fleet where it is drawn, and let go once the server has caught up with it. */
    pin: pinFleet,
    unpin() {
      pinned.clear();
    },
    /** The course indicator's own state, for the console probe. */
    course() {
      return {
        shown: courseGroup.visible,
        colour: `#${courseDots.material.color.getHexString()}`,
        dots: courseDots.geometry.getAttribute('position')?.count ?? 0,
        to: courseRing.position.toArray().map((value) => Math.round(value)),
        foot: courseFoot.visible,
        aiming: Boolean(courseAim?.live),
        lift: courseLift,
      };
    },
    /**
     * A class's art as the view would draw it: the box it fills and which of its own axes is the
     * long one. Art whose long axis is z, or whose bow faces aft, needs a `nose` correction in the
     * manifest — this is how that is measured instead of guessed.
     */
    async modelBox(type) {
      const manifest = await fetch('./models/manifest.json', { cache: 'no-store' }).then((answer) => (answer.ok ? answer.json() : null)).catch(() => null);
      const file = manifest?.ships?.[type];
      if (!file) return { type, file: null, loaded: false };
      const art = await loadModel(`./models/${file}`);
      if (!art) return { type, file, loaded: false };
      const box = new THREE.Box3().setFromObject(art);
      const size = box.getSize(new THREE.Vector3());
      const round = (value) => Math.round(value * 100) / 100;
      const axes = [round(size.x), round(size.y), round(size.z)];
      return {
        type,
        file,
        loaded: true,
        size: axes,
        longest: ['x', 'y', 'z'][axes.indexOf(Math.max(...axes))],
        nose: Number(manifest?.nose?.[type]) || 0,
      };
    },
    /** Step the eye back out of the world: the way out of the surface map (see `closePlanet`). */
    backOffWorld,
    /** The bearing the sector looks from, so diving into a world can start from the same side. */
    bearing() {
      const world = battle?.world ?? null;
      const from = world ? new THREE.Vector3(0, Number(world.y) || 0, 0) : controls.target;
      const out = camera.position.clone().sub(from);
      if (out.lengthSq() < 1e-6) return null;
      out.normalize();
      return { x: out.x, y: out.y, z: out.z };
    },
    /** How much of the glass the world covers, and how far the eye holds from it — the door's probe. */
    worldGlass() {
      const disc = worldDisc();
      return {
        share: Number(disc.share.toFixed(3)),
        away: Number.isFinite(disc.away) ? Math.round(disc.away) : null,
        opens: Number(WORLD_SHARE),
      };
    },
    /** Where the eye is and what it looks at, and how much world one pixel covers — a probe. */
    view() {      const distance = camera.position.distanceTo(controls.target);
      const scale = canvas.clientHeight ? worldPerPixel() : 0;
      return {
        eye: camera.position.toArray().map((value) => Math.round(value)),
        target: controls.target.toArray().map((value) => Math.round(value)),
        distance: Math.round(distance),
        // Nothing is on the glass once a scene is torn down, so there is no scale to report.
        perPixel: scale ? Math.round(scale * 100) / 100 : null,
      };
    },
    /** Where every drawn hull sits right now, parked or flying — for the console probe. */
    poses() {
      return [...nodes].map(([id, node]) => ({
        id,
        x: Math.round(node.base.x),
        y: Math.round(node.base.y),
        z: Math.round(node.base.z),
        yaw: Number(node.base.yaw.toFixed(3)),
        pitch: Number(node.base.pitch.toFixed(3)),
        roll: Number((node.base.roll ?? 0).toFixed(3)),
        throttle: Number((node.throttle ?? 0).toFixed(3)),
      }));
    },
    select(shipIds) {
      // One hull, a whole swarm, or nothing — the lead of the swarm is the one whose card is read
      // and whose guns the hover previews, and every marked hull wears a ring.
      const list = (Array.isArray(shipIds) ? shipIds : shipIds ? [shipIds] : []).filter(Boolean);
      const lead = list[0] ?? null;
      const changed = lead !== selectedShip || list.join('|') !== [...marked].join('|');
      marked.clear();
      for (const id of list) marked.add(id);
      selectedShip = lead;
      draw();
      // The arena's wide shot (ADR-0075): marking a hull frames it together with its nearest enemy
      // — but only when the mark actually changes. A reframe on every render would fight the
      // captain's own orbit, which is the one camera control he owns.
      const ship = battle?.ships?.find((entry) => entry.id === selectedShip);
      if (changed && ship && battle.kind !== 'sector' && list.length === 1) {
        const near = (battle.ships ?? [])
          .filter((entry) => entry.seat !== ship.seat && hullOf(entry) > 0)
          .sort((a, b) => Math.hypot(a.x - ship.x, a.y - ship.y, a.z - ship.z) - Math.hypot(b.x - ship.x, b.y - ship.y, b.z - ship.z))[0];
        frameShot(near ? [ship.id, near.id] : [ship.id]);
      }
    },
    /**
     * Frame a hull or a pair of hulls, keeping the captain's own orbit. A target pick is a
     * selection too: the card, the bracket and the guns all move to that hull, so the shot
     * follows it (ADR-0075).
     */
    focus(shipIds) {
      const list = (Array.isArray(shipIds) ? shipIds : shipIds ? [shipIds] : [])
        .filter((id) => battle?.ships?.some((ship) => ship.id === id && hullOf(ship) > 0));
      if (list.length) frameShot(list);
    },
    /** The armed skill — `{ kind, weapon }` — so hover can preview it before it is spent. */
    setSkill(skill) {
      armed = skill ? (typeof skill === 'string' ? { kind: skill } : skill) : null;
      if (!armed) hidePreview();
      drawRanges();
    },
    /**
     * Where a hull sits on the glass, in the container's own pixels: the target bracket is a
     * DOM overlay, and it has to follow the camera and the replay exactly as the hull does.
     */
    screenOf(shipId) {
      const node = nodes.get(shipId);
      if (!node) return null;
      const point = node.group.position.clone().project(camera);
      return {
        x: (point.x * 0.5 + 0.5) * (container.clientWidth || 1),
        y: (-point.y * 0.5 + 0.5) * (container.clientHeight || 1),
        behind: point.z > 1,
      };
    },
    /** Called after every rendered frame, for the overlays that must track the scene. */
    onFrame(hook) {
      frameHook = typeof hook === 'function' ? hook : null;
    },
    /**
     * Replay one resolved round: the frames the server recorded, played back tick by tick.
     * Each tick is a short flight (the hulls glide to the tick's pose), and every action the
     * frame holds is performed in the arena's own choreography — charge, bolt or warhead,
     * shield ripple, breach, sparks, blast, crash, tumble. This is the WEGO payoff — the plan
     * is written blind and then watched.
     */
    async playFrames(frames, msPerTick = 520) {
      if (!battle || !Array.isArray(frames) || !frames.length) return;
      busy = true;
      hidePreview();
      const glide = Math.max(160, msPerTick * 0.72);
      for (let index = 0; index < frames.length; index += 1) {
        const frame = frames[index];
        // The tick's motion first, so a shot is drawn from where the hull actually is.
        // eslint-disable-next-line no-await-in-loop
        await tweenToStates(frame.ships, glide);
        for (const state of frame.ships) {
          const ship = battle.ships.find((entry) => entry.id === state.id);
          if (!ship) continue;
          ship.x = state.x;
          ship.y = state.y;
          ship.z = state.z;
          ship.yaw = state.yaw;
          ship.pitch = state.pitch ?? ship.pitch ?? 0;
        }
        // The verbs land before the first tick, exactly as the rules apply them.
        if (index === 0) for (const action of frame.actions ?? []) playVerb(action, frame);
        for (const shot of frame.shots ?? []) playShot(shot, frame);
        // Rock, world and hull against hull: the replay shows the impact, not just the log line.
        for (const event of frame.events ?? []) playEvent(event);
        // A hull that reached zero this tick dies on screen.
        for (const state of frame.ships) {
          if (typeof state.hull === 'number' && state.hull <= 0) playDestroyed(state);
        }
        // Update the labels' hull numbers as the round bites.
        for (const state of frame.ships) {
          const label = document.querySelector(`.shiplabel[data-ship="${state.id}"]`);
          if (label && typeof state.hull === 'number') {
            label.textContent = label.textContent.replace(/\d+(?=\/)/, String(state.hull));
          }
        }
        // Let the tick's effects breathe before the next tick moves the hulls.
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, Math.max(40, msPerTick - glide)));
      }
      busy = false;
    },
    shoot(fromId, toId) {
      const from = battle?.ships.find((ship) => ship.id === fromId);
      const to = battle?.ships.find((ship) => ship.id === toId);
      if (!from || !to) return;
      const fromPoint = new THREE.Vector3(from.x, from.y, from.z);
      const toPoint = new THREE.Vector3(to.x, to.y, to.z);
      combat.beam({ from: fromPoint, to: toPoint, color: 0xfff1a8, coreColor: PHASER_CORE, radius: 0.14, duration: 0.45 });
      combat.hullHit({ point: toPoint, count: 16, scale: 1 });
    },
    mark(point, ok = true) {
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(12 * SECTOR_SCALE, 16 * SECTOR_SCALE, 28),
        new THREE.MeshBasicMaterial({ color: ok ? 0x4fd1c5 : 0xf56565, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(point.x, 1 * SECTOR_SCALE, point.z);
      markerGroup.add(ring);
      setTimeout(() => {
        markerGroup.remove(ring);
        ring.geometry.dispose();
        ring.material.dispose();
      }, 900);
    },
    busy(value) {
      busy = Boolean(value);
    },
    loadArt,
    dispose() {
      disposed = true;
      observer.disconnect();
      nebulaField?.dispose();
      combat.dispose();
      composer.dispose?.();
      flashEl.remove();
      controls.dispose();
      renderer.dispose();
      labelRenderer.domElement.remove();
    },
  };
  return api;
}

