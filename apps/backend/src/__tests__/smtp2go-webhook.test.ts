import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

import { drizzle } from "drizzle-orm/pg-proxy";
import { Hono } from "hono";
import { beforeEach, expect, it, vi } from "vitest";

const { config, save, query, log } = vi.hoisted(() => ({
  config: { SMTP2GO_WEBHOOK_TOKEN: "x".repeat(48) as string | undefined },
  save: vi.fn(),
  query: vi.fn(),
  log: vi.fn(),
}));
vi.mock("../config/env.js", () => ({ env: config }));
vi.mock("../lib/logger.js", () => ({ logger: { warn: log, error: log, info: log } }));
vi.mock("../repositories/operator-bounces.js", () => ({ recordOperatorBounce: save }));
vi.mock("../db/client.js", () => ({ db: drizzle(query) }));

const token = "x".repeat(48);
const emailId = "1er8bV-6Tw0Mi-7h";
const key = createHash("sha256").update(emailId).digest("hex");
const event = {
  event: "bounce",
  email_id: emailId,
  id: "webhook-id",
  bounce: "hard",
  message: "550 user unknown",
  rcpt: "private@example.invalid",
  auth: "private",
  time: "2026-01-03 14:15:16",
  sendtime: "2026-01-03 14:14:00",
};
async function post(
  data: unknown,
  authorization = "Bearer " + token,
  contentType = "application/json",
) {
  const { smtp2goWebhookRoutes } = await import("../routes/smtp2go-webhook.js");
  return new Hono()
    .route("/api/v1/webhooks", smtp2goWebhookRoutes)
    .request("/api/v1/webhooks/smtp2go", {
      method: "POST",
      headers: { authorization, "content-type": contentType },
      body: JSON.stringify(data),
    });
}
function mailFixture() {
  const fixture = new DatabaseSync(":memory:");
  fixture.exec(
    "CREATE TABLE operator_mail(id integer primary key,shop_id integer,kind text,outcome text,provider_message_digest text)",
  );
  query.mockImplementation(async (sql: string, params: string[]) => {
    const statement = fixture.prepare(sql.replace(/\$\d+/g, "?"));
    statement.setReturnArrays(true);
    return { rows: statement.all(...params) };
  });
  return fixture;
}

beforeEach(() => {
  vi.resetAllMocks();
  config.SMTP2GO_WEBHOOK_TOKEN = token;
  save.mockResolvedValue("inserted");
  query.mockResolvedValue({ rows: [[123, 42]] });
});
it("authenticates before parsing or querying, and fails closed when disabled", async () => {
  for (const auth of ["", "Basic " + token, "Bearer " + token + "x", "Bearer " + "y".repeat(48)])
    expect((await post(event, auth)).status).toBe(401);
  config.SMTP2GO_WEBHOOK_TOKEN = undefined;
  expect((await post(event)).status).toBe(503);
  expect(query).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain(token);
});
it("rejects malformed bounces and ignores other events without a lookup", async () => {
  expect((await post(event, undefined, "text/plain")).status).toBe(415);
  for (const extra of [
    { email_id: undefined },
    { email_id: "bad\nID" },
    { time: "2026-02-31 00:00:00" },
    { bounce: "other" },
    { time: "bad" },
  ])
    expect((await post({ ...event, ...extra })).status).toBe(400);
  expect((await post({ ...event, event: "opened" })).status).toBe(204);
  expect(query).not.toHaveBeenCalled();
});
it.each(["soft", "hard"])(
  "joins a %s bounce only to accepted invitation mail and deduplicates by digest",
  async (bounce) => {
    save.mockResolvedValueOnce("inserted").mockResolvedValueOnce("duplicate");
    for (const id of ["one", "two"])
      expect((await post({ ...event, bounce, id, shopId: 66 })).status).toBe(204);
    const [sql, params] = query.mock.calls[0];
    expect(sql).toMatch(/provider_message_digest" = \$/);
    expect(sql).toMatch(/"kind" in /);
    expect(sql).toMatch(/"outcome" = /);
    expect(params).toEqual(
      expect.arrayContaining([
        key,
        "accepted",
        "invitation",
        "approval",
        "notification",
        "notification-repeat",
      ]),
    );
    expect(save.mock.calls.map(([, input]) => input)).toEqual(
      Array(2).fill({
        shopId: 42,
        mailId: 123,
        eventKey: key,
        occurredAt: new Date("2026-01-03T14:15:16Z"),
        type: bounce,
        reason: event.message,
      }),
    );
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/private|1er8bV/);
  },
);
it("allows retry during the commit race but ignores persistent foreign IDs", async () => {
  query.mockResolvedValue({ rows: [] });
  expect(
    (await post({ ...event, time: new Date().toISOString(), sendtime: new Date().toISOString() }))
      .status,
  ).toBe(503);
  expect((await post(event)).status).toBe(204);
  expect(save).not.toHaveBeenCalled();
});
it("returns a safe retryable error for persistence failures", async () => {
  save.mockRejectedValue(new Error("private@example.invalid"));
  const res = await post(event);
  expect(res.status).toBe(503);
  const body = await res.json();
  expect(body.error).toMatchObject({ code: expect.any(String), errorId: expect.any(String) });
  expect(JSON.stringify([body, log.mock.calls])).not.toMatch(/private|1er8bV/);
});
it("limits webhook payloads", async () => {
  expect((await post({ ...event, message: "a".repeat(65536) })).status).toBe(413);
  expect(query).not.toHaveBeenCalled();
});
it("persists one sanitized event through the repository despite replay and spoofed fields", async () => {
  const { recordOperatorBounce } = await vi.importActual<
    typeof import("../repositories/operator-bounces.js")
  >("../repositories/operator-bounces.js");
  save.mockImplementation(recordOperatorBounce);
  const fixture = mailFixture();
  try {
    fixture.exec(`
 CREATE TABLE operator_bounces(event_key text primary key, shop_id integer,mail_id integer,type text,reason text,occurred_at text);
 `);
    fixture.prepare("INSERT INTO operator_mail VALUES (7,42,'invitation','accepted',?)").run(key);

    const data = {
      ...event,
      message: "550 5.1.1 user unknown private@example.invalid",
      shopId: 77,
      mailId: 88,
    };
    expect((await post({ ...data, email_id: "different" })).status).toBe(204);
    expect(save).not.toHaveBeenCalled();
    expect((await post(data)).status).toBe(204);
    expect((await post({ ...data, bounce: "soft", id: "other" })).status).toBe(204);
    expect(fixture.prepare("SELECT * FROM operator_bounces").all()).toEqual([
      {
        event_key: key,
        shop_id: 42,
        mail_id: 7,
        type: "hard",
        reason: "550 5.1.1 User unknown",
        occurred_at: "2026-01-03T14:15:16.000Z",
      },
    ]);
  } finally {
    fixture.close();
  }
});

const delivered = {
  event: "delivered",
  email_id: emailId,
  time: event.time,
  sendtime: event.sendtime,
};

it("authenticates and correlates delivery by accepted mail digest, ignoring supplied IDs", async () => {
  expect((await post(delivered, "")).status).toBe(401);
  expect(query).not.toHaveBeenCalled();
  expect((await post({ ...delivered, shopId: 55, mailId: 99 })).status).toBe(204);
  expect(query.mock.calls[0]?.[1]).toEqual(expect.arrayContaining([key, "accepted"]));
  expect(query.mock.calls.at(-1)?.[0]).toContain('insert into "operator_deliveries"');
  expect(query.mock.calls.at(-1)?.[1]).toEqual([123, "2026-01-03T14:15:16.000Z"]);
  expect(save).not.toHaveBeenCalled();
});

it("rejects malformed deliveries before any lookup", async () => {
  for (const extra of [{ email_id: "" }, { time: undefined }, { time: "bad" }, { sendtime: "bad" }])
    expect((await post({ ...delivered, ...extra })).status).toBe(400);
  expect(query).not.toHaveBeenCalled();
});

it("retries early delivery and storage failures without disclosing the payload", async () => {
  query.mockResolvedValueOnce({ rows: [] });
  const now = new Date().toISOString();
  const early = await post({ ...delivered, time: now, sendtime: now });
  expect(early.status).toBe(503);
  expect((await early.json()).error.code).toBe("WEBHOOK_PENDING");
  query
    .mockResolvedValueOnce({ rows: [[7, 42]] })
    .mockRejectedValueOnce(new Error("private@example.invalid"));
  const failure = await post(delivered);
  expect(failure.status).toBe(503);
  const body = await failure.json();
  expect(body.error.code).toBe("WEBHOOK_STORAGE");
  expect(JSON.stringify([body, log.mock.calls])).not.toMatch(/private|1er8bV/);
});

it("records one delivery on concurrent replay and excludes failed, unrelated and unknown mail", async () => {
  const fixture = mailFixture();
  try {
    fixture.exec(`
      CREATE TABLE operator_deliveries(mail_id integer primary key,delivered_at text not null);
    `);
    const insert = fixture.prepare("INSERT INTO operator_mail VALUES (?,42,?,?,?)");
    insert.run(7, "notification-repeat", "accepted", key);
    for (const [id, kind, outcome] of [
      [8, "code", "accepted"],
      [9, "approval", "failed"],
    ] as const) {
      insert.run(id, kind, outcome, createHash("sha256").update(kind).digest("hex"));
    }

    for (const email_id of ["code", "approval", "unmatched"])
      expect((await post({ ...delivered, email_id, mailId: 7 })).status).toBe(204);
    expect(fixture.prepare("SELECT * FROM operator_deliveries").all()).toEqual([]);
    const replies = await Promise.all([post(delivered), post({ ...delivered, id: "other" })]);
    expect(replies.map((r) => r.status)).toEqual([204, 204]);
    expect((await post({ ...delivered, time: "2026-01-03 14:15:17" })).status).toBe(204);
    expect(fixture.prepare("SELECT * FROM operator_deliveries").all()).toEqual([
      { mail_id: 7, delivered_at: "2026-01-03T14:15:16.000Z" },
    ]);
  } finally {
    fixture.close();
  }
});

it("reports inserted and duplicate to the verified backfill caller", async () => {
  const { recordOperatorDelivery } = await import("../repositories/operator-deliveries.js");
  const input = { mailId: 7, deliveredAt: new Date("2026-01-03T14:15:16Z") };
  const db = drizzle(query);
  query.mockResolvedValueOnce({ rows: [[7]] }).mockResolvedValueOnce({ rows: [] });
  expect(await recordOperatorDelivery(db, input)).toBe("inserted");
  expect(await recordOperatorDelivery(db, input)).toBe("duplicate");
});
