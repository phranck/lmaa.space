// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { api } from "@/lib/api.ts";

import { CampaignPanel, OperatorCampaign } from "./OperatorCampaign.tsx";

vi.mock("@/components/ui/DashboardButton.tsx", () => ({ DashboardButton: "button" }));
vi.mock("@/components/ui/DashboardControls.tsx", () => ({ DashboardInput: "input" }));
vi.mock("@/lib/api.ts", () => ({ api: { post: vi.fn(), get: vi.fn() } }));
vi.mock("@/components/ui/OverlayCard.tsx", () => {
  const section = ({ children }: { children: React.ReactNode }) => <section>{children}</section>;
  return {
    OverlayCard: Object.assign(section, { Header: section, Body: section, Footer: section }),
  };
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
function panel() {
  vi.mocked(api.get).mockResolvedValue(
    [1, 2, 3].map((id) => ({ id, name: "Shop " + id, state: "pending", at: null })),
  );
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CampaignPanel mode="live" close={vi.fn()} />
    </QueryClientProvider>,
  );
}
it("reviews a bounded batch, pauses after one request, and resumes only the remainder", async () => {
  let resolve!: () => void;
  vi.mocked(api.post)
    .mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = () => done({ state: "accepted" });
        }),
    )
    .mockResolvedValue({ state: "accepted" });
  panel();
  fireEvent.change(await screen.findByRole("spinbutton"), { target: { value: "2" } });
  expect(screen.queryByText(/Shop 3/)).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Stapel senden"));
  fireEvent.click(screen.getByText("Pausieren"));
  resolve();
  fireEvent.click(await screen.findByText("Fortsetzen"));
  await screen.findByText(/2 von 2 bearbeitet/);
  expect(vi.mocked(api.post).mock.calls).toEqual(
    [1, 2].map((id) => ["/admin/operator-campaign/" + id + "?mode=live", { action: "invite" }]),
  );
});
it("never advances after unmount while a shop is in flight", async () => {
  let resolve!: () => void;
  vi.mocked(api.post).mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = () => done({ state: "accepted" });
      }),
  );
  const view = panel();
  await screen.findByRole("spinbutton");
  fireEvent.click(screen.getByText("Stapel senden"));
  view.unmount();
  resolve();
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
  expect(api.post).toHaveBeenCalledTimes(1);
});
it.each([null, "unexpected"])(
  "hides controls for an unavailable or unknown mode (%s)",
  async (mode) => {
    vi.mocked(api.get).mockResolvedValue(mode);
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <OperatorCampaign />
      </QueryClientProvider>,
    );
    await waitFor(() =>
      expect(client.getQueryState(["operator-campaign-mode"])?.status).toBe("success"),
    );
    expect(screen.queryByText("Einladungen")).toBeNull();
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.post).not.toHaveBeenCalled();
  },
);
it("lets admins browse staging batches without sending or reconciling", async () => {
  vi.mocked(api.get)
    .mockResolvedValueOnce("preview")
    .mockResolvedValue([
      ...[1, 2, 3].map((id) => ({ id, name: "Shop " + id, state: "pending", at: null })),
      { id: 4, name: "Unknown", state: "unknown", at: "2026-01-01T00:00:00Z" },
      { id: 5, name: "Failed", state: "failed", at: "2026-01-01T00:00:00Z" },
    ]);
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OperatorCampaign />
    </QueryClientProvider>,
  );
  fireEvent.click(await screen.findByText("Einladungen"));
  fireEvent.change(await screen.findByRole("spinbutton"), { target: { value: "2" } });
  expect(screen.getByText(/Lokale Vorschau/)).toBeTruthy();
  expect(screen.getByText(/Shop 1/)).toBeTruthy();
  expect(screen.queryByText(/Shop 3/)).toBeNull();
  fireEvent.click(screen.getByText("Nächster Stapel"));
  expect(screen.getByText(/Shop 3/)).toBeTruthy();
  fireEvent.click(screen.getByText("Vorheriger Stapel"));
  expect(screen.getByText(/Shop 1/)).toBeTruthy();
  fireEvent.click(screen.getByRole("checkbox"));
  expect(screen.getByText(/Failed/)).toBeTruthy();
  expect(screen.queryByText("Stapel senden")).toBeNull();
  expect(screen.queryByText("Unklaren Versand abgleichen")).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
});
