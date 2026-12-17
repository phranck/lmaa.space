import { DatabaseSync } from "node:sqlite";

import { getTableColumns, getTableName, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { bounceFilterSchema } from "@lmaa/contracts";

import { db } from "../db/client.js";
import {
  adminUsers,
  categories,
  operatorBounces,
  operatorMail,
  operatorProfiles,
  shopCategories,
  shopReminders,
  shops,
  shopSlugs,
} from "../db/schema.js";
import type { AuthVariables } from "../middleware/auth.js";
import { shopsRoutes } from "../routes/admin/shops.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../config/env.js", () => ({ env: { NODE_ENV: "test" } }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../services/admin-shops.js", () => ({}));
vi.mock("../repositories/headquarters.js", () => ({
  loadShopHeadquartersMap: async () => new Map(),
}));
vi.mock("../repositories/shop-image.js", async () => {
  const { sql } = await import("drizzle-orm");
  return { shopImage: () => sql`NULL` };
});

const app = new Hono<{ Variables: AuthVariables }>()
  .use("*", async (c, next) => {
    c.set(
      "role",
      c.req.header("role") === "moderator"
        ? "moderator"
        : c.req.header("role") === "owner"
          ? "owner"
          : "admin",
    );
    await next();
  })
  .route("/", shopsRoutes);

const latest = { occurredAt: "2026-12-16T20:00:00.000Z", type: "soft", reason: "Mailbox full" };
let fixture: DatabaseSync;
const dialect = new PgDialect();
const execute = vi.fn(async (query: SQL) => {
  const { sql, params } = dialect.sqlToQuery(query);
  // Keep the joins, filters, ordering and projections intact in this isolated fixture.
  const statement = sql
    .replaceAll(" AT TIME ZONE 'UTC'", "")
    .replaceAll("::json", "")
    .replaceAll("json_agg(", "json_group_array(")
    .replaceAll("json_build_object(", "json_object(")
    .replace(/\$\d+/g, "?");
  return fixture
    .prepare(statement)
    .all(...params.map((value) => (value == null ? null : String(value))))
    .map((row) => {
      for (const field of ["categories", "reminder", "latestBounce"])
        if (typeof row[field] === "string") row[field] = JSON.parse(row[field]);
      return row;
    });
});
beforeEach(() => {
  fixture = new DatabaseSync(":memory:");
  fixture.function("to_char", (value, _pattern) => value);
  for (const table of [
    shops,
    adminUsers,
    categories,
    shopCategories,
    shopReminders,
    shopSlugs,
    operatorBounces,
    operatorMail,
    operatorProfiles,
  ]) {
    const cols = Object.values(getTableColumns(table)).map(
      (c) => '"' + c.name + '"' + (c.name === "id" ? " integer primary key" : ""),
    );
    fixture.exec("create table " + getTableName(table) + " (" + cols.join(",") + ")");
  }
  fixture.exec(`
 insert into shops(id,name,visibility) values (1,'A','public'),(2,'B','onhold'),(3,'C','public');
 insert into categories(id,name,slug) values(1,'One','one'),(2,'Two','two');
 insert into shop_categories(shop_id,category_id) values(1,1),(1,2);
 insert into operator_bounces(event_key,shop_id,occurred_at,type,reason,mail_id) values
 ('1111111111111111111111111111111111111111111111111111111111111111',1,'2026-12-16T20:00:00.000Z','hard','Tie',null),
 ('1313131313131313131313131313131313131313131313131313131313131313',1,'2026-12-15T20:00:00.000Z','hard','Older event',null),
 ('1212121212121212121212121212121212121212121212121212121212121212',1,'2026-12-16T20:00:00.000Z','soft','Mailbox full',null),
 ('1414141414141414141414141414141414141414141414141414141414141414',2,'2026-12-16T20:00:00.000Z','hard','Unknown mailbox',9921);`);
  execute.mockClear();
  Object.assign(db, { execute });
});
afterEach(() => fixture.close());
async function data(path: string, role = "admin") {
  const res = await app.request("/shops" + path, { headers: { role } });
  expect(res.status).toBe(200);
  return (await res.json()).data;
}
it.each(["admin", "owner"])(
  "shows only the latest sanitized bounce on list and detail for %s",
  async (role) => {
    const list = await data("", role);
    expect(list).toHaveLength(3);
    expect(list[0].categories).toHaveLength(2);
    expect.soft(list[0].latestBounce).toEqual(latest);
    expect.soft((await data("/1", role)).latestBounce).toEqual(latest);
    expect.soft(list[2].latestBounce).toBeNull();
    expect.soft((await data("/3", role)).latestBounce).toBeNull();
    expect(JSON.stringify(list)).not.toContain("12".repeat(32));
    expect(JSON.stringify(list)).not.toContain("9921");
    expect(execute).toHaveBeenCalledTimes(3);
  },
);
it.each([
  ["all", [1, 2, 3]],
  ["with", [1, 2]],
  ["without", [3]],
  ["hard", [2]],
  ["soft", [1]],
  ["hard&visibility=public", []],
  ["with&visibility=public", [1]],
] as const)("filters shops by latest bounce only: %s", async (filter, expected) => {
  const rows = await data("?bounce=" + filter);
  expect(rows.map((row: { id: number }) => row.id)).toEqual(expected);
});
it("rejects unknown bounce filters before querying", async () => {
  const res = await app.request("/shops?bounce=invalid");
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({
    error: { code: "INVALID_BOUNCE_FILTER", errorId: expect.any(String) },
  });
  expect(execute).not.toHaveBeenCalled();
});
it("keeps events and bounce filters out of moderator access", async () => {
  expect((await data("", "moderator"))[0].latestBounce).toBeUndefined();
  expect((await data("/1", "moderator")).latestBounce).toBeUndefined();
  const response = await app.request("/shops?bounce=with", { headers: { role: "moderator" } });
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({
    error: { code: "BOUNCE_FILTER_FORBIDDEN", errorId: expect.any(String) },
  });
  expect(execute).toHaveBeenCalledTimes(2);
  for (const [query] of execute.mock.calls)
    expect(dialect.sqlToQuery(query).sql).not.toContain("operator_bounces");
});

it("accepts only documented bounce filters in the shared admin contract", () => {
  for (const filter of ["all", "with", "without", "hard", "soft"])
    expect(bounceFilterSchema.safeParse(filter).success).toBe(true);
  for (const filter of ["", "other", null, ["with"]])
    expect(bounceFilterSchema.safeParse(filter).success).toBe(false);
});

it("accepts corrected only for admins and owners and excludes unverified historic bounces", async () => {
  expect(bounceFilterSchema.safeParse("corrected").success).toBe(true);
  const denied = await app.request("/shops?bounce=corrected", { headers: { role: "moderator" } });
  expect(denied.status).toBe(403);
  expect(execute).not.toHaveBeenCalled();
  const { installCorrectionFunctions } =
    await import("../repositories/operator-corrections.fixture.js");
  installCorrectionFunctions(fixture);
  expect(await data("?bounce=corrected")).toEqual([]);
  const { recipientDigest } = await import("../repositories/operator-corrections.js");
  fixture.exec(`
    update shops set contact_email='verified@example.test', is_active=1;
    insert into shop_slugs(shop_id,slug,canonical) values(1,'shop',1);
    insert into operator_profiles(shop_id,invitation_sent,invitation_state) values(1,1,'accepted');
    insert into operator_mail(id,shop_id,kind,outcome,created_at,recipient_digest)
      values(99,1,'invitation','accepted','2026-12-16T19:00:00.000Z','${recipientDigest("old@example.test")}');
    update operator_bounces set mail_id=99 where event_key='${"12".repeat(32)}';
  `);
  const matches = await data("?bounce=corrected&visibility=public", "owner");
  expect(matches).toEqual([expect.objectContaining({ id: 1, latestBounce: latest })]);
  expect(await data("?bounce=corrected&visibility=onhold")).toEqual([]);
  fixture.exec(`insert into operator_mail(id,shop_id,kind,outcome,created_at,recipient_digest)
    values(100,1,'notification-repeat','accepted','2026-12-17T19:00:00.000Z','${recipientDigest("verified@example.test")}')`);
  expect(await data("?bounce=corrected")).toEqual([]);
  expect((await data("?bounce=with"))[0].latestBounce).toEqual(latest);
});

it("omits historical review fields from both shop projections", async () => {
  for (const shop of [(await data(""))[0], await data("/1")]) {
    expect(shop.id).toBe(1);
    expect(shop).not.toHaveProperty("reviewData");
    expect(shop).not.toHaveProperty("needsReview");
  }
});
