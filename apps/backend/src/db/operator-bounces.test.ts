import { readFileSync } from "node:fs";

import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { loadRepoMigrations, resolveMigrationsFolder } from "./migrations/metadata.js";
import * as schema from "./schema.js";

describe("operator bounce history", () => {
  it("keeps events independently of local mail history and removes them with their shop", () => {
    const table = Object.entries(schema).find(([name]) => name === "operatorBounces")?.[1];
    expect(table).toBeDefined();
    if (!table) return;
    const config = getTableConfig(table);
    const shop = config.foreignKeys.find(
      (f) => f.reference().foreignColumns[0] === schema.shops.id,
    );
    expect(shop?.reference().columns[0]).toMatchObject({ name: "shop_id", notNull: true });
    expect(shop?.onDelete).toBe("cascade");
    const mail = config.foreignKeys.find(
      (f) => f.reference().foreignColumns[0] === schema.operatorMail.id,
    );
    expect(mail?.reference().columns[0]).toMatchObject({ name: "mail_id", notNull: false });
    expect(mail?.onDelete).toBe("set null");
  });

  it("adds the event table through Drizzle without rewriting accepted mail or invitation flags", () => {
    const migration = loadRepoMigrations(resolveMigrationsFolder()).find((m) =>
      m.createdTables.includes("operator_bounces"),
    );
    expect(migration).toBeDefined();
    if (!migration) return;
    const ddl = readFileSync(migration.filePath, "utf8");
    expect(ddl).toContain('REFERENCES "public"."shops"("id") ON DELETE cascade');
    expect(ddl).toContain('REFERENCES "public"."operator_mail"("id") ON DELETE set null');
    expect(ddl).not.toMatch(/(?:^|;)\s*(?:UPDATE|DELETE FROM|INSERT INTO|DROP|TRUNCATE)\b/im);
  });
});

it("limits unique provider digests to accepted invitation attempts", () => {
  const config = getTableConfig(schema.operatorMail);
  expect(config.columns.find((c) => c.name === "provider_message_digest")).toMatchObject({
    notNull: false,
    isUnique: true,
  });
  const sql = config.checks.map((c) => new PgDialect().sqlToQuery(c.value).sql).join(" ");
  for (const fragment of [
    "^[0-9a-f]{64}$",
    "'accepted'",
    "'approval'",
    "'invitation'",
    "'notification'",
    "'notification-repeat'",
  ])
    expect(sql).toContain(fragment);
});

it("stores only the digest, references, type, sanitized reason and time with a latest-event index", () => {
  const table = Object.entries(schema).find(([name]) => name === "operatorBounces")?.[1];
  expect(table).toBeDefined();
  if (!table) return;
  const config = getTableConfig(table);
  expect(config.columns.map((c) => c.name).sort()).toEqual([
    "event_key",
    "mail_id",
    "occurred_at",
    "reason",
    "shop_id",
    "type",
  ]);
  expect(config.columns.find((c) => c.name === "event_key")?.primary).toBe(true);
  expect(config.columns.find((c) => c.name === "occurred_at")?.getSQLType()).toBe(
    "timestamp with time zone",
  );
  const checks = config.checks.map((c) => new PgDialect().sqlToQuery(c.value).sql).join(" ");
  for (const fragment of ["^[0-9a-f]{64}$", "'hard'", "'soft'", "500"])
    expect(checks).toContain(fragment);
  expect(
    config.indexes.some(
      (index) =>
        index.config.columns.map((c) => ("name" in c ? c.name : "")).join(",") ===
        "shop_id,occurred_at",
    ),
  ).toBe(true);
});
