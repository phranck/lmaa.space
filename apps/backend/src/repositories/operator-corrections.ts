import { createHash } from "node:crypto";

import { and, eq, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { operatorBounces, operatorMail, shops } from "../db/schema.js";
import { extractRecipientAddress } from "../lib/email-address.js";

export type CorrectedInvitation = {
  shopId: number;
  name: string;
  recipient: string;
  eventKey: string;
  mailId: number;
  lastAttemptId: number | null;
};

export function recipientDigest(address: string): string {
  return createHash("sha256").update(address.trim().toLowerCase()).digest("hex");
}

// Mirror extractRecipientAddress for both bare recipients and display names.
function currentDigest(contact: SQLWrapper) {
  const trimmed = sql`regexp_replace(${contact}, '^\\s+|\\s+$', '', 'g')`;
  const address = sql`regexp_replace(${trimmed}, '^.*<\\s*([^<>]*?)\\s*>$', '\\1', '')`;
  // PostgreSQL may apply simple lowercase mappings. Expand dotted I and
  // handle a word-final Greek sigma without requiring an ICU collation.
  const folded = sql`lower(regexp_replace(replace(${address}, 'İ', 'i\u0307'),
    '([[:alpha:]])Σ(?![[:alpha:]])', '\\1ς', 'g'))`;
  return sql`CASE WHEN length(${trimmed}) <= 320
    AND regexp_match(${trimmed}, '[\\x01-\\x1f\\x7f]') IS NULL
    AND regexp_match(${address}, '^[^\\s@,;<>"]+@[^\\s@,;<>"]+\\.[^\\s@,;<>"]+$') IS NOT NULL
    THEN encode(sha256(convert_to(${folded}, 'UTF8')), 'hex') END`;
}

const invitationKinds = sql`('approval', 'invitation', 'notification', 'notification-repeat')`;

// Order attempts by reservation ID, not callback arrival. A successful repeat
// retires every earlier bounce even if the shop later changes address again.
function correctionEvent(shopId: SQLWrapper, contactEmail: SQLWrapper) {
  return sql<string | null>`(
    SELECT bounce.event_key
    FROM operator_bounces bounce
    JOIN operator_mail original ON original.id = bounce.mail_id AND original.shop_id = bounce.shop_id
    JOIN operator_profiles profile ON profile.shop_id = bounce.shop_id
    JOIN shops active_shop ON active_shop.id = bounce.shop_id
    JOIN shop_slugs canonical ON canonical.shop_id = bounce.shop_id
    WHERE bounce.shop_id = ${shopId}
      AND active_shop.visibility = 'public' AND active_shop.is_active AND canonical.slug <> ''
      AND profile.invitation_sent AND profile.invitation_state = 'accepted'
      AND original.kind IN ${invitationKinds} AND original.outcome = 'accepted'
      AND original.recipient_digest <> ${currentDigest(contactEmail)}
      AND NOT EXISTS (
        SELECT 1 FROM operator_mail attempt
        WHERE attempt.shop_id = bounce.shop_id AND attempt.id > original.id
          AND (attempt.kind IN ${invitationKinds} OR attempt.kind = 'reconciliation')
          AND attempt.outcome IN ('accepted','sending','unknown')
      )
      AND NOT EXISTS (
        SELECT 1 FROM operator_bounces unresolved
        WHERE unresolved.shop_id = bounce.shop_id AND unresolved.mail_id IS NULL
          AND (unresolved.occurred_at, unresolved.event_key) > (bounce.occurred_at, bounce.event_key)
      )
    ORDER BY bounce.occurred_at DESC, bounce.event_key DESC LIMIT 1
  )`;
}

export function correctedBouncePredicate(
  shopId: SQLWrapper,
  contactEmail: SQLWrapper,
): SQL<boolean> {
  return sql<boolean>`${correctionEvent(shopId, contactEmail)} IS NOT NULL`;
}

export async function listCorrectedInvitations(
  db: Pick<PgDatabase<PgQueryResultHKT>, "select">,
  shopId?: number,
): Promise<CorrectedInvitation[]> {
  const rows = await db
    .select({
      shopId: shops.id,
      name: shops.name,
      contact: shops.contactEmail,
      originalDigest: operatorMail.recipientDigest,
      eventKey: operatorBounces.eventKey,
      mailId: operatorBounces.mailId,
      lastAttemptId: sql<number | null>`(SELECT max(repeat_mail.id) FROM operator_mail repeat_mail
      WHERE repeat_mail.shop_id = ${shops.id} AND repeat_mail.kind = 'notification-repeat')`,
    })
    .from(shops)
    .innerJoin(
      operatorBounces,
      and(
        eq(operatorBounces.shopId, shops.id),
        eq(operatorBounces.eventKey, correctionEvent(shops.id, shops.contactEmail)),
      ),
    )
    .innerJoin(operatorMail, eq(operatorMail.id, operatorBounces.mailId))
    .where(shopId === undefined ? undefined : eq(shops.id, shopId))
    .orderBy(shops.id);
  return rows.flatMap(({ contact, mailId, originalDigest, ...row }) => {
    const recipient = extractRecipientAddress(contact);
    return recipient &&
      mailId !== null &&
      originalDigest &&
      recipientDigest(recipient) !== originalDigest
      ? [{ ...row, recipient, mailId }]
      : [];
  });
}
