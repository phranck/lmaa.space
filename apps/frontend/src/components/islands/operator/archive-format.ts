import type { ExportSnapshot } from "@lmaa/shared";
import { getPaymentMethodLabel } from "@lmaa/ui";

type Shop = ExportSnapshot["shop"];

// Bundle the same payment marks as the public page without resolving a CDN URL.
const marks = import.meta.glob<string>(
  "../../../../../../packages/ui/src/assets/payment-methods/*/*.svg",
  { query: "?raw", import: "default", eager: true },
);
const paymentIcons = new Map(
  Object.entries(marks).map(([path, svg]) => [
    path.split("/").pop()!.replace(".svg", "").replaceAll("-", "_"),
    svg,
  ]),
);
export function paymentSource(key: Shop["paymentMethods"][number]) {
  const svg =
    paymentIcons.get(key) ?? (key === "bank_transfer" ? null : paymentIcons.get("card_generic"));
  return svg ? "data:image/svg+xml," + encodeURIComponent(svg) : null;
}

export function payment(key: Shop["paymentMethods"][number]) {
  const title = escape(getPaymentMethodLabel(key, "de"));
  const source = paymentSource(key);
  return source
    ? `<img width="48" height="32" src="${source}" alt="${title}" title="${title}">`
    : `<span>${title}</span>`;
}

export function escape(value: unknown) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const labels = new Map(
  Object.entries({
    name: "Shopname",
    url: "Shop-URL",
    contactEmail: "Kontakt-E-Mail",
    categories: "Kategorien",
    categoryIds: "Kategorien",
    region: "Versandregionen",
    shipping: "Versandhinweis",
    pickup: "Abholung",
    paymentMethods: "Zahlungsarten",
    socialMedia: "Social Media",
    description: "Beschreibung",
    brandsOrProducts: "Marken oder Produkte",
    logo: "Logo",
    logoBackgroundColor: "Hintergrundfarbe des Logos",
    headquarters: "Firmensitz",
    street: "Straße und Hausnummer",
    postalCode: "Postleitzahl",
    city: "Ort",
    state: "Bundesland",
    countryCode: "Land",
    latitude: "Breitengrad",
    longitude: "Längengrad",
    platform: "Plattform",
    visibility: "Sichtbarkeit",
    contact: "Kontakt",
    public: "Öffentlich",
  }),
);
export function label(key: string) {
  return escape(labels.get(key) ?? key);
}
export function value(input: unknown): string {
  if (input == null || input === "") return "Keine Angabe";
  if (Array.isArray(input)) return input.map(value).join("<br>") || "Keine Angabe";
  if (typeof input === "object") return "Keine Angabe";
  if (typeof input === "boolean") return input ? "Ja" : "Nein";
  return escape(input);
}
const timestamp = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium",
  timeStyle: "medium",
  timeZone: "UTC",
});
const shortTimestamp = new Intl.DateTimeFormat("de-DE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
export function time(iso: string, compact = false) {
  const date = new Date(iso);
  const display = compact
    ? shortTimestamp.format(date).replace(",", "")
    : timestamp.format(date) + " UTC";
  return `<time datetime="${escape(iso)}">${display}</time>`;
}
export function row(title: string, html: string, half = false) {
  return `<div${half ? ' class="archive-half"' : ""}><dt>${title}</dt><dd>${html}</dd></div>`;
}
export function chips(names: string[]) {
  return names.length
    ? `<div class="chips">${names.map((name) => `<span>${escape(name)}</span>`).join("")}</div>`
    : "";
}
export function avatar(shop: Shop, logo: string | null) {
  return `<div class="avatar">${logo ? `<img src="${logo}" alt="Shoplogo">` : escape(shop.name.charAt(0).toUpperCase())}</div>`;
}
