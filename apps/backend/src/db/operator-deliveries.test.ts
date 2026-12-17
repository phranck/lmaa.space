import { readFileSync } from "node:fs";

import { getTableConfig } from "drizzle-orm/pg-core";
import { expect, it } from "vitest";

import { loadRepoMigrations, resolveMigrationsFolder } from "./migrations/metadata.js";
import * as schema from "./schema.js";

it("keeps one delivery timestamp per mail and removes it with its mail", () => {
  const table = getTableConfig(schema.operatorDeliveries);
  expect(table.columns).toMatchObject([
    { name: "mail_id", primary: true, notNull: true },
    { name: "delivered_at", notNull: true },
  ]);
  expect(table.columns[1].getSQLType()).toBe("timestamp with time zone");
  const [fk] = table.foreignKeys;
  expect(fk.reference().columns[0]).toBe(schema.operatorDeliveries.mailId);
  expect(fk.reference().foreignColumns[0]).toBe(schema.operatorMail.id);
  expect(fk.onDelete).toBe("cascade");
});

it("adds only the delivery table without inferring delivery from provider acceptance", () => {
  const migration = loadRepoMigrations(resolveMigrationsFolder()).find((m) =>
    m.createdTables.includes("operator_deliveries"),
  );
  expect(migration?.createdTables).toEqual(["operator_deliveries"]);
  if (!migration) return;
  const ddl = readFileSync(migration.filePath, "utf8");
  expect(ddl).toContain('REFERENCES "public"."operator_mail"("id") ON DELETE cascade');
  expect(ddl).not.toMatch(/(?:^|;)\s*(?:UPDATE|DELETE FROM|INSERT INTO|DROP|TRUNCATE)\b/im);
});
