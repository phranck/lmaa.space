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
const shops = [hard, soft, null].map((latestBounce, id) => ({
  id: id + 1,
  name: ["Alpha", "Bravo", "Charlie"][id],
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
vi.mock("@/components/ui/AlertDialog.tsx", () => ({ AlertDialog: () => null }));
vi.mock("@/components/ui/PageFooter.tsx", () => ({ PageFooter: () => null }));
vi.mock("./shop-form-i18n.ts", () => ({ getRegionOptions: () => [] }));
vi.mock("./OperatorCampaign.tsx", () => ({
  correctedLabel: "Bounce – E-Mail-Adresse korrigiert",
  OperatorCampaign: ({ corrected }: { corrected: boolean }) =>
    corrected ? "Corrected campaign" : null,
}));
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
  expect(screen.queryByText("Alle Zustellstatus")).toBeNull();
});

it("names an active bounce filter in an empty owner view", async () => {
  account.role = "owner";
  list("?visibility=all&bounce=soft", []);
  expect(await screen.findByText(/Keine Shops für .*Soft Bounce/)).toBeTruthy();
  expect(api.get).toHaveBeenCalledWith("/admin/shops?bounce=soft");
});

it("opens the corrected campaign when selecting the corrected bounce filter", async () => {
  list("?visibility=all");
  fireEvent.click(await screen.findByRole("combobox", { name: "Alle Zustellstatus" }));
  fireEvent.click(screen.getByRole("option", { name: "Bounce – E-Mail-Adresse korrigiert" }));
  await screen.findByText("Corrected campaign");
  expect(api.get).toHaveBeenCalledWith("/admin/shops?bounce=corrected");
});

it("moves the filters and file controls out of the single-line header at 390px", async () => {
  vi.stubGlobal("innerWidth", 390);
  list("?visibility=all&bounce=corrected");
  await screen.findByText("Alpha");
  const header = screen.getByRole("banner");
  expect(header.contains(screen.getByText("Corrected campaign"))).toBe(true);
  expect(header.querySelectorAll("button,input")).toHaveLength(0);
  const filters = screen.getByRole("group", { name: "Shopfilter" });
  expect(filters.querySelectorAll('[role="combobox"]')).toHaveLength(4);
  expect(filters.querySelector('input[type="file"]')).toBeTruthy();
  expect(filters.classList.contains("flex-wrap")).toBe(true);
  fireEvent.click(screen.getByRole("combobox", { name: "Bounce – E-Mail-Adresse korrigiert" }));
  expect(screen.getByRole("option", { name: "Bounce – E-Mail-Adresse korrigiert" })).toBeTruthy();
  vi.stubGlobal("innerWidth", 1600);
  fireEvent.resize(window);
  expect(header.querySelectorAll('[role="combobox"]')).toHaveLength(4);
  expect(screen.queryByRole("group", { name: "Shopfilter" })).toBeNull();
});
