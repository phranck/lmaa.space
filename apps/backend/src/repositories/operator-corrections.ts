import { createHash } from "node:crypto";

import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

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
export function correctedBouncePredicate(
  shopId: SQLWrapper,
  contactEmail: SQLWrapper,
): SQL<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1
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
  )`;
}
