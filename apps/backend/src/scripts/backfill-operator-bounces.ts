import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { pathToFileURL } from "node:url";

import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { z } from "zod";

import type { operatorMail } from "../db/schema.js";
import { extractRecipientAddress } from "../lib/email-address.js";
import type { recordOperatorBounce } from "../repositories/operator-bounces.js";

export const bounceInput = z
  .array(
    z
      .object({
        shopId: z.number().int().positive().max(2147483647),
        recipient: z.string().email().max(320),
        acceptedAt: z.string().datetime({ offset: true, precision: 0 }).pipe(z.coerce.date()),
        occurredAt: z.string().datetime({ offset: true }).pipe(z.coerce.date()),
        type: z.enum(["hard", "soft"]),
        reason: z.string().trim().min(1),
      })
      .strict(),
  )
  .min(1);

export function assertStaging(env: NodeJS.ProcessEnv) {
  const url = URL.parse(env.DATABASE_URL ?? "");
  if (
    env.NODE_ENV !== "development" ||
    env.LOCAL_STAGING !== "true" ||
    !url ||
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    url.hostname !== "macserver.fritz.box" ||
    (url.port || "5432") !== "5432" ||
    url.pathname !== "/lmaa" ||
    url.search ||
    url.hash
  )
    throw new Error("Expected local MacServer staging");
  return url.href;
}

type Contact = { id: number; contactEmail: string | null };
type Insert = (
  event: Parameters<typeof recordOperatorBounce>[1],
) => ReturnType<typeof recordOperatorBounce>;

class MatchError extends Error {
  constructor(unmatched: number, ambiguous: number) {
    super(`Invitation matching failed: unmatched=${unmatched} ambiguous=${ambiguous}`);
  }
}

export function legacyEventKey(shopId: number, occurredAt: Date) {
  return createHash("sha256")
    .update("legacy:" + shopId + ":" + occurredAt.toISOString())
    .digest("hex");
}

export async function backfill(
  raw: unknown,
  contacts: Contact[],
  history: Pick<
    typeof operatorMail.$inferSelect,
    "id" | "shopId" | "kind" | "outcome" | "createdAt" | "providerMessageDigest"
  >[],
  insert: Insert,
  apply = false,
) {
  const parsed = bounceInput.safeParse(raw);
  if (!parsed.success) throw new Error("Invalid bounce input");
  const seen = new Set<string>();
  const events = [];
  let unmatched = 0;
  let ambiguous = 0;
  for (const { recipient, shopId, acceptedAt, occurredAt, type, reason } of parsed.data) {
    if (occurredAt < acceptedAt) throw new Error("Invalid bounce input");
    const matches = contacts.filter(
      (row) => extractRecipientAddress(row.contactEmail)?.toLowerCase() === recipient.toLowerCase(),
    );
    if (matches.length !== 1 || matches[0].id !== shopId)
      throw new Error("Unverified shop contact");

    // The historical comparison captured acceptance to the second, not milliseconds.
    const candidates = history.filter(
      (mail) =>
        mail.shopId === shopId &&
        mail.kind === "invitation" &&
        mail.outcome === "accepted" &&
        Math.floor(mail.createdAt.getTime() / 1000) === acceptedAt.getTime() / 1000,
    );
    if (candidates.length !== 1) {
      if (candidates.length) ambiguous++;
      else unmatched++;
      continue;
    }
    const mail = candidates[0];
    const eventKey = mail.providerMessageDigest ?? legacyEventKey(shopId, occurredAt);
    if (seen.has(eventKey)) throw new Error("Invalid bounce input");
    seen.add(eventKey);
    events.push({
      eventKey,
      shopId,
      occurredAt,
      type,
      reason,
      mailId: mail.providerMessageDigest ? mail.id : null,
    });
  }
  if (unmatched || ambiguous) throw new MatchError(unmatched, ambiguous);

  const result = { matched: events.length, inserted: 0, duplicates: 0 };
  if (apply) {
    for (const event of events) {
      if ((await insert(event)) === "inserted") result.inserted++;
      else result.duplicates++;
    }
  }
  return result;
}

export async function readPrivateJson(file: string): Promise<unknown> {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
      throw new Error("Expected an owner-only file");
    return JSON.parse(await handle.readFile("utf8"));
  } finally {
    await handle.close();
  }
}

async function main() {
  const [file, option, ...unexpected] = process.argv.slice(2);
  if (!file || (option !== undefined && option !== "--apply") || unexpected.length)
    throw new Error("Expected a file and optional --apply");
  const apply = option === "--apply";
  const url = assertStaging(process.env);
  const raw = await readPrivateJson(file);

  const { shops, operatorMail } = await import("../db/schema.js");
  const { recordOperatorBounce } = await import("../repositories/operator-bounces.js");
  const client = postgres(url, { max: 1 });
  try {
    const summary = await drizzle(client).transaction(
      async (tx) => {
        const contacts = await tx
          .select({ id: shops.id, contactEmail: shops.contactEmail })
          .from(shops);
        const history = await tx
          .select()
          .from(operatorMail)
          .where(and(eq(operatorMail.kind, "invitation"), eq(operatorMail.outcome, "accepted")));
        return backfill(raw, contacts, history, (event) => recordOperatorBounce(tx, event), apply);
      },
      {
        isolationLevel: "serializable",
        accessMode: apply ? "read write" : "read only",
      },
    );
    console.log(JSON.stringify({ apply, ...summary }));
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof MatchError
        ? error.message
        : "Bounce backfill failed. Check staging, private input, unique shop contacts and schema.",
    );
    process.exitCode = 1;
  });
}
