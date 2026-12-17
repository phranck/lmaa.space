import { DatabaseSync } from "node:sqlite";

import { drizzle } from "drizzle-orm/pg-proxy";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const input = {
  eventKey: "a".repeat(64),
  shopId: 42,
  mailId: 7,
  type: "hard" as const,
  reason: "550 5.1.1 User unknown",
  occurredAt: new Date("2026-02-02T03:04:05.000Z"),
};

let fixture: DatabaseSync;
const db = drizzle(async (sql, params) => {
  const stmt = fixture.prepare(sql.replace(/\$\d+/g, "?"));
  stmt.setReturnArrays(true);
  return { rows: stmt.all(...params) };
});

beforeEach(() => {
  fixture = new DatabaseSync(":memory:");
  fixture.exec(`
    CREATE TABLE operator_mail(id integer primary key,shop_id integer,kind text,outcome text,provider_message_digest text);
    CREATE TABLE operator_bounces(event_key text primary key, shop_id integer, mail_id integer, type text, reason text, occurred_at text);
  `);
  fixture
    .prepare("INSERT INTO operator_mail VALUES (7,42,'invitation','accepted',?)")
    .run(input.eventKey);
});
afterEach(() => fixture.close());
function events() {
  return fixture.prepare("SELECT * FROM operator_bounces").all();
}

describe("recordOperatorBounce", () => {
  it("appends once even with concurrent replays and never overwrites the first event", async () => {
    const { recordOperatorBounce } = await import("./operator-bounces.js");
    const results = await Promise.all([
      recordOperatorBounce(db, input),
      recordOperatorBounce(db, input),
    ]);
    expect(results.sort()).toEqual(["duplicate", "inserted"]);
    await expect(
      recordOperatorBounce(db, { ...input, type: "soft", reason: "Mailbox full" }),
    ).resolves.toBe("duplicate");
    expect(events()).toEqual([
      {
        event_key: input.eventKey,
        shop_id: 42,
        mail_id: 7,
        type: "hard",
        reason: input.reason,
        occurred_at: input.occurredAt.toISOString(),
      },
    ]);
  });

  it.each([{ shopId: 77 }, { mailId: 8 }, { eventKey: "b".repeat(64) }])(
    "refuses a mismatched mail link %j",
    async (override) => {
      const { recordOperatorBounce } = await import("./operator-bounces.js");
      await expect(recordOperatorBounce(db, { ...input, ...override })).rejects.toThrow(
        "Unmatched operator bounce",
      );
      expect(events()).toEqual([]);
    },
  );

  it.each([null, 7])(
    "protects the reason for imported and live events with mail ID %s",
    async (mailId) => {
      const { recordOperatorBounce } = await import("./operator-bounces.js");
      const reason =
        "552 5.2.2 Mailbox full for <alice@example.invalid> https://example.invalid/path?secret=opaque\r\nAuthorization: Bearer shortSecret token=private " +
        "Z".repeat(650);
      await expect(
        recordOperatorBounce(db, { ...input, mailId, reason, type: "soft" }),
      ).resolves.toBe("inserted");
      const [row] = events();
      expect(row.mail_id).toBe(mailId);
      expect(row.reason).toMatch(/552.*5\.2\.2/i);
      expect(row.reason).toMatch(/mailbox full|postfach voll/i);
      expect(row.reason).not.toMatch(
        /alice|@|example|https|secret|opaque|private|Bearer|token|Z{5}|[\r\n]/i,
      );
      expect(String(row.reason).length).toBeLessThanOrEqual(500);
    },
  );

  it.each([
    "550 <blocked@example.test>: User unknown",
    "550 spam@example.test: User unknown",
    "550 https://mx.example.test/blocked?ref=spam User unknown",
    "550 User unknown (www.example.test/blocked)",
  ])("ignores address and URL text when classifying %s", async (reason) => {
    const { recordOperatorBounce } = await import("./operator-bounces.js");
    await recordOperatorBounce(db, { ...input, reason });
    expect(events()[0].reason).toBe("550 User unknown");
  });

  it("never persists serialized provider data or unrelated fields", async () => {
    const { recordOperatorBounce } = await import("./operator-bounces.js");
    const payload = {
      ...input,
      mailId: null,
      reason: JSON.stringify({ name: "ExamplePerson", message: "private body", token: "abcdef" }),
      recipient: "private@example.invalid",
    };
    await recordOperatorBounce(db, payload);
    expect(events()).toHaveLength(1);
    expect(JSON.stringify(events())).not.toMatch(/example|private|abcdef|token/i);
  });
});

it.each([
  "550 Requested action not taken: mailbox unavailable",
  "550 High probability of spam",
  "550 unroutable domain",
  "550 5.1.1 Recipient address rejected: User unknown",
  "550 5.1.1 Email address could not be found, or was misspelled",
  "550 5.4.1 Recipient address rejected: Access denied",
  "550 5.1.1 The email account that you tried to reach does not exist",
  "550 5.7.520 Access denied, Your organization does not allow external forwarding",
  "550 5.1.1 Recipient address rejected: User unknown in virtual mailbox table",
  "554 5.7.1 Relay access denied",
  "550 blocked",
])("keeps the distinct SMTP diagnosis without a domain: %s", async (diagnosis) => {
  const { recordOperatorBounce } = await import("./operator-bounces.js");
  await recordOperatorBounce(db, {
    ...input,
    reason: diagnosis + " mx.example.invalid <owner@example.invalid>",
  });
  expect(events()[0].reason).toBe(diagnosis);
});
