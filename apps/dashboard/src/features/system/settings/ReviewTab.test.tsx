// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import type { ReviewModelOption } from "@lmaa/shared";

import { ReviewTab } from "./ReviewTab.tsx";

const mutateAsync = vi.fn();
const stored = { "review.model": "claude-opus-5-5", "review.effort": "medium" };
const models: ReviewModelOption[] = [
  {
    id: "claude-opus-5-5",
    displayName: "Claude Opus 5.5",
    efforts: ["medium", "high", "xhigh"],
    pricing: {
      currency: "EUR",
      total: 0.16435,
      lines: [{ item: "input", rate: 1.73, quantity: 20_000, cost: 0.0346 }],
    },
  },
  {
    id: "claude-opus-5",
    displayName: "Claude Opus 5",
    efforts: ["medium", "high"],
    pricing: {
      currency: "EUR",
      total: 0.21625,
      lines: [{ item: "input", rate: 2.1625, quantity: 20_000, cost: 0.04325 }],
    },
  },
];

vi.mock("./hooks/useSystemSettings.ts", () => ({
  useSystemSettings: () => ({ data: stored }),
  useReviewModels: () => ({ data: models }),
  useSaveSystemSetting: () => ({ mutateAsync }),
}));
vi.mock("@/context/I18nContext.tsx", async () => {
  const { DASHBOARD_MESSAGES } = await import("@/i18n/messages.ts");
  return {
    useI18n: () => ({
      locale: "de",
      messages: DASHBOARD_MESSAGES.de,
      formatNumber: (value: number) => value.toLocaleString("de"),
    }),
  };
});
vi.mock("@/features/templates/hooks/useEmailTemplates.ts", () => ({
  useEmailTemplates: () => ({ data: [] }),
}));
vi.mock("./ReviewSocialTemplates.tsx", () => ({ ReviewSocialTemplates: () => null }));
vi.mock("@/components/ui/PageFooter.tsx", () => ({
  PageFooter: ({ children }: { children: ReactNode }) => children,
}));

afterEach(() => {
  cleanup();
  mutateAsync.mockClear();
  stored["review.model"] = "claude-opus-5-5";
});

function choose(id: string, name: string) {
  fireEvent.click(document.getElementById(id)!);
  fireEvent.click(screen.getByRole("option", { name }));
}

it("previews the selected model in euros and only writes the two changed settings on save", async () => {
  render(<ReviewTab active />);
  const table = () => screen.getByRole("table").textContent;
  expect(table()).toMatch(/1,73\s*€/);
  expect(table()).toMatch(/0,16435\s*€/);
  choose("review-model", "Claude Opus 5");
  expect(table()).toMatch(/2,1625\s*€/);
  expect(table()).toMatch(/0,04325\s*€/);
  expect(table()).toMatch(/0,21625\s*€/);
  expect(table()).not.toContain("0,16435");
  expect(document.body.textContent).not.toMatch(/USD|\$/);
  const preview = table();
  choose("review-effort", "high");
  expect(table()).toBe(preview);
  expect(mutateAsync).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
  await waitFor(() => expect(mutateAsync).toHaveBeenCalledTimes(2));
  expect(mutateAsync).toHaveBeenCalledWith({ key: "review.model", value: "claude-opus-5" });
  expect(mutateAsync).toHaveBeenCalledWith({ key: "review.effort", value: "high" });
});

it("shows only supported efforts when switching models", () => {
  render(<ReviewTab active />);
  choose("review-effort", "xhigh");
  choose("review-model", "Claude Opus 5");
  expect(document.getElementById("review-effort")?.textContent).toBe("high");
  fireEvent.click(document.getElementById("review-effort")!);
  expect(screen.queryByRole("option", { name: "xhigh" })).toBeNull();
});

it("does not display a different model's prices for an unavailable selection", () => {
  stored["review.model"] = "unavailable";
  render(<ReviewTab active />);
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByText(/keine Preise verfügbar/)).toBeTruthy();
  expect(mutateAsync).not.toHaveBeenCalled();
});
