/**
 * One number, shared by the rules that need it without importing each other.
 *
 * Every length in a sector is written against this multiplier (ADR-0189): the map, the world,
 * the belt, the banks, the hulls, the guns and the speeds. It lives in its own module because
 * `empire-rules` and `tactical-rules` both need it and `tactical-rules` already imports
 * `empire-rules` — a constant is a cheaper seam than a cycle.
 *
 * 30 (owner, 2026-11-30: *"enlarge every world's map thirty times"*) is 1.5× the arena of 20.
 */
export const SECTOR_SCALE = 30;

/**
 * How much room a sector gives beyond that ruler — the *volume*, not the things in it.
 *
 * The owner's second enlargement (2026-12-01: *"make each planet's arena ten times bigger, with a
 * star on the edge, asteroid fields and nebulas to fill the space"*). Hulls, rocks, worlds and
 * guns keep their size; the sphere they fly in, the belt, the banks and the star grow by this, and
 * so do the speeds and the turn's reach, so a course across the new space still takes seconds
 * rather than a minute.
 */
export const SECTOR_REACH = 10;
