import {
  CalendarBlankIcon,
  PencilSimpleIcon,
  MapPinIcon,
  HeartIcon,
  PackageIcon,
  StorefrontIcon,
  CreditCardIcon,
} from "@phosphor-icons/react";

import type { ExportEvent, ExportSnapshot } from "@lmaa/shared";
import { countryName } from "@lmaa/shared";

import { shopDomain } from "@/lib/shop";
import { shopDate } from "@/lib/shop-date";
import { renderShopDescription } from "@/lib/shop-description";

import wordmark from "../../../../../../packages/ui/src/assets/marks/lmaa-wordmark.svg?raw";
import { avatar, escape, label, payment, row, time, value } from "./archive-format";
import { archiveMap } from "./archive-map";
import { icon, metadata, socialProfiles, regions } from "./archive-metadata";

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

function detail({ shop, history }: ExportSnapshot, logo: string | null) {
  const edit = history.findLast(
    (e) => e.type === "edit" && (e.role === "editorial" || e.role === "operator"),
  );
  const lastEdit =
    edit && (edit.role === "editorial" || edit.role === "operator")
      ? ({ actor: edit.role, at: edit.at } as const)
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
  const description =
    renderShopDescription(shop.description) ?? `<p>${escape(shop.description)}</p>`;
  const map = h ? archiveMap(h.latitude, h.longitude) : "";
  return `<header>${avatar(shop, logo)}<div><h1>${escape(shop.name)}</h1>${escape(shopDomain(shop.url))}
 ${socialProfiles(shop.socialMedia)}</div>
 <div class="location"><address>${address}</address>
 <time datetime="${escape(caption.timestamp)}" title="${dateLabel}" aria-label="${dateLabel}">${icon(lastEdit ? PencilSimpleIcon : CalendarBlankIcon, "duotone", 16)} ${caption.date}</time></div>
 <span class="likes" aria-label="Gefällt mir">${icon(HeartIcon, "regular", 20)} ${escape(shop.likeCount)}</span></header>
 <div class="description">${description}</div>
 ${shop.brandsOrProducts.length ? `<h2>Marken oder Produkte</h2><div class="chips">${shop.brandsOrProducts.map((brand) => `<span>${escape(brand)}</span>`).join("")}</div>` : ""}
 <dl class="facts">
 ${shop.region.length || shop.shipping ? row(icon(PackageIcon) + " Versand", regions(shop.region) + (shop.shipping ? value(shop.shipping) : "")) : ""}
 ${shop.pickup ? row(icon(StorefrontIcon) + " Abholung", value(shop.pickup)) : ""}
 ${shop.paymentMethods.length ? row(icon(CreditCardIcon) + " Zahlungsarten", shop.paymentMethods.map(payment).join("")) : ""}</dl>
 ${shop.categories.length ? `<h2>Kategorien</h2><div class="chips">${shop.categories.map((cat) => `<span>${escape(cat.name)}</span>`).join("")}</div>` : ""}
 ${map ? `<section class="location-map"><h2>${icon(MapPinIcon)} Standort</h2>${map}</section>` : ""}`;
}

export function archivePage(snapshot: ExportSnapshot, logo: string | null) {
  const { shop, history } = snapshot;
  return `<!doctype html><html lang="de"><head><meta charset="utf-8">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src file:; img-src file: data:; font-src data:; base-uri 'none'; form-action 'none'">
 <meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="only light">
 <title>${escape(shop.name)} · LMAA</title><link rel="stylesheet" href="assets/archive.css"></head>
 <body><nav aria-label="Archiv"><div><span class="brand">${wordmark}</span><a href="#shopseite">Shopseite</a><a href="#historie">Historie</a><a href="#shopdaten">Shopdaten</a></div></nav>
 <main class="operator-editor">
 <article id="shopseite">${detail(snapshot, logo)}</article>
 <article id="historie"><h1>Historie</h1><div class="log">${history.length ? history.map(eventCard).join("") : "<p>Keine Einträge in der Historie.</p>"}</div></article>
 <article id="shopdaten"><h1>Shopdaten</h1><div class="operator-cards">${metadata(snapshot, logo)}</div></article>
 </main></body></html>`;
}
