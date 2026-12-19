import { match } from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";

import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "../db/client.js";
import { operatorPasskeys, passkeyChallenges } from "../db/passkey-schema.js";
import { operatorAccess, operatorHistory, shops, shopSlugs } from "../db/schema.js";
import { logger } from "../lib/logger.js";
import { setAdminShopVisibility, updateAdminShop } from "../repositories/admin-shops.js";
import { operatorContactRoutes } from "../routes/operator-contact.js";
import { lockedShop, requestCode, stageContact } from "../services/operator-access.js";
import { operatorMessage } from "../services/operator-mail.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../services/operator-mail.js", () => ({ operatorMessage: vi.fn(async () => "preview") }));
vi.mock("../repositories/shop-slugs.js", () => ({
  assignCanonicalShopSlug: async () => "fixture",
}));

const app = new Hono().route("/api/v1/operator", operatorContactRoutes);
const old = "old@example.test";
const next = "new@example.test";
const path = "/api/v1/operator/1/confirm";
const post = (token: string, origin = "http://localhost:3000", url = path) =>
  app.request(url, {
    method: "POST",
    headers: { origin, "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
const stage = (email = next) =>
  db.transaction(async (tx) => {
    const shop = await lockedShop(tx, 1);
    return stageContact(tx, shop!, email);
  });

let fixture: DatabaseSync;
const contact = () =>
  fixture.prepare("select contact_email from shops where id=1").get()?.contact_email;
const access = () => fixture.prepare("select kind from operator_access where shop_id=1").all();

// Run Drizzle predicates against an ephemeral SQL fixture. Serialize transactions
// in place of PostgreSQL row locks and translate only the dialect differences.
beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  fixture = new DatabaseSync(":memory:");
  for (const table of [
    operatorPasskeys,
    passkeyChallenges,
    shops,
    operatorAccess,
    operatorHistory,
    shopSlugs,
  ]) {
    const columns = Object.values(getTableColumns(table)).map((c) => '"' + c.name + '"');
    fixture.exec("create table " + getTableName(table) + " (" + columns.join(",") + ")");
  }
  fixture
    .prepare(
      "insert into shops (id, contact_email, visibility, is_active) values (1, ?, 'public', 1), (2, ?, 'public', 1)",
    )
    .run(old, old);
  fixture.prepare("update shops set name='Original', updated_at=?").run(new Date().toISOString());
  fixture.exec("insert into shop_slugs (shop_id,slug) values (1,'original')");
  const mock = drizzle(async (query, params) => {
    if (query.startsWith("select") && query.includes('from "shops"')) match(query, /for update$/);
    const sql = query
      .replace(/ for update$/, "")
      .replace(/\$\d+/g, "?")
      .replace(/\bdefault\b/g, "NULL");
    const rows = fixture
      .prepare(sql)
      .all(...params.map((v) => (typeof v === "boolean" ? Number(v) : v)));
    return {
      rows: rows.map((row) =>
        Object.entries(row).map(([key, value]) =>
          key === "updated_at" && typeof value === "string" ? value.replace(/Z$/, "") : value,
        ),
      ),
    };
  });
  let tail = Promise.resolve();
  Object.assign(db, {
    transaction: (work: (tx: typeof mock) => Promise<unknown>) => {
      const result = tail.then(async () => {
        fixture.exec("begin");
        try {
          const value = await work(mock);
          fixture.exec("commit");
          return value;
        } catch (error) {
          fixture.exec("rollback");
          throw error;
        }
      });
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
  vi.useRealTimers();
});

it("keeps the login destination until explicit confirmation and expires abandoned links", async () => {
  const token = await stage();
  expect((await app.request(path)).status).toBe(404);
  expect((await post(token, "https://foreign.test")).status).toBe(403);
  expect((await post("", undefined, path + "?token=" + token)).status).toBe(401);
  expect((await post(token, undefined, "/api/v1/operator/2/confirm")).status).toBe(401);
  await requestCode(1, "challenge");
  expect(operatorMessage).toHaveBeenCalledWith(expect.anything(), old, "code", expect.anything());
  vi.advanceTimersByTime(1800000);
  expect((await post(token)).status).toBe(401);
  expect(contact()).toBe(old);
});
it("binds the single-use token to both addresses", async () => {
  const token = await stage();
  fixture.exec("update operator_access set next_email='other@example.test'");
  expect((await post(token)).status).toBe(401);
  const another = await stage();
  fixture.exec("update shops set contact_email='admin@example.test'");
  expect((await post(another)).status).toBe(401);
});
it("rejects invalid input without superseding the valid pending address", async () => {
  const token = await stage();
  for (const email of ["invalid", old, "a@example.test,b@example.test"])
    await expect(stage(email)).rejects.toMatchObject({ status: 400 });
  expect((await post(token)).status).toBe(200);
});
it("supersedes, switches once, revokes credentials and sends new codes only to the new contact", async () => {
  const first = await stage("another@example.test");
  const token = await stage();
  expect((await post(first)).status).toBe(401);
  fixture.exec(
    "insert into operator_access (shop_id,kind) values (1,'session'), (1,'code'), (2,'session')",
  );
  fixture.exec("insert into operator_passkeys(shop_id) values(1),(2)");
  const results = await Promise.all([post(token), post(token)]);
  expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 401]);
  expect((await post(token)).status).toBe(401);
  expect(fixture.prepare("select shop_id from operator_passkeys").all()).toEqual([{ shop_id: 2 }]);
  expect(contact()).toBe(next);
  expect(access()).toEqual([]);
  expect(fixture.prepare("select shop_id from operator_access").all()).toEqual([{ shop_id: 2 }]);
  expect(fixture.prepare("select shop_id, changes from operator_history").all()).toEqual([
    { shop_id: 1, changes: JSON.stringify({ contactEmail: { before: old, after: next } }) },
  ]);
  expect(operatorMessage).toHaveBeenCalledExactlyOnceWith(expect.anything(), old, "changed");
  await requestCode(1, "challenge");
  expect(operatorMessage).toHaveBeenLastCalledWith(
    expect.anything(),
    next,
    "code",
    expect.anything(),
  );
});
it("serializes dashboard changes, including a return to the original address", async () => {
  const token = await stage();
  await updateAdminShop(1, { description: "edited" });
  await updateAdminShop(1, { contactEmail: old });
  expect(contact()).toBe(old);
  expect(access()).toHaveLength(1);
  fixture.exec("insert into operator_access (shop_id,kind) values (1,'session'), (1,'code')");
  const [, response] = await Promise.all([
    updateAdminShop(1, { contactEmail: "admin@example.test" }),
    post(token),
  ]);
  expect(response.status).toBe(401);
  expect(contact()).toBe("admin@example.test");
  expect(access()).toEqual([]);
  await updateAdminShop(1, { contactEmail: old });
  expect((await post(token)).status).toBe(401);
  await updateAdminShop(1, { contactEmail: "" });
  expect(contact()).toBeNull();
});
it("revokes on unpublishing even if republished", async () => {
  const token = await stage();
  await setAdminShopVisibility(1, "onhold");
  expect(access()).toEqual([]);
  expect((await post(token)).status).toBe(401);
  await setAdminShopVisibility(1, "public");
  expect((await post(token)).status).toBe(401);
});
it("rolls back a history failure and does not notify", async () => {
  const token = await stage();
  fixture.exec(
    "create trigger fail before insert on operator_history begin select raise(abort,'fixture'); end",
  );
  expect((await post(token)).status).toBe(500);
  expect(contact()).toBe(old);
  expect(access()).toHaveLength(1);
  expect(operatorMessage).not.toHaveBeenCalled();
});
it("keeps committed changes and redacts notification failures", async () => {
  const token = await stage();
  vi.mocked(operatorMessage).mockRejectedValueOnce(Error(token));
  const result = await post(token);
  expect(result.status).toBe(200);
  expect(result.headers.get("cache-control")).toBe("no-store");
  expect(await result.json()).toEqual({ data: { ok: true } });
  expect(contact()).toBe(next);
  expect(logger.error).toHaveBeenCalledOnce();
  expect(JSON.stringify(vi.mocked(logger.error).mock.calls)).not.toContain(token);
});

it("rejects a stale dashboard form after confirmation even within the same millisecond", async () => {
  const snapshot = {
    expectedUpdatedAt: new Date().toISOString(),
    contactEmail: old,
    shipping: "edited",
  };
  expect((await post(await stage())).status).toBe(200);
  await expect(updateAdminShop(1, snapshot)).rejects.toMatchObject({
    status: 409,
    code: "SHOP_STALE",
  });
  expect(contact()).toBe(next);
  expect(fixture.prepare("select shipping from shops where id=1").get()?.shipping).toBeNull();
});
it("invalidates pending confirmations when the dashboard writes first", async () => {
  const token = await stage();
  const snapshot = {
    expectedUpdatedAt: new Date().toISOString(),
    contactEmail: "admin@example.test",
  };
  const saved = await updateAdminShop(1, snapshot);
  expect((await post(token)).status).toBe(401);
  expect(contact()).toBe(snapshot.contactEmail);
  await expect(updateAdminShop(1, snapshot)).rejects.toMatchObject({ status: 409 });
  const fresh = { expectedUpdatedAt: saved!.updatedAt.toISOString(), shipping: "fresh" };
  await expect(updateAdminShop(1, fresh)).resolves.toMatchObject({ shipping: "fresh" });
});
it("preserves the canonical path on a shipping edit after an operator rename", async () => {
  fixture.exec("update shops set name='Operator' where id=1");
  const saved = await updateAdminShop(1, { name: "Operator", shipping: "Shipping note" });
  expect(saved?.slug).toBe("original");
  const renamed = await updateAdminShop(1, { name: "Fixture" });
  expect(renamed?.slug).toBe("fixture");
});

it("returns the locked prior state for competing publication attempts", async () => {
  await setAdminShopVisibility(1, "onhold");
  const results = await Promise.all([
    setAdminShopVisibility(1, "public"),
    setAdminShopVisibility(1, "public"),
  ]);
  expect(results).toEqual(["onhold", "public"]);
  expect(await setAdminShopVisibility(99, "public")).toBeNull();
});

it("records changed dashboard content as editorial once, excluding private notes and no-op saves", async () => {
  const update = { description: "New", shopCheckNotes: { focus: ["private"] } };
  await updateAdminShop(1, update);
  await updateAdminShop(1, update);
  expect(fixture.prepare("select shop_id, actor, changes from operator_history").all()).toEqual([
    {
      shop_id: 1,
      actor: "editorial",
      changes: JSON.stringify({ description: { before: null, after: "New" } }),
    },
  ]);
});
