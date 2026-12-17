import { expect, it } from "vitest";

import { shopDate } from "./shop-date";

const shop = {
  createdAt: "2025-03-05T12:00:00Z",
  updatedAt: "2026-12-17T12:00:00Z",
};

it("shows creation despite a later editorial update", () => {
  expect(shopDate({ ...shop, operatorUpdatedAt: null })).toEqual({
    label: "Shop-Eintrag erstellt am",
    timestamp: shop.createdAt,
    date: "05.03.2025",
  });
});

it("shows the operator edit despite a later editorial update", () => {
  const operatorUpdatedAt = "2026-11-07T12:00:00Z";
  expect(shopDate({ ...shop, operatorUpdatedAt })).toEqual({
    label: "Zuletzt vom Shopbetreiber aktualisiert am",
    timestamp: operatorUpdatedAt,
    date: "07.11.2026",
  });
});
