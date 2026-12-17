// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { draftOf, type EditorSnapshot } from "./editor";
import OperatorEditor from "./OperatorEditor";

const base = "/api/v1/operator/2";
const ticket = "a".repeat(64);
const token = "b".repeat(64);
const shop: EditorSnapshot = {
  headquarters: null,
  ogImage: null,
  id: 2,
  slug: "example",
  name: "Sample",
  url: "https://shop.test",
  contactEmail: null,
  contactPending: true,
  categoryIds: [5],
  region: ["AT"],
  shipping: "Paket",
  paymentMethods: [],
  socialMedia: [],
  description: "",
  brandsOrProducts: [],
  logo: null,
  revision: "c".repeat(64),
};
const ok = (data: unknown) => Response.json({ data });
const denied = () =>
  Response.json(
    { error: { code: "EXPIRED", message: "Abgelaufen", errorId: "test" } },
    { status: 401 },
  );
function launch(...responses: Response[]) {
  history.replaceState(null, "", "/edit-shop/2#editorial=" + ticket);
  const mock = vi.fn<typeof fetch>();
  for (const response of responses) mock.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", mock);
  render(
    <StrictMode>
      <OperatorEditor id={2} />
    </StrictMode>,
  );
  expect(location.hash).toBe("");
  return mock;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});
function noOperator() {
  expect(screen.queryByText("Code anfordern")).toBeNull();
  expect(screen.queryByText("E-Mail-Adresse bestätigen")).toBeNull();
  expect(screen.queryByText("Erneut laden")).toBeNull();
}
it("exchanges once, edits, previews and ends only the editorial session", async () => {
  const logo = "https://shop.test/logo.jpg";
  const mock = launch(
    ok({ token }),
    ok(shop),
    ok([]),
    ok({ logo: "data:image/webp;base64,AAAA" }),
    ok({ ...shop, logo: "data:image/webp;base64,AAAA" }),
    ok({ ok: true }),
  );
  expect(mock).toHaveBeenCalledWith(
    base + "/editorial",
    expect.objectContaining({
      method: "POST",
      credentials: "omit",
      body: JSON.stringify({ ticket }),
    }),
  );
  await screen.findByText("Redaktionsmodus");
  expect((screen.getByLabelText("Kontakt-E-Mail") as HTMLInputElement).disabled).toBe(true);
  expect(screen.queryByText("Bestätigung ausstehend")).toBeNull();
  expect(screen.queryByText("Eintrag löschen")).toBeNull();
  expect(screen.getByRole("button", { name: "Shopdaten herunterladen (ZIP)" })).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Direkte HTTPS-Bildadresse"), { target: { value: logo } });
  fireEvent.click(screen.getByText("Logo-Vorschau laden"));
  await screen.findByAltText("Logo-Vorschau");
  fireEvent.click(screen.getByText("Änderungen speichern"));
  await screen.findByText(/Änderungen sind veröffentlicht/);
  fireEvent.click(screen.getByText("Abmelden"));
  await screen.findByText(/Redaktionszugang beendet/);
  noOperator();
  expect(mock.mock.calls.map(([url]) => url)).toEqual([
    base + "/editorial",
    base,
    "/api/v1/categories",
    base + "/logo-preview",
    base,
    base + "/logout",
  ]);
  for (const [url, init] of mock.mock.calls) {
    expect(init?.credentials).toBe("omit");
    expect(new Headers(init?.headers).get("Authorization")).toBe(
      url === base + "/editorial" || url === "/api/v1/categories" ? null : "Bearer " + token,
    );
  }
  expect(JSON.parse(String(mock.mock.calls[4][1]?.body))).toEqual({
    revision: shop.revision,
    logo,
  });
  expect(screen.queryByDisplayValue(shop.name)).toBeNull();
  for (const secret of [ticket, token]) {
    expect(JSON.stringify([history.state, sessionStorage, localStorage])).not.toContain(secret);
  }
});
it.each(["exchange", "malformed", "read", "save", "export"])(
  "never falls back to operator access on %s failure or reload",
  async (mode) => {
    const mock = launch(
      mode === "exchange" ? denied() : ok({ token: mode === "malformed" ? "bad" : token }),
      mode === "read" ? denied() : ok(shop),
      ok([]),
      denied(),
    );
    if (mode === "export") {
      await screen.findByText("Redaktionsmodus");
      fireEvent.click(screen.getByText("Shopdaten herunterladen (ZIP)"));
      expect(mock).toHaveBeenLastCalledWith(
        base + "/export",
        expect.objectContaining({
          credentials: "omit",
          method: "POST",
          headers: expect.objectContaining({ Authorization: "Bearer " + token }),
        }),
      );
    }
    if (mode === "save") {
      fireEvent.change(await screen.findByLabelText("Shopname"), { target: { value: "Other" } });
      fireEvent.click(screen.getByText("Änderungen speichern"));
    }
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Bitte erneut im Dashboard öffnen",
    );
    noOperator();
    expect(screen.queryByLabelText("Shopname")).toBeNull();
    const count = mode === "save" || mode === "export" ? 4 : mode === "read" ? 2 : 1;
    expect(mock).toHaveBeenCalledTimes(count);
    cleanup();
    render(<OperatorEditor id={2} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Bitte erneut im Dashboard öffnen",
    );
    noOperator();
    expect(mock).toHaveBeenCalledTimes(count);
  },
);

it.each(["#editorial", "#editorial=", "#editorial=invalid"])(
  "removes %s without requesting a code or using a cookie",
  async (fragment) => {
    history.replaceState(null, "", "/edit-shop/2" + fragment);
    const mock = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", mock);
    render(<OperatorEditor id={2} />);
    await screen.findByRole("alert");
    expect(location.hash).toBe("");
    expect(mock).not.toHaveBeenCalled();
    noOperator();
  },
);

it("discards local access if logout cannot be confirmed", async () => {
  const mock = launch(ok({ token }), ok(shop), ok([]), new Response(null, { status: 503 }));
  fireEvent.click(await screen.findByText("Abmelden"));
  expect((await screen.findByRole("alert")).textContent).toContain("Abmeldung am Server");
  expect(screen.queryByLabelText("Shopname")).toBeNull();
  noOperator();
  expect(mock).toHaveBeenCalledTimes(4);
});

it("normalizes an absent contact to an empty input value", () => {
  expect(draftOf(shop).contactEmail).toBe("");
});
