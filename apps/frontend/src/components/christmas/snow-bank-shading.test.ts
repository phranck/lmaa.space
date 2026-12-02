import { describe, expect, it } from "vitest";

import { paintSnowStrip, type SnowStrip } from "./snow-bank-shading";
import type { SnowColumn } from "./snow-bank-shape";

/** Width of the test strip in pixels, painted at one device pixel per CSS pixel. */
const WIDTH = 40;

/** Height of the test strip in pixels. */
const HEIGHT = 30;

/** Bytes per pixel in the strip. */
const BYTES = 4;

/** A level bank 20px deep, with a lip from 16 to 22 over a hollow 10 deep at columns 20 and right of it. */
const columnAt = (x: number): SnowColumn =>
  x < 20 ? { ground: 20, lipBottom: 0, lipTop: 0 } : { ground: 10, lipBottom: 16, lipTop: 22 };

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
  paintSnowStrip(strip, 1, columnAt);
  return strip;
}

/**
 * A pixel at a height above the strip's bottom.
 *
 * @returns Its red, green, blue and opacity.
 */
function pixelAt(strip: SnowStrip, column: number, height: number): number[] {
  const offset = ((HEIGHT - 1 - height) * WIDTH + column) * BYTES;
  return Array.from(strip.data.slice(offset, offset + BYTES));
}

/** Brightness of a pixel as the sum of its colors. */
const brightness = (pixel: number[]) => pixel[0] + pixel[1] + pixel[2];

describe("paintSnowStrip", () => {
  it("leaves the gap between a lip and the hollow under it clear", () => {
    const strip = paint();
    expect(pixelAt(strip, 30, 13)[3]).toBe(0);
    expect(pixelAt(strip, 30, 18)[3]).toBeGreaterThan(200);
    expect(pixelAt(strip, 30, 25)[3]).toBe(0);
  });

  it("shades the hollow under a lip darker than snow lying open at the same depth", () => {
    const strip = paint();
    expect(brightness(pixelAt(strip, 30, 8))).toBeLessThan(brightness(pixelAt(strip, 5, 18)) - 60);
  });

  it("makes the bank bluer deep inside than at its surface", () => {
    const strip = paint();
    const surface = pixelAt(strip, 5, 19);
    const deep = pixelAt(strip, 5, 2);
    expect(deep[2] - deep[0]).toBeGreaterThan(surface[2] - surface[0]);
  });
});
