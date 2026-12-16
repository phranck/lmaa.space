import { createHash, randomUUID } from "node:crypto";

import { eq, getTableColumns } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { z } from "zod";

import { logger } from "../lib/logger.js";
import {
  emailTemplates,
  operatorTemplateBindings as bindings,
  type EmailTemplate,
} from "./schema.js";

export type OperatorTemplateKey = typeof bindings.$inferSelect.purpose;
type Reader = Pick<PgDatabase<PgQueryResultHKT>, "select">;
const purposes = [
  "approval",
  "invitation",
  "code",
  "confirm",
  "changed",
  "revoke",
  "deletion",
] as const;
const config = z.record(
  z.enum(purposes),
  z
    .object({
      id: z.number().int().positive().max(2147483647),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .strict(),
);
export type VerifiedBindings = z.infer<typeof config>;

export async function getOperatorTemplate(
  db: Reader,
  purpose: OperatorTemplateKey,
): Promise<EmailTemplate | null> {
  const [template] = await db
    .select(getTableColumns(emailTemplates))
    .from(emailTemplates)
    .innerJoin(bindings, eq(bindings.templateId, emailTemplates.id))
    .where(eq(bindings.purpose, purpose));
  return template ?? null;
}

function fingerprint(row: EmailTemplate) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        row.id,
        row.name,
        row.subject,
        row.headerBannerUrl,
        row.headerText,
        row.bodyText,
        row.footerBannerUrl,
        row.footerText,
      ]),
    )
    .digest("hex");
}

function readBindings(input?: VerifiedBindings) {
  try {
    return config.parse(input ?? JSON.parse(process.env.OPERATOR_TEMPLATE_BINDINGS ?? "{}"));
  } catch {
    return null;
  }
}

function report(unresolved: OperatorTemplateKey[], cause: string) {
  logger.error(
    {
      code: "OPERATOR_TEMPLATE_BINDING_UNRESOLVED",
      errorId: randomUUID(),
      operation: "operator.templates.bind",
      outcome: "unbound",
      unresolved,
      cause,
    },
    "Review OPERATOR_TEMPLATE_BINDINGS before using unresolved templates",
  );
}

function canShare(a: OperatorTemplateKey, b: OperatorTemplateKey) {
  return (a === "approval" && b === "invitation") || (a === "invitation" && b === "approval");
}

/** Called inside registration's transaction under the migration lock. Existing bindings always win. */
export async function bindOperatorTemplateKeys(
  tx: Pick<PgDatabase<PgQueryResultHKT>, "select" | "insert">,
  verifiedBindings?: VerifiedBindings,
): Promise<OperatorTemplateKey[]> {
  const existing = await tx.select().from(bindings);
  const known = new Map(existing.map((row) => [row.purpose, row.templateId]));
  const missing = purposes.filter((key) => !known.has(key));
  if (!missing.length) return [];

  const rows = await tx.select().from(emailTemplates).for("update");
  const reviewed = readBindings(verifiedBindings);
  if (!reviewed) {
    report(missing, "Invalid binding configuration");
    return [];
  }
  if (!existing.length && !rows.length && !Object.keys(reviewed).length) return missing;

  // Validate the entire reviewed set before any write. The system flag is
  // editable legacy metadata and cannot establish or disprove identity.
  for (const key of purposes) {
    const binding = reviewed[key];
    if (!binding) continue;
    const row = rows.find((r) => r.id === binding.id);
    const conflict = purposes.some(
      (other) => other !== key && !canShare(key, other) && known.get(other) === binding.id,
    );
    if (
      conflict ||
      (known.has(key)
        ? known.get(key) !== binding.id
        : !row || fingerprint(row) !== binding.fingerprint)
    ) {
      report(missing, "Conflicting or stale reviewed binding");
      return [];
    }
    known.set(key, binding.id);
  }

  const unresolved = missing.filter((key) => !known.has(key));
  if (unresolved.length) report(unresolved, "Legacy templates require verified bindings");
  const inserts = missing.flatMap((purpose) => {
    const templateId = known.get(purpose);
    return templateId === undefined ? [] : [{ purpose, templateId }];
  });
  if (inserts.length) await tx.insert(bindings).values(inserts);
  return [];
}
