import { describe, expect, it, vi } from "vitest";

import { listReviewModels, resolveReviewEffort } from "../services/review/models.js";
import { reviewModelPricing } from "../services/review/pricing.js";

vi.mock("../config/env.js", () => ({ env: { ANTHROPIC_API_KEY: "test" } }));
vi.mock("../lib/logger.js", () => ({ logger: { warn: vi.fn() } }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    models = {
      list: () => [
        { id: "claude-opus-5-5", display_name: "Claude Opus 5.5" },
        { id: "claude-haiku-4-5", display_name: "Claude Haiku 4.5" },
        { id: "unpriced", display_name: "Unknown" },
      ],
      retrieve: async (id: string) => ({
        capabilities: {
          thinking: { types: { adaptive: { supported: id !== "claude-haiku-4-5" } } },
          effort: { supported: true, medium: { supported: true }, high: { supported: true } },
        },
      }),
    };
  },
}));

describe("review model prices", () => {
  it("only exposes priced, compatible models and the same efforts the worker uses", async () => {
    const options = await listReviewModels();
    expect(JSON.parse(JSON.stringify(options))).toEqual([
      {
        id: "claude-opus-5-5",
        displayName: "Claude Opus 5.5",
        efforts: ["medium", "high"],
        pricing: reviewModelPricing("claude-opus-5-5"),
      },
    ]);
    expect(await resolveReviewEffort("claude-opus-5-5", "xhigh")).toBe("high");
    expect(reviewModelPricing("unpriced")).toBeNull();
  });

  it("quotes batch tokens, both cache durations and full-price searches entirely in euros", () => {
    expect(reviewModelPricing("claude-opus-5-5")).toEqual({
      currency: "EUR",
      lines: [
        { item: "input", rate: 1.73, quantity: 20_000, cost: 0.0346 },
        { item: "output", rate: 8.65, quantity: 4_000, cost: 0.0346 },
        { item: "read", rate: 0.0865, quantity: 200_000, cost: 0.0173 },
        { item: "write1h", rate: 3.46, quantity: 10_000, cost: 0.0346 },
        { item: "write5m", rate: 2.1625, quantity: 0, cost: 0 },
        { item: "search", rate: 0.00865, quantity: 5, cost: 0.04325 },
      ],
      total: 0.16435,
    });
  });

  it.each([
    ["claude-opus-5", 0.21625],
    ["claude-sonnet-5", 0.11245],
    ["claude-sonnet-5-5", 0.1038],
  ] as const)("reprices the same usage for %s", (model, total) => {
    const example = reviewModelPricing(model);
    expect(example?.total).toBe(total);
    expect(example?.lines.map((line) => line.quantity)).toEqual([
      20_000, 4_000, 200_000, 10_000, 0, 5,
    ]);
  });
});
