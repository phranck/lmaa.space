import { DatabaseSync } from "node:sqlite";

import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "../db/client.js";
import { emailTemplates, shops, shopSlugs, operatorProfiles } from "../db/schema.js";
import type { AuthVariables } from "../middleware/auth.js";
import { emailTemplateRoutes } from "../routes/admin/email-templates.js";
import { listOperatorApprovalTemplates } from "../services/operator-approval-template.js";
import {
  campaignTemplates,
  renderCampaignTemplate,
} from "../services/operator-campaign-template.js";
import { notificationPreview } from "../services/operator-notification.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../config/env.js", () => ({
  env: { NODE_ENV: "test", FRONTEND_URL: "https://example.invalid" },
}));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../services/email.js", () => ({ sendMail: vi.fn(), stagingCodeAllowed: () => false }));
vi.mock("../repositories/app-settings.js", () => ({ getSetting: async () => null }));

const app = new Hono<{ Variables: AuthVariables }>()
  .use("*", async (c, next) => {
    c.set("role", "owner");
    c.set("isOwner", true);
    await next();
  })
  .route("/", emailTemplateRoutes);

const keys = ["approval", "invitation", "code", "confirm", "changed", "revoke", "deletion"];
let fixture: DatabaseSync;
beforeEach(() => {
  fixture = new DatabaseSync(":memory:");
  for (const table of [emailTemplates, shops, shopSlugs, operatorProfiles]) {
    const names = new Set<string>(Object.values(getTableColumns(table)).map((c) => c.name));
    fixture.exec(
      "create table " +
        getTableName(table) +
        " (" +
        [...names].map((name) => '"' + name + '"').join(",") +
        ")",
    );
  }
  fixture.exec(`create table app_settings(key,value);
    insert into shops(id,name,contact_email,visibility,is_active) values(1,'One','one@example.invalid','public',1);
    insert into shop_slugs(shop_id,slug) values(1,'one');`);
  fixture.exec(
    "create table operator_template_bindings(purpose text primary key, template_id integer not null)",
  );
  const add =
    fixture.prepare(`insert into email_templates(id,name,subject,body_text,is_system_template,created_at,updated_at)
      values(?,?,'Editorial subject',?,1,'2026-01-01 00:00:00','2026-01-01 00:00:00')`);
  const bind = fixture.prepare("insert into operator_template_bindings values(?,?)");
  for (const [index, key] of keys.entries()) {
    add.run(
      index + 1,
      "Renamed " + key,
      key === "approval" ? "Editorial body" : "[Edit]({{editorUrl}})",
    );
    bind.run(key, index + 1);
  }
  add.run(81, "Shop · Dein Shop ist jetzt bei lmaa.space gelistet", "No link");
  add.run(82, "Shop · Deinen Eintrag bei lmaa.space bearbeiten", "[Edit]({{editorUrl}})");
  add.run(83, "Shop · Dein Shop ist gelistet (2)", "[Edit]({{editorUrl}})");
  add.run(84, "Shop · Dein Shop ist gelistet (1)", "[Edit]({{editorUrl}})");
  const proxy = drizzle(async (query, params) => {
    const sql = query
      .replace(/ for (update|share)$/, "")
      .replace(/\$\d+/g, "?")
      .replace(/\bdefault\b/g, "NULL");
    const rows = fixture
      .prepare(sql)
      .all(...params.map((v) => (typeof v === "boolean" ? Number(v) : v)));
    return {
      rows: rows.map((row) =>
        Object.entries(row).map(([name, value]) =>
          name === "is_system_template"
            ? Boolean(value)
            : name === "created_at" || name === "updated_at"
              ? String(value ?? "2026-01-01 00:00:00").replace(/Z$/, "")
              : value,
        ),
      ),
    };
  });
  Object.assign(db, {
    select: proxy.select.bind(proxy),
    update: proxy.update.bind(proxy),
    delete: proxy.delete.bind(proxy),
    insert: proxy.insert.bind(proxy),
    transaction: (run: (tx: typeof proxy) => Promise<unknown>) => run(proxy),
  });
});
afterEach(() => fixture.close());

function request(method: string, path: string, body?: unknown) {
  return app.request("/email-templates" + path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
function row(id: number) {
  return fixture.prepare("select * from email_templates where id=?").get(id);
}

it.each(["settings", "notification"])(
  "recognizes only the renamed approval default in %s",
  async (view) => {
    const choices =
      view === "settings"
        ? await listOperatorApprovalTemplates()
        : (await notificationPreview(1, 1)).templates;
    expect.soft(choices.filter((t) => t.isDefault).map((t) => t.id)).toEqual([1]);
    expect.soft(choices.find((t) => t.id === 1)?.issues).toEqual([]);
    expect(choices.find((t) => t.id === 81)?.issues).toContainEqual({ code: "missing_link" });
  },
);
it("uses the invitation key for the campaign list and unconfigured dispatch", async () => {
  const { templates } = await campaignTemplates();
  expect.soft(templates.filter((t) => t.isDefault).map((t) => t.id)).toEqual([2]);
  const render = (id: number) =>
    db.transaction((tx) =>
      renderCampaignTemplate(
        tx,
        { templateId: id, revision: templates.find((t) => t.id === id)!.revision },
        { editorUrl: "https://example.invalid/edit-shop/1" },
      ),
    );
  await expect.soft(render(82)).rejects.toMatchObject({ status: 409 });
  await expect(render(2)).resolves.toMatchObject({ subject: "Editorial subject" });
});
it.each(keys)("protects the renamed %s template against deletion", async (key) => {
  const id = keys.indexOf(key) + 1;
  const before = row(id);
  expect.soft((await request("DELETE", "/" + id)).status).toBe(409);
  expect(row(id)).toEqual(before);
});
it("blocks import overwrite by display name on a keyed template", async () => {
  const before = row(1);
  const res = await request("POST", "/import", {
    name: before!.name,
    subject: "Replacement",
    bodyText: "Replacement",
    overwrite: true,
    isSystemTemplate: false,
    operatorKey: "code",
  });
  expect.soft(res.status).toBe(409);
  expect(row(1)).toEqual(before);
});
it("allows editorial changes but never lets an owner demote or reassign a keyed template", async () => {
  expect(
    (await request("PUT", "/1", { name: "New title", subject: "New subject", operatorKey: "code" }))
      .status,
  ).toBe(200);
  expect(row(1)).toMatchObject({
    name: "New title",
    subject: "New subject",

    body_text: "Editorial body",
  });
  await request("PUT", "/1", { isSystemTemplate: false, operatorKey: null });
  expect(row(1)).toMatchObject({ is_system_template: 1 });
  expect(bindings(1)).toEqual(["approval"]);
});
it.each(["", "/import"])("ignores forged keys when creating a copy via POST %s", async (path) => {
  const res = await request("POST", path, {
    name: "Copy",
    subject: "Subject",
    bodyText: "Content",
    isSystemTemplate: true,
    operatorKey: "approval",
    purpose: "approval",
    operatorTemplateBindings: [{ purpose: "approval", templateId: 1 }],
  });
  expect(res.status).toBe(201);
  expect(bindings(1)).toEqual(["approval"]);
  expect(
    fixture.prepare("select count(*) as count from operator_template_bindings").get()?.count,
  ).toBe(7);
});

it("continues to honor an explicitly chosen copy by ID", async () => {
  fixture.exec(
    "insert into app_settings(key,value) values('notifications.operatorCampaign.templateId','82')",
  );
  const { templates } = await campaignTemplates();
  const choice = templates.find((t) => t.id === 82)!;
  await expect(
    db.transaction((tx) =>
      renderCampaignTemplate(
        tx,
        { templateId: choice.id, revision: choice.revision },
        { editorUrl: "https://example.invalid/edit-shop/1" },
      ),
    ),
  ).resolves.toMatchObject({ subject: "Editorial subject" });
});

function bindings(id: number) {
  return fixture
    .prepare("select purpose from operator_template_bindings where template_id=? order by purpose")
    .all(id)
    .map((r) => r.purpose);
}
function sharedDefaults() {
  fixture.exec(
    "update operator_template_bindings set template_id=83 where purpose in ('approval','invitation')",
  );
}
it("uses the same reviewed row for both purposes, even after renaming, without touching its sibling", async () => {
  sharedDefaults();
  const sibling = row(84);
  const original = row(83);
  const defaults = async () => {
    for (const choices of [
      await listOperatorApprovalTemplates(),
      (await notificationPreview(1, 1)).templates,
      (await campaignTemplates()).templates,
    ]) {
      expect.soft(choices.filter((t) => t.isDefault).map((t) => t.id)).toEqual([83]);
    }
  };
  await defaults();
  expect(
    (
      await request("PUT", "/83", {
        name: "Renamed again",
        bodyText: "Edited [Link]({{editorUrl}})",
      })
    ).status,
  ).toBe(200);
  await defaults();
  expect(row(83)).toMatchObject({
    name: "Renamed again",
    subject: original!.subject,
    body_text: "Edited [Link]({{editorUrl}})",
  });
  expect(bindings(83)).toEqual(["approval", "invitation"]);
  expect(row(84)).toEqual(sibling);
  expect(bindings(84)).toEqual([]);
});
it("never guesses a default when the purpose has no binding", async () => {
  fixture.exec("delete from operator_template_bindings where purpose in ('approval','invitation')");
  for (const choices of [
    await listOperatorApprovalTemplates(),
    (await notificationPreview(1, 1)).templates,
    (await campaignTemplates()).templates,
  ]) {
    expect.soft(choices.filter((t) => t.isDefault)).toEqual([]);
  }
});
it("reports the system lock to the editor only for bound templates", async () => {
  sharedDefaults();
  expect.soft((await (await request("GET", "/83")).json()).data.systemLocked).toBe(true);
  expect((await (await request("GET", "/84")).json()).data.systemLocked).toBe(false);
});
it("keeps unbound templates editable, importable and removable without changing the bindings", async () => {
  sharedDefaults();
  expect((await request("PUT", "/84", { isSystemTemplate: false })).status).toBe(200);
  expect(
    (
      await request("POST", "/import", {
        name: row(84)!.name,
        subject: "Subject",
        bodyText: "Updated",
        overwrite: true,
      })
    ).status,
  ).toBe(201);
  expect(row(84)?.body_text).toBe("Updated");
  expect((await request("DELETE", "/84")).status).toBe(200);
  expect(bindings(83)).toEqual(["approval", "invitation"]);
});

it("keeps all seven purposes operational with false flags and a shared default", async () => {
  sharedDefaults();
  fixture.exec("update email_templates set is_system_template=0");
  const sibling = row(84);
  const campaign = await campaignTemplates();
  for (const choices of [
    await listOperatorApprovalTemplates(),
    (await notificationPreview(1, 1)).templates,
    campaign.templates,
  ]) {
    expect.soft(choices.filter((t) => t.isDefault).map((t) => t.id)).toEqual([83]);
  }
  const choice = campaign.templates.find((t) => t.id === 83)!;
  await expect
    .soft(
      db.transaction((tx) =>
        renderCampaignTemplate(
          tx,
          { templateId: 83, revision: choice.revision },
          { editorUrl: "https://example.invalid/edit-shop/1" },
        ),
      ),
    )
    .resolves.toMatchObject({ subject: "Editorial subject" });
  const list = (await (await request("GET", "")).json()).data;
  expect
    .soft(
      list
        .filter((t: { systemLocked: boolean }) => t.systemLocked)
        .map((t: { id: number }) => t.id)
        .sort(),
    )
    .toEqual([3, 4, 5, 6, 7, 83]);
  expect.soft(list).toHaveLength(11);
  for (const id of [3, 4, 5, 6, 7, 83]) {
    const path = "/" + id;
    const before = row(id);
    expect((await request("DELETE", path)).status).toBe(409);
    expect(
      (
        await request("POST", "/import", {
          name: before!.name,
          subject: "Replacement",
          bodyText: "Replacement",
          overwrite: true,
        })
      ).status,
    ).toBe(409);
    expect(row(id)).toEqual(before);
    expect
      .soft((await request("PUT", path, { name: "Updated " + id, isSystemTemplate: false })).status)
      .toBe(200);
    expect.soft(row(id)?.name).toBe("Updated " + id);
    expect.soft((await request("PUT", path, { isSystemTemplate: true })).status).toBe(409);
    expect.soft(row(id)?.is_system_template).toBe(0);
  }
  expect(row(84)).toEqual(sibling);
});
it("renders an explicitly pinned approval default with the same editor link as automatic approval", async () => {
  const { renderOperatorApproval } = await import("../services/operator-approval-template.js");
  const rendered = await renderOperatorApproval("1");
  expect(rendered?.html).toContain("Editorial body");
  expect(rendered?.html).toContain("/edit-shop/42");
});
it("uses the bound invitation when the stored value is empty", async () => {
  fixture.exec(
    "insert into app_settings(key,value) values('notifications.operatorCampaign.templateId','')",
  );
  const { templates } = await campaignTemplates();
  const choice = templates.find((t) => t.id === 2)!;
  await expect(
    db.transaction((tx) =>
      renderCampaignTemplate(
        tx,
        { templateId: 2, revision: choice.revision },
        { editorUrl: "https://example.invalid/edit-shop/1" },
      ),
    ),
  ).resolves.toMatchObject({ subject: "Editorial subject" });
});
