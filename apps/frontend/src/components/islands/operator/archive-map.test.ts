import { afterEach, describe, expect, it, vi } from "vitest";

import { archiveMap } from "./archive-map";
import { streetTile } from "./archive-map.fixture";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("offline street map", () => {
  it("requests only the visible public vector tiles at Leaflet zoom 15", async () => {
    const fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(new Uint8Array()));
    const map = await archiveMap(0, 0);
    expect(fetch.mock.calls.map(([url]) => String(url)).sort((a, b) => a.localeCompare(b))).toEqual(
      [
        "/archive-map/8191/8191.pbf",
        "/archive-map/8191/8192.pbf",
        "/archive-map/8192/8191.pbf",
        "/archive-map/8192/8192.pbf",
      ],
    );
    for (const [, init] of fetch.mock.calls)
      expect(init).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer" });
    expect(map).not.toContain("Natural Earth");
  });

  it("retains the location when street data is unavailable", async () => {
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const map = await archiveMap(-34.6, -58.38);
    expect(map).toContain("Straßenkarte nicht verfügbar");
    expect(map).toContain("-34.6°");
    expect(map).not.toContain("<svg");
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
  ])("omits invalid location %s, %s", async (lat, lon) => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    expect(await archiveMap(lat, lon)).toBe("");
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("renders a centered pin, projected roads, inert labels and offline attribution", async () => {
  vi.spyOn(globalThis, "fetch").mockImplementation(
    async () => new Response(streetTile("Marktstraße <script>&")),
  );
  const map = await archiveMap(48.2082, 16.3738);
  expect(map).toContain('role="img"');
  expect(map).toContain("M303 264L815 264");
  expect(map).toContain('fill="#d97706"');
  expect(map).toContain("translate(388 159)");
  expect(map).toContain("Marktstraße &lt;script&gt;&amp;");
  expect(map).toContain("OpenFreeMap");
  expect(map).toContain("© OpenMapTiles");
  expect(map).toContain("© OpenStreetMap");
  expect(map).not.toMatch(/https?:|href=|src=|<script|<image|<iframe|onload=/i);
});
