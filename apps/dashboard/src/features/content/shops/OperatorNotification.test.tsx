// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { api } from "@/lib/api.ts";

import { OperatorNotification } from "./OperatorNotification.tsx";

vi.mock("@/lib/api.ts", () => ({ api: { get: vi.fn(), post: vi.fn() } }));
vi.mock("@/context/I18nContext.tsx", () => ({ useI18n: () => ({ locale: "de" }) }));
vi.mock("@/components/ui/OverlayCard.tsx", async () => ({
  OverlayCard: (await import("@lmaa/ui")).OverlayCard,
}));
vi.mock("@/features/auth/AuthContext.tsx", () => ({
  useAuth: () => ({ user: { role: "admin" } }),
}));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const review = {
  name: "Saved shop",
  recipient: "saved@example.invalid",
  saved: "2",
  mode: "live",
  state: "pending",
  repeat: false,
  templates: [
    { id: 1, name: "Standardtext", isDefault: true, issues: [], confirmation: "one" },
    { id: 2, name: "Freigabe", issues: [], confirmation: "two" },
    {
      id: 3,
      name: "Code",
      issues: [
        { code: "missing_link" },
        { code: "unsupported_placeholders", field: "subject", placeholders: ["{{code}}"] },
      ],
      confirmation: null,
    },
    { id: 4, name: "Systemkopie", isSystemTemplate: true, issues: [], confirmation: "four" },
  ],
};
async function open(overrides: Partial<typeof review> = {}, client = new QueryClient()) {
  vi.mocked(api.get).mockResolvedValue({ ...review, ...overrides });
  const submit = vi.fn((e) => e.preventDefault());
  render(
    <QueryClientProvider client={client}>
      <form onSubmit={submit}>
        <input aria-label="Kontakt" defaultValue="draft@example.invalid" />
        <OperatorNotification id={42} />
      </form>
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByText("Benachrichtigen"));
  await screen.findByText("Saved shop");
  expect(screen.getByRole("dialog").textContent).toContain("saved@example.invalid");
  expect(screen.getByRole("dialog").textContent).not.toContain("draft@example.invalid");
  return submit;
}
function choose(name: RegExp) {
  fireEvent.click(screen.getByRole("combobox"));
  fireEvent.click(screen.getByRole("option", { name }));
}
it("keeps the draft on cancel, resets the template and confirms exactly once", async () => {
  const submit = await open();
  expect(screen.getByRole("combobox").textContent).toBe("Freigabe");
  choose(/Code/);
  expect(screen.getByRole("status").textContent).toMatch(/fehlt.*Betreff.*{{code}}/);
  fireEvent.click(screen.getByText("Jetzt senden"));
  fireEvent.click(screen.getByText("Abbrechen"));
  expect(api.post).not.toHaveBeenCalled();
  expect(screen.queryByRole("dialog")).toBeNull();
  fireEvent.click(screen.getByText("Benachrichtigen"));
  expect((await screen.findByRole("combobox")).textContent).toBe("Freigabe");
  choose(/Systemkopie/);
  vi.mocked(api.post).mockResolvedValue({ state: "accepted" });
  const send = screen.getByText("Jetzt senden");
  fireEvent.click(send);
  fireEvent.click(send);
  await screen.findByText(/Zustellung ist nicht bestätigt/);
  expect(api.post).toHaveBeenCalledExactlyOnceWith("/admin/shops/42/operator/notify", {
    templateId: 4,
    confirmation: "four",
  });
  expect(submit).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox") as HTMLInputElement).value).toBe("draft@example.invalid");
});
it.each([{ mode: "preview" }, { state: "unknown" }, { state: "sending" }])(
  "locks %j",
  async (setup) => {
    await open(setup);
    expect(
      (screen.getByRole("button", { name: "Jetzt senden" }) as HTMLButtonElement).disabled,
    ).toBe(true);
  },
);
it("warns before repeating and shows an uncertain result without retry", async () => {
  await open({ repeat: true, state: "accepted" });
  expect(screen.getByText(/frühere Nachricht/)).toBeTruthy();
  vi.mocked(api.post).mockResolvedValue({ state: "unknown" });
  fireEvent.click(screen.getByText("Erneut senden"));
  await screen.findByText(/Versandstatus unklar/);
  expect(screen.queryByText("Erneut senden")).toBeNull();
  expect(api.post).toHaveBeenCalledOnce();
});
it("keeps keyboard focus on enabled dialog targets during and after dispatch", async () => {
  await open();
  let resolve!: (value: unknown) => void;
  vi.mocked(api.post).mockReturnValue(
    new Promise((done) => {
      resolve = done;
    }),
  );
  fireEvent.click(screen.getByText("Jetzt senden"));
  await screen.findByText(/wird gesendet/);
  const status = screen.getByRole("status");
  expect(document.activeElement).toBe(status);
  expect(fireEvent.keyDown(status, { key: "Tab" })).toBe(false);
  expect(document.activeElement).toBe(status);
  resolve({ state: "failed" });
  await screen.findByText("Versand fehlgeschlagen.");
  const close = screen.getByRole("button", { name: "Schließen" });
  expect(document.activeElement).toBe(close);
  expect(fireEvent.keyDown(close, { key: "Tab", shiftKey: true })).toBe(false);
  expect(document.activeElement).toBe(close);
});
it("requires a separate decision and confirmation for the reviewed mail", async () => {
  const reconcile = { mailId: 13, at: "2026-01-01T10:00:00Z" };
  await open({ state: "unknown", ...{ reconcile } });
  expect(screen.getByText(/Mail-ID 13/)).toBeTruthy();
  fireEvent.click(screen.getByText("Abgelehnt"));
  expect(api.post).not.toHaveBeenCalled();
  vi.mocked(api.post).mockResolvedValue({ state: "reconciled" });
  fireEvent.click(screen.getByText("Abgleich bestätigen"));
  await screen.findByText(/Versandstatus abgeglichen/);
  expect(api.post).toHaveBeenCalledExactlyOnceWith("/admin/shops/42/operator/notify", {
    action: "reconcile",
    ...reconcile,
    confirmed: "failed",
  });
});

it.each(["accepted", "reconciled"])(
  "invalidates the corrected shop list after %s",
  async (state) => {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });
    const list = ["shops-admin", "public", "corrected", 7, "admin"];
    const campaign = ["operator-campaign", "live", "corrected"];
    client.setQueryData(list, state === "accepted" ? [{ id: 42 }] : []);
    client.setQueryData(campaign, []);
    vi.mocked(api.post).mockResolvedValue({ state });
    if (state === "accepted") {
      await open({ repeat: true, state: "accepted" }, client);
      fireEvent.click(screen.getByText("Erneut senden"));
    } else {
      const reconcile = { mailId: 13, at: "2026-01-01T10:00:00Z" };
      await open({ state: "unknown", ...{ reconcile } }, client);
      fireEvent.click(screen.getByText("Abgelehnt"));
      fireEvent.click(screen.getByText("Abgleich bestätigen"));
    }
    await screen.findByText("Schließen");
    expect(client.getQueryState(campaign)?.isInvalidated).toBe(true);
    expect(client.getQueryState(list)?.isInvalidated).toBe(true);
  },
);
