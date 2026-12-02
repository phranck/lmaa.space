/**
 * Geometry of the four Advent candles standing on the hero search box's top
 * edge, in two pairs on either side of the satin bow. A lit candle burns down
 * by {@link BURN_PER_WEEK} pixels per week it has burned and carries wax drips.
 */

import { ADVENT_CANDLE_COUNT } from "@/lib/christmas-season";

import { BOW_HALF_SPAN } from "./garland-geometry";
import {
  coinFlip,
  type RandomSource,
  type Range,
  randomInRange,
  seededRandom,
} from "./seeded-random";

/** Wax color of every candle: an ivory that stands against the dark hero and next to the gold wordmark. */
const CANDLE_COLOR = "#efe3c8";

/** Width of a candle in pixels. */
export const CANDLE_WIDTH = 16;

/** Height of a candle that has not burned yet, in pixels above the box's top edge. */
const CANDLE_FULL_HEIGHT = 62;

/** Pixels a candle loses for every week it has burned. */
const BURN_PER_WEEK = 6;

/** How far a candle's foot sits above the box's top edge, inside the garland. */
const CANDLE_FOOT_LIFT = 2;

/** How far the candle body reaches below its foot into the garland, in pixels. */
export const CANDLE_BODY_OVERLAP = 4;

/** Distance of the inner candle pair from the box's center, as a share of the box width. */
const INNER_CANDLE_SHARE = 0.147;

/** Distance of the outer candle pair from the box's center, as a share of the box width. */
const OUTER_CANDLE_SHARE = 0.266;

/** Least room between the bow's loops and the inner candles, in pixels. */
const BOW_CLEARANCE = 4;

/** Least distance between the centers of two neighboring candles, in pixels. */
const MIN_CANDLE_SPACING = 34;

/** Seed of the flames' flicker timing. */
const FLAME_SEED = 5;

/** Range of a flame's flicker start offset, in seconds. */
const FLAME_DELAY: Range = [0, 1.7];

/** Range of one flicker cycle's duration, in seconds. */
const FLAME_DURATION: Range = [0.8, 1.3];

/** Seed of the first candle's wax drips; each candle adds its index. */
const DRIP_SEED = 31;

/** Extra drips per week a candle has burned, on top of the one that runs over its edge. */
const DRIPS_PER_WEEK = 1;

/** Share of a candle's height a drip may reach down at most. */
const DRIP_MAX_HEIGHT_SHARE = 0.6;

/** Longest drip on a candle that has burned for one week, before the weekly growth. */
const DRIP_BASE_LENGTH = 5;

/** Pixels a candle's longest drip grows per week it has burned. */
const DRIP_GROWTH_PER_WEEK = 3.5;

/** Shortest drip in pixels. */
const DRIP_MIN_LENGTH = 3;

/** Half the width of a drip in pixels. */
const DRIP_HALF_WIDTH: Range = [1.1, 1.9];

/** How much wider than the drip its rounded bead is, in pixels. */
const DRIP_BEAD_GROWTH = 0.5;

/** How far the edge drip sits inside the candle's silhouette, in pixels. */
const EDGE_DRIP_INSET = 0.6;

/** How far an inner drip keeps from the candle's sides, in pixels. */
const INNER_DRIP_MARGIN = 3;

/** How far below the candle's top a drip's highlight starts, in pixels. */
const DRIP_HIGHLIGHT_START = 1.5;

/** Horizontal position of a drip's highlight, as a share of its half width left of its center. */
const DRIP_HIGHLIGHT_SHIFT = 0.4;

/** Digits after the decimal point in generated path data. */
const PATH_PRECISION = 2;

/** One wax drip running down a candle. */
export interface WaxDrip {
  /** SVG path data of the drip with its rounded bead. */
  readonly path: string;
  /** Horizontal position of the drip's highlight line. */
  readonly highlightX: number;
  /** Top of the highlight line. */
  readonly highlightTop: number;
  /** Bottom of the highlight line. */
  readonly highlightBottom: number;
}

/** One Advent candle as drawn. */
export interface AdventCandle {
  /** Horizontal center in pixels. */
  readonly x: number;
  /** Top of the candle body in pixels; negative, because it stands above the box. */
  readonly top: number;
  /** Visible height of the body above its foot, in pixels. */
  readonly height: number;
  /** Wax color. */
  readonly color: string;
  /** Whether the candle burns. */
  readonly lit: boolean;
  /** Start offset of the flame's flicker in seconds; `0` for an unlit candle. */
  readonly flameDelay: number;
  /** Duration of one flicker cycle in seconds; `0` for an unlit candle. */
  readonly flameDuration: number;
  /** Wax drips; empty for an unlit candle. */
  readonly drips: readonly WaxDrip[];
}

/**
 * Formats a coordinate for path data.
 *
 * @param value - The coordinate in pixels.
 * @returns The coordinate with {@link PATH_PRECISION} decimals.
 */
function format(value: number): string {
  return value.toFixed(PATH_PRECISION);
}

/**
 * Places the four candles: two pairs mirrored around the box's center, kept
 * clear of the bow and apart from each other on a narrow box.
 *
 * @param width - Box width in pixels.
 * @returns The candles' horizontal centers from left to right.
 */
function candleCenters(width: number): number[] {
  const center = width / 2;
  const inner = Math.max(
    width * INNER_CANDLE_SHARE,
    BOW_HALF_SPAN + BOW_CLEARANCE + CANDLE_WIDTH / 2,
  );
  const outer = Math.max(width * OUTER_CANDLE_SHARE, inner + MIN_CANDLE_SPACING);
  return [center - outer, center - inner, center + inner, center + outer];
}

/**
 * Draws the wax that has run down a burning candle: one drip over the edge,
 * which shows in the silhouette, and one more per week it has burned.
 *
 * @param random - The candle's own random source.
 * @param left - Left side of the candle.
 * @param top - Top of the candle.
 * @param height - Visible height of the candle.
 * @param weeksBurned - Weeks the candle has burned, at least `1`.
 * @returns The drips.
 */
function drawDrips(
  random: RandomSource,
  left: number,
  top: number,
  height: number,
  weeksBurned: number,
): WaxDrip[] {
  const maxLength = Math.min(
    height * DRIP_MAX_HEIGHT_SHARE,
    DRIP_BASE_LENGTH + weeksBurned * DRIP_GROWTH_PER_WEEK,
  );
  const edgeX = coinFlip(random) ? left + EDGE_DRIP_INSET : left + CANDLE_WIDTH - EDGE_DRIP_INSET;
  const dripXs = [edgeX];
  for (let drip = 0; drip < weeksBurned * DRIPS_PER_WEEK; drip++) {
    dripXs.push(left + INNER_DRIP_MARGIN + random() * (CANDLE_WIDTH - 2 * INNER_DRIP_MARGIN));
  }
  return dripXs.map((dripX) => {
    const length = DRIP_MIN_LENGTH + random() * maxLength;
    const halfWidth = randomInRange(random, DRIP_HALF_WIDTH);
    const bead = halfWidth + DRIP_BEAD_GROWTH;
    const side = dripX - halfWidth;
    return {
      path: `M${format(side)} ${format(top)}L${format(side)} ${format(top + length)}a${format(bead)} ${format(bead)} 0 1 0 ${format(halfWidth * 2)} 0L${format(dripX + halfWidth)} ${format(top)}Z`,
      highlightX: dripX - halfWidth * DRIP_HIGHLIGHT_SHIFT,
      highlightTop: top + DRIP_HIGHLIGHT_START,
      highlightBottom: top + length,
    };
  });
}

/**
 * Builds the four candles for a box of the given width.
 *
 * The first `litCount` candles from the left burn. The leftmost lit candle was
 * lit on the first Advent Sunday, so it has burned `litCount` weeks, the next
 * one week less, and so on.
 *
 * @param width - Box width in pixels.
 * @param litCount - Number of lit candles, `0` to {@link ADVENT_CANDLE_COUNT}.
 * @returns The candles from left to right.
 */
export function buildAdventCandles(width: number, litCount: number): AdventCandle[] {
  const flameRandom = seededRandom(FLAME_SEED);
  return candleCenters(width)
    .slice(0, ADVENT_CANDLE_COUNT)
    .map((x, index) => {
      const lit = index < litCount;
      const weeksBurned = lit ? litCount - index : 0;
      const height = CANDLE_FULL_HEIGHT - weeksBurned * BURN_PER_WEEK;
      const top = -CANDLE_FOOT_LIFT - height;
      return {
        x,
        top,
        height,
        color: CANDLE_COLOR,
        lit,
        flameDelay: lit ? -randomInRange(flameRandom, FLAME_DELAY) : 0,
        flameDuration: lit ? randomInRange(flameRandom, FLAME_DURATION) : 0,
        drips: lit
          ? drawDrips(
              seededRandom(DRIP_SEED + index),
              x - CANDLE_WIDTH / 2,
              top,
              height,
              weeksBurned,
            )
          : [],
      };
    });
}
