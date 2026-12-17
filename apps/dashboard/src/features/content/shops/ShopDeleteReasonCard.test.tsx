// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { I18nProvider } from "@/context/I18nContext.tsx";
import { api } from "@/lib/api.ts";

import { ShopDeleteReasonCard } from "./ShopDeleteReasonCard.tsx";

vi.mock("@/lib/api.ts", () => ({ api: { delete: vi.fn() } }));
vi.mock("@/features/auth/AuthContext.tsx", () => ({
  useAuth: () => ({ user: { id: 5, role: "admin", locale: "de" } }),
}));
vi.mock("@/components/ui/OverlayCard.tsx", async () => ({
  OverlayCard: (await import("@lmaa/ui")).OverlayCard,
}));
vi.mock("@/components/ui/Dialog.tsx", () => ({ dialogHeaderIconClass: "" }));
vi.mock("@lmaa/ui/markdown-editor", () => ({
  MarkdownEditor: ({ value, onChange }: { value: string; onChange: (text: string) => void }) => (
    <textarea
      aria-label="Markierung"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
function open() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const onSuccess = vi.fn();
  const onCancel = vi.fn();
  render(
    <QueryClientProvider client={client}>
      <I18nProvider>
        <ShopDeleteReasonCard
          shopId={42}
          shopName="Fixture"
          wasReported
          onCancel={onCancel}
          onSuccess={onSuccess}
        />
      </I18nProvider>
    </QueryClientProvider>,
  );
  return { invalidate, onSuccess, onCancel };
}
function select(label: string) {
  fireEvent.click(document.getElementById("shop-delete-mode")!);
  fireEvent.click(screen.getByRole("option", { name: label }));
}
it("sends separate internal notes and public reason only for permanent deletion", async () => {
  const { invalidate, onSuccess } = open();
  fireEvent.change(await screen.findByLabelText("Markierung"), {
    target: { value: "Private Markierung" },
  });
  select("Löschen");
  fireEvent.change(screen.getByLabelText(/Interne Notizen/), { target: { value: " Intern " } });
  fireEvent.change(screen.getByLabelText(/Öffentlicher Grund/), {
    target: { value: " Geschlossen " },
  });
  fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
  expect(api.delete).toHaveBeenCalledWith("/admin/shops/42", {
    mode: "delete",
    notes: "Intern",
    publicReason: "Geschlossen",
    wasReported: true,
  });
  for (const key of ["shops-admin", "shop-history", "dead-link-reports", "shop-concern-reports"])
    expect(invalidate).toHaveBeenCalledWith({ queryKey: [key] });
});
it("keeps the original mark-only workflow separate after switching modes", async () => {
  const { onSuccess } = open();
  select("Löschen");
  fireEvent.change(screen.getByLabelText(/Interne Notizen/), { target: { value: "Intern" } });
  select("Als gelöscht markieren");
  fireEvent.change(await screen.findByLabelText("Markierung"), { target: { value: " Grund " } });
  fireEvent.click(screen.getByRole("button", { name: "Als gelöscht markieren" }));
  await waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
  expect(api.delete).toHaveBeenCalledWith("/admin/shops/42", {
    mode: "mark_deleted",
    reason: "Grund",
    wasReported: true,
  });
});
it("does not submit on cancellation", () => {
  const { onCancel } = open();
  select("Löschen");
  fireEvent.click(screen.getByRole("button", { name: "Abbrechen" }));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(api.delete).not.toHaveBeenCalled();
});
it("keeps failures visible without publishing any fallback text", async () => {
  vi.mocked(api.delete).mockRejectedValueOnce(Error());
  const { onSuccess } = open();
  select("Löschen");
  fireEvent.click(screen.getByRole("button", { name: "Löschen" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(onSuccess).not.toHaveBeenCalled();
  expect(api.delete).toHaveBeenCalledWith("/admin/shops/42", { mode: "delete", wasReported: true });
});
it("does not constrain permanent deletion to the saved size of the shorter marking dialog", () => {
  const key = "shops:delete-reason-card-size";
  localStorage.setItem(key, JSON.stringify({ w: 512, h: 480 }));
  try {
    open();
    expect(screen.getByRole("dialog").style.height).toBe("480px");
    select("Löschen");
    expect(screen.getByRole("dialog").style.height).toBe("");
  } finally {
    localStorage.removeItem(key);
  }
});
it.each([/Interne Notizen/, /Öffentlicher Grund/])(
  "prevents addresses in %s until the entry is corrected",
  async (label) => {
    open();
    select("Löschen");
    const field = screen.getByLabelText(label);
    fireEvent.change(field, {
      target: { value: "Rückmeldung von test+fixture@example.invalid erhalten." },
    });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByText(/Bitte entferne die E-Mail-Adresse/)).toBeTruthy();
    const button = screen.getByRole("button", { name: "Löschen" }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "Rückmeldung erhalten." } });
    expect(button.disabled).toBe(false);
    expect(screen.queryByText(/Bitte entferne die E-Mail-Adresse/)).toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(api.delete).toHaveBeenCalledOnce());
  },
);
it("allows standalone @ and handles but rejects encoded addresses with an email-specific hint", () => {
  open();
  select("Löschen");
  const field = screen.getByLabelText(/Interne Notizen/);
  const button = screen.getByRole("button", { name: "Löschen" }) as HTMLButtonElement;
  for (const value of ["@", "@shop", "Rückmeldung von @shop erhalten."]) {
    fireEvent.change(field, { target: { value } });
    expect(button.disabled).toBe(false);
  }
  for (const value of ["fixture%40example.invalid", "fixture&#64;example.invalid"]) {
    fireEvent.change(field, { target: { value } });
    expect(button.disabled).toBe(true);
    expect(screen.getByText("Bitte entferne die E-Mail-Adresse aus diesem Feld.")).toBeTruthy();
  }
});
