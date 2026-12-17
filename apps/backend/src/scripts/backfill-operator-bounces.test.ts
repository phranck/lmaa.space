import { describe, expect, it, vi } from "vitest";

const staging = {
  NODE_ENV: "development",
  LOCAL_STAGING: "true",
  DATABASE_URL: "postgresql://fixture@macserver.fritz.box:5432/lmaa",
};
const event = {
  shopId: 42,
  recipient: "owner@example.test",
  acceptedAt: "2026-01-02T03:04:04Z",
  occurredAt: "2026-01-02T03:04:05Z",
  type: "hard",
  reason: "550 Mailbox unavailable",
};
const mail = {
  id: 8,
  shopId: 42,
  kind: "invitation",
  outcome: "accepted",
  createdAt: new Date("2026-01-02T03:04:04.991Z"),
  providerMessageDigest: null,
};
const shop = { id: 42, contactEmail: "Shop <owner@example.test>" };

describe("local invitation bounce backfill", () => {
  it("only accepts explicit MacServer staging", async () => {
    const { assertStaging } = await import("./backfill-operator-bounces.js");
    expect(() => assertStaging(staging)).not.toThrow();
    for (const override of [
      { NODE_ENV: "production" },
      { LOCAL_STAGING: undefined },
      { DATABASE_URL: "postgresql://fixture@db.example.test/lmaa" },
      { DATABASE_URL: staging.DATABASE_URL + "?host=db.example.test" },
      { DATABASE_URL: staging.DATABASE_URL + "-other" },
      { DATABASE_URL: staging.DATABASE_URL.replace("5432", "5433") },
    ]) {
      expect(() => assertStaging({ ...staging, ...override })).toThrow(
        "Expected local MacServer staging",
      );
    }
  });

  it("checks the recipient against an accepted invitation and defaults to dry run", async () => {
    const { backfill } = await import("./backfill-operator-bounces.js");
    const insert = vi.fn();
    const result = await backfill([event], [shop], [mail], insert);
    expect(result).toMatchObject({ matched: 1, inserted: 0 });
    expect(insert).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(event.recipient);
  });

  it("rejects mismatched, missing or ambiguous contacts before writing any event", async () => {
    const { backfill } = await import("./backfill-operator-bounces.js");
    const next = { ...event, shopId: 43, recipient: "second@example.test" };
    for (const contacts of [
      [shop],
      [shop, { id: 43, contactEmail: "changed@example.test" }],
      [shop, { id: 44, contactEmail: next.recipient }],
      [shop, { id: 43, contactEmail: next.recipient }, { id: 44, contactEmail: next.recipient }],
    ]) {
      const insert = vi.fn();
      await expect(
        backfill([event, next], contacts, [mail, { ...mail, id: 9, shopId: 43 }], insert, true),
      ).rejects.toThrow("Unverified shop contact");
      expect(insert).not.toHaveBeenCalled();
    }
  });
});

it("passes only historical fields to the shared repository and counts replays", async () => {
  const { backfill } = await import("./backfill-operator-bounces.js");
  const insert = vi.fn().mockResolvedValueOnce("inserted").mockResolvedValueOnce("duplicate");
  expect(await backfill([event], [shop], [mail], insert, true)).toEqual({
    matched: 1,
    inserted: 1,
    duplicates: 0,
  });
  expect(
    await backfill(
      [{ ...event, occurredAt: "2026-01-02T04:04:05+01:00" }],
      [shop],
      [mail],
      insert,
      true,
    ),
  ).toEqual({ matched: 1, inserted: 0, duplicates: 1 });
  const expected = {
    eventKey: "98074b89e76e40d606da7c3f312bb3e62aa5de8c8de5ff660164b909dc9f40f3",
    shopId: 42,
    mailId: null,
    type: event.type,
    reason: event.reason,
    occurredAt: new Date(event.occurredAt),
  };
  expect(insert.mock.calls).toEqual([[expected], [expected]]);
});

it("rejects malformed or conflicting input without leaking contact details or partially importing", async () => {
  const { backfill } = await import("./backfill-operator-bounces.js");
  for (const invalid of [
    { type: "other" },
    { occurredAt: "2026-01-02T03:04:05" },
    { recipient: "bad" },
    { mailId: 7 },
    { reason: " " },
    { type: "soft" },
  ]) {
    const insert = vi.fn();
    await expect(
      backfill([event, { ...event, ...invalid }], [shop], [mail], insert, true),
    ).rejects.toThrow("Invalid bounce input");
    expect(insert).not.toHaveBeenCalled();
  }
});

it("reports ambiguous and unmatched invitation counts together before any insert", async () => {
  const { backfill } = await import("./backfill-operator-bounces.js");
  const insert = vi.fn();
  const next = { ...event, shopId: 43, recipient: "other@example.test" };
  const contacts = [shop, { id: 43, contactEmail: next.recipient }];
  await expect(
    backfill([event, next], contacts, [mail, { ...mail, id: 9 }], insert, true),
  ).rejects.toThrow("unmatched=1 ambiguous=1");
  expect(insert).not.toHaveBeenCalled();
});

it("never guesses from other shops, kinds, failed attempts, or other seconds", async () => {
  const { backfill } = await import("./backfill-operator-bounces.js");
  const insert = vi.fn();
  const wrong = [
    { ...mail, shopId: 7 },
    { ...mail, kind: "code" },
    { ...mail, outcome: "failed" },
    { ...mail, createdAt: new Date("2026-01-02T03:04:03.999Z") },
  ];
  await expect(backfill([event], [shop], wrong, insert, true)).rejects.toThrow("unmatched=1");
  await expect(
    backfill([{ ...event, occurredAt: "2026-01-02T03:04:03Z" }], [shop], [mail], insert, true),
  ).rejects.toThrow("Invalid bounce input");
  expect(insert).not.toHaveBeenCalled();
});

it("links a real digest only for the matching accepted invitation, including same-second bounces", async () => {
  const { backfill } = await import("./backfill-operator-bounces.js");
  const insert = vi.fn().mockResolvedValue("inserted");
  const linked = { ...mail, providerMessageDigest: "b".repeat(64) };
  await backfill(
    [{ ...event, occurredAt: event.acceptedAt }],
    [shop],
    [{ ...mail, id: 1, outcome: "failed" }, linked],
    insert,
    true,
  );
  expect(insert).toHaveBeenCalledWith(
    expect.objectContaining({ eventKey: linked.providerMessageDigest, mailId: mail.id }),
  );
});
