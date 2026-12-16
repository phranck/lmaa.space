// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, afterEach, expect, it, vi } from "vitest";

import { api } from "@/lib/api.ts";

import { CampaignPanel, OperatorCampaign } from "./OperatorCampaign.tsx";

vi.mock("@/lib/api.ts", () => ({ api: { post: vi.fn(), get: vi.fn(), put: vi.fn() } }));
vi.mock("@/features/auth/AuthContext.tsx", () => ({
  useAuth: () => ({ user: { id: 42, role: "admin" } }),
}));
vi.mock("@/components/ui/OverlayCard.tsx", async () => ({
  OverlayCard: (await import("@lmaa/ui")).OverlayCard,
}));
let resize: ((entries: unknown[]) => void) | undefined;
beforeEach(() => {
  resize = undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(fn: typeof resize) {
        resize = fn;
      }
      observe() {}
      disconnect() {}
    },
  );
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const templates = [
  {
    id: 1,
    isDefault: true,
    isSystemTemplate: true,
    name: "Standardtext",
    revision: "a",
    issues: [],
  },
  {
    id: 2,
    isDefault: false,
    isSystemTemplate: true,
    name: "Systemkopie",
    revision: "b",
    issues: [],
  },
  {
    id: 3,
    isDefault: false,
    isSystemTemplate: false,
    name: "Code",
    revision: "c",
    issues: [
      { code: "missing_link" },
      { code: "unsupported_placeholders", field: "subject", placeholders: ["{{code}}"] },
    ],
  },
];
const shops = [1, 2, 3].map((id) => ({ id, name: "Shop " + id, state: "pending", at: null }));
function panel(
  saved: string | null = null,
  choices = templates,
  mode: "live" | "preview" = "live",
) {
  vi.mocked(api.get).mockImplementation(async (path) =>
    path.endsWith("/templates") ? { saved, templates: choices } : shops,
  );
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <CampaignPanel mode={mode} close={vi.fn()} />
    </QueryClientProvider>,
  );
}
function choose(name: RegExp) {
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(screen.getByRole("option", { name }));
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
  panel("2");
  fireEvent.change(await screen.findByRole("spinbutton"), { target: { value: "2" } });
  expect(screen.queryByText(/Shop 3/)).toBeNull();
  expect(api.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Stapel senden"));
  fireEvent.click(screen.getByText("Pausieren"));
  resolve();
  const resume = await screen.findByText("Fortsetzen");
  expect((screen.getByRole("combobox") as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("combobox").textContent).toContain("Systemkopie");
  fireEvent.click(resume);
  await screen.findByText(/2 von 2 bearbeitet/);
  expect(vi.mocked(api.post).mock.calls).toEqual(
    [1, 2].map((id) => [
      "/admin/operator-campaign/" + id + "?mode=live",
      { action: "invite", templateId: 2, revision: "b" },
    ]),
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
  await waitFor(() => expect(api.get).toHaveBeenCalledTimes(3));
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
    .mockImplementation(async (path) =>
      path.endsWith("/templates")
        ? { saved: null, templates }
        : [
            ...[1, 2, 3].map((id) => ({ id, name: "Shop " + id, state: "pending", at: null })),
            { id: 4, name: "Unknown", state: "unknown", at: "2026-01-01T00:00:00Z" },
            { id: 5, name: "Failed", state: "failed", at: "2026-01-01T00:00:00Z" },
          ],
    );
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
it("persists both dimensions and only the last valid batch size", async () => {
  const view = panel();
  const input = await screen.findByRole("spinbutton");
  for (const value of ["100", "101", "0", "3.4", ""])
    fireEvent.change(input, { target: { value } });
  const card = screen.getByRole("dialog");
  const corner = card.lastElementChild!;
  Object.assign(corner, { setPointerCapture: vi.fn(), releasePointerCapture: vi.fn() });
  vi.spyOn(card, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 780, 620));
  vi.stubGlobal("PointerEvent", MouseEvent);
  fireEvent.pointerDown(corner, { clientX: 0, clientY: 0 });
  fireEvent.pointerMove(corner, { clientX: 45, clientY: 35 });
  fireEvent.pointerUp(corner);
  resize?.([{ borderBoxSize: [{ inlineSize: 870, blockSize: 690 }] }]);
  resize?.([{ borderBoxSize: [{ inlineSize: 354, blockSize: 600 }] }]);
  view.unmount();
  panel();
  expect(((await screen.findByRole("spinbutton")) as HTMLInputElement).value).toBe("100");
  const dialog = screen.getByRole("dialog");
  expect(dialog.style.width).toBe("870px");
  expect(dialog.style.height).toBe("690px");
  expect(dialog.style.maxHeight).toContain("100dvh");
  expect(api.post).not.toHaveBeenCalled();
});
it("saves a compatible system copy in preview with no default and explains rejected choices", async () => {
  vi.mocked(api.put).mockResolvedValue({ saved: "2" });
  const first = panel(null, templates.slice(1), "preview");
  await screen.findByText(/Kampagnenvorlage fehlt/);
  choose(/Code/);
  expect(screen.getByText(/Betreff.*code/)).toBeTruthy();
  expect(screen.getByText(/Editor fehlt/)).toBeTruthy();
  expect(api.put).not.toHaveBeenCalled();
  choose(/Systemkopie/);
  await screen.findByText(/Kampagnenvorlage gespeichert/);
  expect(api.put).toHaveBeenCalledExactlyOnceWith(
    "/admin/operator-campaign/templates?mode=preview",
    { templateId: 2, revision: "b" },
  );
  expect(screen.getByRole("combobox").textContent).toContain("Systemkopie");
  first.unmount();
  panel("2", templates.slice(1), "preview");
  await screen.findByText(/Systemkopie/);
  expect(api.put).toHaveBeenCalledTimes(1);
  expect(api.post).not.toHaveBeenCalled();
});
it("blocks stale selections and never silently falls back to the default", async () => {
  panel("404");
  await screen.findByText(/Kampagnenvorlage fehlt/);
  expect((screen.getByText("Stapel senden") as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole("combobox").textContent).not.toContain("Standardtext");
  vi.mocked(api.put).mockRejectedValue(new Error("conflict"));
  choose(/Systemkopie/);
  await screen.findByText(/nicht gespeichert werden/);
  expect((screen.getByText("Stapel senden") as HTMLButtonElement).disabled).toBe(true);
  expect(api.post).not.toHaveBeenCalled();
});
it("pins the displayed automatic default by ID when explicitly selected", async () => {
  vi.mocked(api.put).mockResolvedValue({ saved: "1" });
  panel(null, templates, "preview");
  await screen.findByText(/Standardtext/);
  expect(api.put).not.toHaveBeenCalled();
  choose(/Standardtext/);
  await waitFor(() =>
    expect(api.put).toHaveBeenCalledExactlyOnceWith(
      "/admin/operator-campaign/templates?mode=preview",
      { templateId: 1, revision: "a" },
    ),
  );
  expect(api.post).not.toHaveBeenCalled();
});
