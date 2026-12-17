// @vitest-environment jsdom
import { IconContext } from "@phosphor-icons/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

import { I18nProvider } from "@/context/I18nContext.tsx";
import { api } from "@/lib/api.ts";

import { ShopHistoryPage } from "./ShopHistoryPage.tsx";

vi.mock("@/components/ui/PageFooter.tsx", () => ({
  PageFooter: ({ children }: { children: React.ReactNode }) => children,
}));
const user = vi.hoisted(() => ({ id: 1, role: "admin", locale: "de" }));
vi.mock("@/lib/api.ts", () => ({ api: { get: vi.fn() } }));
vi.mock("@/features/auth/AuthContext.tsx", () => ({ useAuth: () => ({ user }) }));
vi.mock("@/components/ui/PageHeader.tsx", () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock("@/features/content/hooks/useAdminCategories.ts", () => ({
  useAdminCategories: () => ({ data: [{ id: 2, name: "Bücher" }] }),
}));
vi.mock("@/components/ui/OverlayCard.tsx", async () => ({
  OverlayCard: (await import("@lmaa/ui")).OverlayCard,
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
const date = "2026-01-03T11:00:00Z";
const items = ["edit", "editorial", "self", "editorial-edit"].map((type) => ({
  id: type,
  shopId: 3,
  type,
  shopName: "Fixture " + type,
  url: "https://shop.invalid",
  createdAt: date,
  submittedAt: null,
  approvedAt: null,
  contactEmail: type === "edit" ? null : "legacy@example.invalid",
  notes: null,
  publicReason: null,
  changes: {},
  ...(type === "editorial"
    ? { notes: "Intern", publicReason: "Geschlossen", submittedAt: date, approvedAt: date }
    : {}),
  ...(type === "edit" || type === "editorial-edit"
    ? {
        changes: {
          contactEmail: { before: "old@example.invalid", after: "new@example.invalid" },
          categoryIds: { before: [], after: [2] },
          name: { before: "Alt", after: "Neu" },
        },
      }
    : {}),
}));
function open(role = "admin", search = "", records?: typeof items) {
  user.role = role;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.mocked(api.get).mockImplementation(async (path) => {
    const params = new URL(path, "https://dashboard.invalid").searchParams;
    const type = params.get("type");
    if (records) {
      const offset = (Number(params.get("page")) - 1) * Number(params.get("limit"));
      return {
        items: records.slice(offset, offset + Number(params.get("limit"))),
        total: records.length,
      };
    }
    return { items: items.filter((row) => !type || row.type === type), total: 51 };
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/shop-history" + search]}>
        <I18nProvider>
          <IconContext.Provider value={{ weight: "duotone" }}>
            <ShopHistoryPage />
          </IconContext.Provider>
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}
it("sizes each disclosure icon to its grid column when the dashboard provides no icon size", async () => {
  open();
  await screen.findByText("Fixture edit", { selector: "summary span" });
  const icons = document.querySelectorAll("summary > svg");
  expect(icons).toHaveLength(items.length);
  for (const icon of icons) {
    expect(icon.getAttribute("width")).toBe("1em");
    expect(icon.getAttribute("height")).toBe("1em");
  }
});

it("groups operator changes by save alongside editorial and operator deletions", async () => {
  open();
  const edit = (await screen.findByText("Fixture edit", { selector: "summary span" })).closest(
    "details",
  )!;
  expect(edit.textContent).toContain("Bücher");
  expect(edit.textContent).toContain("Alt");
  expect(edit.textContent).toContain("Neu");
  const editorial = screen
    .getByText("Fixture editorial-edit", { selector: "summary span" })
    .closest("details")!;
  expect(editorial.textContent).toContain("Änderung durch Redaktion");
  expect(editorial.textContent).toContain("Bücher");
  expect(editorial.textContent).not.toContain("Öffentlicher Grund");
  const deletion = screen
    .getByText("Fixture editorial", { selector: "summary span" })
    .closest("details")!;
  expect(deletion.querySelectorAll("summary + div time")).toHaveLength(3);
  expect(deletion.textContent).toContain("Intern");
  expect(deletion.textContent).toContain("Geschlossen");
  expect(deletion.textContent).toContain("https://shop.invalid");
  expect(
    screen.getByText("Fixture self", { selector: "summary span" }).closest("details")!.textContent,
  ).toContain("Shopbetreiber");
});
it.each([
  ["edit", "Änderung durch Shopbetreiber"],
  ["editorial-edit", "Änderung durch Redaktion"],
  ["editorial", "Löschung durch Redaktion"],
  ["self", "Löschung durch Shopbetreiber"],
])("filters by %s, paginates and clears the filter", async (type, label) => {
  open("owner", "?page=2");
  await screen.findByText("Fixture edit", { selector: "summary span" });
  fireEvent.click(document.getElementById("history-type")!);
  fireEvent.click(screen.getByRole("option", { name: label }));
  await screen.findByText("Fixture " + type, { selector: "summary span" });
  await waitFor(() => expect(document.querySelectorAll("details")).toHaveLength(1));
  expect(api.get).toHaveBeenLastCalledWith(
    "/admin/shops/history?type=" + type + "&page=1&limit=50",
  );
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith(
      "/admin/shops/history?type=" + type + "&page=2&limit=50",
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));
  await waitFor(() => expect(document.querySelectorAll("details")).toHaveLength(items.length));
  expect(api.get).toHaveBeenLastCalledWith("/admin/shops/history?page=1&limit=50");
});
it("does not fetch or render history for moderators", () => {
  open("moderator");
  expect(api.get).not.toHaveBeenCalled();
  expect(screen.queryByText("Shop-Historie")).toBeNull();
});

it("keeps contact changes for active shops and ignores legacy contact fields on both deletion types", async () => {
  open();
  const edit = (await screen.findByText("Fixture edit", { selector: "summary span" })).closest(
    "details",
  )!;
  expect(edit.textContent).toContain("old@example.invalid");
  expect(edit.textContent).toContain("new@example.invalid");
  for (const type of ["self", "editorial"]) {
    const deletion = screen
      .getByText("Fixture " + type, { selector: "summary span" })
      .closest("details")!;
    expect(deletion.textContent).not.toContain("Kontaktadresse");
    expect(deletion.textContent).not.toContain("legacy@example.invalid");
  }
});

it("shows one page of collapsed summaries and reveals complete long values inline", async () => {
  const records = Array.from({ length: 1000 }, (_, i) => ({
    ...items[1],
    id: String(i),
    shopName: "Manufaktur".repeat(19) + i,
    url: "https://shop.invalid/" + "x".repeat(350),
    notes: "N".repeat(2000),
  }));
  open("admin", "", records);
  await screen.findByText("Seite 1 / 20");
  const rows = document.querySelectorAll("details");
  expect(rows).toHaveLength(50);
  expect(document.querySelector("details[open]")).toBeNull();
  const summary = rows[0].querySelector("summary")!;
  const details = summary.nextElementSibling!;
  fireEvent.click(summary);
  expect(rows[0].open).toBe(true);
  expect(details.textContent).toContain(records[0].shopName);
  expect(details.textContent).toContain(records[0].url);
  expect(details.textContent).toContain(records[0].notes);
  expect(details.textContent).toContain("Löschung durch Redaktion");
  fireEvent.click(summary.querySelector("svg")!);
  expect(rows[0].open).toBe(false);
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  await screen.findByText("Seite 2 / 20");
  expect(document.querySelector("summary")!.textContent).toContain(records[50].shopName);
  expect(document.querySelector("details[open]")).toBeNull();
});

it("searches all pages with the shops footer, retaining the event filter until reset", async () => {
  open("admin", "?type=self&page=2&q=alt");
  const input = screen.getByDisplayValue("alt") as HTMLInputElement;
  fireEvent.keyDown(document, { key: "k", metaKey: true });
  expect(document.activeElement).toBe(input);
  fireEvent.change(input, { target: { value: "A & B" } });
  await screen.findByText("Seite 1 / 2");
  expect(api.get).toHaveBeenLastCalledWith(
    "/admin/shops/history?type=self&q=A+%26+B&page=1&limit=50",
  );
  expect(document.activeElement).toBe(input);
  fireEvent.click(screen.getByRole("button", { name: "Weiter" }));
  await screen.findByText("Seite 2 / 2");
  expect(api.get).toHaveBeenLastCalledWith(
    "/admin/shops/history?type=self&q=A+%26+B&page=2&limit=50",
  );
  fireEvent.click(screen.getByRole("button", { name: "Suche leeren" }));
  await screen.findByText("Seite 1 / 2");
  expect(api.get).toHaveBeenLastCalledWith("/admin/shops/history?type=self&page=1&limit=50");
  fireEvent.change(input, { target: { value: "example.org" } });
  fireEvent.click(screen.getByRole("button", { name: "Filter zurücksetzen" }));
  expect(input.value).toBe("");
  await waitFor(() =>
    expect(api.get).toHaveBeenLastCalledWith("/admin/shops/history?page=1&limit=50"),
  );
});
