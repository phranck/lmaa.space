import { timingSafeEqual } from "node:crypto";

import { and, desc, eq } from "drizzle-orm";

import { SETTINGS_KEYS } from "@lmaa/shared";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import { getOperatorTemplate } from "../db/operator-template-keys.js";
import {
  emailTemplates,
  operatorMail,
  operatorProfiles,
  shops,
  shopSlugs,
  type EmailTemplate,
} from "../db/schema.js";
import { extractRecipientAddress } from "../lib/email-address.js";
import { HttpError } from "../lib/http.js";
import { getSetting } from "../repositories/app-settings.js";
import { listEmailTemplates } from "../repositories/email-templates.js";
import {
  listCorrectedInvitations,
  type CorrectedInvitation,
} from "../repositories/operator-corrections.js";
import { digest, type Tx } from "./operator-access.js";
import { inspectTemplate, renderDefaultApproval } from "./operator-approval-template.js";
import { renderCampaignTemplate, type CampaignSelection } from "./operator-campaign-template.js";
import { repeatKind, testKind, staleAfter } from "./operator-dispatch.js";
import {
  deliverOperatorMail,
  type InvitationDelivery,
  finishOperatorMail,
  reserveOperatorMail,
  productionMailEnabled,
  recordInvitation,
  reconcileInvitation,
  reserveInvitation,
  stagingCodeAllowed,
} from "./operator-mail.js";

async function snapshot(id: number, tx?: Tx) {
  const reader = tx ?? db;
  const query = reader
    .select({
      id: shops.id,
      name: shops.name,
      contactEmail: shops.contactEmail,
      slug: shopSlugs.slug,
    })
    .from(shops)
    .innerJoin(shopSlugs, eq(shopSlugs.shopId, shops.id))
    .where(and(eq(shops.id, id), eq(shops.visibility, "public"), eq(shops.isActive, true)));
  const [shop] = await (tx ? query.for("update") : query);
  if (!shop?.slug)
    throw new HttpError(
      409,
      "Nur veröffentlichte Shops können benachrichtigt werden.",
      "NOTIFY_NOT_PUBLIC",
    );
  const recipient = extractRecipientAddress(shop.contactEmail);
  if (!recipient)
    throw new HttpError(409, "Eine gültige gespeicherte Kontaktadresse fehlt.", "NOTIFY_CONTACT");
  const mode =
    productionMailEnabled() && process.env.LOCAL_STAGING !== "true"
      ? "live"
      : stagingCodeAllowed(shop)
        ? "staging"
        : "preview";
  // Imported batch history must not influence staging status or confirmations.
  const [profile] =
    mode === "staging"
      ? []
      : await reader
          .select({ state: operatorProfiles.invitationState, at: operatorProfiles.attemptedAt })
          .from(operatorProfiles)
          .where(eq(operatorProfiles.shopId, id));
  const invited = profile?.state === "accepted";
  // A test or a repeat must never change the batch flag, even on failure.
  const kind = mode === "staging" ? testKind : invited ? repeatKind : null;
  const [last] = kind
    ? await reader
        .select({ id: operatorMail.id, state: operatorMail.outcome, at: operatorMail.createdAt })
        .from(operatorMail)
        .where(and(eq(operatorMail.shopId, id), eq(operatorMail.kind, kind)))
        .orderBy(desc(operatorMail.id))
        .limit(1)
    : [];
  const repeat = invited || last?.state === "accepted";
  const latest = last ?? profile;
  const state =
    latest?.state === "sending" && latest.at && Date.now() - latest.at.getTime() >= staleAfter
      ? "unknown"
      : (latest?.state ?? "pending");
  return { shop, recipient, mode, profile, repeat, kind, last, state };
}

type Snapshot = Awaited<ReturnType<typeof snapshot>>;
function confirmation(adminId: number, current: Snapshot, template: EmailTemplate) {
  return digest(JSON.stringify(["notify-v1", adminId, current, template, env.FRONTEND_URL]));
}

async function inspect(current: Snapshot, template: EmailTemplate, standard: EmailTemplate | null) {
  const { shop } = current;
  const variables = {
    shopName: shop.name,
    editorUrl: new URL("/edit-shop/" + shop.id, env.FRONTEND_URL).href,
    shopPageUrl: new URL("/shop/" + shop.slug, env.FRONTEND_URL).href,
  };
  const isDefault = template.id === standard?.id;
  const result = await inspectTemplate(template, variables);
  if (!isDefault) return { ...result, isDefault };
  const issues = result.issues.filter(
    (issue) => issue.code !== "missing_link" && issue.code !== "invalid_link",
  );
  return {
    isDefault,
    issues,
    rendered: issues.length ? null : await renderDefaultApproval(template, variables),
  };
}

export async function notificationPreview(id: number, adminId: number) {
  const current = await snapshot(id);
  const { shop, recipient, mode, state, repeat, last, profile } = current;
  const [saved, standard] = await Promise.all([
    getSetting(SETTINGS_KEYS.OPERATOR_APPROVAL_TEMPLATE_ID),
    getOperatorTemplate(db, "approval"),
  ]);
  const templates = await Promise.all(
    (await listEmailTemplates()).map(async (template) => {
      const { issues, isDefault } = await inspect(current, template, standard);
      return {
        id: template.id,
        name: template.name,
        isSystemTemplate: template.isSystemTemplate,
        isDefault,
        issues,
        confirmation:
          issues.length || mode === "preview" ? null : confirmation(adminId, current, template),
      };
    }),
  );
  return {
    name: shop.name,
    recipient,
    mode,
    state,
    repeat,
    at: last?.at ?? profile?.at ?? null,
    reconcile:
      state === "unknown" && mode !== "preview" && (last || (mode === "live" && profile?.at))
        ? { mailId: last?.id ?? null, at: last?.at ?? profile?.at }
        : null,
    saved,
    templates,
  };
}

export async function notifyOperator(
  id: number,
  adminId: number,
  input: { templateId: number; confirmation: string },
) {
  const stale = () =>
    new HttpError(409, "Bitte prüfe Shop, Vorlage und Versandstatus erneut.", "NOTIFY_STALE");
  const claim = await db.transaction(async (tx) => {
    const current = await snapshot(id, tx);
    const { shop, mode, kind, state, profile } = current;
    if (mode === "preview") throw new HttpError(403, "Nur Vorschau möglich.", "NOTIFY_DISABLED");
    if (state === "sending" || state === "unknown") throw stale();
    const [template] = await tx
      .select()
      .from(emailTemplates)
      .where(eq(emailTemplates.id, input.templateId))
      .for("share");
    if (
      !template ||
      !timingSafeEqual(
        Buffer.from(input.confirmation, "hex"),
        Buffer.from(confirmation(adminId, current, template), "hex"),
      )
    )
      throw stale();
    const { rendered } = await inspect(
      current,
      template,
      await getOperatorTemplate(tx, "approval"),
    );
    if (!rendered) throw new HttpError(422, "Vorlage nicht geeignet.", "NOTIFY_TEMPLATE");
    const attemptedAt = new Date(Math.max(Date.now(), (profile?.at?.getTime() ?? 0) + 1));
    if (!kind && !(await reserveInvitation(tx, id, attemptedAt, state === "failed"))) throw stale();
    const mailId = await reserveOperatorMail(
      tx,
      id,
      kind ?? "notification",
      current.recipient,
      attemptedAt,
    );
    return { shop, recipient: current.recipient, rendered, attemptedAt, mailId, first: !kind };
  });
  return sendNotification(claim, false);
}

async function sendNotification(
  claim: {
    shop: Snapshot["shop"];
    recipient: string;
    rendered: { subject: string; html: string };
    attemptedAt: Date;
    mailId: number;
    first: boolean;
  },
  automatic: boolean,
) {
  const { shop, recipient, rendered, mailId, attemptedAt, first } = claim;
  const delivery: InvitationDelivery = { automatic };
  const outcome = await deliverOperatorMail(
    shop,
    recipient,
    automatic ? "invitation" : "approval",
    rendered,
    delivery,
  ).catch(() => "unknown" as const);
  if (first)
    await recordInvitation(shop.id, mailId, attemptedAt, outcome, delivery.providerMessageDigest);
  else await finishOperatorMail(db, shop.id, mailId, outcome, delivery.providerMessageDigest);
  return outcome;
}

export function correctedConfirmation(
  adminId: number,
  row: CorrectedInvitation,
  selection: CampaignSelection,
) {
  return digest(
    JSON.stringify([
      "corrected-v1",
      adminId,
      row.shopId,
      row.name,
      row.recipient,
      row.eventKey,
      row.mailId,
      row.lastAttemptId,
      selection.templateId,
      selection.revision,
      env.FRONTEND_URL,
    ]),
  );
}

export async function notifyCorrectedOperator(
  id: number,
  adminId: number,
  input: CampaignSelection & { confirmation: string },
) {
  if (
    !productionMailEnabled() ||
    process.env.LOCAL_STAGING === "true" ||
    process.env.OPERATOR_CAMPAIGN_ENABLED !== "true"
  )
    throw new HttpError(403, "Kampagne gesperrt.", "CAMPAIGN_DISABLED");
  const claim = await db.transaction(async (tx) => {
    const current = await snapshot(id, tx);
    const { shop, recipient, state, kind } = current;
    const [row] = await listCorrectedInvitations(tx, id);
    if (
      kind !== repeatKind ||
      state === "sending" ||
      state === "unknown" ||
      !row ||
      row.shopId !== id ||
      row.name !== shop.name ||
      row.recipient !== recipient ||
      !/^[a-f0-9]{64}$/.test(input.confirmation) ||
      !timingSafeEqual(
        Buffer.from(input.confirmation, "hex"),
        Buffer.from(correctedConfirmation(adminId, row, input), "hex"),
      )
    )
      throw new HttpError(
        409,
        "Bitte prüfe die korrigierte Adresse und die Vorschau erneut.",
        "CAMPAIGN_STALE",
      );
    const rendered = await renderCampaignTemplate(tx, input, {
      shopName: shop.name,
      shopPageUrl: new URL("/shop/" + shop.slug, env.FRONTEND_URL).href,
      editorUrl: new URL("/edit-shop/" + id, env.FRONTEND_URL).href,
    });
    const attemptedAt = new Date();
    const mailId = await reserveOperatorMail(tx, id, repeatKind, recipient, attemptedAt);
    return { shop, recipient, rendered, attemptedAt, mailId, first: false };
  });
  return sendNotification(claim, true);
}

// Reconciliation records a provider finding. It never schedules a message.
export async function reconcileNotification(
  id: number,
  input: { mailId: number | null; at: string; confirmed: "accepted" | "failed" },
) {
  const at = new Date(input.at);
  if (input.mailId === null) {
    return (
      productionMailEnabled() &&
      process.env.LOCAL_STAGING !== "true" &&
      reconcileInvitation(id, at, input.confirmed === "accepted")
    );
  }
  const mailId = input.mailId;
  return db.transaction(async (tx) => {
    const { mode, last, state, kind } = await snapshot(id, tx);
    if (
      mode === "preview" ||
      state !== "unknown" ||
      !kind ||
      last?.id !== mailId ||
      last.at.getTime() !== at.getTime()
    )
      return false;
    const [updated] = await tx
      .update(operatorMail)
      .set({ outcome: input.confirmed })
      .where(
        and(
          eq(operatorMail.id, mailId),
          eq(operatorMail.shopId, id),
          eq(operatorMail.kind, kind),
          eq(operatorMail.outcome, last.state),
        ),
      )
      .returning({ id: operatorMail.id });
    return !!updated;
  });
}
