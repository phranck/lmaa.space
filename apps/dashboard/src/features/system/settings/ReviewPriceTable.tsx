import { useMemo } from "react";

import type { ReviewModelOption, ReviewPriceLine } from "@lmaa/shared";

import { type ColumnDef, DataTable } from "@/components/ui/Table.tsx";
import { useI18n } from "@/context/I18nContext.tsx";

import styles from "./ReviewPriceTable.module.css";

const labels = {
  de: {
    title: "Batch-Preise",
    item: "Posten",
    input: "Eingabe",
    output: "Ausgabe",
    read: "Cache lesen",
    write1h: "Cache schreiben (1 h)",
    write5m: "Cache schreiben (5 min)",
    search: "Websuche",
    rate: "Tarif",
    quantity: "Menge",
    cost: "Kosten",
    total: "Kosten der Beispielprüfung",
    units:
      "Tarife je Million Token bzw. je Websuche. Das Beispiel verwendet für alle Modelle dieselben Mengen.",
    effort: "Mehr Denktiefe kann den Tokenverbrauch erhöhen. Der Tarif bleibt gleich.",
    unavailable: "Für dieses Modell sind momentan keine Preise verfügbar.",
  },
  en: {
    title: "Batch prices",
    item: "Item",
    input: "Input",
    output: "Output",
    read: "Cache read",
    write1h: "Cache write (1 hr)",
    write5m: "Cache write (5 min)",
    search: "Web search",
    rate: "Rate",
    quantity: "Quantity",
    cost: "Cost",
    total: "Example review cost",
    units:
      "Rates per million tokens or per web search. The example uses the same quantities for every model.",
    effort: "Higher reasoning effort can increase token usage. The rates stay the same.",
    unavailable: "Prices are currently unavailable for this model.",
  },
};

const numberColumn = "w-[21%] !px-2 text-right tabular-nums whitespace-nowrap";

/** Reprice the example as soon as the draft changes, before any setting is saved. */
export function ReviewPriceTable({ model }: { model?: ReviewModelOption }) {
  const { locale, formatNumber } = useI18n();
  const t = labels[locale];
  const currency = model?.pricing?.currency;
  const money = useMemo(
    () =>
      currency
        ? new Intl.NumberFormat(locale, {
            style: "currency",
            currency,
            minimumFractionDigits: 2,
            maximumFractionDigits: 6,
          })
        : null,
    [currency, locale],
  );
  if (!model?.pricing || !money) {
    return <output className="text-sm text-[var(--ds-text-muted)]">{t.unavailable}</output>;
  }
  const { pricing } = model;
  const columns: ColumnDef<ReviewPriceLine>[] = [
    { id: "item", header: t.item, cell: (line) => t[line.item], className: "!px-2" },
    {
      id: "rate",
      header: t.rate,
      cell: (line) => (
        <>
          <span className={styles.detail}>{t.rate} </span>
          {money.format(line.rate)}
        </>
      ),
      className: numberColumn,
    },
    {
      id: "quantity",
      header: t.quantity,
      cell: (line) => (
        <>
          <span className={styles.detail}>{t.quantity} </span>
          {formatNumber(line.quantity)}
        </>
      ),
      className: numberColumn,
    },
    {
      id: "cost",
      header: t.cost,
      cell: (line) => money.format(line.cost),
      className: numberColumn,
    },
  ];

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <output className="text-sm font-medium text-[var(--ds-text)]" htmlFor="review-model">
        {t.title} · {model.displayName} ({pricing.currency})
        <span className="sr-only">
          {" "}
          · {t.total} {money.format(pricing.total)}
        </span>
      </output>
      <p className="text-xs text-[var(--ds-text-muted)]">{t.units}</p>
      <div
        className={`${styles.prices} overflow-hidden rounded-lg border border-[var(--ds-border)]`}
      >
        <DataTable
          data={pricing.lines}
          columns={columns}
          getRowKey={(line) => line.item}
          footerLead={{
            columnCount: 3,
            node: <span className="font-medium">{t.total}</span>,
          }}
          footerRows={[
            {
              id: "total",
              cells: { cost: <strong>{money.format(pricing.total)}</strong> },
            },
          ]}
        />
      </div>
      {model.efforts.length > 0 && (
        <p className="text-xs text-[var(--ds-text-muted)]">{t.effort}</p>
      )}
    </div>
  );
}
