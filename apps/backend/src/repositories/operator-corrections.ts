import { createHash } from "node:crypto";

import { sql, type SQLWrapper } from "drizzle-orm";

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

// A delayed callback from an older attempt cannot replace the most recent
// bounced invitation. Unlinked imports can only be compared by event time.
export const effectiveBounces = sql`(
  SELECT bounce.shop_id, bounce.occurred_at, bounce.reason,
    CASE WHEN original.recipient_digest <> ${currentDigest(sql`contact.contact_email`)}
      THEN 'corrected' ELSE bounce.type END AS type
  FROM operator_bounces bounce
  JOIN shops contact ON contact.id = bounce.shop_id
  LEFT JOIN operator_mail original ON original.id = bounce.mail_id
    AND original.shop_id = bounce.shop_id
    AND original.kind IN ${invitationKinds} AND original.outcome = 'accepted'
  WHERE bounce.event_key = (
    SELECT candidate.event_key FROM operator_bounces candidate
    WHERE candidate.shop_id = bounce.shop_id
      AND (candidate.mail_id IS NULL OR candidate.mail_id = (
        SELECT max(linked.mail_id) FROM operator_bounces linked
        WHERE linked.shop_id = bounce.shop_id
      ))
    ORDER BY candidate.occurred_at DESC, candidate.event_key DESC LIMIT 1
  )
  -- A bounce takes precedence over conflicting delivery for the same attempt.
  AND NOT EXISTS (
    SELECT 1 FROM operator_mail attempt
    JOIN operator_deliveries delivery ON delivery.mail_id = attempt.id
    WHERE attempt.shop_id = bounce.shop_id AND attempt.id > original.id
      AND attempt.kind IN ${invitationKinds} AND attempt.outcome = 'accepted'
      AND attempt.recipient_digest = ${currentDigest(sql`contact.contact_email`)}
  )
)`;
