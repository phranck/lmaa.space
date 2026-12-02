/**
 * Paints the snow bank pixel by pixel, so it shows volume: light on the slopes
 * that face the upper left, cool shade in its hollows, under its lips and
 * deeper inside it, a fine grain and a few sparkling crystals near its surface.
 */

import { hashToUnit } from "./seeded-random";
import type { SnowColumn } from "./snow-bank-shape";

/** A color as red, green and blue, each `0` to `255`. */
type Color = readonly [number, number, number];

/** Fresh snow at the surface where it lies flat. */
const SURFACE_COLOR: Color = [240, 244, 251];

/** Snow facing the light, at the top of a slope rising to the right. */
const LIT_COLOR: Color = [255, 255, 255];

/** Snow facing away from the light, and the underside of a lip. */
const SHADE_COLOR: Color = [176, 194, 224];

/** Snow deep inside the bank, lit only through the snow above it. */
const DEEP_COLOR: Color = [202, 215, 236];

/** Snow in the hollow under a lip, out of the light. */
const HOLLOW_COLOR: Color = [128, 150, 192];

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

/** Share of {@link HOLLOW_COLOR} at the surface of the hollow under a lip. */
const HOLLOW_SHARE = 0.6;

/** Depth below the hollow's surface, in CSS pixels, over which its shade fades out. */
const HOLLOW_SHADE_DEPTH = 5;

/** Height in CSS pixels of the shaded band along a lip's underside. */
const UNDERSIDE_DEPTH = 2;

/** Share of {@link SHADE_COLOR} at the very underside of a lip. */
const UNDERSIDE_SHARE = 0.6;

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
  /** Height in device pixels; its bottom row lies on the hero's bottom edge. */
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
 * @param columnAt - The snow at a position in CSS pixels from the hero's left edge.
 */
export function paintSnowStrip(
  strip: SnowStrip,
  scale: number,
  columnAt: (x: number) => SnowColumn,
): void {
  const { data, width, height } = strip;
  const pixel = 1 / scale;
  const columns = Array.from({ length: width }, (_, column) => columnAt((column + 0.5) * pixel));
  const tops = Float32Array.from(columns, ({ ground, lipTop }) => Math.max(ground, lipTop));
  const light = lightAcross(tops, scale);
  for (let column = 0; column < width; column += 1) {
    const { ground, lipBottom, lipTop } = columns[column];
    const hasLip = lipTop > lipBottom;
    const lipApart = hasLip && lipBottom > ground;
    for (let row = 0; row < height; row += 1) {
      const offset = (row * width + column) * BYTES_PER_PIXEL;
      const rowTop = (height - row) * pixel;
      const rowBottom = rowTop - pixel;
      const covered = Math.min(
        1,
        (overlap(rowBottom, rowTop, 0, ground) +
          (lipApart ? overlap(rowBottom, rowTop, lipBottom, lipTop) : 0) +
          (hasLip && !lipApart ? overlap(rowBottom, rowTop, ground, lipTop) : 0)) *
          scale,
      );
      if (covered === 0) {
        data[offset + 3] = 0;
        continue;
      }
      const middle = rowTop - pixel / 2;
      const inLip = lipApart && middle >= lipBottom;
      const underLip = lipApart && !inLip;
      const depth = (inLip || !lipApart ? tops[column] : ground) - middle;
      let color = mix(
        SURFACE_COLOR,
        DEEP_COLOR,
        Math.sqrt(Math.min(1, Math.max(0, depth) / DEEP_FROM)),
      );
      const nearSurface = Math.max(0, 1 - depth / LIGHT_DEPTH);
      if (!underLip && nearSurface > 0) {
        const facing = light[column] * nearSurface;
        color = mix(color, facing > 0 ? LIT_COLOR : SHADE_COLOR, Math.abs(facing));
      }
      if (underLip)
        color = mix(
          color,
          HOLLOW_COLOR,
          HOLLOW_SHARE * Math.max(0, 1 - depth / HOLLOW_SHADE_DEPTH),
        );
      if (inLip && middle - lipBottom < UNDERSIDE_DEPTH)
        color = mix(
          color,
          SHADE_COLOR,
          UNDERSIDE_SHARE * (1 - (middle - lipBottom) / UNDERSIDE_DEPTH),
        );
      const sparkles =
        !underLip &&
        depth < SPARKLE_DEPTH &&
        hashToUnit(SPARKLE_SEED, column, row) < SPARKLE_CHANCE;
      const grain = (hashToUnit(GRAIN_SEED, column, row) * 2 - 1) * GRAIN;
      data[offset] = sparkles ? CHANNEL_MAX : color[0] + grain;
      data[offset + 1] = sparkles ? CHANNEL_MAX : color[1] + grain;
      data[offset + 2] = sparkles ? CHANNEL_MAX : color[2] + grain;
      data[offset + 3] = covered * (sparkles ? 1 : SNOW_OPACITY) * CHANNEL_MAX;
    }
  }
}
