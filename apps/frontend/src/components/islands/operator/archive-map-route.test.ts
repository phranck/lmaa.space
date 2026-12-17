import { afterEach, expect, it, vi } from "vitest";

import { streetTile } from "./archive-map.fixture";

const request = async (x: string, y: string) => {
  const { GET } = await import("../../../pages/archive-map/[x]/[y].pbf");
  return GET({ params: { x, y } });
};
afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
});

it.each(["", "-1", "1.2", "16384", "../", "0123", "0?token=test"])(
  "rejects invalid tile %s",
  async (x) => {
    const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error());
    expect((await request(x, "0")).status).toBe(404);
    expect((await request("0", x)).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  },
);
it("never follows arbitrary tile origins", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(Response.json({ tiles: ["https://example.test/planet/{z}/{x}/{y}.pbf"] }));
  expect((await request("1", "2")).status).toBe(502);
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("serves only bounded z14 data with app identification and no forwarded headers", async () => {
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(
      Response.json({
        tiles: ["https://tiles.openfreemap.org/planet/20261214_190122_pt/{z}/{x}/{y}.pbf"],
      }),
    )
    .mockResolvedValueOnce(
      new Response(streetTile(), {
        headers: { "Content-Type": "application/vnd.mapbox-vector-tile" },
      }),
    )
    .mockResolvedValueOnce(
      new Response(new Uint8Array(5 * 1024 * 1024), {
        headers: { "Content-Type": "application/vnd.mapbox-vector-tile" },
      }),
    );
  const result = await request("10", "20");
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toContain("max-age=");
  expect(new Uint8Array(await result.arrayBuffer())).toEqual(streetTile());
  expect(fetch.mock.calls[1][0]).toBe(
    "https://tiles.openfreemap.org/planet/20261214_190122_pt/14/10/20.pbf",
  );
  for (const [, init] of fetch.mock.calls) {
    expect(init?.headers).toEqual({ "User-Agent": expect.stringContaining("lmaa.space") });
    expect(init?.redirect).toBe("error");
  }
  expect((await request("11", "20")).status).toBe(502);
  expect(fetch).toHaveBeenCalledTimes(3);
});
it("queues concurrent exports and keeps at most four requests in flight", async () => {
  let active = 0,
    peak = 0;
  vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
    if (String(url).endsWith("/planet"))
      return Response.json({
        tiles: ["https://tiles.openfreemap.org/planet/20261214_190122_pt/{z}/{x}/{y}.pbf"],
      });
    peak = Math.max(peak, ++active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active--;
    return new Response(streetTile(), {
      headers: { "Content-Type": "application/vnd.mapbox-vector-tile" },
    });
  });
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => request(String(i), "0")));
  expect(results.every((r) => r.ok)).toBe(true);
  expect(peak).toBe(4);
});
it("reports upstream failures without revealing location or upstream details", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("secret upstream message"));
  const response = await request("12345", "5432");
  expect(response.status).toBe(502);
  const body = await response.json();
  expect(body.error).toMatchObject({
    code: "ARCHIVE_MAP_UNAVAILABLE",
    message: expect.any(String),
    errorId: expect.any(String),
  });
  expect(log).toHaveBeenCalledOnce();
  const details = JSON.parse(String(log.mock.calls[0][0]));
  expect(details).toMatchObject({
    code: body.error.code,
    errorId: body.error.errorId,
    requestId: expect.any(String),
    status: 502,
    operation: "archive-map",
    cause: expect.any(String),
    outcome: "failed",
  });
  expect(
    JSON.stringify({ details, body })
      .replaceAll(body.error.errorId, "")
      .replaceAll(details.requestId, ""),
  ).not.toMatch(/secret|12345|5432/);
});
