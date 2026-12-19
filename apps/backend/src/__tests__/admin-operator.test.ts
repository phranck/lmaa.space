import { match } from "node:assert/strict";
import { EventEmitter } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { Readable } from "node:stream";

import { getTableColumns, getTableName } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import sharp from "sharp";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { db } from "../db/client.js";
import { operatorPasskeys, passkeyChallenges } from "../db/passkey-schema.js";
import {
  editorialAccess,
  operatorProfiles,
  operatorHistory,
  operatorAccess,
  shops,
  shopSlugs,
} from "../db/schema.js";
import { updateAdminShop } from "../repositories/admin-shops.js";
import { adminOperatorRoutes } from "../routes/admin/operator.js";
import { authorized, login, requestCode } from "../services/operator-access.js";
import { compactLogo } from "../services/operator-logo.js";
import { operatorMessage } from "../services/operator-mail.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../services/operator-mail.js", () => ({
  operatorMessage: vi.fn(async () => "preview"),
}));
vi.mock("../services/operator-logo.js", () => ({
  compactLogo: vi.fn(),
}));

const { download } = vi.hoisted(() => ({ download: vi.fn() }));
vi.mock("node:https", () => ({ get: download }));
vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));
const app = new Hono<{ Variables: { role: string; adminId: number } }>()
  .use("*", async (c, next) => {
    c.set("adminId", Number(c.req.header("admin-id") ?? 1));
    c.set("role", c.req.header("role") ?? "");
    await next();
  })
  .route("/", adminOperatorRoutes);
function call(action: string, role = "admin", method = "GET", body?: unknown) {
  return app.request("/shops/1/operator/" + action, {
    method,
    headers: { role },
    body: JSON.stringify(body),
  });
}
let fixture: DatabaseSync;
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(compactLogo).mockImplementation(async (source) => (source ? "compact" : null));
  fixture = new DatabaseSync(":memory:");
  for (const table of [
    operatorPasskeys,
    passkeyChallenges,
    editorialAccess,
    operatorProfiles,
    operatorHistory,
    operatorAccess,
    shops,
    shopSlugs,
  ]) {
    const cols = Object.values(getTableColumns(table)).map((c) => '"' + c.name + '"');
    fixture.exec("create table " + getTableName(table) + " (" + cols.join(",") + ")");
  }
  fixture.exec(`create unique index profile_id on operator_profiles(shop_id);
 insert into shops(id,visibility,contact_email,og_image) values(1,'public','one@example.test','original'),(2,'public','two@example.test','other');
 update shops set is_active=1;
 insert into shop_slugs(shop_id,slug) values(1,'fixture');
 insert into operator_access(shop_id,kind) values(1,'contact'),(2,'session');`);
  const mock = drizzle(async (query, params) => {
    if (
      query.startsWith("select") &&
      query.includes('from "shops"') &&
      !query.includes("left join")
    )
      match(query, /for update$/);
    const sql = query
      .replace(/ for update$/, "")
      .replace(/\$\d+/g, "?")
      .replace(/\bdefault\b/g, "NULL");
    const rows = fixture.prepare(sql).all(...params);
    return {
      rows: rows.map((row) =>
        Object.entries(row).map(([key, value]) =>
          key === "updated_at" && typeof value === "string" ? value.replace(/Z$/, "") : value,
        ),
      ),
    };
  });
  Object.assign(db, {
    select: mock.select.bind(mock),
    transaction: async (work: (tx: typeof mock) => Promise<unknown>) => work(mock),
  });
});
afterEach(() => fixture.close());
it.each([
  ["profile", "GET"],
  ["history", "GET"],
  ["revoke", "POST"],
  ["logo", "PUT"],
  ["logo/preview", "POST"],
])("protects %s", async (path, method) => {
  expect((await call(path, "", method)).status).toBe(401);
  expect((await call(path, "moderator", method)).status).toBe(403);
  expect(operatorMessage).not.toHaveBeenCalled();
});
it("scopes and sorts saves while suppressing credentials and raw logos", async () => {
  const add = fixture.prepare(
    "insert into operator_history(id,shop_id,changes,created_at) values(?,?,?,'2026-01-01 10:00:00')",
  );
  add.run(1, 1, JSON.stringify({ name: { before: "old", after: "new" } }));
  add.run(
    2,
    1,
    JSON.stringify({
      pickup: { after: "yes" },
      logoBackgroundColor: { after: "#ffffff" },
      token: { after: "private" },
      logo: { before: null, after: "image" },
    }),
  );
  add.run(3, 2, JSON.stringify({ name: { after: "foreign" } }));
  fixture.exec(
    "update operator_history set actor=case when id=2 then 'editorial' else 'operator' end",
  );
  expect(await (await call("history")).json()).toEqual({
    data: [
      {
        id: 2,
        actor: "editorial",
        createdAt: expect.any(String),
        changes: {
          pickup: { after: "yes" },
          logoBackgroundColor: { after: "#ffffff" },
          logo: { before: false, after: true },
        },
      },
      {
        id: 1,
        actor: "operator",
        createdAt: expect.any(String),
        changes: { name: { before: "old", after: "new" } },
      },
    ],
  });
});
async function freshLogin() {
  await requestCode(1, "challenge");
  const code = vi.mocked(operatorMessage).mock.calls.at(-1)![3]!.code;
  fixture.exec("update operator_access set attempts=0 where kind='code'");
  return login(1, "challenge", code);
}
it("revokes all kinds only for this shop before notification, preserves fresh sign-in", async () => {
  fixture.exec(
    "insert into editorial_access(shop_id,kind) values(1,'session'),(1,'ticket'),(2,'session')",
  );
  fixture.exec(
    "insert into operator_passkeys(shop_id) values(1),(2); insert into operator_passkey_challenges(shop_id) values(1),(2)",
  );
  const old = await freshLogin();
  await requestCode(1, "pending");
  vi.mocked(operatorMessage).mockImplementationOnce(async () => {
    expect(fixture.prepare("select shop_id from operator_access").all()).toEqual([{ shop_id: 2 }]);
    expect(fixture.prepare("select shop_id from editorial_access").all()).toEqual([{ shop_id: 2 }]);
    return "failed";
  });
  const res = await call("revoke", "admin", "POST");
  for (const table of ["operator_passkeys", "operator_passkey_challenges"])
    expect(fixture.prepare("select shop_id from " + table).all()).toEqual([{ shop_id: 2 }]);
  expect(await res.json()).toMatchObject({ data: { mail: "failed", errorId: expect.any(String) } });
  expect(operatorMessage).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: 1 }),
    "one@example.test",
    "revoke",
  );
  await expect(db.transaction((tx) => authorized(tx, 1, old))).rejects.toMatchObject({
    status: 401,
  });
  const token = await freshLogin();
  await expect(db.transaction((tx) => authorized(tx, 1, token))).resolves.toMatchObject({ id: 1 });
});
it("records only actual editorial logo changes without exposing image data", async () => {
  const profile = async () => (await call("profile")).json();
  expect(
    await (await call("logo/preview", "admin", "POST", { source: "https://image.test" })).json(),
  ).toMatchObject({ data: { logo: "compact" } });
  expect(await profile()).toEqual({ data: { logo: null, originalImage: "original" } });
  for (const source of ["https://image.test", "data:image/png;base64,fixture", null]) {
    expect((await call("logo", "admin", "PUT", { source })).status).toBe(200);
    expect(await profile()).toEqual({
      data: { logo: source ? "compact" : null, originalImage: "original" },
    });
  }
  const rows = fixture.prepare("select actor,changes from operator_history").all();
  expect(rows).toHaveLength(2);
  expect(rows.every((row) => row.actor === "editorial")).toBe(true);
  expect(JSON.stringify(rows)).not.toContain("compact");
});

it("keeps a dashboard draft valid across logo writes and rejects stale form edits", async () => {
  let expectedUpdatedAt = "2026-01-01T10:00:00.000Z";
  fixture.prepare("update shops set updated_at=? where id=1").run(expectedUpdatedAt);
  for (const source of ["https://image.test", null]) {
    const draft = { expectedUpdatedAt, shipping: source ? "first draft" : "second draft" };
    expect((await call("logo", "admin", "PUT", { source })).status).toBe(200);
    const saved = await updateAdminShop(1, draft);
    expect(saved?.shipping).toBe(draft.shipping);
    expect(saved?.ogImage).toBe("original");
    expectedUpdatedAt = saved!.updatedAt.toISOString();
  }
  await updateAdminShop(1, { shipping: "foreign edit" });
  expect((await call("logo", "admin", "PUT", { source: null })).status).toBe(200);
  await expect(updateAdminShop(1, { expectedUpdatedAt, shipping: "stale" })).rejects.toMatchObject({
    status: 409,
    code: "SHOP_STALE",
  });
  expect(fixture.prepare("select shipping from shops where id=1").get()?.shipping).toBe(
    "foreign edit",
  );
});

it("stores the exact validated URL preview once and refuses forged or transferred previews", async () => {
  const real = await vi.importActual<typeof import("../services/operator-logo.js")>(
    "../services/operator-logo.js",
  );
  const pixels = Buffer.from(Array.from({ length: 64 * 64 * 3 }, (_, i) => (i * 31 + i * i) % 256));
  const png = await sharp(pixels, { raw: { width: 64, height: 64, channels: 3 } })
    .png()
    .toBuffer();
  download.mockImplementationOnce((_url, _options, callback) => {
    callback(Object.assign(Readable.from([png]), { statusCode: 200, headers: {} }));
    return new EventEmitter();
  });
  vi.mocked(compactLogo).mockImplementation(real.compactLogo);
  const response = await call("logo/preview", "admin", "POST", {
    source: "https://image.test/logo.png",
  });
  expect(response.status).toBe(200);
  const { data } = (await response.json()) as { data: { logo: string; signature: string } };
  const upload = "data:image/png;base64," + png.toString("base64");
  const expected = await real.compactLogo(upload);
  expect(data.logo === expected).toBe(true);
  const payload = { source: data.logo, signature: data.signature };
  const saved = await call("logo", "admin", "PUT", payload);
  expect(saved.status).toBe(200);
  const stored = fixture.prepare("select logo from operator_profiles where shop_id=1").get()?.logo;
  expect(stored === expected).toBe(true);
  expect(download).toHaveBeenCalledOnce();
  expect(compactLogo).toHaveBeenCalledOnce();
  for (const [id, admin, source] of [
    [2, 1, data.logo],
    [1, 2, data.logo],
    [1, 1, data.logo + "x"],
  ] as const) {
    const result = await app.request("/shops/" + id + "/operator/logo", {
      method: "PUT",
      headers: { role: "admin", "admin-id": String(admin) },
      body: JSON.stringify({ ...payload, source }),
    });
    expect(result.status).toBe(422);
  }
  expect(
    fixture.prepare("select logo from operator_profiles where shop_id=1").get()?.logo === expected,
  ).toBe(true);

  const uploaded = await call("logo", "admin", "PUT", { source: upload });
  expect(uploaded.status).toBe(200);
  expect(
    fixture.prepare("select logo from operator_profiles where shop_id=1").get()?.logo === expected,
  ).toBe(true);
  expect(compactLogo).toHaveBeenLastCalledWith(upload);
  expect(download).toHaveBeenCalledOnce();
});
