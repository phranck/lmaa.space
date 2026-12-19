import assert from "node:assert/strict";

import { getTableColumns } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import { operatorPasskeys, passkeyChallenges } from "../db/passkey-schema.js";
import {
  shops,
  operatorAccess,
  operatorMail,
  operatorHistory,
  operatorProfiles,
  shopSlugs,
  shopHeadquarters,
  shopCategories,
  shopLikes,
  deadLinkReports,
  shopConcernReports,
  shopReminders,
  submissions,
  submissionCategories,
  submissionHeadquarters,
  reviewJobs,
  reviewEvents,
} from "../db/schema.js";
import { operatorEditorRoutes } from "../routes/operator-editor.js";
import { operatorRoutes } from "../routes/operator.js";
import { digest } from "../services/operator-access.js";
import { operatorMessage, stagingCodeAllowed } from "../services/operator-mail.js";

vi.mock("../db/client.js", () => ({ db: {} }));
vi.mock("../lib/logger.js", () => ({ logger: { info: vi.fn(), error: vi.fn() } }));
vi.mock("../services/operator-mail.js", () => ({
  operatorMessage: vi.fn(async () => "accepted"),
  stagingCodeAllowed: vi.fn(() => false),
}));

const app = new Hono().route("/", operatorEditorRoutes).route("/", operatorRoutes);
const token = "a".repeat(64);
const other = "b".repeat(64);
const contactEmail = "operator@example.invalid";
const initial = () => ({
  shop: {
    id: 1,
    name: "Fixture",
    url: "https://shop.test/one",
    contactEmail,
    visibility: "public",
    isActive: true,
    submissionId: 31 as number | null,
    updatedAt: "2026-01-01T00:00:00",
    socialMedia: [],
  },
  deletions: [] as unknown[][],
  erased: [] as string[],
  credential: null as null | { binding: string; digest: string; expires: string; attempts: number },
  blocked: "",
  job: "completed",
  dispatch: "",
  notification: null as { kind: string; at: number } | null,
  lease: null as string | null,
  submission: "approved",
  history: [] as unknown[][],
  buckets: new Map<string, { count: number; until: string }>(),
});
let state = initial();
let revision = "";
const mode = env.NODE_ENV;
const columns = Object.keys(getTableColumns(shops));
// Drizzle emits real predicates. Only these in-memory fixture rows can be read or changed.
const mock = drizzle(async (q, p) => {
  if (q.startsWith('insert into "shop_deletions"')) {
    state.deletions.push(p);
    return { rows: [] };
  }
  if (q.startsWith('insert into "rate_limit_entries"')) {
    const [key, count, until, now] = p;
    const prev = state.buckets.get(key);
    if (!prev || prev.until <= now) state.buckets.set(key, { count, until });
    else if (prev.count >= p.at(-1)) return { rows: [] };
    else prev.count++;
    return { rows: [[key]] };
  }
  if (q.includes('from "shops"') && q.endsWith("for update"))
    return {
      rows:
        p[0] === 1 && !state.erased.includes("shops")
          ? [columns.map((k) => Reflect.get(state.shop, k) ?? null)]
          : [],
    };
  if (q.startsWith("select") && q.includes('from "operator_access"')) {
    if (p[1] !== "session") return { rows: [] };
    const valid =
      [token, other].map(digest).includes(p[3]) &&
      p[2] === digest(JSON.stringify([1, contactEmail, null]));
    return { rows: valid ? [["session"]] : [] };
  }
  if (q.includes('from "operator_profiles"') && q.includes("invitation_state")) {
    assert.match(q, /for update$/);
    assert.deepEqual(p, [1]);
    return { rows: [[state.dispatch]] };
  }
  if (q.includes('from "operator_mail"')) {
    assert.match(q, /for update$/);
    assert.deepEqual(p.slice(0, 4), [1, "notification-repeat", "notification-test", "sending"]);
    assert.match(q, /"created_at" > /);
    const mail = state.notification;
    return { rows: mail && p.includes(mail.kind) && mail.at > Date.parse(p[4]) ? [[1]] : [] };
  }
  if (q.includes('from "shop_reminders"')) {
    assert.match(q, /for update$/);
    assert.deepEqual(p, [1]);
    return { rows: [[state.lease]] };
  }
  if (q.includes('from "shop_slugs"')) return { rows: [["fixture"]] };
  if (q.includes('from "operator_history"') && !q.includes("regexp_replace"))
    return { rows: state.history };
  if (
    q.includes('from "operator_profiles"') ||
    q.includes('from "shop_categories"') ||
    q.includes('from "shop_headquarters"')
  )
    return { rows: [] };
  if (q.includes('from "submissions"') && q.endsWith("for update")) {
    assert.deepEqual(p, [31]);
    return { rows: [[state.submission, "http://www.shop.test/one/"]] };
  }
  if (q.includes('from "review_jobs"')) {
    assert.match(q, /for update$/);
    assert.deepEqual(p, [31]);
    return { rows: [[state.job, "sent"]] };
  }
  if (q.includes("regexp_replace")) {
    assert.ok(q.includes("'^https?://(www[.])?'"));
    assert.ok(q.includes("'/+$'"));
    assert.ok(p.includes(state.shop.url));
    if (state.history.length) assert.ok(p.includes("https://old.test"));
    if (q.includes('from "operator_history"')) {
      assert.ok(q.includes("->'url'->>'before'"));
      assert.ok(q.includes("->'url'->>'after'"));
      assert.equal(p[0], 1);
    }
    if (q.includes('from "form_submissions"')) assert.ok(q.includes("->>'shopUrl'"));
    if (q.includes('from "submissions"')) {
      assert.equal(p[0], "approved");
      if (state.shop.submissionId !== null) assert.equal(p[1], 31);
    }
    return { rows: state.blocked && q.includes('from "' + state.blocked + '"') ? [[99]] : [] };
  }
  if (q.startsWith('delete from "operator_access"')) {
    if (state.credential?.binding === p[2]) state.credential = null;
    return { rows: [] };
  }
  if (q.startsWith('insert into "operator_access"')) {
    const [hash, id, kind, binding, expires] = p;
    assert.deepEqual([id, kind], [1, "code"]);
    state.credential = { digest: hash, binding, expires, attempts: 0 };
    return { rows: [] };
  }
  if (q.startsWith('update "operator_access"')) {
    const [id, kind, binding, max, now] = p;
    assert.deepEqual([id, kind, max], [1, "code", 5]);
    const row = state.credential;
    if (!row || row.binding !== binding || row.attempts >= max || row.expires <= now)
      return { rows: [] };
    row.attempts++;
    return { rows: [[row.digest]] };
  }
  if (q.startsWith('delete from "rate_limit_entries"')) {
    assert.equal(p.length, 9);
    for (const key of p) {
      assert.match(key, /:1$/);
      state.buckets.delete(key);
    }
    return { rows: [] };
  }
  for (const [table, id] of [
    ["submissions", 31],
    ["shops", 1],
  ] as const) {
    if (q.startsWith('delete from "' + table + '"')) {
      assert.deepEqual(p, [id]);
      assert.ok(q.includes('where "' + table + '"."id" = $1'));
      if (state.blocked === "failure" && table === "shops") throw Error("private");
      state.erased.push(table);
      return { rows: [[id]] };
    }
  }
  throw Error(q);
});
const post = (action: string, body: object, session = token, origin = "http://localhost:3000") =>
  app.request("/1/" + action, {
    method: "POST",
    headers: {
      origin,
      cookie: "operator_session_1=" + session,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
const request = () => post("delete-request", { revision });
async function issue() {
  const response = await request();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { data } = await response.json();
  expect(data).toEqual({ challenge: expect.stringMatching(/^[a-f0-9]{64}$/) });
  const [, recipient, kind, values] = vi.mocked(operatorMessage).mock.calls.at(-1)!;
  expect([recipient, kind]).toEqual([contactEmail, "deletion"]);
  expect(values?.code).toMatch(/^0\d{7}$/);
  return { revision, challenge: data.challenge, code: values!.code, confirmed: true };
}
beforeEach(async () => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  state = initial();
  let tail = Promise.resolve();
  Object.assign(db, {
    insert: mock.insert.bind(mock),
    transaction: (work: (tx: typeof mock) => Promise<unknown>) => {
      const result = tail.then(async () => {
        const backup = structuredClone(state);
        try {
          return await work(mock);
        } catch (error) {
          state = backup;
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
  const response = await app.request("/1", { headers: { cookie: "operator_session_1=" + token } });
  revision = (await response.json()).data.revision;
});
afterEach(() => {
  env.NODE_ENV = mode;
  vi.useRealTimers();
});

it("requires a trusted origin, an active session and the exact stored recipient", async () => {
  expect((await post("delete-request", { revision }, "")).status).toBe(401);
  expect((await post("delete-request", { revision }, token, "https://other.invalid")).status).toBe(
    403,
  );
  expect(
    (await post("delete-request", { revision, recipient: "other@example.invalid" })).status,
  ).toBe(422);
  env.NODE_ENV = "development";
  expect((await request()).status).toBe(403);
  expect(operatorMessage).not.toHaveBeenCalled();
  vi.mocked(stagingCodeAllowed).mockReturnValueOnce(true);
  await issue();
});
it("separates login and deletion, binds the session and commits five failed attempts", async () => {
  const body = await issue();
  expect((await post("delete", { ...body, confirmed: false })).status).toBe(422);
  expect((await post("delete", body, other)).status).toBe(422);
  expect((await post("delete", { ...body, challenge: "c".repeat(64) })).status).toBe(422);
  for (let n = 0; n < 4; n++)
    expect((await post("delete", { ...body, code: "12345678" })).status).toBe(422);
  expect(state.deletions).toEqual([]);
  expect(state.credential?.attempts).toBe(5);
  expect((await post("delete", body)).status).toBe(422);
  expect(state.erased).toEqual([]);
});
it("rejects stale revisions and changed contacts", async () => {
  const body = await issue();
  state.shop.name = "Edited";
  expect((await post("delete", body)).status).toBe(409);
  state.shop.contactEmail = "changed@example.invalid";
  expect((await post("delete", body)).status).toBe(401);
  expect(state.erased).toEqual([]);
});
it("limits resends, supersedes the last code and enforces five minutes", async () => {
  const first = await issue();
  expect((await request()).status).toBe(429);
  vi.advanceTimersByTime(61000);
  const second = await issue();
  expect((await post("delete", first)).status).toBe(422);
  vi.advanceTimersByTime(300000);
  expect((await post("delete", second)).status).toBe(422);
  await issue();
  vi.advanceTimersByTime(61000);
  expect((await request()).status).toBe(429);
});
it.each(["shops", "submissions", "form_submissions", "operator_history"])(
  "blocks conflicting %s before mail and before commit",
  async (table) => {
    state.history = [[{ url: { before: "https://old.test", after: state.shop.url } }]];
    state.blocked = table;
    expect((await request()).status).toBe(409);
    expect(operatorMessage).not.toHaveBeenCalled();
    state.blocked = "";
    const body = await issue();
    state.blocked = table;
    expect(await (await post("delete", body)).json()).toMatchObject({
      error: { code: "OPERATOR_DELETE_REVIEW" },
    });
    expect(state.erased).toEqual([]);
  },
);
it("does not delete an unlinked suggestion or an active review", async () => {
  state.job = "running";
  expect((await request()).status).toBe(409);
  state.shop.submissionId = null;
  state.blocked = "submissions";
  expect((await request()).status).toBe(409);
  state.blocked = "";
  expect((await post("delete", await issue())).status).toBe(200);
  expect(state.erased).toEqual(["shops"]);
});
it("rolls back a late failure and consumes once across concurrent requests", async () => {
  const body = await issue();
  state.blocked = "failure";
  const failed = await post("delete", body);
  expect(failed.status).toBe(500);
  expect(await failed.text()).not.toContain("private");
  expect(state.erased).toEqual([]);
  expect(state.deletions).toEqual([]);
  expect(state.buckets.size).toBe(2);
  state.blocked = "";
  state.buckets.set("operator:cooldown:2", { count: 1, until: "" });
  const [success, repeat] = await Promise.all([post("delete", body), post("delete", body)]);
  expect(await success.json()).toEqual({ data: { deleted: true } });
  expect(
    success.headers
      .getSetCookie()
      .filter((c) => c.includes("Max-Age=0"))
      .map((c) => c.split("=")[0])
      .sort(),
  ).toEqual(["operator_challenge_1", "operator_passkey_1", "operator_session_1"]);
  expect(repeat.status).toBe(401);
  expect(state.erased).toEqual(["submissions", "shops"]);
  expect(state.deletions).toHaveLength(1);
  expect(state.deletions[0]).toContain("self");
  expect(state.deletions[0]).toContain("Dieser Shop wurde auf Wunsch des Shopbetreibers entfernt.");
  await post("request", {});
  await post("verify", {});
  expect([...state.buckets.keys()].filter((k) => !k.includes(":ip:"))).toEqual([
    "operator:cooldown:2",
  ]);
});
it("requires cascades for all shop, submission and review dependents", () => {
  for (const [parent, children] of [
    [
      shops,
      [
        shopSlugs,
        shopHeadquarters,
        shopCategories,
        shopLikes,
        shopConcernReports,
        deadLinkReports,
        shopReminders,
        operatorAccess,
        operatorPasskeys,
        passkeyChallenges,
        operatorProfiles,
        operatorHistory,
        operatorMail,
      ],
    ],
    [submissions, [submissionCategories, submissionHeadquarters, reviewJobs]],
    [reviewJobs, [reviewEvents]],
  ] as const) {
    for (const table of children)
      expect(
        getTableConfig(table).foreignKeys.find(
          (fk) => fk.reference().foreignColumns[0] === parent.id,
        )?.onDelete,
      ).toBe("cascade");
  }
});

it.each(["failed", "unknown"] as const)(
  "never releases a challenge after %s delivery",
  async (result) => {
    vi.mocked(operatorMessage).mockResolvedValueOnce(result);
    const response = await request();
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({
      error: {
        code: "OPERATOR_DELETE_MAIL",
        message: expect.any(String),
        errorId: expect.any(String),
      },
    });
    expect(state.erased).toEqual([]);
  },
);

it.each(["invitation", "reminder"])(
  "blocks an active %s dispatch before issuing and committing",
  async (kind) => {
    function sending(active: boolean) {
      if (kind === "invitation") state.dispatch = active ? "sending" : "accepted";
      else
        state.lease = new Date(Date.now() + (active ? 60000 : -60000))
          .toISOString()
          .replace(/Z$/, "");
    }
    sending(true);
    expect((await request()).status).toBe(409);
    expect(operatorMessage).not.toHaveBeenCalled();
    sending(false);
    const body = await issue();
    sending(true);
    expect(await (await post("delete", body)).json()).toMatchObject({
      error: { code: "OPERATOR_DELETE_BUSY" },
    });
    expect(state.erased).toEqual([]);
    sending(false);
    expect((await post("delete", body)).status).toBe(200);
  },
);

it.each(["notification-repeat", "notification-test"])(
  "guards deletion during %s but releases orphaned reservations",
  async (kind) => {
    state.notification = { kind, at: Date.now() };
    expect((await request()).status).toBe(409);
    expect(operatorMessage).not.toHaveBeenCalled();
    state.notification = null;
    const body = await issue();
    state.notification = { kind, at: Date.now() };
    expect(await (await post("delete", body)).json()).toMatchObject({
      error: { code: "OPERATOR_DELETE_BUSY" },
    });
    expect(state.erased).toEqual([]);
    state.notification.at -= 11 * 60_000;
    expect((await post("delete", body)).status).toBe(200);
  },
);
it("blocks only the last editorial address across a contiguous operator URL chain", async () => {
  state.history = [
    [{ url: { before: "https://intermediate.test", after: state.shop.url } }],
    [{ name: { before: "A", after: "B" } }],
    [{ url: { before: "https://old.test", after: "https://intermediate.test" } }],
    [{ url: { before: "https://unrelated.test", after: "https://obsolete.test" } }],
  ];
  expect((await post("delete", await issue())).status).toBe(200);
  expect(state.deletions[0]).toContain("old.test");
  expect(state.deletions[0]).not.toContain(state.shop.url);
});
it("stops reversing URL changes at a recorded editorial assignment", async () => {
  state.history = [
    [{ url: { before: "https://approved.test", after: state.shop.url } }, "operator"],
    [{ url: { before: "https://old.test", after: "https://approved.test" } }, "editorial"],
  ];
  expect((await post("delete", await issue())).status).toBe(200);
  expect(state.deletions[0]).toContain("approved.test");
  expect(state.deletions[0]).not.toContain("old.test");
});
it("completes self deletion without retaining addresses embedded in name, path or query", async () => {
  state.shop.name = "hidden@example.test";
  state.shop.url = "https://shop.test/hidden%40example.test?email=hidden@example.test";
  revision = (
    await (await app.request("/1", { headers: { cookie: "operator_session_1=" + token } })).json()
  ).data.revision;
  expect((await post("delete", await issue())).status).toBe(200);
  expect(state.deletions).toHaveLength(1);
  expect(JSON.stringify(state.deletions)).not.toMatch(/hidden|@/);
});
