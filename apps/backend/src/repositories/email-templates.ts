import { and, eq, inArray, notExists, or } from "drizzle-orm";

import { db } from "../db/client.js";
import {
  type EmailTemplate,
  type EmailTemplateInsert,
  emailTemplates,
  operatorTemplateBindings,
} from "../db/schema.js";

/**
 * Returns all email templates ordered by name.
 */
export async function listEmailTemplates(): Promise<EmailTemplate[]> {
  return db.select().from(emailTemplates).orderBy(emailTemplates.name);
}

/**
 * Returns a single email template by ID, or `null` if not found.
 */
export async function getEmailTemplateById(id: number): Promise<EmailTemplate | null> {
  const [row] = await db.select().from(emailTemplates).where(eq(emailTemplates.id, id)).limit(1);
  return row ?? null;
}

/**
 * Returns a single email template by name, or `null` if not found.
 */
export async function getEmailTemplateByName(name: string): Promise<EmailTemplate | null> {
  const [row] = await db
    .select()
    .from(emailTemplates)
    .where(eq(emailTemplates.name, name))
    .limit(1);
  return row ?? null;
}

/**
 * Counts email templates that reference any of the supplied banner URLs.
 *
 * @param urls - Stable or legacy object-storage URLs. An empty list performs no query.
 * @returns The number of templates whose header or footer references one of the URLs.
 */
export async function countEmailTemplateMediaReferences(urls: string[]): Promise<number> {
  if (urls.length === 0) return 0;

  const rows = await db
    .select({ id: emailTemplates.id })
    .from(emailTemplates)
    .where(
      or(
        inArray(emailTemplates.headerBannerUrl, urls),
        inArray(emailTemplates.footerBannerUrl, urls),
      ),
    );
  return rows.length;
}

/**
 * Creates a new email template and returns the created row.
 */
export async function insertEmailTemplate(data: EmailTemplateInsert): Promise<EmailTemplate> {
  const [created] = await db.insert(emailTemplates).values(data).returning();
  return created;
}

export async function boundEmailTemplateIds() {
  const rows = await db
    .select({ id: operatorTemplateBindings.templateId })
    .from(operatorTemplateBindings);
  return new Set(rows.map((row) => row.id));
}

function bindingsFor(id: number) {
  return db
    .select({ purpose: operatorTemplateBindings.purpose })
    .from(operatorTemplateBindings)
    .where(eq(operatorTemplateBindings.templateId, id))
    .limit(1);
}

export async function isBoundEmailTemplate(id: number) {
  return (await bindingsFor(id)).length > 0;
}

// Check the binding in the write itself. Editorial changes remain available.
export async function updateEmailTemplate(
  id: number,
  data: Partial<EmailTemplateInsert>,
  mode: "edit" | "import" = "edit",
): Promise<EmailTemplate | null> {
  const [updated] = await db
    .update(emailTemplates)
    .set({ ...data, updatedAt: new Date() })
    .where(
      and(
        eq(emailTemplates.id, id),
        mode === "import"
          ? notExists(bindingsFor(id))
          : data.isSystemTemplate === undefined
            ? undefined
            : or(
                eq(emailTemplates.isSystemTemplate, data.isSystemTemplate),
                notExists(bindingsFor(id)),
              ),
      ),
    )
    .returning();
  return updated ?? null;
}

/**
 * Deletes an email template by ID. Returns `true` if a row was deleted.
 */
export async function deleteEmailTemplate(id: number): Promise<boolean> {
  const result = await db
    .delete(emailTemplates)
    .where(and(eq(emailTemplates.id, id), notExists(bindingsFor(id))))
    .returning();
  return result.length > 0;
}
