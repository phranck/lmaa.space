import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "../db/client.js";
import {
  operatorBounces,
  appSettings,
  shops,
  shopSlugs,
  operatorProfiles,
  operatorMail,
  emailTemplates,
  operatorTemplateBindings,
} from "../db/schema.js";
import { installCorrectionFunctions } from "../repositories/operator-corrections.fixture.js";
import { listCorrectedInvitations } from "../repositories/operator-corrections.js";
import { adminOperatorRoutes } from "../routes/admin/operator.js";
import { campaignTemplates } from "../services/operator-campaign-template.js";
import { inviteOperator } from "../services/operator-mail.js";
import {
  correctedConfirmation,
  notifyCorrectedOperator,
} from "../services/operator-notification.js";

const { config, provider, staging, allowed } = vi.hoisted(() => ({
  config: {
    NODE_ENV: "production",
    SMTP2GO_API_KEY: "fixture",
    EMAIL_FROM: "sender@example.invalid",
    DASHBOARD_URL: "https://admin.example.invalid",
    FRONTEND_URL: "https://example.invalid",
    IP_HASH_SALT: "fixture",
  },
  provider: vi.fn(),
  staging: vi.fn(),
  allowed: vi.fn(),
}));
vi.mock("../config/env.js", () => ({ env: config }));
vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../services/email.js", () => ({
  sendMail: provider,
  sendStagingCode: staging,
  stagingCodeAllowed: allowed,
}));
vi.mock("../services/operator-logo.js", () => ({ compactLogo: vi.fn() }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../repositories/app-settings.js", () => ({ getSetting: async () => "8" }));

const app = new Hono<{ Variables: { role: string; adminId: number } }>()
  .use("*", async (c, next) => {
    c.set("role", c.req.header("role") ?? "");
    c.set("adminId", 1);
    await next();
  })
  .route("/", adminOperatorRoutes);
function call(body?: unknown, id = 1, role = "admin", origin = config.DASHBOARD_URL) {
  return app.request("/shops/" + id + "/operator/notify", {
    method: body ? "POST" : "GET",
    headers: { role, origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
let fixture: DatabaseSync;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "true");
  vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "false");
  vi.stubEnv("LOCAL_STAGING", "false");
  config.NODE_ENV = "production";
  fixture = new DatabaseSync(":memory:");
  installCorrectionFunctions(fixture);
  for (const table of [
    operatorBounces,
    appSettings,
    shops,
    shopSlugs,
    operatorProfiles,
    operatorMail,
    emailTemplates,
    operatorTemplateBindings,
  ]) {
    const cols = Object.values(getTableColumns(table)).map(
      (c) =>
        '"' +
        c.name +
        '"' +
        (table === operatorMail && c.name === "id" ? " integer primary key" : ""),
    );
    fixture.exec("create table " + getTableName(table) + " (" + cols.join(",") + ")");
  }
  fixture.exec(`create unique index profile_id on operator_profiles(shop_id);
  insert into shops(id,name,contact_email,visibility,is_active) values
  (1,'One','one@example.invalid','public',1),(2,'Two','two@example.invalid','public',1);
  insert into shop_slugs(shop_id,slug) values(1,'one'),(2,'two');
  insert into operator_profiles(shop_id,invitation_sent,invitation_state) values(1,0,'pending'),(2,0,'pending');
  insert into email_templates(id,name,subject,body_text,is_system_template) values
  (7,'Plain','Custom','[Edit]({{editorUrl}})',0),
  (8,'System','Hello {{shopName}}','[Edit]({{editorUrl}})',1),
  (9,'Code','{{code}}','No link',1);`);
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
        Object.entries(row).map(([k, v]) =>
          k === "is_system_template"
            ? Boolean(v)
            : typeof v === "string" && k.endsWith("_at")
              ? v.replace(/Z$/, "")
              : v,
        ),
      ),
    };
  });
  // Serialize transactions like the shop lock, releasing before provider I/O.
  let tail = Promise.resolve();
  Object.assign(db, {
    select: proxy.select.bind(proxy),
    update: proxy.update.bind(proxy),
    transaction: (run: (tx: typeof proxy) => Promise<unknown>) => {
      const result = tail.then(() => run(proxy));
      tail = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  });
});
afterEach(() => {
  fixture.close();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
async function preview(id = 1) {
  const res = await call(undefined, id);
  expect(res.status).toBe(200);
  return (await res.json()).data;
}
async function body() {
  const data = await preview();
  expect(data).toMatchObject({ name: "One", recipient: "one@example.invalid", saved: "8" });
  return {
    templateId: 8,
    confirmation: data.templates.find((t: { id: number }) => t.id === 8).confirmation,
  };
}
function flags() {
  return fixture
    .prepare("select invitation_sent from operator_profiles order by shop_id")
    .all()
    .map((row) => row.invitation_sent);
}
it("requires admin or owner, one shop, an exact confirmation and dashboard origin", async () => {
  const input = await body();
  for (const data of [undefined, input]) {
    expect((await call(data, 1, "")).status).toBe(401);
    expect((await call(data, 1, "moderator")).status).toBe(403);
  }
  expect((await call(input, 1, "admin", "https://other.invalid")).status).toBe(403);
  expect((await call(input, 2)).status).toBe(409);
  for (const extra of [{ recipient: "two@example.invalid" }, { ids: [1, 2] }, { name: "Draft" }])
    expect((await call({ ...input, ...extra })).status).toBe(400);
  const invalid = (await preview()).templates.find((t: { id: number }) => t.id === 9);
  expect(invalid.confirmation).toBeNull();
  expect(invalid.issues).toHaveLength(2);
  expect((await call({ ...input, templateId: 9 })).status).toBe(409);
  expect(provider).not.toHaveBeenCalled();
  provider.mockResolvedValue(true);
  expect((await call(input, 1, "owner")).status).toBe(200);
  expect(provider).toHaveBeenCalledExactlyOnceWith(
    "one@example.invalid",
    "Hello One",
    expect.stringContaining("/edit-shop/1"),
    expect.anything(),
  );
  expect(flags()).toEqual([1, 0]);
});
it.each([
  "contact_email='bad'",
  "contact_email=null",
  "contact_email='new@example.invalid'",
  "visibility='paused'",
  "is_active=0",
  "template",
])("rejects stale %s", async (change) => {
  const input = await body();
  fixture.exec(
    change === "template"
      ? "update email_templates set subject='Changed' where id=8"
      : "update shops set " + change + " where id=1",
  );
  expect((await call(input)).status).toBe(409);
  expect(provider).not.toHaveBeenCalled();
  expect(flags()).toEqual([0, 0]);
});
it("omits automatic headers on the first manual approval and manual repeats", async () => {
  let count = 0;
  const network = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ data: { succeeded: 1, failed: 0, email_id: "fixture-" + ++count } }),
  );
  vi.stubGlobal("fetch", network);
  provider.mockImplementation(
    (await vi.importActual<typeof import("../services/email.js")>("../services/email.js")).sendMail,
  );
  expect((await call(await body())).status).toBe(200);
  expect(await preview()).toMatchObject({ repeat: true, state: "accepted" });
  expect((await call(await body())).status).toBe(200);
  expect(network).toHaveBeenCalledTimes(2);
  const expected = [1, 2].map((n) =>
    createHash("sha256")
      .update("fixture-" + n)
      .digest("hex"),
  );
  expect(
    fixture
      .prepare("select * from operator_mail order by id")
      .all()
      .map((row) => row.provider_message_digest),
  ).toEqual(expected);
  for (const [, request] of network.mock.calls) {
    expect(JSON.parse(request.body as string)).not.toHaveProperty("custom_headers");
  }
});
it("reserves once and requires fresh confirmation even after a failed repeat", async () => {
  provider.mockResolvedValueOnce(true).mockResolvedValue(false);
  const input = await body();
  const responses = await Promise.all([call(input), call(input)]);
  expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 409]);
  expect((await call(input)).status).toBe(409);
  expect(await preview()).toMatchObject({ repeat: true, state: "accepted" });
  const repeat = await body();
  expect((await call(repeat)).status).toBe(200);
  expect((await call(repeat)).status).toBe(409);
  expect(await preview()).toMatchObject({ repeat: true, state: "failed" });
  expect(provider).toHaveBeenCalledTimes(2);
  expect(flags()).toEqual([1, 0]);
});
it.each(["unknown", "failed"])("persists %s and blocks uncertain attempts", async (state) => {
  provider.mockImplementation((_to, _subject, _html, options) => {
    if (state === "unknown") options.onUnknown();
    return false;
  });
  const input = await body();
  expect(await (await call(input)).json()).toMatchObject({
    data: { state, errorId: expect.any(String) },
  });
  expect((await call(input)).status).toBe(409);
  expect((await preview()).state).toBe(state);
  expect(flags()).toEqual([0, 0]);
  if (state === "unknown") expect((await call(await body())).status).toBe(409);
  expect(provider).toHaveBeenCalledOnce();
});
it("allows only the designated staging test and leaves batch state untouched", async () => {
  config.NODE_ENV = "development";
  allowed.mockImplementation(
    (shop) => shop.id === 1 && shop.contactEmail === "one@example.invalid",
  );
  staging.mockResolvedValue(true);
  expect((await preview(2)).mode).toBe("preview");
  const input = await body();
  expect((await call(input, 2)).status).toBe(403);
  expect((await call(input)).status).toBe(200);
  expect((await call(input)).status).toBe(409);
  expect(await preview()).toMatchObject({ mode: "staging", state: "accepted" });
  expect(staging).toHaveBeenCalledOnce();
  expect(provider).not.toHaveBeenCalled();
  expect(flags()).toEqual([0, 0]);
});

it.each(["notification-repeat", "notification-test"])(
  "shows orphaned %s as unknown and refuses replay",
  async (kind) => {
    if (kind === "notification-test") {
      config.NODE_ENV = "development";
      allowed.mockReturnValue(true);
    } else
      fixture.exec(
        "update operator_profiles set invitation_state='accepted', invitation_sent=1 where shop_id=1",
      );
    fixture
      .prepare("insert into operator_mail(shop_id,kind,outcome,created_at) values(1,?,'sending',?)")
      .run(kind, new Date(Date.now() - 11 * 60_000).toISOString());
    expect((await preview()).state).toBe("unknown");
    expect((await call(await body())).status).toBe(409);
    expect(provider).not.toHaveBeenCalled();
    expect(staging).not.toHaveBeenCalled();
  },
);
it.each(["notification-repeat", "notification-test"])(
  "reconciles only the reviewed %s once without sending",
  async (kind) => {
    if (kind === "notification-test") {
      config.NODE_ENV = "development";
      allowed.mockReturnValue(true);
    } else
      fixture.exec(
        "update operator_profiles set invitation_state='accepted', invitation_sent=1 where shop_id=1",
      );
    const before = flags();
    const insert = fixture.prepare(
      "insert into operator_mail(shop_id,kind,outcome,created_at) values(1,?,?,?)",
    );
    insert.run(kind, "sending", new Date().toISOString());
    expect((await preview()).reconcile).toBeNull();
    insert.run(kind, "sending", new Date(Date.now() - 11 * 60_000).toISOString());
    const decision = { action: "reconcile", ...(await preview()).reconcile, confirmed: "failed" };
    expect((await call({ ...decision, mailId: 1 })).status).toBe(409);
    expect((await call({ ...decision, at: new Date().toISOString() })).status).toBe(409);
    expect((await call(decision, 2)).status).toBe(409);
    expect((await call(decision)).status).toBe(200);
    expect((await call(decision)).status).toBe(409);
    expect((await preview()).state).toBe("failed");
    insert.run(kind, "unknown", new Date().toISOString());
    expect(
      (await call({ ...decision, ...(await preview()).reconcile, confirmed: "accepted" })).status,
    ).toBe(200);
    expect((await preview()).state).toBe("accepted");
    expect(flags()).toEqual(before);
    expect(provider).not.toHaveBeenCalled();
    expect(staging).not.toHaveBeenCalled();
  },
);
it("reconciles an uncertain first send with the campaign disabled", async () => {
  provider.mockImplementation((_to, _subject, _html, options) => {
    options.onUnknown();
    return false;
  });
  expect((await call(await body())).status).toBe(200);
  const input = { action: "reconcile", ...(await preview()).reconcile, confirmed: "accepted" };
  expect(input.mailId).toBeNull();
  const original = fixture.prepare(
    "select outcome,recipient_digest from operator_mail where kind='notification'",
  );
  const recipient_digest = createHash("sha256").update("one@example.invalid").digest("hex");
  expect(original.get()).toEqual({ outcome: "unknown", recipient_digest });
  expect((await call(input)).status).toBe(200);
  expect(original.get()).toEqual({ outcome: "accepted", recipient_digest });
  expect((await call(input)).status).toBe(409);
  expect(flags()).toEqual([1, 0]);
  expect(provider).toHaveBeenCalledOnce();
});
it.each(["unknown", "accepted"])(
  "isolates the first staging test from imported %s batch state",
  async (state) => {
    config.NODE_ENV = "development";
    allowed.mockReturnValue(true);
    staging.mockResolvedValue(true);
    fixture
      .prepare(
        "update operator_profiles set invitation_state=?,invitation_sent=?,attempted_at=? where shop_id=1",
      )
      .run(state, Number(state === "accepted"), "2026-01-01T10:00:00Z");
    const profiles = fixture.prepare("select * from operator_profiles order by shop_id");
    const before = profiles.all();
    expect(await preview()).toMatchObject({
      mode: "staging",
      state: "pending",
      repeat: false,
      at: null,
      reconcile: null,
    });
    expect((await call(await body())).status).toBe(200);
    expect(staging).toHaveBeenCalledOnce();
    expect(provider).not.toHaveBeenCalled();
    expect(await preview()).toMatchObject({ mode: "staging", state: "accepted", repeat: true });
    expect(profiles.all()).toEqual(before);
  },
);

it.each(["approval", "invitation", "notification", "notification-repeat"] as const)(
  "reserves the original normalized recipient digest for %s before provider I/O",
  async (kind) => {
    fixture.exec("update shops set contact_email='Demo <One@Example.invalid>' where id=1");
    if (kind === "notification-repeat")
      fixture.exec(
        "update operator_profiles set invitation_state='accepted', invitation_sent=1 where shop_id=1",
      );
    if (kind === "invitation")
      fixture.exec(
        "insert into operator_template_bindings(purpose,template_id) values('invitation',8)",
      );
    let reserved: unknown;
    provider.mockImplementation((to) => {
      reserved = fixture.prepare("select * from operator_mail where shop_id=1").get();
      fixture.exec("update shops set contact_email='changed@example.invalid' where id=1");
      return to === "One@Example.invalid";
    });
    if (kind === "notification" || kind === "notification-repeat") {
      const data = await preview();
      const confirmation = data.templates.find((t: { id: number }) => t.id === 8).confirmation;
      expect((await call({ templateId: 8, confirmation })).status).toBe(200);
    } else expect(await inviteOperator(1, kind)).toBe("accepted");
    expect(provider).toHaveBeenCalledOnce();
    const recipient_digest = createHash("sha256").update("one@example.invalid").digest("hex");
    expect(reserved).toMatchObject({ kind, recipient_digest, outcome: "sending" });
    expect(fixture.prepare("select * from operator_mail where shop_id=1").all()).toEqual([
      expect.objectContaining({ kind, recipient_digest, outcome: "accepted" }),
    ]);
  },
);

const candidate = {
  shopId: 1,
  name: "One",
  recipient: "one@example.invalid",
  eventKey: "f".repeat(64),
  mailId: 14,
  lastAttemptId: null,
};
async function correctedInput() {
  vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "true");
  fixture.exec(`update operator_profiles set invitation_state='accepted', invitation_sent=1 where shop_id=1;
  insert into app_settings(key,value) values('notifications.operatorCampaign.templateId','8')`);
  fixture
    .prepare(
      "insert into operator_mail(id,shop_id,kind,outcome,recipient_digest) values(14,1,'invitation','accepted',?)",
    )
    .run(createHash("sha256").update("old@example.invalid").digest("hex"));
  fixture
    .prepare("insert into operator_bounces(shop_id,event_key,mail_id,occurred_at) values(1,?,14,1)")
    .run(candidate.eventKey);
  const template = (await campaignTemplates()).templates.find((item) => item.id === 8)!;
  const selection = { templateId: 8, revision: template.revision };
  return { ...selection, confirmation: correctedConfirmation(1, candidate, selection) };
}
it("binds the corrected confirmation to the admin, recipient, bounce, attempt and campaign selection", async () => {
  const input = await correctedInput();
  for (const change of [
    { shopId: 2 },
    { name: "Other" },
    { recipient: "other@example.invalid" },
    { eventKey: "c".repeat(64) },
    { mailId: 44 },
    { lastAttemptId: 17 },
  ]) {
    expect(correctedConfirmation(1, { ...candidate, ...change }, input)).not.toBe(
      input.confirmation,
    );
  }
  for (const change of [{ templateId: 7 }, { revision: "0".repeat(64) }]) {
    expect(correctedConfirmation(1, candidate, { ...input, ...change })).not.toBe(
      input.confirmation,
    );
  }
  expect(correctedConfirmation(2, candidate, input)).not.toBe(input.confirmation);
  expect(correctedConfirmation(1, candidate, input)).toBe(input.confirmation);
});
it.each(["address", "not-eligible", "bounce", "attempt", "template", "admin", "tampered"])(
  "rejects stale corrected preview (%s) before claiming",
  async (change) => {
    const input = await correctedInput();
    if (change === "address")
      fixture.exec("update shops set contact_email='other@example.invalid' where id=1");
    if (change === "not-eligible") fixture.exec("update operator_bounces set mail_id=null");
    if (change === "bounce")
      fixture.prepare("update operator_bounces set event_key=?").run("e".repeat(64));
    if (change === "attempt")
      fixture.exec(
        "insert into operator_mail(shop_id,kind,outcome,created_at) values(1,'notification-repeat','failed','2026-01-01T00:00:00Z')",
      );
    if (change === "template")
      fixture.exec("update email_templates set subject='Changed' where id=8");
    if (change === "tampered") input.confirmation = "0".repeat(64);
    await expect(
      notifyCorrectedOperator(1, change === "admin" ? 2 : 1, input),
    ).rejects.toMatchObject({ status: 409 });
    expect(provider).not.toHaveBeenCalled();
    expect(fixture.prepare("select * from operator_mail where outcome='sending'").all()).toEqual(
      [],
    );
  },
);
it.each(["staging", "development", "disabled", "mail-off"])(
  "refuses corrected repeats when %s",
  async (mode) => {
    const input = await correctedInput();
    if (mode === "development") config.NODE_ENV = "development";
    if (mode === "staging") vi.stubEnv("LOCAL_STAGING", "true");
    if (mode === "disabled") vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "false");
    if (mode === "mail-off") vi.stubEnv("OPERATOR_EMAIL_ENABLED", "false");
    await expect(notifyCorrectedOperator(1, 1, input)).rejects.toMatchObject({ status: 403 });
    expect(provider).not.toHaveBeenCalled();
    expect(staging).not.toHaveBeenCalled();
  },
);
it.each(["accepted", "unknown", "failed"])(
  "reserves only once, stores %s and preserves invitation flags for corrected repeats",
  async (state) => {
    const input = await correctedInput();
    provider.mockImplementation((_to, _subject, _html, options) => {
      if (state === "unknown") options.onUnknown();
      if (state === "accepted") options.onAcceptedId("corrected-id");
      return state === "accepted";
    });
    const attempts = await Promise.allSettled([
      notifyCorrectedOperator(1, 1, input),
      notifyCorrectedOperator(1, 1, input),
    ]);
    expect(attempts.filter((x) => x.status === "fulfilled")).toEqual([
      { status: "fulfilled", value: state },
    ]);
    await expect(notifyCorrectedOperator(1, 1, input)).rejects.toMatchObject({ status: 409 });
    expect(await listCorrectedInvitations(db, 1)).toEqual(
      state === "failed" ? [{ ...candidate, lastAttemptId: 15 }] : [],
    );
    expect(fixture.prepare("select event_key from operator_bounces").all()).toEqual([
      { event_key: candidate.eventKey },
    ]);
    expect(provider).toHaveBeenCalledExactlyOnceWith(
      candidate.recipient,
      "Hello One",
      expect.stringContaining("/edit-shop/1"),
      expect.objectContaining({ automatedOperatorInvitation: true }),
    );
    expect(fixture.prepare("select * from operator_mail where id=15").all()).toEqual([
      expect.objectContaining({
        kind: "notification-repeat",
        outcome: state,
        recipient_digest: createHash("sha256").update(candidate.recipient).digest("hex"),
        provider_message_digest:
          state === "accepted" ? createHash("sha256").update("corrected-id").digest("hex") : null,
      }),
    ]);
    expect(flags()).toEqual([1, 0]);
    if (state === "unknown") {
      const decision = {
        action: "reconcile",
        ...(await preview()).reconcile,
        confirmed: "accepted",
      };
      expect((await call(decision)).status).toBe(200);
      expect((await preview()).state).toBe("accepted");
    }
  },
);
