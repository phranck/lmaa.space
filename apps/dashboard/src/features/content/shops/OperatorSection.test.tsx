// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { I18nProvider } from "@/context/I18nContext.tsx";
import { api } from "@/lib/api.ts";

import { OperatorSection } from "./OperatorSection.tsx";

vi.mock("@/components/ui/OverlayCard.tsx", () => ({ OverlayCard: () => null }));
vi.mock("@/lib/api.ts", () => ({ api: { post: vi.fn() } }));
vi.mock("@/lib/env.ts", () => ({ FRONTEND_URL: "https://site.test" }));
vi.mock("./OperatorNotification.tsx", () => ({ OperatorNotification: () => null }));
vi.mock("@/features/auth/AuthContext.tsx", () => ({
  useAuth: () => ({ user: { role: "admin", locale: "de" } }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function launch(blocked = false) {
  const tab = { opener: window as Window | null, location: { replace: vi.fn() }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(blocked ? null : (tab as unknown as Window));
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nProvider>
        <OperatorSection id={17} name="Alpha" latestBounce={null} />
      </I18nProvider>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText("Betreiber-Editor öffnen"));
  return tab;
}

it("reserves a tab synchronously and detaches the opener before requesting a single ticket", async () => {
  const ticket = "a".repeat(64);
  vi.mocked(api.post).mockResolvedValueOnce({ ticket });
  const tab = launch();
  expect(window.open).toHaveBeenCalledWith("about:blank", "_blank");
  expect(tab.opener).toBeNull();
  await waitFor(() =>
    expect(tab.location.replace).toHaveBeenCalledWith(
      "https://site.test/edit-shop/17#editorial=" + ticket,
    ),
  );
  expect(api.post).toHaveBeenCalledExactlyOnceWith("/admin/shops/17/operator/editor-ticket", {});
  expect(document.body.innerHTML).not.toContain(ticket);
});
it("does not mint a ticket when the browser blocks opening the tab", async () => {
  launch(true);
  await screen.findByRole("alert");
  expect(api.post).not.toHaveBeenCalled();
});
it.each(["failed", "malformed"])("closes the reserved tab on %s ticket requests", async (mode) => {
  if (mode === "failed") vi.mocked(api.post).mockRejectedValueOnce(new Error("denied"));
  else vi.mocked(api.post).mockResolvedValueOnce({ ticket: "bad" });
  const tab = launch();
  await screen.findByRole("alert");
  expect(tab.close).toHaveBeenCalledOnce();
  expect(tab.location.replace).not.toHaveBeenCalled();
});
