import { describe, expect, it } from "vitest";

import { archiveMap } from "./archive-map";

describe("offline location map", () => {
  it("embeds geographic outlines, regional labels and the exact location without remote assets", () => {
    const vienna = archiveMap(48.208174, 16.373819);
    expect(vienna).toContain('<figure class="archive-map">');
    expect(vienna).toContain('role="img"');
    expect(vienna).toContain("Natural Earth");
    expect(vienna).toContain("Wien");
    expect(vienna).toContain("Bratislava");
    expect(vienna).toContain("48.208174");
    expect(vienna).toContain("16.373819");
    expect(vienna).toMatch(/<path d="M[^"]{500,}"/);
    expect(vienna).not.toMatch(/https?:|href=|src=|<script|<image|<iframe|onload=/i);
  });

  it("projects cities relative to the pin using the shop's latitude", () => {
    const city = (lat: number, lon: number) => {
      const match = archiveMap(lat, lon).match(
        /<circle cx="([\d.]+)" cy="([\d.]+)"[^>]*\/><text[^>]*>Wien<\/text>/,
      );
      expect(match).toBeTruthy();
      return [Number(match?.[1]), Number(match?.[2])];
    };
    const [x, y] = city(48.201961, 16.364693);
    expect([x, y]).toEqual([400, 200]);
    const [west, south] = city(49.201961, 17.364693);
    expect(west).toBeLessThan(x);
    expect(south).toBeGreaterThan(y);
    expect((x - west) / (south - y)).toBeCloseTo(Math.cos((49.201961 * Math.PI) / 180), 2);
  });

  it("supports zero, western and southern coordinates", () => {
    expect(archiveMap(0, 0)).toContain("<svg");
    expect(archiveMap(-34.6, -58.38)).toContain("Buenos Aires");
  });

  it.each([
    [null, 0],
    [0, null],
    [NaN, 0],
    [0, Infinity],
    [91, 0],
    [-91, 0],
    [0, 181],
    [0, -181],
  ])("omits invalid location %s, %s", (lat, lon) => {
    expect(archiveMap(lat, lon)).toBe("");
  });
});
