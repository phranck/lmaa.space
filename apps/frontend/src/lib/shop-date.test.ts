import { expect, it } from "vitest";

import { shopDate } from "./shop-date";

const shop = {
  createdAt: "2025-03-05T12:00:00Z",
  updatedAt: "2026-12-17T12:00:00Z",
};

it("shows creation when no edit is recorded, ignoring unrelated row updates", () => {
  expect(shopDate({ ...shop, lastEdit: null })).toEqual({
    label: "Erstellt am",
    timestamp: shop.createdAt,
    date: "05.03.2025",
  });
});

it.each([
  ["operator", "Zuletzt vom Shopbetreiber geändert am"],
  ["editorial", "Zuletzt von der Redaktion geändert am"],
] as const)("labels the last %s edit for the tooltip and screen reader", (actor, label) => {
  const at = "2026-11-07T12:00:00Z";
  expect(shopDate({ ...shop, lastEdit: { actor, at } })).toEqual({
    label,
    timestamp: at,
    date: "07.11.2026",
  });
});
