import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { operatorDeliveries } from "../db/schema.js";

/** Callers resolve the accepted mail first. Webhook and verified backfill can race. */
export async function recordOperatorDelivery(
  db: Pick<PgDatabase<PgQueryResultHKT>, "insert">,
  { mailId, deliveredAt }: typeof operatorDeliveries.$inferInsert,
): Promise<"inserted" | "duplicate"> {
  const [inserted] = await db
    .insert(operatorDeliveries)
    .values({ mailId, deliveredAt })
    .onConflictDoNothing({ target: operatorDeliveries.mailId })
    .returning({ mailId: operatorDeliveries.mailId });
  return inserted ? "inserted" : "duplicate";
}
