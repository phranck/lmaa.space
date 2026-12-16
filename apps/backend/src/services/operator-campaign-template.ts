import { createHash } from "node:crypto";

import { eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { getOperatorTemplate } from "../db/operator-template-keys.js";
import { appSettings, emailTemplates, type EmailTemplate } from "../db/schema.js";
import { HttpError } from "../lib/http.js";
import { getSetting, putSetting } from "../repositories/app-settings.js";
import { listEmailTemplates } from "../repositories/email-templates.js";
import type { Tx } from "./operator-access.js";
import { inspectTemplate } from "./operator-approval-template.js";
import { campaignTemplateKey as key } from "./operator-campaign-key.js";

export type CampaignSelection = { templateId: number; revision: string };
function revision(template: EmailTemplate) {
  return createHash("sha256").update(JSON.stringify(template)).digest("hex");
}

export async function campaignTemplates() {
  const [saved, rows, standard] = await Promise.all([
    getSetting(key),
    listEmailTemplates(),
    getOperatorTemplate(db, "invitation"),
  ]);
  const templates = await Promise.all(
    rows.map(async (template) => ({
      id: template.id,
      name: template.name,
      isSystemTemplate: template.isSystemTemplate,
      isDefault: template.id === standard?.id,
      revision: revision(template),
      issues: (await inspectTemplate(template)).issues,
    })),
  );
  return { saved: saved || null, templates };
}

async function reviewedTemplate(selection: CampaignSelection, tx: Tx) {
  const [template] = await tx
    .select()
    .from(emailTemplates)
    .where(eq(emailTemplates.id, selection.templateId))
    .for("share");
  if (!template || revision(template) !== selection.revision)
    throw new HttpError(
      409,
      "Die Vorlage wurde geändert oder gelöscht. Bitte aktualisieren.",
      "CAMPAIGN_TEMPLATE_STALE",
    );
  return template;
}

function incompatible() {
  return new HttpError(
    422,
    "Vorlage ungeeignet. Prüfe den Editorlink und die Platzhalter.",
    "CAMPAIGN_TEMPLATE_INVALID",
  );
}

export async function saveCampaignTemplate(selection: CampaignSelection) {
  await db.transaction(async (tx) => {
    const template = await reviewedTemplate(selection, tx);
    if (!(await inspectTemplate(template)).rendered) throw incompatible();
    await putSetting(key, String(template.id), tx);
  });
}

// Bind each request to the same reviewed contents, including after a pause.
// Render this exact snapshot before claiming the shop, never reload by name.
export async function renderCampaignTemplate(
  tx: Tx,
  selection: CampaignSelection,
  variables: Record<string, string>,
) {
  const [row] = await tx
    .select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, key))
    .for("share");
  const saved = row?.value || null;
  const template = await reviewedTemplate(selection, tx);
  if (
    saved === null
      ? template.id !== (await getOperatorTemplate(tx, "invitation"))?.id
      : saved !== String(template.id)
  )
    throw new HttpError(
      409,
      "Die Kampagnenvorlage hat sich geändert. Bitte aktualisieren.",
      "CAMPAIGN_TEMPLATE_STALE",
    );
  const { rendered } = await inspectTemplate(template, variables);
  if (!rendered) throw incompatible();
  return rendered;
}
