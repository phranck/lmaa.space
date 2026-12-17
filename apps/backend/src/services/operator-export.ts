import { and, count, eq, inArray, not } from "drizzle-orm";

import {
  companySizeSchema,
  reviewCriteriaSchema,
  logoBackgroundColorSchema,
} from "@lmaa/contracts";
import {
  REVIEW_APPLIED_EVENT,
  REVIEW_ENRICHED_EVENT,
  type ShopCheckNotes,
  PAYMENT_METHOD_KEYS,
  socialMediaLinksSchema,
  type ExportChange,
  type ExportEvent,
  type ExportSnapshot,
} from "@lmaa/shared";

import { db } from "../db/client.js";
import {
  categories,
  shopHeadquarters,
  submissionHeadquarters,
  shopGeoCities,
  shopGeoRegions,
  shopConcernReports,
  deadLinkReports,
  submissions,
  submissionCategories,
  reviewJobs,
  reviewEvents,
  operatorHistory,
  operatorProfiles,
  shopCategories,
  shopSlugs,
  type OperatorDiff,
} from "../db/schema.js";
import { extractRecipientAddress } from "../lib/email-address.js";
import { authorizeEditor, type EditorSession } from "./editorial-access.js";
import type { Tx } from "./operator-access.js";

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
    logoBackgroundColor: (value) => logoBackgroundColorSchema.safeParse(value).data ?? null,
    logo: (value) => (value ? "Logo" : null),
  };
  for (const [field, clean] of Object.entries(fields)) {
    const change = diff[field] ?? (field === "categoryIds" ? diff.categories : undefined);
    if (change && typeof change === "object")
      changes.push({ field, before: clean(change.before), after: clean(change.after) });
  }
  return changes;
}

function facts(notes: ShopCheckNotes | null) {
  return notes
    ? {
        focus: texts(notes.focus),
        brandsOrProducts: texts(notes.brandsOrProducts),
        companyPresentation: text(notes.companyPresentation),
      }
    : null;
}

async function location(
  tx: Tx,
  source: typeof shopHeadquarters | typeof submissionHeadquarters,
  id: number,
) {
  const [row] = await tx
    .select({
      street: source.street,
      postalCode: source.postalCode,
      countryCode: source.countryCode,
      city: shopGeoCities.name,
      state: shopGeoRegions.name,
      latitude: source.latitude,
      longitude: source.longitude,
      addressSource: source.addressSource,
      geoSource: source.geoSource,
      createdAt: source.createdAt,
      updatedAt: source.updatedAt,
    })
    .from(source)
    .leftJoin(shopGeoCities, eq(shopGeoCities.id, source.cityId))
    .leftJoin(shopGeoRegions, eq(shopGeoRegions.id, source.regionId))
    .where(eq("shopId" in source ? source.shopId : source.submissionId, id));
  return row
    ? {
        ...row,
        street: text(row.street),
        postalCode: text(row.postalCode),
        city: text(row.city),
        state: text(row.state),
        addressSource: text(row.addressSource),
        geoSource: text(row.geoSource),
        createdAt: row.createdAt?.toISOString() ?? null,
        updatedAt: row.updatedAt?.toISOString() ?? null,
      }
    : null;
}

async function categoryList(
  tx: Tx,
  source: typeof shopCategories | typeof submissionCategories,
  id: number,
) {
  const links = await tx
    .select({ id: categories.id, name: categories.name, slug: categories.slug })
    .from(source)
    .innerJoin(categories, eq(categories.id, source.categoryId))
    .where(eq("shopId" in source ? source.shopId : source.submissionId, id))
    .orderBy(categories.id);
  return links.map((link) => ({ ...link, name: text(link.name)! }));
}

type Proposal = NonNullable<ExportSnapshot["submission"]>;

async function assessments(tx: Tx, id: number): Promise<Proposal["reviews"]> {
  const jobs = await tx
    .select({
      id: reviewJobs.id,
      state: reviewJobs.state,
      verdict: reviewJobs.verdict,
      result: reviewJobs.result,
      createdAt: reviewJobs.createdAt,
      startedAt: reviewJobs.startedAt,
      finishedAt: reviewJobs.finishedAt,
    })
    .from(reviewJobs)
    .where(and(eq(reviewJobs.submissionId, id), not(reviewJobs.synthetic)))
    .orderBy(reviewJobs.createdAt, reviewJobs.id);
  if (!jobs.length) return [];
  const events = await tx
    .select({ jobId: reviewEvents.jobId, event: reviewEvents.event, at: reviewEvents.createdAt })
    .from(reviewEvents)
    .where(
      and(
        inArray(
          reviewEvents.jobId,
          jobs.map((j) => j.id),
        ),
        inArray(reviewEvents.event, [REVIEW_APPLIED_EVENT, REVIEW_ENRICHED_EVENT]),
      ),
    )
    .orderBy(reviewEvents.createdAt, reviewEvents.id);
  return jobs.map((job) => {
    const result = job.result && typeof job.result === "object" ? job.result : {};
    const criteria =
      reviewCriteriaSchema.safeParse("criteria" in result ? result.criteria : null).data ?? null;
    const size = companySizeSchema.safeParse(
      "companySize" in result ? result.companySize : null,
    ).data;
    const milestones: Proposal["reviews"][number]["events"] = [];
    for (const { jobId, event, at } of events) {
      if (jobId === job.id && (event === REVIEW_APPLIED_EVENT || event === REVIEW_ENRICHED_EVENT))
        milestones.push({ event, at: at.toISOString() });
    }
    return {
      state: job.state,
      verdict: job.verdict,
      createdAt: job.createdAt.toISOString(),
      startedAt: job.startedAt?.toISOString() ?? null,
      finishedAt: job.finishedAt?.toISOString() ?? null,
      criteria,
      companySize: size
        ? {
            employees: size.employees,
            revenueEur: size.revenueEur,
            referenceYear: size.referenceYear,
            isEstimate: size.isEstimate,
          }
        : null,
      events: milestones,
    };
  });
}

// An approved suggestion is editable during review. Never infer one from a URL.
async function proposal(
  tx: Tx,
  id: number | null,
  current: ExportSnapshot["shop"],
): Promise<Proposal | null> {
  if (id == null) return null;
  const [row] = await tx
    .select({
      name: submissions.shopName,
      url: submissions.shopUrl,
      region: submissions.region,
      shipping: submissions.shipping,
      pickup: submissions.pickup,
      description: submissions.description,
      contactEmail: submissions.contactEmail,
      ogImage: submissions.ogImage,
      logoBackgroundColor: submissions.logoBackgroundColor,
      socialMedia: submissions.socialMedia,
      paymentMethods: submissions.paymentMethods,
      shopCheckNotes: submissions.shopCheckNotes,
      createdAt: submissions.createdAt,
      updatedAt: submissions.updatedAt,
      reviewedAt: submissions.reviewedAt,
    })
    .from(submissions)
    .where(and(eq(submissions.id, id), eq(submissions.status, "approved")));
  if (!row) return null;
  const hq = await location(tx, submissionHeadquarters, id);
  // Earlier contacts, phone links and precise addresses can belong to a prior operator.
  const sameAddress =
    hq &&
    current.headquarters &&
    (
      ["countryCode", "state", "city", "street", "postalCode", "latitude", "longitude"] as const
    ).every((k) => hq[k] === current.headquarters?.[k]);
  return {
    id,
    status: "approved",
    submittedAt: row.createdAt.toISOString(),
    approvedAt: row.reviewedAt?.toISOString() ?? null,
    updatedAt: row.updatedAt?.toISOString() ?? null,
    name: text(row.name)!,
    url: publicUrl(row.url) ?? "",
    region: texts(row.region),
    shipping: text(row.shipping) ?? "",
    pickup: text(row.pickup) ?? "",
    description: text(row.description) ?? "",
    contactEmail:
      extractRecipientAddress(row.contactEmail) === current.contactEmail
        ? current.contactEmail
        : null,
    ogImage: publicUrl(row.ogImage),
    logoBackgroundColor: logoBackgroundColorSchema.safeParse(row.logoBackgroundColor).data ?? null,
    socialMedia: social(row.socialMedia).filter((link) =>
      current.socialMedia.some((item) => item.platform === link.platform && item.url === link.url),
    ),
    paymentMethods: payments(row.paymentMethods),
    shopCheckNotes: facts(row.shopCheckNotes),
    headquarters:
      hq && !sameAddress
        ? {
            countryCode: hq.countryCode,
            street: null,
            postalCode: null,
            city: null,
            state: null,
            latitude: null,
            longitude: null,
          }
        : hq,
    categories: await categoryList(tx, submissionCategories, id),
    reviews: await assessments(tx, id),
  };
}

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
      events.push({
        at: at.toISOString(),
        type: "edit",
        role: actor === "editorial" ? "editorial" : "operator",
        changes: visible,
      });
  }
  const unique = new Map(events.map((event) => [JSON.stringify(event), event]));
  return [...unique.values()].sort((a, b) => a.at.localeCompare(b.at));
}

export function exportOperatorShop(id: number, session: EditorSession): Promise<ExportSnapshot> {
  return db.transaction(async (tx) => {
    const shop = await authorizeEditor(tx, id, session);
    const contactEmail = extractRecipientAddress(shop.contactEmail);
    const [slug] = await tx
      .select({ slug: shopSlugs.slug, createdAt: shopSlugs.createdAt })
      .from(shopSlugs)
      .where(eq(shopSlugs.shopId, id));
    const [profile] = await tx
      .select({ logo: operatorProfiles.logo })
      .from(operatorProfiles)
      .where(eq(operatorProfiles.shopId, id));
    const logo = profile?.logo;
    const [dead] = await tx
      .select({ total: count() })
      .from(deadLinkReports)
      .where(eq(deadLinkReports.shopId, id));
    const [concerns] = await tx
      .select({ total: count() })
      .from(shopConcernReports)
      .where(eq(shopConcernReports.shopId, id));
    const record: ExportSnapshot["shop"] = {
      needsReview: Boolean(shop.needsReview),
      slugCreatedAt: slug?.createdAt?.toISOString() ?? null,
      shopCheckNotes: facts(shop.shopCheckNotes),
      id,
      name: text(shop.name)!,
      url: publicUrl(shop.url) ?? "",
      slug: slug?.slug ?? "",
      contactEmail,
      region: texts(shop.region),
      pickup: text(shop.pickup)!,
      shipping: text(shop.shipping)!,
      description: text(shop.description)!,
      categories: await categoryList(tx, shopCategories, id),
      socialMedia: social(shop.socialMedia),
      paymentMethods: payments(shop.paymentMethods),
      brandsOrProducts: texts(shop.shopCheckNotes?.brandsOrProducts),
      headquarters: await location(tx, shopHeadquarters, id),
      logo: logo && /^data:image\/webp;base64,[a-zA-Z0-9+/]+={0,2}$/.test(logo) ? logo : null,
      logoBackgroundColor:
        logoBackgroundColorSchema.safeParse(shop.logoBackgroundColor).data ?? null,
      ogImage: publicUrl(shop.ogImage),
      createdAt: shop.createdAt.toISOString(),
      updatedAt: shop.updatedAt.toISOString(),
      visibility: "public" as const,
      visibilityChangedAt: shop.visibilityChangedAt?.toISOString() ?? null,
      likeCount: shop.likeCount,
    };
    return {
      exportedAt: new Date().toISOString(),
      shop: record,
      reports: { deadLinks: dead.total, concerns: concerns.total },
      submission: await proposal(tx, shop.submissionId, record),
      history: await history(tx, id, contactEmail),
    };
  });
}
