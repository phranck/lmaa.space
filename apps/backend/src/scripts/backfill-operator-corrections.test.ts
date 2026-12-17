import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

const digest = (value: string) => createHash("sha256").update(value).digest("hex");
function fixture() {
  const events = Array.from({ length: 22 }, (_, i) => ({
    shopId: i + 1,
    recipient: "Owner" + i + "@example.test",
    acceptedAt: "2026-01-02T03:04:04Z",
    occurredAt: "2026-01-02T04:04:04+01:00",
    type: i < 11 ? ("hard" as const) : ("soft" as const),
    reason: "550 Mailbox unavailable",
  }));
  const corrections = events.slice(0, 15).map(({ shopId }) => ({
    shopId,
    recipient: "fixed" + shopId + "@example.test",
  }));
  const shops = events.map(({ shopId, recipient }) => ({
    id: shopId,
    contactEmail: recipient,
  }));
  const mails = events.map(({ shopId }) => ({
    id: shopId + 100,
    shopId,
    kind: "invitation",
    outcome: "accepted",
    createdAt: new Date("2026-01-02T03:04:04.991Z"),
    providerMessageDigest: null as string | null,
    recipientDigest: null as string | null,
  }));
  const bounces = events.map(({ shopId, occurredAt, type }) => ({
    eventKey: digest("legacy:" + shopId + ":" + new Date(occurredAt).toISOString()),
    shopId,
    occurredAt: new Date(occurredAt),
    type,
    mailId: null as number | null,
  }));
  return { events, corrections, shops, mails, bounces };
}
describe("historical operator recipient correction", () => {
  it("plans all 22 links, only 15 address changes and no provider digests", async () => {
    const { planCorrections } = await import("./backfill-operator-corrections.js");
    const input = fixture();
    const plan = planCorrections(input);
    expect(plan.links).toHaveLength(22);
    expect(plan.contacts).toHaveLength(15);
    expect(plan.links[0]).toEqual({
      eventKey: input.bounces[0].eventKey,
      shopId: 1,
      mailId: 101,
      recipientDigest: digest("owner0@example.test"),
    });
    expect(plan.contacts[0]).toEqual({
      shopId: 1,
      previous: input.events[0].recipient,
      recipient: input.corrections[0].recipient,
    });
    for (const [i, link] of plan.links.entries()) {
      input.bounces[i].mailId = link.mailId;
      input.mails[i].recipientDigest = link.recipientDigest;
    }
    input.corrections.forEach((c, i) => {
      input.shops[i].contactEmail = c.recipient;
    });
    expect(planCorrections(input)).toEqual({ links: [], contacts: [] });
  });

  it("supports verified contacts already corrected before the links are applied", async () => {
    const { planCorrections } = await import("./backfill-operator-corrections.js");
    const input = fixture();
    input.corrections.forEach((c, i) => {
      input.shops[i].contactEmail = c.recipient;
    });
    expect(planCorrections(input).contacts).toEqual([]);
    expect(planCorrections(input).links).toHaveLength(22);
  });

  it("rejects incomplete, conflicting or ambiguous evidence without exposing addresses", async () => {
    const { planCorrections } = await import("./backfill-operator-corrections.js");
    for (const change of [
      (f) => f.events.pop(),
      (f) => f.corrections.pop(),
      (f) => f.corrections.push(f.corrections[0]),
      (f) => (f.corrections[0].shopId = 400),
      (f) => (f.corrections[0].recipient = f.events[1].recipient),
      (f) => (f.corrections[0].recipient = f.events[0].recipient.toLowerCase()),
      (f) => (f.corrections[0].recipient = "bad"),
      (f) => (f.shops[0].contactEmail = "other@example.test"),
      (f) => f.shops.push({ id: 50, contactEmail: f.corrections[0].recipient }),
      (f) => f.mails.push({ ...f.mails[0], id: 501 }),
      (f) => (f.mails[0].createdAt = new Date("2026-01-02T03:04:05Z")),
      (f) => (f.mails[0].outcome = "failed"),
      (f) => (f.mails[0].kind = "code"),
      (f) => (f.mails[0].shopId = 44),
      (f) => (f.mails[0].providerMessageDigest = digest("provider")),
      (f) => (f.mails[0].recipientDigest = digest("changed")),
      (f) => (f.bounces[0].mailId = 202),
      (f) => (f.bounces[0].type = "soft"),
      (f) => (f.bounces[0].eventKey = digest("other")),
      (f) => (f.bounces[0].shopId = 99),
      (f) => (f.bounces[0].occurredAt = new Date(0)),
    ] as ((f: ReturnType<typeof fixture>) => unknown)[]) {
      const input = fixture();
      change(input);
      expect(() => planCorrections(input)).toThrow(/^Unverified historical correction$/);
    }
  });
});
