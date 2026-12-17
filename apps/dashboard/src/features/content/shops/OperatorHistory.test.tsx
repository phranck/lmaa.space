// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { api } from "@/lib/api.ts";

import { OperatorHistory } from "./OperatorHistory.tsx";

// Vitest aliases the UI package root only. Exercise the same shared primitives.
vi.mock("@/components/ui/OverlayCard.tsx", async () => ({
  OverlayCard: (await import("@lmaa/ui")).OverlayCard,
}));
vi.mock("@/components/ui/DashboardButton.tsx", async () => ({
  DashboardButton: (await import("@lmaa/ui")).ButtonPrimitive,
}));
vi.mock("@/lib/api.ts", () => ({ api: { get: vi.fn() } }));
vi.mock("@/context/I18nContext.tsx", () => ({ useI18n: () => ({ locale: "de" }) }));
vi.mock("@/features/auth/AuthContext.tsx", () => ({
  useAuth: () => ({ user: { id: 5, role: "admin" } }),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
function open() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <input aria-label="Entwurf" />
      <OperatorHistory id={1} categories={[{ id: 2, name: "Bücher" }]} />
    </QueryClientProvider>,
  );
  const input = screen.getByRole("textbox") as HTMLInputElement;
  fireEvent.change(input, { target: { value: "Ungespeichert" } });
  const trigger = screen.getByText("Historie").closest("button")!;
  fireEvent.click(trigger);
  return { input, trigger };
}
it("renders one read-only group, resizes, closes with Escape and retains draft and focus", async () => {
  vi.mocked(api.get).mockResolvedValueOnce([
    {
      id: 1,
      actor: "editorial",
      createdAt: "2026-01-01T10:00:00Z",
      changes: { categoryIds: { before: [], after: [2] }, logo: { before: true, after: true } },
    },
  ]);
  const { input, trigger } = open();
  expect(screen.getByRole("status")).toBeTruthy();
  await screen.findByText("Logo ersetzt");
  const dialog = screen.getByRole("dialog");
  expect(dialog.textContent).toContain("Bücher");
  expect(dialog.textContent).toContain("Änderung durch Redaktion");
  expect(dialog.textContent).not.toContain("Shopbetreiber");
  expect(dialog.querySelectorAll("time")).toHaveLength(1);
  expect(dialog.querySelector("input,textarea")).toBeNull();
  const handle = dialog.querySelector(".cursor-nwse-resize:last-child")!;
  Object.assign(handle, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn() });
  vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 740, 520));
  fireEvent.pointerDown(handle, { clientX: 10, clientY: 20 });
  fireEvent.pointerMove(handle, { clientX: 30, clientY: 40 });
  fireEvent.pointerUp(handle);
  expect(dialog.style.width).toBe("780px");
  expect(dialog.style.height).toBe("560px");
  fireEvent.keyDown(window, { key: "Escape" });
  const end = "AnimationEvent" in window ? "animationend" : "webkitAnimationEnd";
  fireEvent(dialog.previousElementSibling!, new Event(end, { bubbles: true }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(trigger);
  expect(input.value).toBe("Ungespeichert");
});
it("handles an empty history", async () => {
  vi.mocked(api.get).mockResolvedValueOnce([]);
  open();
  expect(await screen.findByText(/Noch keine/)).toBeTruthy();
});
it("handles a failed history", async () => {
  vi.mocked(api.get).mockRejectedValueOnce(Error());
  open();
  expect(await screen.findByRole("alert")).toBeTruthy();
});

it("keeps each social profile and its platform together before and after a change", async () => {
  const first = { url: "https://social.invalid/@shop", platform: "mastodon" };
  const second = { platform: "codeberg", url: "https://codeberg.invalid/shop" };
  const third = { platform: "website", url: "https://shop.invalid" };
  vi.mocked(api.get).mockResolvedValueOnce([
    {
      id: 2,
      actor: "operator",
      createdAt: "2026-01-01T10:00:00Z",
      changes: { socialMedia: { before: [third], after: [first, second, third] } },
    },
  ]);
  open();
  await screen.findByText("Soziale Medien");
  expect(screen.getByText(/Änderung durch Shopbetreiber/)).toBeTruthy();
  const lists = screen.getAllByRole("list");
  expect(
    lists.map((list) =>
      Array.from(list.children, (row) => Array.from(row.children, (cell) => cell.textContent)),
    ),
  ).toEqual([
    [["Website", third.url]],
    [
      ["Mastodon", first.url],
      ["Codeberg", second.url],
      ["Website", third.url],
    ],
  ]);
});
