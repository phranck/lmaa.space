// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { CountryCodeSelect, createDefaultCountryCodeOptions } from "@lmaa/ui";

afterEach(cleanup);

it("keeps the clear action first and sorts all public countries by German name, including the selected country", () => {
  const options = createDefaultCountryCodeOptions("de");
  const onChange = vi.fn();
  render(
    <CountryCodeSelect
      variant="full"
      label="Land"
      placeholder="Land wählen"
      clearLabel="Keine Auswahl"
      value="AT"
      options={options}
      onChange={onChange}
    />,
  );
  const trigger = screen.getByRole("combobox", { name: "Land" });
  fireEvent.click(trigger);
  const [clear, ...rows] = screen.getByRole("listbox").querySelectorAll('[role="option"]');
  expect(clear.textContent).toBe("Keine Auswahl");
  const names = new Intl.DisplayNames("de", { type: "region" });
  const collator = new Intl.Collator("de");
  const expected = [...options].sort((a, b) =>
    collator.compare(names.of(a.code)!, names.of(b.code)!),
  );
  expect(rows.map((row) => row.textContent)).toEqual(
    expected.map(({ flag, code }) => flag + code + names.of(code)),
  );
  expect(rows.find((row) => row.getAttribute("aria-selected") === "true")?.textContent).toContain(
    "Österreich",
  );
  fireEvent.keyDown(trigger, { key: "Home" });
  fireEvent.keyDown(trigger, { key: "ArrowDown" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  expect(onChange).toHaveBeenCalledWith("AL");
});

function openCountries() {
  const onChange = vi.fn();
  const submit = vi.fn((event) => event.preventDefault());
  render(
    <form onSubmit={submit}>
      <CountryCodeSelect
        variant="full"
        label="Land"
        placeholder="Land wählen"
        clearLabel="Keine Auswahl"
        value="AT"
        options={createDefaultCountryCodeOptions("de")}
        onChange={onChange}
      />
    </form>,
  );
  const trigger = screen.getByRole("combobox", { name: "Land" });
  fireEvent.click(trigger);
  expect(document.activeElement === trigger).toBe(true);
  expect(screen.queryByLabelText("Land suchen")).toBeNull();
  fireEvent.keyDown(trigger, { key: "F" });
  const input = screen.getByLabelText<HTMLInputElement>("Land suchen");
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("F");
  return { trigger, input, onChange, submit };
}

it("filters countries by name and ISO code, keeping focus and accepting only explicit choices", () => {
  const { trigger, input, onChange, submit } = openCountries();
  const change = (value: string) => fireEvent.change(input, { target: { value } });
  const key = (key: string) => fireEvent.keyDown(input, { key });
  const rows = () =>
    Array.from(
      screen.getByRole("listbox").querySelectorAll("button"),
      (button) => button.textContent,
    );
  expect(rows()).toContain("🇫🇮FIFinnland");
  expect(rows()).not.toContain("🇦🇹ATÖsterreich");
  expect(screen.queryByText("Keine Auswahl")).toBeNull();
  change("fI");
  expect(rows()).toEqual(["🇫🇮FIFinnland"]);
  key("Backspace");
  change("");
  expect(rows().length).toBe(49);
  expect(screen.getByText("Keine Auswahl")).toBeTruthy();
  change("Vereinigte");
  expect(key(" ")).toBe(true);
  change("Vereinigtes k");
  expect(rows()).toEqual(["🇬🇧GBVereinigtes Königreich"]);
  change("Japan");
  expect(screen.getByRole("status").textContent).toContain("Kein Land gefunden");
  expect(rows()).toEqual([]);
  expect(key("Enter")).toBe(false);
  expect(document.activeElement).toBe(input);
  change("de");
  expect(
    document.getElementById(input.getAttribute("aria-activedescendant")!)?.textContent,
  ).toContain("Deutschland");
  key("ArrowDown");
  const next = document.getElementById(
    input.getAttribute("aria-activedescendant")!,
  ) as HTMLButtonElement;
  expect(next.textContent).not.toContain("Deutschland");
  key("ArrowUp");
  expect(onChange).not.toHaveBeenCalled();
  key("Enter");
  expect(onChange).toHaveBeenCalledExactlyOnceWith("DE");
  expect(submit).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(trigger);
  expect(screen.queryByRole("listbox")).toBeNull();
});

it.each(["Escape", "Tab"])(
  "discards the country filter on %s and accepts clicks after reopening",
  (key) => {
    const { trigger, input, onChange } = openCountries();
    fireEvent.keyDown(input, { key });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(screen.queryByLabelText("Land suchen")).toBeNull();
    expect(screen.getByText("Keine Auswahl")).toBeTruthy();
    fireEvent.keyDown(trigger, { key: "ö" });
    const search = screen.getByLabelText("Land suchen");
    fireEvent.change(search, { target: { value: "ÖSTER" } });
    fireEvent.click(screen.getByRole("option", { name: /Österreich/ }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("AT");
    expect(document.activeElement).toBe(trigger);
  },
);

it("scrolls only the filtered results while the search stays fixed and focused", () => {
  const { input, onChange } = openCountries();
  const results = screen.getByRole("listbox");
  expect(results.contains(input)).toBe(false);
  const rows = results.querySelectorAll("button");
  Object.defineProperty(results, "clientHeight", { value: 50 });
  Object.defineProperties(rows[1], { offsetTop: { value: 40 }, offsetHeight: { value: 40 } });
  fireEvent.keyDown(input, { key: "ArrowDown" });
  expect(results.scrollTop).toBe(30);
  fireEvent.keyDown(input, { key: "ArrowUp" });
  expect(results.scrollTop).toBe(0);
  expect(document.activeElement).toBe(input);
  fireEvent.mouseDown(document.body);
  expect(screen.queryByLabelText("Land suchen")).toBeNull();
  expect(onChange).not.toHaveBeenCalled();
});

it.each(["full", "compact"] as const)(
  "offers unfocused touch search only in the public dropdown (%s)",
  (variant) => {
    const onChange = vi.fn();
    render(
      <CountryCodeSelect
        variant={variant}
        value="AT"
        options={createDefaultCountryCodeOptions("de")}
        label="Land"
        placeholder="Land wählen"
        onChange={onChange}
      />,
    );
    const trigger = screen.getByRole("combobox");
    fireEvent.pointerDown(trigger, { pointerType: "touch" });
    fireEvent.click(trigger);
    if (variant === "compact") {
      expect(screen.queryByLabelText("Land suchen")).toBeNull();
      return;
    }
    const input = screen.getByLabelText<HTMLInputElement>("Land suchen");
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(trigger);
    expect(onChange).not.toHaveBeenCalled();
    input.focus();
    fireEvent.change(input, { target: { value: "Finnland" } });
    fireEvent.click(screen.getByRole("option", { name: /Finnland/ }));
    expect(onChange).toHaveBeenCalledExactlyOnceWith("FI");
    fireEvent.pointerDown(trigger, { pointerType: "mouse" });
    fireEvent.click(trigger);
    expect(screen.queryByLabelText("Land suchen")).toBeNull();
  },
);
