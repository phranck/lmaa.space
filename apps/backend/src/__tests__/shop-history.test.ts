import { DatabaseSync } from "node:sqlite";

import { getTableColumns, getTableName, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { beforeEach, afterEach, expect, it, vi } from "vitest";

import { db } from "../db/client.js";
import { operatorPasskeys, passkeyChallenges } from "../db/passkey-schema.js";
import {
  shops,
  submissions,
  operatorHistory,
  shopDeletions,
  operatorAccess,
  deadLinkReports,
} from "../db/schema.js";
import type { AuthVariables } from "../middleware/auth.js";
import { findShopByDomain } from "../repositories/public.js";
import { shopsRoutes } from "../routes/admin/shops.js";
import { publicRoutes } from "../routes/public.js";
import { executeSubmissionChain } from "../services/form-submission.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));
vi.mock("../services/operator-mail.js", () => ({ queueInvitation: vi.fn() }));
vi.mock("../services/domain-alert-rules.js", () => ({
  findMatchingDomainAlertRule: async (url: string) =>
    url.includes("utm=1") ? { messageMarkdown: "unrelated rule" } : null,
}));
vi.mock("../repositories/public.js", () => ({
  findShopByDomain: vi.fn(async () => null),
  findPendingSubmissionByDomain: async () => null,
  findRejectedSubmissionByDomain: async () => null,
}));
vi.mock("../middleware/rate-limit.js", () => ({
  rateLimit: () => async (_: unknown, next: () => Promise<void>) => next(),
}));
vi.mock("../services/admin-form-config.js", () => ({
  getManagedPublicFormConfigBySlug: async () => ({
    ok: true,
    data: { isActive: true, rows: [], submissionConfig: { steps: [] } },
  }),
}));
vi.mock("../services/form-validation.js", () => ({
  buildFormValidationSchema: () => ({ safeParse: (data: unknown) => ({ success: true, data }) }),
}));
vi.mock("../services/form-submission.js", () => ({ executeSubmissionChain: vi.fn() }));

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
  .route("/admin", shopsRoutes)
  .route("/", publicRoutes);
let fixture: DatabaseSync;
const changes = {
  name: { before: "Before", after: "After" },
  logo: { before: null, after: "data:image/png;base64,private" },
  secret: { before: "private", after: "private" },
};
beforeEach(() => {
  vi.clearAllMocks();
  fixture = new DatabaseSync(":memory:");
  for (const table of [
    operatorPasskeys,
    passkeyChallenges,
    shops,
    submissions,
    operatorHistory,
    shopDeletions,
    operatorAccess,
    deadLinkReports,
  ]) {
    const cols = Object.values(getTableColumns(table)).map(
      (c) => '"' + c.name + '"' + (c.primary ? " integer primary key" : ""),
    );
    fixture.exec("create table " + getTableName(table) + " (" + cols.join(",") + ")");
  }
  fixture.exec(`insert into shops(id,name,url,contact_email,submission_id,created_at) values(1,'One','https://market.example.org/One','one@example.test',11,'2026-01-03 00:00:00'),(2,'Two','https://market.example.org/Two',NULL,NULL,'2026-01-01 00:00:00');
 insert into submissions(id,status,created_at,reviewed_at) values(11,'approved','2026-01-01 00:00:00','2026-01-02 00:00:00');
 insert into shop_deletions(shop_id,type,shop_name,url,url_key,public_reason,created_at) values(3,'self','Three','https://other.example.org','other.example.org','Neutral','2026-02-01 00:00:00');`);
  fixture
    .prepare(
      "insert into operator_history(id,shop_id,changes,created_at) values(1,2,?,'2026-01-05 00:00:00')",
    )
    .run(JSON.stringify(changes));
  const prepare = (q: string) =>
    fixture.prepare(
      q
        .replace(/ for (update|share)$/, "")
        .replace(/\$\d+/g, "?")
        .replace(/\bdefault\b/g, "NULL")
        .replaceAll("::jsonb", "")
        .replaceAll("strpos(", "instr(")
        .replaceAll("::int", ""),
    );
  const proxy = drizzle(async (q, p) => {
    const stmt = prepare(q);
    stmt.setReturnArrays(true);
    return {
      rows: stmt.all(...p.map((value) => (typeof value === "boolean" ? Number(value) : value))),
    };
  });
  Object.assign(db, {
    select: proxy.select.bind(proxy),
    delete: proxy.delete.bind(proxy),
    execute: async (query: SQL) => {
      const { sql, params } = new PgDialect().sqlToQuery(query);
      return prepare(sql)
        .all(...params.map((v) => (typeof v === "number" ? v : String(v))))
        .map((r) => ({
          ...r,
          changes: typeof r.changes === "string" ? JSON.parse(r.changes) : r.changes,
        }));
    },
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
afterEach(() => fixture.close());
const history = (query = "", role = "admin") =>
  app.request("/admin/shops/history" + query, { headers: { role } });
const remove = () =>
  app.request("/admin/shops/1", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "delete", notes: "internal", publicReason: "Editorial decision" }),
  });
it("limits combined history to admins and owners and rejects invalid filters", async () => {
  expect((await history("", "moderator")).status).toBe(403);
  for (const q of ["?type=other", "?page=0", "?limit=101"])
    expect((await history(q)).status).toBe(400);
});
it("combines, sanitizes and pages edit groups and both deletion types", async () => {
  expect((await remove()).status).toBe(200);
  const res = await history("", "owner");
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  const { data } = await res.json();
  expect(data.total).toBe(3);
  expect(data.items).toMatchObject([
    {
      type: "editorial",
      shopId: 1,
      shopName: "One",
      notes: "internal",
      publicReason: "Editorial decision",
      submittedAt: "2026-01-01T00:00:00.000Z",
      approvedAt: "2026-01-02T00:00:00.000Z",
    },
    { type: "self" },
    { type: "edit", changes: { name: changes.name, logo: { before: false, after: true } } },
  ]);
  expect(JSON.stringify(data)).not.toContain("private");
  for (const item of data.items)
    expect((await (await history("?type=" + item.type)).json()).data).toEqual({
      items: [item],
      total: 1,
    });
  expect((await (await history("?page=2&limit=1")).json()).data).toEqual({
    items: [data.items[1]],
    total: 3,
  });
  expect((await (await history("?page=10&limit=1")).json()).data).toEqual({ items: [], total: 3 });
});
it("distinguishes editorial saves from operator changes and editorial deletions", async () => {
  fixture.exec("update operator_history set actor='editorial'");
  const result = await history("?type=editorial-edit");
  expect(result.status).toBe(200);
  expect((await result.json()).data).toMatchObject({
    total: 1,
    items: [{ id: "editorial-edit:1", changes: { name: changes.name } }],
  });
  for (const type of ["edit", "editorial"])
    expect((await (await history("?type=" + type)).json()).data.total).toBe(0);
});
it("searches shop names and URLs before counting and paging all event types", async () => {
  expect((await remove()).status).toBe(200);
  expect((await history("?q=market", "moderator")).status).toBe(403);
  const search = async (query: string) => {
    const response = await history("?q=" + query, "owner");
    expect(response.status).toBe(200);
    return (await response.json()).data;
  };
  expect(await search("+MaRkEt+&limit=1&page=2")).toMatchObject({
    items: [{ type: "edit" }],
    total: 2,
  });
  expect(await search("market&type=editorial")).toMatchObject({
    items: [{ type: "editorial" }],
    total: 1,
  });
  expect(await search("market&type=self")).toEqual({ items: [], total: 0 });
  expect(await search("HrE")).toMatchObject({ items: [{ type: "self" }], total: 1 });
  expect(await search("+++")).toMatchObject({ total: 3 });
});
it("matches literal punctuation and excludes notes, reasons and change values", async () => {
  fixture.exec("update shops set name='100%_Real' where id=2");
  expect((await remove()).status).toBe(200);
  for (const q of ["%", "_", "internal", "decision", "Before", "private"]) {
    const response = await history("?q=" + encodeURIComponent(q));
    expect(response.status).toBe(200);
    const expected = q === "%" || q === "_" ? [{ shopId: 2 }] : [];
    expect((await response.json()).data).toMatchObject({ items: expected, total: expected.length });
  }
});
it("rolls back editorial deletion if recording the block fails", async () => {
  fixture.exec(
    "create trigger fail before insert on shop_deletions begin select raise(abort,'fixture'); end",
  );
  expect((await remove()).status).toBe(500);
  expect(fixture.prepare("select id from shops where id=1").get()).toBeTruthy();
});
it("blocks both URL checks and direct submissions without disclosing internal fields", async () => {
  expect((await remove()).status).toBe(200);
  const check = async (url: string) =>
    (await (await app.request("/check-url?url=" + encodeURIComponent(url))).json()).data;
  for (const [shopUrl, messageMarkdown] of [
    ["http://www.market.example.org/One/?utm=1#test", "Editorial decision"],
    ["https://other.example.org/", "Neutral"],
  ]) {
    expect(await check(shopUrl)).toEqual({ status: "blocked", messageMarkdown });
    const response = await app.request("/form/test/submit", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ shopUrl }),
    });
    expect(response.status).toBe(409);
    expect((await response.json()).error).toEqual({
      status: "blocked",
      messageMarkdown,
      message: "Diese Shop-URL kann nicht eingereicht werden.",
    });
  }
  for (const url of ["https://market.example.org/Two", "https://third.example.org/One"])
    expect(await check(url)).toEqual({ status: "available" });
  expect(executeSubmissionChain).not.toHaveBeenCalled();
});
it("keeps database errors private and rolls back an audit row on a late failure", async () => {
  fixture.exec(
    "create trigger fail before delete on shops begin select raise(abort,'private'); end",
  );
  const response = await remove();
  expect(response.status).toBe(500);
  expect(fixture.prepare("select * from shop_deletions where shop_id=1").get()).toBeUndefined();
  expect((await response.json()).error).toMatchObject({
    code: "SHOP_DELETION_FAILED",
    errorId: expect.any(String),
  });
  fixture.exec("drop table shop_deletions");
  const res = await history();
  expect(res.status).toBe(500);
  expect((await res.json()).error).toMatchObject({
    code: "SHOP_HISTORY_FAILED",
    errorId: expect.any(String),
  });
});
it("keeps a temporary deletion reversible without inserting a permanent block", async () => {
  const result = await app.request("/admin/shops/1", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "mark_deleted", reason: "internal", publicReason: "ignored" }),
  });
  expect(result.status).toBe(200);
  expect(fixture.prepare("select visibility from shops where id=1").get()?.visibility).toBe(
    "deleted",
  );
  expect(fixture.prepare("select * from shop_deletions where shop_id=1").get()).toBeUndefined();
  expect((await (await history("?type=editorial")).json()).data.total).toBe(0);
});
it("blocks direct submission when a deletion commits during the shop lookup", async () => {
  vi.mocked(findShopByDomain).mockImplementationOnce(async () => {
    expect((await remove()).status).toBe(200);
    return null;
  });
  const res = await app.request("/form/test/submit", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ shopUrl: "https://market.example.org/One" }),
  });
  expect(res.status).toBe(409);
  expect(executeSubmissionChain).not.toHaveBeenCalled();
});
it.each(["notes", "publicReason", "reason"])(
  "rejects manual addresses in %s without writing or echoing them",
  async (field) => {
    const response = await app.request("/admin/shops/1", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "delete", [field]: "Kontakt: one@example.test" }),
    });
    expect(response.status).toBe(400);
    const { error } = await response.json();
    expect(error).toMatchObject({
      code: "SHOP_DELETION_EMAIL",
      message: expect.stringContaining("E-Mail"),
      errorId: expect.any(String),
    });
    expect(JSON.stringify(error)).not.toContain("@");
    expect(fixture.prepare("select * from shops where id=1").get()).toBeTruthy();
    expect(fixture.prepare("select * from shop_deletions where shop_id=1").get()).toBeUndefined();
  },
);
it("never copies addresses from legacy fields and keeps the precise block for sensitive paths", async () => {
  const url = "https://market.example.org/hidden%2540example.test";
  fixture
    .prepare("update shops set name=?,url=?,delete_reason=? where id=1")
    .run("hidden@example.test", url, "hidden&#64;example.test");
  expect(
    (
      await app.request("/admin/shops/1", {
        method: "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "delete" }),
      })
    ).status,
  ).toBe(200);
  expect(
    JSON.stringify(fixture.prepare("select * from shop_deletions where shop_id=1").get()),
  ).not.toMatch(/hidden|@/);
  const items = (await (await history()).json()).data.items;
  for (const item of items.filter((i: { type: string }) => i.type !== "edit"))
    expect(item).not.toHaveProperty("contactEmail");
  for (const [path, status] of [
    [url, "blocked"],
    ["https://market.example.org/other", "available"],
  ]) {
    expect(
      (await (await app.request("/check-url?url=" + encodeURIComponent(path))).json()).data.status,
    ).toBe(status);
  }
});
it("retains contact changes only in the active shop edit history", async () => {
  const diff = { contactEmail: { before: "old@example.test", after: "new@example.test" } };
  fixture.prepare("update operator_history set changes=?").run(JSON.stringify(diff));
  expect((await (await history("?type=edit")).json()).data.items[0].changes).toEqual(diff);
  expect((await (await history("?type=self")).json()).data.items[0]).not.toHaveProperty(
    "contactEmail",
  );
});
it("distinguishes a mention from an address and detects URL-encoded fullwidth separators", async () => {
  const submit = (notes: string) =>
    app.request("/admin/shops/1", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mode: "delete", notes }),
    });
  expect((await submit("hidden%EF%BC%A0example.test")).status).toBe(400);
  expect((await submit("Rückfrage bei @team")).status).toBe(200);
});
it.each([
  "@",
  "Ein @ im Text",
  "(@handle)",
  "@team.shop",
  "a@b",
  "https://market.example.org/@team.shop",
  "https://market.example.org/%40team.shop",
  "https://market.example.org/part@2x",
])("allows non-email text %# unchanged", async (notes) => {
  const res = await app.request("/admin/shops/1", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "delete", notes }),
  });
  expect(res.status).toBe(200);
  expect(fixture.prepare("select notes from shop_deletions where shop_id=1").get()?.notes).toBe(
    notes,
  );
});
it.each([
  "foo+tag%40shop%2Etest",
  "%66oo%2540shop%252Etest",
  "mailto:foo&#x40;shop.test",
  "élève@bücher.test",
  "https://market.example.org/profile/foo%40shop.test",
  "foo&commat;shop&#46;test",
])("rejects embedded addresses %#", async (publicReason) => {
  const res = await app.request("/admin/shops/1", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ mode: "delete", publicReason }),
  });
  expect(res.status).toBe(400);
});
it("keeps legitimate handle URLs readable in the deletion record", async () => {
  const url = "https://market.example.org/@team.shop";
  fixture.prepare("update shops set url=? where id=1").run(url);
  expect((await remove()).status).toBe(200);
  expect(fixture.prepare("select url from shop_deletions where shop_id=1").get()?.url).toBe(url);
});
