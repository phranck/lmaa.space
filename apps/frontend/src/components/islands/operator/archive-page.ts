import {
  CalendarBlankIcon,
  PencilSimpleIcon,
  MapPinIcon,
  HeartIcon,
  PackageIcon,
  StorefrontIcon,
  CreditCardIcon,
} from "@phosphor-icons/react";
import { Marked } from "marked";

import type { ExportEvent, ExportSnapshot } from "@lmaa/shared";
import { countryName } from "@lmaa/shared";

import { shopDomain } from "@/lib/shop";
import { shopDate } from "@/lib/shop-date";
import { renderShopDescription } from "@/lib/shop-description";

import { avatar, chips, escape, label, payment, row, time, value } from "./archive-format";
import { icon, metadata, socialProfiles } from "./archive-metadata";

// Legacy editorial descriptions can contain richer Markdown. Keep formatting
// but never generate navigation, remote resources, form fields or raw HTML.
const legacy = new Marked({
  renderer: {
    html({ text }) {
      return escape(text);
    },
    link({ tokens }) {
      return this.parser.parseInline(tokens);
    },
    image({ text }) {
      return escape(text);
    },
    checkbox({ checked }) {
      return checked ? "☑ " : "☐ ";
    },
  },
});
function descriptionHtml(source: string) {
  const basic = renderShopDescription(source);
  if (basic !== null) return basic;
  try {
    return legacy.parse(source, { async: false });
  } catch {
    return "<p>" + escape(source) + "</p>";
  }
}

function eventCard(event: ExportEvent, categories: Map<number, string>) {
  function changedValue(field: string, data: unknown) {
    if (field === "description" && typeof data === "string") return descriptionHtml(data);
    if (field === "categoryIds" && Array.isArray(data))
      return value(data.map((id) => categories.get(id) ?? "Frühere Kategorie"));
    return value(data);
  }

  const title = "Shopdaten geändert";
  const role = event.role === "operator" ? "Betreiber" : "Redaktion";
  const context = event.changes.map((change) => label(change.field)).join(", ");
  const body = [
    row("Ereignis", title),
    row("Zeitpunkt", time(event.at)),
    row("Rolle", role),
    ...event.changes.map(
      (change) =>
        `<div><dt>${label(change.field)}</dt><dd class="changes"><div><b>Vorher</b>${changedValue(change.field, change.before)}</div><div><b>Nachher</b>${changedValue(change.field, change.after)}</div></dd></div>`,
    ),
  ].join("");
  return `<details data-history-entry><summary>${time(event.at, true)}<strong>${title}</strong><span class="context">${context}</span><span class="role">${role}</span><span class="chevron" aria-hidden="true"></span></summary><dl class="operator-body">${body}</dl></details>`;
}

function detail(
  { shop, history }: ExportSnapshot,
  logo: string | null,
  map: string,
  description: string,
) {
  const edit = history.at(-1);
  const lastEdit =
    edit && (edit.role === "operator" || edit.role === "editorial")
      ? { actor: edit.role, at: edit.at }
      : null;
  const caption = shopDate({ createdAt: shop.createdAt, lastEdit });
  const dateLabel = escape(caption.label + " " + caption.date);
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
  return `<header>${avatar(shop, logo)}<div><h1>${escape(shop.name)}</h1>${escape(shopDomain(shop.url))}
 ${socialProfiles(shop.socialMedia)}</div>
 <div class="location"><address>${address}</address>
 <time class="shop-date" datetime="${escape(caption.timestamp)}" title="${dateLabel}" aria-label="${dateLabel}"><span class="shop-date-icon">${icon(lastEdit ? PencilSimpleIcon : CalendarBlankIcon, "duotone", 16)}</span> ${caption.date}</time></div>
 <span class="likes" aria-label="Gefällt mir">${icon(HeartIcon, "regular", 20)} ${escape(shop.likeCount)}</span></header>
 <div class="description">${description}</div>
 ${shop.brandsOrProducts.length ? `<h2>Marken oder Produkte</h2>${chips(shop.brandsOrProducts)}` : ""}
 <dl class="facts">
 ${shop.shipping ? row(icon(PackageIcon) + " Versand", value(shop.shipping)) : ""}
 ${shop.pickup ? row(icon(StorefrontIcon) + " Abholung", value(shop.pickup)) : ""}
 ${shop.paymentMethods.length ? row(icon(CreditCardIcon) + " Zahlungsarten", shop.paymentMethods.map(payment).join("")) : ""}</dl>
 ${shop.categories.length ? `<h2>Kategorien</h2>${chips(shop.categories.map((c) => c.name))}` : ""}
 ${map ? `<section class="location-map"><h2>${icon(MapPinIcon)} Standort</h2>${map}</section>` : ""}`;
}

export function archivePage(snapshot: ExportSnapshot, logo: string | null, map = "") {
  const { shop, history } = snapshot;
  const categories = new Map(shop.categories.map((c) => [c.id, c.name]));
  const description = shop.description ? descriptionHtml(shop.description) : "";
  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src file:; img-src file: data:; font-src data:; base-uri 'none'; form-action 'none'">
 <meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="only light">
 <title>${escape(shop.name)} · LMAA</title><link rel="stylesheet" href="assets/archive.css"></head>
 <body><nav aria-label="Archiv"><div><div class="brand">${avatar(shop, logo)}<span>${escape(shop.name)}</span></div><a href="#shopseite">Shopseite</a><a href="#historie">Historie</a><a href="#shopdaten">Shopdaten</a></div></nav>
 <main class="operator-editor">
 <article id="shopseite">${detail(snapshot, logo, map, description)}</article>
 <article id="historie"><h1>Historie</h1><div class="log">${history.length ? history.map((event) => eventCard(event, categories)).join("") : "<p>Keine Einträge in der Historie.</p>"}</div></article>
 <article id="shopdaten"><h1>Shopdaten</h1><div class="operator-cards">${metadata(snapshot, logo, description)}</div></article>
 </main></body></html>`;
}
