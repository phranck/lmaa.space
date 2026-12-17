import { ClockCounterClockwiseIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { createPortal } from "react-dom";

import { formatDateTime } from "@lmaa/shared";
import { PLATFORM_MAP } from "@lmaa/ui";

import { DashboardButton } from "@/components/ui/DashboardButton.tsx";
import { OverlayCard } from "@/components/ui/OverlayCard.tsx";
import { useI18n } from "@/context/I18nContext.tsx";
import { api } from "@/lib/api.ts";

import { historyLabels } from "./history-labels.ts";
import { operatorPath } from "./hooks/useShopOperator.ts";

type Save = {
  id: number;
  actor: "operator" | "editorial";
  createdAt: string;
  changes: Record<string, { before: unknown; after: unknown }>;
};
type Props = { id: number; categories: { id: number; name: string }[] };
const labels: Record<string, string> = {
  name: "Shopname",
  url: "Webadresse",
  contactEmail: "Kontaktadresse",
  categories: "Kategorien",
  categoryIds: "Kategorien",
  headquarters: "Firmensitz",
  region: "Liefergebiete",
  pickup: "Abholung",
  logoBackgroundColor: "Logo-Hintergrundfarbe",
  shipping: "Versandhinweis",
  paymentMethods: "Zahlungsarten",
  socialMedia: "Soziale Medien",
  description: "Beschreibung",
  brandsOrProducts: "Marken und Produkte",
  logo: "Logo",
  street: "Straße",
  postalCode: "PLZ",
  city: "Ort",
  state: "Bundesland",
  countryCode: "Land",
};
function display(field: string, value: unknown, categories: Props["categories"]): string {
  if (value == null || value === "") return "–";
  if (Array.isArray(value))
    return value.map((item) => display(field, item, categories)).join(", ") || "–";
  if (field === "categories" || field === "categoryIds") {
    if (typeof value === "object" && "name" in value) return String(value.name);
    return (
      categories.find((item) => item.id === Number(value))?.name ?? "Kategorie " + Number(value)
    );
  }
  if (typeof value === "object")
    return (
      Object.entries(value)
        .filter(([, v]) => v != null)
        .map(([key, v]) => (labels[key] ?? key) + " · " + display(key, v, categories))
        .join("\n") || "–"
    );
  return typeof value === "string" ? value : JSON.stringify(value);
}

function historyValue(field: string, value: unknown, categories: Props["categories"]) {
  if (field !== "socialMedia" || !Array.isArray(value) || !value.length) {
    return display(field, value, categories);
  }
  return (
    <ul className="mt-1 divide-y divide-[var(--ds-border)]">
      {value.map((profile, index) => (
        <li
          key={index}
          className="grid grid-cols-[7em_minmax(0,1fr)] gap-2 py-1.5 [overflow-wrap:anywhere]"
        >
          {typeof profile?.platform === "string" && typeof profile.url === "string" ? (
            <>
              <span className="font-medium">
                {PLATFORM_MAP.get(profile.platform)?.label ?? profile.platform}
              </span>
              <span>{profile.url}</span>
            </>
          ) : (
            <span className="col-span-2">{display(field, profile, categories)}</span>
          )}
        </li>
      ))}
    </ul>
  );
}

export function OperatorChanges({
  changes,
  categories,
}: {
  changes: Save["changes"];
  categories: Props["categories"];
}) {
  return (
    <>
      {Object.entries(changes).map(([field, { before, after }]) => (
        <div key={field} className="mt-2 border-t border-[var(--ds-border)] pt-2">
          <strong>{labels[field] ?? field}</strong>
          {field === "logo" ? (
            <p>{after ? (before ? "Logo ersetzt" : "Logo hinzugefügt") : "Logo entfernt"}</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 whitespace-pre-wrap break-words">
              <div className="min-w-0">
                <span className="block text-[var(--ds-text-muted)]">Vorher</span>
                {historyValue(field, before, categories)}
              </div>
              <div className="min-w-0">
                <span className="block text-[var(--ds-text-muted)]">Nachher</span>
                {historyValue(field, after, categories)}
              </div>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

export function OperatorHistory({ id, categories }: Props) {
  const { locale } = useI18n();
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const history = useQuery({
    queryKey: ["operator-history", id],
    queryFn: () => api.get<Save[]>(operatorPath(id) + "/history"),
    enabled: !!trigger,
    retry: false,
    staleTime: 0,
    gcTime: 0,
  });
  function close() {
    setTrigger(null);
    trigger?.focus();
  }
  const messages = historyLabels[locale];
  const title = messages.title;
  return (
    <>
      <DashboardButton
        leadingIcon={<ClockCounterClockwiseIcon className="size-3.5" weight="duotone" />}
        onClick={(event) => setTrigger(event.currentTarget)}
      >
        Historie
      </DashboardButton>
      {trigger &&
        createPortal(
          <OverlayCard
            open
            onClose={close}
            aria-label={title}
            style={{ maxHeight: "90vh" }}
            size={{ storageKey: "shops:operator-history", defaultWidth: 740, defaultHeight: 520 }}
          >
            <OverlayCard.Header>
              <h2 className="text-base font-semibold">{title}</h2>
            </OverlayCard.Header>
            <OverlayCard.Body className="space-y-5 text-sm">
              {history.isFetching ? (
                <p role="status">Historie wird geladen …</p>
              ) : history.isError ? (
                <p role="alert">Historie konnte nicht geladen werden.</p>
              ) : !history.data?.length ? (
                <p>Noch keine Änderungen.</p>
              ) : (
                history.data.map((save) => (
                  <section key={save.id}>
                    <h3 className="font-semibold">
                      {save.actor === "editorial" ? messages["editorial-edit"] : messages.edit} ·{" "}
                      <time dateTime={save.createdAt}>
                        {formatDateTime(save.createdAt, locale)}
                      </time>
                    </h3>
                    <OperatorChanges changes={save.changes} categories={categories} />
                  </section>
                ))
              )}
            </OverlayCard.Body>
            <OverlayCard.Footer className="flex justify-end">
              <DashboardButton onClick={close}>Schließen</DashboardButton>
            </OverlayCard.Footer>
          </OverlayCard>,
          document.body,
        )}
    </>
  );
}
