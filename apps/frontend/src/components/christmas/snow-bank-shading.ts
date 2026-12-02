/**
 * Paints the snow bank pixel by pixel, so it shows volume: light on the slopes
 * that face the upper left, cool shade in its hollows, deeper inside it and on
 * the underside of what hangs over the hero's edge, a fine grain and a few
 * sparkling crystals near its surface.
 */

import { hashToUnit } from "./seeded-random";
import type { SnowColumn } from "./snow-bank-shape";

/** A color as red, green and blue, each `0` to `255`. */
type Color = readonly [number, number, number];

/** Fresh snow at the surface where it lies flat. */
const SURFACE_COLOR: Color = [240, 244, 251];

/** Snow facing the light, at the top of a slope rising to the right. */
const LIT_COLOR: Color = [255, 255, 255];

/** Snow facing away from the light. */
const SHADE_COLOR: Color = [176, 194, 224];

/** The underside of the snow hanging over the edge, turned away from all light. */
const UNDERSIDE_COLOR: Color = [146, 166, 204];

/** Snow deep inside the bank, lit only through the snow above it. */
const DEEP_COLOR: Color = [202, 215, 236];

/** Depth below the surface, in CSS pixels, at which the snow has turned to {@link DEEP_COLOR}. */
const DEEP_FROM = 12;

/** Depth below the surface, in CSS pixels, to which the light and shade of the surface reach, fading on the way. */
const LIGHT_DEPTH = 3;

/** How strongly the surface's slope turns into light or shade; a slope of `1 / LIGHT_GAIN` gets all of either. */
const LIGHT_GAIN = 9;

/** How strongly a hollow in the surface turns into shade, per CSS pixel the surface lies below the line between its neighbors. */
const HOLLOW_GAIN = 0.35;

/** Distance in CSS pixels to either side over which the surface's slope is measured, so the ripple's single pixels do not flicker. */
const SLOPE_REACH = 3;

/** Distance in CSS pixels to either side against which a hollow in the surface is measured. */
const BEND_REACH = 8;

/** Height in CSS pixels of the shaded band along the underside of the snow hanging over the edge. */
const UNDERSIDE_DEPTH = 4;

/** Share of {@link UNDERSIDE_COLOR} at the very underside of the snow hanging over the edge. */
const UNDERSIDE_SHARE = 0.85;

/** Strength of the grain, in color steps to either side. */
const GRAIN = 7;

/** Chance that a pixel near the surface is a sparkling crystal. */
const SPARKLE_CHANCE = 0.006;

/** Depth below the surface, in CSS pixels, to which crystals sparkle. */
const SPARKLE_DEPTH = 4;

/** Seed of the grain. */
const GRAIN_SEED = 23;

/** Seed of the crystals, apart from the grain so the two patterns do not line up. */
const SPARKLE_SEED = 71;

/** Opacity of the snow, so the brightest photos still read through a thin layer. */
const SNOW_OPACITY = 0.96;

/** Highest value of one color channel. */
const CHANNEL_MAX = 255;

/** Bytes per pixel in an image's data: red, green, blue and opacity. */
const BYTES_PER_PIXEL = 4;

/** The pixels of the strip the bank is painted into, laid out as in `ImageData`. */
export interface SnowStrip {
  /** Red, green, blue and opacity of each pixel, row by row from the top. */
  readonly data: Uint8ClampedArray;
  /** Width in device pixels. */
  readonly width: number;
  /** Height in device pixels; it reaches `SNOW_HANG_HEIGHT` below the hero's bottom edge. */
  readonly height: number;
}

/**
 * Mixes two colors.
 *
 * @param from - The color at share `0`.
 * @param to - The color at share `1`.
 * @param share - How much of `to`, from `0` to `1`.
 * @returns The mixed color.
 */
function mix(from: Color, to: Color, share: number): Color {
  return [
    from[0] + (to[0] - from[0]) * share,
    from[1] + (to[1] - from[1]) * share,
    from[2] + (to[2] - from[2]) * share,
  ];
}

/**
 * Length of the overlap of two ranges.
 *
 * @returns The overlap, `0` when they do not meet.
 */
function overlap(low: number, high: number, otherLow: number, otherHigh: number): number {
  return Math.max(0, Math.min(high, otherHigh) - Math.max(low, otherLow));
}

/**
 * How the surface faces the light at each device column: a slope rising to
 * the right faces the upper left and is lit, one falling to the right is in
 * shade, and a dip below its neighbors is shaded as well.
 *
 * @param tops - Height of the snow's top at each device column, in CSS pixels.
 * @param scale - Device pixels per CSS pixel.
 * @returns For each column, `-1` (full shade) to `1` (full light).
 */
function lightAcross(tops: Float32Array, scale: number): Float32Array {
  const last = tops.length - 1;
  const at = (column: number) => tops[Math.min(last, Math.max(0, column))];
  const slopeReach = Math.max(1, Math.round(SLOPE_REACH * scale));
  const bendReach = Math.max(1, Math.round(BEND_REACH * scale));
  return tops.map((top, column) => {
    const slope = (at(column + slopeReach) - at(column - slopeReach)) / ((2 * slopeReach) / scale);
    const dip = (at(column - bendReach) + at(column + bendReach)) / 2 - top;
    return Math.min(1, Math.max(-1, slope * LIGHT_GAIN - Math.max(0, dip) * HOLLOW_GAIN));
  });
}

/**
 * Paints the bank into the strip: every pixel the snow covers gets its color
 * from how deep below the surface it lies and how that surface faces the light,
 * and its opacity from how much of it is covered, so the edges are smooth.
 * Every other pixel is cleared.
 *
 * @param strip - The strip, changed in place.
 * @param scale - Device pixels per CSS pixel.
 * @param hangHeight - How far the strip reaches below the hero's bottom edge, in CSS pixels.
 * @param columnAt - The snow at a position in CSS pixels from the hero's left edge.
 */
export function paintSnowStrip(
  strip: SnowStrip,
  scale: number,
  hangHeight: number,
  columnAt: (x: number) => SnowColumn,
): void {
  const { data, width, height } = strip;
  const pixel = 1 / scale;
  const columns = Array.from({ length: width }, (_, column) => columnAt((column + 0.5) * pixel));
  const tops = Float32Array.from(columns, ({ top }) => top);
  const light = lightAcross(tops, scale);
  for (let column = 0; column < width; column += 1) {
    const { top, hang } = columns[column];
    for (let row = 0; row < height; row += 1) {
      const offset = (row * width + column) * BYTES_PER_PIXEL;
      // Heights count up from the hero's bottom edge, so the snow hanging over
      // it lies below zero.
      const rowTop = (height - row) * pixel - hangHeight;
      const rowBottom = rowTop - pixel;
      const covered = top > 0 ? Math.min(1, overlap(rowBottom, rowTop, -hang, top) * scale) : 0;
      if (covered === 0) {
        data[offset + 3] = 0;
        continue;
      }
      const middle = rowTop - pixel / 2;
      const depth = top - middle;
      const aboveUnderside = middle + hang;
      let color = mix(
        SURFACE_COLOR,
        DEEP_COLOR,
        Math.sqrt(Math.min(1, Math.max(0, depth) / DEEP_FROM)),
      );
      const nearSurface = Math.max(0, 1 - depth / LIGHT_DEPTH);
      if (nearSurface > 0) {
        const facing = light[column] * nearSurface;
        color = mix(color, facing > 0 ? LIT_COLOR : SHADE_COLOR, Math.abs(facing));
      }
      if (hang > 0 && aboveUnderside < UNDERSIDE_DEPTH)
        color = mix(
          color,
          UNDERSIDE_COLOR,
          UNDERSIDE_SHARE * (1 - aboveUnderside / UNDERSIDE_DEPTH),
        );
      const sparkles =
        depth < SPARKLE_DEPTH && hashToUnit(SPARKLE_SEED, column, row) < SPARKLE_CHANCE;
      const grain = (hashToUnit(GRAIN_SEED, column, row) * 2 - 1) * GRAIN;
      data[offset] = sparkles ? CHANNEL_MAX : color[0] + grain;
      data[offset + 1] = sparkles ? CHANNEL_MAX : color[1] + grain;
      data[offset + 2] = sparkles ? CHANNEL_MAX : color[2] + grain;
      data[offset + 3] = covered * (sparkles ? 1 : SNOW_OPACITY) * CHANNEL_MAX;
    }
  }
}
