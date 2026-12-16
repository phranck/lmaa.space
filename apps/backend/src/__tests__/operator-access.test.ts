import { getTableColumns } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import { shops, operatorAccess, type Shop } from "../db/schema.js";
import { operatorRoutes } from "../routes/operator.js";
import { authorized, limitAccess } from "../services/operator-access.js";
import { operatorMessage, stagingCodeAllowed } from "../services/operator-mail.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../services/operator-mail.js", () => ({
  operatorMessage: vi.fn(async () => "accepted"),
  stagingCodeAllowed: vi.fn(() => false),
}));

const originalMode = env.NODE_ENV;
const app = new Hono().route("/api/v1/operator", operatorRoutes);
const contactEmail = "owner@example.invalid";
const shop: Partial<Shop> = { id: 1, name: "Fixture", contactEmail };
type Access = typeof operatorAccess.$inferSelect;
const rows = new Map<string, Access>();
const buckets = new Map<string, { count: number; until: string }>();
const columns = (table: typeof shops | typeof operatorAccess, row: object) =>
  Object.keys(getTableColumns(table)).map((key) => Reflect.get(row, key) ?? null);

// Exercise the actual Drizzle predicates against a transaction-serialized
// mock. No PostgreSQL connection or delivery provider is instantiated.
const mock = drizzle(async (query, params) => {
  if (query.startsWith('insert into "rate_limit_entries"')) {
    const [key, count, until, now] = params;
    const previous = buckets.get(key);
    if (!previous || previous.until <= now) buckets.set(key, { count, until });
    else if (previous.count >= params.at(-1)) return { rows: [] };
    else previous.count++;
    return { rows: [[key]] };
  }
  if (query.includes('from "shops"') && query.endsWith("for update")) {
    const [id] = params;
    return { rows: id <= 2 ? [columns(shops, { ...shop, id })] : [] };
  }
  if (query.startsWith('insert into "operator_access"')) {
    const [digest, shopId, kind, binding, expiresAt] = params;
    rows.set(digest, {
      digest,
      shopId,
      kind,
      binding,
      expiresAt: new Date(expiresAt),
      attempts: 0,
      nextEmail: null,
    });
    return { rows: [] };
  }
  if (query.startsWith('delete from "operator_access"')) {
    for (const row of rows.values()) {
      const [id, kind, token] = params;
      if (
        row.digest === id ||
        (row.shopId === id &&
          (row.kind === kind
            ? !token || (kind === "code" ? row.binding : row.digest) === token
            : row.expiresAt < new Date(kind)))
      )
        rows.delete(row.digest);
    }
    return { rows: [] };
  }
  if (query.startsWith('update "operator_access"')) {
    const [id, kind, max, now, binding] = params;
    const row = [...rows.values()].find(
      (r) =>
        r.shopId === id &&
        r.kind === kind &&
        r.binding === binding &&
        r.attempts < max &&
        r.expiresAt > new Date(now),
    );
    if (row) row.attempts++;
    return { rows: row ? [columns(operatorAccess, row)] : [] };
  }
  if (query.includes('from "operator_access"')) {
    const [id, kind, binding, digest, now] = params;
    const row = rows.get(digest);
    return {
      rows:
        row &&
        row.shopId === id &&
        row.kind === kind &&
        row.binding === binding &&
        row.expiresAt > new Date(now)
          ? [columns(operatorAccess, row)]
          : [],
    };
  }
  throw Error("Unexpected operator query");
});
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  rows.clear();
  buckets.clear();
  Object.assign(shop, {
    isActive: true,
    visibility: "public",
    contactEmail,
    visibilityChangedAt: null,
  });
  let tail = Promise.resolve();
  Object.assign(db, {
    insert: mock.insert.bind(mock),
    transaction: (work: (tx: typeof mock) => Promise<unknown>) => {
      const result = tail.then(() => work(mock));
      tail = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  });
});
afterEach(() => {
  env.NODE_ENV = originalMode;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const post = (path: string, cookie = "", body: unknown = {}, origin = "http://localhost:3000") =>
  app.request("/api/v1/operator/" + path, {
    method: "POST",
    headers: { origin, cookie, "content-type": "application/json", "x-forwarded-for": "192.0.2.1" },
    body: JSON.stringify(body),
  });
function cookieOf(res: Response, kind: string) {
  const header =
    res.headers.getSetCookie().find((s) => s.startsWith("operator_" + kind + "_1=")) ?? "";
  expect(header).toContain("Path=/api/v1/operator/1");
  for (const flag of ["HttpOnly", "Secure", "SameSite=Strict"]) expect(header).toContain(flag);
  return header.split(";")[0];
}
async function request() {
  const res = await post("1/request", "", { recipient: "other@example.invalid" });
  expect(res.status).toBe(200);
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(await res.json()).toEqual({ data: { ok: true } });
  const [, recipient, kind, values] = vi.mocked(operatorMessage).mock.calls.at(-1)!;
  expect([recipient, kind]).toEqual([contactEmail, "code"]);
  expect(values?.code).toMatch(/^\d{8}$/);
  return { cookie: cookieOf(res, "challenge"), code: values!.code };
}
async function session() {
  const { cookie, code } = await request();
  return cookieOf(await post("1/verify", cookie, { code }), "session");
}
const read = (cookie: string, id = 1) =>
  db.transaction((tx) => authorized(tx, id, cookie.split("=")[1]));
it("sends only to stored contacts of public shops and returns generic responses", async () => {
  await request();
  shop.visibility = "onhold";
  for (const id of [2, 3]) {
    const res = await post(id + "/request");
    expect(await res.json()).toEqual({ data: { ok: true } });
  }
  expect(operatorMessage).toHaveBeenCalledTimes(1);
});
it("leaves existing codes untouched when the locked shop is not allowed in development", async () => {
  await request();
  const previous = structuredClone(rows);
  vi.advanceTimersByTime(61000);
  env.NODE_ENV = "development";
  const res = await post("1/request", "", { recipient: "other@example.invalid" });
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ data: { ok: true } });
  expect(rows).toEqual(previous);
  expect(operatorMessage).toHaveBeenCalledTimes(1);
  expect(stagingCodeAllowed).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ id: 1, contactEmail }),
  );
});
it.each(["test", "production"] as const)(
  "keeps regular %s code issuance independent of staging",
  async (mode) => {
    env.NODE_ENV = mode;
    const res = await post("1/request", "", {}, new URL(env.FRONTEND_URL).origin);
    expect(res.status).toBe(200);
    expect(stagingCodeAllowed).not.toHaveBeenCalled();
    expect(operatorMessage).toHaveBeenCalledTimes(1);
    expect(rows.size).toBe(1);
  },
);
it("does not issue codes to inactive public shops", async () => {
  shop.isActive = false;
  expect(await (await post("1/request")).json()).toEqual({ data: { ok: true } });
  expect(operatorMessage).not.toHaveBeenCalled();
  expect(rows.size).toBe(0);
});
it("denies login when a public shop becomes inactive after code delivery", async () => {
  const { cookie, code } = await request();
  shop.isActive = false;
  expect((await post("1/verify", cookie, { code })).status).toBe(401);
});
it("denies foreign origins before dispatch and redacts internal failures", async () => {
  const denied = await post("1/request", "", {}, "https://other.invalid");
  expect(denied.status).toBe(403);
  expect(denied.headers.get("cache-control")).toBe("no-store");
  expect(operatorMessage).not.toHaveBeenCalled();
  vi.spyOn(db, "transaction").mockRejectedValueOnce(Error("private")).mockName("transaction");
  const failed = await post("1/request");
  expect(failed.status).toBe(500);
  expect(await failed.json()).toEqual({
    error: {
      code: "OPERATOR_ERROR",
      message: "Der Shop-Zugang ist derzeit nicht verfügbar.",
      errorId: expect.any(String),
    },
  });
});
it("binds the code to its challenge and commits five failed attempts", async () => {
  const { cookie, code } = await request();
  expect((await post("1/verify", "operator_challenge_1=" + "a".repeat(64), { code })).status).toBe(
    401,
  );
  for (let i = 0; i < 4; i++)
    expect((await post("1/verify", cookie, { code: "00000000" })).status).toBe(401);
  expect((await post("1/verify", cookie, { code })).status).toBe(401);
});
it.each(["test", "development"] as const)(
  "keeps the previous challenge usable during the resend cooldown in %s",
  async (mode) => {
    env.NODE_ENV = mode;
    if (mode === "development") vi.mocked(stagingCodeAllowed).mockReturnValueOnce(true);
    const { cookie, code } = await request();
    const retry = await post("1/request", cookie);
    expect(retry.status).toBe(429);
    expect(retry.headers.has("set-cookie")).toBe(false);
    expect(stagingCodeAllowed).toHaveBeenCalledTimes(mode === "development" ? 1 : 0);
    expect(operatorMessage).toHaveBeenCalledTimes(1);
    expect((await post("1/verify", cookie, { code })).status).toBe(200);
  },
);
it("rejects expired and superseded challenges", async () => {
  const first = await request();
  vi.advanceTimersByTime(61000);
  const second = await request();
  expect((await post("1/verify", first.cookie, { code: first.code })).status).toBe(401);
  vi.advanceTimersByTime(600000);
  expect((await post("1/verify", second.cookie, { code: second.code })).status).toBe(401);
});
it("consumes once across concurrent requests and rejects replay", async () => {
  const { cookie, code } = await request();
  const verify = () => post("1/verify", cookie, { code });
  expect(
    (await Promise.all([verify(), verify()])).map((r) => r.status).sort((a, b) => a - b),
  ).toEqual([200, 401]);
  expect((await verify()).status).toBe(401);
});
it("scopes sessions by shop and revokes on logout", async () => {
  const cookie = await session();
  await expect(read(cookie)).resolves.toMatchObject({ id: 1 });
  await expect(read(cookie, 2)).rejects.toMatchObject({ status: 401 });
  const logout = await post("1/logout", cookie);
  expect(logout.headers.get("set-cookie")).toContain("Max-Age=0");
  await expect(read(cookie)).rejects.toMatchObject({ status: 401 });
});
it("expires sessions after 30 minutes", async () => {
  const cookie = await session();
  vi.advanceTimersByTime(1800000);
  await expect(read(cookie)).rejects.toMatchObject({ status: 401 });
});
it("checks contact and visibility again and rejects access after republication", async () => {
  const cookie = await session();
  shop.contactEmail = "changed@example.invalid";
  await expect(read(cookie)).rejects.toMatchObject({ status: 401 });
  shop.contactEmail = contactEmail;
  shop.visibility = "onhold";
  await expect(read(cookie)).rejects.toMatchObject({ status: 401 });
  shop.visibility = "public";
  shop.visibilityChangedAt = new Date();
  await expect(read(cookie)).rejects.toMatchObject({ status: 401 });
});
it.each(["request", "verify"] as const)(
  "limits %s per client and shop independently",
  async (action) => {
    const send = action === "request";
    for (let i = 0; i < (send ? 10 : 30); i++) await limitAccess(action, i + 2, "client");
    await expect(limitAccess(action, 100, "client")).rejects.toMatchObject({ status: 429 });
    for (let i = 0; i < (send ? 3 : 15); i++) {
      await limitAccess(action, 1, String(i));
      if (send) vi.advanceTimersByTime(61000);
    }
    await expect(limitAccess(action, 1, "other")).rejects.toMatchObject({ status: 429 });
    vi.advanceTimersByTime(900000);
    await limitAccess(action, 1, "client");
  },
);

it.each([null, "invalid", contactEmail])(
  "keeps the public cooldown independent of deliverability (%s)",
  async (email) => {
    shop.contactEmail = email;
    expect((await post("1/request")).status).toBe(200);
    expect((await post("1/request")).status).toBe(429);
    expect(operatorMessage).toHaveBeenCalledTimes(email === contactEmail ? 1 : 0);
  },
);

it("keeps a simultaneous deletion challenge separate from login issuance and verification", async () => {
  const deletion: Access = {
    shopId: 1,
    kind: "code",
    binding: "d".repeat(64),
    digest: "e".repeat(64),
    nextEmail: null,
    attempts: 0,
    expiresAt: new Date(Date.now() + 300000),
  };
  rows.set(deletion.digest, deletion);
  const { cookie, code } = await request();
  expect((await post("1/verify", cookie, { code: "01234567" })).status).toBe(401);
  expect((await post("1/verify", cookie, { code })).status).toBe(200);
  expect(rows.get(deletion.digest)?.attempts).toBe(0);
});
