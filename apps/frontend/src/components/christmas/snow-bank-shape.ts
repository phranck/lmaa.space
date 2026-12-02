/**
 * The shape the snow bank is drawn in: the smooth surface of its columns with
 * a ripple of broad lumps and fine grain on top, and the snow hanging over the
 * hero's bottom edge in irregular lobes, like snow over eaves. The shape is
 * only drawn; the snow itself stays the column depths of `snow-bank.ts`.
 */

import { hashToUnit, type RandomSource } from "./seeded-random";
import { BANK_COLUMN_WIDTH, BANK_MAX_DEPTH, type SnowBank } from "./snow-bank";

/** Smooth noise along the hero: the distance between its crests and its height to either side, in CSS pixels. */
interface NoiseLayer {
  readonly wavelength: number;
  readonly amplitude: number;
}

/**
 * The surface's ripple as layers of smooth noise: a fine grain, and broad
 * lumps whose slopes catch the light.
 */
const RIPPLE_LAYERS: readonly NoiseLayer[] = [
  { wavelength: 9, amplitude: 0.6 },
  { wavelength: 34, amplitude: 1.4 },
];

/** Highest the ripple rises above the smooth surface, in CSS pixels. */
const RIPPLE_HEIGHT = RIPPLE_LAYERS.reduce((sum, layer) => sum + layer.amplitude, 0);

/** Depth in CSS pixels from which the ripple has its full height; a thinner bank ripples less, so a dusting stays a dusting. */
const RIPPLE_FULL_DEPTH = 10;

/**
 * The lobes the snow hangs over the edge in, as layers of smooth noise:
 * rounded lobes a hand's width apart, and a slow swell that lets some stretches
 * hang further than others. The amplitudes are shares of {@link LOBE_RANGE}.
 */
const LOBE_LAYERS: readonly NoiseLayer[] = [
  { wavelength: 22, amplitude: 0.65 },
  { wavelength: 70, amplitude: 0.35 },
];

/** The sum of the lobe layers' amplitudes, which their noise spans to either side of its middle. */
const LOBE_RANGE = LOBE_LAYERS.reduce((sum, layer) => sum + layer.amplitude, 0);

/** Share of the longest hang that the shortest lobe still hangs, so the edge is never bare under a deep bank. */
const LOBE_FLOOR = 0.15;

/** How far the snow hangs over the edge at its longest lobe, as a share of the bank's depth above it. */
const HANG_SHARE = 0.7;

/** Depth of the bank in CSS pixels below which no snow hangs over the edge yet. */
const HANG_FROM_DEPTH = 4;

/** Depth of the bank in CSS pixels from which the snow hangs over the edge as far as {@link HANG_SHARE} lets it; between {@link HANG_FROM_DEPTH} and this it creeps over. */
const HANG_FULL_DEPTH = 16;

/** Height of the strip the bank is drawn in above the hero's bottom edge, in CSS pixels: the deepest bank with its ripple. */
export const SNOW_STRIP_HEIGHT = Math.ceil(BANK_MAX_DEPTH + RIPPLE_HEIGHT) + 1;

/** How far below the hero's bottom edge the snow can hang, in CSS pixels; the snow canvas reaches this far out of the hero. */
export const SNOW_HANG_HEIGHT = Math.ceil(BANK_MAX_DEPTH * HANG_SHARE) + 1;

/** Upper end of a drift's seed, so it stays a safe integer for the hash. */
const SEED_RANGE = 2 ** 30;

/** What gives one visit's bank its own irregular shape. */
export interface SnowDrift {
  /** Seed of the surface's ripple and of the lobes over the edge, `0` up to {@link SEED_RANGE}. */
  readonly seed: number;
}

/**
 * The snow at one position across the hero, in CSS pixels from its bottom
 * edge: it reaches up to {@link top} and hangs down to {@link hang} below the
 * edge.
 */
export interface SnowColumn {
  /** Height of the snow's top above the edge, `0` or more. */
  readonly top: number;
  /** How far the snow hangs below the edge, `0` or more. */
  readonly hang: number;
}

/**
 * Draws a visit's drift.
 *
 * @param random - The source, advanced by one.
 * @returns The drift.
 */
export function createSnowDrift(random: RandomSource): SnowDrift {
  return { seed: Math.floor(random() * SEED_RANGE) };
}

/**
 * Depth of the bank's smooth surface at a position, running straight between
 * the middles of its columns.
 *
 * @param bank - The bank.
 * @param x - Position in CSS pixels from the left edge; outside the hero it reads the nearest column.
 * @returns Depth in CSS pixels.
 */
function smoothDepthAt(bank: SnowBank, x: number): number {
  const { depths } = bank;
  const last = depths.length - 1;
  const position = x / BANK_COLUMN_WIDTH - 0.5;
  const index = Math.floor(position);
  const left = depths[Math.min(last, Math.max(0, index))];
  const right = depths[Math.min(last, Math.max(0, index + 1))];
  return left + (right - left) * (position - index);
}

/**
 * Eases a share from `0` to `1` with a gentle start and end.
 *
 * @param share - Any number; below `0` counts as `0`, above `1` as `1`.
 * @returns The eased share.
 */
function ease(share: number): number {
  const clamped = Math.min(1, Math.max(0, share));
  return clamped * clamped * (3 - 2 * clamped);
}

/**
 * Smooth noise at a position: the sum of its layers, each with a seed of its own.
 *
 * @param layers - The layers.
 * @param seed - The drift's seed, offset per kind of noise so ripple and lobes differ.
 * @param x - Position in CSS pixels.
 * @returns A sum of at most the layers' amplitudes to either side.
 */
function noiseAt(layers: readonly NoiseLayer[], seed: number, x: number): number {
  return layers.reduce((sum, { wavelength, amplitude }, layer) => {
    const position = x / wavelength;
    const index = Math.floor(position);
    const blend = ease(position - index);
    const before = hashToUnit(seed + layer, index);
    const after = hashToUnit(seed + layer, index + 1);
    return sum + ((before + (after - before) * blend) * 2 - 1) * amplitude;
  }, 0);
}

/**
 * The snow at a position across the hero: the smooth surface with its ripple,
 * and the lobe it hangs over the edge with. A bank shallower than
 * {@link HANG_FROM_DEPTH} lies on the edge without hanging over it.
 *
 * @param bank - The bank.
 * @param drift - The visit's drift.
 * @param x - Position in CSS pixels from the left edge.
 * @returns The snow's top and its hang.
 */
export function snowColumnAt(bank: SnowBank, drift: SnowDrift, x: number): SnowColumn {
  const depth = smoothDepthAt(bank, x);
  const ripple = noiseAt(RIPPLE_LAYERS, drift.seed, x) * Math.min(1, depth / RIPPLE_FULL_DEPTH);
  const growth = ease((depth - HANG_FROM_DEPTH) / (HANG_FULL_DEPTH - HANG_FROM_DEPTH));
  const lobe = (noiseAt(LOBE_LAYERS, drift.seed + RIPPLE_LAYERS.length, x) / LOBE_RANGE + 1) / 2;
  const hang = growth * depth * HANG_SHARE * (LOBE_FLOOR + (1 - LOBE_FLOOR) * lobe);
  return { top: Math.max(0, depth + ripple), hang };
}
