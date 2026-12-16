import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";

import { bindOperatorTemplateKeys, type VerifiedBindings } from "../db/operator-template-keys.js";
import { emailTemplates, operatorTemplateBindings } from "../db/schema.js";

export const edit =
  "Über [Shop bearbeiten]({{editorUrl}}) kannst du deine Angaben jederzeit aktualisieren. Fordere dort einen Einmalcode an. Er kommt in einer separaten E-Mail.";

export const templates = {
  approval: [
    "Dein Shop ist jetzt bei lmaa.space gelistet",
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
const masthead = "https://lmaa.space/email-masthead.jpg";

export async function registerOperatorTemplates(
  db: Pick<PgDatabase<PgQueryResultHKT>, "transaction">,
  verifiedBindings?: VerifiedBindings,
) {
  await db.transaction(async (tx) => {
    const missing = await bindOperatorTemplateKeys(tx, verifiedBindings);
    for (const purpose of missing) {
      const [subject, bodyText] = templates[purpose];
      const [{ id }] = await tx
        .insert(emailTemplates)
        .values({
          name: "Shop · " + subject,
          subject,
          headerBannerUrl: masthead,
          bodyText,
          isSystemTemplate: true,
        })
        .returning({ id: emailTemplates.id });
      await tx.insert(operatorTemplateBindings).values({ purpose, templateId: id });
    }
  });
}
