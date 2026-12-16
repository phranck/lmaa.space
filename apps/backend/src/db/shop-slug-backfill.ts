import type { Sql } from "postgres";

import {
  allocateShopSlug,
  issuedShopTokens,
  SHOP_SLUG_MAX_LENGTH,
  SHOP_SLUG_PATTERN,
} from "@lmaa/shared";

/**
 * Assigns canonical slugs to every shop that does not have one yet.
 *
 * The migration runner calls this while holding its global advisory lock. Rows
 * are processed by id, so duplicate names receive the same suffixes on every
 * database. Inserts deliberately have no conflict suppression: an unexpected
 * collision aborts startup instead of leaving a shop without a canonical URL.
 *
 * @param sql - Vetted migration connection held under the advisory lock.
 * @returns Number of canonical slug rows inserted.
 */
export async function backfillShopSlugs(sql: Sql): Promise<number> {
  const [existing, missing] = await Promise.all([
    sql<Array<{ slug: string; shopId: number }>>`
      SELECT slug, shop_id AS "shopId"
        FROM shop_slugs
       ORDER BY slug
    `,
    sql<Array<{ id: number; name: string }>>`
      SELECT s.id, s.name
        FROM shops s
       WHERE NOT EXISTS (
         SELECT 1 FROM shop_slugs ss
          WHERE ss.shop_id = s.id
       )
       ORDER BY s.id
       FOR UPDATE OF s
    `,
  ]);

  const unavailable = issuedShopTokens([
    ...existing.map((row) => row.shopId),
    ...missing.map((shop) => shop.id),
  ]);
  for (const row of existing) unavailable.add(row.slug);

  const planned: Array<{ slug: string; shopId: number }> = [];
  for (const shop of missing) {
    const slug = allocateShopSlug(shop.name, unavailable);
    planned.push({ slug, shopId: shop.id });
    unavailable.add(slug);
  }

  await Promise.all(
    planned.map(
      ({ slug, shopId }) => sql`
      INSERT INTO shop_slugs (slug, shop_id)
      VALUES (${slug}, ${shopId})
    `,
    ),
  );
  return planned.length;
}

/** Result of reconciling the one canonical slug retained for each shop. */
export interface ShopSlugRepairResult {
  repaired: number;
}

/**
 * Reconciles each shop's sole readable slug after migrations and backfill.
 *
 * Operator renames keep the published path. Reconcile all other names and
 * repair invalid paths even when an operator last changed the name.
 *
 * @param sql - Vetted migration connection held under the advisory lock.
 * @returns Number of canonical shop slugs changed.
 */
export async function repairShopSlugs(sql: Sql): Promise<ShopSlugRepairResult> {
  const [rows, shops] = await Promise.all([
    sql<Array<{ slug: string; shopId: number }>>`
      SELECT slug, shop_id AS "shopId"
        FROM shop_slugs
       ORDER BY shop_id, slug
    `,
    sql<Array<{ id: number; name: string }>>`
      SELECT id, name
        FROM shops
       ORDER BY id
       FOR UPDATE
    `,
  ]);

  // Read after locking the shops so a concurrent rename that just committed
  // is visible here, including when a later edit changed only other fields.
  const renames = await sql<Array<{ shopId: number; name: string }>>`
    SELECT DISTINCT ON (shop_id) shop_id AS "shopId", changes->'name'->>'after' AS name
      FROM operator_history
     WHERE changes ? 'name'
     ORDER BY shop_id, id DESC
  `;
  const operatorNames = new Map(renames.map((row) => [row.shopId, row.name]));

  const rowsByShopId = new Map<number, Array<(typeof rows)[number]>>();
  for (const row of rows) {
    const owned = rowsByShopId.get(row.shopId) ?? [];
    owned.push(row);
    rowsByShopId.set(row.shopId, owned);
  }

  const issuedTokens = issuedShopTokens(shops.map((shop) => shop.id));
  const unavailable = new Set([...issuedTokens, ...rows.map((row) => row.slug)]);
  const repairs: Array<{ shopId: number; desired: string }> = [];

  for (const shop of shops) {
    const owned = rowsByShopId.get(shop.id) ?? [];
    const current = owned[0];
    if (
      current &&
      operatorNames.get(shop.id) === shop.name &&
      current.slug.length <= SHOP_SLUG_MAX_LENGTH &&
      SHOP_SLUG_PATTERN.test(current.slug) &&
      !issuedTokens.has(current.slug)
    )
      continue;

    const blocked = new Set(unavailable);
    for (const row of owned) blocked.delete(row.slug);
    for (const token of issuedTokens) blocked.add(token);

    const desired = allocateShopSlug(shop.name, blocked);
    if (current?.slug === desired) continue;

    repairs.push({ shopId: shop.id, desired });
    if (current) unavailable.delete(current.slug);
    unavailable.add(desired);
  }

  for (const { shopId, desired } of repairs) {
    await sql`
      UPDATE shop_slugs
         SET slug = ${desired}
       WHERE shop_id = ${shopId}
    `;
  }

  return { repaired: repairs.length };
}
