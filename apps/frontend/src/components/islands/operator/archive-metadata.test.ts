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

  it("marks the saved choices, with local marks and inert profile URLs", () => {
    const grid = cards();
    expect(grid.querySelector(".archive-regions")?.textContent).toContain("🇦🇹");
    expect(grid.textContent).toContain("Weltweit");
    expect(grid.querySelector(".archive-regions [data-selected=false]")?.textContent).toContain(
      "Deutschland",
    );
    expect(grid.querySelectorAll(".archive-payments [data-selected=true] img")).toHaveLength(2);
    expect(grid.querySelector(".archive-payments svg")).not.toBeNull();
    expect(grid.querySelector(".archive-profiles svg")).not.toBeNull();
    expect(grid.textContent).toContain("Instagram");
    expect(grid.textContent).toContain(snapshot.shop.socialMedia[0].url);
    expect(grid.querySelector('[src^="http"],script')).toBeNull();
  });

  it("renders category names and descriptions without database fields or markup", () => {
    const grid = cards({
      ...snapshot.shop,
      categories: [
        ...snapshot.shop.categories,
        { id: 47, name: "Schuhe & Taschen", slug: "shoes" },
      ],
      description: "**Schalen** und ++Vasen++\n\n- _Ton_",
    });
    expect([...grid.querySelectorAll(".chips span")].map((e) => e.textContent)).toEqual([
      "Kunst",
      "Schuhe & Taschen",
    ]);
    expect(grid.textContent).not.toMatch(
      /URL-Kürzel|Shop-ID|ID ·|Kategoriename|toepfer|shoes|Markdown|\*\*|Standardbild|cdn.example/,
    );
    expect(grid.querySelector("strong")?.textContent).toBe("Schalen");
    expect(grid.querySelector("u")?.textContent).toBe("Vasen");
    expect(grid.querySelector("li em")?.textContent).toBe("Ton");
  });
  it("keeps the editor choice grids even for a single region", () => {
    const grid = cards({ ...snapshot.shop, region: ["EU"] });
    expect(grid.querySelectorAll(".archive-regions li")).toHaveLength(5);
    expect(grid.querySelectorAll(".archive-regions [data-selected=true]")).toHaveLength(1);
    expect(grid.querySelector(".archive-regions [data-selected=true]")?.textContent).toContain(
      "Europa",
    );
    expect(grid.querySelectorAll(".archive-payments [data-selected=true]")).toHaveLength(3);
  });
  it("retains extra fields and meaningful zeroes and handles missing data", () => {
    const grid = cards();
    for (const text of [
      "Kunst",
      "48.21",
      "16.37",
      "Hof",
      "Ton",
      "Porzellan",

      "Österreich",
      "Öffentlich",
      "Gefällt mir0",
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

it("renders rich legacy descriptions without active links or embeds", () => {
  const page = new DOMParser().parseFromString(
    archivePage(
      {
        ...snapshot,
        shop: {
          ...snapshot.shop,
          description:
            "### **Neu**\n\n[Zum Shop](https://shop.example.test)\n\n<img src=x onerror=alert(1)>",
        },
      },
      null,
    ),
    "text/html",
  );
  for (const id of ["shopseite", "shopdaten"]) {
    const view = page.getElementById(id)!;
    expect(view.querySelector("h3 strong")?.textContent).toBe("Neu");
    expect(view.textContent).toContain("Zum Shop");
    expect(view.querySelector("a,[onerror]")).toBeNull();
  }
});

it("uses the editor country presentation and readable history values", () => {
  const html = archivePage(
    {
      ...snapshot,
      history: [
        {
          type: "edit",
          at: date,
          role: "operator",
          changes: [
            { field: "categoryIds", before: [404], after: [17] },
            { field: "description", before: null, after: "**Schalen**" },
          ],
        },
      ],
    },
    null,
  );
  const page = new DOMParser().parseFromString(html, "text/html");
  expect(page.querySelector("#shopdaten")?.textContent).toContain("🇦🇹 AT Österreich");
  const log = page.querySelector("#historie")!;
  expect(log.textContent).not.toMatch(/Kategorie-IDs|404|\*\*/);
  expect(log.querySelector("strong:not(summary strong)")?.textContent).toBe("Schalen");
  expect(log.textContent).toContain("Kunst");
});
