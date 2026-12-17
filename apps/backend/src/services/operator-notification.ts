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
import { digest, type Tx } from "./operator-access.js";
import { inspectTemplate, renderDefaultApproval } from "./operator-approval-template.js";
import { repeatKind, testKind, staleAfter } from "./operator-dispatch.js";
import {
  deliverOperatorMail,
  type InvitationDelivery,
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
    if (kind) {
      const [row] = await tx
        .insert(operatorMail)
        .values({ shopId: id, kind, outcome: "sending", createdAt: attemptedAt })
        .returning({ id: operatorMail.id });
      return { shop, rendered, attemptedAt, mailId: row.id };
    }
    if (!(await reserveInvitation(tx, id, attemptedAt, state === "failed"))) throw stale();
    return { shop, rendered, attemptedAt, mailId: null };
  });
  const { shop, rendered, attemptedAt, mailId } = claim;
  const delivery: InvitationDelivery = { automatic: false };
  const outcome = await deliverOperatorMail(
    shop,
    extractRecipientAddress(shop.contactEmail)!,
    "approval",
    rendered,
    delivery,
  ).catch(() => "unknown" as const);
  if (mailId === null)
    await recordInvitation(
      id,
      "notification",
      attemptedAt,
      outcome,
      delivery.providerMessageDigest,
    );
  else
    await db
      .update(operatorMail)
      .set({ outcome, providerMessageDigest: delivery.providerMessageDigest })
      .where(
        and(
          eq(operatorMail.shopId, id),
          eq(operatorMail.id, mailId),
          eq(operatorMail.outcome, "sending"),
        ),
      );
  return outcome;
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
