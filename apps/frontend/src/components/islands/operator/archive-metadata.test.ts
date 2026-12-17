// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import type { ExportSnapshot } from "@lmaa/shared";

import { archivePage } from "./archive-page";

const date = "2026-02-01T10:00:00Z";
const snapshot: ExportSnapshot = {
  exportedAt: date,
  history: [],
  shop: {
    id: 21,
    slug: "toepfer",
    name: "Keramik & Kunst",
    url: "https://keramik.example.test",
    categories: [{ id: 17, slug: "kunst", name: "Kunst" }],
    description: "**Schalen**",
    brandsOrProducts: ["Ton", "Porzellan"],
    region: ["AT", "WORLD"],
    pickup: "Hof",
    shipping: "Paket",
    socialMedia: [{ platform: "instagram", url: "https://instagram.com/<script>" }],
    paymentMethods: ["sepa", "bank_transfer", "visa"],
    contactEmail: "mail@example.test",
    headquarters: {
      street: "Seegasse 1",
      city: "Wien",
      postalCode: "1010",
      state: "Wien",
      countryCode: "AT",
      latitude: 48.21,
      longitude: 16.37,
    },
    logo: null,
    ogImage: "https://cdn.example.test/logo",
    logoBackgroundColor: "#abcdef",
    visibility: "public",
    likeCount: 0,
    createdAt: date,
    updatedAt: date,
    visibilityChangedAt: date,
  },
};

function cards(shop = snapshot.shop) {
  const page = new DOMParser().parseFromString(
    archivePage({ ...snapshot, shop }, null),
    "text/html",
  );
  return page.querySelector("#shopdaten .operator-cards")!;
}

describe("offline operator metadata", () => {
  it("keeps the editor groups in two independent stacks with duotone icons", () => {
    const grid = cards();
    expect(
      [...grid.children].map((stack) =>
        [...stack.querySelectorAll("h2")].map((el) => el.textContent),
      ),
    ).toEqual([
      ["Shopdaten", "Versandregionen", "Social Media", "Logo"],
      ["Firmensitz", "Zahlungsarten", "Angebot", "Veröffentlichung"],
    ]);
    expect(grid.querySelectorAll(".operator-header svg")).toHaveLength(8);
    expect(grid.querySelector("input,textarea,select,button,a,script,[style]")).toBeNull();
  });

  it("shows only the saved choices, with local marks and inert profile URLs", () => {
    const grid = cards();
    expect(grid.querySelector(".archive-regions")?.textContent).toContain("🇦🇹");
    expect(grid.textContent).toContain("Weltweit");
    expect(grid.textContent).not.toContain("Schweiz");
    expect(grid.querySelectorAll(".archive-payments img")).toHaveLength(2);
    expect(grid.querySelector(".archive-payments svg")).not.toBeNull();
    expect(grid.querySelector(".archive-profiles svg")).not.toBeNull();
    expect(grid.textContent).toContain("Instagram");
    expect(grid.textContent).toContain(snapshot.shop.socialMedia[0].url);
    expect(grid.querySelector('[src^="http"],script')).toBeNull();
  });

  it("retains extra fields and meaningful zeroes and handles missing data", () => {
    const grid = cards();
    for (const text of [
      "Kategoriename · Kunst",
      "kunst",
      "17",
      "toepfer",
      "48.21",
      "16.37",
      "Hof",
      "Ton",
      "Porzellan",
      "#abcdef",
      "Österreich",
      "Öffentlich",
      "Gefällt mir0",
      "https://cdn.example.test/logo",
    ])
      expect(grid.textContent).toContain(text);
    expect(grid.querySelectorAll("time")).toHaveLength(4);
    const empty = cards({
      ...snapshot.shop,
      headquarters: null,
      socialMedia: [],
      region: [],
      paymentMethods: [],
    });
    expect(empty.textContent).toContain("Keine Angabe");
    expect(empty.textContent).not.toMatch(/undefined|null/);
    expect(empty.querySelector("ul:empty")).toBeNull();
  });
});
