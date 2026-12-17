import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import type { DeadLinkReportSummary } from "@lmaa/shared";

import { api } from "@/lib/api.ts";

/**
 * Loads aggregated dead-link reports.
 *
 * @param enabled - Whether the authenticated role may load these reports.
 * @returns React Query result with dead-link report rows.
 */
export function useDeadLinkReports(enabled = true) {
  return useQuery({
    queryKey: ["dead-link-reports"],
    queryFn: () => api.get<DeadLinkReportSummary[]>("/admin/dead-link-reports"),
    enabled,
  });
}

/**
 * Dismisses all dead-link reports for a shop.
 *
 * @returns React Query mutation.
 */
export function useDismissDeadLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (shopId: number) => api.delete(`/admin/dead-link-reports/${shopId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["dead-link-reports"] }),
  });
}
