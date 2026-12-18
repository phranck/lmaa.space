import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  type OperatorApprovalChoice,
  type ReviewModelOption,
  SYSTEM_SETTINGS_KEYS,
} from "@lmaa/shared";

import { api } from "@/lib/api.ts";

const SETTINGS_KEY = ["system-settings"] as const;

export function useSystemSettings() {
  return useQuery({
    queryKey: SETTINGS_KEY,
    queryFn: () =>
      api.post<Record<string, string>>("/admin/settings/bulk", {
        keys: [...SYSTEM_SETTINGS_KEYS],
      }),
  });
}

export function useSaveSystemSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) =>
      api.put("/admin/settings", { key, value }),
    onSuccess: () => qc.invalidateQueries({ queryKey: SETTINGS_KEY }),
  });
}

/**
 * Loads the models the provider currently offers.
 *
 * @returns The query, whose data is empty when no list could be fetched.
 *
 * @remarks
 * Kept for a session rather than refetched, because the list changes when a
 * model is released and not while somebody edits a form.
 */
export function useReviewModels() {
  return useQuery({
    queryKey: ["review-models"] as const,
    queryFn: () => api.get<ReviewModelOption[]>("/admin/review/models"),
    staleTime: 60 * 60 * 1000,
  });
}

// Template mutations invalidate the email-templates prefix, including these choices.
export function useOperatorApprovalTemplates() {
  return useQuery({
    queryKey: ["email-templates", "operator-approval"],
    queryFn: () => api.get<OperatorApprovalChoice[]>("/admin/settings/operator-approval-templates"),
  });
}
