import { eq, sql } from "drizzle-orm";

import { db } from "../db/client.js";
import { appSettings } from "../db/schema.js";

export async function getSetting(key: string): Promise<string | null> {
  const [row] = await db
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .limit(1);
  return row?.value ?? null;
}

export async function getSettings(keys: string[]): Promise<Record<string, string>> {
  if (keys.length === 0) return {};
  const keySet = new Set(keys);
  const rows = await db
    .select({ key: appSettings.key, value: appSettings.value })
    .from(appSettings);
  const result: Record<string, string> = {};
  for (const row of rows) {
    if (keySet.has(row.key)) {
      result[row.key] = row.value;
    }
  }
  return result;
}

export async function putSetting(
  key: string,
  value: string,
  executor: Pick<typeof db, "insert"> = db,
): Promise<void> {
  await executor
    .insert(appSettings)
    .values({ key, value })
    .onConflictDoUpdate({
      target: appSettings.key,
      set: { value, updatedAt: sql`now()` },
    });
}

export async function deleteSetting(key: string): Promise<void> {
  await db.delete(appSettings).where(eq(appSettings.key, key));
}
