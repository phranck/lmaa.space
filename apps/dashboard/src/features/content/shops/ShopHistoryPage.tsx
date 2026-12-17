import { CaretRightIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { useSearchParams } from "react-router";

import type { ShopHistoryItem } from "@lmaa/contracts";
import { formatDate, formatDateTime } from "@lmaa/shared";
import { DashboardSection } from "@lmaa/ui/dashboard-section";

import { Badge, BADGE_TONES } from "@/components/ui/Badge.tsx";
import { DashboardButton } from "@/components/ui/DashboardButton.tsx";
import { DashboardCombobox } from "@/components/ui/DashboardControls.tsx";
import { PageHeader } from "@/components/ui/PageHeader.tsx";
import { PageLayout, PageBody } from "@/components/ui/PageLayout.tsx";
import { useI18n } from "@/context/I18nContext.tsx";
import { useAuth } from "@/features/auth/AuthContext.tsx";
import { hasAdminDashboardAccess } from "@/features/auth/dashboard-access.ts";
import { useAdminCategories } from "@/features/content/hooks/useAdminCategories.ts";
import { api } from "@/lib/api.ts";

import { historyLabels } from "./history-labels.ts";
import { OperatorChanges } from "./OperatorHistory.tsx";
import styles from "./ShopHistoryPage.module.css";
import { ShopsFooterSearch } from "./ShopsFooterSearch.tsx";

const compactLabels = {
  de: {
    edit: "Geändert",
    "editorial-edit": "Redaktion",
    editorial: "Gelöscht",
    self: "Selbstlöschung",
  },
  en: {
    edit: "Edited",
    "editorial-edit": "Editorial",
    editorial: "Deleted",
    self: "Self-deletion",
  },
};
const limit = 50;
const types = ["all", "edit", "editorial-edit", "editorial", "self"] as const;
function isEdit(type: ShopHistoryItem["type"]) {
  return type === "edit" || type === "editorial-edit";
}
function EventTime({ value }: { value: string | null }) {
  const { locale } = useI18n();
  return value ? <time dateTime={value}>{formatDateTime(value, locale)}</time> : <>–</>;
}
function DeletionDetails({ item }: { item: ShopHistoryItem }) {
  const { locale } = useI18n();
  const labels = historyLabels[locale];
  return (
    <dl className="grid gap-3 sm:grid-cols-2 whitespace-pre-wrap">
      {item.type === "editorial" && (
        <>
          <div>
            <dt className="font-medium">{labels.submitted}</dt>
            <dd>
              <EventTime value={item.submittedAt} />
            </dd>
          </div>
          <div>
            <dt className="font-medium">{labels.approved}</dt>
            <dd>
              <EventTime value={item.approvedAt} />
            </dd>
          </div>
          <div>
            <dt className="font-medium">{labels.notes}</dt>
            <dd>{item.notes || "–"}</dd>
          </div>
        </>
      )}
      <div>
        <dt className="font-medium">{labels.publicReason}</dt>
        <dd>{item.publicReason || "–"}</dd>
      </div>
    </dl>
  );
}

export function ShopHistoryPage() {
  const { user } = useAuth();
  const allowed = hasAdminDashboardAccess(user?.role);
  const { locale } = useI18n();
  const labels = historyLabels[locale];
  const [search, setSearch] = useSearchParams();
  const type = types.find((value) => value === search.get("type")) ?? "all";
  const query = search.get("q") ?? "";
  const rawPage = Number(search.get("page"));
  const page = Number.isInteger(rawPage) && rawPage >= 1 && rawPage <= 2147483647 ? rawPage : 1;
  const params = new URLSearchParams();
  if (type !== "all") params.set("type", type);
  if (query.trim()) params.set("q", query.trim());
  params.set("page", String(page));
  params.set("limit", String(limit));
  const { data: categories = [] } = useAdminCategories(allowed);
  const history = useQuery({
    queryKey: ["shop-history", user?.id, user?.role, type, query.trim(), page],
    queryFn: () =>
      api.get<{ items: ShopHistoryItem[]; total: number }>(`/admin/shops/history?${params}`),
    enabled: allowed,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  if (!allowed) return null;
  function change(value: string, nextPage = 1, term = query, replace = false) {
    const next = new URLSearchParams();
    if (value !== "all") next.set("type", value);
    if (term) next.set("q", term);
    if (nextPage > 1) next.set("page", String(nextPage));
    setSearch(next, { replace });
  }
  const pages = Math.max(1, Math.ceil((history.data?.total ?? 0) / limit));
  return (
    <PageLayout className="min-h-auto">
      <PageHeader title={labels.title} />
      <PageBody className="min-h-auto gap-3 text-sm">
        <div className="flex flex-wrap gap-2 items-center">
          <div className="w-full sm:w-80">
            <DashboardCombobox
              id="history-type"
              aria-label={labels.filter}
              fullWidth
              fitViewport
              value={type}
              onValueChange={(value) => change(value)}
              options={types.map((value) => ({ value, label: labels[value] }))}
            />
          </div>
          <DashboardButton
            disabled={type === "all" && page === 1 && !query}
            onClick={() => change("all", 1, "")}
          >
            {labels.reset}
          </DashboardButton>
        </div>
        <DashboardSection>
          <DashboardSection.Body className="!gap-0">
            {history.isPending ? (
              <p role="status">{labels.loading}</p>
            ) : history.isError ? (
              <p role="alert">{labels.error}</p>
            ) : !history.data.items.length ? (
              <p>{labels.empty}</p>
            ) : (
              history.data.items.map((item) => (
                <details data-history-entry key={item.id} className={styles.row}>
                  <summary
                    className={styles.summary}
                    aria-label={`${item.shopName}, ${labels[item.type]}, ${formatDateTime(item.createdAt, locale)}`}
                  >
                    <CaretRightIcon size="1em" aria-hidden="true" className={styles.chevron} />
                    <span className="truncate font-medium">{item.shopName}</span>
                    <span className={styles.address}>{item.url}</span>
                    <span>
                      <Badge colorClass={isEdit(item.type) ? BADGE_TONES.info : BADGE_TONES.danger}>
                        <span className={styles.full}>{labels[item.type]}</span>
                        <span className={styles.short}>{compactLabels[locale][item.type]}</span>
                      </Badge>
                    </span>
                    <time dateTime={item.createdAt} className={styles.time}>
                      <span className={styles.full}>{formatDateTime(item.createdAt, locale)}</span>
                      <span className={styles.short}>{formatDate(item.createdAt, locale)}</span>
                    </time>
                  </summary>
                  <div className="pb-3 pl-5">
                    <p className="font-semibold">{item.shopName}</p>
                    <p className="text-[var(--ds-text-muted)]">{item.url}</p>
                    <p className="my-2 flex flex-wrap gap-x-2">
                      <span>{labels[item.type]}</span>
                      <EventTime value={item.createdAt} />
                    </p>
                    {isEdit(item.type) ? (
                      <OperatorChanges categories={categories} changes={item.changes} />
                    ) : (
                      <DeletionDetails item={item} />
                    )}
                  </div>
                </details>
              ))
            )}
          </DashboardSection.Body>
          {(pages > 1 || page > 1) && (
            <DashboardSection.Footer className="flex-wrap justify-between">
              <DashboardButton
                disabled={page <= 1}
                onClick={() => change(type, Math.min(pages, page - 1))}
              >
                {labels.previous}
              </DashboardButton>
              <span>
                {labels.page} {page} / {pages}
              </span>
              <DashboardButton disabled={page >= pages} onClick={() => change(type, page + 1)}>
                {labels.next}
              </DashboardButton>
            </DashboardSection.Footer>
          )}
        </DashboardSection>
      </PageBody>
      <ShopsFooterSearch search={query} onSearchChange={(term) => change(type, 1, term, true)} />
    </PageLayout>
  );
}
