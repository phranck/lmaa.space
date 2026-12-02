import { describe, expect, it } from "vitest";

import { seededRandom } from "./seeded-random";
import { createSnowBank } from "./snow-bank";
import { createSnowDrift, SNOW_HANG_HEIGHT, snowColumnAt } from "./snow-bank-shape";

/** Width of the hero in the tests, in CSS pixels. */
const WIDTH = 400;

/** The drift of the tests. */
const DRIFT = createSnowDrift(seededRandom(3));

/**
 * The snow at every whole CSS pixel across a bank of the same depth all across.
 *
 * @param depth - Depth of every column in CSS pixels.
 */
function columnsAcross(depth: number) {
  const bank = createSnowBank(WIDTH);
  bank.depths.fill(depth);
  return Array.from({ length: WIDTH }, (_, x) => snowColumnAt(bank, DRIFT, x));
}

describe("snowColumnAt", () => {
  it("draws no snow on a bare bank", () => {
    expect(columnsAcross(0).every(({ top, hang }) => top === 0 && hang === 0)).toBe(true);
  });

  it("lets a thin bank lie on the edge without hanging over it", () => {
    expect(columnsAcross(3).every(({ hang }) => hang === 0)).toBe(true);
  });

  it("hangs a deep bank over the edge in lobes of different lengths, within the canvas", () => {
    const hangs = columnsAcross(24).map(({ hang }) => hang);
    expect(Math.min(...hangs)).toBeGreaterThan(0);
    expect(Math.max(...hangs) - Math.min(...hangs)).toBeGreaterThan(5);
    expect(Math.max(...hangs)).toBeLessThanOrEqual(SNOW_HANG_HEIGHT);
  });

  it("keeps the surface near the bank's depth, rippled by a pixel or two", () => {
    const tops = columnsAcross(24).map(({ top }) => top);
    expect(tops.every((top) => Math.abs(top - 24) <= 2)).toBe(true);
    expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(1);
  });
});
