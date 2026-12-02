/**
 * The shape the snow bank is drawn in: the smooth surface of its columns, a
 * fine ripple along it, and cornices, lips of snow that curl over the hollow
 * the wind scoops out beside them. The shape is only drawn; the snow itself
 * stays the column depths of `snow-bank.ts`.
 */

import {
  coinFlip,
  hashToUnit,
  type RandomSource,
  randomInRange,
  type Range,
} from "./seeded-random";
import { BANK_COLUMN_WIDTH, BANK_MAX_DEPTH, type SnowBank } from "./snow-bank";

/** Average distance between two cornices along the hero, in CSS pixels. */
const CORNICE_SPACING = 170;

/** Share of a cornice's slot at either end that it does not grow from, so neighbors keep apart. */
const CORNICE_SLOT_MARGIN = 0.2;

/** How far a cornice's lip reaches, as a multiple of the bank's depth at its root. */
const CORNICE_REACH: Range = [1.1, 2.3];

/** How heavy a cornice is against the others, as a factor on its thickness, rise and hollow. */
const CORNICE_HEFT: Range = [0.7, 1.2];

/** Depth of the bank at a cornice's root, in CSS pixels, below which it has no cornice yet. */
const CORNICE_FROM_DEPTH = 6;

/** Depth at a cornice's root, in CSS pixels, from which it has its full size; between {@link CORNICE_FROM_DEPTH} and this it grows outward. */
const CORNICE_FULL_DEPTH = 16;

/** Thickness of a lip at its root, as a share of the bank's depth there. */
const LIP_THICKNESS = 0.42;

/** Share of a lip's thickness it loses toward its tip. */
const LIP_TAPER = 0.45;

/** How far a lip's top swells above the surface in its middle, as a share of the depth at its root. */
const LIP_SWELL = 0.16;

/** How far a lip's tip droops below the surface, as a share of the depth at its root. */
const LIP_DROOP = 0.12;

/** Share of its reach from which a lip rounds off into its tip. */
const LIP_ROUNDING_FROM = 0.75;

/** Depth of the hollow under a lip, as a share of the depth at its root. Deeper than the tip is thick, so the photo shows through under it. */
const HOLLOW_DEPTH = 0.55;

/** Share of a lip's reach where the hollow under it starts. */
const HOLLOW_FROM = 0.1;

/** Share of a lip's reach where the hollow under it reaches its full depth. */
const HOLLOW_FULL = 0.8;

/** How far past a lip's tip the hollow runs out, as a share of the lip's reach. */
const HOLLOW_RUNOUT = 0.5;

/**
 * The surface's ripple as layers of smooth noise, each with the distance
 * between its crests and its height to either side, in CSS pixels: a fine
 * grain, and broad lumps whose slopes catch the light.
 */
const RIPPLE_LAYERS: readonly { readonly wavelength: number; readonly amplitude: number }[] = [
  { wavelength: 9, amplitude: 0.6 },
  { wavelength: 34, amplitude: 1.4 },
];

/** Highest the ripple rises above the smooth surface, in CSS pixels. */
const RIPPLE_HEIGHT = RIPPLE_LAYERS.reduce((sum, layer) => sum + layer.amplitude, 0);

/** Depth in CSS pixels from which the ripple has its full height; a thinner bank ripples less, so a dusting stays a dusting. */
const RIPPLE_FULL_DEPTH = 10;

/**
 * Height of the strip the bank is drawn in, in CSS pixels, measured up from
 * the hero's bottom edge: the deepest bank with a swelling lip and a ripple.
 */
export const SNOW_STRIP_HEIGHT = Math.ceil(BANK_MAX_DEPTH * (1 + LIP_SWELL) + RIPPLE_HEIGHT) + 1;

/** One cornice: where its lip grows from, which way it reaches, and how far and heavy it is. */
export interface Cornice {
  /** Its root, in CSS pixels from the hero's left edge. */
  readonly x: number;
  /** Which way its lip reaches: `1` to the right, `-1` to the left. */
  readonly direction: 1 | -1;
  /** Its reach as a multiple of the bank's depth at its root, within {@link CORNICE_REACH}. */
  readonly reach: number;
  /** Its heft, within {@link CORNICE_HEFT}. */
  readonly heft: number;
}

/** What gives one visit's bank its own irregular shape. */
export interface SnowDrift {
  /** The cornices, from left to right. */
  readonly cornices: readonly Cornice[];
  /** Seed of the surface's ripple. */
  readonly rippleSeed: number;
}

/**
 * The snow at one position across the hero, as heights in CSS pixels above
 * its bottom edge: solid ground up to {@link ground}, and a lip from
 * {@link lipBottom} to {@link lipTop}. Where `lipTop` is not above
 * `lipBottom` there is no lip; where `lipBottom` is above `ground` the photo
 * shows through between the two.
 */
export interface SnowColumn {
  /** Top of the solid snow, `0` or more. */
  readonly ground: number;
  /** Underside of the lip. */
  readonly lipBottom: number;
  /** Top of the lip. */
  readonly lipTop: number;
}

/**
 * Places a visit's cornices, one in each slot of about
 * {@link CORNICE_SPACING} along the hero, each at a random spot, reaching a
 * random way.
 *
 * @param random - The source, advanced by four per cornice and one more.
 * @param width - Width of the hero in CSS pixels.
 * @returns The drift.
 */
export function createSnowDrift(random: RandomSource, width: number): SnowDrift {
  const count = Math.max(1, Math.round(width / CORNICE_SPACING));
  const slot = width / count;
  const cornices = Array.from({ length: count }, (_, index): Cornice => {
    const spot = CORNICE_SLOT_MARGIN + random() * (1 - 2 * CORNICE_SLOT_MARGIN);
    return {
      x: (index + spot) * slot,
      direction: coinFlip(random) ? 1 : -1,
      reach: randomInRange(random, CORNICE_REACH),
      heft: randomInRange(random, CORNICE_HEFT),
    };
  });
  return { cornices, rippleSeed: Math.floor(random() * CORNICE_SPACING * width) };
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
 * The surface's ripple at a position: the sum of {@link RIPPLE_LAYERS}, each
 * smooth noise with its own seed.
 *
 * @param seed - The drift's ripple seed.
 * @param x - Position in CSS pixels.
 * @returns A height in CSS pixels, at most {@link RIPPLE_HEIGHT} to either side.
 */
function rippleAt(seed: number, x: number): number {
  return RIPPLE_LAYERS.reduce((sum, { wavelength, amplitude }, layer) => {
    const position = x / wavelength;
    const index = Math.floor(position);
    const blend = ease(position - index);
    const before = hashToUnit(seed + layer, index);
    const after = hashToUnit(seed + layer, index + 1);
    return sum + ((before + (after - before) * blend) * 2 - 1) * amplitude;
  }, 0);
}

/**
 * Depth of the hollow under and past a lip at a point along it.
 *
 * @param along - Distance from the root as a share of the lip's reach, `0` to `1 + HOLLOW_RUNOUT`.
 * @returns Share of the full hollow, from `0` to `1`.
 */
function hollowAt(along: number): number {
  if (along <= 1) return ease((along - HOLLOW_FROM) / (HOLLOW_FULL - HOLLOW_FROM));
  return 1 - ease((along - 1) / HOLLOW_RUNOUT);
}

/**
 * The snow at a position across the hero: the smooth surface with its ripple,
 * lowered by the hollow of any cornice reaching over it, and that cornice's
 * lip above. Where two cornices meet, the deeper hollow and the higher lip win.
 *
 * @param bank - The bank.
 * @param drift - The visit's cornices and ripple.
 * @param x - Position in CSS pixels from the left edge.
 * @returns The ground and the lip there.
 */
export function snowColumnAt(bank: SnowBank, drift: SnowDrift, x: number): SnowColumn {
  const depth = smoothDepthAt(bank, x);
  const surface = Math.max(
    0,
    depth + rippleAt(drift.rippleSeed, x) * Math.min(1, depth / RIPPLE_FULL_DEPTH),
  );
  let ground = surface;
  let lipBottom = 0;
  let lipTop = 0;
  for (const cornice of drift.cornices) {
    const rootDepth = smoothDepthAt(bank, cornice.x);
    const growth = ease(
      (rootDepth - CORNICE_FROM_DEPTH) / (CORNICE_FULL_DEPTH - CORNICE_FROM_DEPTH),
    );
    if (growth === 0) continue;
    const size = rootDepth * growth * cornice.heft;
    const along = ((x - cornice.x) * cornice.direction) / (cornice.reach * rootDepth * growth);
    if (along < 0 || along > 1 + HOLLOW_RUNOUT) continue;
    ground = Math.min(ground, surface - hollowAt(along) * HOLLOW_DEPTH * size);
    if (along > 1) continue;
    const top = surface + (Math.sin(Math.PI * along) * LIP_SWELL - along ** 3 * LIP_DROOP) * size;
    const thickness = LIP_THICKNESS * size * (1 - LIP_TAPER * along);
    const rounding = Math.max(0, (along - LIP_ROUNDING_FROM) / (1 - LIP_ROUNDING_FROM));
    const half = (thickness / 2) * Math.sqrt(1 - rounding * rounding);
    const middle = top - thickness / 2;
    if (middle + half > lipTop) {
      lipTop = middle + half;
      lipBottom = middle - half;
    }
  }
  return { ground: Math.max(0, ground), lipBottom, lipTop };
}

/**
 * Height of the snow's top at a position, where a flake comes to rest.
 *
 * @param column - The snow there.
 * @returns Height in CSS pixels above the hero's bottom edge.
 */
export function snowTopOf(column: SnowColumn): number {
  return Math.max(column.ground, column.lipTop);
}
