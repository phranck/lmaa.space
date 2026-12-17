import { and, eq } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { operatorBounces, operatorMail } from "../db/schema.js";

export type OperatorBounceInput = typeof operatorBounces.$inferSelect;

// Remote diagnostics can echo arbitrary message text, addresses and credentials.
// Keep only SMTP status codes and a known diagnosis, never the original payload.
const specificDiagnoses = [
  "Requested action not taken: mailbox unavailable",
  "High probability of spam",
  "unroutable domain",
  "Recipient address rejected: User unknown in virtual mailbox table",
  "Recipient address rejected: User unknown",
  "Email address could not be found, or was misspelled",
  "Recipient address rejected: Access denied",
  "The email account that you tried to reach does not exist",
  "Access denied, Your organization does not allow external forwarding",
  "Relay access denied",
  "blocked",
];
const diagnoses: [RegExp, string][] = [
  [
    /mailbox (?:is )?full|quota exceeded|over quota|storage allocation|postfach voll/i,
    "Mailbox full",
  ],
  [
    /user unknown|unknown (?:user|recipient)|no such (?:user|mailbox|recipient)|recipient not found|does not exist|unbekannter empfänger/i,
    "User unknown",
  ],
  [/mailbox unavailable/i, "Mailbox unavailable"],
  [/disabled|inactive|deactivated/i, "Mailbox disabled"],
  [/invalid (?:address|recipient)|bad destination mailbox/i, "Invalid recipient"],
  [/domain not found|no such domain|nxdomain|dns|no mx/i, "Domain lookup failed"],
  [/spam|blacklist|blocklist/i, "Spam or reputation filter"],
  [/policy|access denied|blocked|not permitted/i, "Rejected by policy"],
  [/greylist|rate limit|too many messages/i, "Rate limited"],
  [/timed? out|timeout/i, "Connection timeout"],
  [/connection refused|unable to connect/i, "Connection refused"],
  [/temporar|try again later/i, "Temporary delivery failure"],
];

export function safeReason(reason: string) {
  const status = reason.match(/^\s*([45]\d{2})\b(?:[-\s]+([45]\.\d{1,3}\.\d{1,3})\b)?/);
  const normalized = reason
    .toLowerCase()
    .split(/\s+/)
    .filter((word) => !/@|:\/\/|www\./.test(word))
    .join(" ");
  const diagnosis =
    specificDiagnoses.find((text) => normalized.includes(text.toLowerCase())) ??
    diagnoses.find(([pattern]) => pattern.test(normalized))?.[1];
  return [status?.[1], status?.[2], diagnosis].filter(Boolean).join(" ") || "Delivery failed";
}

export async function recordOperatorBounce(
  db: Pick<PgDatabase<PgQueryResultHKT>, "select" | "insert">,
  input: OperatorBounceInput,
): Promise<"inserted" | "duplicate"> {
  const { eventKey, shopId, mailId, type, occurredAt } = input;
  if (mailId !== null) {
    const [mail] = await db
      .select({ id: operatorMail.id })
      .from(operatorMail)
      .where(
        and(
          eq(operatorMail.id, mailId),
          eq(operatorMail.shopId, shopId),
          eq(operatorMail.providerMessageDigest, eventKey),
          eq(operatorMail.outcome, "accepted"),
        ),
      );
    if (!mail) throw new Error("Unmatched operator bounce");
  }

  const [inserted] = await db
    .insert(operatorBounces)
    .values({ eventKey, shopId, mailId, type, occurredAt, reason: safeReason(input.reason) })
    .onConflictDoNothing({ target: operatorBounces.eventKey })
    .returning({ eventKey: operatorBounces.eventKey });
  return inserted ? "inserted" : "duplicate";
}
