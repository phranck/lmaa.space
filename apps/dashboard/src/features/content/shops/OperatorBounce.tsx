import { type AdminShopListItem, formatDateTime } from "@lmaa/shared";

import { BADGE_TONES, Badge } from "@/components/ui/Badge.tsx";
import { useI18n } from "@/context/I18nContext.tsx";

export function OperatorBounce({
  bounce,
  details = false,
}: {
  bounce: AdminShopListItem["latestBounce"];
  details?: boolean;
}) {
  const { locale } = useI18n();
  if (!bounce) return null;
  if (bounce.type === "corrected") {
    const badge = (
      <Badge colorClass={BADGE_TONES.info} className="shrink-0">
        {locale === "de" ? "Adresse korrigiert" : "Address corrected"}
      </Badge>
    );
    if (!details) return badge;
    return (
      <div className="space-y-1">
        {badge}
        <p>
          {locale === "de"
            ? "Die Zustellung an die neue Adresse ist noch nicht bestätigt."
            : "Delivery to the new address has not yet been confirmed."}
        </p>
      </div>
    );
  }
  const hard = bounce.type === "hard";
  const badge = (
    <Badge colorClass={hard ? BADGE_TONES.danger : BADGE_TONES.pending} className="shrink-0">
      {hard ? "Hard Bounce" : "Soft Bounce"}
    </Badge>
  );
  if (!details) return badge;
  return (
    <div className="space-y-1 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        {badge}
        <time className="text-xs text-[var(--ds-text-muted)]" dateTime={bounce.occurredAt}>
          {formatDateTime(bounce.occurredAt, locale)}
        </time>
      </div>
      <p>
        {locale === "de"
          ? "Letzte unzustellbare Betreiber-Einladung"
          : "Last bounced operator invitation"}
      </p>
      <p className="text-[var(--ds-text-muted)]">{bounce.reason}</p>
    </div>
  );
}
