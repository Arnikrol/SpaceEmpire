/**
 * Every pointer and key binding, in one place.
 *
 * The start screen and the Controls panel render this list, and nothing else describes the
 * controls in prose, so the two can never drift apart. The rows are written for the captain —
 * what the button *does*, in the place it does it — and each `where` names a place the player is
 * actually in: the galaxy, one world's sector, or a battle round.
 */

/** @typedef {{ keys: string[], what: string }} ControlRow */

export const CONTROL_GROUPS = Object.freeze([
  Object.freeze({
    where: 'Galaxy',
    blurb: 'The map of stars: pick a world, pick a fleet, then pick where it flies. The camera works exactly as it does over a world — right drag to orbit, middle drag to slide, the wheel to zoom toward the pointer.',
    rows: Object.freeze([
      Object.freeze({ keys: ['Left click'], what: 'pick a world and read it; click one of your fleets, then a star, to fly it there' }),
      Object.freeze({ keys: ['Middle hold', 'drag'], what: 'slide the galaxy across the screen' }),
      Object.freeze({ keys: ['Middle click'], what: 'put the view back on the fitted shot of the whole galaxy' }),
      Object.freeze({ keys: ['Right drag'], what: 'orbit the camera; the angle you leave it at is kept' }),
      Object.freeze({ keys: ['Wheel'], what: 'zoom toward the pointer — the world under it comes to the eye' }),
      Object.freeze({ keys: ['Double click', 'space'], what: 'put the view back on the fitted shot of the whole galaxy (a double click on a world opens its sector)' }),
      Object.freeze({ keys: ['Esc'], what: 'let go of the chosen fleet' }),
    ]),
  }),
  Object.freeze({
    where: 'Sector',
    blurb: 'One world in 3D, with the hulls that are over it and the stones and gas around it. Hulls fly on the arena\'s own drive: they swing their nose onto the bearing, spool up, carry their mass and bounce off rocks.',
    rows: Object.freeze([
      Object.freeze({ keys: ['Left click'], what: 'mark one hull; with nothing marked, a click on the world opens its surface map, and a click on a stone reads it instead of flying into it' }),
      Object.freeze({ keys: ['Left hold', 'drag'], what: 'with hulls marked: aim the course in three dimensions — the drag sets the place and its vertical travel sets the altitude (held after the release), and the release flies it' }),
      Object.freeze({ keys: ['Shift', 'left drag'], what: 'the marking square: it marks every own hull inside, and they then fly as one swarm' }),
      Object.freeze({ keys: ['Left click space'], what: 'with hulls marked: fly the course to that point — the autopilot flies the arena\'s own drive, and the strip above the map reads gear, impulse, speed, bank and the distance left' }),
      Object.freeze({ keys: ['Shift', 'wheel'], what: 'raise or lower the course out of the fleet\'s plane — the third dimension, so a click can send hulls up, down or over the top' }),
      Object.freeze({ keys: ['PageUp', 'PageDown'], what: 'the same height handle on the keys; the hint prints how high the mark is held' }),
      Object.freeze({ keys: ['Middle hold', 'drag'], what: 'slide the view across the screen' }),
      Object.freeze({ keys: ['Middle click'], what: 'put the view back on the fitted shot' }),
      Object.freeze({ keys: ['Right drag'], what: 'orbit the camera; the angle you leave it at is kept' }),
      Object.freeze({ keys: ['Wheel'], what: 'zoom toward the pointer — the fleet under it comes to the eye, and the wheel goes close enough to read a hull' }),
      Object.freeze({ keys: ['Double click', 'a hull'], what: 'put the eye on that fleet: one keystroke\'s worth of close shot, with the whole formation in frame (double-click bare space for the fitted shot)' }),
      Object.freeze({ keys: ['Esc'], what: 'leave the sector and return to the galaxy' }),
    ]),
  }),
  Object.freeze({
    where: 'Surface',
    blurb: 'One world up close: the ground the colony stands on. The camera is the sector\'s own — right drag to orbit, middle drag to slide, the wheel to zoom toward the pointer — and the left button is the builder\'s hand.',
    rows: Object.freeze([
      Object.freeze({ keys: ['Left click'], what: 'set down the building or hull in the palette; with nothing in hand, click the ground to read it and the capital for its menu' }),
      Object.freeze({ keys: ['Middle hold', 'drag'], what: 'slide the view across the ground' }),
      Object.freeze({ keys: ['Middle click'], what: 'put the view back on the capital shot' }),
      Object.freeze({ keys: ['Right drag'], what: 'orbit the camera; the angle you leave it at is kept, and the bearing carries back out to the sector' }),
      Object.freeze({ keys: ['Wheel'], what: 'zoom toward the pointer — the ground under it comes to the eye; pull all the way out and the sector takes over' }),
      Object.freeze({ keys: ['Esc'], what: 'put the palette away, or close the capital\'s menu' }),
    ]),
  }),
  Object.freeze({
    where: 'Battle',
    blurb: "Turns go round the table: your phase, then the rival phase. Write a course, and a shot or a verb fires the moment you click it.",
    rows: Object.freeze([
      Object.freeze({ keys: ['Left click'], what: 'mark one hull; on a contact row it becomes the target' }),
      Object.freeze({ keys: ['Left hold', 'drag'], what: 'the marking square: mark several hulls and they fly alike until one is given its own orders' }),
      Object.freeze({ keys: ['Left click space'], what: 'with hulls marked: write the course to that point — the older point-and-click order' }),
      Object.freeze({ keys: ['Middle hold', 'drag'], what: 'on a hull: fly it — the arc, the price and any crash are previewed and the order is written on release; on bare space: slide the view' }),
      Object.freeze({ keys: ['Middle click'], what: 'put the view back on the fitted shot' }),
      Object.freeze({ keys: ['Right drag'], what: 'orbit the camera' }),
      Object.freeze({ keys: ['Wheel'], what: 'zoom toward the pointer — the hull under it comes to the eye' }),
      Object.freeze({ keys: ['Double click', 'a hull'], what: 'put the eye on that hull, close enough to read it (bare space: the fitted shot)' }),
      Object.freeze({ keys: ['Click a gun', 'or a verb'], what: 'arm it; the next click on an enemy fires, the next click on space flies the hull' }),
      Object.freeze({ keys: ['T'], what: 'step to the next enemy contact' }),
      Object.freeze({ keys: ['Esc'], what: 'put the armed gun or verb away' }),
      Object.freeze({ keys: ['Enter', 'Space'], what: 'on a focused shield face: route power to it (the faces are buttons)' }),
      Object.freeze({ keys: ['Tab'], what: 'walk between the buttons — every one of them answers to Enter' }),
    ]),
  }),
]);

/** Every binding as one flat list of `keys` strings, for a guard test. */
export const ALL_BINDINGS = Object.freeze(
  CONTROL_GROUPS.flatMap((group) => group.rows.flatMap((row) => row.keys.map((key) => key.toLowerCase()))),
);
