import type { Context, Next } from "hono";
import { beforeEach, expect, it, vi } from "vitest";

import { SETTINGS_KEYS } from "@lmaa/shared";

import { settingsRoutes } from "../routes/admin/settings.js";

const key = SETTINGS_KEYS.OPERATOR_APPROVAL_TEMPLATE_ID;
vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../db/operator-template-keys.js", () => ({
  getOperatorTemplate: async () => ({ id: 10 }),
}));
const list = vi.hoisted(() => vi.fn());
const lookup = vi.hoisted(() => vi.fn());
const stored = new Map<string, string>();
vi.mock("../middleware/auth.js", () => ({ requireAdmin: (_c: Context, next: Next) => next() }));
vi.mock("../repositories/app-settings.js", () => ({
  putSetting: (name: string, value: string) => stored.set(name, value),
  getSettings: (keys: string[]) => Object.fromEntries(keys.map((name) => [name, stored.get(name)])),
}));
vi.mock("../repositories/email-templates.js", () => ({
  getEmailTemplateById: lookup,
  listEmailTemplates: list,
}));
const template = { isSystemTemplate: false, subject: "Welcome", bodyText: "[Edit]({{editorUrl}})" };
const save = (value: string) =>
  settingsRoutes.request("/settings", { method: "PUT", body: JSON.stringify({ key, value }) });
beforeEach(() => {
  stored.clear();
  lookup.mockReset();
});
it("persists a custom assignment, reads it back and restores the default", async () => {
  lookup.mockResolvedValue(template);
  expect((await save("42")).status).toBe(200);
  expect(lookup).toHaveBeenCalledWith(42);
  const response = await settingsRoutes.request("/settings/bulk", {
    method: "POST",
    body: JSON.stringify({ keys: [key] }),
  });
  expect(await response.json()).toEqual({ data: { [key]: "42" } });
  expect((await save("")).status).toBe(200);
  expect(stored.get(key)).toBe("");
});
it.each([
  null,
  { ...template, bodyText: "[ ]({{editorUrl}})" },
  { ...template, bodyText: "[&nbsp;]({{editorUrl}})" },
  { ...template, bodyText: "[<span></span>]({{editorUrl}})" },
  { ...template, bodyText: "<!-- [Hidden]({{editorUrl}}) -->" },
  { ...template, isSystemTemplate: true, subject: "{{code}}" },
  { ...template, subject: "{{code}}" },
  { ...template, footerText: "{{confirmationUrl}}" },
  { ...template, bodyText: "{{editorUrl}}" },
  { ...template, bodyText: "`[Edit]({{editorUrl}})`" },
])("rejects incompatible templates %j", async (value) => {
  lookup.mockResolvedValue(value);
  expect((await save("42")).status).toBe(400);
  expect(stored.size).toBe(0);
});

it("lists every template and all field-specific failures, including the default exactly once", async () => {
  const name = "Shop · Dein Shop ist jetzt bei lmaa.space gelistet";
  list.mockResolvedValue([
    { ...template, id: 7, name: "Valid" },
    { ...template, id: 8, name: "Broken", bodyText: "`[Edit]({{editorUrl}})`" },
    {
      ...template,
      id: 9,
      name: "Code",
      isSystemTemplate: true,
      subject: "{{code}} {{token}} {{code}}",
      bodyText: "{{code}}",
      footerText: "{{unavailable}}",
    },
    { ...template, id: 10, name, isSystemTemplate: true },
    { ...template, id: 11, name: "Plain", bodyText: "{{editorUrl}}" },
    { ...template, id: 12, name: "Blank", bodyText: "[ ]({{editorUrl}})" },
  ]);
  const response = await settingsRoutes.request("/settings/operator-approval-templates");
  expect(response.status).toBe(200);
  const { data } = await response.json();
  expect(data.map((row: { id: number }) => row.id)).toEqual([7, 8, 9, 10, 11, 12]);
  expect(data[0].issues).toEqual([]);
  expect(data[1].issues).toEqual([{ code: "invalid_link" }]);
  expect(data[2]).toEqual({
    id: 9,
    name: "Code",
    isSystemTemplate: true,
    isDefault: false,
    issues: [
      { code: "missing_link" },
      {
        code: "unsupported_placeholders",
        field: "subject",
        placeholders: ["{{code}}", "{{token}}"],
      },
      { code: "unsupported_placeholders", field: "bodyText", placeholders: ["{{code}}"] },
      { code: "unsupported_placeholders", field: "footerText", placeholders: ["{{unavailable}}"] },
    ],
  });
  expect(data[3]).toEqual({ id: 10, name, isSystemTemplate: true, isDefault: true, issues: [] });
  expect(data[4].issues).toEqual([{ code: "invalid_link" }]);
  expect(data[5].issues).toEqual([{ code: "invalid_link" }]);
});

it("reports malformed placeholders once per field without exposing surrounding prose", async () => {
  const broken = {
    ...template,
    id: 42,
    name: "Draft",
    subject: "{{foo private text {{code}} {{foo",
    headerText: "{{bar more text",
    bodyText: "{{bad before [Edit]({{editorUrl}}) {{unknown}}",
    footerText: "{{shopName}}",
  };
  list.mockResolvedValue([broken]);
  const response = await settingsRoutes.request("/settings/operator-approval-templates");
  const { data } = await response.json();
  expect(data[0].issues).toEqual([
    { code: "placeholder_syntax", field: "subject" },
    { code: "unsupported_placeholders", field: "subject", placeholders: ["{{code}}"] },
    { code: "placeholder_syntax", field: "headerText" },
    { code: "placeholder_syntax", field: "bodyText" },
    { code: "unsupported_placeholders", field: "bodyText", placeholders: ["{{unknown}}"] },
  ]);
  lookup.mockResolvedValue({ ...template, subject: "{{foo" });
  expect((await save("42")).status).toBe(400);
  expect(stored.size).toBe(0);
});

it("lists and saves compatible system templates by ID", async () => {
  const copy = {
    ...template,
    id: 35,
    name: "Shop · Dein Shop ist gelistet (2)",
    isSystemTemplate: true,
  };
  list.mockResolvedValue([copy]);
  lookup.mockResolvedValue(copy);
  const response = await settingsRoutes.request("/settings/operator-approval-templates");
  const { data } = await response.json();
  expect
    .soft(data)
    .toEqual([{ id: 35, name: copy.name, isSystemTemplate: true, isDefault: false, issues: [] }]);
  expect((await save("35")).status).toBe(200);
  expect(stored.get(key)).toBe("35");
});
