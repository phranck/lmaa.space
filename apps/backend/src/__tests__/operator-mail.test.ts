import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const shop = {
  id: 42,
  name: "<Shop> [link](https://evil.invalid)",
  contactEmail: "contact@example.invalid",
};
const provider = vi.fn();
const log = vi.fn();
const outcomes: unknown[][] = [];
let state = "pending";
let sent = false;
let failWrite = false;
let customSubject = "";
let approvalSetting = "";
type Registered = {
  isSystemTemplate: boolean;
  id: number;
  subject: string;
  bodyText: string;
  headerBannerUrl: string | null;
};
const bindings = new Map<Kind, number>();
const registered = new Map<string, Registered>();
const imagePattern = /<img src="https:\/\/lmaa\.space\/email-masthead\.jpg"/g;
let registrationSql = "";
let failBinding = false;

// Drizzle builds the actual predicates. A fixture handles only the expected SQL,
// so even the production-mode branches cannot connect to Postgres.
const fixture = drizzle(async (sql, params) => {
  if (sql.startsWith('insert into "operator_template_bindings"')) {
    if (failBinding) throw new Error("Binding rejected");
    for (let i = 0; i < params.length; i += 2) bindings.set(params[i], params[i + 1]);
  } else if (sql.startsWith('insert into "email_templates"')) {
    registrationSql = sql;

    assert.match(sql, /returning "id"/);
    const [name, subject, headerBannerUrl, bodyText, system] = params;
    assert.equal(system, true);
    assert.ok(!registered.has(name));
    const id = registered.size + 1;
    registered.set(name, { id, subject, headerBannerUrl, bodyText, isSystemTemplate: system });
    return { rows: [[id]] };
  } else if (sql.includes('from "app_settings"')) {
    assert.equal(params[0], "notifications.operatorApproval.templateId");
    return { rows: [[approvalSetting]] };
  } else if (
    sql.includes('from "email_templates"') ||
    sql.includes('from "operator_template_bindings"')
  ) {
    if (sql.includes('from "operator_template_bindings"') && !sql.includes("join")) {
      return { rows: [...bindings] };
    }
    if (params[0] === 35 || params[0] === 36) {
      const body = params[0] === 35 ? "Copy text [Edit]({{editorUrl}})" : "Invalid {{code}}";
      return {
        rows: [
          [
            params[0],
            "Shop · Dein Shop ist gelistet (2)",
            "Copy subject",
            null,
            null,
            body,
            null,
            null,
            true,
            new Date(),
            new Date(),
          ],
        ],
      };
    }
    if (params[0] === 33)
      return {
        rows: [
          [
            33,
            "Custom",
            "Welcome",
            null,
            null,
            "Custom text [Edit]({{editorUrl}}) [Listing]({{shopPageUrl}})",
            null,
            null,
            false,
            new Date(),
            new Date(),
          ],
        ],
      };
    if (sql.includes("for update")) {
      assert.equal(registered.size, 0);
      return { rows: [] };
    }
    if (params[0] === 34) return { rows: [] };
    assert.match(sql, /inner join "operator_template_bindings"/);
    assert.match(sql, /"purpose" = \$1/);

    const entry = [...registered].find(([, row]) => row.id === bindings.get(params[0]));
    if (!entry) return { rows: [] };
    const [name, fields] = entry;
    if (sql.includes('"is_system_template" =') && fields.isSystemTemplate !== params[1])
      return { rows: [] };
    return {
      rows: [
        [
          fields.id,
          name,
          customSubject || fields.subject,
          fields.headerBannerUrl,
          null,
          fields.bodyText,
          null,
          null,
          fields.isSystemTemplate,
          new Date(),
          new Date(),
        ],
      ],
    };
  } else if (sql.includes('from "shops"')) {
    assert.deepEqual(params, [42, "public", true]);
    assert.match(sql, /for update/);
    return { rows: [[shop.id, shop.name, shop.contactEmail, "test-shop"]] };
  } else if (sql.startsWith('insert into "operator_profiles"')) {
    assert.match(sql, /on conflict do nothing/);
  } else if (sql.startsWith('update "operator_profiles"')) {
    if (sql.includes("returning")) {
      assert.deepEqual(params.slice(2, 4), [42, false]);
      if (sent || !params.slice(4).includes(state)) return { rows: [] };
      state = params[0];
      return { rows: [[42]] };
    }
    assert.deepEqual(params.slice(2, 4), [42, "sending"]);
    assert.ok(Date.parse(params[4]));
    [sent, state] = params;
  } else if (sql.startsWith('insert into "operator_mail"')) {
    if (sql.includes("returning")) {
      assert.equal(params[2], "sending");
      assert.equal(params[4], createHash("sha256").update(shop.contactEmail).digest("hex"));
      const id = outcomes.push(params.slice(0, 3));
      return { rows: [[id]] };
    }
    outcomes.push(params);
  } else if (sql.startsWith('update "operator_mail"')) {
    if (failWrite) throw new Error("storage unavailable");
    const id = params.at(-2);
    assert.deepEqual(params.slice(-3), [42, id, "sending"]);
    assert.equal(outcomes[id - 1][2], "sending");
    outcomes[id - 1].splice(2, 1, ...params.slice(0, -3));
  } else throw new Error("Unexpected fixture query");
  return { rows: [] };
});
async function load(
  mode = "production",
  key = "dummy",
  config: Record<string, string | undefined> = {},
) {
  vi.resetModules();
  vi.doMock("../config/env.js", () => ({
    env: {
      NODE_ENV: mode,
      DATABASE_URL: "postgres://localhost:5432/fixture",
      DASHBOARD_URL: "http://localhost:3001",
      SMTP2GO_API_KEY: key,
      EMAIL_FROM: "sender@example.invalid",
      FRONTEND_URL: mode === "production" ? "https://example.invalid" : "http://localhost:3003",
      ...config,
    },
  }));
  vi.doMock("../lib/logger.js", () => ({ logger: { info: log, warn: log, error: log } }));
  vi.doMock("../services/background-errors.js", () => ({ recordBackgroundError: log }));
  vi.doMock("../db/client.js", () => ({
    db: Object.assign(fixture, {
      transaction: async (run: (tx: typeof fixture) => Promise<unknown>) => {
        const before = [...registered];
        const assigned = [...bindings];
        try {
          return await run(fixture);
        } catch (error) {
          registered.clear();
          bindings.clear();
          for (const [name, row] of before) registered.set(name, row);
          for (const [purpose, id] of assigned) bindings.set(purpose, id);
          throw error;
        }
      },
    }),
  }));
  const service = await import("../services/operator-mail.js");
  const { registerOperatorTemplates } = await import("../services/operator-templates.js");
  await registerOperatorTemplates(fixture);
  expect(registered.size).toBe(7);
  return service;
}
function respond(data: unknown, status = 200) {
  provider.mockResolvedValueOnce(Response.json({ data }, { status }));
}
const acceptance = { succeeded: 1, failed: 0 };
beforeEach(() => {
  provider.mockReset();
  log.mockReset();
  vi.stubGlobal("fetch", provider);
  vi.stubEnv("OPERATOR_TEMPLATE_BINDINGS", undefined);
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "true");
  outcomes.length = 0;
  registered.clear();
  bindings.clear();
  sent = false;
  state = "pending";
  failWrite = false;
  failBinding = false;
  customSubject = "";
  approvalSetting = "";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const kinds = [
  "approval",
  "invitation",
  "code",
  "confirm",
  "changed",
  "revoke",
  "deletion",
] as const;
type Kind = (typeof kinds)[number];

function rename(kind: Kind, oldName: string, newName: string) {
  const row = registered.get(oldName);
  assert.ok(row);
  assert.equal(bindings.get(kind), row.id);
  registered.delete(oldName);
  registered.set(newName, {
    ...row,
    subject: "Edited " + kind,
    bodyText: "Preserved " + kind + "\n\n" + row.bodyText,
    headerBannerUrl: null,
  });
}

describe("operator template identity", () => {
  it.each(kinds)("delivers the edited %s template after a rename", async (kind) => {
    const { operatorMessage, templates } = await load();
    rename(kind, "Shop · " + templates[kind][0], "Renamed " + kind);
    respond(acceptance);
    const outcome = await operatorMessage(shop, shop.contactEmail, kind, {
      code: "12345678",
      token: "fixture",
    });
    expect(outcome).toBe("accepted");
    expect(provider).toHaveBeenCalledOnce();
    const message = JSON.parse(provider.mock.calls[0][1].body);
    expect(message.subject).toBe("Edited " + kind);
    expect(message.html_body).toContain("Preserved " + kind);
    expect(outcomes).toEqual([[shop.id, kind, "accepted"]]);
  });

  it("uses the login code content even when login and deletion names are swapped", async () => {
    const { operatorMessage, templates } = await load();
    const login = "Shop · " + templates.code[0];
    const deletion = "Shop · " + templates.deletion[0];
    rename("code", login, "Temporary");
    rename("deletion", deletion, login);
    const row = registered.get("Temporary");
    assert.ok(row);
    registered.delete("Temporary");
    registered.set(deletion, row);
    respond(acceptance);
    await operatorMessage(shop, shop.contactEmail, "code", { code: "12345678" });
    const message = JSON.parse(provider.mock.calls[0][1].body);
    expect(message.subject).toBe("Edited code");
    expect(message.html_body).toContain("10 Minuten");
    expect(message.html_body).not.toContain("unwiderruflich");
  });

  it("never substitutes a same-named unbound system template for a missing key", async () => {
    const { operatorMessage, templates } = await load();
    const name = "Shop · " + templates.code[0];
    bindings.delete("code");
    registered.set(name, {
      id: 700,
      isSystemTemplate: true,
      subject: "Unbound",
      bodyText: "Unrelated",
      headerBannerUrl: null,
    });
    respond(acceptance);
    expect(await operatorMessage(shop, shop.contactEmail, "code", { code: "12345678" })).toBe(
      "failed",
    );
    expect(provider).not.toHaveBeenCalled();
  });

  it("binds all seven purposes to registered templates on a fresh installation", async () => {
    const { templates } = await load();
    expect(bindings.size).toBe(7);
    for (const kind of kinds) {
      expect(bindings.get(kind)).toBe(registered.get("Shop · " + templates[kind][0])?.id);
    }
  });

  it("rolls back new templates if binding their purpose fails", async () => {
    failBinding = true;
    await expect(load()).rejects.toThrow(/Binding rejected|operator_template_bindings/);
    expect(registered.size).toBe(0);
    expect(bindings.size).toBe(0);
  });

  function shareListingTemplate(templates: Awaited<ReturnType<typeof load>>["templates"]) {
    rename("approval", "Shop · " + templates.approval[0], "Shop · Dein Shop ist gelistet (2)");
    rename("invitation", "Shop · " + templates.invitation[0], "Shop · Dein Shop ist gelistet (1)");
    const shared = registered.get("Shop · Dein Shop ist gelistet (2)");
    assert.ok(shared);
    bindings.set("invitation", shared.id);
    return shared;
  }

  it.each(kinds)("delivers bound %s when all seven legacy flags are false", async (kind) => {
    const { templates, operatorMessage } = await load();
    const shared = shareListingTemplate(templates);
    for (const row of registered.values()) row.isSystemTemplate = false;
    const before = structuredClone({ registered, bindings });
    const listing = kind === "approval" || kind === "invitation";
    respond(acceptance);
    expect(
      await operatorMessage(shop, shop.contactEmail, kind, {
        code: "12345678",
        token: "fixture",
      }),
    ).toBe("accepted");
    expect(provider).toHaveBeenCalledOnce();
    const message = JSON.parse(provider.mock.calls[0][1].body);
    expect(message.subject).toBe(listing ? shared.subject : templates[kind][0]);
    if (listing) expect(message.html_body).toContain("Preserved approval");
    expect(message.html_body).not.toContain("Preserved invitation");
    expect({ registered, bindings }).toEqual(before);
  });

  it.each(["approval", "invitation"] as const)(
    "uses the same bound (2) for %s and leaves (1) unused",
    async (kind) => {
      const { templates, inviteOperator } = await load();
      const shared = shareListingTemplate(templates);
      respond(acceptance);
      expect(await inviteOperator(shop.id, kind)).toBe("accepted");
      const message = JSON.parse(provider.mock.calls[0][1].body);
      expect(message.subject).toBe(shared.subject);
      expect(message.html_body).toContain("Preserved approval");
      expect(message.html_body).not.toContain("Preserved invitation");
    },
  );

  it("retains a shared binding and the unbound (1) unchanged across restarts", async () => {
    const { templates } = await load();
    shareListingTemplate(templates);
    for (const kind of kinds.slice(2))
      rename(kind, "Shop · " + templates[kind][0], "Renamed " + kind);
    const before = structuredClone({ registered, bindings });
    const { registerOperatorTemplates } = await import("../services/operator-templates.js");
    for (let run = 0; run < 2; run++) {
      await registerOperatorTemplates(fixture);
      expect(registered.size).toBe(7);
      expect({ registered, bindings }).toEqual(before);
    }
  });

  it("keeps a compatible explicit ID ahead of the renamed approval default", async () => {
    const { inviteOperator, templates } = await load();
    rename("approval", "Shop · " + templates.approval[0], "Renamed approval");
    approvalSetting = "35";
    respond(acceptance);
    expect(await inviteOperator(shop.id, "approval")).toBe("accepted");
    expect(JSON.parse(provider.mock.calls[0][1].body).subject).toBe("Copy subject");
  });

  it("keeps all renamed rows and their edited contents unchanged across two restarts", async () => {
    const { templates } = await load();
    for (const kind of kinds) rename(kind, "Shop · " + templates[kind][0], "Renamed " + kind);
    const before = structuredClone(registered);
    const { registerOperatorTemplates } = await import("../services/operator-templates.js");
    for (let run = 0; run < 2; run++) {
      await registerOperatorTemplates(fixture);
      expect(registered.size).toBe(before.size);
      expect(registered).toEqual(before);
      expect(registrationSql).not.toContain("do update");
    }
    expect(provider).not.toHaveBeenCalled();
  });

  it("falls back to the renamed approval key when the selected ID disappears", async () => {
    const { inviteOperator, templates } = await load();
    rename("approval", "Shop · " + templates.approval[0], "Renamed approval");
    approvalSetting = "34";
    respond(acceptance);
    expect(await inviteOperator(shop.id, "approval")).toBe("accepted");
    expect(JSON.parse(provider.mock.calls[0][1].body).subject).toBe("Edited approval");
  });
});

describe("operator mail", () => {
  it.each(["35", "36"])(
    "checks system template %s at delivery and falls back only for invalid content",
    async (id) => {
      const { inviteOperator, templates } = await load();
      approvalSetting = id;
      respond(acceptance);
      await inviteOperator(42, "approval");
      expect(provider).toHaveBeenCalledTimes(1);
      const message = JSON.parse(provider.mock.calls[0][1].body);
      expect(message.subject).toBe(id === "35" ? "Copy subject" : templates.approval[0]);
      expect(message.html_body).toContain(id === "35" ? "Copy text" : "Vorschlag angenommen");
      expect(message.html_body).toContain('href="https://example.invalid/edit-shop/42"');
      expect(message.to).toEqual([shop.contactEmail]);
    },
  );
  it("links automatic approval to the trimmed ID digest but never links code mail", async () => {
    const { inviteOperator, operatorMessage } = await load();
    const id = "1er8bV-6Tw0Mi-7h";
    respond({ ...acceptance, email_id: " " + id + " " });
    await inviteOperator(42, "approval");
    respond({ ...acceptance, email_id: "code-id" });
    await operatorMessage(shop, shop.contactEmail, "code", { code: "12345678" });
    expect(outcomes).toEqual([
      [42, "approval", "accepted", createHash("sha256").update(id).digest("hex")],
      [42, "code", "accepted"],
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain(id);
  });
  it("uses the saved template for publication and keeps the campaign independent", async () => {
    const { queueInvitation, inviteOperator } = await load();
    approvalSetting = "33";
    respond(acceptance);
    queueInvitation(42);
    await vi.waitFor(() => expect(sent).toBe(true));
    const message = JSON.parse(provider.mock.calls[0][1].body);
    expect(message.custom_headers).toEqual([
      { header: "Auto-Submitted", value: "auto-generated" },
      { header: "X-Auto-Response-Suppress", value: "OOF, AutoReply" },
    ]);
    expect(message.subject).toBe("Welcome");
    expect(message.html_body).toContain("Custom text");
    expect(message.html_body).toContain('href="https://example.invalid/edit-shop/42"');
    expect(message.html_body).toContain('href="https://example.invalid/shop/test-shop"');
    expect(outcomes).toEqual([[42, "approval", "accepted"]]);
    state = "pending";
    sent = false;
    respond(acceptance);
    await inviteOperator(42, "invitation");
    expect(JSON.parse(provider.mock.calls[1][1].body).subject).toBe(
      "Deinen Eintrag bei lmaa.space bearbeiten",
    );
  });
  it("uses the edited system approval text after the custom template is deleted", async () => {
    const { inviteOperator, templates } = await load();
    const system = registered.get("Shop · " + templates.approval[0]);
    assert.ok(system);
    system.bodyText = "Individual text\n\n```\n[ ]({{editorUrl}})";
    approvalSetting = "34";
    respond(acceptance);
    await inviteOperator(42, "approval");
    const html = JSON.parse(provider.mock.calls[0][1].body).html_body;
    expect(html).toContain("Individual text");
    expect(html).toContain('href="https://example.invalid/edit-shop/42"');
    expect(system.bodyText).toBe("Individual text\n\n```\n[ ]({{editorUrl}})");
    expect(html).toContain(">Shop bearbeiten</a>");
  });
  it("leaves removed banners and existing default content intact on startup", async () => {
    const { templates } = await load();
    expect([...registered.keys()]).toEqual(
      Object.values(templates).map(([subject]) => "Shop · " + subject),
    );
    for (const row of registered.values()) row.headerBannerUrl = null;
    const before = structuredClone(registered);
    registrationSql = "";
    const { registerOperatorTemplates } = await import("../services/operator-templates.js");
    await registerOperatorTemplates(fixture);
    expect(registrationSql).toBe("");
    expect(registered).toEqual(before);
  });
  it("renders one public masthead for every default in both dashboard themes", async () => {
    await load("development");
    const { renderEmailPreview } = await import("../services/email-renderer.js");
    for (const fields of registered.values()) {
      for (const theme of ["light", "dark"] as const) {
        const html = renderEmailPreview(fields, theme);
        expect(html.match(imagePattern) ?? []).toHaveLength(1);
      }
    }
  });
  it("passes the masthead through to each SMTP2GO html_body", async () => {
    const { operatorMessage, templates } = await load();
    for (const kind of Object.keys(templates) as (keyof typeof templates)[]) {
      state = "pending";
      sent = false;
      respond(acceptance);
      await operatorMessage(shop, shop.contactEmail, kind, { code: "12345678", token: "fixture" });
      if (kind !== "approval" && kind !== "invitation")
        expect(JSON.parse(provider.mock.calls.at(-1)![1].body)).not.toHaveProperty(
          "custom_headers",
        );
    }
    expect(provider).toHaveBeenCalledTimes(7);
    for (const [, request] of provider.mock.calls) {
      expect(JSON.parse(request.body).html_body.match(imagePattern) ?? []).toHaveLength(1);
    }
  });
  it("renders all seven managed templates with synthetic data in the template editor", async () => {
    await load("development");
    const { renderEmailPreview } = await import("../services/email-renderer.js");
    const [approval, invite, code, confirm, changed, revoke, deletion] = Array.from(
      registered.values(),
      (fields) => renderEmailPreview(fields, "light"),
    );
    expect(approval).toContain("Vorschlag angenommen");
    expect(approval).toContain("Kundschaft");
    expect(invite).not.toContain("angenommen");
    for (const html of [approval, invite]) {
      expect(html).toContain("/shop/beispiel-shop");
      expect(html).toContain("/edit-shop/42");
      expect(html).toContain("separaten E-Mail");
    }
    expect(code).toContain("00000000");
    expect(code).toContain("10 Minuten");
    expect(confirm).toContain("/edit-shop/42#beispiel");
    expect(changed).toContain("Redaktion");
    expect(revoke).toContain("Einmalcode");
    expect(deletion).toContain("unwiderruflich");
    expect(deletion).toContain("5 Minuten");
    expect(deletion).toContain("00000000");
    expect(provider).not.toHaveBeenCalled();
  });
  it("reserves once across competing approval and invitation and records later code failure independently", async () => {
    const { inviteOperator, operatorMessage } = await load();
    respond(acceptance);
    await Promise.all([inviteOperator(42, "approval"), inviteOperator(42)]);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(sent).toBe(true);
    expect(state).toBe("accepted");
    const payload = JSON.parse(provider.mock.calls[0][1].body);
    expect(payload.to).toEqual([shop.contactEmail]);
    expect(payload.html_body).toContain("&lt;Shop&gt;");
    expect(payload.html_body).not.toContain('href="https://evil.invalid');
    respond({ succeeded: 0, failed: 1, error: "echo 13572468" });
    customSubject = "Code {{code}} {{confirmationUrl}} {{token}}";
    await operatorMessage(shop, shop.contactEmail, "code", { code: "13572468" });
    const code = JSON.parse(provider.mock.calls[1][1].body);
    expect(code.subject).toBe("Code");
    expect(code.html_body).toContain("13572468");
    expect(outcomes).toEqual([
      [42, "approval", "accepted"],
      [42, "code", "failed"],
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/13572468|contact@/);
    expect(sent).toBe(true);
  });
  it("never sets the invitation flag for a successful contact confirmation message", async () => {
    const { operatorMessage } = await load();
    customSubject = "Prüfen {{confirmationUrl}} {{token}}";
    respond(acceptance);
    await operatorMessage(shop, "new@example.invalid", "confirm", { token: "private-token" });
    const message = JSON.parse(provider.mock.calls[0][1].body);
    expect(message.subject).toBe("Prüfen");
    expect(message.html_body).toContain("https://example.invalid/edit-shop/42#private-token");
    expect(JSON.stringify([outcomes, log.mock.calls])).not.toContain("private-token");
    expect(sent).toBe(false);
  });
  it.each([
    null,
    { succeeded: 1 },
    { succeeded: 1, failed: 1 },
    { ...acceptance, error: "contradiction" },
    { ...acceptance, failures: ["failure"] },
    { succeeded: "1", failed: 0 },
  ])("blocks retries for ambiguous responses %j", async (data) => {
    const { inviteOperator } = await load();
    respond(data);
    expect(await inviteOperator(42)).toBe("unknown");
    await inviteOperator(42);
    await inviteOperator(42, "invitation", true);
    expect(provider).toHaveBeenCalledTimes(1);
    expect(sent).toBe(false);
    expect(state).toBe("unknown");
  });
  it("handles outages and transport exceptions without exposing provider payloads", async () => {
    const { operatorMessage } = await load();
    respond({ error: "private-token" }, 503);
    provider.mockRejectedValueOnce(new Error("private-token"));
    for (let i = 0; i < 2; i++) {
      expect(
        await operatorMessage(shop, shop.contactEmail, "confirm", { token: "private-token" }),
      ).toBe("unknown");
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain("private-token");
  });
  it("keeps a reservation when recording acceptance fails", async () => {
    const { inviteOperator } = await load();
    respond(acceptance);
    failWrite = true;
    await expect(inviteOperator(42)).rejects.toThrow(/operator_mail|storage unavailable/);
    failWrite = false;
    failBinding = false;
    await inviteOperator(42);
    await inviteOperator(42, "invitation", true);
    expect(state).toBe("sending");
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it("retries explicit provider rejection only on request", async () => {
    const { inviteOperator } = await load();
    respond({ succeeded: 0, failed: 1 });
    expect(await inviteOperator(42)).toBe("failed");
    expect(sent).toBe(false);
    await inviteOperator(42);
    respond(acceptance);
    expect(await inviteOperator(42, "invitation", true)).toBe("accepted");
    expect(provider).toHaveBeenCalledTimes(2);
    expect(sent).toBe(true);
  });
  it("skips invalid recipients, missing configuration and disabled invitations", async () => {
    const { inviteOperator, operatorMessage } = await load("production", "");
    expect(await operatorMessage(shop, "bad", "changed")).toBe("failed");
    expect(await inviteOperator(42)).toBe("failed");
    vi.stubEnv("OPERATOR_EMAIL_ENABLED", "false");
    expect(await inviteOperator(42, "invitation", true)).toBeUndefined();
    expect(provider).not.toHaveBeenCalled();
    expect(sent).toBe(false);
    expect(outcomes).toEqual([
      [42, "changed", "failed"],
      [42, "invitation", "failed"],
    ]);
  });
});

describe("staging code transport", () => {
  const staging = { DATABASE_URL: "postgres://macserver.fritz.box:5432/lmaa" };
  beforeEach(() => {
    vi.stubEnv("OPERATOR_STAGING_CODE_ENABLED", "true");
    vi.stubEnv("OPERATOR_STAGING_CODE_SHOP_ID", "42");
    vi.stubEnv("OPERATOR_STAGING_CODE_TO", shop.contactEmail);
    vi.stubEnv("OPERATOR_STAGING_SMTP2GO_API_KEY", "dedicated-key");
    vi.stubEnv("OPERATOR_EMAIL_ENABLED", "false");
  });
  it("sends one request per explicit code using only the dedicated key, without exposing credentials", async () => {
    const service = await load("development", "", staging);
    respond(acceptance);
    provider.mockRejectedValueOnce(
      new Error("echo 87654321 dedicated-key contact@example.invalid"),
    );
    expect(
      await service.operatorMessage(shop, shop.contactEmail, "code", { code: "12345678" }),
    ).toBe("accepted");
    expect(
      await service.operatorMessage(shop, shop.contactEmail, "code", { code: "87654321" }),
    ).toBe("unknown");
    expect(provider).toHaveBeenCalledTimes(2);
    const request = provider.mock.calls[0][1];
    expect(request.headers["X-Smtp2go-Api-Key"]).toBe("dedicated-key");
    expect(JSON.parse(request.body)).toMatchObject({
      to: [shop.contactEmail],
      html_body: expect.stringContaining("12345678"),
    });
    expect(JSON.parse(request.body).html_body.match(imagePattern) ?? []).toHaveLength(1);
    expect(service.stagingCodeAllowed(shop)).toBe(true);
    expect(service).not.toHaveProperty("previews");
    expect(outcomes).toEqual([
      [42, "code", "accepted"],
      [42, "code", "unknown"],
    ]);
    expect(JSON.stringify([log.mock.calls, outcomes])).not.toMatch(
      /12345678|87654321|dedicated-key|contact@/,
    );
  });
  it("permits deletion codes only to the designated staging contact", async () => {
    const { operatorMessage } = await load("development", "", staging);
    const code = { code: "01234567" };
    expect(await operatorMessage(shop, "other@example.invalid", "deletion", code)).toBe("failed");
    expect(await operatorMessage({ ...shop, id: 43 }, shop.contactEmail, "deletion", code)).toBe(
      "failed",
    );
    respond(acceptance);
    expect(await operatorMessage(shop, shop.contactEmail, "deletion", code)).toBe("accepted");
    expect(provider).toHaveBeenCalledTimes(1);
    expect(JSON.parse(provider.mock.calls[0][1].body).html_body).toContain(code.code);
  });
  it("rejects other shops, recipients, kinds and campaign actions even with production flags", async () => {
    vi.stubEnv("OPERATOR_EMAIL_ENABLED", "true");
    vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "true");
    const { operatorMessage, inviteOperator, campaign, reconcileInvitation } = await load(
      "development",
      "ordinary",
      staging,
    );
    for (const [target, to] of [
      [{ ...shop, id: 43 }, shop.contactEmail],
      [{ ...shop, contactEmail: "other@example.invalid" }, shop.contactEmail],
      [shop, "other@example.invalid"],
      [shop, "Other <contact@example.invalid>"],
    ] as const) {
      expect(await operatorMessage(target, to, "code", { code: "12345678" })).toBe("failed");
    }
    for (const kind of ["approval", "invitation", "changed", "revoke", "confirm"] as const) {
      expect(await operatorMessage(shop, shop.contactEmail, kind, { token: "secret" })).toBe(
        "failed",
      );
    }
    expect(await inviteOperator(42)).toBeUndefined();
    expect(await campaign()).toEqual([]);
    expect(await reconcileInvitation(42, new Date(), true)).toBe(false);
    expect(state).toBe("pending");
    expect(provider).not.toHaveBeenCalled();
  });
  it.each([
    ["OPERATOR_STAGING_CODE_ENABLED", "false"],
    ["OPERATOR_STAGING_SMTP2GO_API_KEY", ""],
    ["OPERATOR_STAGING_CODE_SHOP_ID", "42,43"],
    ["OPERATOR_STAGING_CODE_TO", "contact@example.invalid,other@example.invalid"],
    ["OPERATOR_STAGING_CODE_TO", "Contact@example.invalid"],
  ])("fails closed for invalid %s", async (name, value) => {
    vi.stubEnv(name, value);
    const { stagingCodeAllowed, operatorMessage } = await load("development", "ordinary", staging);
    expect(stagingCodeAllowed(shop)).toBe(false);
    expect(await operatorMessage(shop, shop.contactEmail, "code", { code: "12345678" })).toBe(
      "failed",
    );
    expect(provider).not.toHaveBeenCalled();
  });
  it.each([
    { DATABASE_URL: "postgres://localhost/lmaa" },
    { DATABASE_URL: "postgres://macserver.fritz.box:5433/lmaa" },
    { DATABASE_URL: "postgres://macserver.fritz.box/lmaa_test" },
    { DATABASE_URL: "postgres://macserver.fritz.box/lmaa?host=remote.test" },
    { FRONTEND_URL: "https://remote.test" },
    { DASHBOARD_URL: "https://localhost.remote.test" },
  ] as const)("requires local HTTP and the exact database %j", async (config) => {
    const { stagingCodeAllowed, operatorMessage } = await load("development", "ordinary", {
      ...staging,
      ...config,
    });
    expect(stagingCodeAllowed(shop)).toBe(false);
    expect(await operatorMessage(shop, shop.contactEmail, "code", { code: "12345678" })).toBe(
      "failed",
    );
    expect(provider).not.toHaveBeenCalled();
  });
  it.each(["production", "test"])("never uses staging secrets under %s", async (mode) => {
    const { stagingCodeAllowed, operatorMessage } = await load(mode, "ordinary", staging);
    expect(stagingCodeAllowed(shop)).toBe(false);
    expect(await operatorMessage(shop, shop.contactEmail, "code", { code: "12345678" })).toBe(
      "failed",
    );
    expect(provider).not.toHaveBeenCalled();
  });
});
