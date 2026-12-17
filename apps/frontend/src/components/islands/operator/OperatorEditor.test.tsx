// @vitest-environment jsdom
import { readFileSync } from "node:fs";

import { EditorView } from "@codemirror/view";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeAll, expect, it, vi } from "vitest";

import {
  CountryCodeSelect,
  createDefaultCountryCodeOptions,
  MarkdownEditor,
  PAYMENT_METHODS,
  createDefaultRegionOptions,
} from "@lmaa/ui";

import { draftOf, payload, readLogo, type Snapshot } from "./editor";
import OperatorEditor from "./OperatorEditor";

const shop: Snapshot = {
  id: 2,
  slug: "beispiel",
  revision: "a".repeat(64),
  name: "Testshop",
  url: "https://shop.test",
  contactEmail: "info@shop.test",
  contactPending: false,
  categoryIds: [5],
  headquarters: {
    street: "Testweg 1",
    postalCode: "1010",
    city: "Wien",
    state: null,
    countryCode: "AT",
  },
  region: ["AT"],
  shipping: "Paket",
  paymentMethods: ["paypal"],
  socialMedia: [{ platform: "website", url: "https://example.test" }],
  description: "Text",
  brandsOrProducts: ["A", "B"],
  logo: "data:image/webp;base64,AAAA",
  ogImage: "/default.jpg",
};
const success = (data: unknown = { ok: true }) => Response.json({ data });
const categories = () => success([{ id: 5, name: "Bücher" }]);
const failure = (status: number, code = "ACCESS_EXPIRED") =>
  Response.json({ error: { code, message: "Fehler", errorId: "test-id" } }, { status });
const base = "/api/v1/operator/2";
function setup(...responses: Response[]) {
  const mock = vi.fn<typeof fetch>();
  for (const response of responses) mock.mockResolvedValueOnce(response);
  vi.stubGlobal("fetch", mock);
  render(<OperatorEditor id={2} />);
  return mock;
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  history.replaceState(null, "", "/");
});
const click = async (label: string) => fireEvent.click(await screen.findByText(label));
async function verify() {
  fireEvent.change(await screen.findByLabelText("Achtstelliger Einmalcode"), {
    target: { value: "01234567" },
  });
  await click("Code prüfen");
}
it("renders no editor data until authorized and supports resend, verify and logout", async () => {
  expect(renderToString(<OperatorEditor id={2} />)).not.toContain("Shopname");
  const mock = setup(
    failure(401),
    success(),
    success(),
    success(),
    success(shop),
    categories(),
    success(),
  );
  const loginNotice = await screen.findByText(/Um deinen Shop zu bearbeiten/);
  expect(loginNotice.parentElement?.style.borderRadius).toBe("var(--radius-card)");
  await click("Code anfordern");
  await click("Code erneut senden");
  expect(screen.queryByLabelText("Shopname")).toBeNull();
  await verify();
  await screen.findByDisplayValue(shop.name);
  await click("Abmelden");
  await screen.findByText("Du bist abgemeldet.");
  expect(screen.queryByDisplayValue(shop.contactEmail)).toBeNull();
  expect(mock.mock.calls.map(([url]) => url)).toEqual([
    base,
    base + "/request",
    base + "/request",
    base + "/verify",
    base,
    "/api/v1/categories",
    base + "/logout",
  ]);
  expect(mock.mock.calls[3][1]?.body).toBe('{"code":"01234567"}');
});
it("pairs the public shop link with an equally styled logout button and protects unsaved edits", async () => {
  const mock = setup(success(shop), categories());
  const link = await screen.findByRole("link", { name: "Öffentlichen Eintrag ansehen" });
  const logout = screen.getByRole("button", { name: "Abmelden" });
  expect(link.getAttribute("href")).toBe("/shop/beispiel");
  expect(link.getAttribute("target")).toBe("_blank");
  expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  expect(link.nextElementSibling).toBe(logout);
  expect(link.previousElementSibling).toBe(screen.getByRole("button", { name: downloadLabel }));
  expect(link.parentElement?.className).not.toContain("justify-between");
  expect(logout.classList.contains("min-[440px]:ml-auto")).toBe(true);
  expect(logout.getAttribute("type")).toBe("button");
  for (const action of [link, logout]) {
    expect(action.classList.contains("border")).toBe(true);
    expect(action.className).toContain("--ds-btn-neutral-border");
    expect(action.className).toContain("--ds-focus-ring");
    expect(action.className).toContain("--ds-control-h-field-large");
  }
  const confirm = vi.fn(() => false);
  vi.stubGlobal("confirm", confirm);
  fireEvent.change(screen.getByLabelText("Shopname"), { target: { value: "Entwurf" } });
  fireEvent.click(logout);
  expect(confirm).toHaveBeenCalledOnce();
  expect(screen.getByDisplayValue("Entwurf")).toBeTruthy();
  expect(mock).toHaveBeenCalledTimes(2);
});
it("consumes the fragment only on explicit confirmation", async () => {
  const token = "b".repeat(64);
  history.replaceState(null, "", "/edit-shop/2#" + token);
  const mock = setup(success());
  expect(location.hash).toBe("");
  expect(mock).not.toHaveBeenCalled();
  await click("E-Mail-Adresse bestätigen");
  await screen.findByText(/ist bestätigt/);
  expect(mock).toHaveBeenCalledWith(
    base + "/confirm",
    expect.objectContaining({ method: "POST", body: JSON.stringify({ token }) }),
  );
});
it("retains edits across geocoding failure, revision conflict and expired access", async () => {
  const fresh = { ...shop, revision: "c".repeat(64), name: "Neu" };
  const mock = setup(
    success(shop),
    categories(),
    failure(422, "GEOCODING_FAILED"),
    failure(409, "OPERATOR_STALE"),
    success(fresh),
    categories(),
    failure(401),
    success(),
    success(),
    success(fresh),
    categories(),
    success({ ...fresh, contactPending: true }),
  );
  fireEvent.change(await screen.findByLabelText("Kontakt-E-Mail"), {
    target: { value: "neu@shop.test" },
  });
  await click("Änderungen speichern");
  await screen.findByText(/test-id/);
  await click("Änderungen speichern");
  await click("Aktuellen Stand mit eigenen Eingaben laden");
  await screen.findByDisplayValue("Neu");
  await click("Änderungen speichern");
  await screen.findByText(/Zugang ist abgelaufen/);
  expect(screen.queryByDisplayValue("neu@shop.test")).toBeNull();
  await click("Code anfordern");
  await verify();
  await screen.findByDisplayValue("neu@shop.test");
  await click("Änderungen speichern");
  await screen.findByText(/Bitte bestätige/);
  expect(mock.mock.calls.at(-1)?.[1]?.body).toEqual(
    JSON.stringify({ revision: fresh.revision, contactEmail: "neu@shop.test" }),
  );
});
it("prefills all editable fields and restores the original image on removal", async () => {
  const mock = setup(success(shop), categories(), success({ ...shop, logo: null }));
  for (const value of [
    shop.name,
    shop.url,
    shop.contactEmail,
    "Testweg 1",
    "1010",
    "Wien",
    "Paket",
    "https://example.test",
    /A\s+B/,
  ])
    await screen.findByDisplayValue(value);
  const description = await screen.findByRole("textbox", { name: "Beschreibung (Markdown)" });
  expect(EditorView.findFromDOM(description)?.state.doc.toString()).toBe(shop.description);
  expect(screen.getByText("Bücher")).toBeTruthy();
  expect(screen.getByRole("combobox", { name: "Land" }).textContent).toContain("🇦🇹ATÖsterreich");
  for (const label of ["PayPal", "Österreich"])
    expect(screen.getByRole("button", { name: label, pressed: true })).toBeTruthy();
  await click("Logo entfernen und Standardbild verwenden");
  expect(screen.getByAltText("Standardbild des Shops").getAttribute("src")).toBe(shop.ogImage);
  await click("Änderungen speichern");
  await waitFor(() =>
    expect(mock.mock.calls[2][1]?.body).toEqual(
      JSON.stringify({ revision: shop.revision, logo: null }),
    ),
  );
  await screen.findByText(/Änderungen sind veröffentlicht/);
});
it("chooses a country by keyboard, retains the rest of the address and saves just its code", async () => {
  const headquarters = { ...shop.headquarters!, countryCode: "FI" };
  const mock = setup(success(shop), categories(), success({ ...shop, headquarters }));
  const trigger = await screen.findByRole("combobox", { name: "Land" });
  trigger.focus();
  const key = (key: string) => fireEvent.keyDown(trigger, { key });
  key("ArrowDown");
  const list = screen.getByRole("listbox", { name: "Land" });
  expect(trigger.classList.contains("!transition-none")).toBe(true);
  expect(trigger.closest("section")?.contains(list)).toBe(false);
  const selected = list.querySelector('[aria-selected="true"]')!;
  expect(selected.className).toContain("--ds-accent-tint");
  expect(selected.children).toHaveLength(1);
  expect(list.querySelector("svg, input, [role=checkbox]")).toBeNull();
  expect(
    Array.from(list.querySelectorAll('[role="option"]')).every((row) =>
      row.classList.contains("!transition-none"),
    ),
  ).toBe(true);
  expect(list.querySelectorAll('[role="option"]')).toHaveLength(49);
  expect(within(list).getByText("Deutschland").parentElement?.textContent).toContain(
    "🇩🇪DEDeutschland",
  );
  expect(within(list).queryByText("Japan")).toBeNull();
  key("ArrowDown");
  key("Escape");
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(trigger.textContent).toContain("ATÖsterreich");
  fireEvent.click(trigger);
  key("f");
  key("i");
  key("Enter");
  expect(trigger.textContent).toContain("🇫🇮FIFinnland");
  expect(document.activeElement).toBe(trigger);
  await click("Änderungen speichern");
  await screen.findByText(/Änderungen sind veröffentlicht/);
  expect(JSON.parse(String(mock.mock.calls[2][1]?.body))).toEqual({
    revision: shop.revision,
    headquarters: { ...headquarters, state: "" },
  });
});
it("starts without a country for missing headquarters and allows resetting a selection", async () => {
  const mock = setup(success({ ...shop, headquarters: null }), categories());
  const trigger = await screen.findByRole("combobox", { name: "Land" });
  expect(trigger.textContent).toBe("Land wählen");
  fireEvent.click(trigger);
  expect(
    screen.getByText("Keine Auswahl").closest('[role="option"]')?.getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.click(within(screen.getByRole("listbox")).getByText("Vereinigtes Königreich"));
  expect(trigger.textContent).toContain("🇬🇧GBVereinigtes Königreich");
  fireEvent.click(trigger);
  fireEvent.click(screen.getByText("Keine Auswahl"));
  expect(trigger.textContent).toBe("Land wählen");
  expect(
    screen.getByRole("button", { name: "Änderungen speichern" }).hasAttribute("disabled"),
  ).toBe(true);
  expect(mock).toHaveBeenCalledTimes(2);
});
it("wraps long country names and dismisses keyboard navigation on Tab without applying it", async () => {
  setup(
    success({ ...shop, headquarters: { ...shop.headquarters, countryCode: "GB" } }),
    categories(),
  );
  const trigger = await screen.findByRole("combobox", { name: "Land" });
  const name = new Intl.DisplayNames("de", { type: "region" }).of("GB")!;
  expect(
    within(trigger).getByText(name).parentElement?.classList.contains("whitespace-normal"),
  ).toBe(true);
  fireEvent.click(trigger);
  const list = screen.getByRole("listbox");
  expect(within(list).getByText(name).parentElement?.classList.contains("whitespace-normal")).toBe(
    true,
  );
  fireEvent.keyDown(trigger, { key: "Home" });
  expect(trigger.getAttribute("aria-activedescendant")).toBe(
    list.getAttribute("aria-activedescendant"),
  );
  fireEvent.keyDown(trigger, { key: "Tab" });
  expect(screen.queryByRole("listbox")).toBeNull();
  expect(trigger.textContent).toContain(name);
});
it("preserves an unrecognised stored country while editing unrelated fields", async () => {
  const legacy = { ...shop, headquarters: { ...shop.headquarters!, countryCode: "ZZ" } };
  const mock = setup(success(legacy), categories(), success({ ...legacy, name: "Neu" }));
  const trigger = await screen.findByRole("combobox", { name: "Land" });
  expect(trigger.textContent).toContain("ZZ");
  fireEvent.click(trigger);
  const clear = screen.getByText("Keine Auswahl").closest('[role="option"]')!;
  expect(clear.getAttribute("aria-selected")).toBe("false");
  expect(clear.className).toContain("hover:bg-[var(--ds-control-hover-bg)]");
  fireEvent.keyDown(trigger, { key: "Escape" });
  fireEvent.change(screen.getByLabelText("Shopname"), { target: { value: "Neu" } });
  await click("Änderungen speichern");
  await screen.findByText(/Änderungen sind veröffentlicht/);
  expect(JSON.parse(String(mock.mock.calls[2][1]?.body))).toEqual({
    revision: shop.revision,
    name: "Neu",
  });
});
it("keeps country typeahead out of the compact dashboard selector", () => {
  const onChange = vi.fn();
  render(
    <CountryCodeSelect
      value="AT"
      options={createDefaultCountryCodeOptions()}
      label="Ländercode"
      placeholder="z.B. DE"
      onChange={onChange}
    />,
  );
  const trigger = screen.getByRole("combobox");
  const typeCode = () => {
    fireEvent.keyDown(trigger, { key: "t" });
    fireEvent.keyDown(trigger, { key: "r" });
  };
  typeCode();
  expect(trigger.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(trigger);
  const active = trigger.getAttribute("aria-activedescendant");
  typeCode();
  expect(trigger.getAttribute("aria-activedescendant")).toBe(active);
  expect(onChange).not.toHaveBeenCalled();
});
it("sends only edited fields, including empty values and new logo sources", async () => {
  const draft = draftOf(shop);
  const cleared = {
    categoryIds: [],
    region: [],
    paymentMethods: [],
    socialMedia: [],
    shipping: "",
    description: "",
    logo: null,
  };
  expect(payload(shop, { ...draft, ...cleared, brandsOrProducts: "" })).toEqual({
    ...cleared,
    revision: shop.revision,
    brandsOrProducts: [],
  });
  expect(payload(shop, { ...draft, logo: "https://shop.test/logo.png" })).toEqual({
    revision: shop.revision,
    logo: "https://shop.test/logo.png",
  });
  expect(() => payload(shop, { ...draft, url: "javascript:alert(1)" })).toThrow(/HTTPS/);
  expect(() =>
    payload(shop, { ...draft, headquarters: { ...draft.headquarters, street: "Weg" } }),
  ).toThrow(/Hausnummer/);
  expect(await readLogo(new File(["abc"], "logo.png", { type: "image/png" }))).toBe(
    "data:image/png;base64,YWJj",
  );
  await expect(
    readLogo(new File([new Uint8Array(5242881)], "logo.png", { type: "image/png" })),
  ).rejects.toThrow(/5 MiB/);
});
it("submits all edited values without metadata and renders the saved response", async () => {
  const changed: Snapshot = {
    ...shop,
    name: "Neuer Name",
    url: "https://other.test",
    contactEmail: "new@shop.test",
    headquarters: {
      street: "Teststraße 3",
      postalCode: "4020",
      city: "Linz",
      state: "Oberösterreich",
      countryCode: "AT",
    },
    categoryIds: [6],
    region: ["DE"],
    shipping: "Versand",
    paymentMethods: ["visa"],
    socialMedia: [{ platform: "website", url: "https://other.test" }],
    description: "Produkttexte",
    brandsOrProducts: ["C", "D"],
    logo: "https://other.test/logo.png",
  };
  const {
    id: _id,
    slug: _slug,
    ogImage: _ogImage,
    contactPending: _pending,
    ...expected
  } = changed;
  expect(payload(shop, draftOf(changed))).toEqual(expected);
  const mock = setup(
    success(shop),
    categories(),
    success({ ...changed, contactEmail: shop.contactEmail, contactPending: true }),
  );
  fireEvent.change(await screen.findByLabelText("Shopname"), { target: { value: changed.name } });
  fireEvent.change(screen.getByLabelText("Kontakt-E-Mail"), {
    target: { value: changed.contactEmail },
  });
  await click("Änderungen speichern");
  await screen.findByText(/Bitte bestätige/);
  expect(mock.mock.calls[2][1]?.body).toBe(
    JSON.stringify({
      revision: shop.revision,
      name: changed.name,
      contactEmail: changed.contactEmail,
    }),
  );
  expect(screen.getByDisplayValue(shop.contactEmail)).toBeTruthy();
  expect(screen.getByDisplayValue("Linz")).toBeTruthy();
});
it("keeps a failed confirmation address available to retry after other edits commit", async () => {
  setup(
    success(shop),
    categories(),
    success({
      ...shop,
      contactPending: false,
      contactError: {
        message: "Versand fehlgeschlagen",
        errorId: "test",
        code: "OPERATOR_MAIL_FAILED",
      },
    }),
  );
  fireEvent.change(await screen.findByLabelText("Kontakt-E-Mail"), {
    target: { value: "new@shop.test" },
  });
  await click("Änderungen speichern");
  await screen.findByText(/Versand fehlgeschlagen/);
  expect(screen.getByDisplayValue("new@shop.test")).toBeTruthy();
});
it("keeps the logo controls together beside a rounded, intrinsic-size preview", async () => {
  const mock = setup(success({ ...shop, ogImage: null }), categories());
  const image = await screen.findByAltText("Eigenes Logo");
  expect(image.classList.contains("w-auto")).toBe(true);
  expect(image.classList.contains("h-auto")).toBe(true);
  expect(image.classList.contains("rounded-control")).toBe(true);
  expect(image.classList.contains("max-w-24")).toBe(true);
  expect(image.classList.contains("max-h-24")).toBe(true);
  expect(image.className).not.toMatch(/\b(border|ring|shadow|bg|p)-?/);
  const row = image.parentElement!;
  expect(row.classList.contains("flex-wrap")).toBe(true);
  const controls = image.nextElementSibling!;
  expect(controls.contains(screen.getByLabelText("Direkte HTTPS-Bildadresse"))).toBe(true);
  expect(controls.contains(screen.getByLabelText(/Oder Bild hochladen/))).toBe(true);
  const remove = screen.getByText("Logo entfernen und Standardbild verwenden");
  expect(controls.contains(remove)).toBe(true);
  fireEvent.click(remove);
  expect(row.children).toHaveLength(1);
  expect(row.firstElementChild).toBe(controls);
  expect(controls.classList.contains("grow")).toBe(true);
  expect(mock.mock.calls).toHaveLength(2);
});
it("previews URL logos only through the protected route and invalidates a changed source", async () => {
  const source = "https://shop.test/mark.png";
  const logo = "data:image/webp;base64,BBBB";
  const mock = setup(success(shop), categories(), success({ logo }));
  const field = await screen.findByLabelText("Direkte HTTPS-Bildadresse");
  fireEvent.change(field, { target: { value: source } });
  expect(document.querySelector("img[src^='https:']")).toBeNull();
  expect((screen.getByText("Änderungen speichern") as HTMLButtonElement).disabled).toBe(true);
  await click("Logo-Vorschau laden");
  expect((await screen.findByAltText("Logo-Vorschau")).getAttribute("src")).toBe(logo);
  expect(mock.mock.calls.map(([url]) => url)).toEqual([
    base,
    "/api/v1/categories",
    base + "/logo-preview",
  ]);
  expect(mock.mock.calls[2][1]).toMatchObject({
    method: "POST",
    body: JSON.stringify({ source }),
    credentials: "same-origin",
  });
  expect((screen.getByText("Änderungen speichern") as HTMLButtonElement).disabled).toBe(false);
  fireEvent.change(field, { target: { value: source + "2" } });
  expect(screen.queryByAltText("Logo-Vorschau")).toBeNull();
  expect((screen.getByText("Änderungen speichern") as HTMLButtonElement).disabled).toBe(true);
});
it("rejects remote preview responses and locks the editor on preview session expiry", async () => {
  const source = "https://shop.test/mark.png";
  setup(success(shop), categories(), success({ logo: source }), failure(401));
  fireEvent.change(await screen.findByLabelText("Direkte HTTPS-Bildadresse"), {
    target: { value: source },
  });
  await click("Logo-Vorschau laden");
  await screen.findByText(/Vorschau konnte nicht geladen/);
  expect(document.querySelector("img[src^='https:']")).toBeNull();
  await click("Logo-Vorschau laden");
  await screen.findByText(/Zugang ist abgelaufen/);
  expect(screen.queryByDisplayValue(source)).toBeNull();
});
it("keeps pending confirmation from GET visible through edits and a follow-up POST", async () => {
  const pending = { ...shop, contactPending: true };
  const mock = setup(
    success(pending),
    categories(),
    success({ ...pending, name: "Neu" }),
    success({ ...shop, name: "Aktuell", contactPending: false }),
  );
  const field = await screen.findByLabelText("Shopname");
  expect(screen.queryByText(/Bitte bestätige/)).toBeTruthy();
  fireEvent.change(field, { target: { value: "Neu" } });
  expect(screen.queryByText(/Bitte bestätige/)).toBeTruthy();
  await click("Änderungen speichern");
  await screen.findByText(/Änderungen sind veröffentlicht/);
  expect(screen.queryByText(/Bitte bestätige/)).toBeTruthy();
  expect(mock.mock.calls[2][1]?.body).toBe(
    JSON.stringify({ revision: shop.revision, name: "Neu" }),
  );
  fireEvent.change(field, { target: { value: "Aktuell" } });
  await click("Änderungen speichern");
  await waitFor(() => expect(screen.queryByText(/Bitte bestätige/)).toBeNull());
});
it("shows unknown delivery separately from a pending confirmation", async () => {
  const mock = setup(
    success(shop),
    categories(),
    success({
      ...shop,
      contactPending: true,
      contactError: {
        message: "Zustellung unklar",
        code: "OPERATOR_MAIL_UNKNOWN",
        errorId: "test-unknown",
      },
    }),
    success({ ...shop, contactPending: true, name: "Neu" }),
  );
  fireEvent.change(await screen.findByLabelText("Kontakt-E-Mail"), {
    target: { value: "neu@shop.test" },
  });
  await click("Änderungen speichern");
  expect((await screen.findByRole("alert")).textContent).toContain("test-unknown");
  expect(screen.queryByText(/Bitte bestätige/)).toBeTruthy();
  expect(screen.getByDisplayValue(shop.contactEmail)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Shopname"), { target: { value: "Neu" } });
  await click("Änderungen speichern");
  await screen.findByText(/Änderungen sind veröffentlicht/);
  expect(mock.mock.calls[3][1]?.body).toBe(
    JSON.stringify({ revision: shop.revision, name: "Neu" }),
  );
});

it("keeps all section insets on the body and removes inline spacing from the offer fields", async () => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(readFileSync(import.meta.dirname + "/operator.css", "utf8"));
  const styles = (selector: string) =>
    Array.from(sheet.cssRules).find(
      (rule): rule is CSSStyleRule =>
        rule instanceof CSSStyleRule && rule.selectorText === selector,
    )!.style;
  const card = styles(".operator-editor .operator-card");
  expect(card.borderWidth).toBe("var(--card-border-width)");
  expect(card.borderStyle).toBe("solid");
  expect(card.borderColor).toBe("var(--ds-section-header-bg)");
  expect(card.backgroundColor).toBe(card.borderColor);
  expect(card.boxShadow).toBe("var(--ds-shadow-sm)");
  expect(styles(".operator-editor .operator-cards").getPropertyValue("--card-padding")).toBe(
    "10px",
  );
  expect(styles(".operator-editor").getPropertyValue("--radius-card")).toBe("18px");
  expect(styles(".operator-editor .operator-cards").getPropertyValue("--radius-card")).toBe("");
  expect(card.borderRadius).toBe("var(--radius-card)");
  expect(styles(".operator-editor .operator-header").borderRadius).toBe(
    "var(--operator-inner-radius) var(--operator-inner-radius) 0 0",
  );
  expect(styles(".operator-editor .operator-body").backgroundColor).toBe(
    "var(--ds-section-body-bg)",
  );
  const radius = styles(".operator-editor .operator-body").getPropertyValue("--radius-control");
  expect(radius.replaceAll(" ", "")).toBe("max(0px,calc(var(--radius-card)-var(--card-padding)))");
  expect(styles(".operator-editor .operator-header").getPropertyValue("padding-inline")).toBe(
    "14px",
  );
  expect(styles(".operator-editor .operator-body").padding).toBe("var(--card-padding)");
  setup(success(shop), categories());
  await screen.findByDisplayValue(shop.name);
  const notice = screen.getByText(/Beim Speichern werden deine Änderungen/);
  expect(notice.parentElement?.style.borderRadius).toBe(card.borderRadius);
  const offer = within(screen.getByRole("region", { name: "Angebot" }));
  const editor = await offer.findByRole("textbox", { name: "Beschreibung (Markdown)" });
  const areas = [
    editor.closest(".rounded-control")!,
    offer.getByRole("textbox", { name: /Marken/ }),
  ];
  expect(areas).toHaveLength(2);
  for (const field of areas) {
    expect(field.parentElement?.classList.contains("grid")).toBe(true);
  }
  const sections = screen.getAllByRole("region");
  expect(sections).toHaveLength(7);
  for (const section of sections) {
    expect(section.querySelector(".operator-card")).toBeTruthy();
    expect(section.querySelector(".operator-header")?.className).toContain(
      "bg-[var(--ds-section-header-bg)]",
    );
    const body = section.querySelector(".operator-body");
    expect(body).toBeTruthy();
    expect(body?.classList.contains("@container")).toBe(true);
  }
  const categoriesField = within(screen.getByRole("region", { name: "Shopdaten" })).getByRole(
    "combobox",
  );
  expect(categoriesField.classList.contains("!flex")).toBe(true);
  for (const name of ["Versandregionen", "Zahlungsarten"]) {
    const group = within(screen.getByRole("region", { name }));
    for (const choice of group.getAllByRole("button", { pressed: true })) {
      expect(choice.classList.contains("ring-inset")).toBe(true);
    }
  }
});
it("lays out seven cards in reading order without stretching them or pairing the logo with actions", async () => {
  setup(success(shop), categories());
  await screen.findByDisplayValue(shop.name);
  const sections = screen.getAllByRole("region");
  const cards = sections[0].parentElement!;
  expect(cards.classList.contains("operator-cards")).toBe(true);
  expect(cards.classList.contains("items-start")).toBe(true);
  expect(cards.parentElement?.classList.contains("@container")).toBe(true);
  expect(Array.from(cards.children).slice(0, 7)).toEqual(sections);
  expect(sections.map((section) => within(section).getByRole("heading").textContent)).toEqual([
    "Shopdaten",
    "Firmensitz",
    "Versandregionen",
    "Zahlungsarten",
    "Social Media",
    "Angebot",
    "Logo",
  ]);
  const actions = screen.getByRole("button", { name: "Änderungen speichern" }).parentElement!;
  expect(actions.classList.contains("col-span-full")).toBe(true);
  expect(sections[6].nextElementSibling).toBe(actions);
});
it("stacks each column independently as cards resize without replacing focused fields", async () => {
  const observed: HTMLElement[] = [];
  let resize!: (entries: { target: HTMLElement; contentRect: { height: number } }[]) => void;
  const disconnect = vi.fn();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: typeof resize) {}
      observe(target: HTMLElement) {
        // CodeMirror observes its own DOM independently of the card layout.
        if (target.tagName !== "SECTION") return;
        resize = this.callback;
        observed.push(target);
      }
      disconnect() {
        if (resize === this.callback) disconnect();
      }
    },
  );
  setup(success(shop), categories());
  const name = await screen.findByLabelText("Shopname");
  name.focus();
  const sections = screen.getAllByRole("region");
  expect(observed).toHaveLength(7);
  observed.forEach((card, index) => expect(card).toBe(sections[index]));
  const measure = (index: number, height: number) => ({
    target: sections[index],
    contentRect: { height },
  });
  resize([300, 310, 260, 400, 90, 510, 180].map((height, index) => measure(index, height)));
  expect(sections[0].parentElement?.dataset.flow).toBe("ready");
  const offsets = () => sections.map((section) => section.style.getPropertyValue("--operator-top"));
  expect(offsets()).toEqual([
    "",
    "",
    "calc(300px + 1 * var(--operator-gap))",
    "calc(310px + 1 * var(--operator-gap))",
    "calc(560px + 2 * var(--operator-gap))",
    "calc(710px + 2 * var(--operator-gap))",
    "calc(650px + 3 * var(--operator-gap))",
  ]);
  resize([measure(4, 190.5), measure(5, 720)]);
  expect(offsets()[6]).toBe("calc(750.5px + 3 * var(--operator-gap))");
  expect(document.activeElement).toBe(name);
  await click("Eintrag löschen");
  expect(disconnect).toHaveBeenCalledOnce();
});
it("groups the editor in named sections and toggles multiple flags and payment icons independently", async () => {
  const region = ["EU", "WORLD"];
  const paymentMethods = ["visa", "bank_transfer"];
  const mock = setup(success(shop), categories(), success({ ...shop, region, paymentMethods }));
  await screen.findByDisplayValue(shop.name);
  for (const name of [
    "Shopdaten",
    "Firmensitz",
    "Versandregionen",
    "Zahlungsarten",
    "Social Media",
    "Angebot",
    "Logo",
  ]) {
    expect(screen.getByRole("region", { name })).toBeTruthy();
  }
  const shipping = within(screen.getByRole("region", { name: "Versandregionen" }));
  const payments = within(screen.getByRole("region", { name: "Zahlungsarten" }));
  const paymentGrid = payments.getByRole("button", { name: "Überweisung" }).parentElement!;
  expect(paymentGrid.className).toContain("repeat(auto-fit,minmax(min(100%,5.75rem),1fr))");
  expect(shipping.getByRole("button", { name: "Österreich" }).parentElement?.className).toContain(
    "@[16rem]:grid-cols-3",
  );
  expect(screen.queryByRole("checkbox")).toBeNull();
  for (const { name, flag, code } of createDefaultRegionOptions()) {
    const button = shipping.getByRole("button", { name, pressed: shop.region.includes(code) });
    expect(button.textContent).toContain(flag);
    expect(button.tabIndex).toBe(0);
  }
  for (const { key, labels } of PAYMENT_METHODS) {
    const button = payments.getByRole("button", {
      name: key === "sepa" ? "SEPA" : labels.de,
      pressed: shop.paymentMethods.includes(key),
    });
    const icon = button.querySelector("span[aria-hidden='true'] > :is(img, svg)");
    expect(icon).toBeTruthy();
    const square = key === "bank_transfer";
    expect(icon?.getAttribute("width")).toBe(square ? "42" : "50");
    expect(icon?.getAttribute("height")).toBe(square ? "42" : "33");
    expect(icon?.classList.contains("max-h-8")).toBe(false);
    if (key === "paypal") expect(icon?.getAttribute("src")).toContain("paypal.svg");
    expect(button.getAttribute("type")).toBe("button");
  }
  for (const name of ["Europa", "Weltweit", "Österreich", "Visa", "Überweisung", "PayPal"]) {
    const button = screen.getByRole("button", { name });
    button.focus();
    fireEvent.click(button);
    expect(document.activeElement).toBe(button);
    expect(button.getAttribute("aria-pressed")).toBe(
      String(!["Österreich", "PayPal"].includes(name)),
    );
  }
  expect(mock).toHaveBeenCalledTimes(2);
  await click("Änderungen speichern");
  await screen.findByText(/Änderungen sind veröffentlicht/);
  expect(mock.mock.calls[2][1]?.body).toBe(
    JSON.stringify({ revision: shop.revision, region, paymentMethods }),
  );
});

it("recognises multiple accounts on one platform and saves edits and removals in order", async () => {
  const socialMedia = [
    { platform: "instagram", url: "https://instagram.com/first" },
    { platform: "instagram", url: "https://instagram.com/second" },
  ];
  const mock = setup(
    success(shop),
    categories(),
    success({ ...shop, socialMedia }),
    success({ ...shop, socialMedia: [] }),
  );
  const section = within(await screen.findByRole("region", { name: "Social Media" }));
  const inputs = () => section.getAllByRole("textbox", { name: "URL einfügen" });
  const buttons = (name: string) => section.getAllByRole("button", { name });
  fireEvent.change(inputs()[0], { target: { value: "https://www.instagram.com/first/" } });
  fireEvent.blur(inputs()[0]);
  fireEvent.click(buttons("Link hinzufügen")[0]);
  await waitFor(() => expect(document.activeElement).toBe(inputs()[1]));
  fireEvent.change(inputs()[1], { target: { value: "https://instagram.com/second" } });
  expect(buttons("Plattform wählen").map((button) => button.title)).toEqual([
    "Instagram",
    "Instagram",
  ]);
  expect(mock).toHaveBeenCalledTimes(2);
  await click("Änderungen speichern");
  await screen.findByText(/Änderungen sind veröffentlicht/);
  expect(mock.mock.calls[2][1]?.body).toBe(
    JSON.stringify({ revision: shop.revision, socialMedia }),
  );
  fireEvent.click(buttons("Link entfernen")[0]);
  expect(inputs()).toHaveLength(1);
  expect(section.getByDisplayValue(socialMedia[1].url)).toBeTruthy();
  fireEvent.click(buttons("Link entfernen")[0]);
  await click("Änderungen speichern");
  await screen.findByText(/Änderungen sind veröffentlicht/);
  expect(mock.mock.calls[3][1]?.body).toBe(
    JSON.stringify({ revision: shop.revision, socialMedia: [] }),
  );
});

it("sizes only the social icons, including the portalled platform choices", async () => {
  setup(success(shop), categories());
  const section = within(await screen.findByRole("region", { name: "Social Media" }));
  const expectIcon = (button: HTMLElement) => {
    const icon = button.querySelector("svg")!;
    expect(icon.getAttribute("width")).toBe("22");
    expect(icon.getAttribute("height")).toBe("22");
    expect(icon.classList.contains("w-3.5")).toBe(false);
  };
  const trigger = section.getByRole("button", { name: "Plattform wählen" });
  expectIcon(trigger);
  for (const name of ["Link entfernen", "Link hinzufügen", "Link öffnen"]) {
    const button = section.getByRole("button", { name });
    expect(button.classList.contains("w-9")).toBe(true);
    expectIcon(button);
  }
  fireEvent.click(trigger);
  for (const item of screen.getAllByRole("menuitem")) expectIcon(item);
  fireEvent.click(screen.getByRole("menuitem", { name: "Instagram" }));
  expectIcon(trigger);
  fireEvent.click(section.getByRole("button", { name: "Link entfernen" }));
  expectIcon(section.getByRole("button", { name: "Link hinzufügen" }));
});
it("supports keyboard platform choice, escape and invalid profile feedback without requests", async () => {
  const mock = setup(success(shop), categories());
  const section = within(await screen.findByRole("region", { name: "Social Media" }));
  const trigger = section.getByRole("button", { name: "Plattform wählen" });
  fireEvent.click(trigger);
  const first = await screen.findByRole("menuitem", { name: "Apple Podcasts" });
  await waitFor(() => expect(document.activeElement).toBe(first));
  fireEvent.keyDown(first, { key: "ArrowDown" });
  const mastodon = screen.getByRole("menuitem", { name: "Mastodon" });
  expect(document.activeElement).toBe(mastodon);
  fireEvent.keyDown(mastodon, { key: "Enter" });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.title).toBe("Mastodon");
  fireEvent.click(trigger);
  fireEvent.keyDown(trigger, { key: "Escape" });
  expect(screen.queryByRole("menu")).toBeNull();
  const input = section.getByRole("textbox", { name: "URL einfügen" });
  fireEvent.change(input, { target: { value: "javascript:alert(1)" } });
  expect(section.getByText("Ungültige Mastodon-URL.")).toBeTruthy();
  expect(section.getByRole("button", { name: "Link öffnen" }).hasAttribute("disabled")).toBe(true);
  await click("Änderungen speichern");
  await screen.findByText(/prüfe die Profile/);
  expect(mock).toHaveBeenCalledTimes(2);
  fireEvent.change(input, { target: { value: "@team@social.test" } });
  fireEvent.blur(input);
  expect(section.getByDisplayValue("https://social.test/@team")).toBeTruthy();
});

const challenge = "b".repeat(64);
const downloadLabel = "Shopdaten herunterladen (ZIP)";
const createShopArchive = vi.hoisted(() => vi.fn());
vi.mock("./archive", () => ({ createShopArchive }));

it.each(["edit", "delete"])(
  "downloads saved shop data once from %s without requesting codes",
  async (stage) => {
    const snapshot = {
      exportedAt: "2026-12-17T09:00:00Z",
      history: [],
      shop: { id: shop.id, name: "Basislager Karlsruhe" },
    };
    const mock = setup(success(shop), categories(), success(snapshot), success({ challenge }));
    const archive = new Blob(["ZIP"], { type: "application/zip" });
    createShopArchive.mockResolvedValueOnce(archive);
    const revoke = vi.fn();
    const create = vi.fn(() => "blob:test");
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = revoke;
      },
    );
    const downloads: string[] = [];
    const clickLink = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      downloads.push(this.download);
    });
    try {
      fireEvent.change(await screen.findByLabelText("Shopname"), {
        target: { value: "Entwurf" },
      });
      if (stage === "delete") await click("Eintrag löschen");
      const button = screen.getByRole("button", { name: downloadLabel });
      fireEvent.click(button);
      fireEvent.click(button);
      await waitFor(() =>
        expect(downloads).toEqual(["2026-12-17_shopdata_Basislager_Karlsruhe.zip"]),
      );
      expect(createShopArchive).toHaveBeenCalledWith(snapshot, undefined);
      expect(create).toHaveBeenCalledWith(archive);
      await waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:test"));
      expect(mock).toHaveBeenCalledTimes(3);
      expect(mock.mock.calls[2]).toEqual([
        base + "/export",
        expect.objectContaining({
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          redirect: "error",
          body: "{}",
        }),
      ]);
      if (stage === "edit") expect(screen.getByDisplayValue("Entwurf")).toBeTruthy();
      else {
        expect(screen.queryByText("Eintrag endgültig löschen")).toBeNull();
        await click("Löschcode anfordern");
        await screen.findByLabelText("Achtstelliger Löschcode");
        expect(mock.mock.calls[3][0]).toBe(base + "/delete-request");
      }
    } finally {
      clickLink.mockRestore();
    }
  },
);

it("keeps a failed ZIP download separate from deletion and locks expired access", async () => {
  const mock = setup(success(shop), categories(), failure(503), failure(401));
  await click("Eintrag löschen");
  await click(downloadLabel);
  expect((await screen.findByRole("alert")).textContent).toContain("test-id");
  expect(screen.getByText("Löschcode anfordern")).toBeTruthy();
  await click(downloadLabel);
  await screen.findByText(/Zugang ist abgelaufen/);
  expect(screen.queryByText(downloadLabel)).toBeNull();
  expect(mock.mock.calls.slice(2).map(([url]) => url)).toEqual([
    base + "/export",
    base + "/export",
  ]);
});

it("rejects a mismatched shop before creating a ZIP and keeps the editor on archive failure", async () => {
  const mock = setup(
    success(shop),
    categories(),
    success({ shop: { id: 3 } }),
    success({ shop: { id: 2 } }),
  );
  createShopArchive.mockClear().mockRejectedValueOnce(new Error("Internal archive error"));
  await click(downloadLabel);
  expect((await screen.findByRole("alert")).textContent).toContain("ZIP-Datei");
  expect(createShopArchive).not.toHaveBeenCalled();
  await click(downloadLabel);
  expect((await screen.findByRole("alert")).textContent).toContain("ZIP-Datei");
  expect(createShopArchive).toHaveBeenCalledOnce();
  expect(screen.getByDisplayValue(shop.name)).toBeTruthy();
  expect(mock).toHaveBeenCalledTimes(4);
});

function expectDeletionRecordNotice() {
  const notice = screen.getByText(/Sperrvermerk/).textContent;
  for (const detail of [
    "Sperrvermerk bleibt dauerhaft",
    "Shop-ID",
    "Shopname",
    "zuletzt von der Redaktion bestätigte URL in normalisierter Form",
    "Vergleichsschlüssel",
    "Art und Zeitpunkt der Löschung",
    "öffentliche Grund",
    "keine Kontaktadresse",
    "Dieser Shop wurde auf Wunsch des Shopbetreibers entfernt.",
  ])
    expect(notice).toContain(detail);
}

it("warns before requesting a deletion code and restores focus and drafts on cancellation", async () => {
  const mock = setup(success(shop), categories(), success({ challenge }));
  fireEvent.change(await screen.findByLabelText("Kontakt-E-Mail"), {
    target: { value: "draft@shop.test" },
  });
  await click("Eintrag löschen");
  const heading = await screen.findByRole("heading", { name: /Testshop.*endgültig löschen/ });
  expect(document.activeElement).toBe(heading);
  expectDeletionRecordNotice();
  expect(screen.getByText(/info@shop.test/)).toBeTruthy();
  expect(mock).toHaveBeenCalledTimes(2);
  expect(screen.queryByText("Eintrag endgültig löschen")).toBeNull();
  await click("Abbrechen");
  expect(document.activeElement).toBe(await screen.findByText("Eintrag löschen"));
  await click("Eintrag löschen");
  // Flush the mocked response and the focus effect before inspecting the active element.
  await act(async () => {
    fireEvent.click(screen.getByText("Löschcode anfordern"));
  });
  await screen.findByLabelText("Achtstelliger Löschcode");
  expect(document.activeElement).toBe(screen.getByRole("status").parentElement);
  fireEvent.keyDown(document.activeElement!, { key: "Escape" });
  await screen.findByDisplayValue("draft@shop.test");
  expect(mock).toHaveBeenCalledTimes(3);
  await click("Eintrag löschen");
  expect(screen.queryByLabelText("Achtstelliger Löschcode")).toBeNull();
});
it("requires explicit deletion success and clears all editor data afterwards", async () => {
  const storage = new Map([
    ["lmaa-liked-shops:v1", '["2","3"]'],
    ["lmaa-support-prompt:v1", JSON.stringify({ lastShopSlug: shop.slug, shopViews: 5 })],
  ]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  });
  const mock = setup(
    success(shop),
    categories(),
    success({ challenge }),
    failure(422, "OPERATOR_DELETE_CODE"),
    success({ deleted: true }),
  );
  await click("Eintrag löschen");
  await click("Löschcode anfordern");
  fireEvent.change(await screen.findByLabelText("Achtstelliger Löschcode"), {
    target: { value: "01234567" },
  });
  await click("Eintrag endgültig löschen");
  await screen.findByText(/test-id/);
  await click("Eintrag endgültig löschen");
  expect(screen.queryByText(/dauerhaft gelöscht/)).toBeNull();
  await screen.findByText(/dauerhaft gelöscht/);
  expectDeletionRecordNotice();
  expect(mock.mock.calls[2]).toEqual([
    base + "/delete-request",
    expect.objectContaining({ body: JSON.stringify({ revision: shop.revision }) }),
  ]);
  expect(mock.mock.calls[3]).toEqual([
    base + "/delete",
    expect.objectContaining({
      body: JSON.stringify({
        revision: shop.revision,
        challenge,
        code: "01234567",
        confirmed: true,
      }),
    }),
  ]);
  expect(storage.get("lmaa-liked-shops:v1")).toBe('["3"]');
  expect(JSON.parse(storage.get("lmaa-support-prompt:v1")!)).toEqual({
    lastShopSlug: null,
    shopViews: 5,
  });
  expect(document.body.textContent).not.toContain(shop.name);
  expect(screen.queryByRole("button")).toBeNull();
});
it.each([
  [401, "ACCESS_EXPIRED", /Zugang ist abgelaufen/],
  [409, "OPERATOR_STALE", /Aktuellen Stand/],
] as const)("closes deletion on %i", async (status, code, label) => {
  setup(success(shop), categories(), success({ challenge }), failure(status, code));
  await click("Eintrag löschen");
  await click("Löschcode anfordern");
  fireEvent.change(await screen.findByLabelText("Achtstelliger Löschcode"), {
    target: { value: "01234567" },
  });
  await click("Eintrag endgültig löschen");
  await screen.findByText(label);
  expect(screen.queryByLabelText("Achtstelliger Löschcode")).toBeNull();
});

it.each(["network", "invalid", "server"])(
  "reports an uncertain deletion after %s failure",
  async (kind) => {
    const mock = setup(success(shop), categories(), success({ challenge }));
    if (kind === "network") mock.mockRejectedValueOnce(new Error("network"));
    else
      mock.mockResolvedValueOnce(kind === "invalid" ? success() : failure(502, "OPERATOR_ERROR"));
    await click("Eintrag löschen");
    await click("Löschcode anfordern");
    fireEvent.change(await screen.findByLabelText("Achtstelliger Löschcode"), {
      target: { value: "01234567" },
    });
    await click("Eintrag endgültig löschen");
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Wir konnten die Löschung nicht bestätigen");
    if (kind === "server") expect(alert.textContent).toContain("test-id");
    expect(screen.queryByText(/dauerhaft gelöscht/)).toBeNull();
    expect(screen.queryByText("Eintrag endgültig löschen")).toBeNull();
    expect(screen.getByRole("link", { name: "Öffentlichen Eintrag prüfen" })).toBeTruthy();
  },
);

it("keeps destructive and neutral actions visibly distinct and only submits the intended action", async () => {
  const mock = setup(success(shop), categories(), success({ challenge }));
  const remove = await screen.findByRole("button", { name: "Eintrag löschen" });
  const save = screen.getByRole("button", { name: "Änderungen speichern" });
  const action = (button: HTMLElement, variant: string, type = "button") => {
    expect(button.getAttribute("type")).toBe(type);
    expect(button.classList.contains("border")).toBe(true);
    expect(button.className).toContain("--ds-btn-" + variant);
    expect(button.className).toContain("--ds-focus-ring");
    expect(button.className).toContain("--ds-control-h-field-large");
  };
  action(remove, "danger");
  action(save, "filled", "submit");
  const reset = screen.getByRole("button", { name: "Rückgängig" });
  action(reset, "neutral");
  expect(reset.querySelector("svg")).toBeTruthy();
  expect(reset.title).toContain("Alle ungespeicherten Änderungen");
  expect(remove.nextElementSibling).toBe(reset);
  const pair = reset.parentElement!;
  expect(pair.nextElementSibling).toBe(save);
  expect(pair.classList.contains("flex-wrap")).toBe(true);
  expect(pair.classList.contains("gap-2")).toBe(true);
  expect(pair.classList.contains("sm:mr-auto")).toBe(true);
  fireEvent.click(remove);
  const cancel = screen.getByRole("button", { name: "Abbrechen" });
  const request = screen.getByRole("button", { name: "Löschcode anfordern" });
  action(cancel, "neutral");
  action(request, "filled");
  expect(cancel.nextElementSibling).toBe(request);
  fireEvent.click(request);
  const confirm = await screen.findByRole("button", { name: "Eintrag endgültig löschen" });
  const resend = screen.getByRole("button", { name: "Löschcode erneut senden" });
  action(resend, "neutral");
  action(confirm, "danger", "submit");
  expect(resend.nextElementSibling).toBe(cancel);
  expect(cancel.nextElementSibling).toBe(confirm);
  fireEvent.click(cancel);
  expect(document.activeElement).toBe(
    await screen.findByRole("button", { name: "Eintrag löschen" }),
  );
  expect(mock).toHaveBeenCalledTimes(3);
});

it("discards the entire draft, local controls and preview without confirmation or requests", async () => {
  const mock = setup(success(shop), categories(), success({ logo: "data:image/webp;base64,BBBB" }));
  const confirm = vi.fn();
  vi.stubGlobal("confirm", confirm);
  const reset = () => screen.getByRole("button", { name: "Rückgängig" });
  await screen.findByDisplayValue(shop.name);
  expect(reset().hasAttribute("disabled")).toBe(true);
  fireEvent.click(screen.getByLabelText("Link hinzufügen"));
  expect(screen.getAllByLabelText("URL einfügen")).toHaveLength(2);
  reset().focus();
  fireEvent.click(reset());
  expect(document.activeElement === reset().parentElement).toBe(true);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Eintragsaktionen");
  expect(screen.getAllByLabelText("URL einfügen")).toHaveLength(1);
  fireEvent.change(screen.getByLabelText("Shopname"), { target: { value: "Neu" } });
  fireEvent.change(screen.getByLabelText("Ort"), { target: { value: "Graz" } });
  fireEvent.change(screen.getByLabelText("Straße und Hausnummer"), { target: { value: "Weg" } });
  fireEvent.click(screen.getByLabelText("Link entfernen"));
  await click("PayPal");
  await click("Weltweit");
  fireEvent.change(screen.getByLabelText("Direkte HTTPS-Bildadresse"), {
    target: { value: "https://shop.test/mark.png" },
  });
  await click("Logo-Vorschau laden");
  await screen.findByAltText("Logo-Vorschau");
  await click("Änderungen speichern");
  await screen.findByText(/Hausnummer, PLZ/);
  fireEvent.click(reset());
  expect(screen.queryByRole("alert")).toBeNull();
  for (const value of [shop.name, "Wien", "Testweg 1", "https://example.test"])
    expect(screen.getByDisplayValue(value)).toBeTruthy();
  expect(screen.getByRole("button", { name: "PayPal", pressed: true })).toBeTruthy();
  expect(screen.getByRole("button", { name: "Weltweit", pressed: false })).toBeTruthy();
  expect(screen.getByAltText("Eigenes Logo").getAttribute("src")).toBe(shop.logo);
  expect(screen.queryByAltText("Logo-Vorschau")).toBeNull();
  expect(screen.getByText("Änderungen speichern").hasAttribute("disabled")).toBe(true);
  expect(reset().hasAttribute("disabled")).toBe(true);
  expect(confirm).not.toHaveBeenCalled();
  expect(mock).toHaveBeenCalledTimes(3);
});

it("resets uploads to the latest successful save even after a later failed save", async () => {
  const mock = setup(
    success(shop),
    categories(),
    success({ ...shop, revision: "c".repeat(64), name: "Gespeichert", logo: null }),
    failure(422),
  );
  fireEvent.change(await screen.findByLabelText("Shopname"), { target: { value: "Gespeichert" } });
  fireEvent.click(screen.getByLabelText("Link hinzufügen"));
  await click("Logo entfernen und Standardbild verwenden");
  await click("Änderungen speichern");
  await screen.findByText(/Änderungen sind veröffentlicht/);
  expect(screen.getAllByLabelText("URL einfügen")).toHaveLength(1);
  expect(screen.getByText("Rückgängig").hasAttribute("disabled")).toBe(true);
  fireEvent.change(screen.getByLabelText(/Oder Bild hochladen/), {
    target: { files: [new File(["abc"], "logo.png", { type: "image/png" })] },
  });
  expect(screen.getByText("Rückgängig").hasAttribute("disabled")).toBe(true);
  await screen.findByAltText("Eigenes Logo");
  fireEvent.change(screen.getByLabelText("Shopname"), { target: { value: "Entwurf" } });
  await click("Änderungen speichern");
  await screen.findByText(/test-id/);
  await click("Rückgängig");
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByDisplayValue("Gespeichert")).toBeTruthy();
  expect(screen.getByAltText("Standardbild des Shops").getAttribute("src")).toBe(shop.ogImage);
  expect((screen.getByLabelText(/Oder Bild hochladen/) as HTMLInputElement).files).toHaveLength(0);
  expect(mock).toHaveBeenCalledTimes(4);
});

// jsdom has no layout engine. CodeMirror measures text ranges on animation frames.
beforeAll(() => {
  const ranges = Range.prototype;
  const methods = {
    getClientRects: () => [],
    getBoundingClientRect: () => new DOMRect(),
  };
  const missing = Object.keys(methods).filter((key) => !(key in ranges));
  for (const key of missing)
    Object.defineProperty(ranges, key, {
      configurable: true,
      value: methods[key as keyof typeof methods],
    });
  return () => {
    for (const key of missing) Reflect.deleteProperty(ranges, key);
  };
});

it("retains the full dashboard Markdown footer and commands by default", async () => {
  const change = vi.fn();
  render(<MarkdownEditor value="" onChange={change} />);
  const field = await screen.findByRole("textbox");
  expect(screen.getByRole("button", { name: /Leerzeichen/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Zeilennummern/ })).toBeTruthy();
  expect(screen.getByRole("button", { name: /Zeilenumbruch/ })).toBeTruthy();
  expect(field.closest(".cm-editor")?.querySelector(".cm-lineNumbers")).toBeTruthy();
  for (const label of ["Link", "Durch.", "Shortcodes"])
    expect(screen.getByText(label)).toBeTruthy();
  const mod = { ctrlKey: true };
  fireEvent.keyDown(field, { key: "k", ...mod });
  expect(change).toHaveBeenCalledWith("[]()");
  fireEvent.keyDown(field, { key: "D", keyCode: 68, shiftKey: true, ...mod });
  expect(change).toHaveBeenCalledWith("[](~~~~)");
});

it("always wraps operator Markdown without gutters or persisted dashboard settings", async () => {
  const getItem = vi.fn((key: string) => (key.endsWith("line-wrap") ? "off" : "on"));
  const setItem = vi.fn();
  vi.stubGlobal("localStorage", { getItem, setItem });
  render(
    <MarkdownEditor
      mode="shop-description"
      value={"Langer Text\nWeitere Zeile"}
      onChange={vi.fn()}
    />,
  );
  const field = await screen.findByRole("textbox");
  expect(field.classList.contains("cm-lineWrapping")).toBe(true);
  expect(field.closest(".cm-editor")?.querySelector(".cm-gutters")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
  expect(field.querySelector(".cm-highlightSpace, .cm-highlightTab, .cm-lineEndMark")).toBeNull();
  expect(getItem).not.toHaveBeenCalled();
  expect(setItem).not.toHaveBeenCalled();
});

it("explains basic Markdown and rejects invalid descriptions without submitting", async () => {
  const legacy = { ...shop, description: "[Alt](/alt)" };
  const mock = setup(success(legacy), categories());
  const field = await screen.findByRole("textbox", { name: "Beschreibung (Markdown)" });
  const view = EditorView.findFromDOM(field);
  expect(view).toBeTruthy();
  if (!view) throw new Error("Missing Markdown editor");
  const section = within(screen.getByRole("region", { name: "Angebot" }));
  for (const hint of ["Fett", "Kursiv", "Unterstreichen", "Liste", "Nummeriert"]) {
    expect(section.getByText(hint)).toBeTruthy();
  }
  for (const hint of ["Link", "Durch.", "Shortcodes"]) expect(section.queryByText(hint)).toBeNull();
  const replace = (insert: string) =>
    act(() => {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert },
        selection: { anchor: 0, head: insert.length },
      });
    });
  const mod = { ctrlKey: true };
  for (const [key, expected] of [
    ["b", "**Text**"],
    ["i", "*Text*"],
    ["u", "++Text++"],
    ["k", "Text"],
    ["D", "Text"],
  ]) {
    replace("Text");
    fireEvent.keyDown(field, {
      key,
      keyCode: key.toUpperCase().charCodeAt(0),
      ...mod,
      shiftKey: key === "D",
    });
    expect(view.state.doc.toString()).toBe(expected);
  }
  replace("- Eins");
  act(() => {
    view.dispatch({ selection: { anchor: 6 } });
  });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(view.state.doc.toString()).toBe("- Eins\n- ");
  act(() => {
    view.dispatch({ changes: { from: 0, insert: "x".repeat(5001) } });
  });
  expect(view.state.doc.toString()).toBe("- Eins\n- ");
  expect(section.queryByText(/Listen mit|Keine Links, Bilder/)).toBeNull();
  expect(field.hasAttribute("aria-describedby")).toBe(false);
  expect(payload(legacy, { ...draftOf(legacy), name: "Neu" })).toEqual({
    revision: shop.revision,
    name: "Neu",
  });
  for (const description of [
    "[Link](/shop/test)",
    "A | B\n--- | ---",
    "<b>HTML</b>",
    "- www.test.de",
  ]) {
    replace(description);
    await click("Änderungen speichern");
    expect((await screen.findByRole("alert")).textContent).toContain("Beschreibung");
    expect(mock).toHaveBeenCalledTimes(2);
  }
  fireEvent.click(screen.getByRole("button", { name: "Rückgängig" }));
  const restored = await screen.findByRole("textbox", { name: "Beschreibung (Markdown)" });
  expect(EditorView.findFromDOM(restored)?.state.doc.toString()).toBe(legacy.description);
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Rückgängig" }).parentElement,
  );
  const description = "**Fett** und _kursiv_ sowie ++unterstrichen++\n\n1. Eins";
  expect(payload(shop, { ...draftOf(shop), description })).toMatchObject({ description });
});
it("shortens only the operator SEPA label and keeps the original payment icon and key", async () => {
  const mock = setup(
    success(shop),
    categories(),
    success({ ...shop, paymentMethods: ["paypal", "sepa"] }),
  );
  const payments = within(await screen.findByRole("region", { name: "Zahlungsarten" }));
  const button = payments.getByRole("button", { name: "SEPA", pressed: false });
  expect(button.textContent).toBe("SEPA");
  expect(button.querySelector("img")?.getAttribute("src")).toContain("sepa.svg");
  expect(PAYMENT_METHODS.find((item) => item.key === "sepa")?.labels.de).toBe("SEPA-Lastschrift");
  fireEvent.click(button);
  await click("Änderungen speichern");
  await screen.findByText(/Änderungen sind veröffentlicht/);
  expect(JSON.parse(String(mock.mock.calls[2][1]?.body))).toEqual({
    revision: shop.revision,
    paymentMethods: ["paypal", "sepa"],
  });
});
