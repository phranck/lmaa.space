import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { drizzle } from "drizzle-orm/pg-proxy";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { registerOperatorTemplates, templates } from "../services/operator-templates.js";
import { loadRepoMigrations, resolveMigrationsFolder } from "./migrations/metadata.js";
import * as schema from "./schema.js";

const diagnostic = vi.hoisted(() => vi.fn());
vi.mock("../lib/logger.js", () => ({ logger: { error: diagnostic } }));
beforeEach(() => {
  diagnostic.mockClear();
});

const keys = [
  "approval",
  "invitation",
  "code",
  "confirm",
  "changed",
  "revoke",
  "deletion",
] as const;
type Key = (typeof keys)[number];
type Bindings = Partial<Record<Key, { id: number; fingerprint: string }>>;

function legacy() {
  return keys.map((key, index) => ({
    id: 401 + index,
    name: `Renamed ${index}`,
    subject: String(templates[key][0]),
    header_banner_url: null as string | null,
    header_text: null as string | null,
    body_text: String(templates[key][1]),
    footer_banner_url: null,
    footer_text: null as string | null,
    is_system_template: true,
    created_at: "2026-01-01 00:00:00",
    updated_at: "2026-01-01 00:00:00",
  }));
}
type Row = ReturnType<typeof legacy>[number];

function verified(row: Row) {
  const values = [
    row.id,
    row.name,
    row.subject,
    row.header_banner_url,
    row.header_text,
    row.body_text,
    row.footer_banner_url,
    row.footer_text,
  ];
  return {
    id: row.id,
    fingerprint: createHash("sha256").update(JSON.stringify(values)).digest("hex"),
  };
}

// Run the real registration path with no connection and capture every attempted write.
function fixture(rows: Row[], existing: [Key, number][] = []) {
  const writes: { sql: string; params: unknown[] }[] = [];
  const db = drizzle(async (sql, params) => {
    if (sql.startsWith("select ") && sql.includes('from "operator_template_bindings"')) {
      return { rows: existing };
    }
    if (sql.startsWith("select ") && sql.includes('from "email_templates"')) {
      const fields = sql
        .slice(7, sql.indexOf(" from "))
        .split(", ")
        .map((field) => field.split(".").at(-1)?.replaceAll('"', "") as keyof Row);
      return { rows: rows.map((row) => fields.map((field) => row[field])) };
    }
    if (!/^(insert into|update) "(email_templates|operator_template_bindings)"/.test(sql))
      throw new Error("Unexpected fixture query");
    writes.push({ sql, params });
    return { rows: [] };
  });
  Object.assign(db, { transaction: (fn: (tx: typeof db) => Promise<void>) => fn(db) });
  const register: (client: typeof db, bindings?: Bindings) => Promise<void> =
    registerOperatorTemplates;
  function bindings() {
    const pairs: unknown[][] = [];
    for (const write of writes) {
      expect(write.sql).toMatch(
        /^insert into "operator_template_bindings" \("purpose", "template_id"\)/,
      );
      for (let i = 0; i < write.params.length; i += 2) pairs.push(write.params.slice(i, i + 2));
    }
    return pairs;
  }
  return { writes, bindings, run: (bindings?: Bindings) => register(db, bindings) };
}

describe("operator template identity", () => {
  it("allows multiple purposes per template and exactly one protected reference per purpose", () => {
    const bindings = Object.entries(schema).find(
      ([key]) => key === "operatorTemplateBindings",
    )?.[1];
    expect(bindings).toBeDefined();
    if (!bindings) return;
    const table = getTableConfig(bindings);
    expect(table.name).toBe("operator_template_bindings");
    expect(table.columns.find((c) => c.name === "purpose")).toMatchObject({
      primary: true,
      notNull: true,
    });
    const templateId = table.columns.find((c) => c.name === "template_id");
    expect(templateId).toMatchObject({ notNull: true, isUnique: false });
    expect(table.uniqueConstraints).toEqual([]);
    expect(table.indexes.some((index) => index.config.unique)).toBe(false);
    const fk = table.foreignKeys.find((f) => f.reference().columns[0] === templateId);
    expect(fk?.reference().foreignColumns[0]).toBe(schema.emailTemplates.id);
    expect(fk?.onDelete).toBe("restrict");
    const checks = table.checks.map((c) => new PgDialect().sqlToQuery(c.value).sql).join(" ");
    expect(checks).toContain("purpose");
    for (const key of keys) expect(checks).toContain(`'${key}'`);
  });

  it("adds a Drizzle binding table without touching existing templates", () => {
    const migration = loadRepoMigrations(resolveMigrationsFolder()).find((m) =>
      m.createdTables.includes("operator_template_bindings"),
    );
    expect(migration).toBeDefined();
    if (!migration) return;
    const ddl = readFileSync(migration.filePath, "utf8");
    expect(ddl).toMatch(/"purpose" text PRIMARY KEY/);
    expect(ddl).toMatch(/REFERENCES "public"."email_templates"\("id"\) ON DELETE restrict/i);
    expect(ddl).not.toMatch(
      /(?:ALTER TABLE|UPDATE|DELETE FROM|INSERT INTO|TRUNCATE|DROP TABLE) "email_templates"/i,
    );
  });

  it("leaves seven exact defaults unbound without explicit IDs", async () => {
    const rows = legacy().map((row) => ({
      ...row,
      name: "Shop · " + row.subject,
      header_banner_url: "https://lmaa.space/email-masthead.jpg",
    }));
    const f = fixture(rows);
    vi.stubEnv("OPERATOR_TEMPLATE_BINDINGS", undefined);
    try {
      await f.run();
      expect(f.writes).toEqual([]);
      expect(diagnostic).toHaveBeenCalledWith(
        expect.objectContaining({ code: "OPERATOR_TEMPLATE_BINDING_UNRESOLVED", unresolved: keys }),
        expect.any(String),
      );
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(rows[0].subject);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses reviewed template (2) for both defaults and leaves (1) untouched", async () => {
    const rows = legacy();
    rows[0].name = "Shop (1)";
    rows[1].name = "Shop (2)";
    rows[1].body_text = "Reviewed invitation and approval";
    for (const [i, row] of rows.entries()) if (i >= 2) row.name = "Shop · " + templates[keys[i]][0];
    const chosen = verified(rows[1]);
    const f = fixture(rows);
    await f.run({ approval: chosen, invitation: chosen });
    const pairs = f.bindings();
    expect(pairs).toHaveLength(2);
    expect(pairs).toContainEqual(["approval", rows[1].id]);
    expect(pairs).toContainEqual(["invitation", rows[1].id]);
    expect(pairs.flat()).not.toContain(rows[0].id);
  });

  it("never reseeds or rebinds a shared template after later edits", async () => {
    const rows = legacy().map((row) => ({ ...row, body_text: "Edited" }));
    const f = fixture(
      rows,
      keys.map((key, i) => [key, rows[i === 0 ? 1 : i].id]),
    );
    await f.run();
    expect(f.writes).toEqual([]);
  });

  it("refuses duplicate system candidates before writing any rows", async () => {
    const rows = legacy();
    const f = fixture([...rows, { ...rows[1], id: 802, name: "Another copy" }]);
    await f.run();
    expect(diagnostic).toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });

  it.each([true, false])(
    "does not guess or reseed an edited original (copy present: %s)",
    async (copy) => {
      const rows = legacy();
      if (copy) rows.push({ ...rows[0], id: 803, name: "Copy" });
      rows[0].body_text = "Unverified custom content";
      const f = fixture(rows);
      await f.run();
      expect(diagnostic).toHaveBeenCalled();
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(rows[0].body_text);
      expect(f.bindings().some(([key]) => key === "approval")).toBe(false);
    },
  );

  it("only assigns five explicitly reviewed IDs when two renamed templates remain unresolved", async () => {
    const rows = legacy();
    for (const [i, row] of rows.entries()) {
      if (i >= 2) row.name = "Shop · " + templates[keys[i]][0];
      // The subject alone still matches for every row, including both unresolved ones.
      if (i < 2) row.body_text = "Edited body " + i;
    }
    const f = fixture(rows);
    await f.run(Object.fromEntries(keys.slice(2).map((key, i) => [key, verified(rows[i + 2])])));
    expect(f.bindings()).toEqual(keys.slice(2).map((key, i) => [key, rows[i + 2].id]));
    expect(diagnostic).toHaveBeenCalled();
  });

  it("binds a reviewed edited original instead of its matching copy", async () => {
    const rows = legacy();
    rows.push({ ...rows[0], id: 803, name: "Shop · " + templates.approval[0] });
    rows[0].body_text = "Reviewed custom text";
    rows[0].header_text = "Original header";
    rows[0].footer_text = "Original footer";
    const f = fixture(rows);
    await f.run({ approval: verified(rows[0]) });
    const pairs = f.bindings();
    expect(pairs).toContainEqual(["approval", rows[0].id]);
    expect(pairs.flat()).not.toContain(803);
  });

  it.each(["stale", "missing", "already bound"])(
    "diagnoses a reviewed mapping without writes (%s)",
    async (mode) => {
      const rows = legacy();
      const approval = verified(rows[0]);
      if (mode === "stale") rows[0].footer_text = "Changed after verification";
      if (mode === "missing") rows.shift();
      const f = fixture(rows, mode === "already bound" ? [["approval", 902]] : []);
      await f.run({ approval });
      expect(diagnostic).toHaveBeenCalled();
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(approval.fingerprint);
      expect(f.writes).toEqual([]);
    },
  );
});

describe("operator binding integration", () => {
  it("uses only the purpose and the bound ID for lookup after a rename", async () => {
    const { getOperatorTemplate } = await import("./operator-template-keys.js");
    const row = legacy()[1];
    row.is_system_template = false;
    const db = drizzle(async (sql, params) => {
      expect(sql).toContain('"operator_template_bindings"."template_id"');
      expect(sql).toContain('"email_templates"."id"');
      const where = sql.split(" where ")[1];
      expect(where).toContain('"operator_template_bindings"."purpose"');
      expect(where).not.toContain("is_system_template");
      expect(where).not.toContain('"name"');
      return { rows: params.includes("code") ? [] : [Object.values(row)] };
    });
    for (const purpose of ["approval", "invitation"] as const) {
      expect(await getOperatorTemplate(db, purpose)).toMatchObject({ id: row.id, name: row.name });
    }
    expect(await getOperatorTemplate(db, "code")).toBeNull();
  });

  it("accepts a verified environment binding for both defaults on an existing installation", async () => {
    const rows = legacy();
    rows[1].subject = "Reviewed subject";
    const chosen = verified(rows[1]);
    const f = fixture(
      rows,
      keys.slice(2).map((key, i) => [key, rows[i + 2].id]),
    );
    vi.stubEnv(
      "OPERATOR_TEMPLATE_BINDINGS",
      JSON.stringify({ approval: chosen, invitation: chosen }),
    );
    try {
      await f.run();
      expect(f.bindings()).toEqual([
        ["approval", rows[1].id],
        ["invitation", rows[1].id],
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["invalid JSON", '{"other":{}}', '{"approval":{"id":1}}'])(
    "blocks malformed mappings (%s)",
    async (raw) => {
      const f = fixture(legacy());
      vi.stubEnv("OPERATOR_TEMPLATE_BINDINGS", raw);
      try {
        await f.run();
        expect(f.writes).toEqual([]);
        expect(diagnostic).toHaveBeenCalled();
        expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(raw);
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it("does not share unrelated credential templates", async () => {
    const rows = legacy();
    const f = fixture(rows);
    await f.run({ code: verified(rows[2]), deletion: verified(rows[2]) });
    expect(f.writes).toEqual([]);
    expect(diagnostic).toHaveBeenCalled();
  });

  it("returns all purposes to the seeder only on a fresh installation", async () => {
    const { bindOperatorTemplateKeys } = await import("./operator-template-keys.js");
    const db = drizzle(async (sql) => {
      expect(sql).toMatch(/^select /);
      return { rows: [] };
    });
    expect(await bindOperatorTemplateKeys(db, {})).toEqual(keys);
  });
});

it("never guesses remaining bindings on later runs when names or content change", async () => {
  const rows = legacy();
  rows[0].name = "Shop · " + templates.approval[0];
  const f = fixture(
    rows,
    keys.slice(2).map((key, i) => [key, rows[i + 2].id]),
  );
  await f.run();
  expect(f.writes).toEqual([]);
  expect(diagnostic).toHaveBeenCalled();
});

it("does not silently bind the old approval or invitation when the shared configuration is malformed", async () => {
  const rows = legacy();
  for (const [i, row] of rows.entries()) row.name = "Shop · " + templates[keys[i]][0];
  const f = fixture(rows);
  vi.stubEnv("OPERATOR_TEMPLATE_BINDINGS", "invalid JSON");
  try {
    await f.run();
    expect(f.writes).toEqual([]);
    expect(diagnostic).toHaveBeenCalled();
  } finally {
    vi.unstubAllEnvs();
  }
});

it("does not infer IDs from complete content after two legacy names have been swapped", async () => {
  const rows = legacy();
  rows[2].name = "Shop · " + templates.deletion[0];
  rows[6].name = "Shop · " + templates.code[0];
  const f = fixture(rows);
  await f.run();
  expect(f.writes).toEqual([]);
  expect(diagnostic).toHaveBeenCalled();
});

it("never relies on a matching name, flag and subject when the content changed", async () => {
  const rows = legacy();
  for (const [i, row] of rows.entries()) {
    row.name = "Shop · " + templates[keys[i]][0];
    row.footer_text = "Edited";
  }
  const f = fixture(rows);
  await f.run();
  expect(f.writes).toEqual([]);
  expect(diagnostic).toHaveBeenCalled();
});

it("preserves reviewed shared defaults and all five reviewed templates despite swapped names", async () => {
  const rows = legacy();
  const verifiedAll: Bindings = {};
  for (const [i, row] of rows.entries()) {
    row.name = "Shop · " + templates[keys[(i + 1) % keys.length]][0];
    row.is_system_template = false;
    row.body_text = "Edited " + i;
    verifiedAll[keys[i]] = verified(row);
  }
  verifiedAll.approval = verifiedAll.invitation;
  const f = fixture(rows);
  await f.run(verifiedAll);
  expect(f.bindings()).toEqual(keys.map((key, i) => [key, rows[i === 0 ? 1 : i].id]));
});

it("rejects stale reviewed shared defaults despite exact legacy names and matching copies", async () => {
  const rows = legacy();
  for (const [i, row] of rows.entries()) row.name = "Shop · " + templates[keys[i]][0];
  const original = verified(rows[1]);
  rows[1].name = "Changed since review";
  rows.push({ ...rows[1], id: 995, name: "Shop · " + templates.invitation[0] });
  const f = fixture(rows);
  await f.run({ approval: original, invitation: original });
  expect(f.writes).toEqual([]);
  expect(diagnostic).toHaveBeenCalled();
});

it.each([undefined, "invalid JSON"])(
  "never reseeds an unflagged edited legacy collection with config %s",
  async (raw) => {
    const rows = legacy().map((row) => ({
      ...row,
      is_system_template: false,
      body_text: "Edited",
    }));
    const f = fixture(rows);
    vi.stubEnv("OPERATOR_TEMPLATE_BINDINGS", raw);
    try {
      await f.run();
      expect(f.writes).toEqual([]);
      expect(diagnostic).toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  },
);

it("resolves all seven unflagged purposes by ID without writing templates", async () => {
  const { getOperatorTemplate } = await import("./operator-template-keys.js");
  const rows = legacy().map((row) => ({ ...row, is_system_template: false }));
  const db = drizzle(async (sql, params) => {
    expect(sql.split(" where ")[1]).not.toContain("is_system_template");
    expect(params).toHaveLength(1);
    const i = keys.indexOf(params[0]);
    return { rows: [Object.values(rows[i === 0 ? 1 : i])] };
  });
  for (const [i, key] of keys.entries()) {
    expect(await getOperatorTemplate(db, key)).toMatchObject({
      id: rows[i === 0 ? 1 : i].id,
      isSystemTemplate: false,
    });
  }
});

it("rejects the entire reviewed set before writing if even the last fingerprint is stale", async () => {
  const rows = legacy();
  const reviewed: Bindings = {};
  for (const [i, key] of keys.entries()) reviewed[key] = verified(rows[i === 0 ? 1 : i]);
  rows[6].body_text = "Changed after review";
  const f = fixture(rows);
  await f.run(reviewed);
  expect(f.writes).toEqual([]);
  expect(diagnostic).toHaveBeenCalled();
});
