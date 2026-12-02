import { describe, expect, it } from "vitest";

import { seededRandom } from "./seeded-random";
import { createSnowBank } from "./snow-bank";
import { createSnowDrift, type SnowDrift, snowColumnAt, snowTopOf } from "./snow-bank-shape";

/** Width of the hero in the tests, in CSS pixels. */
const WIDTH = 400;

/** Where the test cornice grows from, in CSS pixels. */
const ROOT = 100;

/** A drift with one cornice reaching right from {@link ROOT}, twice the bank's depth. */
const ONE_CORNICE: SnowDrift = {
  cornices: [{ x: ROOT, direction: 1, reach: 2, heft: 1 }],
  rippleSeed: 1,
};

/**
 * A bank of the same depth all across.
 *
 * @param depth - Depth of every column in CSS pixels.
 */
function levelBank(depth: number) {
  const bank = createSnowBank(WIDTH);
  bank.depths.fill(depth);
  return bank;
}

describe("createSnowDrift", () => {
  it("spreads the cornices over the hero, one per slot", () => {
    const drift = createSnowDrift(seededRandom(3), 1700);
    expect(drift.cornices).toHaveLength(10);
    drift.cornices.forEach((cornice, index) => {
      expect(cornice.x).toBeGreaterThan(index * 170);
      expect(cornice.x).toBeLessThan((index + 1) * 170);
    });
  });
});

describe("snowColumnAt", () => {
  it("draws no snow on a bare bank", () => {
    const column = snowColumnAt(levelBank(0), ONE_CORNICE, ROOT + 20);
    expect(snowTopOf(column)).toBe(0);
  });

  it("grows no cornice on a thin bank", () => {
    const column = snowColumnAt(levelBank(4), ONE_CORNICE, ROOT + 4);
    expect(column.lipTop).toBeLessThanOrEqual(column.lipBottom);
    expect(column.ground).toBeGreaterThan(3);
  });

  it("curls a lip over a hollow on a deep bank, with the photo showing between the two near its tip", () => {
    const bank = levelBank(24);
    const nearTip = snowColumnAt(bank, ONE_CORNICE, ROOT + 2 * 24 * 0.9);
    expect(nearTip.lipBottom).toBeGreaterThan(nearTip.ground + 2);
    const atRoot = snowColumnAt(bank, ONE_CORNICE, ROOT + 1);
    expect(atRoot.lipBottom).toBeLessThanOrEqual(atRoot.ground);
  });

  it("leaves the bank smooth away from its cornices", () => {
    const column = snowColumnAt(levelBank(24), ONE_CORNICE, ROOT - 30);
    expect(column.lipTop).toBeLessThanOrEqual(column.lipBottom);
    expect(Math.abs(column.ground - 24)).toBeLessThanOrEqual(2);
  });
});
