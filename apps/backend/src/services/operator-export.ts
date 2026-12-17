import { eq } from "drizzle-orm";

import { logoBackgroundColorSchema } from "@lmaa/contracts";
import {
  PAYMENT_METHOD_KEYS,
  socialMediaLinksSchema,
  type ExportChange,
  type ExportEvent,
  type ExportSnapshot,
} from "@lmaa/shared";

import { db } from "../db/client.js";
import {
  categories,
  operatorBounces,
  operatorHistory,
  operatorMail,
  operatorProfiles,
  shopCategories,
  shopSlugs,
  type OperatorDiff,
} from "../db/schema.js";
import { extractRecipientAddress } from "../lib/email-address.js";
import { loadShopHeadquartersMap } from "../repositories/headquarters.js";
import { safeReason } from "../repositories/operator-bounces.js";
import { authorizeEditor, type EditorSession } from "./editorial-access.js";
import type { Tx } from "./operator-access.js";
import { repeatKind } from "./operator-dispatch.js";
import { templates } from "./operator-templates.js";

function publicUrl(value: unknown) {
  if (typeof value !== "string") return null;
  const url = URL.parse(value);
  if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password)
    return null;
  try {
    const path = decodeURIComponent(url.pathname);
    if (
      /[^/\s@]+@[^/\s@]+\.|\b[a-f\d]{64}\b|\b(?:token|secret|password|api[_-]?key)[=:/]/i.test(path)
    )
      return null;
  } catch {
    return null;
  }
  return value.split(/[?#]/, 1)[0];
}

function text(value: unknown) {
  if (typeof value !== "string") return null;
  return value
    .replace(/https?:\/\/[^\s)]+/gi, (link) => publicUrl(link) ?? "[URL]")
    .replace(/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/g, "[E-Mail]")
    .replace(
      /\b(?:bearer\s+|(?:access_token|token|password|secret|api[_-]?key)\s*[:=]\s*)\S+|\b[a-f\d]{64}\b/gi,
      "[…]",
    );
}

function texts(input: unknown) {
  return Array.isArray(input)
    ? input.flatMap((item) => (typeof item === "string" ? [text(item)!] : []))
    : [];
}

function payments(value: unknown) {
  return Array.isArray(value) ? value.filter((key) => PAYMENT_METHOD_KEYS.includes(key)) : [];
}

function social(input: unknown) {
  const result = socialMediaLinksSchema.safeParse(input);
  if (!result.success) return [];
  return result.data.flatMap(({ platform, url }) => {
    const clean = publicUrl(url);
    return clean ? [{ platform, url: clean }] : [];
  });
}

// Only values the shop editor can disclose, including nested objects. Historical
// contacts can belong to previous operators and logo changes contain hashes.
function edits(diff: OperatorDiff, contact: string | null) {
  const changes: ExportChange[] = [];
  const fields: Record<string, (value: unknown) => unknown> = {
    name: text,
    description: text,
    shipping: text,
    pickup: text,
    url: publicUrl,
    region: texts,
    paymentMethods: payments,
    brandsOrProducts: texts,
    // Dashboard handovers need not produce a history row. Neither side of a
    // historical address or social link (including phone numbers) proves ownership.
    socialMedia: () => null,
    headquarters: () => null,
    categoryIds: (value) => (Array.isArray(value) ? value.filter(Number.isSafeInteger) : []),
    contactEmail: (value) => (value === contact ? contact : null),
    logo: (value) => (value ? "Logo" : null),
  };
  for (const [field, clean] of Object.entries(fields)) {
    const change = diff[field];
    if (change && typeof change === "object")
      changes.push({ field, before: clean(change.before), after: clean(change.after) });
  }
  return changes;
}

const kinds = new Set([...Object.keys(templates), "notification", repeatKind, "reconciliation"]);
const outcomes = new Set(["sending", "accepted", "failed", "unknown", "preview"]);

async function history(tx: Tx, id: number, contact: string | null) {
  const events: ExportEvent[] = [];
  const changes = await tx
    .select({
      at: operatorHistory.createdAt,
      diff: operatorHistory.changes,
      actor: operatorHistory.actor,
    })
    .from(operatorHistory)
    .where(eq(operatorHistory.shopId, id))
    .orderBy(operatorHistory.id);
  for (const { at, diff, actor } of changes) {
    const visible = edits(diff, contact);
    if (visible.length)
      events.push({ at: at.toISOString(), type: "edit", role: actor, changes: visible });
  }
  const mail = await tx
    .select({ at: operatorMail.createdAt, kind: operatorMail.kind, outcome: operatorMail.outcome })
    .from(operatorMail)
    .where(eq(operatorMail.shopId, id))
    .orderBy(operatorMail.id);
  for (const { at, kind, outcome } of mail) {
    if (kinds.has(kind) && outcomes.has(outcome))
      events.push({
        at: at.toISOString(),
        type: "mail",
        role: "system",
        kind,
        outcome,
        changes: [],
      });
  }
  const bounces = await tx
    .select({
      at: operatorBounces.occurredAt,
      bounceType: operatorBounces.type,
      reason: operatorBounces.reason,
    })
    .from(operatorBounces)
    .where(eq(operatorBounces.shopId, id))
    .orderBy(operatorBounces.eventKey);
  for (const { at, bounceType, reason } of bounces)
    events.push({
      at: at.toISOString(),
      type: "bounce",
      role: "system",
      bounceType,
      reason: safeReason(reason),
      changes: [],
    });
  const unique = new Map(events.map((event) => [JSON.stringify(event), event]));
  return [...unique.values()].sort((a, b) => a.at.localeCompare(b.at));
}

export function exportOperatorShop(id: number, session: EditorSession): Promise<ExportSnapshot> {
  return db.transaction(async (tx) => {
    const shop = await authorizeEditor(tx, id, session);
    const contactEmail = extractRecipientAddress(shop.contactEmail);
    const [slug] = await tx
      .select({ slug: shopSlugs.slug })
      .from(shopSlugs)
      .where(eq(shopSlugs.shopId, id));
    const [profile] = await tx
      .select({ logo: operatorProfiles.logo })
      .from(operatorProfiles)
      .where(eq(operatorProfiles.shopId, id));
    const links = await tx
      .select({ id: categories.id, name: categories.name, slug: categories.slug })
      .from(shopCategories)
      .innerJoin(categories, eq(categories.id, shopCategories.categoryId))
      .where(eq(shopCategories.shopId, id))
      .orderBy(categories.id);
    const hq = (await loadShopHeadquartersMap([id], tx)).get(id);
    const logo = profile?.logo;
    return {
      exportedAt: new Date().toISOString(),
      shop: {
        id,
        name: text(shop.name)!,
        url: publicUrl(shop.url) ?? "",
        slug: slug?.slug ?? "",
        contactEmail,
        region: texts(shop.region),
        pickup: text(shop.pickup)!,
        shipping: text(shop.shipping)!,
        description: text(shop.description)!,
        categories: links.map((link) => ({ ...link, name: text(link.name)! })),
        socialMedia: social(shop.socialMedia),
        paymentMethods: payments(shop.paymentMethods),
        brandsOrProducts: texts(shop.shopCheckNotes?.brandsOrProducts),
        headquarters: hq
          ? {
              street: text(hq.street),
              postalCode: text(hq.postalCode),
              city: text(hq.city),
              state: text(hq.state),
              countryCode: hq.countryCode,
              latitude: hq.latitude,
              longitude: hq.longitude,
            }
          : null,
        logo: logo && /^data:image\/webp;base64,[a-zA-Z0-9+/]+={0,2}$/.test(logo) ? logo : null,
        logoBackgroundColor:
          logoBackgroundColorSchema.safeParse(shop.logoBackgroundColor).data ?? null,
        ogImage: publicUrl(shop.ogImage),
        createdAt: shop.createdAt.toISOString(),
        updatedAt: shop.updatedAt.toISOString(),
        visibility: "public" as const,
        visibilityChangedAt: shop.visibilityChangedAt?.toISOString() ?? null,
        likeCount: shop.likeCount,
      },
      history: await history(tx, id, contactEmail),
    };
  });
}
