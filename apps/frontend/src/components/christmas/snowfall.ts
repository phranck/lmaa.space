import { type RandomSource, type Range, randomInRange } from "./seeded-random";

/** Flakes per CSS pixel of hero width, which makes 70 flakes over 1024px. */
const FLAKES_PER_PIXEL = 70 / 1024;

/** Diameter of a flake in CSS pixels. */
const FLAKE_DIAMETER: Range = [1.2, 3.8];

/** Opacity of a flake, from `0` (invisible) to `1` (solid white). */
const FLAKE_OPACITY: Range = [0.4, 0.85];

/** Falling speed in CSS pixels per second: slow enough to read as drifting snow rather than as rain. */
const FALL_SPEED: Range = [27, 50];

/** How far a flake sways to either side, in CSS pixels. */
const SWAY_AMPLITUDE: Range = [4, 9];

/** Seconds of one full sway, there and back. */
const SWAY_PERIOD: Range = [4, 8];

/** A full turn in radians, the span a sway's start phase is drawn from. */
const FULL_TURN = Math.PI * 2;

/** Diameter from which a flake is drawn soft, as if nearer than the focus, in CSS pixels. */
const SOFT_FROM_DIAMETER = 2;

/**
 * How much more room a landed flake takes in the bank than its own disc,
 * because settled snow is loose. It sets how fast the bank grows: at `4` the
 * bank gains about a tenth of a pixel per second and fills in about five
 * minutes.
 */
const SNOW_LOOSENESS = 4;

/** How many of its radii a landed flake's snow reaches to either side, which spreads the snow of the largest flake over about 23px. */
const SNOW_SPREAD = 6;

/**
 * Seconds a landed flake lies visible on the bank before it has merged into
 * it. Over this time its snow goes into the bank bit by bit, so the bank rises
 * under it rather than heaping up at the moment it touches down.
 */
export const FLAKE_REST_SECONDS = 5;

/** A flake that has landed and lies on the bank while it merges into it. */
export interface LyingFlake {
  /** The flake as it fell. */
  readonly flake: Flake;
  /** Where it lies, in CSS pixels from the hero's left edge. */
  readonly x: number;
  /** Seconds it has lain, from `0` up to {@link FLAKE_REST_SECONDS}, when it is gone. */
  age: number;
}

/** One falling flake. */
export interface Flake {
  /** Middle of its sway, in CSS pixels from the hero's left edge. */
  readonly x: number;
  /** Height of its center, in CSS pixels from the hero's top edge; grows as it falls. */
  y: number;
  /** Radius in CSS pixels. */
  readonly radius: number;
  /** Opacity from `0` to `1`. */
  readonly opacity: number;
  /** `true` for a flake drawn soft, as if nearer than the focus. */
  readonly soft: boolean;
  /** Falling speed in CSS pixels per second. */
  readonly speed: number;
  /** Sway to either side, in CSS pixels. */
  readonly swayAmplitude: number;
  /** Seconds of one full sway. */
  readonly swayPeriod: number;
  /** Start phase of the sway in radians, so the flakes do not sway in step. */
  readonly swayPhase: number;
}

/**
 * Number of flakes over a hero of a width, so the snow is as dense on a phone
 * as on a wide screen.
 *
 * @param width - Width of the hero in CSS pixels.
 * @returns The flake count, `0` for a hero of no width.
 */
export function flakeCount(width: number): number {
  return Math.round(width * FLAKES_PER_PIXEL);
}

/**
 * Draws a new flake somewhere across the hero.
 *
 * @param random - Source of the flake's look and motion.
 * @param width - Width of the hero in CSS pixels.
 * @param y - Height to start at, in CSS pixels from the top edge.
 * @returns The flake.
 */
export function spawnFlake(random: RandomSource, width: number, y: number): Flake {
  const diameter = randomInRange(random, FLAKE_DIAMETER);
  return {
    x: random() * width,
    y,
    radius: diameter / 2,
    opacity: randomInRange(random, FLAKE_OPACITY),
    soft: diameter > SOFT_FROM_DIAMETER,
    speed: randomInRange(random, FALL_SPEED),
    swayAmplitude: randomInRange(random, SWAY_AMPLITUDE),
    swayPeriod: randomInRange(random, SWAY_PERIOD),
    swayPhase: random() * FULL_TURN,
  };
}

/**
 * Where a flake is across the hero at a moment.
 *
 * @param flake - The flake.
 * @param time - Seconds since the snow began.
 * @returns Its center in CSS pixels from the left edge.
 */
export function flakeX(flake: Flake, time: number): number {
  return (
    flake.x +
    flake.swayAmplitude * Math.sin((FULL_TURN * time) / flake.swayPeriod + flake.swayPhase)
  );
}

/**
 * Half the width over which a landed flake's snow goes into the bank. It is
 * wider than the flake, because its snow stands for loose snow around it, and
 * heaped under the flake alone it would rise as a bump.
 *
 * @param flake - The landed flake.
 * @returns CSS pixels to either side of where it lies.
 */
export function flakeSnowReach(flake: Flake): number {
  return flake.radius * SNOW_SPREAD;
}

/**
 * Snow a flake adds to the bank when it lands.
 *
 * @param flake - The landed flake.
 * @returns Square CSS pixels of bank cross section.
 */
export function flakeSnow(flake: Flake): number {
  return Math.PI * flake.radius * flake.radius * SNOW_LOOSENESS;
}
