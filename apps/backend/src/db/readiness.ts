import { getTableName, is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import type { Sql } from "postgres";

import { loadRepoMigrations, resolveMigrationsFolder } from "./migrations/metadata.js";
import * as schema from "./tables.js";

const expectedTables = Object.values(schema)
  .filter((table) => is(table, PgTable))
  .map((table) => getTableName(table));
let migrations: ReturnType<typeof loadRepoMigrations>;

export class DatabaseReadinessError extends Error {}

/** Check the runtime connection even when migration privileges belong to a different role. */
export async function assertDatabaseReady(sql: Sql): Promise<void> {
  const tables = await sql<{ name: string; crud: boolean }[]>`
    SELECT c.relname AS name,
           has_schema_privilege(n.oid, 'USAGE')
           AND has_table_privilege(c.oid, 'SELECT')
           AND has_table_privilege(c.oid, 'INSERT')
           AND has_table_privilege(c.oid, 'UPDATE')
           AND has_table_privilege(c.oid, 'DELETE') AS crud
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  `;
  const permissions = new Map(tables.map((row) => [row.name, row.crud]));
  const missing = expectedTables.filter((name) => !permissions.has(name));
  const denied = expectedTables.filter((name) => permissions.has(name) && !permissions.get(name));
  if (missing.length || denied.length) {
    throw new DatabaseReadinessError(
      `Missing tables [${missing.join(", ")}], insufficient privileges [${denied.join(", ")}]`,
    );
  }

  migrations ??= loadRepoMigrations(resolveMigrationsFolder());
  const applied = await sql<{ hash: string; created_at: string }[]>`
    SELECT hash, created_at FROM drizzle.__drizzle_migrations ORDER BY created_at
  `;
  if (
    !migrations.length ||
    applied.length !== migrations.length ||
    migrations.some(
      (entry, i) => entry.when !== Number(applied[i].created_at) || entry.hash !== applied[i].hash,
    )
  ) {
    throw new DatabaseReadinessError("Drizzle migration history mismatch");
  }
}
