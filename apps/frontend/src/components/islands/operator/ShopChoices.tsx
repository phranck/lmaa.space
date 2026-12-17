import { CheckCircleIcon } from "@phosphor-icons/react";
import type { ReactNode } from "react";

import { PAYMENT_METHODS } from "@lmaa/ui";
import { createDefaultRegionOptions } from "@lmaa/ui/region-select";

export const regionOptions = createDefaultRegionOptions().map((r) => ({
  key: r.code,
  label: r.name,
  icon: r.flag,
}));
export const paymentOptions = PAYMENT_METHODS.map(({ key, labels, icon: PaymentIcon }) => ({
  key,
  label: key === "sepa" ? "SEPA" : labels.de,
  icon: <PaymentIcon size={key === "bank_transfer" ? 42 : 50} aria-hidden />,
}));
export function Choices<T extends string>({
  columns,
  options,
  selected,
  onChange,
  archiveClass,
}: {
  columns: string;
  options: { key: T; label: string; icon: ReactNode }[];
  selected: T[];
  onChange?: (value: T[]) => void;
  archiveClass?: string;
}) {
  const Grid = archiveClass ? "ul" : "div";
  return (
    <Grid className={archiveClass ?? `grid gap-3 ${columns}`}>
      {options.map(({ key, label, icon }) => {
        const active = selected.includes(key);
        return (
          <ChoiceTile
            key={key}
            active={active}
            onClick={
              onChange
                ? () =>
                    onChange(active ? selected.filter((item) => item !== key) : [...selected, key])
                : undefined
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
          </ChoiceTile>
        );
      })}
    </Grid>
  );
}

function ChoiceTile({
  active,
  children,
  onClick,
}: {
  active: boolean;
  children: ReactNode;
  onClick?: () => void;
}) {
  if (!onClick)
    return (
      <li data-selected={active}>
        <span className="choice-status">{active ? "Ausgewählt" : "Nicht ausgewählt"}</span>
        {children}
      </li>
    );
  return (
    <button
      type="button"
      aria-pressed={active}
      className={`group relative flex min-w-0 flex-col items-center justify-start gap-1 rounded-control border p-2 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ds-text)] ${
        active
          ? "border-[var(--ds-accent-text)] ring-inset ring-2 ring-[var(--ds-accent-text)] bg-[var(--ds-accent-tint)] text-[var(--ds-accent-text)] font-semibold [&_img]:!filter-none"
          : "border-[var(--ds-border)] bg-[var(--ds-input-bg)] hover:border-[var(--ds-accent-text)]"
      }`}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
