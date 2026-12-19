import { getTableName } from "drizzle-orm";
import type { Sql } from "postgres";
import { describe, expect, it, vi } from "vitest";

import { loadRepoMigrations, resolveMigrationsFolder } from "./migrations/metadata.js";
import { assertDatabaseReady } from "./readiness.js";
import * as schema from "./tables.js";

function fixture() {
  const tables = Object.values(schema).map((table) => ({ name: getTableName(table), crud: true }));
  const applied = loadRepoMigrations(resolveMigrationsFolder()).map((entry) => ({
    created_at: String(entry.when),
    hash: entry.hash,
  }));
  const query = vi.fn().mockResolvedValueOnce(tables).mockResolvedValueOnce(applied);
  return { tables, applied, query, sql: query as unknown as Sql };
}

describe("database readiness", () => {
  it("requires each CRUD privilege independently and the complete migration journal", async () => {
    const { sql, query } = fixture();
    await expect(assertDatabaseReady(sql)).resolves.toBeUndefined();
    const [tables, history] = query.mock.calls.map(([parts]) => parts.join(""));
    for (const right of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      expect(tables).toContain(`AND has_table_privilege(c.oid, '${right}')`);
    }
    expect(history).toContain("drizzle.__drizzle_migrations");
  });

  it.each(["operator_access", "operator_profiles", "operator_history", "operator_mail"])(
    "rejects missing and restricted %s",
    async (name) => {
      const missing = fixture();
      missing.tables.splice(
        missing.tables.findIndex((t) => t.name === name),
        1,
      );
      await expect(assertDatabaseReady(missing.sql)).rejects.toThrow(`Missing tables [${name}]`);
      const restricted = fixture();
      const table = restricted.tables.find((t) => t.name === name);
      if (!table) throw new Error(name);
      table.crud = false;
      await expect(assertDatabaseReady(restricted.sql)).rejects.toThrow(
        `insufficient privileges [${name}]`,
      );
    },
  );

  it.each(["pending", "extra", "timestamp", "hash"])("rejects %s drift", async (drift) => {
    const { applied, sql } = fixture();
    if (drift === "pending") applied.pop();
    if (drift === "extra") applied.push(applied[0]);
    if (drift === "timestamp") applied[0].created_at = "0";
    if (drift === "hash") applied[0].hash = "changed";
    await expect(assertDatabaseReady(sql)).rejects.toThrow("migration history mismatch");
  });
});
