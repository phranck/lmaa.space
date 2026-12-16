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
const fixture = drizzle(async (sql, params) => {
  queries.push({ sql, params });
  if (sql.includes('from "email_templates"'))
    return {
      rows: [
        [
          1,
          "Invitation",
          "Invitation",
          null,
          null,
          "Invitation",
          null,
          null,
          true,
          new Date(),
          new Date(),
        ],
      ],
    };
  if (sql.startsWith('insert into "operator_mail"')) {
    history.push(params);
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
async function load(environment = "production", databaseUrl = "postgres://localhost/isolated") {
  vi.resetModules();
  vi.doMock("../config/env.js", () => ({
    env: {
      NODE_ENV: environment,
      DATABASE_URL: databaseUrl,
      DASHBOARD_URL: "http://localhost:3001",
      FRONTEND_URL: "http://localhost:3000",
    },
  }));
  vi.doMock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
  vi.doMock("../db/client.js", () => ({
    db: Object.assign(fixture, {
      transaction: (run: (tx: typeof fixture) => Promise<unknown>) => run(fixture),
    }),
  }));
  const sink = vi.fn(
    (
      _to: string,
      _subject: string,
      _html: string,
      _options: { onUnknown: () => void },
    ): boolean => {
      throw new Error("Unexpected send");
    },
  );
  vi.doMock("../services/email.js", () => ({
    sendMail: sink,
    sendStagingCode: sink,
    stagingCodeAllowed: () => true,
  }));
  vi.doMock("../services/email-renderer.js", () => ({
    renderEmailTemplate: () => ({ subject: "Invitation", html: "Edit shop" }),
  }));
  const { operatorCampaignRoutes } = await import("../routes/admin/operator-campaign.js");
  const app = new Hono<{ Variables: { role: string } }>();
  app.use("*", async (c, next) => {
    c.set("role", c.req.header("role") ?? "admin");
    await next();
  });
  app.route("/campaign", operatorCampaignRoutes);
  const post = (id: number, body: unknown = { action: "invite" }) =>
    app.request("/campaign/" + id + "?mode=live", {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3001" },
      body: JSON.stringify(body),
    });
  return { app, post, sink, ...(await import("../services/operator-mail.js")) };
}
beforeEach(() => {
  vi.stubEnv("LOCAL_STAGING", "false");
  vi.stubEnv("OPERATOR_CAMPAIGN_ENABLED", "true");
  vi.stubEnv("OPERATOR_EMAIL_ENABLED", "true");
  queries.length = 0;
  rows.clear();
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
afterEach(() => vi.unstubAllEnvs());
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
