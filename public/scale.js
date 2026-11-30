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
