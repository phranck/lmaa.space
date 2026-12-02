import { describe, expect, it } from "vitest";

import { paintSnowStrip, type SnowStrip } from "./snow-bank-shading";
import type { SnowColumn } from "./snow-bank-shape";

/** Width of the test strip in pixels, painted at one device pixel per CSS pixel. */
const WIDTH = 40;

/** Height of the test strip in pixels. */
const HEIGHT = 40;

/** How far the test strip reaches below the hero's edge, in pixels. */
const HANG_ROOM = 10;

/** Bytes per pixel in the strip. */
const BYTES = 4;

/** A level bank 20px deep, hanging 8px over the edge left of column 20 and not at all right of it. */
const columnAt = (x: number): SnowColumn => ({ top: 20, hang: x < 20 ? 8 : 0 });

/**
 * Paints the test strip.
 *
 * @returns The strip.
 */
function paint(): SnowStrip {
  const strip = {
    data: new Uint8ClampedArray(WIDTH * HEIGHT * BYTES),
    width: WIDTH,
    height: HEIGHT,
  };
  paintSnowStrip(strip, 1, HANG_ROOM, columnAt);
  return strip;
}

/**
 * The pixel whose lower edge lies at a height above the hero's edge.
 *
 * @param height - Height in pixels, below `0` for the snow hanging over the edge.
 * @returns Its red, green, blue and opacity.
 */
function pixelAt(strip: SnowStrip, column: number, height: number): number[] {
  const offset = ((HEIGHT - 1 - HANG_ROOM - height) * WIDTH + column) * BYTES;
  return Array.from(strip.data.slice(offset, offset + BYTES));
}

/** Brightness of a pixel as the sum of its colors. */
const brightness = (pixel: number[]) => pixel[0] + pixel[1] + pixel[2];

describe("paintSnowStrip", () => {
  it("hangs the snow over the edge as far as the column says, and no further", () => {
    const strip = paint();
    expect(pixelAt(strip, 5, -8)[3]).toBeGreaterThan(200);
    expect(pixelAt(strip, 5, -9)[3]).toBe(0);
    expect(pixelAt(strip, 30, -1)[3]).toBe(0);
    expect(pixelAt(strip, 30, 0)[3]).toBeGreaterThan(200);
  });

  it("shades the underside of the hanging snow", () => {
    const strip = paint();
    expect(brightness(pixelAt(strip, 5, -8))).toBeLessThan(brightness(pixelAt(strip, 5, -2)) - 60);
  });

  it("makes the bank bluer deep inside than at its surface", () => {
    const strip = paint();
    const surface = pixelAt(strip, 30, 19);
    const deep = pixelAt(strip, 30, 2);
    expect(deep[2] - deep[0]).toBeGreaterThan(surface[2] - surface[0]);
  });
});
