import { readFileSync } from "node:fs";

import { strFromU8, unzipSync } from "fflate";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { ExportSnapshot } from "@lmaa/shared";

import { streetTile } from "./archive-map.fixture";

beforeEach(() =>
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.startsWith("/archive-map/")) return new Response(streetTile());
      if (url.endsWith("/logo-preview"))
        return Response.json({ data: { logo: "data:image/webp;base64,UklGRgAAAABXRUJQ" } });
      throw new Error("Unmocked request");
    }),
  ),
);
afterEach(() => vi.unstubAllGlobals());

// Vitest stubs even ?raw stylesheets by default. Supply their actual bytes
// without changing CSS processing for unrelated frontend tests.
function raw(path: string) {
  return { default: readFileSync(new URL(path, import.meta.url), "utf8") };
}
vi.mock("../../../assets/fonts/fonts.css?raw", () => raw("../../../assets/fonts/fonts.css"));
vi.mock("../../../styles/shop-date.css?raw", () => raw("../../../styles/shop-date.css"));
vi.mock("./archive.css?raw", () => raw("./archive.css"));
vi.mock("./archive-metadata.css?raw", () => raw("./archive-metadata.css"));
vi.mock("../../../styles/paper.css?raw", () => raw("../../../styles/paper.css"));
vi.mock("./operator.css?raw", () => raw("./operator.css"));
vi.mock("../../../../../../packages/shared/styles/history.css?raw", () =>
  raw("../../../../../../packages/shared/styles/history.css"),
);
vi.mock("@lmaa/shared/styles/tokens.css?raw", () =>
  raw("../../../../../../packages/shared/styles/tokens.css"),
);

const at = "2026-01-03T08:30:00.000Z";
const image =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
const fixture = {
  exportedAt: at,
  shop: {
    id: 8,
    slug: "beispiel",
    name: "Kunst & Werk",
    url: "https://shop.example.test",
    categories: [{ id: 4, name: "Kunst", slug: "kunst" }],
    description: "**Feine** Arbeiten",
    shipping: "Paket",
    pickup: "Nach Vereinbarung",
    region: ["DE"],
    socialMedia: [],
    paymentMethods: ["paypal"],
    likeCount: 9,
    brandsOrProducts: ["Leinen"],
    logo: image,
    ogImage: null,
    logoBackgroundColor: null,
    contactEmail: "test@example.test",
    headquarters: {
      street: "Testweg 1",
      city: "Teststadt",
      state: null,
      postalCode: "12345",
      countryCode: "DE",
      latitude: null,
      longitude: null,
    },
    createdAt: at,
    updatedAt: at,
    visibility: "public",
    visibilityChangedAt: null,
  },
  history: [
    {
      at,
      type: "edit",
      role: "operator",
      changes: [{ field: "shipping", before: "Brief", after: "Paket" }],
    },
  ],
} satisfies ExportSnapshot;

async function extract(snapshot: ExportSnapshot, expected = snapshot) {
  const { createShopArchive } = await import("./archive");
  const blob = await createShopArchive(snapshot);
  expect(blob.type).toBe("application/zip");
  const entries = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const files: Record<string, Uint8Array> = {};
  const roots = new Set<string>();
  for (const [path, bytes] of Object.entries(entries)) {
    const [root, ...parts] = path.split("/");
    roots.add(root);
    expect(root).toMatch(/^2026-01-03_shopdata_[^\s/]+$/);
    if (snapshot.shop.name === fixture.shop.name)
      expect(root).toBe("2026-01-03_shopdata_Kunst_&_Werk");
    if (parts.join("/")) files[parts.join("/")] = bytes;
  }
  expect(roots.size).toBe(1);
  expect(JSON.parse(strFromU8(files["shopdaten.json"]))).toEqual(expected);
  return { files, html: strFromU8(files["index.html"]) };
}

it("ships the three offline views with the same data and local assets", async () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  try {
    const { files, html } = await extract(fixture);
    expect(fetch).not.toHaveBeenCalled();
    for (const label of [
      "Shopseite",
      "Historie",
      "Shopdaten",
      "Kunst &amp; Werk",
      "<strong>Feine</strong>",
      "Teststadt",
      "Kontakt-E-Mail",
      "Kunst",
      "Brief",
      "Paket",
      "Betreiber",
      "03.01.2026",
      "08:30",
      "Vorher",
      "Nachher",
    ])
      expect(html).toContain(label);
    expect(html.split("</nav>")[0]).toContain('src="assets/logo.png"');
    expect(html.split("<nav")[1].split("</nav>")[0]).toContain("Kunst &amp; Werk");
    expect(html).not.toMatch(/<(script|button|form|iframe)\b|href="(?!#|assets\/)/i);
    expect(files["assets/logo.png"]).toEqual(
      new Uint8Array(Buffer.from(image.split(",")[1], "base64")),
    );
    expect(strFromU8(files["assets/archive.css"])).toContain("color-scheme: only light");
    expect(strFromU8(files["assets/archive.css"])).toContain("data:font/woff2;base64,");
  } finally {
    fetch.mockRestore();
  }
});

const locatedShop = {
  ...fixture.shop,
  headquarters: { ...fixture.shop.headquarters, latitude: 48.2082, longitude: 16.3738 },
};

it("preserves the offline location and shop facts including the last edit caption", async () => {
  const { html } = await extract({ ...fixture, shop: locatedShop });
  const detail = html.split('<article id="historie">')[0];
  for (const text of [
    "Standort",
    "archive-map",
    "Marktstraße",
    "OpenFreeMap",
    "Leinen",

    "Zuletzt vom Shopbetreiber geändert am",
  ])
    expect(detail.includes(text), text).toBe(true);
  const empty = await extract({ ...fixture, history: [] });
  expect(empty.html).toContain("Erstellt am");
  expect(empty.html).not.toContain("archive-map");
});

it("uses the same saved default image in navigation, detail and logo card", async () => {
  const { files, html } = await extract({
    ...fixture,
    shop: { ...fixture.shop, logo: null, ogImage: "https://cdn.example.test/photo.png" },
  });
  expect(files["assets/logo.webp"]).toBeDefined();
  expect(html.match(/src="assets\/logo.webp"/g)).toHaveLength(3);
  expect(html).not.toContain("cdn.example.test");
});
it("labels editorial changes in the summary and details", async () => {
  const { html } = await extract({
    ...fixture,
    history: [{ ...fixture.history[0], role: "editorial" }],
  });
  expect(html).toContain('<span class="role">Redaktion</span>');
  expect(html).toContain("<dt>Rolle</dt><dd>Redaktion</dd>");
});
it("renders an empty log and treats legacy markup and external images as inert data", async () => {
  const { html } = await extract({
    ...fixture,
    history: [],
    shop: {
      ...fixture.shop,
      logo: null,
      ogImage: "https://cdn.example.test/photo.png",
      name: "</title><script>alert(1)</script>",
      description: "<img src=x onerror=alert(1)>",
    },
  });
  expect(html).toContain("Keine Einträge");
  expect(html).not.toMatch(/<script|<img src=x|src="https?:/i);
  expect(html).toContain("&lt;script&gt;");
});

it("keeps only edits in both files when an older server returns delivery events", async () => {
  const expected = {
    ...fixture,
    shop: {
      ...fixture.shop,
      logoBackgroundColor: "#fedcba",
      ogImage: "https://cdn.example.test/photo.png",
    },
  };
  const legacy = [
    { at, type: "mail", role: "system", kind: "invitation", outcome: "accepted", changes: [] },
    { at, type: "bounce", role: null, bounceType: "soft", reason: "Postfach voll", changes: [] },
    { at, type: "delivery", role: "operator", changes: [] },
    { at, type: "edit", role: "system", changes: [] },
  ] as unknown as ExportSnapshot["history"];
  const { html, files } = await extract(
    {
      ...expected,
      history: [...legacy, ...fixture.history],
    },
    expected,
  );
  expect(html.match(/<details\b/g)).toHaveLength(1);
  expect(html).toContain("Brief");
  expect(html).not.toMatch(/Einladung|E-Mail-Versand|Zustellfehler|Postfach voll/);
  const empty = await extract({ ...fixture, history: legacy }, { ...fixture, history: [] });
  expect(empty.html).toContain("Keine Einträge");
  expect(html).not.toContain('src="https:');
  expect(strFromU8(files["assets/archive.css"])).toContain("#fedcba");
  expect(html).toContain('alt="PayPal"');
});

const longValue = "Langtext".repeat(300);
const historyEntries: ExportSnapshot["history"] = Array.from({ length: 1000 }, (_, i) => {
  const at = new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString();
  return {
    at,
    type: "edit",
    role: i % 2 ? "editorial" : "operator",
    changes: [
      { field: "shipping", before: "Brief", after: i === 0 ? longValue : "Paket" },
      { field: "pickup", before: null, after: "Nach Vereinbarung" },
    ],
  };
});

it("renders 1000 independent collapsed summaries and keeps long details intact", async () => {
  const { html } = await extract({ ...fixture, history: historyEntries });
  expect(html.match(/<details\b/g)).toHaveLength(1000);
  expect(html.match(/<summary\b/g)).toHaveLength(1000);
  expect(html).not.toMatch(/<details[^>]*\bopen\b|<script\b/i);
  expect(html).toContain(longValue);
});

// Optional browser acceptance test. Set PUPPETEER_CORE to a local puppeteer-core
// entry point and CHROME_BIN to a Chrome executable. No server is involved.
it.runIf(process.env.PUPPETEER_CORE && process.env.CHROME_BIN)(
  "opens the extracted ZIP with a dark system theme and no network",
  async () => {
    const { mkdtemp, mkdir, writeFile, rm } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { pathToFileURL } = await import("node:url");
    const { launch } = await import(/* @vite-ignore */ process.env.PUPPETEER_CORE!);
    const browser = await launch({
      executablePath: process.env.CHROME_BIN,
      headless: true,
      pipe: true,
      args: ["--disable-background-networking"],
    });
    const dir = await mkdtemp(join(tmpdir(), "shop-archive-"));
    try {
      const page = await browser.newPage();
      const cdp = await page.createCDPSession();
      const external: string[] = [];
      await cdp.send("Network.enable");
      cdp.on("Network.requestWillBeSent", ({ request }: { request: { url: string } }) => {
        if (/^https?:/.test(request.url)) external.push(request.url);
      });
      await page.setOfflineMode(true);
      await page.emulateMediaFeatures([{ name: "prefers-color-scheme", value: "dark" }]);
      await mkdir(join(dir, "assets"));
      for (const history of [historyEntries, []]) {
        const { files } = await extract({ ...fixture, shop: locatedShop, history });
        for (const [path, bytes] of Object.entries(files)) {
          expect(path).toMatch(/^(assets\/)?[\w.-]+$/);
          await writeFile(join(dir, path), bytes);
        }
        for (const width of [1280, 640, 360]) {
          await page.setViewport({
            width,
            height: 820,
            isMobile: width < 600,
            hasTouch: width < 600,
          });
          await page.goto(pathToFileURL(join(dir, "index.html")).href);
          for (const id of ["shopseite", "historie", "shopdaten", "shopseite"]) {
            await page.click('a[href="#' + id + '"]');
            await page.waitForSelector("#" + id, { visible: true, timeout: 1500 });
            const result = await page.evaluate(async () => {
              await document.fonts.ready;
              return {
                width: document.documentElement.scrollWidth,
                theme: getComputedStyle(document.documentElement).colorScheme,
                dark: matchMedia("(prefers-color-scheme: dark)").matches,
                articles: [...document.querySelectorAll("article")]
                  .filter((el) => el.offsetWidth)
                  .map((el) => el.id),
                text: document.body.innerText,
                fonts: [...document.fonts]
                  .filter((font) => font.status === "loaded")
                  .map((font) => font.family),
                images: [...document.images].every((img) => img.complete && img.naturalWidth > 0),
              };
            });
            expect(result.width).toBeLessThanOrEqual(width);
            expect(result.dark).toBe(true);
            expect(result.theme).toContain("light");
            expect(result.articles).toEqual([id]);
            expect(result.images).toBe(true);
            expect(result.fonts).toContain("Barlow");
            if (id === "shopseite") expect(result.text).toContain(fixture.shop.name);
            if (id === "historie" && !history.length)
              expect(result.text).toContain("Keine Einträge");
            if (id === "historie" && history.length) {
              expect(result.text).not.toContain("Brief");
              // Cover engines that cannot interpolate between zero and intrinsic height.
              if (width === 640) {
                await page.evaluate(() => {
                  const sheet = new CSSStyleSheet();
                  sheet.insertRule(
                    "details::details-content { interpolate-size: numeric-only !important; }",
                  );
                  document.adoptedStyleSheets = [sheet];
                });
              }
              const metrics = await page.evaluate(() => {
                const rows = [...document.querySelectorAll("summary")];
                const heights = new Set(rows.map((el) => el.offsetHeight));
                const columns = new Set(
                  rows.map((el) =>
                    [...el.children]
                      .filter((c) => c.getClientRects().length)
                      .map((c) => c.getBoundingClientRect().left)
                      .join(","),
                  ),
                );
                return {
                  rows: rows.length,
                  open: document.querySelectorAll("details[open]").length,
                  heights: [...heights],
                  columns: [...columns],
                  wrap: rows.some((el) =>
                    [...el.children].some(
                      (c) =>
                        getComputedStyle(c).whiteSpace !== "nowrap" && c.getClientRects().length,
                    ),
                  ),
                };
              });
              expect(metrics.rows).toBe(1000);
              expect(metrics.open).toBe(0);
              expect(metrics.heights).toHaveLength(1);
              expect(metrics.heights[0]).toBeGreaterThanOrEqual(40);
              expect(metrics.heights[0]).toBeLessThanOrEqual(48);
              expect(metrics.columns).toHaveLength(1);
              expect(metrics.columns[0].split(",").length).toBe(
                width < 600 ? 3 : width < 800 ? 4 : 5,
              );
              expect(metrics.wrap).toBe(false);
              const row = ".log details:first-child summary";
              const checkMotion = async () => {
                const motion = await page.evaluate(async () => {
                  const details = document.querySelector(".log details")!;
                  const style = getComputedStyle(details, "::details-content");
                  const duration = style.transitionDuration;
                  const heights = new Set<number>();
                  const start = performance.now();
                  do {
                    heights.add(details.clientHeight);
                    await new Promise(requestAnimationFrame);
                  } while (performance.now() - start < 250);
                  return { duration, frames: heights.size };
                });
                expect(motion.duration).toContain("0.2s");
                expect(motion.frames).toBeGreaterThan(2);
              };
              const toggle = async (selector: string) =>
                width < 600 ? page.tap(selector) : page.click(selector);
              await toggle(row);
              await checkMotion();
              await page.waitForSelector(".log details[open] dd", { visible: true, timeout: 1500 });
              const comparison = await page.evaluate(() => {
                const change = document.querySelector(".log details[open] .changes")!;
                const labels = change.querySelectorAll(":scope > div > b");
                return [...labels].map((label) => {
                  const range = document.createRange();
                  range.selectNodeContents(label.nextSibling!);
                  const text = range.getClientRects()[0];
                  const heading = label.getBoundingClientRect();
                  return {
                    label: label.textContent,
                    gap: text.top - heading.bottom,
                    indent: text.left - heading.left,
                    top: heading.top,
                    bottom: label.parentElement!.getBoundingClientRect().bottom,
                  };
                });
              });
              expect(comparison).toMatchObject([{ label: "Vorher" }, { label: "Nachher" }]);
              for (const cell of comparison) {
                expect(cell.gap).toBeGreaterThan(0);
                expect(cell.indent).toBeCloseTo(0, 0);
              }
              const [before, after] = comparison;
              if (width <= 640) expect(after.top).toBeGreaterThan(before.bottom);
              else expect(after.top).toBe(before.top);
              expect(await page.evaluate(() => document.body.innerText)).toContain(longValue);
              expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
              await toggle(row + " .chevron");
              await checkMotion();
              await page.waitForSelector(".log details[open]", { hidden: true, timeout: 1500 });
              await page.focus(row);
              await page.keyboard.press("Enter");
              expect(
                await page.evaluate(() => document.querySelectorAll("details[open]").length),
              ).toBe(1);
              await page.keyboard.press("Space");
              expect(
                await page.evaluate(() => document.querySelectorAll("details[open]").length),
              ).toBe(0);
            }
            if (id === "shopdaten") {
              const layout = await page.evaluate(() => {
                const cards = [
                  ...document.querySelectorAll<HTMLElement>("#shopdaten .operator-card"),
                ];
                const groups = new Map<number, number>();
                const gaps: number[] = [];
                for (const card of cards.sort((a, b) => a.offsetTop - b.offsetTop)) {
                  const rect = card.getBoundingClientRect();
                  const prev = groups.get(rect.left);
                  if (prev !== undefined) gaps.push(rect.top - prev);
                  groups.set(rect.left, rect.bottom);
                }
                return {
                  headingSize: getComputedStyle(cards[0].querySelector(".operator-header")!)
                    .fontSize,
                  headingHeight: cards[0].querySelector(".operator-header")!.getBoundingClientRect()
                    .height,
                  labelSize: getComputedStyle(cards[0].querySelector("dt")!).fontSize,
                  columns: groups.size,
                  gaps,
                  count: cards.length,
                  bg: getComputedStyle(document.body).backgroundColor,
                  border: getComputedStyle(document.querySelector("#shopdaten dd")!).borderWidth,
                  font: getComputedStyle(document.querySelector("#shopdaten .operator-header")!)
                    .fontFamily,
                };
              });
              expect(layout.bg).toBe("rgb(248, 246, 242)");
              expect(layout.count).toBe(8);
              expect(layout.columns).toBe(width === 1280 ? 2 : 1);
              for (const gap of layout.gaps) expect(gap).toBeCloseTo(31.5, 0);
              expect(layout.font).toContain("Barlow Condensed");
              expect(layout.headingSize).toBe("20.25px");
              expect(layout.headingHeight).toBe(45);
              expect(layout.labelSize).toBe("15.75px");
              expect(layout.border).toBe("0px");
              expect(result.text).toContain("Kontakt-E-Mail");
              expect(result.text).toContain(fixture.shop.contactEmail);
            }
          }
        }
      }
      expect(external).toEqual([]);
    } finally {
      await browser.close();
      await rm(dir, { recursive: true, force: true });
    }
  },
  30000,
);

it("keeps private shop facts in JSON and labels logo color edits in the log", async () => {
  const { html } = await extract({
    ...fixture,
    shop: { ...fixture.shop, shopCheckNotes: { focus: ["Stored focus"] } },
    reports: { deadLinks: 1, concerns: 2 },
    history: [
      {
        ...fixture.history[0],
        changes: [{ field: "logoBackgroundColor", before: null, after: "#ffffff" }],
      },
    ],
  });
  expect(html.includes("Hintergrundfarbe des Logos")).toBe(true);
  expect(html).not.toContain("Stored focus");
});
