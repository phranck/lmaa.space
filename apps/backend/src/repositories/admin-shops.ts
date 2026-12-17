import { isDeepStrictEqual } from "node:util";

import { and, eq, getTableColumns, sql } from "drizzle-orm";

import type {
  AdminShopListItem,
  PaymentMethodKey,
  AdminShopDetail,
  ShopBounceFilter,
  ShopCheckNotes,
  ShopMutableVisibility,
  ShopVisibility,
  SocialMediaLinks,
} from "@lmaa/shared";

import { db } from "../db/client.js";
import {
  deadLinkReports,
  operatorAccess,
  operatorHistory,
  type OperatorDiff,
  shopCategories,
  shops,
  shopSlugs,
} from "../db/schema.js";
import type { Shop as DbShop } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import type { HeadquartersInput } from "./headquarters.js";
import { loadShopHeadquartersMap, upsertShopHeadquarters } from "./headquarters.js";
import { correctedBouncePredicate } from "./operator-corrections.js";
import { recordShopDeletion } from "./shop-history.js";
import { shopImage } from "./shop-image.js";
import { assignCanonicalShopSlug } from "./shop-slugs.js";

/**
 * Payload used when creating a shop from dashboard.
 */
export interface CreateAdminShopData {
  name: string;
  url: string;
  categoryIds: number[];
  region: string[];
  pickup?: string;
  shipping?: string;
  description?: string;
  contactEmail?: string;
  shopCheckNotes?: ShopCheckNotes | null;
  headquarters?: HeadquartersInput | null;
  socialMedia?: SocialMediaLinks;
  paymentMethods?: PaymentMethodKey[];
}

/**
 * Partial patch payload for admin shop updates.
 */
export interface UpdateAdminShopData {
  expectedUpdatedAt?: string;
  name?: string;
  url?: string;
  categoryIds?: number[];
  region?: string[];
  pickup?: string;
  shipping?: string;
  description?: string;
  contactEmail?: string;
  logoBackgroundColor?: string | null;
  shopCheckNotes?: ShopCheckNotes | null;
  headquarters?: HeadquartersInput | null;
  socialMedia?: SocialMediaLinks;
  paymentMethods?: PaymentMethodKey[];
}

// Join at most one event per shop before category aggregation. Choose the latest
// event before filtering by type, including imports that have no local mail ID.
function bounceProjection(enabled: boolean) {
  if (!enabled) return { select: sql``, join: sql``, group: sql`` };
  return {
    select: sql`CASE WHEN b.event_key IS NOT NULL THEN json_build_object(
      'occurredAt', to_char(b.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'type', b.type, 'reason', b.reason
    ) END AS "latestBounce",`,
    join: sql`LEFT JOIN operator_bounces b ON b.event_key = (
      SELECT e.event_key FROM operator_bounces e WHERE e.shop_id = s.id
      ORDER BY e.occurred_at DESC, e.event_key DESC LIMIT 1
    )`,
    group: sql`, b.event_key`,
  };
}

function bounceCondition(filter?: ShopBounceFilter) {
  if (filter === "corrected") return correctedBouncePredicate(sql`s.id`, sql`s.contact_email`);
  if (filter === "with") return sql`b.event_key IS NOT NULL`;
  if (filter === "without") return sql`b.event_key IS NULL`;
  if (filter === "hard" || filter === "soft") return sql`b.type = ${filter}`;
  return undefined;
}

/**
 * Lists all shops with categories and deletion metadata.
 *
 * @param visibility - Optional visibility filter.
 * @param bounce - Omit for callers without delivery access.
 * @returns Shop summaries sorted by name.
 */
export async function listAdminShops(
  visibility?: ShopVisibility,
  bounce?: ShopBounceFilter,
): Promise<AdminShopListItem[]> {
  const projection = bounceProjection(bounce !== undefined);
  const condition = and(
    visibility ? sql`s.visibility = ${visibility}` : undefined,
    bounceCondition(bounce),
  );
  const rows = await db.execute<AdminShopListItem & Record<string, unknown>>(sql`
    SELECT s.id, s.name,
           (SELECT slug FROM shop_slugs WHERE shop_id = s.id) AS slug,
           s.url, s.region,
           s.description,
           s.shipping,
           s.like_count as "likeCount",
           s.contact_email as "contactEmail",
           s.shop_check_notes as "shopCheckNotes",
           s.social_media as "socialMedia",
           s.payment_methods as "paymentMethods",
           ${shopImage("s")} as "ogImage",
           s.logo_background_color as "logoBackgroundColor",
           s.visibility,
           s.delete_reason as "deleteReason",
           s.deleted_was_reported as "deletedWasReported",
           s.created_at as "createdAt",
           to_char(s.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "updatedAt",
           s.visibility_changed_at as "visibilityChangedAt",
           u.username as "deletedByUsername",
           u.first_name as "deletedByFirstName",
           u.last_name as "deletedByLastName",
           s.rejection_token as "rejectionToken",
           s.rejection_admin_note as "rejectionAdminNote",
           s.rejection_long_text as "rejectionLongText",
           CASE WHEN sr.id IS NOT NULL THEN json_build_object(
             'remindAt', sr.remind_at,
             'note', sr.note,
             'isActive', sr.is_active
           ) ELSE NULL END as reminder,
           ${projection.select}
           COALESCE(
             json_agg(json_build_object('id', c.id, 'slug', c.slug, 'name', c.name))
             FILTER (WHERE c.id IS NOT NULL),
             '[]'::json
           ) as categories
    FROM shops s
    ${projection.join}
    LEFT JOIN shop_categories sc ON sc.shop_id = s.id
    LEFT JOIN categories c ON c.id = sc.category_id
    LEFT JOIN admin_users u ON u.id = s.deleted_by
    LEFT JOIN shop_reminders sr ON sr.shop_id = s.id
    ${condition ? sql`WHERE ${condition}` : sql``}
    GROUP BY s.id, u.username, u.first_name, u.last_name, sr.id, sr.remind_at, sr.note, sr.is_active${projection.group}
    ORDER BY s.name
  `);

  const headquartersByShopId = await loadShopHeadquartersMap(rows.map((row) => row.id));
  return rows.map((row) => ({
    ...row,
    headquarters: headquartersByShopId.get(row.id) ?? null,
  }));
}

/**
 * Loads a shop including category assignments.
 *
 * @param id - Shop id.
 * @returns Shop detail or `null` when missing.
 */
export async function getAdminShopById(
  id: number,
  includeBounce = false,
): Promise<AdminShopDetail | null> {
  const projection = bounceProjection(includeBounce);
  const [shop] = await db.execute<AdminShopDetail & Record<string, unknown>>(sql`
    SELECT s.id, s.name,
           (SELECT slug FROM shop_slugs WHERE shop_id = s.id) AS slug,
           s.url, s.region, s.pickup, s.shipping, s.description,
           ${shopImage("s")} as "ogImage", s.logo_background_color as "logoBackgroundColor",
           s.contact_email as "contactEmail",
           s.shop_check_notes as "shopCheckNotes",
           s.like_count as "likeCount",
           s.is_active as "isActive", s.visibility,
           s.rejection_token as "rejectionToken",
           s.rejection_admin_note as "rejectionAdminNote",
           s.rejection_long_text as "rejectionLongText",
           s.social_media as "socialMedia",
           s.payment_methods as "paymentMethods",
           s.created_at as "createdAt", to_char(s.updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "updatedAt",
           ${projection.select}
           COALESCE(
             json_agg(json_build_object('id', c.id, 'slug', c.slug, 'name', c.name))
             FILTER (WHERE c.id IS NOT NULL),
             '[]'::json
           ) as categories
    FROM shops s
    ${projection.join}
    LEFT JOIN shop_categories sc ON sc.shop_id = s.id
    LEFT JOIN categories c ON c.id = sc.category_id
    WHERE s.id = ${id}
    GROUP BY s.id${projection.group}
  `);

  const headquartersByShopId = shop ? await loadShopHeadquartersMap([id]) : null;
  return shop
    ? {
        ...shop,
        headquarters: headquartersByShopId?.get(id) ?? null,
      }
    : null;
}

// Keep historical import data in storage only, including on write responses.
const {
  needsReview: _needsReview,
  reviewData: _reviewData,
  ...adminShopColumns
} = getTableColumns(shops);
type SavedAdminShop = Omit<DbShop, "needsReview" | "reviewData"> & { slug: string };

/**
 * Creates a shop and all category links in a single transaction.
 *
 * @param data - Validated shop payload.
 * @returns Inserted shop with its canonical slug.
 */
export async function createAdminShop(data: CreateAdminShopData): Promise<SavedAdminShop> {
  return db.transaction(async (tx) => {
    const { categoryIds, contactEmail, headquarters, ...shopData } = data;
    const [shop] = await tx
      .insert(shops)
      .values({
        ...shopData,
        contactEmail: contactEmail || null,
      })
      .returning(adminShopColumns);

    const slug = await assignCanonicalShopSlug(tx, shop.id, shop.name);

    if (categoryIds.length > 0) {
      await tx
        .insert(shopCategories)
        .values(categoryIds.map((categoryId) => ({ shopId: shop.id, categoryId })));
    }

    await upsertShopHeadquarters(tx, shop.id, headquarters);

    return { ...shop, slug };
  });
}

/**
 * Updates one shop and optionally replaces category links.
 *
 * Hidden behavior: when `categoryIds` is present, all previous links are
 * removed before new links are inserted.
 *
 * @param id - Shop id.
 * @param data - Partial update payload.
 * @returns Updated shop row or `null` if not found.
 */
export async function updateAdminShop(
  id: number,
  data: UpdateAdminShopData,
): Promise<SavedAdminShop | null> {
  return db.transaction(async (tx) => {
    const {
      categoryIds,
      expectedUpdatedAt,
      contactEmail,
      headquarters,
      shopCheckNotes,
      ...shopData
    } = data;

    // Compare the original form version after waiting for any operator write.
    const [previous] = await tx
      .select(adminShopColumns)
      .from(shops)
      .where(eq(shops.id, id))
      .for("update");
    if (!previous) return null;
    if (
      expectedUpdatedAt !== undefined &&
      Date.parse(expectedUpdatedAt) !== previous.updatedAt.getTime()
    )
      throw new HttpError(
        409,
        "Der Shop wurde inzwischen geändert. Bitte lade die Seite neu und prüfe deine Änderungen.",
        "SHOP_STALE",
      );
    const [shop] = await tx
      .update(shops)
      .set({
        ...shopData,
        ...(contactEmail !== undefined ? { contactEmail: contactEmail || null } : {}),
        ...(shopCheckNotes !== undefined ? { shopCheckNotes } : {}),
        updatedAt: new Date(Math.max(Date.now(), previous.updatedAt.getTime() + 1)),
      })
      .where(eq(shops.id, id))
      .returning(adminShopColumns);

    let slug: string | null = null;
    if (shop) {
      const changes: OperatorDiff = {};
      function record(field: string, before: unknown, after: unknown) {
        if (!isDeepStrictEqual(before, after)) changes[field] = { before, after };
      }
      // Only record public content. Internal review notes and contact handovers stay private.
      for (const key of [
        "name",
        "url",
        "shipping",
        "pickup",
        "description",
        "socialMedia",
        "logoBackgroundColor",
      ] as const)
        record(key, previous[key], shop[key]);
      for (const key of ["region", "paymentMethods"] as const)
        if (!isDeepStrictEqual(new Set(previous[key]), new Set(shop[key])))
          record(key, previous[key], shop[key]);
      record(
        "brandsOrProducts",
        previous.shopCheckNotes?.brandsOrProducts ?? [],
        shop.shopCheckNotes?.brandsOrProducts ?? [],
      );
      if (previous.contactEmail !== shop.contactEmail)
        await tx.delete(operatorAccess).where(eq(operatorAccess.shopId, id));
      if (previous.name !== shop.name) {
        slug = await assignCanonicalShopSlug(tx, shop.id, shop.name);
      } else {
        const [current] = await tx
          .select({ slug: shopSlugs.slug })
          .from(shopSlugs)
          .where(eq(shopSlugs.shopId, id));
        if (!current) throw new Error("Missing canonical shop slug");
        slug = current.slug;
      }

      if (categoryIds !== undefined) {
        const existing = await tx
          .select({ id: shopCategories.categoryId })
          .from(shopCategories)
          .where(eq(shopCategories.shopId, id))
          .orderBy(shopCategories.categoryId);
        record(
          "categoryIds",
          existing.map((row) => row.id),
          [...categoryIds].sort((a, b) => a - b),
        );
        await tx.delete(shopCategories).where(eq(shopCategories.shopId, id));

        if (categoryIds.length > 0) {
          await tx
            .insert(shopCategories)
            .values(categoryIds.map((categoryId) => ({ shopId: id, categoryId })));
        }
      }

      if (headquarters !== undefined) {
        const address = async () => {
          const hq = (await loadShopHeadquartersMap([id], tx)).get(id);
          if (!hq) return null;
          const { street, postalCode, city, state, countryCode } = hq;
          return { street, postalCode, city, state, countryCode };
        };
        const before = await address();
        await upsertShopHeadquarters(tx, id, headquarters);
        record("headquarters", before, await address());
      }
      if (Object.keys(changes).length)
        await tx.insert(operatorHistory).values({ shopId: id, actor: "editorial", changes });
    }

    return shop && slug ? { ...shop, slug } : null;
  });
}

/**
 * Returns shop counts grouped by visibility.
 *
 * @returns Record mapping each visibility to its count plus a total.
 */
export async function getShopVisibilityCounts(): Promise<Record<ShopVisibility | "all", number>> {
  const rows = await db.execute<
    { visibility: ShopVisibility; count: number } & Record<string, unknown>
  >(sql`
    SELECT visibility, count(*)::int AS count
    FROM shops
    GROUP BY visibility
  `);

  const counts: Record<string, number> = { all: 0, public: 0, onhold: 0, deleted: 0, rejected: 0 };
  for (const row of rows) {
    counts[row.visibility] = row.count;
    counts.all += row.count;
  }
  return counts as Record<ShopVisibility | "all", number>;
}

/**
 * Permanently deletes a shop and its dependent dead-link reports.
 *
 * @param id - Shop id.
 * @returns Resolves when transaction has completed.
 */
export async function permanentlyDeleteAdminShop(
  id: number,
  details: { notes: string | null; publicReason: string | null },
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [shop] = await tx
      .select({
        id: shops.id,
        name: shops.name,
        url: shops.url,
        submissionId: shops.submissionId,
        deleteReason: shops.deleteReason,
      })
      .from(shops)
      .where(eq(shops.id, id))
      .for("update");
    if (!shop) return false;
    await recordShopDeletion(tx, shop, {
      type: "editorial",
      notes: details.notes || shop.deleteReason,
      publicReason: details.publicReason,
    });
    const [deleted] = await tx.delete(shops).where(eq(shops.id, id)).returning({ id: shops.id });
    if (!deleted) throw new Error("Missing locked shop");
    return true;
  });
}

/**
 * Marks a shop as deleted while preserving its row for auditability.
 *
 * Hidden behavior: clears dead-link reports after the visibility switch.
 *
 * @param id - Shop id.
 * @param adminId - Actor admin id, nullable for system actions.
 * @param reason - Optional delete reason shown in dashboard.
 * @param wasReported - Indicates if deletion originated from user reports.
 * @returns Resolves when flags are persisted.
 */
export async function markAdminShopDeleted(
  id: number,
  adminId: number | null,
  reason: string | null,
  wasReported: boolean,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [updated] = await tx
      .update(shops)
      .set({
        visibility: "deleted",
        deletedBy: adminId,
        deleteReason: reason,
        deletedWasReported: wasReported,
        visibilityChangedAt: now,
        updatedAt: now,
      })
      .where(eq(shops.id, id))
      .returning({ id: shops.id });

    if (updated) {
      await tx.delete(operatorAccess).where(eq(operatorAccess.shopId, id));
      await tx.delete(deadLinkReports).where(eq(deadLinkReports.shopId, id));
    }

    return Boolean(updated);
  });
}

/**
 * Switches mutable visibility state and clears unrelated metadata.
 *
 * For `rejected`: stores `rejectionToken`, `rejectionAdminNote` and `rejectionLongText`
 * from options.
 * For `public`/`onhold`: clears all deletion and rejection metadata.
 *
 * @param id - Shop id.
 * @param visibility - Target visibility.
 * @param options - Optional rejection payload (only used when visibility is `"rejected"`).
 * @returns Previous visibility under the row lock, or null when the shop was not found.
 */
export async function setAdminShopVisibility(
  id: number,
  visibility: ShopMutableVisibility,
  options?: {
    rejectionToken?: string | null;
    rejectionAdminNote?: string | null;
    rejectionLongText?: string | null;
  },
): Promise<ShopVisibility | null> {
  const isRejected = visibility === "rejected";
  return db.transaction(async (tx) => {
    const [previous] = await tx
      .select({ visibility: shops.visibility })
      .from(shops)
      .where(eq(shops.id, id))
      .for("update");
    if (!previous) return null;
    const now = new Date();
    const [updated] = await tx
      .update(shops)
      .set({
        visibility,
        deletedBy: null,
        deletedWasReported: false,
        deleteReason: isRejected ? null : null,
        rejectionToken: isRejected ? (options?.rejectionToken ?? null) : null,
        rejectionAdminNote: isRejected ? (options?.rejectionAdminNote ?? null) : null,
        rejectionLongText: isRejected ? (options?.rejectionLongText ?? null) : null,
        visibilityChangedAt: now,
        updatedAt: now,
      })
      .where(eq(shops.id, id))
      .returning({ id: shops.id });
    if (updated) await tx.delete(operatorAccess).where(eq(operatorAccess.shopId, id));
    return updated ? previous.visibility : null;
  });
}

/**
 * Reads the canonical URL of a shop.
 *
 * @param id - Shop id.
 * @returns URL or `null` when shop does not exist.
 */
export async function getAdminShopUrl(id: number): Promise<string | null> {
  const [shop] = await db.select({ url: shops.url }).from(shops).where(eq(shops.id, id));
  return shop?.url ?? null;
}

/**
 * Stores the resolved OG image URL for a shop.
 *
 * @param id - Shop id.
 * @param ogImage - URL or `null` to clear.
 * @returns Resolves when update has been written.
 */
export async function setAdminShopOgImage(id: number, ogImage: string | null): Promise<void> {
  await db.update(shops).set({ ogImage }).where(eq(shops.id, id));
}

/**
 * Updates the delete reason for a soft-deleted shop.
 *
 * @param id - Shop id.
 * @param reason - New reason text or `null` to clear.
 * @returns Resolves when update has been written.
 */
export async function updateAdminShopDeleteReason(
  id: number,
  reason: string | null,
): Promise<boolean> {
  const [updated] = await db
    .update(shops)
    .set({ deleteReason: reason, updatedAt: new Date() })
    .where(eq(shops.id, id))
    .returning({ id: shops.id });
  return Boolean(updated);
}
