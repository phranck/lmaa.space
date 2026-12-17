import { and, eq, inArray } from "drizzle-orm";

import { SETTINGS_KEYS } from "@lmaa/shared";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import { getOperatorTemplate } from "../db/operator-template-keys.js";
import { operatorMail, operatorProfiles as profiles, shops, shopSlugs } from "../db/schema.js";
import { extractRecipientAddress } from "../lib/email-address.js";
import { logger } from "../lib/logger.js";
import { providerMessageDigest } from "../lib/smtp2go-id.js";
import { getSetting } from "../repositories/app-settings.js";
import { recipientDigest } from "../repositories/operator-corrections.js";
import { renderEmailTemplate } from "./email-renderer.js";
import { sendMail, sendStagingCode, stagingCodeAllowed } from "./email.js";
import { renderDefaultApproval, renderOperatorApproval } from "./operator-approval-template.js";
import { renderCampaignTemplate, type CampaignSelection } from "./operator-campaign-template.js";
import { staleAfter, testKind } from "./operator-dispatch.js";
import { templates } from "./operator-templates.js";

export { templates };
type Kind = keyof typeof templates;
export type Outcome = "accepted" | "failed" | "unknown";
export { stagingCodeAllowed };
type MailShop = { id: number; name: string; contactEmail?: string | null };

export function productionMailEnabled() {
  return env.NODE_ENV === "production" && process.env.OPERATOR_EMAIL_ENABLED === "true";
}

async function renderOperatorMail(kind: Kind, variables: Record<string, string>) {
  if (kind === "approval") {
    const value = await getSetting(SETTINGS_KEYS.OPERATOR_APPROVAL_TEMPLATE_ID);
    if (value) {
      const custom = await renderOperatorApproval(value, variables);
      if (custom) return custom;
      logger.warn(
        {
          operation: "operator.approval",
          code: "INVALID_OPERATOR_APPROVAL_TEMPLATE",
          errorId: crypto.randomUUID(),
          status: 200,
          outcome: "system-template",
          cause: "Selected template unavailable or incompatible",
        },
        "Using default shop approval template",
      );
    }
  }
  const template = await getOperatorTemplate(db, kind);
  if (!template) return null;
  return kind === "approval"
    ? renderDefaultApproval(template, variables)
    : renderEmailTemplate(template, variables);
}

export type InvitationDelivery = { automatic: boolean; providerMessageDigest?: string };

async function dispatch(
  shop: MailShop,
  recipient: string | null,
  kind: Kind,
  variables: Record<string, string>,
  delivery?: InvitationDelivery,
): Promise<Outcome> {
  const to = extractRecipientAddress(recipient);
  if (!to) return "failed";
  const staging = env.NODE_ENV === "development";
  const contact = { id: shop.id, contactEmail: shop.contactEmail ?? null };
  if (staging) {
    if (
      (kind !== "code" && kind !== "deletion") ||
      !stagingCodeAllowed(contact) ||
      recipient !== contact.contactEmail ||
      !/^[0-9]{8}$/.test(variables.code ?? "")
    )
      return "failed";
  } else if (!productionMailEnabled()) return "failed";
  const editorUrl = new URL("/edit-shop/" + shop.id, env.FRONTEND_URL).href;
  const actual: Record<string, string> = { shopName: shop.name, editorUrl };
  if (kind === "approval" || kind === "invitation") actual.shopPageUrl = variables.shopPageUrl;
  if (kind === "confirm") {
    if (!variables.token) return "failed";
    actual.confirmationUrl = editorUrl + "#" + encodeURIComponent(variables.token);
  }
  if (kind === "code" || kind === "deletion") {
    if (!variables.code) return "failed";
    actual.code = variables.code;
  }
  const rendered = await renderOperatorMail(kind, actual);
  if (!rendered) return "failed";
  return deliverOperatorMail(contact, to, kind, rendered, delivery);
}

export async function deliverOperatorMail(
  contact: { id: number; contactEmail: string | null },
  to: string,
  kind: Kind,
  rendered: { subject: string; html: string },
  delivery?: InvitationDelivery,
): Promise<Outcome> {
  const staging = env.NODE_ENV === "development";
  const subject = rendered.subject || templates[kind][0];
  let uncertain = false;
  const onUnknown = () => {
    uncertain = true;
  };
  const accepted = staging
    ? await sendStagingCode(contact, to, subject, rendered.html, onUnknown)
    : await sendMail(to, subject, rendered.html, {
        errorSource: "operator-" + kind,
        onUnknown,
        automatedOperatorInvitation: delivery?.automatic,
        onAcceptedId: delivery
          ? (id) => {
              delivery.providerMessageDigest = providerMessageDigest(id);
            }
          : undefined,
      });
  return accepted ? "accepted" : uncertain ? "unknown" : "failed";
}

function reportFailure(shopId: number, operation: string) {
  logger.error(
    {
      shopId,
      operation,
      code: "OPERATOR_MAIL_FAILED",
      errorId: crypto.randomUUID(),
      status: 500,
      outcome: "unknown",
      cause: "Mail processing incomplete",
    },
    "Operator mail failed",
  );
}

export async function operatorMessage(
  shop: MailShop,
  recipient: string | null,
  kind: Kind,
  variables: Record<string, string> = {},
): Promise<Outcome> {
  // Approval and campaign calls must always pass through the same reservation.
  if (kind === "approval" || kind === "invitation")
    return (await inviteOperator(shop.id, kind)) ?? "failed";
  const outcome = await dispatch(shop, recipient, kind, variables).catch(() => {
    reportFailure(shop.id, "operator." + kind);
    return "unknown" as const;
  });
  await db.insert(operatorMail).values({ shopId: shop.id, kind, outcome });
  return outcome;
}

function activePublicShop() {
  return and(eq(shops.visibility, "public"), eq(shops.isActive, true));
}

export async function inviteOperator(
  id: number,
  kind: "approval" | "invitation" = "invitation",
  retry = false,
  reviewed?: { at: Date | null; template?: CampaignSelection },
) {
  if (!productionMailEnabled()) return;
  const attemptedAt = new Date();
  const claimed = await db.transaction(async (tx) => {
    const [shop] = await tx
      .select({
        id: shops.id,
        name: shops.name,
        contactEmail: shops.contactEmail,
        slug: shopSlugs.slug,
        url: shops.url,
      })
      .from(shops)
      .innerJoin(shopSlugs, eq(shopSlugs.shopId, shops.id))
      .where(and(eq(shops.id, id), activePublicShop()))
      .for("update");
    const recipient = extractRecipientAddress(shop?.contactEmail);
    if (!shop || !recipient) return;
    const shopPageUrl = new URL("/shop/" + shop.slug, env.FRONTEND_URL).href;
    const rendered =
      kind === "invitation" && reviewed?.template
        ? await renderCampaignTemplate(tx, reviewed.template, {
            shopName: shop.name,
            shopPageUrl,
            editorUrl: new URL("/edit-shop/" + shop.id, env.FRONTEND_URL).href,
          })
        : null;
    const claim = await reserveInvitation(tx, id, attemptedAt, retry, reviewed);
    if (!claim) return;
    const mailId = await reserveOperatorMail(tx, id, kind, recipient, attemptedAt);
    return { shop, recipient, rendered, shopPageUrl, mailId };
  });
  if (!claimed) return;
  // The reservation commits before I/O. If persistence fails after the POST,
  // "sending" remains locked against retries until manual reconciliation.
  const { shop, recipient, rendered, shopPageUrl } = claimed;
  const delivery: InvitationDelivery = { automatic: true };
  const outcome = await (
    rendered
      ? deliverOperatorMail(shop, recipient, kind, rendered, delivery)
      : dispatch(shop, shop.contactEmail, kind, { shopPageUrl }, delivery)
  ).catch(() => {
    reportFailure(id, "operator." + kind);
    return "unknown" as const;
  });
  await recordInvitation(id, claimed.mailId, attemptedAt, outcome, delivery.providerMessageDigest);
  return outcome;
}
export async function reserveInvitation(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  id: number,
  attemptedAt: Date,
  retry: boolean,
  reviewed?: { at: Date | null },
) {
  await tx.insert(profiles).values({ shopId: id }).onConflictDoNothing();
  const [claim] = await tx
    .update(profiles)
    .set({ invitationState: "sending", attemptedAt })
    .where(
      and(
        eq(profiles.shopId, id),
        eq(profiles.invitationSent, false),
        reviewed?.at ? eq(profiles.attemptedAt, reviewed.at) : undefined,
        inArray(profiles.invitationState, retry ? ["failed"] : ["pending", "preview"]),
      ),
    )
    .returning({ id: profiles.shopId });
  return claim;
}

type MailTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function reserveOperatorMail(
  tx: MailTx,
  shopId: number,
  kind: string,
  recipient: string,
  createdAt: Date,
) {
  const [row] = await tx
    .insert(operatorMail)
    .values({
      shopId,
      kind,
      outcome: "sending",
      createdAt,
      recipientDigest: kind === testKind ? undefined : recipientDigest(recipient),
    })
    .returning({ id: operatorMail.id });
  return row.id;
}

export async function finishOperatorMail(
  writer: Pick<MailTx, "update">,
  shopId: number,
  mailId: number,
  outcome: Outcome,
  providerMessageDigest?: string,
) {
  await writer
    .update(operatorMail)
    .set({ outcome, providerMessageDigest })
    .where(
      and(
        eq(operatorMail.shopId, shopId),
        eq(operatorMail.id, mailId),
        eq(operatorMail.outcome, "sending"),
      ),
    );
}

export async function recordInvitation(
  id: number,
  mailId: number,
  attemptedAt: Date,
  outcome: Outcome,
  providerMessageDigest?: string,
) {
  await db.transaction(async (tx) => {
    await finishOperatorMail(tx, id, mailId, outcome, providerMessageDigest);
    await tx
      .update(profiles)
      .set({ invitationState: outcome, invitationSent: outcome === "accepted" })
      .where(
        and(
          eq(profiles.shopId, id),
          eq(profiles.invitationState, "sending"),
          eq(profiles.attemptedAt, attemptedAt),
        ),
      );
  });
}

export function queueInvitation(id: number, kind: "approval" | "invitation" = "approval") {
  void inviteOperator(id, kind).catch(() => reportFailure(id, "operator.invite"));
}

export async function campaign() {
  if (env.NODE_ENV !== "production") return [];
  const rows = await db
    .select({
      id: shops.id,
      name: shops.name,
      url: shops.url,
      email: shops.contactEmail,
      slug: shopSlugs.slug,
      state: profiles.invitationState,
      at: profiles.attemptedAt,
    })
    .from(shops)
    .leftJoin(profiles, eq(profiles.shopId, shops.id))
    .leftJoin(shopSlugs, eq(shopSlugs.shopId, shops.id))
    .where(activePublicShop())
    .orderBy(shops.id);
  return rows.map(({ id, name, email, slug, state, at }) => {
    const status = () => {
      if (state === "sending")
        return at && Date.now() - at.getTime() > staleAfter ? "unknown" : "sending";
      if (state === "unknown" || state === "accepted") return state;
      if (!extractRecipientAddress(email)) return "missing";
      if (!slug) return "skipped";
      return state === "failed" ? "failed" : "pending";
    };
    return { id, name, at, state: status() };
  });
}

// Never infer non-delivery from elapsed time. The administrator must confirm
// the provider result for the exact attempt reviewed in the dashboard.
export async function reconcileInvitation(id: number, at: Date, accepted: boolean) {
  if (env.NODE_ENV !== "production") return false;
  const outcome = accepted ? "accepted" : "failed";
  return db.transaction(async (tx) => {
    const [shop] = await tx
      .select({ id: shops.id, name: shops.name, url: shops.url, contactEmail: shops.contactEmail })
      .from(shops)
      .where(and(eq(shops.id, id), activePublicShop()))
      .for("update");
    if (!shop) return false;
    const [updated] = await tx
      .update(profiles)
      .set({ invitationState: outcome, invitationSent: outcome === "accepted" })
      .where(
        and(
          eq(profiles.shopId, id),
          eq(profiles.invitationSent, false),
          eq(profiles.attemptedAt, at),
          inArray(
            profiles.invitationState,
            Date.now() - at.getTime() > staleAfter ? ["unknown", "sending"] : ["unknown"],
          ),
        ),
      )
      .returning({ id: profiles.shopId });
    if (!updated) return false;
    await tx
      .update(operatorMail)
      .set({ outcome })
      .where(
        and(
          eq(operatorMail.shopId, id),
          eq(operatorMail.createdAt, at),
          inArray(operatorMail.kind, ["invitation", "approval", "notification"]),
          inArray(operatorMail.outcome, ["unknown", "sending"]),
        ),
      );
    await tx.insert(operatorMail).values({ shopId: id, kind: "reconciliation", outcome });
    return true;
  });
}
