// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { SETTINGS_KEYS } from "@lmaa/shared";

import { DashboardCombobox } from "@/components/ui/DashboardControls.tsx";

import { NotificationsTab } from "./NotificationsTab.tsx";

const mutate = vi.fn();
const choices = [
  { id: 7, name: "Shop · Freigabe", isSystemTemplate: true, isDefault: true, issues: [] },
  {
    id: 8,
    name: "Shop · Dein Shop ist gelistet (2)",
    isSystemTemplate: true,
    isDefault: false,
    issues: [],
  },
  {
    id: 9,
    name: "Einmalcode",
    isSystemTemplate: true,
    isDefault: false,
    issues: [
      { code: "missing_link" },
      { code: "placeholder_syntax", field: "subject" },
      {
        code: "unsupported_placeholders",
        field: "subject",
        placeholders: ["{{code}}", "{{token}}"],
      },
    ],
  },
  {
    id: 10,
    name: "Lang".repeat(25),
    isDefault: false,
    isSystemTemplate: false,
    issues: [{ code: "invalid_link" }],
  },
];
const settings: Record<string, string> = {};
vi.mock("./hooks/useSystemSettings.ts", () => ({
  useOperatorApprovalTemplates: () => ({ data: choices }),
  useSystemSettings: () => ({ data: settings }),
  useSaveSystemSetting: () => ({ mutate, reset: vi.fn() }),
}));
vi.mock("@/context/I18nContext.tsx", () => ({
  useI18n: () => ({
    locale: "de",
    messages: {
      common: { save: "Speichern" },
      system: {
        settings: {
          newShopSubmission: {
            title: "Neue Einsendung",
            templateLabel: "Vorlage",
            templatePlaceholder: "Keine Auswahl",
          },
        },
      },
    },
  }),
}));
vi.mock("@/features/templates/hooks/useEmailTemplates.ts", () => ({
  useEmailTemplates: () => ({
    data: [
      {
        id: 8,
        name: "Willkommen",
        subject: "Hallo",
        bodyText: "[Shop bearbeiten]({{editorUrl}})",
        isSystemTemplate: false,
      },
      { id: 9, name: "Einmalcode", subject: "Code", bodyText: "{{code}}", isSystemTemplate: true },
    ],
  }),
}));
vi.mock("@lmaa/ui/toggle-switch", () => ({ ToggleSwitch: () => null }));
vi.mock("@/components/ui/DashboardActionButton.tsx", () => ({
  SaveActionButton: ({
    label,
    onClick,
    disabled,
  }: {
    label: string;
    onClick: () => void;
    disabled: boolean;
  }) => (
    <button type="button" onClick={onClick} disabled={disabled}>
      {label}
    </button>
  ),
}));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps the portal inside the available space above or below a multiline trigger", () => {
  vi.stubGlobal("innerHeight", 844);
  render(<NotificationsTab />);
  const trigger = screen.getAllByRole("combobox")[1];
  const bounds = vi
    .spyOn(trigger, "getBoundingClientRect")
    .mockReturnValue(new DOMRect(30, 681, 330, 100));
  fireEvent.click(trigger);
  const menu = screen.getByRole("listbox");
  expect(menu.style.top).toBe("");
  expect(menu.style.bottom).toBe("169px");
  bounds.mockReturnValue(new DOMRect(30, 40, 330, 100));
  vi.stubGlobal("innerHeight", 300);
  fireEvent(window, new Event("resize"));
  expect(menu.style.top).toBe("146px");
  expect(menu.style.bottom).toBe("");
  expect(menu.style.maxHeight).toContain("148px");
  const last = screen.getAllByRole("option").at(-1)!;
  Object.defineProperty(menu, "clientHeight", { value: 148 });
  Object.defineProperties(last, { offsetTop: { value: 300 }, offsetHeight: { value: 48 } });
  fireEvent.keyDown(trigger, { key: "End" });
  expect(menu.scrollTop).toBe(200);
  fireEvent.keyDown(trigger, { key: "Home" });
  expect(menu.scrollTop).toBe(0);
});

it("selects the empty submission option with Home and Enter", () => {
  render(<NotificationsTab />);
  const trigger = screen.getAllByRole("combobox")[0];
  fireEvent.click(trigger);
  fireEvent.click(screen.getByRole("option", { name: "Willkommen" }));
  expect(trigger.textContent).toBe("Willkommen");
  fireEvent.click(trigger);
  fireEvent.keyDown(trigger, { key: "Home" });
  fireEvent.keyDown(trigger, { key: "Enter" });
  expect(trigger.textContent).toBe("Keine Auswahl");
  expect(
    (screen.getAllByRole("button", { name: "Speichern" })[0] as HTMLButtonElement).disabled,
  ).toBe(true);
});

it("saves only the operator assignment and displays the saved template on return", () => {
  const view = render(<NotificationsTab />);
  const choice = () => screen.getAllByRole("combobox")[1];
  const choose = (name: RegExp) => {
    fireEvent.click(choice());
    fireEvent.click(screen.getByRole("option", { name }));
  };
  expect(choice().textContent).toContain("Automatisch");
  fireEvent.click(choice());
  expect(screen.getAllByRole("option")).toHaveLength(5);
  expect(screen.getByRole("listbox").textContent).toContain("Shop · Freigabe");
  fireEvent.click(choice());
  const button = () => screen.getAllByRole("button", { name: "Speichern" })[1] as HTMLButtonElement;
  choose(/Einmalcode/);
  expect(screen.getByRole("status").textContent).toMatch(/fehlt.*Betreff.*{{code}}.*{{token}}/);
  expect(button().disabled).toBe(true);
  expect(screen.getByRole("status").textContent).toContain("Betreff · Syntaxfehler");
  fireEvent.click(button());
  choose(/Lang/);
  expect(screen.getByRole("status").textContent).toContain("Lang".repeat(25));
  expect(screen.getByRole("status").textContent).toContain("anklickbar");
  expect(button().disabled).toBe(true);
  expect(mutate).not.toHaveBeenCalled();
  expect(screen.getByText(/\[Shop bearbeiten\]/)).toBeTruthy();
  expect(screen.getByRole("link", { name: "Eigene Vorlage erstellen" }).getAttribute("href")).toBe(
    "/email-templates/new",
  );
  choose(/Dein Shop ist gelistet/);
  expect(screen.getByRole("status").textContent).toBe("");
  fireEvent.click(screen.getAllByRole("button", { name: "Speichern" })[1]);
  const key = SETTINGS_KEYS.OPERATOR_APPROVAL_TEMPLATE_ID;
  expect(mutate).toHaveBeenCalledExactlyOnceWith({ key, value: "8" });
  settings[key] = "8";
  view.rerender(<NotificationsTab key="saved" />);
  expect(choice().textContent).toBe("Shop · Dein Shop ist gelistet (2)");
  choose(/Automatisch/);
  expect(button().disabled).toBe(false);
  fireEvent.click(button());
  expect(mutate).toHaveBeenLastCalledWith({ key, value: "" });
  choices.splice(1, 1);
  view.rerender(<NotificationsTab key="incompatible" />);
  expect(choice().textContent).toContain("Automatisch");
  expect(screen.getByRole("status").textContent).toContain("Standardvorlage");
  expect(button().disabled).toBe(true);
  settings[key] = "9";
  view.rerender(<NotificationsTab key="invalid" />);
  expect(screen.getByRole("status").textContent).toContain("Standardvorlage");
  expect(screen.getByRole("status").textContent).toContain("{{code}}");
  expect(button().disabled).toBe(true);
});

it("keeps ordinary dashboard menus anchored below their trigger", () => {
  vi.stubGlobal("innerHeight", 844);
  render(
    <DashboardCombobox
      options={[{ value: "1", label: "One" }]}
      value="1"
      onValueChange={vi.fn()}
    />,
  );
  const trigger = screen.getByRole("combobox");
  vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue(new DOMRect(30, 681, 330, 100));
  fireEvent.click(trigger);
  const menu = screen.getByRole("listbox");
  expect(menu.style.top).toBe("787px");
  expect(menu.style.bottom).toBe("");
  expect(menu.style.maxHeight).toBe("");
});

it("recognizes the numeric default ID without a fallback warning or a pending change", () => {
  const key = SETTINGS_KEYS.OPERATOR_APPROVAL_TEMPLATE_ID;
  settings[key] = "7";
  try {
    render(<NotificationsTab />);
    const trigger = screen.getAllByRole("combobox")[1];
    expect(trigger.textContent).toBe("Standard · Shop · Freigabe");
    expect(screen.getByRole("status").textContent).toBe("");
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("option", { name: /Standard/ }));
    expect(
      (screen.getAllByRole("button", { name: "Speichern" })[1] as HTMLButtonElement).disabled,
    ).toBe(true);
  } finally {
    delete settings[key];
  }
});
it.each([true, false])(
  "saves a real template ID with or without a default binding (%s)",
  (hasBinding) => {
    const key = SETTINGS_KEYS.OPERATOR_APPROVAL_TEMPLATE_ID;
    const previous = settings[key];
    const standard = choices[0];
    const initial = standard.isDefault;
    try {
      settings[key] = "";
      standard.isDefault = hasBinding;
      mutate.mockClear();
      render(<NotificationsTab />);
      const trigger = screen.getAllByRole("combobox")[1];
      if (!hasBinding) expect.soft(trigger.textContent).not.toContain("Standard");
      fireEvent.click(trigger);
      if (!hasBinding) expect.soft(screen.queryByRole("option", { name: /Standard/ })).toBeNull();
      fireEvent.click(
        screen.getByRole("option", {
          name: hasBinding ? /^Standard · Shop · Freigabe$/ : /^Shop · Freigabe$/,
        }),
      );
      fireEvent.click(screen.getAllByRole("button", { name: "Speichern" })[1]);
      expect(mutate).toHaveBeenCalledExactlyOnceWith({ key, value: "7" });
    } finally {
      standard.isDefault = initial;
      if (previous === undefined) delete settings[key];
      else settings[key] = previous;
    }
  },
);
