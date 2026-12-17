import { readFileSync } from "node:fs";

import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";

import { loadRepoMigrations, resolveMigrationsFolder } from "./migrations/metadata.js";
import {
  editorialAccess,
  operatorAccess,
  operatorHistory,
  operatorMail,
  operatorProfiles,
  sessions,
  shops,
} from "./schema.js";

const migrations = loadRepoMigrations(resolveMigrationsFolder());
const tables = [operatorAccess, operatorHistory, operatorMail, operatorProfiles];

describe("shop operator persistence", () => {
  it("adds only shop-bound tables, constraints and indexes without seeding or updating shops", () => {
    const creation = migrations.find((m) => m.tag === "0106_shop_operators");
    const constraints = migrations.find((m) => m.tag === "0107_operator_constraints");
    if (!creation || !constraints) throw new Error("Missing operator migration");
    expect(creation.createdTables.sort()).toEqual(tables.map((t) => getTableConfig(t).name).sort());
    const sql = migrations
      .filter(
        (m) =>
          m === creation ||
          m === constraints ||
          m.createdColumns.some(
            (c) => c.tableName === "operator_history" && c.columnName === "actor",
          ) ||
          m.tag === "0110_operator_recipient_digest" ||
          m.createdTables.includes("operator_bounces"),
      )
      .map((m) => readFileSync(m.filePath, "utf8"))
      .join("\n");
    for (const statement of sql
      .replaceAll("--> statement-breakpoint", "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)) {
      expect(statement).toMatch(
        /^(?:CREATE (?:TABLE|INDEX)|ALTER TABLE) "(?:operator_|editorial_access)/,
      );
    }
    const dialect = new PgDialect();
    for (const table of tables) {
      const config = getTableConfig(table);
      expect(table.shopId.notNull).toBe(true);
      expect(config.foreignKeys).toHaveLength(1);
      const [fk] = config.foreignKeys;
      expect(fk.reference().columns[0]).toBe(table.shopId);
      expect(fk.reference().foreignColumns[0]).toBe(shops.id);
      expect(fk.onDelete).toBe("cascade");
      for (const check of config.checks) {
        expect(sql).toContain(
          `CONSTRAINT "${check.name}" CHECK (${dialect.sqlToQuery(check.value).sql})`,
        );
      }
    }
  });

  it("keeps a single unclaimed invitation per shop, independent of codes and mail attempts", () => {
    expect(operatorProfiles.shopId.primary).toBe(true);
    expect(operatorProfiles.invitationState.default).toBe("pending");
    expect(operatorProfiles.invitationSent.default).toBe(false);
    expect(operatorProfiles.attemptedAt.notNull).toBe(false);
    expect(operatorProfiles.logo.notNull).toBe(false);
    expect(operatorMail.id.primary).toBe(true);
    expect(operatorMail.createdAt.hasDefault).toBe(true);
    expect(operatorHistory.changes.notNull).toBe(true);
    expect(getTableConfig(operatorProfiles).checks.map((c) => c.name)).toEqual([
      "operator_invitation_state",
      "operator_invitation_sent",
    ]);
  });

  it("requires a protected verifier, binding and expiry for each access record", () => {
    expect(operatorAccess.digest.primary).toBe(true);
    expect(operatorAccess.binding.notNull).toBe(true);
    expect(operatorAccess.expiresAt.notNull).toBe(true);
    expect(operatorAccess.attempts.default).toBe(0);
    expect(getTableConfig(operatorAccess).checks.map((c) => c.name)).toEqual([
      "operator_access_kind",
      "operator_access_verifiers",
      "operator_access_contact",
      "operator_access_attempts",
    ]);
  });
});

describe("editorial shop access", () => {
  it("attributes existing history to operators and limits new entries to the two actors", () => {
    expect(operatorHistory.actor).toMatchObject({ default: "operator", notNull: true });
    const checks = getTableConfig(operatorHistory).checks.map(
      (c) => new PgDialect().sqlToQuery(c.value).sql,
    );
    expect(checks).toContain(`"operator_history"."actor" IN ('operator', 'editorial')`);
  });

  it("ties expiring credentials only to the shop and dashboard session IDs", () => {
    expect(editorialAccess).toBeDefined();
    const config = getTableConfig(editorialAccess);
    expect(editorialAccess.digest.primary).toBe(true);
    expect(editorialAccess.expiresAt.dataType).toBe("date");
    expect(config.columns.every((column) => column.notNull)).toBe(true);
    expect(config.foreignKeys).toHaveLength(2);
    for (const [source, target] of [
      [editorialAccess.shopId, shops.id],
      [editorialAccess.sessionId, sessions.id],
    ] as const) {
      const fk = config.foreignKeys.find((key) => key.reference().columns[0] === source);
      expect(fk?.reference().foreignColumns).toHaveLength(1);
      expect(fk?.reference().foreignColumns[0]).toBe(target);
      expect(fk?.onDelete).toBe("cascade");
    }
  });

  it("migrates only hashed tickets and sessions with a backwards-compatible actor default", () => {
    const migration = migrations.find((m) => m.createdTables.includes("editorial_access"));
    if (!migration) throw new Error("Missing editorial access migration");
    const sql = readFileSync(migration.filePath, "utf8");
    expect(sql).toContain(
      `ALTER TABLE "operator_history" ADD COLUMN "actor" text DEFAULT 'operator' NOT NULL`,
    );
    expect(sql).toContain(`"editorial_access"."kind" IN ('ticket', 'session')`);
    for (const column of ["digest", "binding"]) {
      expect(sql).toContain(`"editorial_access"."${column}" ~ '^[0-9a-f]{64}$'`);
    }
  });
});

it("adds a nullable, non-unique digest only to operator invitation attempts", () => {
  const config = getTableConfig(operatorMail);
  expect(config.columns.find((c) => c.name === "recipient_digest")).toMatchObject({
    notNull: false,
    isUnique: false,
  });
  const check = config.checks.find((c) => c.name === "operator_mail_recipient_digest");
  expect(check).toBeDefined();
  if (!check) return;
  const constraint = new PgDialect().sqlToQuery(check.value).sql;
  for (const fragment of [
    "^[0-9a-f]{64}$",
    "'approval'",
    "'invitation'",
    "'notification'",
    "'notification-repeat'",
  ])
    expect(constraint).toContain(fragment);
  expect(constraint).not.toContain("outcome");
  expect(
    migrations.find((m) => m.tag === "0110_operator_recipient_digest")?.createdColumns,
  ).toEqual([{ tableName: "operator_mail", columnName: "recipient_digest" }]);
});
