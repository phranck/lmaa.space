import {
  BankIcon,
  CreditCardIcon,
  GlobeIcon,
  ImageIcon,
  MapPinIcon,
  ShareNetworkIcon,
  StorefrontIcon,
  TagIcon,
  TruckIcon,
  type Icon,
  type IconWeight,
} from "@phosphor-icons/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { countryName, type ExportSnapshot } from "@lmaa/shared";
import { getPaymentMethodLabel, PLATFORM_MAP } from "@lmaa/ui";
import { createDefaultRegionOptions } from "@lmaa/ui/region-select";

import { escape, label, payment, row, time, value } from "./archive-format";

type Shop = ExportSnapshot["shop"];
const destinations = createDefaultRegionOptions();

export function icon(component: Icon, weight: IconWeight = "duotone", size = 20) {
  return renderToStaticMarkup(createElement(component, { weight, size, "aria-hidden": true }));
}

function list(name: string, items: string[]) {
  return items.length ? `<ul class="archive-${name}">${items.join("")}</ul>` : "";
}

export function socialProfiles(items: Shop["socialMedia"]) {
  return list(
    "profiles",
    items.map(({ platform, url }) => {
      const entry = PLATFORM_MAP.get(platform);
      const mark = renderToStaticMarkup(createElement(entry?.icon ?? GlobeIcon, { size: 22 }));
      return `<li>${mark}<span>${escape(entry?.label ?? platform)}</span><span>${value(url)}</span></li>`;
    }),
  );
}

export function regions(keys: Shop["region"]) {
  return list(
    "regions",
    keys.map((key) => {
      const region = destinations.find((item) => item.code === key);
      return `<li><span aria-hidden="true">${region?.flag ?? "🌐"}</span>${escape(region?.name ?? key)}</li>`;
    }),
  );
}

function payments(keys: Shop["paymentMethods"]) {
  return list(
    "payments",
    keys.map((key) => {
      const mark = key === "bank_transfer" ? icon(BankIcon, "regular", 42) : payment(key);
      const title = key === "sepa" ? "SEPA" : getPaymentMethodLabel(key, "de");
      return `<li><span aria-hidden="true">${mark}</span>${escape(title)}</li>`;
    }),
  );
}

function card(title: string, mark: Icon, ...fields: string[]) {
  return `<section class="operator-card"><h2 class="operator-header">${icon(mark)}${title}</h2><dl class="operator-body">${fields.join("")}</dl></section>`;
}

function pair(title: string, html: string) {
  return row(title, html, true);
}

export function metadata({ shop, exportedAt }: ExportSnapshot, logo: string | null) {
  const h = shop.headquarters;
  const cards = [
    card(
      "Shopdaten",
      StorefrontIcon,
      row(label("name"), value(shop.name)),
      pair(label("url"), value(shop.url)),
      pair(label("contactEmail"), value(shop.contactEmail)),
      row(label("categories"), value(shop.categories)),
    ),
    card(
      "Firmensitz",
      MapPinIcon,
      row(label("street"), value(h?.street)),
      pair(label("postalCode"), value(h?.postalCode)),
      pair(label("city"), value(h?.city)),
      pair(label("state"), value(h?.state)),
      pair(label("countryCode"), value(h?.countryCode && countryName(h.countryCode))),
      pair(label("latitude"), value(h?.latitude)),
      pair(label("longitude"), value(h?.longitude)),
    ),
    card(
      "Versandregionen",
      TruckIcon,
      row("Versandziele", regions(shop.region) || value(null)),
      row(label("shipping"), value(shop.shipping)),
      row(label("pickup"), value(shop.pickup)),
    ),
    card(
      "Zahlungsarten",
      CreditCardIcon,
      row("Zahlungsmittel", payments(shop.paymentMethods) || value(null)),
    ),
    card(
      "Social Media",
      ShareNetworkIcon,
      row("Profile", socialProfiles(shop.socialMedia) || value(null)),
    ),
    card(
      "Angebot",
      TagIcon,
      row("Beschreibung (Markdown)", value(shop.description)),
      row(label("brandsOrProducts"), value(shop.brandsOrProducts)),
    ),
    card(
      "Logo",
      ImageIcon,
      row(
        "Eigenes Logo",
        logo
          ? `<img class="archive-logo" src="${escape(logo)}" alt="Eigenes Logo">`
          : value(shop.logo),
      ),
      row("Standardbild", value(shop.ogImage)),
      row("Hintergrundfarbe", value(shop.logoBackgroundColor)),
    ),
    card(
      "Veröffentlichung",
      GlobeIcon,
      pair("Shop-ID", value(shop.id)),
      pair(label("slug"), value(shop.slug)),
      pair(label("visibility"), label(shop.visibility)),
      pair("Gefällt mir", value(shop.likeCount)),
      pair("Erstellt", time(shop.createdAt)),
      pair("Zuletzt geändert", time(shop.updatedAt)),
      pair(
        "Sichtbarkeit geändert",
        shop.visibilityChangedAt ? time(shop.visibilityChangedAt) : value(null),
      ),
      pair("Exportiert", time(exportedAt)),
    ),
  ];
  return [0, 1]
    .map(
      (side) =>
        `<div class="archive-stack">${cards.filter((_, index) => index % 2 === side).join("")}</div>`,
    )
    .join("");
}
