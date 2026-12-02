/**
 * A seeded random source for the Christmas decoration, so every render draws
 * the same garland, the same wax drips and the same snowflakes.
 */

/** The increment of the mulberry32 generator. */
const MULBERRY_INCREMENT = 0x6d2b79f5;

/** 2^32, which maps the generator's unsigned 32-bit output into `[0, 1)`. */
const UINT32_RANGE = 4294967296;

/** The middle of the generator's output range `[0, 1)`. */
const RANDOM_MIDPOINT = 0.5;

/** A function returning the next number of a seeded sequence in `[0, 1)`. */
export type RandomSource = () => number;

/** An inclusive pair of bounds, `[low, high]`. */
export type Range = readonly [number, number];

/**
 * Creates a mulberry32 generator. The same seed yields the same sequence on
 * every machine, so every visitor sees the same garland.
 *
 * @param seed - Any integer. Different seeds give unrelated sequences.
 * @returns The generator, whose every call advances the sequence by one.
 */
export function seededRandom(seed: number): RandomSource {
  let state = seed;
  return function next() {
    state = (state + MULBERRY_INCREMENT) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / UINT32_RANGE;
  };
}

/**
 * Draws a number centered on zero, for a spread to either side.
 *
 * @param random - The source, advanced by one.
 * @returns A number in `[-0.5, 0.5)`.
 */
export function centeredRandom(random: RandomSource): number {
  return random() - RANDOM_MIDPOINT;
}

/**
 * Draws one of two outcomes with equal chance.
 *
 * @param random - The source, advanced by one.
 * @returns `true` or `false`, each half the time.
 */
export function coinFlip(random: RandomSource): boolean {
  return random() < RANDOM_MIDPOINT;
}

/**
 * Draws a number between the bounds of a range.
 *
 * @param random - The source, advanced by one.
 * @param range - The bounds. `low` may equal `high`.
 * @returns A number in `[low, high)`.
 */
export function randomInRange(random: RandomSource, [low, high]: Range): number {
  return low + random() * (high - low);
}
