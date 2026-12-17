import { expect, it } from "vitest";

import { archiveName } from "./archive-name";

it("uses the Vienna export day and sanitizes path separators and whitespace", () => {
  expect(archiveName("2026-12-16T23:10:00Z", " Basislager  Karlsruhe ")).toBe(
    "2026-12-17_shopdata_Basislager_Karlsruhe",
  );
  expect(archiveName("2026-12-17T09:00:00Z", "../Bücher / Köln:\tTest?")).toBe(
    "2026-12-17_shopdata_Bücher_Köln_Test",
  );
  expect(archiveName("2026-12-17T09:00:00Z", "...")).toBe("2026-12-17_shopdata_Shop");
  expect(
    new TextEncoder().encode(archiveName("2026-12-17T09:00:00Z", "🌍".repeat(200)) + ".zip").length,
  ).toBeLessThan(256);
});
