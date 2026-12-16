import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

import { PgDialect } from "drizzle-orm/pg-core";
import sharp from "sharp";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { shopImage } from "../repositories/shop-image.js";
import { compactLogo } from "../services/operator-logo.js";

const { lookup, get } = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup }));
vi.mock("node:https", () => ({ get }));

const remote = "https://images.example.org/logo.png";
const invalid = { status: 422, code: "INVALID_LOGO" };
const limit = 5 * 1024 * 1024;

function png(width: number, height: number) {
  return sharp({ create: { width, height, channels: 4, background: "red" } })
    .withMetadata()
    .png()
    .toBuffer();
}

function upload(input: Buffer) {
  return "data:image/png;base64," + input.toString("base64");
}

function respond(chunks: Buffer[], statusCode = 200, headers = {}) {
  get.mockImplementationOnce((_url, _options, callback) => {
    callback(Object.assign(Readable.from(chunks), { statusCode, headers }));
    return new EventEmitter();
  });
}

describe("operator logos", () => {
  beforeEach(() => {
    get.mockReset();
    lookup.mockReset().mockResolvedValue([{ address: "93.184.216.34", family: 4 }]);
  });

  it("resizes, strips metadata and re-encodes uploads without network access", async () => {
    const source = await png(800, 400);
    expect((await sharp(source).metadata()).exif).toBeDefined();
    const result = await compactLogo(upload(source));
    expect(result).toMatch(/^data:image\/webp;base64,/);
    const bytes = Buffer.from(result?.split(",")[1] ?? "", "base64");
    expect(bytes.length).toBeLessThanOrEqual(128 * 1024);
    const metadata = await sharp(bytes).metadata();
    expect(metadata).toMatchObject({ format: "webp", width: 384, height: 192 });
    expect(metadata.exif).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
    expect(lookup).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it("pins the verified address while keeping the TLS hostname and applies the same processing", async () => {
    const input = await png(32, 16);
    respond([input.subarray(0, 10), input.subarray(10)]);
    expect(await compactLogo(remote)).toBe(await compactLogo(upload(input)));
    const [url, options] = get.mock.calls[0];
    expect(url.hostname).toBe("images.example.org");
    expect(options).toMatchObject({ family: 4, agent: false });
    const callback = vi.fn();
    options.lookup(url.hostname, {}, callback);
    expect(callback).toHaveBeenCalledWith(null, "93.184.216.34", 4);
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it.each([
    "",
    "http://example.org",
    "https://name:password@example.org",
    "https://example.org:8080",
    "https://[::1]",
    "https://host.internal",
    "https://localhost",
  ])("blocks invalid source %s", async (source) => {
    await expect(compactLogo(source)).rejects.toMatchObject(invalid);
    expect(get).not.toHaveBeenCalled();
  });

  it.each([
    "127.0.0.1",
    "10.0.0.1",
    "169.254.169.254",
    "100.64.0.1",
    "198.18.0.1",
    "224.0.0.1",
    "192.168.1.1",
    "::1",
  ])("rejects mixed DNS results containing %s", async (address) => {
    lookup.mockResolvedValueOnce([{ address: "93.184.216.34" }, { address }]);
    await expect(compactLogo(remote)).rejects.toMatchObject(invalid);
    expect(get).not.toHaveBeenCalled();
  });

  it("never follows redirects", async () => {
    respond([], 302, { location: "https://localhost/" });
    await expect(compactLogo(remote)).rejects.toMatchObject(invalid);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("bounds declared and streamed bytes and rejects non-images", async () => {
    respond([await png(1, 1)], 200, { "content-length": String(limit + 1) });
    respond([Buffer.alloc(limit), Buffer.alloc(1)]);
    respond([Buffer.from("<svg></svg>")]);
    for (let i = 0; i < 3; i++) await expect(compactLogo(remote)).rejects.toMatchObject(invalid);
  });

  it("rejects malformed, mislabeled, oversized and excessive-pixel uploads", async () => {
    const good = upload(await png(1, 1));
    for (const source of [
      good + "!",
      good.replace("png", "jpeg"),
      upload(Buffer.alloc(limit + 3)),
      upload(await png(4001, 4000)),
      upload(Buffer.from("89504e470d0a1a0a0000000d", "hex")),
    ]) {
      await expect(compactLogo(source)).rejects.toMatchObject(invalid);
    }
  });

  it("clears the override with null and projects the original as fallback in both query shapes", async () => {
    expect(await compactLogo(null)).toBeNull();
    for (const alias of ["s", "shops"] as const) {
      const projection = new PgDialect().sqlToQuery(shopImage(alias));
      expect(projection.sql).not.toContain("SELECT logo FROM");
      expect(projection.sql).toContain("sha256(");
      expect(projection.sql).toContain(`"${alias}".visibility = 'public'`);
      expect(projection.sql).toContain(`"${alias}".is_active`);
      expect(projection.sql).toContain(`"${alias}".og_image`);
      expect(projection.params).toContain(
        new URL("/api/v1/shop-logos/", process.env.FRONTEND_URL).href,
      );
    }
  });
});
