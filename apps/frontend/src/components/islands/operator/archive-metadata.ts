import {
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
import { createDefaultCountryCodeOptions, PLATFORM_MAP } from "@lmaa/ui";

import { chips, escape, label, paymentSource, row, time, value } from "./archive-format";
import { Choices, regionOptions, paymentOptions } from "./ShopChoices";

const countries = createDefaultCountryCodeOptions("de");
type Shop = ExportSnapshot["shop"];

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

function choices(kind: "regions" | "payments", selected: string[]) {
  const options =
    kind === "regions"
      ? regionOptions
      : paymentOptions.map((option) => {
          const src = paymentSource(option.key);
          return src
            ? { ...option, icon: createElement("img", { src, alt: "", width: 50, height: 33 }) }
            : option;
        });
  return renderToStaticMarkup(
    createElement(Choices, { archiveClass: "archive-" + kind, columns: "", options, selected }),
  );
}

function visual(title: string, html: string) {
  return `<div class="archive-visual"><dt class="choice-status">${title}</dt><dd>${html}</dd></div>`;
}

function card(title: string, mark: Icon, ...fields: string[]) {
  return `<section class="operator-card"><h2 class="operator-header">${icon(mark)}${title}</h2><dl class="operator-body">${fields.join("")}</dl></section>`;
}

function pair(title: string, html: string) {
  return row(title, html, true);
}

export function metadata(
  { shop, exportedAt }: ExportSnapshot,
  logo: string | null,
  description: string,
) {
  const h = shop.headquarters;
  const country = countries.find((c) => c.code === h?.countryCode);
  const cards = [
    card(
      "Shopdaten",
      StorefrontIcon,
      row(label("name"), value(shop.name)),
      pair(label("url"), value(shop.url)),
      pair(label("contactEmail"), value(shop.contactEmail)),
      row(label("categories"), chips(shop.categories.map((c) => c.name)) || value(null)),
    ),
    card(
      "Firmensitz",
      MapPinIcon,
      row(label("street"), value(h?.street)),
      pair(label("postalCode"), value(h?.postalCode)),
      pair(label("city"), value(h?.city)),
      pair(label("state"), value(h?.state)),
      pair(
        label("countryCode"),
        value(
          country
            ? [country.flag, country.code, country.name].join(" ")
            : h?.countryCode && countryName(h.countryCode),
        ),
      ),
      pair(label("latitude"), value(h?.latitude)),
      pair(label("longitude"), value(h?.longitude)),
    ),
    card(
      "Versandregionen",
      TruckIcon,
      visual("Versandziele", choices("regions", shop.region)),
      row(label("shipping"), value(shop.shipping)),
      shop.pickup ? row(label("pickup"), value(shop.pickup)) : "",
    ),
    card(
      "Zahlungsarten",
      CreditCardIcon,
      visual("Zahlungsmittel", choices("payments", shop.paymentMethods)),
    ),
    card(
      "Social Media",
      ShareNetworkIcon,
      row("Profile", socialProfiles(shop.socialMedia) || value(null)),
    ),
    card(
      "Angebot",
      TagIcon,
      row("Beschreibung", description || value(null)),
      row(label("brandsOrProducts"), value(shop.brandsOrProducts)),
    ),
    card(
      "Logo",
      ImageIcon,
      visual(
        "Shoplogo",
        logo ? `<img class="archive-logo" src="${escape(logo)}" alt="Shoplogo">` : value(null),
      ),
    ),
    card(
      "Veröffentlichung",
      GlobeIcon,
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
