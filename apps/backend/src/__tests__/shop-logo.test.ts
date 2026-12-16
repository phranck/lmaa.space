import { createHash } from "node:crypto";

import { PgDialect } from "drizzle-orm/pg-core";
import { Hono } from "hono";
import sharp from "sharp";
import { expect, it, vi } from "vitest";

import { env } from "../config/env.js";
import { shopImage, shopLogoPath } from "../repositories/shop-image.js";
import { shopLogoRoutes } from "../routes/shop-logo.js";

const { execute } = vi.hoisted(() => ({ execute: vi.fn() }));
vi.mock("../db/client.js", () => ({ db: { execute } }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));

const app = new Hono().route(shopLogoPath, shopLogoRoutes);
const image = await sharp({ create: { width: 4, height: 4, channels: 3, background: "red" } })
  .webp()
  .toBuffer();
const logo = "data:image/webp;base64," + image.toString("base64");
const version = createHash("sha256").update(logo).digest("hex");
const path = "/api/v1/shop-logos/42/" + version + ".webp";

it.each(["http://localhost:3003", "https://lmaa.space"])(
  "serves a versioned image through the configured website %s",
  async (origin) => {
    const previous = env.FRONTEND_URL;
    try {
      env.FRONTEND_URL = origin;
      const { params, sql } = new PgDialect().sqlToQuery(shopImage("s"));
      expect(sql).toContain("encode(sha256(convert_to(logo, 'UTF8')), 'hex')");
      expect(params[0] + "42/" + version + ".webp").toBe(origin + path);
      execute.mockResolvedValueOnce([{ logo }]);
      const response = await app.request(origin + path);
      const query = new PgDialect().sqlToQuery(execute.mock.lastCall?.[0]);
      expect(query.params).toEqual([42]);
      expect(query.sql).toContain("s.visibility = 'public' AND s.is_active AND p.logo IS NOT NULL");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("image/webp");
      expect(response.headers.get("cache-control")).toBe("public, no-cache");
      expect(Buffer.from(await response.arrayBuffer())).toEqual(image);
    } finally {
      env.FRONTEND_URL = previous;
    }
  },
);

it("denies missing, hidden, removed and superseded logos without caching errors", async () => {
  execute.mockResolvedValueOnce([]).mockResolvedValueOnce([{ logo: logo + "changed" }]);
  for (let i = 0; i < 2; i++) {
    const response = await app.request(path);
    expect(response.status).toBe(404);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      error: { code: "LOGO_NOT_FOUND", errorId: expect.any(String) },
    });
  }
});

it("rejects malformed identifiers before querying", async () => {
  execute.mockClear();
  for (const bad of [
    path.replace("42/", "0/"),
    path.replace("42/", "2147483648/"),
    path.replace(version, "bad"),
  ]) {
    expect((await app.request(bad)).status).toBe(404);
  }
  expect(execute).not.toHaveBeenCalled();
});

it("keeps database errors distinct from missing images", async () => {
  execute.mockRejectedValueOnce(new Error("private diagnostic"));
  const response = await app.request(path);
  expect(response.status).toBe(500);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(await response.text()).not.toContain("private diagnostic");
});
