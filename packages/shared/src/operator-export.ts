import type { Shop, ShopHeadquarters } from "./types/shop.js";

export interface ExportChange {
  field: string;
  before: unknown;
  after: unknown;
}

export interface ExportEvent {
  at: string;
  type: "edit" | "mail" | "bounce";
  role: "operator" | "editorial" | "system" | null;
  changes: ExportChange[];
  kind?: string;
  outcome?: string;
  bounceType?: "hard" | "soft";
  reason?: string;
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
    visibility: "public";
    visibilityChangedAt: string | null;
    region: string[];
    contactEmail: string | null;
    brandsOrProducts: string[];
    headquarters: Omit<ShopHeadquarters, "addressSource" | "geoSource"> | null;
    logo: string | null;
    ogImage: string | null;
  };
  history: ExportEvent[];
}
