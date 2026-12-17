// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PropsWithChildren } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, expect, it, vi } from "vitest";

import { I18nProvider } from "@/context/I18nContext.tsx";
import { api } from "@/lib/api.ts";

import { OperatorSection } from "./OperatorSection.tsx";
import { ShopsPage } from "./ShopsPage.tsx";

const account = { role: "admin" };
const hard = {
  type: "hard",
  reason: "550 <mailbox> missing",
  occurredAt: "2026-12-17T09:00:00Z",
} as const;
const soft = { ...hard, type: "soft", reason: "Mailbox full" };
const corrected = { ...hard, type: "corrected" } as const;
const shops = [hard, soft, null, corrected].map((latestBounce, id) => ({
  id: id + 1,
  name: ["Alpha", "Bravo", "Charlie", "Delta"][id],
  url: "https://example.test",
  categories: [],
  visibility: "public",
  latestBounce,
}));

vi.mock("@/features/auth/AuthContext.tsx", () => ({
  useAuth: () => ({ user: { id: 1, role: account.role, locale: "de" } }),
}));
vi.mock("@/components/ui/PageHeader.tsx", () => ({
  PageHeader: ({ children }: PropsWithChildren) => <header>{children}</header>,
}));
vi.mock("@/components/ui/OverlayCard.tsx", () => ({ OverlayCard: () => null }));
vi.mock("@/components/ui/PageFooter.tsx", () => ({ PageFooter: () => null }));
vi.mock("./shop-form-i18n.ts", () => ({ getRegionOptions: () => [] }));
vi.mock("./OperatorNotification.tsx", () => ({ OperatorNotification: () => null }));
vi.mock("@/features/content/hooks/useAdminCategories.ts", () => ({
  useAdminCategories: () => ({ data: [] }),
}));
vi.mock("@/lib/api.ts", () => ({ api: { get: vi.fn() } }));
vi.mock("@/lib/env.ts", () => ({ FRONTEND_URL: "https://site.test" }));

afterEach(() => {
  cleanup();
  account.role = "admin";
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

function list(query = "", rows = shops) {
  vi.mocked(api.get).mockImplementation(async (path) => (path.endsWith("/counts") ? {} : rows));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/shops" + query]}>
        <I18nProvider>
          <ShopsPage />
        </I18nProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

it("labels bounced invitations without exposing provider text in the list", async () => {
  list();
  await screen.findByText("Alpha");
  expect(screen.getByText("Hard Bounce")).toBeTruthy();
  expect(screen.getByText("Soft Bounce")).toBeTruthy();
  expect(screen.getByText("Adresse korrigiert").className).toContain("--ds-badge-info-bg");
  expect(screen.queryByText(hard.reason)).toBeNull();
});

it.each(["all", "with", "without", "hard", "soft", "corrected", "invalid"])(
  "requests %s alongside visibility and retains text search",
  async (filter) => {
    list("?visibility=onhold&q=bravo&bounce=" + filter);
    await screen.findByText("Bravo");
    expect(screen.queryByText("Alpha")).toBeNull();
    const suffix = ["all", "invalid"].includes(filter) ? "" : "&bounce=" + filter;
    expect(api.get).toHaveBeenCalledWith("/admin/shops?visibility=onhold" + suffix);
  },
);

it("shows the escaped failure reason in the operator section", () => {
  const props = { id: 1, name: "Alpha", latestBounce: hard };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <OperatorSection {...props} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  expect(screen.getByText(hard.reason)).toBeTruthy();
});

it("shows a pending correction without the previous failure until delivery is confirmed", () => {
  const client = new QueryClient();
  function section(latestBounce: typeof corrected | null) {
    return (
      <QueryClientProvider client={client}>
        <I18nProvider>
          <OperatorSection id={4} name="Delta" latestBounce={latestBounce} />
        </I18nProvider>
      </QueryClientProvider>
    );
  }
  const view = render(section(corrected));
  expect(screen.getByText("Adresse korrigiert").className).toContain("--ds-badge-info-bg");
  expect(
    screen.getByText("Die Zustellung an die neue Adresse ist noch nicht bestätigt."),
  ).toBeTruthy();
  expect(screen.queryByText(hard.reason)).toBeNull();
  expect(view.container.querySelector("time")).toBeNull();
  view.rerender(section(null));
  expect(screen.queryByText("Adresse korrigiert")).toBeNull();
  expect(screen.queryByText(/Zustellung an die neue Adresse/)).toBeNull();
});

it("changes the filter without losing visibility or search", async () => {
  list("?visibility=onhold&q=alpha");
  await screen.findByText("Alpha");
  fireEvent.click(screen.getByRole("combobox", { name: /Alle Zustellstatus/ }));
  fireEvent.click(await screen.findByRole("option", { name: "Mit Bounce" }));
  await screen.findByText("Alpha");
  expect(api.get).toHaveBeenCalledWith("/admin/shops?visibility=onhold&bounce=with");
  expect(screen.queryByText("Bravo")).toBeNull();
});

it("ignores bounce parameters and hides even cached badges for non-admins", async () => {
  account.role = "moderator";
  list("?visibility=public&bounce=hard");
  await screen.findByText("Alpha");
  expect(api.get).toHaveBeenCalledWith("/admin/shops?visibility=public");
  expect(screen.queryByText("Hard Bounce")).toBeNull();
  expect(screen.queryByText("Adresse korrigiert")).toBeNull();
  expect(screen.queryByText("Alle Zustellstatus")).toBeNull();
});

it("names an active bounce filter in an empty owner view", async () => {
  account.role = "owner";
  list("?visibility=all&bounce=soft", []);
  expect(await screen.findByText(/Keine Shops für .*Soft Bounce/)).toBeTruthy();
  expect(api.get).toHaveBeenCalledWith("/admin/shops?bounce=soft");
});

it("filters corrected addresses without loading unrelated actions", async () => {
  list("?visibility=all");
  fireEvent.click(await screen.findByRole("combobox", { name: "Alle Zustellstatus" }));
  fireEvent.click(screen.getByRole("option", { name: "Bounce – E-Mail-Adresse korrigiert" }));
  await screen.findByText("Alpha");
  expect(
    vi
      .mocked(api.get)
      .mock.calls.map(([url]) => url)
      .sort(),
  ).toEqual(["/admin/shops", "/admin/shops/counts", "/admin/shops?bounce=corrected"]);
  expect(api.get).toHaveBeenCalledWith("/admin/shops?bounce=corrected");
});

it("moves only the three filters out of the single-line header at 390px", async () => {
  vi.stubGlobal("innerWidth", 390);
  list("?visibility=all&bounce=corrected");
  await screen.findByText("Alpha");
  const header = screen.getByRole("banner");
  expect(header.querySelectorAll("button,input")).toHaveLength(0);
  const filters = screen.getByRole("group", { name: "Shopfilter" });
  expect(filters.querySelectorAll('[role="combobox"]')).toHaveLength(3);
  expect(filters.querySelector('input[type="file"]')).toBeNull();
  expect(filters.classList.contains("flex-wrap")).toBe(true);
  fireEvent.click(screen.getByRole("combobox", { name: "Bounce – E-Mail-Adresse korrigiert" }));
  expect(screen.getByRole("option", { name: "Bounce – E-Mail-Adresse korrigiert" })).toBeTruthy();
  vi.stubGlobal("innerWidth", 1600);
  fireEvent.resize(window);
  expect(header.querySelectorAll('[role="combobox"]')).toHaveLength(3);
  expect(screen.queryByRole("group", { name: "Shopfilter" })).toBeNull();
});

it.each(["admin", "owner", "moderator"])(
  "offers only applicable shop filters for %s",
  async (role) => {
    account.role = role;
    list("?visibility=all");
    await screen.findByText("Alpha");
    const header = screen.getByRole("banner");
    expect(header.querySelectorAll("button")).toHaveLength(role === "moderator" ? 2 : 3);
    expect(header.querySelectorAll("button:not([role=combobox]), input")).toHaveLength(0);
  },
);

it("shows bounce history without a legacy staged edit badge", async () => {
  const legacy = { ...shops[0], needsReview: true };
  list("?visibility=all", [legacy]);
  await screen.findByText("Hard Bounce");
  expect(screen.queryByText("Review")).toBeNull();
});
