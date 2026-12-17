import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

import { and, eq, gt, ilike, inArray, ne, sql } from "drizzle-orm";
import { Marked } from "marked";
import { parse } from "tldts";
import { z } from "zod";

import { shopBodySchema, regionArraySchema, paymentMethodsSchema } from "@lmaa/contracts";
import {
  EUROPEAN_COUNTRY_CODES,
  SHOP_DESCRIPTION_ERROR,
  shopDescriptionTokens,
  socialMediaLinksSchema,
} from "@lmaa/shared";

import { env } from "../config/env.js";
import { db } from "../db/client.js";
import {
  categories,
  operatorAccess as access,
  rateLimitEntries as limits,
  operatorHistory,
  operatorProfiles,
  shopCategories,
  shops,
  shopSlugs,
  submissions,
  type OperatorDiff,
  type Shop,
} from "../db/schema.js";
import { extractRecipientAddress } from "../lib/email-address.js";
import { geocode } from "../lib/geocoding.js";
import { HttpError } from "../lib/http.js";
import { logger } from "../lib/logger.js";
import { loadShopHeadquartersMap, upsertShopHeadquarters } from "../repositories/headquarters.js";
import { deletedShopReason } from "../repositories/shop-history.js";
import { findMatchingDomainAlertRule } from "./domain-alert-rules.js";
import { authorizeEditor, editorialDenied, type EditorSession } from "./editorial-access.js";
import { digest, stageContact, type Tx } from "./operator-access.js";
import { compactLogo } from "./operator-logo.js";
import { operatorMessage } from "./operator-mail.js";

function publicUrl(value: string) {
  const url = URL.parse(value);
  if (
    !url ||
    !/^https:\/\//i.test(value) ||
    /[\s\\]/.test(value) ||
    url.username ||
    url.password ||
    url.port ||
    url.hostname.endsWith(".") ||
    [...url.searchParams.keys()].some((key) =>
      /^(?:token|access_token|api_key|password|secret|signature)$/i.test(key),
    )
  )
    return false;
  const host = parse(url.hostname);
  return (
    !!host.domain &&
    (host.isIcann || (env.NODE_ENV !== "production" && host.publicSuffix === "test"))
  );
}
const text = (length: number) =>
  z
    .string()
    .trim()
    .max(length)
    .refine((v) => !v.includes("\0"));
const required = (length: number) => text(length).refine(Boolean);
const address = z
  .object({
    street: required(200).refine((s) => /\d/.test(s)),
    postalCode: required(32),
    city: required(120),
    state: text(120)
      .nullish()
      .transform((v) => v || null),
    countryCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{2}$/),
  })
  .strict();
const unique = <T>(values: T[]) => Array.from(new Set(values));
const descriptionMarkdown = new Marked({ breaks: true });
const edits = z
  .object({
    revision: z.string().regex(/^[a-f0-9]{64}$/),
    name: required(200).optional(),
    url: text(2048)
      .pipe(shopBodySchema.shape.url)
      .refine(publicUrl)
      .transform((value) => new URL(value).href.replace(/^(https:\/\/[^/]+)\/$/, "$1"))
      .optional(),
    contactEmail: z.string().trim().email().max(200).optional(),
    categoryIds: z
      .array(z.number().int().positive().max(2147483647))
      .max(100)
      .transform((ids) => unique(ids).sort((a, b) => a - b))
      .optional(),
    region: regionArraySchema.max(5).transform(unique).optional(),
    shipping: text(2000).optional(),
    paymentMethods: paymentMethodsSchema.max(50).transform(unique).optional(),
    socialMedia: z
      .array(
        z
          .object({
            platform: required(40),
            url: required(2048).refine((v) => !/^\w+:/.test(v) || publicUrl(v)),
          })
          .strict(),
      )
      .max(50)
      .pipe(socialMediaLinksSchema)
      .refine((links) => links.every((link) => publicUrl(link.url)))
      .optional(),
    description: z
      .string()
      .max(5000)
      .refine((v) => !v.includes("\0"))
      .optional(),
    brandsOrProducts: z.array(required(200)).max(100).transform(unique).optional(),
    headquarters: address.optional(),
    logo: z.string().max(7_000_000).nullable().optional(),
  })
  .strict();

// Match the contact credential binding checked by confirmContact, including
// the current contact and the most recent visibility transition.
async function contactPending(tx: Tx, shop: Shop) {
  const [row] = await tx
    .select({ binding: access.binding, nextEmail: access.nextEmail })
    .from(access)
    .where(
      and(eq(access.shopId, shop.id), eq(access.kind, "contact"), gt(access.expiresAt, new Date())),
    );
  if (!row?.nextEmail) return false;
  const binding = digest(JSON.stringify([shop.id, shop.contactEmail, shop.visibilityChangedAt]));
  return row.binding === digest(JSON.stringify([binding, row.nextEmail]));
}

// Atomic counters span backend instances. Resource attempts count even when
// the subsequent geocoder or image request fails.
export async function takeEditorQuota(key: string, max: number, minutes: number, writer: Tx) {
  const now = new Date();
  const expired = sql`${limits.resetAt} <= ${now.toISOString()}`;
  const [accepted] = await writer
    .insert(limits)
    .values({
      key: "operator:editor:" + key,
      count: 1,
      resetAt: new Date(now.getTime() + minutes * 60000),
    })
    .onConflictDoUpdate({
      target: limits.key,
      set: {
        count: sql`case when ${expired} then 1 else ${limits.count}+1 end`,
        resetAt: sql`case when ${expired} then excluded.reset_at else ${limits.resetAt} end`,
      },
      setWhere: sql`${expired} or ${limits.count} < ${max}`,
    })
    .returning({ key: limits.key });
  if (!accepted)
    throw new HttpError(429, "Bitte versuche es später erneut.", "OPERATOR_RATE_LIMIT");
}

function reserveEditorQuota(id: number, session: EditorSession, action: "save" | "geo" | "logo") {
  return db.transaction(async (tx) => {
    await authorizeEditor(tx, id, session);
    await takeEditorQuota(action + ":shop:" + id, action === "save" ? 30 : 10, 1, tx);
  });
}

export async function processEditorLogo(id: number, source: string | null, session: EditorSession) {
  if (source !== null) await reserveEditorQuota(id, session, "logo");
  return compactLogo(source);
}

export async function snapshot(tx: Tx, shop: Shop) {
  const { id, name, url, region, shipping, paymentMethods, description, ogImage } = shop;
  const [slug] = await tx
    .select({ slug: shopSlugs.slug })
    .from(shopSlugs)
    .where(eq(shopSlugs.shopId, id));
  const [profile] = await tx
    .select({ logo: operatorProfiles.logo })
    .from(operatorProfiles)
    .where(eq(operatorProfiles.shopId, id));
  const links = await tx
    .select({ id: shopCategories.categoryId })
    .from(shopCategories)
    .where(eq(shopCategories.shopId, id))
    .orderBy(shopCategories.categoryId);
  const hq = (await loadShopHeadquartersMap([id], tx)).get(id);
  const data = {
    id,
    slug: slug.slug,
    name,
    url,
    contactEmail: extractRecipientAddress(shop.contactEmail),
    categoryIds: links.map((link) => link.id),
    region,
    shipping,
    paymentMethods,
    socialMedia: socialMediaLinksSchema.parse(shop.socialMedia),
    description,
    brandsOrProducts: shop.shopCheckNotes?.brandsOrProducts ?? [],
    headquarters: hq
      ? {
          street: hq.street,
          postalCode: hq.postalCode,
          city: hq.city,
          state: hq.state,
          countryCode: hq.countryCode,
        }
      : null,
    logo: profile?.logo ?? null,
    ogImage,
  };
  return {
    ...data,
    contactPending: await contactPending(tx, shop),
    revision: digest(JSON.stringify([shop.updatedAt, data])),
  };
}
export function readOperatorEditor(id: number, session: EditorSession) {
  return db.transaction(async (tx) => snapshot(tx, await authorizeEditor(tx, id, session)));
}
export function checkRevision(expected: string, actual: string) {
  if (expected !== actual)
    throw new HttpError(
      409,
      "Der Eintrag wurde inzwischen geändert. Bitte lade ihn neu.",
      "OPERATOR_STALE",
    );
}
function conflict() {
  return new HttpError(
    409,
    "Diese Shop-Domain ist bereits vergeben oder gesperrt.",
    "DOMAIN_CONFLICT",
  );
}
async function checkDomain(tx: Tx, shop: Shop, url: string) {
  const domain = parse(url).domain!;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${domain}))`);
  const pattern = "%" + domain + "%";
  const others = await tx
    .select({ url: shops.url })
    .from(shops)
    .where(and(ne(shops.id, shop.id), ilike(shops.url, pattern)));
  const suggestions = await tx
    .select({ url: submissions.shopUrl })
    .from(submissions)
    .where(
      and(
        inArray(submissions.status, ["pending", "onhold", "rejected"]),
        ilike(submissions.shopUrl, pattern),
      ),
    );
  if (await deletedShopReason(url, tx)) throw conflict();
  if ([...others, ...suggestions].some((row) => parse(row.url).domain === domain)) throw conflict();
}
async function resolveAddress(hq: z.infer<typeof address>) {
  const query = [hq.street, hq.postalCode, hq.city, hq.state].filter(Boolean).join(", ");
  const geo = await geocode(query, hq.countryCode);
  if (!geo || !(Math.abs(geo.latitude) <= 90 && Math.abs(geo.longitude) <= 180))
    throw new HttpError(
      422,
      "Die Adresse konnte nicht gefunden werden. Bitte prüfe Straße, Hausnummer, PLZ, Ort, Bundesland und Land.",
      "GEOCODING_FAILED",
    );
  return {
    ...hq,
    latitude: geo.latitude,
    longitude: geo.longitude,
    addressSource: "Operator",
    geoSource: geo.source,
  };
}
const imageHash = (logo: string | null) => logo && createHash("sha256").update(logo).digest("hex");

export async function saveOperatorEditor(
  id: number,
  session: EditorSession,
  body: unknown,
  requestId?: string,
) {
  const current = await readOperatorEditor(id, session);
  await reserveEditorQuota(id, session, "save");
  // An unchanged legacy description is not an edit, even in a full form submission.
  const unchanged =
    body &&
    typeof body === "object" &&
    !Array.isArray(body) &&
    "description" in body &&
    body.description === current.description;
  const parsed = edits.safeParse(unchanged ? { ...body, description: undefined } : body);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const labels: Record<keyof z.infer<typeof edits>, string> = {
      revision: "die Version des Eintrags",
      name: "den Shopnamen",
      url: "die HTTPS-Adresse des Shops",
      contactEmail: "die Kontaktadresse",
      categoryIds: "die Kategorien",
      region: "die Lieferregionen",
      shipping: "den Versandhinweis (maximal 2.000 Zeichen)",
      paymentMethods: "die Zahlungsarten",
      socialMedia: "die Profile und ihre HTTPS-Adressen",
      description: "die Beschreibung (maximal 5.000 Zeichen)",
      brandsOrProducts: "die Marken und Produkte",
      headquarters: "die vollständige Anschrift mit Hausnummer",
      logo: "das Logo",
    };
    const label =
      typeof field === "string" && Object.hasOwn(labels, field)
        ? labels[field as keyof typeof labels]
        : "deine Eingaben";
    throw new HttpError(422, "Bitte prüfe " + label + ".", "OPERATOR_INVALID");
  }
  const { revision, contactEmail, logo, headquarters, categoryIds, brandsOrProducts, ...fields } =
    parsed.data;
  if (typeof session !== "string" && contactEmail !== undefined) throw editorialDenied();
  checkRevision(revision, current.revision);
  // An existing country outside the list may remain when the street changes.
  if (
    headquarters &&
    headquarters.countryCode !== current.headquarters?.countryCode &&
    !EUROPEAN_COUNTRY_CODES.includes(headquarters.countryCode)
  )
    throw new HttpError(422, "Bitte wähle ein Land aus der Liste.", "OPERATOR_INVALID");
  if (fields.description !== undefined) {
    if (!shopDescriptionTokens(fields.description, descriptionMarkdown))
      throw new HttpError(422, SHOP_DESCRIPTION_ERROR, "OPERATOR_DESCRIPTION");
    fields.description = fields.description.trim();
  }
  // Resolve external inputs without holding the shop lock, then recheck access and revision.
  if (
    fields.url &&
    fields.url !== current.url &&
    (await findMatchingDomainAlertRule(fields.url, parse(fields.url).domain!))
  )
    throw conflict();
  let resolved: Awaited<ReturnType<typeof resolveAddress>> | undefined;
  if (headquarters && !isDeepStrictEqual(headquarters, current.headquarters)) {
    await reserveEditorQuota(id, session, "geo");
    resolved = await resolveAddress(headquarters);
  }
  const nextLogo =
    logo === undefined || logo === current.logo
      ? current.logo
      : await processEditorLogo(id, logo, session);
  const nextEmail =
    contactEmail?.toLowerCase() !== current.contactEmail?.toLowerCase() ? contactEmail : undefined;

  const { data, token } = await db.transaction(async (tx) => {
    const shop = await authorizeEditor(tx, id, session);
    const before = await snapshot(tx, shop);
    checkRevision(revision, before.revision);
    const changes: OperatorDiff = {};
    const update: Partial<Shop> = {};
    for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
      const old = before[key],
        value = fields[key];
      if (value === undefined || isDeepStrictEqual(old, value)) continue;
      if (
        (key === "region" || key === "paymentMethods") &&
        isDeepStrictEqual(new Set(before[key]), new Set(fields[key]))
      )
        continue;
      changes[key] = { before: old, after: value };
      Object.assign(update, { [key]: value });
    }
    if (changes.url && fields.url) await checkDomain(tx, shop, fields.url);
    if (categoryIds && !isDeepStrictEqual(before.categoryIds, categoryIds)) {
      const known = await tx
        .select({ id: categories.id })
        .from(categories)
        .where(inArray(categories.id, categoryIds))
        .for("key share");
      if (known.length !== categoryIds.length)
        throw new HttpError(422, "Bitte wähle gültige Kategorien.", "INVALID_CATEGORIES");
      changes.categoryIds = { before: before.categoryIds, after: categoryIds };
      await tx.delete(shopCategories).where(eq(shopCategories.shopId, id));
      if (categoryIds.length)
        await tx
          .insert(shopCategories)
          .values(categoryIds.map((categoryId) => ({ shopId: id, categoryId })));
    }
    if (brandsOrProducts && !isDeepStrictEqual(before.brandsOrProducts, brandsOrProducts)) {
      changes.brandsOrProducts = { before: before.brandsOrProducts, after: brandsOrProducts };
      update.shopCheckNotes = { ...shop.shopCheckNotes, brandsOrProducts };
    }
    if (resolved) {
      changes.headquarters = { before: before.headquarters, after: headquarters };
      await upsertShopHeadquarters(tx, id, resolved);
    }
    if (nextLogo !== before.logo) {
      changes.logo = { before: imageHash(before.logo), after: imageHash(nextLogo) };
      await tx
        .insert(operatorProfiles)
        .values({ shopId: id, logo: nextLogo })
        .onConflictDoUpdate({ target: operatorProfiles.shopId, set: { logo: nextLogo } });
    }
    if (nextEmail) {
      await takeEditorQuota("confirm:shop:" + id, 3, 15, tx);
      await takeEditorQuota("confirm:recipient:" + digest(nextEmail.toLowerCase()), 3, 15, tx);
    }
    const token = nextEmail ? await stageContact(tx, shop, nextEmail) : undefined;
    const changed = Object.keys(changes).length > 0;
    if (!changed && !token) return { data: before, token };
    // Preserve the published canonical path across operator renames.
    const [saved] = await tx
      .update(shops)
      .set({ ...update, updatedAt: new Date(Math.max(Date.now(), shop.updatedAt.getTime() + 1)) })
      .where(eq(shops.id, id))
      .returning();
    if (changed)
      await tx.insert(operatorHistory).values({
        shopId: id,
        changes,
        ...(typeof session !== "string" ? { actor: "editorial" as const } : {}),
      });
    return { data: await snapshot(tx, saved), token };
  });
  if (token && nextEmail) {
    const outcome = await operatorMessage(data, nextEmail, "confirm", { token }).catch(
      () => "unknown" as const,
    );
    if (outcome === "failed") {
      // A newer request may already have replaced this one during dispatch.
      await db.transaction(async (tx) => {
        await tx
          .delete(access)
          .where(
            and(
              eq(access.shopId, id),
              eq(access.kind, "contact"),
              eq(access.digest, digest(token)),
            ),
          );
      });
    }
    const latest = await readOperatorEditor(id, session);
    if (outcome === "failed" || outcome === "unknown") {
      const code = outcome === "failed" ? "OPERATOR_MAIL_FAILED" : "OPERATOR_MAIL_UNKNOWN";
      const errorId = crypto.randomUUID();
      logger.error(
        {
          requestId,
          shopId: id,
          operation: "operator.confirm",
          status: 200,
          errorId,
          code,
          outcome,
          cause: "Confirmation delivery incomplete",
        },
        "Operator confirmation failed",
      );
      return {
        ...latest,
        contactError: {
          code,
          errorId,
          message:
            outcome === "unknown"
              ? "Die Änderungen wurden gespeichert. Ob die Bestätigungsmail zugestellt wurde, ist unklar. Bitte prüfe dein Postfach."
              : "Die Änderungen wurden gespeichert. Bitte fordere die Bestätigung der Kontaktadresse erneut an.",
        },
      };
    }
    return latest;
  }
  return data;
}
