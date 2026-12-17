import type { ExportEvent, ExportSnapshot } from "@lmaa/shared";
import { countryName } from "@lmaa/shared";
import { getPaymentMethodLabel } from "@lmaa/ui";

import { shopDomain } from "@/lib/shop";
import { renderShopDescription } from "@/lib/shop-description";

import wordmark from "../../../../../../packages/ui/src/assets/marks/lmaa-wordmark.svg?raw";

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
function payment(key: Shop["paymentMethods"][number]) {
  const title = escape(getPaymentMethodLabel(key, "de"));
  const svg =
    paymentIcons.get(key) ?? (key === "bank_transfer" ? null : paymentIcons.get("card_generic"));
  return svg
    ? `<img width="48" height="32" src="data:image/svg+xml,${encodeURIComponent(svg)}" alt="${title}" title="${title}">`
    : `<span>${title}</span>`;
}

function escape(value: unknown) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const labels = new Map(
  Object.entries({
    confirm: "Kontaktadresse bestätigen",
    changed: "Kontaktadresse geändert",
    revoke: "Sitzungen beendet",
    deletion: "Löschcode",
    reconciliation: "Abgleich",
    unknown: "Unbekannt",
    preview: "Vorschau",
    name: "Shopname",
    url: "Shop-URL",
    contactEmail: "Kontakt-E-Mail",
    categories: "Kategorien",
    categoryIds: "Kategorie-IDs",
    region: "Versandregionen",
    shipping: "Versandhinweis",
    pickup: "Abholung",
    paymentMethods: "Zahlungsarten",
    socialMedia: "Social Media",
    description: "Beschreibung",
    brandsOrProducts: "Marken oder Produkte",
    logo: "Logo",
    headquarters: "Firmensitz",
    street: "Straße und Hausnummer",
    postalCode: "Postleitzahl",
    city: "Ort",
    state: "Bundesland",
    countryCode: "Land",
    latitude: "Breitengrad",
    longitude: "Längengrad",
    platform: "Plattform",
    slug: "URL-Kürzel",
    id: "ID",
    visibility: "Sichtbarkeit",
    contact: "Kontakt",
    approval: "Aufnahmebestätigung",
    invitation: "Einladung",
    notification: "Benachrichtigung",
    "notification-repeat": "Erneute Benachrichtigung",
    accepted: "Angenommen",
    failed: "Fehlgeschlagen",
    sending: "Versand läuft",
    code: "Anmeldecode",
    delete: "Löschcode",
    public: "Öffentlich",
  }),
);
function label(key: string) {
  return escape(labels.get(key) ?? key);
}
function value(input: unknown): string {
  if (input == null || input === "") return "Keine Angabe";
  if (Array.isArray(input)) return input.map(value).join("<br>") || "Keine Angabe";
  if (typeof input === "object")
    return (
      Object.entries(input)
        .map(([k, v]) => `${k === "name" ? "Kategoriename" : label(k)} · ${value(v)}`)
        .join("<br>") || "Keine Angabe"
    );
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
function time(iso: string, compact = false) {
  const date = new Date(iso);
  const display = compact
    ? shortTimestamp.format(date).replace(",", "")
    : timestamp.format(date) + " UTC";
  return `<time datetime="${escape(iso)}">${display}</time>`;
}
function row(title: string, html: string) {
  return `<div><dt>${title}</dt><dd>${html}</dd></div>`;
}
function card(title: string, body: string) {
  return `<section class="operator-card"><h2 class="operator-header">${title}</h2><dl class="operator-body">${body}</dl></section>`;
}
function eventCard(event: ExportEvent) {
  const title = {
    edit: "Shopdaten geändert",
    mail: "E-Mail-Versand",
    bounce: "E-Mail nicht zugestellt",
  }[event.type];
  const role = event.role
    ? { operator: "Betreiber", editorial: "Redaktion", system: "System" }[event.role]
    : null;
  const context =
    event.type === "edit"
      ? event.changes.map((change) => label(change.field)).join(", ")
      : event.type === "mail"
        ? [event.kind, event.outcome].flatMap((key) => (key ? [label(key)] : [])).join(" · ")
        : escape(event.reason ?? "");
  const shortTitle = event.type === "bounce" ? "Zustellfehler" : title;
  const body = [
    row("Ereignis", title),
    row("Zeitpunkt", time(event.at)),
    role ? row("Rolle", role) : "",
    event.kind ? row("Nachricht", label(event.kind)) : "",
    event.outcome ? row("Status", label(event.outcome)) : "",
    event.bounceType
      ? row("Zustellfehler", event.bounceType === "hard" ? "Dauerhaft" : "Vorübergehend")
      : "",
    event.reason ? row("Grund", value(event.reason)) : "",
    ...event.changes.map(
      (change) =>
        `<div><dt>${label(change.field)}</dt><dd class="changes"><div><b>Vorher</b>${value(change.before)}</div><div><b>Nachher</b>${value(change.after)}</div></dd></div>`,
    ),
  ].join("");
  return `<details data-history-entry><summary>${time(event.at, true)}<strong>${shortTitle}</strong><span class="context">${context}</span><span class="role">${role ?? ""}</span><span class="chevron" aria-hidden="true"></span></summary><dl class="operator-body">${body}</dl></details>`;
}

function avatar(shop: Shop, logo: string | null) {
  return `<div class="avatar">${logo ? `<img src="${logo}" alt="Shoplogo">` : escape(shop.name.charAt(0).toUpperCase())}</div>`;
}
function detail(shop: Shop, logo: string | null) {
  const h = shop.headquarters;
  const address = h
    ? [
        h.street,
        [h.postalCode, h.city].filter(Boolean).join(" "),
        h.state,
        h.countryCode && countryName(h.countryCode),
      ]
        .filter(Boolean)
        .map(escape)
        .join("<br>")
    : "";
  const description =
    renderShopDescription(shop.description) ?? `<p>${escape(shop.description)}</p>`;
  return `<header>${avatar(shop, logo)}<div><h1>${escape(shop.name)}</h1>${escape(shopDomain(shop.url))}
 <div class="social">${shop.socialMedia.map((link) => escape(link.platform)).join(" · ")}</div></div>
 <address>${address}</address><span class="likes" aria-label="Gefällt mir">♡ ${escape(shop.likeCount)}</span></header>
 <div class="description">${description}</div>
 <dl class="facts">${shop.shipping ? row("Versand", value(shop.shipping)) : ""}${shop.pickup ? row("Abholung", value(shop.pickup)) : ""}
 ${shop.paymentMethods.length ? row("Zahlungsarten", shop.paymentMethods.map(payment).join("")) : ""}</dl>
 ${shop.categories.length ? `<h2>Kategorien</h2><div class="chips">${shop.categories.map((cat) => `<span>${escape(cat.name)}</span>`).join("")}</div>` : ""}`;
}
function metadata({ shop: s, exportedAt }: ExportSnapshot, logo: string | null) {
  const h = s.headquarters;
  const fields = (values: Record<string, unknown>) =>
    Object.entries(values)
      .map(([k, v]) => row(label(k), value(v)))
      .join("");
  return [
    card(
      "Shopdaten",
      fields({ name: s.name, url: s.url, contactEmail: s.contactEmail, categories: s.categories }),
    ),
    card(
      "Firmensitz",
      fields({
        street: h?.street,
        postalCode: h?.postalCode,
        city: h?.city,
        state: h?.state,
        countryCode: h?.countryCode,
        latitude: h?.latitude,
        longitude: h?.longitude,
      }),
    ),
    card("Versandregionen", fields({ region: s.region, shipping: s.shipping, pickup: s.pickup })),
    card(
      "Zahlungsarten",
      row(
        "Zahlungsmittel",
        value(s.paymentMethods.map((method) => getPaymentMethodLabel(method, "de"))),
      ),
    ),
    card("Social Media", row("Profile", value(s.socialMedia))),
    card("Angebot", fields({ description: s.description, brandsOrProducts: s.brandsOrProducts })),
    card(
      "Logo",
      row("Eigenes Logo", logo ? avatar(s, logo) : value(s.logo)) +
        row("Standardbild", value(s.ogImage)) +
        row("Hintergrundfarbe", value(s.logoBackgroundColor)),
    ),
    card(
      "Veröffentlichung",
      row("Shop-ID", value(s.id)) +
        fields({ slug: s.slug }) +
        row("Sichtbarkeit", label(s.visibility)) +
        row("Gefällt mir", value(s.likeCount)) +
        row("Erstellt", time(s.createdAt)) +
        row("Zuletzt geändert", time(s.updatedAt)) +
        row(
          "Sichtbarkeit geändert",
          s.visibilityChangedAt ? time(s.visibilityChangedAt) : "Keine Angabe",
        ) +
        row("Exportiert", time(exportedAt)),
    ),
  ].join("");
}

export function archivePage(snapshot: ExportSnapshot, logo: string | null) {
  const { shop, history } = snapshot;
  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src file:; img-src file: data:; font-src data:; base-uri 'none'; form-action 'none'">
 <meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="only light">
 <title>${escape(shop.name)} · LMAA</title><link rel="stylesheet" href="assets/archive.css"></head>
 <body><nav aria-label="Archiv"><div><span class="brand">${wordmark}</span><a href="#shopseite">Shopseite</a><a href="#historie">Historie</a><a href="#shopdaten">Shopdaten</a></div></nav>
 <main class="operator-editor">
 <article id="shopseite">${detail(shop, logo)}</article>
 <article id="historie"><h1>Historie</h1><div class="log">${history.length ? history.map(eventCard).join("") : "<p>Keine Einträge in der Historie.</p>"}</div></article>
 <article id="shopdaten"><h1>Shopdaten</h1><div class="operator-cards">${metadata(snapshot, logo)}</div></article>
 </main></body></html>`;
}
