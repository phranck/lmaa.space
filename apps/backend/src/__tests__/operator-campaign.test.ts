import { createHash } from "node:crypto";

import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

type Row = {
  id: number;
  email: string;
  state: string;
  at: string | null;
  visible: boolean;
  slug: string | null;
  active: boolean;
};
const rows = new Map<number, Row>();
const history: unknown[][] = [];
const past = new Date(Date.now() - 1200000).toISOString();
const queries: { sql: string; params: unknown[] }[] = [];
const shopUrl = "https://shop.example.test";
const settings = new Map<string, string>();
function template(
  id: number,
  name: string,
  isSystemTemplate = true,
  bodyText = "Hello {{shopName}} [Edit]({{editorUrl}})",
) {
  return {
    id,
    name,
    subject: name,
    headerBannerUrl: null,
    headerText: null,
    bodyText,
    footerBannerUrl: null,
    footerText: null,
    isSystemTemplate,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
}
const standard = template(1, "Shop · Deinen Eintrag bei lmaa.space bearbeiten");
const templates: ReturnType<typeof template>[] = [];
const selection = (t = standard) => ({
  templateId: t.id,
  revision: createHash("sha256").update(JSON.stringify(t)).digest("hex"),
});
const transactionQueries: string[] = [];
const makeFixture = (inTransaction: boolean) =>
  drizzle(async (sql, params) => {
    if (inTransaction) transactionQueries.push(sql);
    if (sql.startsWith('delete from "app_settings"')) {
      settings.delete(params[0]);
      return { rows: [] };
    }
    queries.push({ sql, params });
    if (sql.includes('from "app_settings"'))
      return { rows: settings.has(params[0]) ? [[settings.get(params[0])]] : [] };
    if (sql.startsWith('insert into "app_settings"')) {
      settings.set(params[0], params[1]);
      return { rows: [] };
    }
    if (sql.includes('"operator_template_bindings"')) {
      if (params[0] !== "invitation" || params.length !== 1) throw new Error("Unexpected purpose");
      return { rows: templates.filter((t) => t.id === standard.id).map((t) => Object.values(t)) };
    }
    if (sql.includes('from "email_templates"')) {
      const found = params.length ? templates.filter((t) => t.id === params[0]) : templates;
      return { rows: found.map((t) => Object.values(t)) };
    }
    if (sql.startsWith('insert into "operator_mail"')) {
      if (!sql.includes("returning")) {
        history.push(params);
        return { rows: [] };
      }
      const [shopId, kind, outcome, at, digest] = params;
      expect(outcome).toBe("sending");
      expect(at).toBe(rows.get(shopId)?.at);
      expect(digest).toBe(
        createHash("sha256").update(rows.get(shopId)!.email.toLowerCase()).digest("hex"),
      );
      const id = history.push([shopId, kind, outcome]);
      return { rows: [[id]] };
    }
    if (sql.startsWith('update "operator_mail"')) {
      // The fixture starts with unresolved profiles but no historic mail rows.
      if (sql.includes('"created_at"')) return { rows: [] };
      const [shopId, id, expected] = params.slice(-3);
      const mail = history[id - 1];
      if (mail && mail[0] === shopId && mail[2] === expected) {
        mail[2] = params[0];
        if (sql.includes('"provider_message_digest"')) mail[3] = params[1];
      }
      return { rows: [] };
    }
    if (sql.startsWith('insert into "operator_profiles"')) return { rows: [] };
    if (sql.includes('from "shops"')) {
      const activeOnly = sql.includes('"is_active" = $') && params.at(-1) === true;
      if (sql.includes("for update")) {
        if (params[1] !== "public") throw new Error("Missing visibility check");
        const row = rows.get(params[0]);
        if (!row?.visible || (activeOnly && !row.active)) return { rows: [] };
        return {
          rows: [
            sql.includes("inner join")
              ? [row.id, "Shop", row.email, row.slug, shopUrl]
              : [row.id, "Shop", shopUrl, row.email],
          ],
        };
      }
      const publicOnly = sql.includes('"shops"."visibility" = $1') && params[0] === "public";
      const requireActive = sql.includes('"shops"."is_active" = $2') && params[1] === true;
      return {
        rows: Array.from(rows.values())
          .filter((row) => (!publicOnly || row.visible) && (!requireActive || row.active))
          .map((row) => [
            row.id,
            "Shop",
            ...(sql.includes('"shops"."url"') ? [shopUrl] : []),
            row.email,
            row.slug,
            row.state,
            row.at?.slice(0, -1) ?? null,
          ]),
      };
    }
    if (sql.startsWith('update "operator_profiles"')) {
      const row = rows.get(params[2])!;
      if (params[0] === "sending") {
        const retry = params.includes("failed");
        if (row.state !== (retry ? "failed" : "pending") || (retry && params[4] !== row.at))
          return { rows: [] };
        row.at = params[1];
      } else if (sql.includes("returning")) {
        if (row.at !== params[4] || !params.slice(5).includes(row.state)) return { rows: [] };
      } else if (row.state !== "sending" || row.at !== params[4]) return { rows: [] };
      row.state = params[0] === "sending" ? params[0] : params[1];
      return { rows: [[row.id]] };
    }
    throw new Error("Unexpected query");
  });
const fixture = makeFixture(false);
const tx = makeFixture(true);
async function load(environment = "production", databaseUrl = "postgres://localhost/isolated") {
  vi.resetModules();
  vi.doMock("../config/env.js", () => ({
    env: {
      NODE_ENV: environment,
      SMTP2GO_API_KEY: "fixture",
      EMAIL_FROM: "sender@example.invalid",
      DATABASE_URL: databaseUrl,
      DASHBOARD_URL: "http://localhost:3001",
      FRONTEND_URL: "http://localhost:3000",
    },
  }));
  vi.doMock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
  vi.doMock("../db/client.js", () => ({
    db: Object.assign(fixture, {
      transaction: (run: (tx: typeof fixture) => Promise<unknown>) => run(tx),
    }),
  }));
  const sink = vi.fn(
    (
      _to: string,
      _subject: string,
      _html: string,
      _options: { onUnknown: () => void },
    ): boolean | Promise<boolean> => {
      throw new Error("Unexpected send");
    },
  );
  vi.doMock("../services/email.js", () => ({
    sendMail: sink,
    sendStagingCode: sink,
    stagingCodeAllowed: () => true,
  }));
  const { operatorCampaignRoutes } = await import("../routes/admin/operator-campaign.js");
  const app = new Hono<{ Variables: { role: string; adminId: number } }>();
  app.use("*", async (c, next) => {
    c.set("adminId", 42);
    c.set("role", c.req.header("role") ?? "admin");
    await next();
  });
  app.route("/", (await import("../routes/admin/settings.js")).settingsRoutes);
  app.route("/campaign", operatorCampaignRoutes);
  const save = (choice: ReturnType<typeof selection>, role = "admin") =>
    app.request("/campaign/templates?mode=" + (environment === "production" ? "live" : "preview"), {
      method: "PUT",
      headers: { "content-type": "application/json", origin: "http://localhost:3001", role },
      body: JSON.stringify(choice),
    });
  const post = (
    id: number,
    body: { action: string; at?: unknown; confirmed?: string } = { action: "invite" },
    choice = selection(),
  ) =>
    app.request("/campaign/" + id + "?mode=live", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3001" },
      body: JSON.stringify(body.action === "reconcile" ? body : { ...body, ...choice }),
    });
  return { app, save, post, sink, ...(await import("../services/operator-mail.js")) };
}
beforeEach(() => {
  vi.stubEnv("LOCAL_STAGING", "false");
  vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "true");
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "true");
  queries.length = 0;
  transactionQueries.length = 0;
  rows.clear();
  settings.clear();
  templates.length = 0;
  templates.push(
    standard,
    template(18, "Renamed (2)"),
    template(19, "Renamed (1)", true, "{{code}}"),
    template(25, "Custom", false),
  );
  history.length = 0;
  for (const [index, state] of [
    "pending",
    "failed",
    "unknown",
    "sending",
    "accepted",
    "pending",
    "pending",
    "pending",
  ].entries()) {
    const id = index + 1;
    rows.set(id, {
      id,
      state,
      at: state === "pending" ? null : past,
      email: id === 6 ? "bad" : id === 7 ? "real@example.invalid" : "test@example.test",
      visible: true,
      slug: "slug",
      active: true,
    });
  }
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it("suppresses automatic responses on both initial batch and retry SMTP2GO requests", async () => {
  const { post, sink } = await load();
  let count = 0;
  const network = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ data: { succeeded: 1, failed: 0, email_id: "fixture-" + ++count } }),
  );
  vi.stubGlobal("fetch", network);
  sink.mockImplementation(
    (await vi.importActual<typeof import("../services/email.js")>("../services/email.js")).sendMail,
  );
  expect((await post(1)).status).toBe(200);
  expect((await post(2, { action: "retry", at: past })).status).toBe(200);
  expect(network).toHaveBeenCalledTimes(2);
  const expected = [1, 2].map((n) =>
    createHash("sha256")
      .update("fixture-" + n)
      .digest("hex"),
  );
  expect(history.map((row) => row[3])).toEqual(expected);
  for (const [, request] of network.mock.calls) {
    expect.soft(JSON.parse(request.body as string).custom_headers).toEqual([
      { header: "Auto-Submitted", value: "auto-generated" },
      { header: "X-Auto-Response-Suppress", value: "OOF, AutoReply" },
    ]);
  }
});
it("locks down the admin route and refuses unrelated actions", async () => {
  const { app, post } = await load();
  expect((await app.request("/campaign", { headers: { role: "moderator" } })).status).toBe(403);
  expect((await post(1, { action: "code" })).status).toBe(400);
  expect((await (await app.request("/campaign/mode")).json()).data).toBe("live");
  expect(
    (await app.request("/campaign", { headers: { origin: "https://other.invalid" } })).status,
  ).toBe(403);
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "false");
  expect((await (await app.request("/campaign/mode")).json()).data).toBeNull();
  expect((await app.request("/campaign")).status).toBe(403);
  expect((await post(1)).status).toBe(403);
  expect(history).toEqual([]);
});
it("rechecks the reviewed shops, shares claims and resumes without replay after restart", async () => {
  const { app, post, sink } = await load();
  sink.mockReturnValue(true);
  const preview = await app.request("/campaign");
  expect(preview.status).toBe(200);
  expect((await preview.json()).data.map((row: Row) => row.state)).toEqual([
    "pending",
    "failed",
    "unknown",
    "unknown",
    "accepted",
    "missing",
    "pending",
    "pending",
  ]);
  rows.get(8)!.visible = false;
  rows.get(7)!.email = "invalid";
  await Promise.all([
    post(1),
    post(1),
    post(2),
    post(3),
    post(4),
    post(5),
    post(6),
    post(7),
    post(8),
  ]);
  expect(sink).toHaveBeenCalledTimes(1);
  expect(history).toEqual([[1, "invitation", "accepted"]]);
  const restarted = await load();
  restarted.sink.mockReturnValue(true);
  await restarted.post(1);
  await restarted.post(2, { action: "retry", at: past });
  await restarted.post(2, { action: "retry", at: past });
  expect(history).toEqual([
    [1, "invitation", "accepted"],
    [2, "invitation", "accepted"],
  ]);
});
it("requires confirmation for the reviewed attempt before retry", async () => {
  const { post, sink } = await load();
  sink.mockReturnValue(true);
  const resolve = (id: number, confirmed: string, at = past) =>
    post(id, { action: "reconcile", confirmed, at });
  const fresh = new Date().toISOString();
  rows.get(4)!.at = fresh;
  expect((await resolve(4, "failed", fresh)).status).toBe(409);
  expect((await resolve(3, "failed", fresh)).status).toBe(409);
  rows.get(4)!.at = past;
  expect((await resolve(4, "accepted")).status).toBe(200);
  expect((await resolve(4, "failed")).status).toBe(409);
  expect((await resolve(3, "failed")).status).toBe(200);
  await post(3);
  expect(history).toEqual([
    [4, "reconciliation", "accepted"],
    [3, "reconciliation", "failed"],
  ]);
  await post(3, { action: "retry", at: past });
  expect(rows.get(3)?.state).toBe("accepted");
});
it("requires a separate campaign switch and isolates mixed provider outcomes", async () => {
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "true");
  vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "false");
  const { app, post, sink } = await load();
  expect((await (await app.request("/campaign/mode")).json()).data).toBeNull();
  expect((await post(1)).status).toBe(403);
  expect(sink).not.toHaveBeenCalled();
  vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "true");
  sink
    .mockReturnValueOnce(true)
    .mockReturnValueOnce(false)
    .mockImplementationOnce((_to, _subject, _html, options) => {
      options.onUnknown();
      return false;
    });
  for (const id of [1, 7, 8, 1, 7, 8]) await post(id);
  expect(history).toEqual([
    [1, "invitation", "accepted"],
    [7, "invitation", "failed"],
    [8, "invitation", "unknown"],
  ]);
  sink.mockReturnValueOnce(true);
  for (const id of [1, 7, 8]) await post(id, { action: "retry", at: rows.get(id)?.at });
  expect(sink).toHaveBeenCalledTimes(4);
  expect(history.at(-1)).toEqual([7, "invitation", "accepted"]);
});
it("excludes inactive public shops from listing, approval, dispatch, retry and reconciliation", async () => {
  const { campaign, post, inviteOperator } = await load();
  expect((await campaign()).length).toBe(8);
  for (const row of rows.values()) row.active = false;
  expect.soft(await campaign()).toEqual([]);
  expect.soft(await inviteOperator(8, "approval")).toBeUndefined();
  await post(1);
  await post(2, { action: "retry", at: past });
  expect
    .soft((await post(3, { action: "reconcile", confirmed: "accepted", at: past })).status)
    .toBe(409);
  expect(history).toEqual([]);
});
it.each(["development", "test"])(
  "disables all campaign endpoints in %s even with both switches enabled",
  async (environment) => {
    const { app, post, sink } = await load(environment);
    expect((await (await app.request("/campaign/mode")).json()).data).toBeNull();
    expect((await app.request("/campaign")).status).toBe(403);
    expect((await post(1)).status).toBe(403);
    expect((await post(2, { action: "retry", at: past })).status).toBe(403);
    expect((await post(3, { action: "reconcile", at: past, confirmed: "failed" })).status).toBe(
      403,
    );
    expect(sink).not.toHaveBeenCalled();
    expect(queries).toEqual([]);
  },
);
it("shows matching read-only batches to local Grat admins and owners without dispatch", async () => {
  rows.get(8)!.active = false;
  rows.get(1)!.visible = false;
  rows.get(7)!.slug = null;
  const live = await load();
  const expected = await (await live.app.request("/campaign")).json();
  queries.length = 0;
  vi.stubEnv("LOCAL_STAGING", "true");
  vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "false");
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "false");
  const { app, post, sink } = await load("development", "postgres://macserver.fritz.box:5432/lmaa");
  for (const role of ["admin", "owner"]) {
    const headers = { role };
    expect((await (await app.request("/campaign/mode", { headers })).json()).data).toBe("preview");
    const result = await (await app.request("/campaign", { headers })).json();
    expect(result).toEqual(expected);
    expect(result.data.map(({ id, state }: Row) => [id, state])).toEqual([
      [2, "failed"],
      [3, "unknown"],
      [4, "unknown"],
      [5, "accepted"],
      [6, "missing"],
      [7, "skipped"],
    ]);
    expect(JSON.stringify(result)).not.toContain("@");
  }
  for (const headers of [
    new Headers({ role: "moderator" }),
    new Headers({ origin: "https://other.invalid" }),
    new Headers({ "x-forwarded-host": "localhost" }),
  ]) {
    expect((await app.request("/campaign", { headers })).status).toBe(403);
  }
  vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "true");
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "true");
  expect((await post(7)).status).toBe(403);
  expect((await post(2, { action: "retry", at: past })).status).toBe(403);
  expect((await post(3, { action: "reconcile", at: past, confirmed: "failed" })).status).toBe(403);
  expect(
    (
      await app.request("/campaign/7?mode=preview", {
        method: "POST",
        headers: { origin: "http://localhost:3001", "content-type": "application/json" },
        body: JSON.stringify({ action: "invite" }),
      })
    ).status,
  ).toBe(403);
  expect(queries).toHaveLength(2);
  for (const { sql, params } of queries) {
    expect(params).toEqual(["public", true]);
    expect(sql).toMatch(/^select /);
    expect(sql).toContain('left join "shop_slugs"');
    expect(sql).toContain('where ("shops"."visibility" = $1 and "shops"."is_active" = $2)');
    expect(sql).not.toContain("for update");
  }
  expect(sink).not.toHaveBeenCalled();
});

it("blocks production when LOCAL_STAGING overrides both enabled switches", async () => {
  vi.stubEnv("LOCAL_STAGING", "true");
  const { app, post, sink } = await load("production", "postgres://macserver.fritz.box:5432/lmaa");
  expect.soft((await (await app.request("/campaign/mode")).json()).data).toBeNull();
  expect.soft((await app.request("/campaign")).status).toBe(403);
  expect.soft((await post(1)).status).toBe(403);
  expect.soft((await post(2, { action: "retry", at: past })).status).toBe(403);
  expect
    .soft((await post(3, { action: "reconcile", at: past, confirmed: "failed" })).status)
    .toBe(403);
  expect.soft(sink).not.toHaveBeenCalled();
  expect(queries).toEqual([]);
});

it("saves compatible campaign templates independently on staging without delivery or claims", async () => {
  vi.stubEnv("LOCAL_STAGING", "true");
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "false");
  vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "false");
  const { app, sink, save } = await load("development", "postgres://macserver.fritz.box:5432/lmaa");
  const read = async () => (await (await app.request("/campaign/templates")).json()).data;
  const data = await read();
  expect(data.saved).toBeNull();
  expect(
    data.templates.map((t: { id: number; isDefault: boolean }) => [t.id, t.isDefault]),
  ).toEqual([
    [1, true],
    [18, false],
    [19, false],
    [25, false],
  ]);
  expect(data.templates[2].issues).toContainEqual({
    code: "unsupported_placeholders",
    field: "bodyText",
    placeholders: ["{{code}}"],
  });
  expect((await save(selection(templates[1]), "moderator")).status).toBe(403);
  expect((await save(selection(templates[2]))).status).toBe(422);
  expect(settings.size).toBe(0);
  expect((await save(selection(templates[1]), "owner")).status).toBe(200);
  expect((await read()).saved).toBe("18");
  expect((await save(selection(templates[3]))).status).toBe(200);
  expect([...settings]).toEqual([["notifications.operatorCampaign.templateId", "25"]]);
  expect(
    queries
      .filter((q) => !q.sql.startsWith("select "))
      .every((q) => q.sql.startsWith('insert into "app_settings"')),
  ).toBe(true);
  expect(sink).not.toHaveBeenCalled();
});
it("uses the chosen renamed system template without a default for initial and retry mail", async () => {
  templates.shift();
  const { app, save, post, sink } = await load();
  const data = (await (await app.request("/campaign/templates")).json()).data;
  expect(data.templates.some((t: { isDefault: boolean }) => t.isDefault)).toBe(false);
  const chosen = { templateId: data.templates[0].id, revision: data.templates[0].revision };
  expect((await post(1, { action: "invite" }, chosen)).status).toBe(409);
  expect((await save(chosen)).status).toBe(200);
  sink.mockReturnValue(true);
  expect((await post(1, { action: "invite" }, chosen)).status).toBe(200);
  expect((await post(2, { action: "retry", at: past }, chosen)).status).toBe(200);
  expect(sink.mock.calls.map((call) => call[1])).toEqual(["Renamed (2)", "Renamed (2)"]);
  expect(sink.mock.calls[0][2]).toContain("http://localhost:3000/edit-shop/1");
  expect(sink.mock.calls[1][2]).toContain("http://localhost:3000/edit-shop/2");
  expect(queries.some((q) => q.sql.includes('where "email_templates"."name"'))).toBe(false);
});
it("stops a batch before claiming when settings, content or availability change", async () => {
  const { save, post, sink } = await load();
  const choice = selection(templates[3]);
  expect((await save(choice)).status).toBe(200);
  expect((await post(1)).status).toBe(409);
  templates[3].subject = "Changed";
  expect((await post(1, { action: "invite" }, choice)).status).toBe(409);
  templates[3].bodyText = "{{code}}";
  expect((await post(1, { action: "invite" }, selection(templates[3]))).status).toBe(422);
  templates.pop();
  expect((await post(1, { action: "invite" }, choice)).status).toBe(409);
  expect((await post(1)).status).toBe(409);
  expect(rows.get(1)?.state).toBe("pending");
  expect(history).toEqual([]);
  expect(sink).not.toHaveBeenCalled();
});

it.each(["PUT", "DELETE"])("rejects generic %s for the campaign setting", async (method) => {
  const { app } = await load();
  const key = "notifications.operatorCampaign.templateId";
  settings.set(key, "18");
  const response = await app.request("/settings", {
    method,
    body: JSON.stringify({ key, value: "19" }),
  });
  expect(response.status).toBe(403);
  expect(settings.get(key)).toBe("18");
  expect(queries).toEqual([]);
});
it("locks the reviewed template and writes the setting in one transaction", async () => {
  const { save } = await load();
  const choice = selection(templates[1]);
  expect((await save(choice)).status).toBe(200);
  expect(transactionQueries).toEqual([
    expect.stringMatching(/from "email_templates".*for share/),
    expect.stringMatching(/insert into "app_settings".*on conflict/),
  ]);
  templates[1].subject = "Modified";
  expect((await save(choice)).status).toBe(409);
  expect(transactionQueries).toHaveLength(3);
});

it("requires a reviewed corrected recipient and protects the preview route", async () => {
  const { app, post, sink } = await load();
  const url = "/campaign/corrected";
  expect.soft((await app.request(url, { headers: { role: "moderator" } })).status).toBe(403);
  expect.soft((await app.request(url)).status).toBe(400);
  expect((await post(5, { action: "corrected" })).status).toBe(400);
  expect(sink).not.toHaveBeenCalled();
});

it.each(["live", "preview"])(
  "binds the corrected recipients to the reviewed template in %s",
  async (mode) => {
    const live = mode === "live";
    vi.stubEnv("LOCAL_STAGING", String(!live));
    const row = {
      shopId: 5,
      name: "Shop",
      recipient: "corrected@example.test",
      eventKey: "a".repeat(64),
      mailId: 77,
      lastAttemptId: null,
    };
    const confirmation = "f".repeat(64);
    const sign = vi.fn(() => confirmation);
    const notify = vi.fn(async () => "accepted");
    const list = vi.fn(async () => [row]);
    vi.doMock("../repositories/operator-corrections.js", () => ({
      listCorrectedInvitations: list,
    }));
    vi.doMock("../services/operator-notification.js", () => ({
      correctedConfirmation: sign,
      notifyCorrectedOperator: notify,
    }));
    try {
      const { app, sink } = await load(
        live ? "production" : "development",
        "postgres://macserver.fritz.box:5432/lmaa",
      );
      const choice = selection();
      const url = "/campaign/corrected?templateId=1&revision=" + choice.revision;
      const dispatch = (role: string, extra = {}) =>
        app.request("/campaign/5?mode=live", {
          method: "POST",
          headers: { role, origin: "http://localhost:3001", "content-type": "application/json" },
          body: JSON.stringify({ action: "corrected", ...choice, confirmation, ...extra }),
        });
      expect((await app.request(url, { headers: { role: "moderator" } })).status).toBe(403);
      expect((await dispatch("moderator")).status).toBe(403);
      expect(list).not.toHaveBeenCalled();
      expect((await app.request(url.replace(choice.revision, "0".repeat(64)))).status).toBe(409);
      expect(list).not.toHaveBeenCalled();
      const res = await app.request(url, { headers: { role: "owner" } });
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect((await res.json()).data).toEqual([
        {
          id: 5,
          name: row.name,
          recipient: row.recipient,
          confirmation: live ? confirmation : null,
        },
      ]);
      expect(list).toHaveBeenCalledOnce();
      expect(notify).not.toHaveBeenCalled();
      if (live) {
        expect(sign).toHaveBeenCalledWith(42, row, choice);
        expect((await dispatch("admin", { recipient: "other@example.test" })).status).toBe(400);
        expect(notify).not.toHaveBeenCalled();
        expect((await (await dispatch("admin")).json()).data).toEqual({ state: "accepted" });
        expect(notify).toHaveBeenCalledWith(5, 42, { ...choice, confirmation });
        const { HttpError } = await import("../lib/http.js");
        notify.mockRejectedValueOnce(new HttpError(409, "Changed", "CAMPAIGN_STALE"));
        expect((await dispatch("admin")).status).toBe(409);
      } else {
        expect(sign).not.toHaveBeenCalled();
        expect((await dispatch("owner")).status).toBe(403);
        expect(notify).not.toHaveBeenCalled();
      }
      expect(sink).not.toHaveBeenCalled();
      expect(history).toEqual([]);
    } finally {
      vi.doUnmock("../repositories/operator-corrections.js");
      vi.doUnmock("../services/operator-notification.js");
    }
  },
);
