/**
 * The Starfury's own flame, as geometry the whole fleet can wear.
 *
 * The owner: *"the Starfury model has its own flames -- verify how they look and use them for every other
 * ship, keeping the flame scaling with the throttle."* Those flames are painted art, not a cone: crossed
 * fins with the plume gradient in the texture, drawn with `alphaMode: BLEND`, `doubleSided`, no depth
 * write and white emissive. Extracted from `models/varcula.glb` together with its own WebP maps.
 *
 * **One torch, not four.** The model's `Main_Thrust_Thrust_0` is the fighter's four nacelles in a single
 * mesh -- one pair of crossed fins at each corner of the mesh. This is the -x/-y corner on its own, its axis
 * moved to the origin and its fin half-span normalised to 1, so `scale(width, width, length)` gives one
 * Starfury torch per engine bell, and the same art answers the throttle on every hull (ADR-0155).
 */
export const PLUME_ART = Object.freeze({  plume: Object.freeze({"quads":4,"positions":[-0.03851,-0.96233,0.98734,-0.03851,0.96233,0.98734,0.03782,-0.96233,0.01265,0.03782,0.96233,0.01265,-1,-0.00034,0.97469,0.92367,-0.00034,1,-0.92367,-0.00034,0,1,-0.00034,0.02531,0.64144,-0.68064,0.99629,-0.71845,0.67996,0.9784,0.71777,-0.68064,0.0216,-0.64212,0.67996,0.0037,-0.71845,-0.68064,0.9784,0.64144,0.67996,0.99629,-0.64212,-0.68064,0.0037,0.71777,0.67996,0.0216],"uvs":[1,1,1,0,0,1,0,0,1,1,1,0,0,1,0,0,1,1,1,0,0,1,0,0,1,1,1,0,0,1,0,0],"indices":[0,1,2,1,3,2,4,5,6,5,7,6,8,9,10,9,11,10,12,13,14,13,15,14]}),
  centre: Object.freeze({"quads":1,"positions":[1,-0.97673,1,1,0.97673,1,-1,-0.97673,0,-1,0.97673,0],"uvs":[0,0,1,0,0,1,1,1],"indices":[0,1,2,1,3,2]}),
  maps: Object.freeze({
    base: 'art/plume-base.webp',
    emissive: 'art/plume-emissive.webp',
    centreBase: 'art/centre-base.webp',
    centreEmissive: 'art/centre-emissive.webp',
  }),
});
