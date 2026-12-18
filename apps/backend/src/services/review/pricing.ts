import type { ReviewCost, ReviewModelPricing, ReviewPriceLine, ReviewUsage } from "@lmaa/shared";

import {
  calculateReviewCost,
  hasReviewPrices,
  NANO_PER_UNIT,
  sumReviewCosts,
  toReviewDisplayAmount,
} from "../../lib/review-cost.js";

// Keep usage fixed across model and effort changes. The example is illustrative,
// independent of any shop, and never requires a request to the provider.
const EXAMPLE: Array<{
  item: ReviewPriceLine["item"];
  quantity: number;
  usage: (count: number) => ReviewUsage;
}> = [
  { item: "input", quantity: 20_000, usage: (count) => ({ inputTokens: count }) },
  { item: "output", quantity: 4_000, usage: (count) => ({ outputTokens: count }) },
  { item: "read", quantity: 200_000, usage: (count) => ({ cachedInputTokens: count }) },
  {
    item: "write1h",
    quantity: 10_000,
    usage: (count) => ({ cacheWriteTokens: count, cacheWrite1hTokens: count }),
  },
  {
    item: "write5m",
    quantity: 0,
    usage: (count) => ({ cacheWriteTokens: count, cacheWrite1hTokens: 0 }),
  },
  { item: "search", quantity: 5, usage: (count) => ({ webSearchCalls: count }) },
];

function displayUnits(cost: ReviewCost): number {
  return Number(toReviewDisplayAmount(cost).totalNano) / Number(NANO_PER_UNIT);
}

/** Quote the same units and the same example using the worker's actual billing path. */
export function reviewModelPricing(model: string): ReviewModelPricing | null {
  if (!hasReviewPrices(model)) return null;
  const bill = (usage: ReviewUsage) =>
    calculateReviewCost({ inputTokens: 0, outputTokens: 0, ...usage }, model, undefined, "batch");
  const costs = EXAMPLE.map(({ quantity, usage }) => bill(usage(quantity)));
  const total = toReviewDisplayAmount(sumReviewCosts(costs));
  return {
    currency: total.currency,
    lines: EXAMPLE.map(({ item, quantity, usage }, index) => ({
      item,
      rate: displayUnits(bill(usage(item === "search" ? 1 : 1_000_000))),
      quantity,
      cost: displayUnits(costs[index]),
    })),
    total: Number(total.totalNano) / Number(NANO_PER_UNIT),
  };
}
