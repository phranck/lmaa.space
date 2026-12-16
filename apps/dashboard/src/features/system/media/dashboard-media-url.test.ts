import { afterEach, expect, it, vi } from "vitest";

import {
  resolveDashboardMediaPreviewUrl,
  resolveDashboardMediaUrl,
} from "./dashboard-media-url.ts";

vi.mock("@/lib/env.ts", () => ({ FRONTEND_URL: "https://site.test:3443/" }));

const path = "/api/v1/media/102/content?file=abc%20def&mode=display#image";
const original = "https://site.test:3443" + path;
const origin = "http://localhost:4500";
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("changes only the preview origin in development, preserving query and hash", () => {
  vi.stubGlobal("window", { location: { origin } });
  expect(resolveDashboardMediaPreviewUrl(original)).toBe(origin + path);
  expect(resolveDashboardMediaPreviewUrl("https://site.test:3443/api/v1/media/1/content")).toBe(
    origin + "/api/v1/media/1/content",
  );
  expect(resolveDashboardMediaUrl(original)).toBe(original);
});

it("keeps the original during server rendering and in production", () => {
  expect(resolveDashboardMediaPreviewUrl(original)).toBe(original);
  vi.stubGlobal("window", { location: { origin } });
  vi.stubEnv("DEV", false);
  expect(resolveDashboardMediaPreviewUrl(original)).toBe(original);
});

it.each([
  "",
  "malformed",
  path,
  "//site.test:3443" + path,
  "https://user:pass@site.test:3443" + path,
  "https://site.test:3443@other.test" + path,
  "http://site.test:3443" + path,
  "https://site.test" + path,
  "https://site.test:34430" + path,
  "https://site.test:3443/email-masthead.jpg",
  "https://site.test:3443/other/.." + path,
  original.replace("/102/", "/0/"),
  original.replace("/102/", "/01/"),
  original.replace("/102/", "/-1/"),
  original.replace("content", "content/"),
  original.replace("content", "content.json"),
])("keeps unrelated or malformed URLs unchanged: %s", (url) => {
  vi.stubGlobal("window", { location: { origin } });
  expect(resolveDashboardMediaPreviewUrl(url)).toBe(url);
});
