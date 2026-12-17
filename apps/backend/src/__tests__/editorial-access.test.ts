import { DatabaseSync } from "node:sqlite";

import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { afterEach, beforeEach, it, expect, vi } from "vitest";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import {
  adminUsers,
  categories,
  operatorMail,
  operatorBounces,
  deadLinkReports,
  shopConcernReports,
  shopHeadquarters,
  shopGeoCities,
  shopGeoRegions,
  sessions,
  shops,
  shopSlugs,
  operatorAccess,
  operatorProfiles,
  operatorHistory,
  editorialAccess,
  shopCategories,
  rateLimitEntries,
} from "../db/schema.js";
import { requireAuth } from "../middleware/auth.js";
import { adminOperatorRoutes } from "../routes/admin/operator.js";
import { operatorContactRoutes } from "../routes/operator-contact.js";
import { operatorEditorRoutes } from "../routes/operator-editor.js";
import { operatorRoutes } from "../routes/operator.js";
import { operatorMessage } from "../services/operator-mail.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../services/operator-mail.js", () => ({ operatorMessage: vi.fn() }));
vi.mock("../services/operator-logo.js", () => ({ compactLogo: vi.fn(async () => "preview") }));
vi.mock("../repositories/headquarters.js", () => ({
  loadShopHeadquartersMap: async () => new Map(),
}));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../middleware/rate-limit.js", () => ({
  rateLimit: () => async (_: unknown, next: () => Promise<void>) => next(),
}));

const app = new Hono()
  .use("/admin/*", requireAuth)
  .route("/admin", adminOperatorRoutes)
  .route("/operator", operatorEditorRoutes)
  .route("/operator", operatorContactRoutes)
  .route("/operator", operatorRoutes);
let fixture: DatabaseSync;
beforeEach(() => {
  fixture = new DatabaseSync(":memory:");
  for (const table of [
    adminUsers,
    categories,
    operatorMail,
    operatorBounces,
    deadLinkReports,
    shopConcernReports,
    shopHeadquarters,
    shopGeoCities,
    shopGeoRegions,
    sessions,
    shops,
    shopSlugs,
    operatorAccess,
    operatorProfiles,
    operatorHistory,
    editorialAccess,
    shopCategories,
    rateLimitEntries,
  ]) {
    const cols = Object.values(getTableColumns(table)).map(
      (c) => '"' + c.name + '"' + (c.primary ? " primary key" : ""),
    );
    fixture.exec("create table " + getTableName(table) + " (" + cols.join(",") + ")");
  }
  fixture.exec(`insert into admin_users(id,role) values(1,'owner'),(2,'admin'),(3,'moderator');
 insert into sessions(id,admin_user_id,expires_at) values('owner',1,'2099'),('admin',2,'2099'),('mod',3,'2099');
 insert into shops(id,name,url,is_active,visibility,updated_at,social_media,contact_email) values(1,'One','https://shop.test',1,'public','2026-01-03T00:00:00','[]','one@example.test'),(2,'Two','https://other.test',1,'public','2026-01-03T00:00:00','[]',NULL);
 update shops set created_at=updated_at;
 insert into shop_slugs(shop_id,slug) values(1,'one'),(2,'two');
 insert into operator_access(shop_id,kind) values(1,'code');`);
  const proxy = drizzle(async (q, p) => {
    const stmt = fixture.prepare(
      q
        .replace(/ for (update|share)$/, "")
        .replace(/\$\d+/g, "?")
        .replace(/\bdefault\b/g, "NULL"),
    );
    stmt.setReturnArrays(true);
    const rows = stmt
      .all(...p)
      .map((row) =>
        Object.values(row).map((value) =>
          typeof value === "string" ? value.replace(/Z$/, "") : value,
        ),
      );
    return { rows };
  });
  Object.assign(db, {
    select: proxy.select.bind(proxy),
    delete: proxy.delete.bind(proxy),
    transaction: async (run: (tx: typeof proxy) => Promise<unknown>) => {
      fixture.exec("begin");
      try {
        const result = await run(proxy);
        fixture.exec("commit");
        return result;
      } catch (e) {
        fixture.exec("rollback");
        throw e;
      }
    },
  });
});
afterEach(() => {
  fixture.close();
  vi.clearAllMocks();
});
const issue = (session = "admin", id = 1, origin = new URL(env.DASHBOARD_URL).origin) =>
  app.request("/admin/shops/" + id + "/operator/editor-ticket", {
    method: "POST",
    headers: { origin, cookie: "session=" + session, "content-type": "application/json" },
    body: "{}",
  });
const call = (token: string, path = "", body?: object, id = 1) =>
  app.request("/operator/" + id + path, {
    method: body ? "POST" : "GET",
    headers: {
      origin: new URL(env.FRONTEND_URL).origin,
      "content-type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}),
      cookie: "operator_session_1=" + "a".repeat(64),
    },
    body: JSON.stringify(body),
  });
const exchange = (ticket: string, id = 1) => call("", "/editorial", { ticket }, id);
async function data(res: Response) {
  expect(res.status).toBe(200);
  expect(res.headers.get("set-cookie")).toBeNull();
  expect(res.headers.get("cache-control")).toContain("no-store");
  return ((await res.json()) as { data: Record<string, string> }).data;
}
async function start(role = "admin", id = 1) {
  const { ticket } = await data(await issue(role, id));
  expect(ticket).toMatch(/^[a-f0-9]{64}$/);
  const { token } = await data(await exchange(ticket, id));
  expect(token).toMatch(/^[a-f0-9]{64}$/);
  expect(token).not.toBe(ticket);
  return { token, ticket };
}
it("requires a logged-in editor and the dashboard origin", async () => {
  expect((await issue("unknown")).status).toBe(401);
  expect((await issue("mod")).status).toBe(403);
  expect((await issue("owner", 1, "https://other.invalid")).status).toBe(403);
  fixture.exec("update shops set visibility='onhold'");
  expect((await issue()).status).toBe(401);
});
it("binds a single-use ticket to one shop and separates it from the operator login", async () => {
  const { ticket } = await data(await issue());
  expect((await exchange(ticket, 2)).status).toBe(401);
  expect((await call(ticket)).status).toBe(401);
  const { token } = await data(await exchange(ticket));
  expect((await exchange(ticket)).status).toBe(401);
  expect((await call(token, "", undefined, 2)).status).toBe(401);
  expect((await call("", "", undefined, 1)).status).toBe(401);
  expect((await data(await call(token))).name).toBe("One");
  expect(JSON.stringify(fixture.prepare("select * from editorial_access").all())).not.toContain(
    token,
  );
  await data(await call(token, "/logout", {}));
  expect((await call(token)).status).toBe(401);
  expect(fixture.prepare("select kind from operator_access").all()).toEqual([{ kind: "code" }]);
  expect(operatorMessage).not.toHaveBeenCalled();
});
it("allows owners to edit even without an email and records the editorial actor", async () => {
  const { token } = await start("owner", 2);
  const { revision } = await data(await call(token, "", undefined, 2));
  expect(
    (await data(await call(token, "/logo-preview", { source: "https://image.test" }, 2))).logo,
  ).toBe("preview");
  const saved = await data(await call(token, "", { revision, name: "New" }, 2));
  expect(saved.name).toBe("New");
  expect(fixture.prepare("select actor,shop_id from operator_history").all()).toEqual([
    { actor: "editorial", shop_id: 2 },
  ]);
  expect(operatorMessage).not.toHaveBeenCalled();
});
it.each([
  ["admin", 1, "one@example.test"],
  ["owner", 2, null],
] as const)("exports only the authorized shop for %s", async (role, id, contactEmail) => {
  const { token, ticket } = await start(role, id);
  const snapshot = await data(await call(token, "/export", {}, id));
  expect(snapshot.shop).toMatchObject({ id, contactEmail });
  expect(snapshot.history).toEqual([]);
  expect((await call(ticket, "/export", {}, id)).status).toBe(401);
  expect((await call(token, "/export", {}, id === 1 ? 2 : 1)).status).toBe(401);
  await data(await call(token, "/logout", {}, id));
  expect((await call(token, "/export", {}, id)).status).toBe(401);
  expect(operatorMessage).not.toHaveBeenCalled();
});
it("denies private actions even when operator cookies are also present", async () => {
  const { token } = await start();
  const { revision } = await data(await call(token));
  for (const path of ["/delete-request", "/delete", "/confirm", "/request", "/verify"])
    expect((await call(token, path, { revision })).status, path).toBe(403);
  expect(
    (await call(token, "", { revision, name: "Changed", contactEmail: "other@example.test" }))
      .status,
  ).toBe(403);
  expect(fixture.prepare("select name from shops where id=1").get()?.name).toBe("One");
  expect(operatorMessage).not.toHaveBeenCalled();
});
it.each([
  "update admin_users set role='moderator'",
  "delete from sessions",
  "update sessions set expires_at='2000'",
  "update editorial_access set expires_at='2000'",
  "update shops set is_active=0",
  "update shops set contact_email='new@example.test'",
  "update shops set visibility_changed_at='2026-01-10 10:00:00'",
])("rechecks credentials after %s", async (sql) => {
  const { token } = await start();
  const { ticket } = await data(await issue());
  fixture.exec(sql);
  expect((await call(token, "/export", {})).status).toBe(401);
  expect((await exchange(ticket)).status).toBe(401);
  expect((await call(token)).status).toBe(401);
});
