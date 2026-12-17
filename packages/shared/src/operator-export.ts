import type { ReviewJobState, ReviewVerdict } from "./constants/review-jobs.js";
import type { Shop, ShopHeadquarters, ShopCheckNotes } from "./types/shop.js";

export interface ExportChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface ExportEvent {
  at: string;
  type: "edit";
  role: "operator" | "editorial";
  changes: ExportChange[];
}

type Location = ShopHeadquarters & { createdAt?: string | null; updatedAt?: string | null };

interface Assessment {
  state: ReviewJobState;
  verdict: ReviewVerdict | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  criteria: Record<string, "pass" | "fail" | "unclear"> | null;
  companySize: {
    employees: number | null;
    revenueEur: number | null;
    referenceYear: number | null;
    isEstimate: boolean;
  } | null;
  events: { event: "result.applied" | "result.enriched"; at: string }[];
}

/** Explicit disclosure boundary for the authenticated offline archive. */
export interface ExportSnapshot {
  exportedAt: string;
  shop: Pick<
    Shop,
    | "id"
    | "name"
    | "slug"
    | "url"
    | "categories"
    | "pickup"
    | "shipping"
    | "description"
    | "logoBackgroundColor"
    | "socialMedia"
    | "paymentMethods"
    | "createdAt"
    | "updatedAt"
    | "likeCount"
  > & {
    shopCheckNotes?: ShopCheckNotes | null;
    slugCreatedAt?: string | null;
    needsReview?: boolean;
    visibility: "public";
    visibilityChangedAt: string | null;
    region: string[];
    contactEmail: string | null;
    brandsOrProducts: string[];
    headquarters: Location | null;
    logo: string | null;
    ogImage: string | null;
  };
  // Older servers omit these sections.
  reports?: { deadLinks: number; concerns: number };
  submission?:
    | (Pick<
        ExportSnapshot["shop"],
        | "id"
        | "name"
        | "url"
        | "description"
        | "region"
        | "shipping"
        | "pickup"
        | "categories"
        | "shopCheckNotes"
        | "socialMedia"
        | "paymentMethods"
        | "headquarters"
        | "ogImage"
        | "logoBackgroundColor"
        | "contactEmail"
      > & {
        status: "approved";
        submittedAt: string;
        approvedAt: string | null;
        updatedAt: string | null;
        reviews: Assessment[];
      })
    | null;
  history: ExportEvent[];
}
