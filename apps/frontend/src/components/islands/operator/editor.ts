import { shopUpdateSchema } from "@lmaa/contracts";
import {
  SHOP_DESCRIPTION_ERROR,
  type ExportSnapshot,
  type Shop,
  type ShopHeadquarters,
} from "@lmaa/shared";

import { descriptionTokens } from "@/lib/shop-description";

import { archiveName } from "./archive-name";

type Address = Pick<ShopHeadquarters, "street" | "postalCode" | "city" | "state" | "countryCode">;
export type EditorSnapshot = Pick<
  Shop,
  | "id"
  | "slug"
  | "name"
  | "url"
  | "region"
  | "shipping"
  | "paymentMethods"
  | "socialMedia"
  | "description"
  | "ogImage"
> & {
  revision: string;
  contactEmail: string | null;
  contactPending: boolean;
  categoryIds: number[];
  headquarters: Address | null;
  brandsOrProducts: string[];
  logo: string | null;
};
// Verified operator sessions always have a contact address.
export type Snapshot = EditorSnapshot & { contactEmail: string };
type Failure = { code: string; message: string; errorId: string };
export type Saved = EditorSnapshot & { contactError?: Failure };
export class OperatorError extends Error {
  constructor(
    readonly status: number,
    readonly error: Failure,
  ) {
    super(error.message + " (Fehler-ID " + error.errorId + ")");
  }
}

export async function operator<T>(
  id: number,
  action:
    | ""
    | "editorial"
    | "request"
    | "verify"
    | "passkeys"
    | "confirm"
    | "logout"
    | "export"
    | "logo-preview"
    | "delete-request"
    | "delete" = "",
  body?: object,
  editorialToken?: string,
): Promise<T> {
  const post = action !== "" || body !== undefined;
  const res = await fetch("/api/v1/operator/" + id + (action ? "/" + action : ""), {
    credentials: action === "editorial" || editorialToken !== undefined ? "omit" : "same-origin",
    headers: {
      ...(post ? { "Content-Type": "application/json" } : {}),
      ...(editorialToken !== undefined ? { Authorization: "Bearer " + editorialToken } : {}),
    },
    cache: "no-store",
    redirect: "error",
    ...(post
      ? {
          method: "POST",
          body: JSON.stringify(body ?? {}),
        }
      : {}),
  });
  const result = await res.json();
  if (!res.ok && result.error) throw new OperatorError(res.status, result.error);
  if (!res.ok || !result.data) throw new Error("Invalid operator response");
  return result.data;
}

export async function downloadShopData(id: number, editorialToken?: string) {
  const snapshot = await operator<ExportSnapshot>(id, "export", undefined, editorialToken);
  if (snapshot.shop.id !== id) throw new Error("Unexpected shop in export");
  const { createShopArchive } = await import("./archive");
  const archive = await createShopArchive(snapshot, editorialToken);
  const url = URL.createObjectURL(archive);
  const link = document.createElement("a");
  try {
    link.href = url;
    link.download = archiveName(snapshot.exportedAt, snapshot.shop.name) + ".zip";
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Let the browser consume the download before releasing the blob.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

// Keep editable values separate from server metadata. A stale revision can be
// refreshed without overwriting fields the operator never touched.
export function draftOf(shop: EditorSnapshot) {
  const h = shop.headquarters;
  return {
    name: shop.name,
    url: shop.url,
    contactEmail: shop.contactEmail ?? "",
    categoryIds: shop.categoryIds,
    headquarters: {
      street: h?.street ?? "",
      postalCode: h?.postalCode ?? "",
      city: h?.city ?? "",
      state: h?.state ?? "",
      countryCode: h?.countryCode ?? "",
    },
    region: shop.region,
    shipping: shop.shipping,
    paymentMethods: shop.paymentMethods,
    socialMedia: shop.socialMedia,
    description: shop.description,
    brandsOrProducts: shop.brandsOrProducts.join("\n"),
    logo: shop.logo,
  };
}
export type Draft = ReturnType<typeof draftOf>;
export function changes(base: EditorSnapshot, draft: Draft) {
  const original = draftOf(base);
  return Object.fromEntries(
    (Object.keys(original) as (keyof Draft)[])
      .filter((key) => JSON.stringify(original[key]) !== JSON.stringify(draft[key]))
      .map((key) => [key, draft[key]]),
  ) as Partial<Draft>;
}

export function payload(base: EditorSnapshot, draft: Draft, editorial = false) {
  const patch = changes(base, draft);
  if (editorial) delete patch.contactEmail;
  if (!Object.keys(patch).length) throw new Error("Es gibt keine Änderungen.");
  if (!draft.name.trim() || (!editorial && !draft.contactEmail.trim()))
    throw new Error("Bitte gib Shopname und Kontaktadresse an.");
  if (patch.description !== undefined && !descriptionTokens(patch.description))
    throw new Error(SHOP_DESCRIPTION_ERROR);
  if (patch.headquarters) {
    const { street, postalCode, city, countryCode } = patch.headquarters;
    if (
      !/\d/.test(street) ||
      !postalCode.trim() ||
      !city.trim() ||
      !/^[A-Za-z]{2}$/.test(countryCode)
    )
      throw new Error("Bitte gib Straße mit Hausnummer, PLZ, Ort und Ländercode an.");
  }
  if (
    patch.logo &&
    !/^(?:data:image\/(?:png|jpeg|webp|gif|avif);base64,|https:\/\/)/i.test(patch.logo)
  )
    throw new Error("Bitte gib eine direkte HTTPS-Bildadresse an.");
  if (patch.socialMedia?.some((link) => !link.url.trim()))
    throw new Error("Bitte fülle leere Profile aus oder entferne sie.");
  const parsed = shopUpdateSchema.safeParse(patch);
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path[0];
    const labels: Record<string, string> = {
      url: "die HTTPS-Adresse des Shops",
      name: "den Shopnamen",
      contactEmail: "die Kontaktadresse",
      headquarters: "die Anschrift",
      socialMedia: "die Profile und ihre Plattformen",
    };
    throw new Error("Bitte prüfe " + (labels[String(field)] ?? "deine Eingaben") + ".");
  }
  const brands = patch.brandsOrProducts
    ?.split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (brands && (brands.length > 100 || brands.some((line) => line.length > 200)))
    throw new Error("Maximal 100 Marken oder Produkte mit je 200 Zeichen.");
  // Never spread schema defaults into a partial update (e.g. socialMedia: []).
  return { revision: base.revision, ...patch, ...(brands ? { brandsOrProducts: brands } : {}) };
}

export function readLogo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 5 * 1024 * 1024 || !/^image\/(png|jpeg|webp|gif|avif)$/.test(file.type)) {
      reject(new Error("Bitte wähle PNG, JPEG, WebP, GIF oder AVIF bis 5 MiB."));
      return;
    }
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Ungültige Bilddatei."));
    reader.onerror = () => reject(new Error("Die Datei konnte nicht gelesen werden."));
    reader.readAsDataURL(file);
  });
}
