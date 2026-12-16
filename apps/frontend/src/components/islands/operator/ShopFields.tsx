import {
  CheckCircleIcon,
  CreditCardIcon,
  ImageIcon,
  MapPinIcon,
  ShareNetworkIcon,
  StorefrontIcon,
  TagIcon,
  TruckIcon,
  type Icon,
} from "@phosphor-icons/react";
import { useId, type ComponentProps, type ReactNode } from "react";

import {
  CountryCodeSelect,
  DashboardSection,
  MarkdownEditor,
  PAYMENT_METHODS,
  SocialMediaEditor,
  createDefaultCountryCodeOptions,
  getSocialMediaEditorMessages,
} from "@lmaa/ui";
import { MultiSelect } from "@lmaa/ui/multi-select";
import { createDefaultRegionOptions } from "@lmaa/ui/region-select";

import { buttonBaseClass, inputClass, labelClass } from "@/lib/form-styles";

import type { Draft } from "./editor";

export type CategoryOption = { id: number; name: string };
const fieldLabel = labelClass + " operator-label";
const fieldLayout = "grid min-w-0 grid-cols-1";
const fieldPair = "grid grid-cols-1 gap-4 @[21rem]:grid-cols-2";
const regions = createDefaultRegionOptions();
const countries = createDefaultCountryCodeOptions("de");
const messages = {
  selectAll: "Alle auswählen",
  clearAllAriaLabel: "Alle entfernen",
  clearSelectionAriaLabel: "Auswahl entfernen",
  moreSelected: (n: number) => "+" + n,
  searchPlaceholder: "Kategorien suchen",
};

export function Field({ label, ...props }: ComponentProps<"input"> & { label: string }) {
  return (
    <label className={fieldLayout}>
      <span className={fieldLabel}>{label}</span>
      <input className={inputClass} {...props} />
    </label>
  );
}
function Group({
  title,
  icon: SectionIcon,
  children,
}: {
  title: string;
  icon: Icon;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section
      aria-labelledby={titleId}
      className="min-w-0 [--ds-section-body-bg:var(--ds-surface)] [--ds-section-header-bg:var(--ds-bg-elevated)]"
    >
      <DashboardSection className="operator-card">
        <DashboardSection.Header
          className="operator-header"
          icon={<SectionIcon aria-hidden weight="duotone" className="size-5" />}
          title={
            <span id={titleId} role="heading" aria-level={2}>
              {title}
            </span>
          }
        />
        <DashboardSection.Body className="operator-body @container !gap-4">
          {children}
        </DashboardSection.Body>
      </DashboardSection>
    </section>
  );
}

function Choices<T extends string>({
  columns,
  options,
  selected,
  onChange,
}: {
  columns: string;
  options: { key: T; label: string; icon: ReactNode }[];
  selected: T[];
  onChange: (value: T[]) => void;
}) {
  return (
    <div className={`grid gap-3 ${columns}`}>
      {options.map(({ key, label, icon }) => {
        const active = selected.includes(key);
        return (
          <button
            key={key}
            type="button"
            aria-pressed={active}
            className={`group relative flex min-w-0 flex-col items-center justify-start gap-1 rounded-control border p-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ds-text)] ${
              active
                ? "border-[var(--ds-accent-text)] ring-inset ring-2 ring-[var(--ds-accent-text)] bg-[var(--ds-accent-tint)] text-[var(--ds-accent-text)] font-semibold [&_img]:!filter-none"
                : "border-[var(--ds-border)] bg-[var(--ds-input-bg)] hover:border-[var(--ds-accent-text)]"
            }`}
            onClick={() =>
              onChange(active ? selected.filter((item) => item !== key) : [...selected, key])
            }
          >
            <span
              aria-hidden="true"
              className="flex h-9 items-center justify-center text-3xl leading-none"
            >
              {icon}
            </span>
            <span>{label}</span>
            {active && (
              <CheckCircleIcon
                aria-hidden
                weight="fill"
                className="absolute right-1 top-1 size-4"
              />
            )}
          </button>
        );
      })}
    </div>
  );
}

interface Props {
  value: Draft;
  revision: string;
  categories: CategoryOption[];
  fallback?: string | null;
  preview: string | null;
  previewLogo: () => void;
  update: (patch: Partial<Draft>) => void;
  upload: (file: File) => void;
}
export function ShopFields({
  value,
  revision,
  categories,
  fallback,
  preview,
  previewLogo,
  update,
  upload,
}: Props) {
  const descriptionLabel = useId();
  const descriptionHelp = useId();
  const h = value.headquarters;
  const image = preview ?? value.logo ?? fallback;
  const address = (
    key: Exclude<keyof typeof h, "countryCode">,
    label: string,
    maxLength: number,
  ) => (
    <Field
      label={label}
      maxLength={maxLength}
      value={h[key]}
      onChange={(event) => update({ headquarters: { ...h, [key]: event.target.value } })}
    />
  );
  return (
    <>
      <Group title="Shopdaten" icon={StorefrontIcon}>
        <Field
          label="Shopname"
          required
          maxLength={200}
          value={value.name}
          onChange={(e) => update({ name: e.target.value })}
        />
        <div className={fieldPair}>
          <Field
            label="Shop-URL"
            type="url"
            required
            maxLength={2048}
            value={value.url}
            onChange={(e) => update({ url: e.target.value })}
          />
          <Field
            label="Kontakt-E-Mail"
            type="email"
            required
            maxLength={200}
            value={value.contactEmail}
            onChange={(e) => update({ contactEmail: e.target.value })}
          />
        </div>
        <div>
          <p className={fieldLabel}>Kategorien</p>
          <MultiSelect
            className="!flex"
            options={categories.map((c) => ({ value: String(c.id), label: c.name }))}
            value={value.categoryIds.map(String)}
            onValueChange={(ids) => update({ categoryIds: ids.map(Number) })}
            messages={messages}
            placeholder="Kategorien wählen"
          />
        </div>
      </Group>
      <Group title="Firmensitz" icon={MapPinIcon}>
        {address("street", "Straße und Hausnummer", 200)}
        <div className={fieldPair}>
          {address("postalCode", "Postleitzahl", 32)}
          {address("city", "Ort", 120)}
          {address("state", "Bundesland (optional)", 120)}
          <CountryCodeSelect
            label="Land"
            labelClassName={fieldLabel}
            placeholder="Land wählen"
            clearLabel="Keine Auswahl"
            variant="full"
            options={countries}
            value={h.countryCode}
            onChange={(countryCode) => update({ headquarters: { ...h, countryCode } })}
          />
        </div>
      </Group>
      <Group title="Versandregionen" icon={TruckIcon}>
        <Choices
          columns="grid-cols-2 @[16rem]:grid-cols-3 @[26rem]:grid-cols-5"
          options={regions.map((r) => ({ key: r.code, label: r.name, icon: r.flag }))}
          selected={value.region}
          onChange={(region) => update({ region })}
        />
        <Field
          label="Versandhinweis"
          maxLength={2000}
          value={value.shipping}
          onChange={(e) => update({ shipping: e.target.value })}
        />
      </Group>
      <Group title="Zahlungsarten" icon={CreditCardIcon}>
        <Choices
          columns="grid-cols-[repeat(auto-fit,minmax(min(100%,5.75rem),1fr))]"
          options={PAYMENT_METHODS.map(({ key, labels, icon: PaymentIcon }) => ({
            key,
            label: key === "sepa" ? "SEPA" : labels.de,
            icon: <PaymentIcon size={key === "bank_transfer" ? 42 : 50} aria-hidden />,
          }))}
          selected={value.paymentMethods}
          onChange={(paymentMethods) => update({ paymentMethods })}
        />
      </Group>
      <Group title="Social Media" icon={ShareNetworkIcon}>
        <SocialMediaEditor
          key={revision}
          value={value.socialMedia}
          onChange={(socialMedia) => update({ socialMedia })}
          messages={getSocialMediaEditorMessages("de")}
          maxEntries={50}
          maxUrlLength={2048}
        />
      </Group>
      <Group title="Angebot" icon={TagIcon}>
        <div className={fieldLayout}>
          <span id={descriptionLabel} className={fieldLabel}>
            Beschreibung (Markdown)
          </span>
          <MarkdownEditor
            mode="shop-description"
            labelledBy={descriptionLabel}
            describedBy={descriptionHelp}
            rows={7}
            maxLength={5000}
            className="w-full min-w-0"
            value={value.description}
            onChange={(description) => update({ description })}
          />
          <p
            id={descriptionHelp}
            className="mt-1 text-xs leading-relaxed text-[var(--ds-text-muted)]"
          >
            **fett**, _kursiv_, ++unterstrichen++. Listen mit „- “ oder „1. “ beginnen. Keine Links,
            Bilder, Tabellen oder HTML.
          </p>
        </div>
        <label className={fieldLayout}>
          <span className={fieldLabel}>Marken oder Produkte (ein Eintrag pro Zeile)</span>
          <textarea
            rows={4}
            className={inputClass + " !h-auto py-2"}
            value={value.brandsOrProducts}
            onChange={(e) => update({ brandsOrProducts: e.target.value })}
          />
        </label>
      </Group>
      <Group title="Logo" icon={ImageIcon}>
        <div className="flex flex-wrap items-start gap-4">
          {image && (image.startsWith("data:image/") || !value.logo) && (
            <img
              src={image}
              alt={
                preview ? "Logo-Vorschau" : value.logo ? "Eigenes Logo" : "Standardbild des Shops"
              }
              referrerPolicy="no-referrer"
              className="block shrink-0 w-auto h-auto max-w-24 max-h-24 rounded-control"
            />
          )}
          <div className="grid min-w-0 grow basis-[19rem] grid-cols-1 gap-4">
            <Field
              label="Direkte HTTPS-Bildadresse"
              type="url"
              maxLength={2048}
              value={value.logo?.startsWith("data:") ? "" : (value.logo ?? "")}
              onChange={(e) => update({ logo: e.target.value || null })}
            />
            {value.logo && !value.logo.startsWith("data:") && !preview && (
              <button type="button" className={buttonBaseClass} onClick={previewLogo}>
                Logo-Vorschau laden
              </button>
            )}
            <Field
              label="Oder Bild hochladen (bis 5 MiB und 16 Megapixel)"
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (file) upload(file);
              }}
            />
            {value.logo && (
              <button
                className={buttonBaseClass}
                type="button"
                onClick={() => update({ logo: null })}
              >
                Logo entfernen und Standardbild verwenden
              </button>
            )}
          </div>
        </div>
      </Group>
    </>
  );
}
