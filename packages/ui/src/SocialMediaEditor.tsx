import {
  ArrowSquareOutIcon,
  GlobeIcon,
  MinusCircleIcon,
  PlusCircleIcon,
} from "@phosphor-icons/react";
import { useEffect, useReducer, useRef, useState } from "react";

import {
  detectProfilePlatform,
  isFediverseHandle,
  normalizeSocialMediaValue,
  type SocialMediaLinks,
  type SocialPlatformKey,
} from "@lmaa/shared";

import { MenuItemPrimitive, MenuPrimitive } from "./MenuPrimitives";
import { PLATFORMS, PLATFORM_MAP } from "./social-media-platforms";

const ICON_SIZE = 22;

interface Entry {
  id: string;
  /** Empty until a platform is chosen or recognised from the address. */
  platform: SocialPlatformKey | "";
  url: string;
}

/**
 * Localizable UI copy contract for the social media editor.
 */
export interface SocialMediaEditorMessages {
  urlPlaceholder: string;
  addAriaLabel: string;
  removeAriaLabel: string;
  openAriaLabel: string;
  selectPlatformAriaLabel: string;
  invalidUrlMessage: (platformLabel: string) => string;
}

const MESSAGES: Record<"de" | "en", SocialMediaEditorMessages> = {
  de: {
    urlPlaceholder: "URL einfügen",
    addAriaLabel: "Link hinzufügen",
    removeAriaLabel: "Link entfernen",
    openAriaLabel: "Link öffnen",
    selectPlatformAriaLabel: "Plattform wählen",
    invalidUrlMessage: (platformLabel) => `Ungültige ${platformLabel}-URL.`,
  },
  en: {
    urlPlaceholder: "Paste URL",
    addAriaLabel: "Add link",
    removeAriaLabel: "Remove link",
    openAriaLabel: "Open link",
    selectPlatformAriaLabel: "Select platform",
    invalidUrlMessage: (platformLabel) => `Invalid ${platformLabel} URL.`,
  },
};

export function getSocialMediaEditorMessages(locale: "de" | "en"): SocialMediaEditorMessages {
  return MESSAGES[locale];
}

/**
 * Props for the social media key-value editor component.
 */
export interface SocialMediaEditorProps {
  value: SocialMediaLinks;
  onChange: (value: SocialMediaLinks) => void;
  messages: SocialMediaEditorMessages;
  blurOnPaste?: boolean;
  maxEntries?: number;
  maxUrlLength?: number;
  /**
   * A site's own mark against the address it belongs to, as inline data.
   *
   * The same marks the site itself will show, so what stands beside an address
   * here is what a reader will see. Absent for an address whose site has none,
   * and the globe stands for it.
   */
  favicons?: Record<string, string>;
}

function getEntryError(entry: Entry, messages: SocialMediaEditorMessages): string | null {
  if (!entry.platform || !entry.url.trim()) return null;
  if (normalizeSocialMediaValue(entry.platform, entry.url)) return null;
  const platformLabel = PLATFORM_MAP.get(entry.platform)?.label ?? entry.platform;
  return messages.invalidUrlMessage(platformLabel);
}

let nextEntryId = 0;
function genId(): string {
  return `sme-${++nextEntryId}`;
}

function linksToEntries(links: SocialMediaLinks): Entry[] {
  const entries: Entry[] = links.map((link) => ({ id: genId(), ...link }));
  if (entries.length === 0) entries.push({ id: genId(), platform: "", url: "" });
  return entries;
}

function entriesToLinks(entries: Entry[]): SocialMediaLinks {
  const links: SocialMediaLinks = [];
  for (const entry of entries) {
    if (entry.platform && entry.url) links.push({ platform: entry.platform, url: entry.url });
  }
  return links;
}

function getOpenUrl(entry: Entry): string | null {
  const trimmed = entry.url.trim();
  if (!trimmed) return null;
  const normalized = entry.platform ? normalizeSocialMediaValue(entry.platform, trimmed) : null;
  if (!normalized) return null;
  try {
    const url = new URL(normalized);
    const isWebUrl = url.protocol === "http:" || url.protocol === "https:";
    return isWebUrl && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Editor for the list of addresses where somebody can be found.
 *
 * Each row shows the platform recognised from the address, the address itself,
 * and a button to remove the row. Clicking the icon opens the list of platforms
 * so the recognised one can be overruled.
 *
 * A platform may appear on more than one row, because somebody may have two
 * websites or two accounts on the same network. The rows keep the order they
 * were entered in, and that order is what the site shows.
 */
export function SocialMediaEditor({
  value,
  onChange,
  messages,
  blurOnPaste = false,
  maxEntries,
  maxUrlLength,
  favicons,
}: SocialMediaEditorProps) {
  const [entryState, replaceEntryState] = useReducer(
    (
      _current: { entries: Entry[]; lastEmitted: string },
      next: { entries: Entry[]; lastEmitted: string },
    ) => next,
    value,
    (initialValue) => ({
      entries: linksToEntries(initialValue),
      lastEmitted: JSON.stringify(initialValue),
    }),
  );
  const { entries } = entryState;
  const [openDropdownId, setOpenDropdownId] = useState<string | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRefs = useRef<Map<string, HTMLInputElement> | null>(null);
  inputRefs.current ??= new Map();

  useEffect(() => {
    const serialized = JSON.stringify(value);
    if (serialized !== entryState.lastEmitted) {
      replaceEntryState({ entries: linksToEntries(value), lastEmitted: serialized });
    }
  }, [value, entryState.lastEmitted]);

  function emit(next: Entry[]) {
    const links = entriesToLinks(next);
    replaceEntryState({ entries: next, lastEmitted: JSON.stringify(links) });
    onChange(links);
  }

  function addEntry() {
    const nextEntry: Entry = { id: genId(), platform: "", url: "" };
    emit([...entries, nextEntry]);
    requestAnimationFrame(() => inputRefs.current?.get(nextEntry.id)?.focus());
  }

  function removeEntry(id: string) {
    if (openDropdownId === id) setOpenDropdownId(null);
    emit(entries.filter((e) => e.id !== id));
  }

  function selectPlatform(id: string, platform: SocialPlatformKey) {
    emit(entries.map((e) => (e.id === id ? { ...e, platform } : e)));
  }

  function updateUrl(id: string, url: string) {
    // Sorted the way the rest of the codebase sorts an address, so a fediverse
    // handle such as `@kim@chaos.social` is recognised here too. Reading it as
    // a URL cannot work: the instance is somebody's own domain, so no table
    // holds it, and the `@kim@` in front parses as userinfo.
    const detected = detectProfilePlatform(url);
    const entry = entries.find((e) => e.id === id);
    if (!entry) return;

    // A bare handle is answered as Mastodon because that is the common case,
    // but a Pixelfed and a Friendica handle are written identically. So it
    // fills an empty choice and never overrules one somebody made by hand.
    const overrulesChoice = detected !== null && !isFediverseHandle(url);

    // Auto-detect platform, but only if user hasn't manually overridden
    // or if the current platform is empty/website (generic fallback)
    const shouldAutoDetect = !entry.platform || entry.platform === "website" || overrulesChoice;
    const platform = shouldAutoDetect
      ? (detected ?? (url.trim() ? "website" : ""))
      : entry.platform;

    emit(entries.map((e) => (e.id === id ? { ...e, url, platform } : e)));
  }

  function normalizeUrl(id: string) {
    const entry = entries.find((e) => e.id === id);
    if (!entry?.platform || !entry.url) return;
    const normalized = normalizeSocialMediaValue(entry.platform, entry.url);
    if (normalized && normalized !== entry.url) {
      emit(entries.map((e) => (e.id === id ? { ...e, url: normalized } : e)));
    }
  }

  function handlePaste(event: React.ClipboardEvent<HTMLInputElement>) {
    if (!blurOnPaste) return;
    const pastedText = event.clipboardData.getData("text").trim();
    if (!pastedText) return;
    const input = event.currentTarget;
    requestAnimationFrame(() => {
      input.blur();
    });
  }

  const openEntryPlatform = entries.find((entry) => entry.id === openDropdownId)?.platform;

  const btnClass =
    "shrink-0 flex items-center justify-center w-9 border border-[var(--ds-border)] rounded-control transition-colors";

  const dropdown = openDropdownId && (
    <MenuPrimitive
      open
      triggerRef={triggerRef}
      aria-label={messages.selectPlatformAriaLabel}
      onOpenChange={(open) => {
        if (!open) setOpenDropdownId(null);
      }}
      className="w-48 max-h-60 overflow-y-auto !bg-[var(--ds-input-bg)] shadow-lg"
    >
      {PLATFORMS.map((platform) => (
        <MenuItemPrimitive
          key={platform.key}
          leadingIcon={<platform.icon size={ICON_SIZE} />}
          className={
            openEntryPlatform === platform.key
              ? "font-semibold bg-[var(--ds-accent-tint)]"
              : "text-[var(--ds-text-muted)]"
          }
          onSelect={() => selectPlatform(openDropdownId, platform.key)}
        >
          {platform.label}
        </MenuItemPrimitive>
      ))}
    </MenuPrimitive>
  );

  return (
    <div className="flex flex-col gap-2">
      {entries.map((entry) => {
        const def = PLATFORM_MAP.get(entry.platform);
        const Icon = def?.icon ?? GlobeIcon;
        // A site's own mark tells two websites apart, which two globes do not.
        const favicon = entry.platform === "website" ? favicons?.[entry.url] : undefined;
        const entryError = getEntryError(entry, messages);
        const openUrl = getOpenUrl(entry);

        return (
          <div key={entry.id} className="flex flex-col gap-1">
            <div className="flex gap-2">
              {/* Platform icon (click to override) + URL input */}
              <div
                className={`flex min-w-0 flex-1 border rounded-control bg-[var(--ds-form-control-bg,var(--ds-input-bg))] transition-colors focus-within:ring-2 ${
                  entryError
                    ? "border-red-400 focus-within:ring-red-400/40"
                    : "border-[var(--ds-border)] focus-within:ring-[var(--ds-focus-ring)]"
                }`}
              >
                <button
                  type="button"
                  onClick={(event) => {
                    triggerRef.current = event.currentTarget;
                    setOpenDropdownId(openDropdownId === entry.id ? null : entry.id);
                  }}
                  title={def?.label ?? messages.selectPlatformAriaLabel}
                  aria-haspopup="menu"
                  aria-expanded={openDropdownId === entry.id}
                  aria-label={messages.selectPlatformAriaLabel}
                  className="shrink-0 w-10 flex items-center justify-center border-r border-[var(--ds-border)] text-[var(--ds-text-muted)] hover:bg-[var(--ds-form-control-bg,var(--ds-bg-elevated))] transition-colors"
                >
                  {favicon ? (
                    <img
                      src={favicon}
                      alt=""
                      width={ICON_SIZE}
                      height={ICON_SIZE}
                      className="rounded-[2px] object-contain"
                      style={{ width: ICON_SIZE, height: ICON_SIZE }}
                    />
                  ) : (
                    <Icon size={ICON_SIZE} />
                  )}
                </button>

                <input
                  aria-label={messages.urlPlaceholder}
                  ref={(el) => {
                    if (el) inputRefs.current?.set(entry.id, el);
                    else inputRefs.current?.delete(entry.id);
                  }}
                  type="text"
                  value={entry.url}
                  maxLength={maxUrlLength}
                  aria-invalid={Boolean(entryError)}
                  aria-describedby={entryError ? entry.id + "-error" : undefined}
                  onChange={(e) => updateUrl(entry.id, e.target.value)}
                  onPaste={handlePaste}
                  onBlur={() => normalizeUrl(entry.id)}
                  placeholder={messages.urlPlaceholder}
                  className="min-w-0 flex-1 px-3 py-1.5 text-sm bg-transparent text-[var(--ds-text)] placeholder:text-[var(--ds-text-subtle)] focus:outline-none"
                />
              </div>

              {/* Remove entry */}
              <button
                type="button"
                onClick={() => removeEntry(entry.id)}
                aria-label={messages.removeAriaLabel}
                className={`${btnClass} text-[var(--ds-text-muted)] hover:border-red-400 hover:text-red-500`}
              >
                <MinusCircleIcon weight="duotone" size={ICON_SIZE} />
              </button>

              {/* Add entry */}
              <button
                type="button"
                disabled={maxEntries !== undefined && entries.length >= maxEntries}
                onClick={addEntry}
                aria-label={messages.addAriaLabel}
                title={messages.addAriaLabel}
                className={`${btnClass} text-[var(--ds-text-muted)] hover:border-[var(--ds-border-strong)] hover:text-[var(--ds-text)]`}
              >
                <PlusCircleIcon weight="duotone" size={ICON_SIZE} />
              </button>

              {/* Open URL */}
              <button
                type="button"
                onClick={() => {
                  if (!openUrl) return;
                  window.open(openUrl, "_blank", "noopener,noreferrer");
                }}
                aria-label={messages.openAriaLabel}
                title={messages.openAriaLabel}
                disabled={!openUrl}
                className={`${btnClass} ${
                  openUrl
                    ? "text-[var(--ds-text-muted)] hover:border-[var(--ds-border-strong)] hover:text-[var(--ds-text)]"
                    : "border-[var(--ds-border)] bg-[var(--ds-form-control-bg,var(--ds-bg-elevated))] text-[var(--ds-text-subtle)] cursor-not-allowed"
                }`}
              >
                <ArrowSquareOutIcon weight="duotone" size={ICON_SIZE} />
              </button>
            </div>
            {entryError && (
              <p id={entry.id + "-error"} className="text-xs text-[var(--ds-danger-text)]">
                {entryError}
              </p>
            )}
          </div>
        );
      })}

      {entries.length === 0 && (
        <button
          type="button"
          onClick={addEntry}
          className="flex items-center gap-1.5 text-xs text-[var(--ds-text-muted)] hover:text-[var(--ds-text)] transition-colors self-start"
        >
          <PlusCircleIcon weight="duotone" size={ICON_SIZE} />
          {messages.addAriaLabel}
        </button>
      )}

      {dropdown}
    </div>
  );
}
