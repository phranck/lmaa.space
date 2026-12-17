import { pathToFileURL } from "node:url";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { z } from "zod";

import {
  operatorAccess,
  operatorBounces,
  operatorMail,
  operatorProfiles,
  shops,
} from "../db/schema.js";
import { extractRecipientAddress } from "../lib/email-address.js";
import { recipientDigest } from "../repositories/operator-corrections.js";
import {
  assertStaging,
  bounceInput,
  legacyEventKey,
  readPrivateJson,
} from "./backfill-operator-bounces.js";

const correctionsInput = z
  .array(
    z
      .object({
        shopId: z.number().int().positive(),
        recipient: z.string().email().max(254),
      })
      .strict(),
  )
  .length(15);

type Evidence = {
  events: unknown;
  corrections: unknown;
  shops: Pick<typeof shops.$inferSelect, "id" | "contactEmail">[];
  mails: Pick<
    typeof operatorMail.$inferSelect,
    "id" | "shopId" | "kind" | "outcome" | "createdAt" | "providerMessageDigest" | "recipientDigest"
  >[];
  bounces: Pick<
    typeof operatorBounces.$inferSelect,
    "eventKey" | "shopId" | "mailId" | "type" | "occurredAt"
  >[];
};

function verify(condition: unknown): asserts condition {
  if (!condition) throw new Error("Unverified historical correction");
}

export function planCorrections(input: Evidence) {
  const events = bounceInput.length(22).safeParse(input.events);
  const corrections = correctionsInput.safeParse(input.corrections);
  verify(events.success && corrections.success);
  const targets = new Map(corrections.data.map((c) => [c.shopId, c.recipient]));
  const ids = new Set(events.data.map((e) => e.shopId));
  verify(ids.size === 22 && targets.size === 15 && [...targets.keys()].every((id) => ids.has(id)));
  const addresses = [...events.data, ...corrections.data].map((e) => recipientDigest(e.recipient));
  verify(new Set(addresses).size === addresses.length);

  const links = [];
  const contacts = [];
  for (const { shopId, recipient, acceptedAt, occurredAt, type } of events.data) {
    const next = targets.get(shopId);
    const matches = input.shops.filter((s) => {
      const value = extractRecipientAddress(s.contactEmail)?.toLowerCase();
      return value === recipient.toLowerCase() || (next && value === next.toLowerCase());
    });
    const [shop] = matches;
    verify(
      matches.length === 1 &&
        shop.id === shopId &&
        (shop.contactEmail === recipient || (next && shop.contactEmail === next)),
    );
    if (next && shop.contactEmail === recipient)
      contacts.push({ shopId, previous: recipient, recipient: next });

    const accepted = input.mails.filter(
      (m) =>
        m.shopId === shopId &&
        m.kind === "invitation" &&
        m.outcome === "accepted" &&
        Math.floor(m.createdAt.getTime() / 1000) === acceptedAt.getTime() / 1000,
    );
    const [mail] = accepted;
    verify(
      occurredAt >= acceptedAt && accepted.length === 1 && mail.providerMessageDigest === null,
    );
    const eventKey = legacyEventKey(shopId, occurredAt);
    const found = input.bounces.filter((b) => b.eventKey === eventKey || b.mailId === mail.id);
    const [bounce] = found;
    verify(
      found.length === 1 &&
        bounce.eventKey === eventKey &&
        bounce.shopId === shopId &&
        bounce.type === type &&
        bounce.occurredAt.getTime() === occurredAt.getTime(),
    );
    const digest = recipientDigest(recipient);
    if (bounce.mailId === null && mail.recipientDigest === null)
      links.push({
        shopId,
        eventKey,
        mailId: mail.id,
        recipientDigest: digest,
      });
    else verify(bounce.mailId === mail.id && mail.recipientDigest === digest);
  }
  return { links, contacts };
}

async function main() {
  const [historyFile, correctionsFile, option, ...extra] = process.argv.slice(2);
  verify(
    historyFile &&
      correctionsFile &&
      !extra.length &&
      (option === undefined || option === "--apply"),
  );
  const apply = option === "--apply";
  const url = assertStaging(process.env);
  const events = await readPrivateJson(historyFile);
  const corrections = await readPrivateJson(correctionsFile);
  const ids = bounceInput
    .length(22)
    .parse(events)
    .map((e) => e.shopId);
  const client = postgres(url, { max: 1 });
  try {
    const summary = await drizzle(client).transaction(
      async (tx) => {
        const read = async () => {
          const allShops = await tx
            .select({ id: shops.id, contactEmail: shops.contactEmail })
            .from(shops);
          const mails = await tx
            .select()
            .from(operatorMail)
            .where(inArray(operatorMail.shopId, ids));
          const bounces = await tx
            .select()
            .from(operatorBounces)
            .where(inArray(operatorBounces.shopId, ids));
          return planCorrections({
            events,
            corrections,
            shops: allShops,
            mails,
            bounces,
          });
        };
        if (apply)
          await tx
            .select({ id: shops.id })
            .from(shops)
            .where(inArray(shops.id, ids))
            .orderBy(shops.id)
            .for("update", { noWait: true });
        const { links, contacts } = await read();
        if (contacts.length) {
          const changed = contacts.map((c) => c.shopId);
          const active = await tx
            .select({ id: shops.id })
            .from(shops)
            .where(
              and(
                inArray(shops.id, changed),
                eq(shops.visibility, "public"),
                eq(shops.isActive, true),
                eq(shops.needsReview, false),
                isNull(shops.reviewData),
              ),
            );
          const access = await tx
            .select({ id: operatorAccess.shopId })
            .from(operatorAccess)
            .where(inArray(operatorAccess.shopId, changed));
          const profiles = await tx
            .select({ id: operatorProfiles.shopId })
            .from(operatorProfiles)
            .where(
              and(
                inArray(operatorProfiles.shopId, changed),
                eq(operatorProfiles.invitationState, "accepted"),
                eq(operatorProfiles.invitationSent, true),
              ),
            );
          const sending = await tx
            .select({ id: operatorMail.id })
            .from(operatorMail)
            .where(and(inArray(operatorMail.shopId, changed), eq(operatorMail.outcome, "sending")));
          verify(
            !access.length &&
              !sending.length &&
              active.length === changed.length &&
              profiles.length === changed.length,
          );
        }
        if (apply) {
          for (const link of links) {
            const updated = await tx
              .update(operatorMail)
              .set({ recipientDigest: link.recipientDigest })
              .where(
                and(
                  eq(operatorMail.id, link.mailId),
                  eq(operatorMail.shopId, link.shopId),
                  isNull(operatorMail.recipientDigest),
                ),
              )
              .returning({ id: operatorMail.id });
            const linked = await tx
              .update(operatorBounces)
              .set({ mailId: link.mailId })
              .where(
                and(
                  eq(operatorBounces.eventKey, link.eventKey),
                  eq(operatorBounces.shopId, link.shopId),
                  isNull(operatorBounces.mailId),
                ),
              )
              .returning({ id: operatorBounces.mailId });
            verify(updated.length === 1 && linked.length === 1);
          }
          for (const contact of contacts) {
            const saved = await tx
              .update(shops)
              .set({
                contactEmail: contact.recipient,
                updatedAt: sql`greatest(date_trunc('milliseconds',clock_timestamp()),${shops.updatedAt}+interval '1 millisecond')`,
              })
              .where(and(eq(shops.id, contact.shopId), eq(shops.contactEmail, contact.previous)))
              .returning({ id: shops.id });
            verify(saved.length === 1);
          }
          const remaining = await read();
          verify(!remaining.links.length && !remaining.contacts.length);
        }
        return {
          apply,
          verified: ids.length,
          links: links.length,
          contacts: contacts.length,
        };
      },
      {
        isolationLevel: "serializable",
        accessMode: apply ? "read write" : "read only",
      },
    );
    console.log(JSON.stringify(summary));
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error(
      "Correction backfill stopped. Check local staging, reviewed input and historical matches.",
    );
    process.exitCode = 1;
  });
}
