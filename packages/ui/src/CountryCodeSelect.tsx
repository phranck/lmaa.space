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

function focusSearch(input: HTMLInputElement | null) {
  input?.focus({ preventScroll: true });
}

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
  const [query, setQuery] = useState<string | null>(null);
  const touchTrigger = useRef(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listboxId = useId();
  const labelId = useId();
  const filter = query?.trim().toUpperCase();
  const visible = filter
    ? options.filter(
        ({ code, name }) => code.includes(filter) || name.toUpperCase().includes(filter),
      )
    : options;
  const optionValues = visible.map((option) => option.code);
  if (clearLabel && !filter) optionValues.unshift(CLEAR);

  const selectedOption = options.find((option) => option.code === value.toUpperCase());
  const selected = selectedOption?.code ?? (clearLabel && !value ? CLEAR : undefined);
  const current = active || (filter && optionValues.includes(filter) ? filter : optionValues[0]);
  const descendant =
    open && current ? listboxId + "-option-" + optionValues.indexOf(current) : undefined;
  function optionClass(code: string) {
    if (!full) return undefined;
    return code === selected ? "!transition-none !bg-[var(--ds-accent-tint)]" : "!transition-none";
  }
  function setOpen(next: boolean) {
    if (full && next) buttonRef.current?.focus({ preventScroll: true });
    setQuery(next && full && touchTrigger.current ? "" : null);
    touchTrigger.current = false;
    setActive(next ? (selected ?? optionValues[0]) : null);
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    touchTrigger.current = false;
    if (event.key === "Tab") return setOpen(false);
    if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
      event.preventDefault();
      setOpen(true);
      return;
    }
    if (
      !full ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.nativeEvent.isComposing ||
      !/^.$/u.test(event.key) ||
      (!open && event.key === " ")
    )
      return;
    event.preventDefault();
    search((query ?? "") + event.key);
  }

  function search(text: string) {
    setQuery(text);
    // Keep the menu open even when there are no matches. Derive the
    // highlighted code from the new filter until the user navigates.
    setActive("");
  }

  return (
    <div>
      <span id={labelId} className={labelClassName}>
        {label}
      </span>
      <ControlTrigger
        aria-labelledby={labelId}
        activeDescendant={descendant}
        className={
          full
            ? "!flex !min-h-[var(--ds-control-h-field-large)] !transition-none hover:border-[var(--ds-border-hover)]"
            : undefined
        }
        multiline={full}
        controls={listboxId}
        invalid={Boolean(error)}
        onPointerDown={(event) => {
          touchTrigger.current = event.pointerType === "touch";
        }}
        onPointerCancel={() => {
          touchTrigger.current = false;
        }}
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
        activeValue={open ? current : undefined}
        searchField={
          !full
            ? undefined
            : query !== null && (
                <div className="shrink-0 p-2">
                  <input
                    ref={query ? focusSearch : undefined}
                    role="combobox"
                    aria-expanded="true"
                    aria-controls={listboxId}
                    aria-activedescendant={descendant}
                    aria-autocomplete="list"
                    aria-label="Land suchen"
                    placeholder="Land suchen"
                    autoComplete="off"
                    className="w-full rounded-control border border-[var(--ds-border)] bg-[var(--ds-form-control-bg,var(--ds-input-bg))] px-2.5 py-1.5 text-sm text-[var(--ds-text)] focus:outline-none focus:ring-2 focus:ring-[var(--ds-focus-ring)]"
                    value={query}
                    onChange={(event) => search(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Tab") {
                        buttonRef.current?.focus({ preventScroll: true });
                        setOpen(false);
                      }
                    }}
                  />
                  {!visible.length && (
                    <p role="status" className="pt-2 text-sm">
                      Kein Land gefunden.
                    </p>
                  )}
                </div>
              )
        }
        onActiveValueChange={setActive}
        onOpenChange={setOpen}
        onSelect={(code) => onChange(code === CLEAR ? "" : code)}
        open={open}
        optionValues={optionValues}
        selectedValue={selected}
        style={full ? undefined : { width: "min(360px, calc(100vw - 24px))" }}
        triggerRef={buttonRef}
      >
        {clearLabel && !filter && (
          <ListboxOption className={optionClass(CLEAR)} value={CLEAR}>
            {clearLabel}
          </ListboxOption>
        )}
        {open &&
          visible.map((option) => {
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
