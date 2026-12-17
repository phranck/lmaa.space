import { afterEach, expect, it, vi } from "vitest";

import { archiveLogo } from "./archive-logo";

const shop = { id: 8, logo: null, ogImage: "https://cdn.example.test/logo.png" };
const webp = "data:image/webp;base64,UklGRgAAAABXRUJQ";
const asset = { path: "assets/logo.webp", bytes: new Uint8Array(Buffer.from("RIFF\0\0\0\0WEBP")) };

afterEach(() => vi.unstubAllGlobals());

it("prefers the stored logo without making any requests", async () => {
  vi.stubGlobal("fetch", vi.fn());
  expect(await archiveLogo({ ...shop, logo: webp })).toEqual(asset);
  expect(fetch).not.toHaveBeenCalled();
});

it.each([undefined, "a".repeat(64)])(
  "archives the standard image through the authenticated preview only",
  async (token) => {
    const request = vi.fn().mockResolvedValue(Response.json({ data: { logo: webp } }));
    vi.stubGlobal("fetch", request);
    const original = { ...shop };
    expect(await archiveLogo(original, token)).toEqual(asset);
    expect(original).toEqual(shop);
    expect(request).toHaveBeenCalledExactlyOnceWith("/api/v1/operator/8/logo-preview", {
      method: "POST",
      body: JSON.stringify({ source: shop.ogImage }),
      credentials: token ? "omit" : "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: "Bearer " + token } : {}),
      },
      cache: "no-store",
      redirect: "error",
    });
  },
);

it.each([
  null,
  "http://cdn.test/logo",
  "data:image/svg+xml;base64,YQ==",
  "https://a:b@cdn.test/logo",
  "https://cdn.test/logo?token=hidden",
])("does not submit unsafe or absent image sources (%s)", async (ogImage) => {
  vi.stubGlobal("fetch", vi.fn());
  expect(await archiveLogo({ ...shop, ogImage })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
});

it.each([
  Response.json({}, { status: 429 }),
  Response.json({ data: { logo: "data:image/svg+xml;base64,YQ==" } }),
  Response.json({ data: { logo: "data:image/webp;base64,A" } }),
])("keeps the initial when preview fails or returns invalid data", async (response) => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response));
  expect(await archiveLogo(shop)).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
});
