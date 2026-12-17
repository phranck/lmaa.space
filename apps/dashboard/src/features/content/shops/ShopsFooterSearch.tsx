import { XCircleIcon } from "@phosphor-icons/react";
import { useEffect } from "react";

import { DashboardIconButton } from "@/components/ui/DashboardButton.tsx";
import { DashboardInput } from "@/components/ui/DashboardControls.tsx";
import { PageFooter } from "@/components/ui/PageFooter.tsx";
import { useI18n } from "@/context/I18nContext.tsx";

export function ShopsFooterSearch({
  search,
  onSearchChange,
}: {
  search: string;
  onSearchChange: (value: string) => void;
}) {
  const { messages, locale } = useI18n();
  const placeholder = messages.shops.searchPlaceholder;
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === "k" && e.metaKey) {
        e.preventDefault();
        document.getElementById("shops-search")?.focus();
      }
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, []);

  return (
    <PageFooter>
      <div className="min-w-0 flex-1 flex justify-center">
        <div className="relative w-full max-w-104">
          <DashboardInput
            id="shops-search"
            type="text"
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            className="w-full pr-8"
          />
          {search ? (
            <DashboardIconButton
              aria-label={locale === "de" ? "Suche leeren" : "Clear search"}
              onClick={() => onSearchChange("")}
              className="absolute right-1 top-1/2 -translate-y-1/2 border-transparent"
              variant="ghost"
            >
              <XCircleIcon weight="duotone" className="size-3.5" />
            </DashboardIconButton>
          ) : (
            <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-0.5 text-[10px] text-[var(--ds-text-subtle)]">
              <kbd className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded border border-[var(--ds-border)] bg-[var(--ds-surface)] px-1 font-sans leading-none">
                &#8984;
              </kbd>
              <kbd className="inline-flex h-4.5 min-w-4.5 items-center justify-center rounded border border-[var(--ds-border)] bg-[var(--ds-surface)] px-1 font-sans leading-none">
                K
              </kbd>
            </span>
          )}
        </div>
      </div>
    </PageFooter>
  );
}
