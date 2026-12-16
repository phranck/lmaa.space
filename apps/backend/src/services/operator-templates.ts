import { and, eq, isNull, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { emailTemplates } from "../db/schema.js";

export const edit =
  "Über [Shop bearbeiten]({{editorUrl}}) kannst du deine Angaben jederzeit aktualisieren. Fordere dort einen Einmalcode an. Er kommt in einer separaten E-Mail.";

const approvalSubject = "Dein Shop ist jetzt bei lmaa.space gelistet";
export const approvalTemplateName = "Shop · " + approvalSubject;

export const templates = {
  approval: [
    approvalSubject,
    "Vielleicht hast du **{{shopName}}** selbst vorgeschlagen. Vielleicht war es auch ein Fan oder jemand aus deiner Kundschaft. Wir haben den Vorschlag angenommen. [Zum Eintrag]({{shopPageUrl}})\n\n" +
      edit,
  ],
  invitation: [
    "Deinen Eintrag bei lmaa.space bearbeiten",
    "**{{shopName}}** ist bei uns gelistet. [Zum Eintrag]({{shopPageUrl}})\n\n" + edit,
  ],
  code: [
    "Dein Einmalcode für lmaa.space",
    "Gib diesen Code für **{{shopName}}** innerhalb von 10 Minuten ein.\n\n**{{code}}**\n\nGib ihn niemals weiter. Falls du ihn nicht angefordert hast, kannst du diese Nachricht ignorieren.",
  ],
  confirm: [
    "Neue Kontaktadresse bestätigen",
    "Du möchtest diese Adresse für **{{shopName}}** verwenden. [Änderung prüfen]({{confirmationUrl}}) und innerhalb von 30 Minuten bestätigen. Damit enden alle bisherigen Sitzungen. Falls du das nicht angefordert hast, ignoriere die Nachricht.",
  ],
  changed: [
    "Deine Kontaktadresse wurde geändert",
    "Für **{{shopName}}** gilt jetzt eine neue Kontaktadresse. Alle bisherigen Zugänge wurden beendet. Falls du das nicht warst, melde dich bitte sofort bei der Redaktion.",
  ],
  revoke: [
    "Deine Sitzungen wurden beendet",
    "Die Redaktion hat alle Sitzungen und offenen Codes für **{{shopName}}** widerrufen.\n\n" +
      edit,
  ],
  deletion: [
    "Dein Löschcode für lmaa.space",
    "Mit diesem Code kannst du **{{shopName}}** und alle zugehörigen Daten bei lmaa.space unwiderruflich löschen. Er gilt 5 Minuten in deiner aktuellen Sitzung.\n\n**{{code}}**\n\nGib den Code niemals weiter. Falls du die Löschung nicht angefordert hast, ignoriere diese Nachricht.",
  ],
} as const;
type Kind = keyof typeof templates;
export const templateName = (kind: Kind) =>
  kind === "approval" ? approvalTemplateName : "Shop · " + templates[kind][0];
const masthead = "https://lmaa.space/email-masthead.jpg";

export async function registerOperatorTemplates(db: Pick<PgDatabase<PgQueryResultHKT>, "insert">) {
  await db
    .insert(emailTemplates)
    .values(
      (Object.keys(templates) as Kind[]).map((kind) => ({
        name: templateName(kind),
        subject: templates[kind][0],
        headerBannerUrl: masthead,
        bodyText: templates[kind][1],
        isSystemTemplate: true,
      })),
    )
    .onConflictDoUpdate({
      target: emailTemplates.name,
      set: { headerBannerUrl: masthead, updatedAt: sql`now()` },
      // The original defaults had no header or footer. Admin edits advance
      // updatedAt, including an intentional removal of the masthead.
      setWhere: and(
        eq(emailTemplates.isSystemTemplate, true),
        eq(emailTemplates.createdAt, emailTemplates.updatedAt),
        eq(emailTemplates.subject, sql`excluded.subject`),
        eq(emailTemplates.bodyText, sql`excluded.body_text`),
        isNull(emailTemplates.headerBannerUrl),
        isNull(emailTemplates.headerText),
        isNull(emailTemplates.footerBannerUrl),
        isNull(emailTemplates.footerText),
      ),
    });
}
