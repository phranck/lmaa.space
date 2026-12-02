import { describe, expect, it } from "vitest";

import { sampleRoundedRectContour } from "./rounded-rect-contour";

/** Tolerance of the comparisons, in pixels. */
const EPSILON = 1e-6;

describe("sampleRoundedRectContour", () => {
  const width = 200;
  const height = 60;
  const radius = 18;
  const offset = 5;

  it("measures the straight edges and four quarter arcs of the offset outline", () => {
    const { length } = sampleRoundedRectContour({ width, height, radius }, offset, 3);
    const straight = 2 * (width - 2 * radius) + 2 * (height - 2 * radius);
    expect(length).toBeCloseTo(straight + 2 * Math.PI * (radius + offset), 6);
  });

  it("keeps every sample on the offset outline, with its normal pointing away from the box", () => {
    const { points } = sampleRoundedRectContour({ width, height, radius }, offset, 3);
    for (const point of points) {
      const nearestX = Math.min(Math.max(point.x, radius), width - radius);
      const nearestY = Math.min(Math.max(point.y, radius), height - radius);
      const distance = Math.hypot(point.x - nearestX, point.y - nearestY);
      expect(Math.abs(distance - (radius + offset))).toBeLessThan(EPSILON);
      expect(
        point.normalX * (point.x - nearestX) + point.normalY * (point.y - nearestY),
      ).toBeGreaterThan(0);
    }
  });

  it("starts at the top edge and runs clockwise", () => {
    const { points } = sampleRoundedRectContour({ width, height, radius }, offset, 3);
    expect(points[0]).toMatchObject({
      x: radius,
      y: -offset,
      normalX: 0,
      normalY: -1,
      distance: 0,
    });
    expect(points[1].x).toBeGreaterThan(points[0].x);
  });

  it("caps a radius larger than half the box", () => {
    const { length } = sampleRoundedRectContour({ width: 100, height: 20, radius: 40 }, 0, 1);
    expect(length).toBeCloseTo(2 * (100 - 20) + 2 * Math.PI * 10, 6);
  });
});
