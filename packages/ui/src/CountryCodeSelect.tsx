import { CaretDownIcon, CaretUpIcon, CheckIcon } from "@phosphor-icons/react";
import { useId, useRef, useState, type KeyboardEvent } from "react";

import type { CountryCodeOption } from "./CountryCodeOptions.ts";
import { formLabelClass } from "./FormPrimitiveStyles.ts";
import { ControlTrigger, ListboxOption, ListboxPopover } from "./ListboxPrimitives.tsx";

export interface CountryCodeSelectProps {
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<CountryCodeOption>;
  label: string;
  placeholder: string;
  variant?: "compact" | "full";
  labelClassName?: string;
  clearLabel?: string;
  error?: string;
}

const CLEAR = "__clear__";

function CountryLabel({ country }: { country: CountryCodeOption }) {
  return (
    <span className="flex min-w-0 items-center gap-2 whitespace-normal text-[var(--ds-text)]">
      <span aria-hidden="true" className="shrink-0 text-base leading-none">
        {country.flag}
      </span>
      <span className="shrink-0 font-medium">{country.code}</span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{country.name}</span>
    </span>
  );
}

export function CountryCodeSelect({
  value,
  onChange,
  options,
  label,
  placeholder,
  variant = "compact",
  labelClassName = formLabelClass,
  clearLabel,
  error,
}: CountryCodeSelectProps) {
  const full = variant === "full";
  const [active, setActive] = useState<string | null>(null);
  const open = active !== null;
  const search = useRef({ text: "", time: 0 });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();
  const labelId = useId();
  const optionValues = options.map((option) => option.code);
  if (clearLabel) optionValues.unshift(CLEAR);

  const selectedOption = options.find((option) => option.code === value.toUpperCase());
  const selected = selectedOption?.code ?? (clearLabel && !value ? CLEAR : undefined);
  function optionClass(code: string) {
    if (!full) return undefined;
    return code === selected ? "!transition-none !bg-[var(--ds-accent-tint)]" : "!transition-none";
  }
  function setOpen(next: boolean) {
    search.current = { text: "", time: 0 };
    setActive(next ? (selected ?? optionValues[0]) : null);
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === "Tab") return setOpen(false);
    if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (!full || event.ctrlKey || event.metaKey || event.altKey || !/^\p{L}$/u.test(event.key))
      return;
    event.preventDefault();
    const prefix = event.timeStamp - search.current.time < 700 ? search.current.text : "";
    const text = prefix + event.key.toUpperCase();
    search.current = { text, time: event.timeStamp };
    const match =
      options.find((option) => option.code === text) ??
      options.find((option) => option.name.toUpperCase().startsWith(text));
    if (match) setActive(match.code);
  }

  return (
    <div>
      <span id={labelId} className={labelClassName}>
        {label}
      </span>
      <ControlTrigger
        aria-labelledby={labelId}
        activeDescendant={
          active ? listboxId + "-option-" + optionValues.indexOf(active) : undefined
        }
        className={
          full
            ? "!flex !min-h-[var(--ds-control-h-field-large)] !transition-none hover:border-[var(--ds-border-hover)]"
            : undefined
        }
        multiline={full}
        controls={listboxId}
        invalid={Boolean(error)}
        onClick={() => setOpen(!open)}
        onKeyDown={handleKey}
        open={open}
        placeholder={placeholder}
        ref={buttonRef}
        trailingIcon={
          open ? (
            <CaretUpIcon weight="duotone" className="size-4" />
          ) : (
            <CaretDownIcon weight="duotone" className="size-4" />
          )
        }
      >
        {selectedOption && full ? (
          <CountryLabel country={selectedOption} />
        ) : selectedOption ? (
          <span className="flex min-w-0 items-center gap-2 text-[var(--ds-text)]">
            <span className="text-base leading-none">{selectedOption.flag}</span>
            <span className="font-medium truncate">{selectedOption.code}</span>
          </span>
        ) : (
          value || null
        )}
      </ControlTrigger>
      <ListboxPopover
        className="max-h-[360px] overflow-y-auto py-1"
        listboxId={listboxId}
        labelledBy={labelId}
        matchTriggerWidth={full}
        fitViewport={full}
        activeValue={active ?? undefined}
        onActiveValueChange={setActive}
        onOpenChange={setOpen}
        onSelect={(code) => onChange(code === CLEAR ? "" : code)}
        open={open}
        optionValues={optionValues}
        selectedValue={selected}
        style={full ? undefined : { width: "min(360px, calc(100vw - 24px))" }}
        triggerRef={buttonRef}
      >
        {clearLabel && (
          <ListboxOption className={optionClass(CLEAR)} value={CLEAR}>
            {clearLabel}
          </ListboxOption>
        )}
        {open &&
          options.map((option) => {
            const { code, flag, name } = option;
            const checked = code === selected;
            return (
              <ListboxOption
                key={code}
                value={code}
                className={optionClass(code)}
                selected={checked}
                leadingIcon={
                  !full && (
                    <span
                      className={`flex size-4 shrink-0 items-center justify-center rounded border transition-colors ${
                        checked
                          ? "border-[var(--color-primary)] bg-[var(--color-primary)]"
                          : "border-[var(--ds-border-strong)]"
                      }`}
                    >
                      {checked && (
                        <CheckIcon
                          weight="duotone"
                          className="size-2.5 text-[var(--ds-accent-on)]"
                        />
                      )}
                    </span>
                  )
                }
              >
                {full ? (
                  <CountryLabel country={option} />
                ) : (
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <span className="text-base leading-none">{flag}</span>
                    <span className="font-medium text-[var(--ds-text)]">{code}</span>
                    <span className="truncate">{name}</span>
                  </span>
                )}
              </ListboxOption>
            );
          })}
      </ListboxPopover>
      {error && <p className="text-[var(--ds-danger-text)] text-xs mt-1.5">{error}</p>}
    </div>
  );
}
