import { createHash } from "node:crypto";

import { and, desc, eq, sql } from "drizzle-orm";

import {
  containsDeletionEmail,
  type ShopHistoryItem,
  type ShopHistoryQuery,
} from "@lmaa/contracts";

import { db } from "../db/client.js";
import { shopDeletions, submissions, type OperatorDiff, type Shop } from "../db/schema.js";
import { normalizeSubmittedShopUrl } from "../lib/submitted-shop-url.js";
import type { Tx } from "../services/operator-access.js";

// A marketplace can host unrelated shops in different paths or subdomains.
function shopKey(url: string) {
  const clean = normalizeSubmittedShopUrl(url);
  if (!clean) return null;
  const parsed = new URL(clean);
  const key =
    parsed.host.replace(/\.$/, "") +
    parsed.pathname.replace(/\/+$/, "").replace(/%[0-9a-f]{2}/gi, (encoded) => {
      const value = String.fromCharCode(Number.parseInt(encoded.slice(1), 16));
      return /^[a-z0-9._~-]$/i.test(value) ? value : encoded.toUpperCase();
    });
  // Preserve path-specific matching without keeping an address in the key.
  return containsDeletionEmail(key)
    ? "sha256:" + createHash("sha256").update(key).digest("hex")
    : key;
}

export async function deletedShopReason(url: string, reader: Tx | typeof db = db) {
  const key = shopKey(url);
  if (!key) return null;
  const [record] = await reader
    .select({ reason: shopDeletions.publicReason })
    .from(shopDeletions)
    .where(eq(shopDeletions.urlKey, key))
    .orderBy(desc(shopDeletions.createdAt), desc(shopDeletions.shopId))
    .limit(1);
  return record?.reason ?? null;
}

type Deletion =
  | { type: "self" }
  | { type: "editorial"; publicReason: string | null; notes: string | null };

// The caller holds the shop lock and deletes the shop in this transaction.
// This row is both the audit entry and the resubmission block.
export async function recordShopDeletion(
  tx: Tx,
  shop: Pick<Shop, "id" | "url" | "name" | "submissionId">,
  details: Deletion,
) {
  const url = normalizeSubmittedShopUrl(shop.url);
  const urlKey = shopKey(shop.url);
  if (!url || !urlKey) throw new Error("Missing canonical shop address");
  const [submission] =
    details.type === "editorial" && shop.submissionId !== null
      ? await tx
          .select({
            createdAt: submissions.createdAt,
            reviewedAt: submissions.reviewedAt,
            status: submissions.status,
          })
          .from(submissions)
          .where(eq(submissions.id, shop.submissionId))
          .for("share")
      : [];
  await tx.insert(shopDeletions).values({
    shopId: shop.id,
    type: details.type,
    shopName: containsDeletionEmail(shop.name) ? "[entfernt]" : shop.name,
    url: containsDeletionEmail(url) ? new URL(url).origin : url,
    urlKey,
    createdAt: new Date(),
    submittedAt: submission?.createdAt ?? null,
    approvedAt: submission?.status === "approved" ? submission.reviewedAt : null,
    notes:
      details.type === "editorial" && !containsDeletionEmail(details.notes) ? details.notes : null,
    publicReason:
      details.type === "self"
        ? "Dieser Shop wurde auf Wunsch des Shopbetreibers entfernt."
        : details.publicReason && !containsDeletionEmail(details.publicReason)
          ? details.publicReason
          : "Dieser Shop wurde von der Redaktion entfernt.",
  });
}

const editFields = new Set([
  "name",
  "url",
  "contactEmail",
  "categories",
  "categoryIds",
  "headquarters",
  "region",
  "shipping",
  "pickup",
  "logoBackgroundColor",
  "paymentMethods",
  "socialMedia",
  "description",
  "brandsOrProducts",
  "logo",
]);
export function changesForAdmin(changes: OperatorDiff | null) {
  return Object.fromEntries(
    Object.entries(changes ?? {})
      .filter(([field]) => editFields.has(field))
      .map(([field, { before, after }]) => [
        field,
        field === "logo" ? { before: Boolean(before), after: Boolean(after) } : { before, after },
      ]),
  );
}

function timestamp(value: string | Date) {
  if (value instanceof Date) return value.toISOString();
  return new Date(/Z$|[+-]\d\d:\d\d$/.test(value) ? value : value + "Z").toISOString();
}

export async function listShopHistory({ type, q, page, limit }: ShopHistoryQuery) {
  const filter = and(
    type ? sql`type = ${type}` : undefined,
    q
      ? sql`(strpos(lower("shopName"), lower(${q})) > 0 OR strpos(lower(url), lower(${q})) > 0)`
      : undefined,
  );
  // One snapshot for both count and page, including empty pages. The original
  // operator_history row represents a whole save, not one row per field.
  const rows = await db.execute<
    Omit<ShopHistoryItem, "id"> & { eventId: number | null; total: number }
  >(sql`
  WITH events AS (
    SELECT CASE WHEN h.actor = 'editorial' THEN 'editorial-edit' ELSE 'edit' END AS type,
      h.id AS "eventId",h.created_at AS "createdAt",
      s.id AS "shopId",s.name AS "shopName",s.url,
      NULL AS "submittedAt",NULL AS "approvedAt",NULL AS notes,NULL AS "publicReason",h.changes
    FROM operator_history h JOIN shops s ON s.id=h.shop_id
    UNION ALL
    SELECT d.type,d.shop_id,d.created_at,d.shop_id,d.shop_name,d.url,
      d.submitted_at,d.approved_at,d.notes,d.public_reason,NULL
    FROM shop_deletions d
  ), filtered AS (
    SELECT * FROM events ${filter ? sql`WHERE ${filter}` : sql``}
  ), page AS (
    SELECT * FROM filtered ORDER BY "createdAt" DESC,type,"eventId" DESC
    LIMIT ${limit} OFFSET ${(page - 1) * limit}
  )
  SELECT counts.total,page.* FROM (SELECT count(*)::int AS total FROM filtered) counts
  LEFT JOIN page ON true ORDER BY page."createdAt" DESC,page.type,page."eventId" DESC`);
  const items: ShopHistoryItem[] = rows.flatMap(({ total: _total, eventId, ...row }) =>
    eventId === null
      ? []
      : [
          {
            ...row,
            id: row.type + ":" + eventId,
            createdAt: timestamp(row.createdAt),
            submittedAt: row.submittedAt ? timestamp(row.submittedAt) : null,
            approvedAt: row.approvedAt ? timestamp(row.approvedAt) : null,
            changes: changesForAdmin(row.changes),
          },
        ],
  );
  return { items, total: rows[0]?.total ?? 0 };
}
