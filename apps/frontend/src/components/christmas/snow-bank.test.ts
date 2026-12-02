import { describe, expect, it } from "vitest";

import {
  BANK_COLUMN_WIDTH,
  BANK_MAX_DEPTH,
  bankDepthAt,
  createSnowBank,
  depositSnow,
  resizeSnowBank,
  settleSnowBank,
} from "./snow-bank";

/** Width of the hero in the tests, in CSS pixels. */
const WIDTH = 100;

/**
 * Snow lying in a bank, as cross section area.
 *
 * @param depths - The bank's column depths.
 * @returns Square CSS pixels.
 */
function snowIn(depths: Float32Array): number {
  return depths.reduce((sum, depth) => sum + depth * BANK_COLUMN_WIDTH, 0);
}

describe("depositSnow", () => {
  it("lays all of a flake's snow onto the bank, heaped under where it landed", () => {
    const bank = createSnowBank(WIDTH);
    depositSnow(bank, 50, 3, 20);
    expect(snowIn(bank.depths)).toBeCloseTo(20, 4);
    expect(bankDepthAt(bank, 50)).toBeGreaterThan(bankDepthAt(bank, 46));
    expect(bankDepthAt(bank, 30)).toBe(0);
  });

  it("stops a column at the deepest the bank grows", () => {
    const bank = createSnowBank(WIDTH);
    for (let flake = 0; flake < 200; flake += 1) depositSnow(bank, 50, 1, 50);
    expect(Math.max(...bank.depths)).toBe(BANK_MAX_DEPTH);
  });

  it("loses snow that lands beyond the hero's edge", () => {
    const bank = createSnowBank(WIDTH);
    depositSnow(bank, -20, 2, 10);
    expect(snowIn(bank.depths)).toBe(0);
  });
});

describe("settleSnowBank", () => {
  it("slides a heap into a slope without gaining or losing snow", () => {
    const bank = createSnowBank(WIDTH);
    bank.depths[25] = 20;
    for (let pass = 0; pass < 500; pass += 1) settleSnowBank(bank);
    expect(snowIn(bank.depths)).toBeCloseTo(20 * BANK_COLUMN_WIDTH, 3);
    const steepest = bank.depths
      .slice(1)
      .reduce(
        (steepestSoFar, depth, index) =>
          Math.max(steepestSoFar, Math.abs(depth - bank.depths[index])),
        0,
      );
    expect(steepest).toBeLessThan(0.2);
  });
});

describe("resizeSnowBank", () => {
  it("keeps the bank's shape on a wider hero", () => {
    const bank = createSnowBank(WIDTH);
    bank.depths[0] = 4;
    const wider = resizeSnowBank(bank, WIDTH * 2);
    expect(wider.depths).toHaveLength((WIDTH * 2) / BANK_COLUMN_WIDTH);
    expect(bankDepthAt(wider, 0)).toBe(4);
    expect(bankDepthAt(wider, 3)).toBe(4);
    expect(bankDepthAt(wider, 4)).toBe(0);
  });
});
